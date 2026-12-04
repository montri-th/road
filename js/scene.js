/**
 * Road 3D scene — a three.js scene drawn inside one MapLibre custom layer (the Transit recipe: the pmndrs
 * "raycast cycling" studio look — one soft directional shadow on the ground from the city massing, a quiet fill light,
 * overlapping objects under the cursor cycled on repeated clicks).
 *
 * Content:
 *  - traffic bars: one bar at the halfway point of each record of the current traffic series (the 2D thick line on
 *    the ground shows the record's extent). Height = the reported vehicles per day relative to the series maximum,
 *    at a display height that follows the zoom (the maximum is BAR.px screen pixels tall, never below BAR.minM), so the
 *    tallest bar reads at every scale; a display rule, not a unit. Height alone carries the value — a wall along the
 *    whole line would let a long control section look bigger than a short busy one. Colour = the value's sample of
 *    the LDS `activity` 41-value LUT, drawn unlit and opaque so the HEX on screen is the HEX of the legend on both
 *    themes (LDS: no lightness or opacity change on data colours); the rims in the marker ink give the form and carry
 *    hover and selection. Bars compare records of ONE series only; the scene never holds two series.
 *  - context massing: the buildings around the focus (merged, translucent, never pickable, never hiding data: depth
 *    is cleared before the scene).
 *
 * Coordinates: scene units are metres relative to ORIGIN (Bangkok); x = east, y = up, z = south. Vertex positions
 * are stored relative to the origin, and the 64-bit map matrix is combined with the origin transform on the CPU
 * before it reaches the GPU, so the geometry does not jitter in 32-bit shader math.
 */
import earcut from './vendor/earcut.js';

export const SCENE_LAYER = 'road-scene';
export const ORIGIN = Object.freeze({lng: 100.5231, lat: 13.7367});
/** Bar display: the series maximum is `px` screen pixels tall up to zoom 11, `pxNear` from zoom 16 (so a bar does
 * not tower over a street), never below `minM` metres; radius `radiusPx` pixels, never below `minRadiusM` metres;
 * rims only where faces meet at more than `edgeAngle` degrees (top and bottom, not the octagon's sides). */
export const BAR = Object.freeze({px: 160, pxNear: 80, minM: 60, radiusPx: 5, minRadiusM: 14, sides: 8, quietOpacity: 0.22, quietRadius: 0.6, edgeAngle: 50});
export const SHADOW_RADIUS_M = 3200;

/* ---------- pure geometry helpers (unit-tested) ---------- */

/** Metres per Mercator unit at the origin latitude and the origin Mercator coordinate. */
export function sceneTransform(maplibregl, origin = ORIGIN) {
  const mc = maplibregl.MercatorCoordinate.fromLngLat([origin.lng, origin.lat], 0);
  const scale = mc.meterInMercatorCoordinateUnits();
  return {x: mc.x, y: mc.y, z: mc.z, scale};
}

/** [lng, lat, altitude m] → scene [x, y, z] (x east, y up, z south) with a transform from sceneTransform(). */
export function toScene(maplibregl, t, lng, lat, alt = 0) {
  const mc = maplibregl.MercatorCoordinate.fromLngLat([lng, lat], 0);
  return [(mc.x - t.x) / t.scale, alt, (mc.y - t.y) / t.scale];
}

/**
 * Extrude a polygon (outer ring + holes, scene XZ coordinates) from `base` to `height`.
 * Returns positions/normals/indices. Roof via earcut; walls per edge with flat normals.
 */
export function buildExtrusion(rings, {height = 10, base = 0} = {}) {
  const positions = [], normals = [], indices = [];
  const push = (x, y, z, n) => { positions.push(x, y, z); normals.push(n[0], n[1], n[2]); return positions.length / 3 - 1; };
  const flat = [], holes = [];
  rings.forEach((ring, r) => {
    const pts = ring.length > 1 && ring[0][0] === ring[ring.length - 1][0] && ring[0][1] === ring[ring.length - 1][1] ? ring.slice(0, -1) : ring;
    if (r > 0) holes.push(flat.length / 2);
    for (const [x, z] of pts) flat.push(x, z);
  });
  if (flat.length < 6) return {positions: new Float32Array(0), normals: new Float32Array(0), indices: new Uint32Array(0)};
  // Roof (y up). earcut gives CCW/CW triangles in the XZ plane; orient so normals face up.
  const tris = earcut(flat, holes.length ? holes : null, 2);
  const roofStart = positions.length / 3;
  for (let i = 0; i < flat.length; i += 2) push(flat[i], height, flat[i + 1], [0, 1, 0]);
  for (let i = 0; i < tris.length; i += 3) {
    const [a, b, c] = [tris[i], tris[i + 1], tris[i + 2]];
    const ax = flat[a * 2], az = flat[a * 2 + 1], bx = flat[b * 2], bz = flat[b * 2 + 1], cx = flat[c * 2], cz = flat[c * 2 + 1];
    // In the x/z plane with y up, counter-clockwise seen from above means (b−a)×(c−a) has negative y in right-handed xz.
    const cross = (bx - ax) * (cz - az) - (bz - az) * (cx - ax);
    if (cross < 0) indices.push(roofStart + a, roofStart + b, roofStart + c); else indices.push(roofStart + a, roofStart + c, roofStart + b);
  }
  // Walls.
  rings.forEach(ring => {
    const pts = ring.length > 1 && ring[0][0] === ring[ring.length - 1][0] && ring[0][1] === ring[ring.length - 1][1] ? ring.slice(0, -1) : ring;
    const n = pts.length;
    for (let i = 0; i < n; i++) {
      const [x1, z1] = pts[i], [x2, z2] = pts[(i + 1) % n];
      const dx = x2 - x1, dz = z2 - z1, len = Math.hypot(dx, dz);
      if (len < 1e-6) continue;
      const nrm = [dz / len, 0, -dx / len];
      const s = positions.length / 3;
      push(x1, base, z1, nrm); push(x2, base, z2, nrm); push(x2, height, z2, nrm); push(x1, height, z1, nrm);
      indices.push(s, s + 1, s + 2, s, s + 2, s + 3); // materials are double-sided; the explicit normal drives the shading
    }
  });
  return {positions: new Float32Array(positions), normals: new Float32Array(normals), indices: new Uint32Array(indices)};
}

/**
 * Raycast cycling (pmndrs CycleRaycast semantics): the objects under the
 * cursor are kept in distance order; a repeated click on the same set brings the
 * next one to the front. Pure: returns the new {ids, cycle}.
 */
export function cycleHits(previous, ids) {
  const same = previous.ids.length === ids.length && previous.ids.every((id, i) => id === ids[i]);
  if (!ids.length) return {ids: [], cycle: 0};
  return {ids, cycle: same ? (previous.cycle + 1) % ids.length : 0};
}

/* ---------- display scale (pure) ---------- */

/** Ground metres per CSS pixel at a zoom and latitude (Web Mercator, 512 px tiles). */
export const metresPerPixel = (zoom, latitude = ORIGIN.lat) => (40075016.686 * Math.cos((latitude * Math.PI) / 180)) / (512 * 2 ** zoom);

/* ---------- bar display scale (pure) ---------- */

/** Screen pixels of the series maximum at a zoom: `px` up to zoom 11, easing to `pxNear` at zoom 16. */
export function barPixels(zoom) {
  const t = Math.max(0, Math.min(1, (zoom - 11) / 5));
  return BAR.px + (BAR.pxNear - BAR.px) * t;
}

/** Display height (m) of the series maximum at a zoom. */
export function barScale(zoom, latitude = ORIGIN.lat) {
  return Math.max(BAR.minM, barPixels(zoom) * metresPerPixel(zoom, latitude));
}

/** Height (m) of one bar: proportional to its value within its series (a display rule, not a data unit). */
export function barHeight(value, max, scale) {
  if (!Number.isFinite(value) || !Number.isFinite(max) || max <= 0 || value <= 0) return 0;
  return Math.max(2, (value / max) * scale);
}

/** The footprint of a bar: a regular polygon of `sides` around (x, z), closed. Pure. */
export function barRing([x, z], radius, sides = BAR.sides) {
  const ring = Array.from({length: sides}, (_, i) => { const a = (i / sides) * 2 * Math.PI + Math.PI / sides; return [x + Math.cos(a) * radius, z + Math.sin(a) * radius]; });
  ring.push([...ring[0]]);
  return ring;
}

/* ---------- the custom layer ---------- */

/**
 * Install the scene on a loaded style. Callbacks receive plain hit records {kind: 'bar', id, sid}.
 *
 * Content setters:
 *  setBars([{id, sid, lng, lat, value, fill, quiet}], {max})
 *  setContext(GeoJSON features with properties {height, base}) — focus massing, merged, not pickable
 *  setScale({zoom, latitude}) — rebuilds heights and widths in half-zoom buckets
 */
export function installScene(map, THREE, maplibregl, {beforeId, palette = {}, onHover, onSelect, onCycle, reducedMotion = () => false} = {}) {
  const colors = {context: '#FFFFFF', lineQuiet: '#B4BDB7', edge: '#182327', hover: '#347DA8', selected: '#176B82', shadowOpacity: 0.2, ...palette};
  const T = sceneTransform(maplibregl);
  const state = {enabled: true, bars: [], max: 1, context: [], hoverId: '', selectedId: '', cycle: {ids: [], cycle: 0}, failed: false, pickables: [], zoom: 10, latitude: ORIGIN.lat, bucket: -1,
    meshes: {bars: [], context: []}};
  let renderer = null, scene = null, camera = null, sun = null, ground = null, raycaster = null, shadowCenter = null, disposed = false, frameMatrix = null, lastHits = [];
  const geometries = new Set(), materials = new Set();
  const track = g => { geometries.add(g); return g; };
  const keep = m => { materials.add(m); return m; };
  const standard = opts => keep(new THREE.MeshStandardMaterial({roughness: 1, metalness: 0, side: THREE.DoubleSide, ...opts}));
  const pulse = () => !reducedMotion();
  const mpp = () => metresPerPixel(state.zoom, state.latitude);

  const layer = {
    id: SCENE_LAYER, type: 'custom', renderingMode: '3d',
    onAdd(_map, gl) {
      scene = new THREE.Scene();
      camera = new THREE.Camera();
      raycaster = new THREE.Raycaster();
      scene.add(new THREE.AmbientLight(0xffffff, 0.55 * Math.PI));
      sun = new THREE.DirectionalLight(0xffffff, Math.PI);
      sun.position.set(300, 4000, -600);
      sun.castShadow = true;
      sun.shadow.mapSize.set(2048, 2048);
      sun.shadow.bias = -0.0004;
      sun.shadow.normalBias = 0.6;
      const sc = sun.shadow.camera;
      sc.left = -SHADOW_RADIUS_M; sc.right = SHADOW_RADIUS_M; sc.top = SHADOW_RADIUS_M; sc.bottom = -SHADOW_RADIUS_M; sc.near = 10; sc.far = 12000;
      scene.add(sun); scene.add(sun.target);
      const strip = new THREE.DirectionalLight(0xffffff, 2.2 * Math.PI);
      strip.position.set(-2000, -2000, 400);
      scene.add(strip);
      ground = new THREE.Mesh(track(new THREE.PlaneGeometry(120000, 120000)), keep(new THREE.ShadowMaterial({opacity: colors.shadowOpacity, transparent: true, depthWrite: false})));
      ground.rotation.x = -Math.PI / 2;
      ground.position.y = 0.05;
      ground.receiveShadow = true;
      ground.renderOrder = -2;
      scene.add(ground);
      renderer = new THREE.WebGLRenderer({canvas: map.getCanvas(), context: gl, antialias: true});
      renderer.autoClear = false;
      renderer.shadowMap.enabled = true;
      renderer.shadowMap.type = THREE.PCFShadowMap;
      renderer.shadowMap.autoUpdate = false;
      renderer.shadowMap.needsUpdate = true;
      rebuildAll();
    },
    onRemove() {
      for (const g of geometries) g.dispose();
      for (const m of materials) m.dispose();
      geometries.clear(); materials.clear();
      renderer?.dispose?.();
      scene = null; camera = null; renderer = null;
    },
    render(gl, args) {
      if (!renderer || !state.enabled || state.failed) return;
      try {
        const main = args?.defaultProjectionData?.mainMatrix;
        if (!main) return;
        const rotX = new THREE.Matrix4().makeRotationAxis(new THREE.Vector3(1, 0, 0), Math.PI / 2);
        const m = new THREE.Matrix4().fromArray(main);
        const l = new THREE.Matrix4().makeTranslation(T.x, T.y, T.z).scale(new THREE.Vector3(T.scale, -T.scale, T.scale)).multiply(rotX);
        camera.projectionMatrix = m.multiply(l);
        camera.projectionMatrixInverse.copy(camera.projectionMatrix).invert();
        frameMatrix = camera.projectionMatrix;
        followShadow();
        animateHover();
        renderer.resetState();
        renderer.clearDepth();
        renderer.render(scene, camera);
        if (state.hoverId && pulse()) map.triggerRepaint();
      } catch (e) {
        state.failed = true;
        console.warn('Road scene disabled after a render error', e);
      }
    },
  };

  /** The shadow volume follows the map centre in steps; the shadow map is re-baked only then or when content changes. */
  function followShadow() {
    const c = map.getCenter();
    const p = toScene(maplibregl, T, c.lng, c.lat, 0);
    if (!shadowCenter || Math.hypot(p[0] - shadowCenter[0], p[2] - shadowCenter[2]) > 600) {
      shadowCenter = p;
      sun.target.position.set(p[0], 0, p[2]);
      sun.position.set(p[0] + 300, 4000, p[2] - 600);
      sun.target.updateMatrixWorld();
      ground.position.set(p[0], 0.05, p[2]);
      renderer.shadowMap.needsUpdate = true;
    }
  }

  let t0 = 0;
  function animateHover() {
    for (const w of state.meshes.bars) {
      const target = w.userData.id === state.hoverId && pulse() ? 1 + Math.sin((performance.now() - (t0 ||= performance.now())) / 110) / 40 + 0.025 : 1;
      if (w.scale.y !== target) w.scale.y = target;
    }
  }

  const before = beforeId && map.getLayer(beforeId) ? beforeId : undefined;
  map.addLayer(layer, before);

  /* ---------- content ---------- */
  function clear(kind) {
    for (const mesh of state.meshes[kind]) {
      scene?.remove(mesh);
      mesh.traverse?.(o => {
        if (o.geometry) { o.geometry.dispose(); geometries.delete(o.geometry); }
        if (o.material) { o.material.dispose(); materials.delete(o.material); }
      });
    }
    state.meshes[kind] = [];
  }
  const geometryFrom = data => {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(data.positions, 3));
    g.setAttribute('normal', new THREE.BufferAttribute(data.normals, 3));
    g.setIndex(new THREE.BufferAttribute(data.indices, 1));
    g.computeBoundingSphere();
    return track(g);
  };
  const xz = ([lng, lat]) => { const p = toScene(maplibregl, T, lng, lat, 0); return [p[0], p[2]]; };

  function rebuildBars() {
    if (!scene) return;
    clear('bars');
    const scale = barScale(state.zoom, state.latitude);
    const radius = Math.max(BAR.minRadiusM, BAR.radiusPx * mpp());
    // Quiet bars first, so the focused ones are drawn over them.
    for (const b of [...state.bars].sort((a, c) => Number(c.quiet) - Number(a.quiet))) {
      const h = barHeight(b.value, state.max, scale);
      if (!h || !Number.isFinite(b.lng) || !Number.isFinite(b.lat)) continue;
      const data = buildExtrusion([barRing(xz([b.lng, b.lat]), b.quiet ? radius * BAR.quietRadius : radius)], {height: h, base: 0});
      if (!data.indices.length) continue;
      const geometry = geometryFrom(data);
      // Unlit and opaque: the data colour on screen is the legend's HEX (quiet bars are not data colours).
      const face = keep(b.quiet
        ? new THREE.MeshBasicMaterial({color: colors.lineQuiet, transparent: true, opacity: BAR.quietOpacity, depthWrite: false, side: THREE.DoubleSide})
        : new THREE.MeshBasicMaterial({color: b.fill || colors.lineQuiet, side: THREE.DoubleSide}));
      const mesh = new THREE.Mesh(geometry, face);
      mesh.renderOrder = b.quiet ? 0 : 1;
      mesh.userData = {kind: 'bar', id: b.id, sid: b.sid, quiet: Boolean(b.quiet)};
      if (!b.quiet) {
        const edges = new THREE.LineSegments(track(new THREE.EdgesGeometry(geometry, BAR.edgeAngle)), keep(new THREE.LineBasicMaterial({color: colors.edge})));
        edges.renderOrder = 2;
        edges.raycast = () => {};
        mesh.add(edges);
        mesh.userData.edges = edges;
      }
      scene.add(mesh);
      state.meshes.bars.push(mesh);
    }
    applyStates();
    refreshPickables();
    map.triggerRepaint();
  }

  /** Focus massing (context): one merged translucent solid that casts and receives the soft shadow. */
  function rebuildContext() {
    if (!scene) return;
    clear('context');
    const positions = [], normals = [], indices = [];
    for (const f of state.context) {
      const rings = ringsOf(f).map(ring => ring.map(xz));
      if (!rings.length) continue;
      const data = buildExtrusion(rings, {height: Number(f.properties?.height) || 3, base: Number(f.properties?.base) || 0});
      const offset = positions.length / 3;
      for (const v of data.positions) positions.push(v);
      for (const v of data.normals) normals.push(v);
      for (const i of data.indices) indices.push(i + offset);
    }
    if (indices.length) {
      const mesh = new THREE.Mesh(geometryFrom({positions: new Float32Array(positions), normals: new Float32Array(normals), indices: new Uint32Array(indices)}),
        standard({color: colors.context, transparent: true, opacity: 0.38, depthWrite: false}));
      mesh.castShadow = true; mesh.receiveShadow = true;
      mesh.renderOrder = -1;
      mesh.userData = {kind: 'context'};
      scene.add(mesh);
      state.meshes.context.push(mesh);
    }
    if (renderer) renderer.shadowMap.needsUpdate = true;
    map.triggerRepaint();
  }

  function rebuildAll() { rebuildContext(); rebuildBars(); }

  function refreshPickables() {
    state.pickables = state.meshes.bars.filter(m => !m.userData.quiet);
  }

  /** Hover and selection change the outline only; the face keeps its data colour. */
  function applyStates() {
    for (const w of state.meshes.bars) {
      const edges = w.userData.edges;
      if (!edges) continue;
      edges.material.color.set(w.userData.id === state.selectedId ? colors.selected : w.userData.id === state.hoverId ? colors.hover : colors.edge);
    }
    map.triggerRepaint();
  }

  /* ---------- picking ---------- */
  function hitsAt(point) {
    if (!frameMatrix || !raycaster || !state.pickables.length || !state.enabled) return [];
    const w = map.getCanvas().clientWidth, h = map.getCanvas().clientHeight;
    const nx = (point[0] / w) * 2 - 1, ny = -((point[1] / h) * 2 - 1);
    const inv = camera.projectionMatrixInverse;
    const near = new THREE.Vector3(nx, ny, -1).applyMatrix4(inv), far = new THREE.Vector3(nx, ny, 1).applyMatrix4(inv);
    raycaster.ray.origin.copy(near);
    raycaster.ray.direction.copy(far.sub(near).normalize());
    const hits = raycaster.intersectObjects(state.pickables, false);
    const seen = new Set(), out = [];
    for (const hit of hits) {
      const u = hit.object.userData;
      const id = `${u.kind}:${u.id}`;
      if (seen.has(id)) continue;
      seen.add(id);
      out.push({kind: u.kind, id: u.id, sid: u.sid ?? null, distance: hit.distance});
    }
    return out;
  }

  const onMouseMove = e => {
    if (!state.enabled || state.failed) return;
    const hits = hitsAt([e.point.x, e.point.y]);
    lastHits = hits;
    const top = hits[0] || null;
    const id = top ? top.id : '';
    if (top) map.getCanvas().style.cursor = 'pointer';
    else if (state.hoverId) map.getCanvas().style.cursor = '';
    if (id !== state.hoverId) { state.hoverId = id; t0 = 0; applyStates(); }
    onHover?.(top, hits, state.cycle);
  };
  const onClick = e => {
    if (!state.enabled || state.failed || e.originalEvent?.__citymeterSceneHandled) return;
    const hits = hitsAt([e.point.x, e.point.y]);
    if (!hits.length) { state.cycle = {ids: [], cycle: 0}; onCycle?.({objects: [], cycle: 0}); return; }
    if (e.originalEvent) e.originalEvent.__citymeterSceneHandled = true;
    state.cycle = cycleHits(state.cycle, hits.map(h => `${h.kind}:${h.id}`));
    onCycle?.({objects: hits, cycle: state.cycle.cycle});
    onSelect?.(hits[state.cycle.cycle], hits);
  };
  map.on('mousemove', onMouseMove);
  map.on('click', onClick);

  return {
    setBars(bars, {max} = {}) { state.bars = Array.isArray(bars) ? bars : []; state.max = Number.isFinite(max) && max > 0 ? max : Math.max(1, ...state.bars.map(b => b.value || 0)); rebuildBars(); },
    setContext(features) { state.context = Array.isArray(features) ? features : []; rebuildContext(); },
    /** Heights and widths follow the zoom in half-zoom buckets. */
    setScale({zoom = state.zoom, latitude = state.latitude} = {}) {
      const bucket = Math.round(zoom * 2) / 2;
      state.latitude = latitude;
      if (bucket === state.bucket) return false;
      state.bucket = bucket; state.zoom = bucket;
      rebuildBars();
      return true;
    },
    setSelected(id) { state.selectedId = id || ''; applyStates(); },
    setHover(id) { state.hoverId = id || ''; t0 = 0; applyStates(); },
    setEnabled(on) { state.enabled = Boolean(on); if (scene) scene.visible = state.enabled; map.triggerRepaint(); },
    setPalette(next) { Object.assign(colors, next); if (ground) ground.material.opacity = colors.shadowOpacity; rebuildAll(); },
    /** Display height (m) of a value at the current zoom bucket — where a pin sits on its bar. */
    heightOf(value) { return barHeight(value, state.max, barScale(state.zoom, state.latitude)); },
    hitTest: hitsAt,
    get hits() { return lastHits.slice(); },
    get failed() { return state.failed; },
    get counts() { return {bars: state.meshes.bars.length, context: state.context.length, zoomBucket: state.bucket}; },
    dispose() {
      if (disposed) return;
      disposed = true;
      map.off('mousemove', onMouseMove);
      map.off('click', onClick);
      if (map.getLayer(SCENE_LAYER)) map.removeLayer(SCENE_LAYER);
    },
  };
}

function ringsOf(feature) {
  const g = feature?.geometry;
  if (!g) return [];
  if (g.type === 'Polygon') return g.coordinates;
  if (g.type === 'MultiPolygon') return g.coordinates[0] || [];
  return [];
}
