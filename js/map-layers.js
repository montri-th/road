/**
 * 2D MapLibre layers of the road map.
 *
 *  - Road lines: every drawn record (DOH FY2568 control sections, DRR FY2569 lines, the 8 EXAT systems and, from 0.3.0,
 *    the lines of the BMA official road map) in ONE GeoJSON source set once; filters and focus change layer filters and
 *    paint, never the data, so a filter change does not re-tile the lines. Colour = the road type's LDS categorical series (identity, not a scale); width =
 *    the type's rank on the network (motorway > national > expressway > rural), never a metric. Records outside the
 *    focus go quiet grey.
 *  - Traffic: the records of the current traffic series drawn over their line, thicker, in the value's sample of the
 *    LDS `activity` 41-value LUT (the plan-view form of the 3D walls).
 *  - Road reports (optional, off by default, lazy): traffic reports of the last 30 days from CityMETER production's
 *    Traffic Incidents (iTIC Foundation via Longdo; source reports, not verified incidents). Shape tells the kind
 *    apart (accident ●, closure ■, works ◆), in quiet map-role colours.
 *  - Area labels (province chips) — the generic HTML label host carried over from Transit.
 */
export const ROAD_SOURCE = 'road-lines';
export const ROAD_LAYERS = Object.freeze({casing: 'road-casing', line: 'road-line', trafficCasing: 'road-traffic-casing', traffic: 'road-traffic', estimateCasing: 'road-estimate-casing', estimate: 'road-estimate', selected: 'road-selected', hover: 'road-hover', hit: 'road-hit'});
export const OSM_LAYER = 'osm-road-context';
/** The BMA intersection counts (traffic plan T-34): a plus sign per surveyed intersection, and a ring on the open one. */
export const JUNCTION_SOURCE = 'bma-junctions';
export const JUNCTION_LAYER = 'bma-junctions';
export const JUNCTION_SELECTED = 'bma-junctions-selected';
/** Whether an intersection pin is under a click (it wins over the lines beneath it). */
export const junctionAt = (map, point) => Boolean(map.getLayer?.(JUNCTION_LAYER)) && map.getLayoutProperty(JUNCTION_LAYER, 'visibility') !== 'none'
  && map.queryRenderedFeatures(point, {layers: [JUNCTION_LAYER]}).length > 0;
export const OSM_HIT = 'osm-road-context-hit';
export const OSM_MAJOR_SOURCE = 'osm-context-major';
export const OSM_MAJOR_LAYER = 'osm-road-context-major';
export const OSM_MAJOR_HIT = 'osm-road-context-major-hit';
/** 0.8.0: the expected level of a C1–C5 context road (data/estimates.json, tier 4), experimental and off by default. */
export const OSM_ESTIMATE_LAYER = 'osm-road-estimate';
/**
 * Roads of OpenStreetMap as context (0.4.0; owner 2026-12-05: consider displaying RoadDNA-style OpenStreetMap roads even where the responsible agency remains unmatched): every motor road of the basemap's own OSM tiles (OpenFreeMap,
 * OpenMapTiles `transportation`), drawn quiet under the agencies' lines, by RoadDNA's road classes (production web-v3
 * dataset-roadDna: C1 motorway · C2 trunk · C3 primary · C4 secondary · C5 tertiary · C6 local/other). A context line
 * carries no maintainer, no value and no count; it is never added to any number on the page.
 */
export const OSM_CLASS = Object.freeze({motorway: 'C1', trunk: 'C2', primary: 'C3', secondary: 'C4', tertiary: 'C5', minor: 'C6', service: 'C6'});
/** Classes the basemap tiles still draw once the deduplicated C1–C5 file (data/lines-osm.json, 0.4.1) is in. */
const TILE_ONLY = ['minor', 'service'];
/**
 * 0.4.1 (owner 2026-12-05, implement option 2 for the grey OSM layer): 88–93% of the OSM length of C1–C4 (56% of C5) ran within 25 m of a line the
 * page already draws for DOH, DRR or EXAT, so one road showed twice and “maintainer not known” was wrong for most
 * major roads. The tiles carry no way ids and cannot be thinned per road; C1–C5 now come from our own extract without
 * those roads (`major`, a FeatureCollection from data/lines-osm.json), and the tiles keep C6 only. Without the file
 * (`major` null, or not loaded yet) the tiles draw every class, as in 0.4.0.
 */
export function installOsmContext(map, {sourceId, beforeId, visible = true, major = null, levelFills = [], estimate = false} = {}) {
  const rank = ['match', ['get', 'class'], 'motorway', 6, 'trunk', 5, 'primary', 4, 'secondary', 3, 'tertiary', 2, 1];
  const width = ['interpolate', ['exponential', 1.5], ['zoom'], 5, ['*', rank, 0.12], 10, ['*', rank, 0.3], 14, ['*', rank, 0.75], 17, ['*', rank, 1.5]];
  const tileFilter = classes => ['all', ['match', ['geometry-type'], ['LineString', 'MultiLineString'], true, false],
    ['match', ['get', 'class'], classes, true, false], ['!=', ['get', 'brunnel'], 'tunnel']];
  const layout = on => ({'line-cap': 'round', 'line-join': 'round', visibility: on ? 'visible' : 'none'});
  const quiet = () => cssVar('--scene-line-quiet', '#B4BDB7');
  let shown = visible;
  let estimated = estimate;
  // 0.8.0: a context road that carries an expected level (`lv` 0–4) is drawn over its grey line in the level's class
  // colour, dashed — the dash says “not a count” as on the agencies' lines. No road of this group has a count, so the
  // layer is experimental: only while the reader has switched it on.
  const levelColour = () => (levelFills.length === 5 ? ['match', ['get', 'lv'], 0, levelFills[0], 1, levelFills[1], 2, levelFills[2], 3, levelFills[3], 4, levelFills[4], quiet()] : quiet());
  const filter = tileFilter(major ? TILE_ONLY : Object.keys(OSM_CLASS));
  map.addLayer({id: OSM_LAYER, type: 'line', source: sourceId, 'source-layer': 'transportation', minzoom: 5, filter,
    layout: layout(visible), paint: {'line-color': quiet(), 'line-width': width}}, beforeId);
  // A wide invisible target, as for the agencies' lines: a hairline cannot be pressed on a phone.
  map.addLayer({id: OSM_HIT, type: 'line', source: sourceId, 'source-layer': 'transportation', minzoom: 9, filter,
    layout: {visibility: visible ? 'visible' : 'none'}, paint: {'line-color': '#000000', 'line-opacity': 0, 'line-width': 12}}, beforeId);
  // The file may arrive after the buildings and the agencies' lines: the context roads still go under both.
  const under = () => ['focus-massing-3d', 'city-massing', 'road-casing'].find(id => map.getLayer(id)) || beforeId;
  const addMajor = fc => {
    const beforeId = under();
    if (map.getSource(OSM_MAJOR_SOURCE)) map.getSource(OSM_MAJOR_SOURCE).setData(fc);
    else map.addSource(OSM_MAJOR_SOURCE, {type: 'geojson', data: fc, tolerance: 0.5});
    if (!map.getLayer(OSM_MAJOR_LAYER)) {
      map.addLayer({id: OSM_MAJOR_LAYER, type: 'line', source: OSM_MAJOR_SOURCE, minzoom: 5, layout: layout(shown),
        paint: {'line-color': quiet(), 'line-width': width}}, beforeId);
      map.addLayer({id: OSM_ESTIMATE_LAYER, type: 'line', source: OSM_MAJOR_SOURCE, minzoom: 7, filter: ['has', 'lv'],
        layout: {'line-cap': 'butt', 'line-join': 'round', visibility: shown && estimated ? 'visible' : 'none'},
        paint: {'line-color': levelColour(), 'line-width': ['interpolate', ['linear'], ['zoom'], 7, 1.2, 11, 2.2, 15, 4.5], 'line-dasharray': [1.6, 1.1]}}, beforeId);
      map.addLayer({id: OSM_MAJOR_HIT, type: 'line', source: OSM_MAJOR_SOURCE, minzoom: 9,
        layout: {visibility: shown ? 'visible' : 'none'}, paint: {'line-color': '#000000', 'line-opacity': 0, 'line-width': 12}}, beforeId);
    }
    const c6 = tileFilter(TILE_ONLY);
    for (const id of [OSM_LAYER, OSM_HIT]) if (map.getLayer(id)) map.setFilter(id, c6);
  };
  if (major) addMajor(major);
  const enter = () => { map.getCanvas().style.cursor = 'pointer'; };
  const leave = () => { map.getCanvas().style.cursor = ''; };
  if (!map.__osmContextEvents) {  // once per map: a theme change re-adds the layers under the same ids
    for (const id of [OSM_HIT, OSM_MAJOR_HIT]) { map.on('mouseenter', id, enter); map.on('mouseleave', id, leave); }
    map.__osmContextEvents = true;
  }
  const ids = [OSM_LAYER, OSM_HIT, OSM_MAJOR_LAYER, OSM_MAJOR_HIT];
  return {
    setMajor: fc => { if (fc) addMajor(fc); },
    setVisible: on => {
      shown = on;
      for (const id of ids) if (map.getLayer(id)) map.setLayoutProperty(id, 'visibility', on ? 'visible' : 'none');
      if (map.getLayer(OSM_ESTIMATE_LAYER)) map.setLayoutProperty(OSM_ESTIMATE_LAYER, 'visibility', shown && estimated ? 'visible' : 'none');
    },
    /** The experimental expected levels: drawn only with the grey context on and the reader's switch on. */
    setEstimate: on => { estimated = on; if (map.getLayer(OSM_ESTIMATE_LAYER)) map.setLayoutProperty(OSM_ESTIMATE_LAYER, 'visibility', shown && estimated ? 'visible' : 'none'); },
    refreshColor: () => { for (const id of [OSM_LAYER, OSM_MAJOR_LAYER]) if (map.getLayer(id)) map.setPaintProperty(id, 'line-color', quiet()); },
  };
}

export const INCIDENT_SOURCE = 'road-reports';
export const INCIDENT_LAYER = 'road-report-symbol';
/** Width class of a road type: the network rank in the source's own classification (display only). */
export const TYPE_RANK = Object.freeze({motorway: 4, expressway: 4, national_highway: 3, concession_highway: 3, rural_highway: 2, unclassified: 1.5, local_highway: 1, other_public_road: 1});

function cssVar(name, fallback) {
  const value = typeof getComputedStyle === 'function' && typeof document !== 'undefined' ? getComputedStyle(document.documentElement).getPropertyValue(name).trim() : '';
  return value || fallback;
}

/** First basemap line layer id, so data fills stay under roads and labels. */
export function firstLineLayerId(map) {
  const layers = map.getStyle()?.layers || [];
  return (layers.find(l => l.type === 'line') || layers.find(l => l.type === 'symbol'))?.id;
}

export function featureBounds(feature, LngLatBounds) {
  const b = new LngLatBounds();
  const walk = v => { if (typeof v[0] === 'number') b.extend(v); else v.forEach(walk); };
  walk(feature.geometry.coordinates);
  return b;
}

/**
 * The map's credit for the road lines: every agency whose lines are drawn. The BMA official road map is named whenever
 * its lines are (`meta.bma.published`; 0.3.0–0.3.1 and from 0.5.1 — 0.5.0 drew them without the name); the department that
 * publishes it is named in the line's panel, so the credit stays short enough for a phone's first screen (0.5.4). Pure.
 */
export function roadLinesAttribution({bma = false} = {}) {
  return `แนวถนน: ${['กรมทางหลวง', 'กรมทางหลวงชนบท', 'กทพ./กระทรวงคมนาคม', bma ? 'แผนที่ถนน กทม.' : '',
    'ถนนพัทยาและถนนในทะเบียนเทศบาล © OpenStreetMap contributors'].filter(Boolean).join(' · ')}`;
}

/**
 * features: [{type: 'Feature', id, geometry, properties: {sid, t, k, route, color, vd, vr, fd, fr}}] (js/app.js builds
 * them once from data/lines-*.json). update() changes only filters and paint. 0.8.0: a line with no count of the series
 * year may carry `el` (the level 0–4 of its filled-in value, data/estimates.json) and `ef` (that level's class HEX),
 * set by js/app.js when the file arrives (refresh()).
 */
export function installRoadLines(map, features, {beforeId, onSelect, onHover, attribution = roadLinesAttribution()} = {}) {
  map.addSource(ROAD_SOURCE, {type: 'geojson', data: {type: 'FeatureCollection', features}, promoteId: 'sid', tolerance: 0.45, attribution});
  const quiet = () => cssVar('--scene-line-quiet', '#B4BDB7');
  const halo = () => cssVar('--map-marker-halo', '#FFFFFF');
  const ink = () => cssVar('--map-marker-stroke', '#182327');
  const rank = ['match', ['get', 't'], ...Object.entries(TYPE_RANK).flat(), 1];
  // Zoom must be the top-level input of a paint expression, so each width is its own interpolate.
  const widthAt = (k = 1, add = 0) => ['interpolate', ['exponential', 1.5], ['zoom'],
    5, ['+', ['*', ['*', rank, 0.32], k], add], 8, ['+', ['*', ['*', rank, 0.6], k], add], 11, ['+', ['*', ['*', rank, 1.05], k], add], 15, ['+', ['*', ['*', rank, 2.1], k], add]];
  const state = {focusRoute: '', selectedRoute: '', series: 'doh'};
  const colour = () => ['case', ['boolean', ['feature-state', 'quiet'], false], quiet(), ['coalesce', ['get', 'color'], quiet()]];
  map.addLayer({id: ROAD_LAYERS.casing, type: 'line', source: ROAD_SOURCE, minzoom: 7,
    layout: {'line-cap': 'round', 'line-join': 'round'},
    paint: {'line-color': halo(), 'line-width': widthAt(1, 2), 'line-opacity': ['interpolate', ['linear'], ['zoom'], 7, 0, 9, 0.85]}}, beforeId);
  map.addLayer({id: ROAD_LAYERS.line, type: 'line', source: ROAD_SOURCE,
    layout: {'line-cap': 'round', 'line-join': 'round'},
    paint: {'line-color': colour(), 'line-width': widthAt(), 'line-opacity': 0.95}}, beforeId);
  // Outside the focused route the traffic line goes quiet with its road (the comparison stays inside the focus).
  // Feature keys of the series: DOH vd/fd, DRR vr/fr, EXAT ve/fe, Bangkok's counts vb/fb (value / LUT fill).
  const KEYS = {doh: ['vd', 'fd'], drr: ['vr', 'fr'], exat: ['ve', 'fe'], bma: ['vb', 'fb']};
  const keysOf = series => KEYS[series] || KEYS.doh;
  const trafficFill = series => ['case', ['boolean', ['feature-state', 'quiet'], false], quiet(), ['get', keysOf(series)[1]]];
  // The traffic line keeps its LUT HEX; a casing in the marker ink keeps its pale end readable on both themes (LDS:
  // outline, never a changed data colour).
  const trafficWidth = (add = 0) => ['interpolate', ['linear'], ['zoom'], 5, 2.6 + add, 9, 5 + add, 13, 9 + add, 16, 14 + add];
  map.addLayer({id: ROAD_LAYERS.trafficCasing, type: 'line', source: ROAD_SOURCE, filter: ['has', 'vd'],
    layout: {'line-cap': 'round', 'line-join': 'round'},
    paint: {'line-color': ink(), 'line-width': trafficWidth(2), 'line-opacity': 0.9}}, beforeId);
  map.addLayer({id: ROAD_LAYERS.traffic, type: 'line', source: ROAD_SOURCE, filter: ['has', 'vd'],
    layout: {'line-cap': 'round', 'line-join': 'round'},
    paint: {'line-color': trafficFill('doh'), 'line-width': trafficWidth(), 'line-opacity': 1}}, beforeId);
  // Filled-in values (0.8.0): the level of a carried count or an estimate, in its LDS activity class colour, dashed over
  // the marker ink. The dash is the cue that this is not the series' count (never colour alone); the line is thinner
  // than a counted one and has no bar and no pin. Only the lines of the agency whose series is on screen.
  const estimateFill = () => ['case', ['boolean', ['feature-state', 'quiet'], false], quiet(), ['get', 'ef']];
  const estimateWidth = (add = 0) => ['interpolate', ['linear'], ['zoom'], 5, 1.5 + add, 9, 3 + add, 13, 5.5 + add, 16, 8.5 + add];
  const estimateFilter = (series, scopeFilter) => ['all', ['has', 'el'], ['==', ['get', 'k'], series], ...(scopeFilter ? [scopeFilter] : [])];
  map.addLayer({id: ROAD_LAYERS.estimateCasing, type: 'line', source: ROAD_SOURCE, filter: estimateFilter('doh'),
    layout: {'line-cap': 'butt', 'line-join': 'round', visibility: 'none'},
    paint: {'line-color': ink(), 'line-width': estimateWidth(1.5), 'line-opacity': 0.9}}, beforeId);
  map.addLayer({id: ROAD_LAYERS.estimate, type: 'line', source: ROAD_SOURCE, filter: estimateFilter('doh'),
    layout: {'line-cap': 'butt', 'line-join': 'round', visibility: 'none'},
    paint: {'line-color': estimateFill(), 'line-width': estimateWidth(), 'line-dasharray': [1.6, 1.1]}}, beforeId);
  map.addLayer({id: ROAD_LAYERS.selected, type: 'line', source: ROAD_SOURCE, filter: ['==', ['get', 'route'], ''],
    layout: {'line-cap': 'round', 'line-join': 'round'},
    paint: {'line-color': cssVar('--map-selected-stroke', '#176B82'), 'line-width': 2.4, 'line-gap-width': widthAt(1, 2)}}, beforeId);
  map.addLayer({id: ROAD_LAYERS.hover, type: 'line', source: ROAD_SOURCE, filter: ['==', ['get', 'sid'], -1],
    layout: {'line-cap': 'round', 'line-join': 'round'},
    paint: {'line-color': cssVar('--map-hover-stroke', '#347DA8'), 'line-width': 2, 'line-gap-width': widthAt(1, 3)}}, beforeId);
  // Wide invisible hit target so thin lines are easy to pick.
  map.addLayer({id: ROAD_LAYERS.hit, type: 'line', source: ROAD_SOURCE,
    paint: {'line-color': '#000000', 'line-opacity': 0, 'line-width': widthAt(1, 12)}}, beforeId);
  // A bar, or an intersection pin over the line (T-34), is the reader's target: its own click opens it.
  const hitHandler = e => { if (e.originalEvent?.__citymeterSceneHandled || junctionAt(map, e.point)) return; const f = e.features?.[0]; if (f) onSelect?.(f.properties.sid, f.properties.route); };
  const enter = e => {
    map.getCanvas().style.cursor = 'pointer';
    const sid = e.features?.[0]?.properties.sid ?? -1;
    if (sid !== hoverSid) { setHover(sid); onHover?.(sid); }
  };
  const leave = () => { map.getCanvas().style.cursor = ''; setHover(-1); onHover?.(-1); };
  map.on('click', ROAD_LAYERS.hit, hitHandler);
  map.on('mousemove', ROAD_LAYERS.hit, enter);
  map.on('mouseleave', ROAD_LAYERS.hit, leave);
  let quietIds = new Set();

  let hoverSid = -1;
  function setHover(sid) {
    const next = Number.isFinite(sid) ? sid : -1;
    if (next === hoverSid || !map.getLayer(ROAD_LAYERS.hover)) return;
    hoverSid = next;
    map.setFilter(ROAD_LAYERS.hover, ['==', ['get', 'sid'], next]);
  }

  /**
   * scope: Set of sids inside the filters (null = all); focusRoute: the route that keeps its colour when one is
   * selected (others quiet); series: the traffic series drawn.
   */
  function update({scope = null, focusRoute = '', selectedRoute = '', selectedSid = -1, series = 'doh', showTraffic = true, showEstimates = false} = {}) {
    const filter = scope ? ['in', ['get', 'sid'], ['literal', [...scope]]] : null;
    for (const id of [ROAD_LAYERS.casing, ROAD_LAYERS.line, ROAD_LAYERS.hit]) if (map.getLayer(id)) map.setFilter(id, filter);
    const key = keysOf(series)[0];
    const trafficFilter = filter ? ['all', ['has', key], filter] : ['has', key];
    for (const id of [ROAD_LAYERS.trafficCasing, ROAD_LAYERS.traffic]) {
      if (!map.getLayer(id)) continue;
      map.setFilter(id, trafficFilter);
      map.setLayoutProperty(id, 'visibility', showTraffic ? 'visible' : 'none');
    }
    if (map.getLayer(ROAD_LAYERS.traffic)) map.setPaintProperty(ROAD_LAYERS.traffic, 'line-color', trafficFill(series));
    for (const id of [ROAD_LAYERS.estimateCasing, ROAD_LAYERS.estimate]) {
      if (!map.getLayer(id)) continue;
      map.setFilter(id, estimateFilter(series, filter));
      map.setLayoutProperty(id, 'visibility', showEstimates && showTraffic ? 'visible' : 'none');
    }
    // The selected outline: a whole route while its panel is open, one record while its panel is open.
    map.setFilter(ROAD_LAYERS.selected, selectedRoute ? ['==', ['get', 'route'], selectedRoute] : ['==', ['get', 'sid'], Number.isFinite(selectedSid) ? selectedSid : -1]);
    // Quiet = feature state (no re-tiling): every record outside the focused route.
    const next = new Set();
    if (focusRoute) for (const f of features) if (f.properties.route !== focusRoute) next.add(f.properties.sid);
    for (const sid of quietIds) if (!next.has(sid)) map.setFeatureState({source: ROAD_SOURCE, id: sid}, {quiet: false});
    for (const sid of next) if (!quietIds.has(sid)) map.setFeatureState({source: ROAD_SOURCE, id: sid}, {quiet: true});
    quietIds = next;
    Object.assign(state, {focusRoute, selectedRoute, series});
  }
  function retheme() {
    if (map.getLayer(ROAD_LAYERS.casing)) map.setPaintProperty(ROAD_LAYERS.casing, 'line-color', halo());
    if (map.getLayer(ROAD_LAYERS.line)) map.setPaintProperty(ROAD_LAYERS.line, 'line-color', colour());
    if (map.getLayer(ROAD_LAYERS.selected)) map.setPaintProperty(ROAD_LAYERS.selected, 'line-color', cssVar('--map-selected-stroke', '#176B82'));
    if (map.getLayer(ROAD_LAYERS.trafficCasing)) map.setPaintProperty(ROAD_LAYERS.trafficCasing, 'line-color', ink());
    if (map.getLayer(ROAD_LAYERS.estimateCasing)) map.setPaintProperty(ROAD_LAYERS.estimateCasing, 'line-color', ink());
  }
  /** The features' properties changed (0.8.0: the filled-in levels arrived): hand them to the map again. */
  function refresh() {
    map.getSource(ROAD_SOURCE)?.setData({type: 'FeatureCollection', features});
    quietIds = new Set();
  }
  /** Replace the per-feature colours (theme change: categorical fills differ by theme). */
  function recolor(colorOf) {
    for (const f of features) f.properties.color = colorOf(f.properties.t);
    map.getSource(ROAD_SOURCE)?.setData({type: 'FeatureCollection', features});
    quietIds = new Set();
  }
  function dispose() {
    map.off('click', ROAD_LAYERS.hit, hitHandler);
    map.off('mousemove', ROAD_LAYERS.hit, enter);
    map.off('mouseleave', ROAD_LAYERS.hit, leave);
    for (const id of Object.values(ROAD_LAYERS)) if (map.getLayer(id)) map.removeLayer(id);
    if (map.getSource(ROAD_SOURCE)) map.removeSource(ROAD_SOURCE);
  }
  return {update, retheme, recolor, refresh, dispose, setHover, layerIds: ROAD_LAYERS};
}

/** Small symbol images drawn per theme (pixel ratio 2): one shape per report kind, so the cue never rests on colour. */
function drawSymbol(shape, {ink, halo}) {
  const size = 24, c = typeof document !== 'undefined' ? document.createElement('canvas') : null;
  if (!c) return null;
  c.width = c.height = size;
  const g = c.getContext('2d'), m = size / 2;
  g.beginPath();
  if (shape === 'square') g.rect(m - 6, m - 6, 12, 12);
  else if (shape === 'diamond') { g.moveTo(m, m - 8); g.lineTo(m + 8, m); g.lineTo(m, m + 8); g.lineTo(m - 8, m); g.closePath(); }
  else if (shape === 'plus') {  // an intersection (T-34): a shape no report kind uses
    const w = 2.75, l = 8;
    for (const [x, y] of [[-w, -l], [w, -l], [w, -w], [l, -w], [l, w], [w, w], [w, l], [-w, l], [-w, w], [-l, w], [-l, -w], [-w, -w]]) g.lineTo(m + x, m + y);
    g.closePath();
    g.lineJoin = 'round';
  }
  else g.arc(m, m, 6.5, 0, Math.PI * 2);
  g.lineWidth = 4; g.strokeStyle = halo; g.stroke();
  g.fillStyle = ink; g.fill();
  return g.getImageData(0, 0, size, size);
}

/** Report kinds and their Longdo type codes (production: traffic_incident_backfill.sql, web-v3 typeCodeMap.ts). */
export const REPORT_KINDS = Object.freeze({
  accident: Object.freeze({id: 'accident', code: 3, th: 'อุบัติเหตุ', en: 'Accidents', shape: 'circle'}),
  roadclosed: Object.freeze({id: 'roadclosed', code: 19, th: 'ปิดถนน', en: 'Road closed', shape: 'square'}),
  construction: Object.freeze({id: 'construction', code: 2, th: 'ก่อสร้าง', en: 'Works', shape: 'diamond'}),
});

export function installReportLayer(map, {beforeId, onPick} = {}) {
  const ink = () => cssVar('--map-marker-stroke', '#182327');
  const halo = () => cssVar('--map-marker-halo', '#FFFFFF');
  let added = false;
  function images() {
    for (const shape of ['circle', 'square', 'diamond']) {
      const id = `report-sym-${shape}`;
      if (map.hasImage?.(id)) continue;
      const img = drawSymbol(shape, {ink: ink(), halo: halo()});
      if (img) map.addImage(id, img, {pixelRatio: 2});
    }
  }
  const click = e => { const f = e.features?.[0]; if (f) onPick?.({properties: f.properties, lngLat: e.lngLat}); };
  function setData(fc) {
    if (!added) {
      images();
      map.addSource(INCIDENT_SOURCE, {type: 'geojson', data: fc, attribution: 'รายงานเหตุ: iTIC Foundation ผ่าน Longdo · CityMETER Traffic Incidents'});
      map.addLayer({id: INCIDENT_LAYER, type: 'symbol', source: INCIDENT_SOURCE,
        layout: {'icon-image': ['concat', 'report-sym-', ['get', 'shape']], 'icon-size': ['interpolate', ['linear'], ['zoom'], 5, 0.55, 10, 0.8, 14, 1.1], 'icon-allow-overlap': true, 'icon-ignore-placement': true}}, beforeId);
      map.on('click', INCIDENT_LAYER, click);
      map.on('mouseenter', INCIDENT_LAYER, () => { map.getCanvas().style.cursor = 'pointer'; });
      map.on('mouseleave', INCIDENT_LAYER, () => { map.getCanvas().style.cursor = ''; });
      added = true;
    } else map.getSource(INCIDENT_SOURCE)?.setData(fc);
  }
  function setVisible(on) { if (map.getLayer(INCIDENT_LAYER)) map.setLayoutProperty(INCIDENT_LAYER, 'visibility', on ? 'visible' : 'none'); }
  function dispose() {
    if (map.getLayer(INCIDENT_LAYER)) { map.off('click', INCIDENT_LAYER, click); map.removeLayer(INCIDENT_LAYER); }
    if (map.getSource(INCIDENT_SOURCE)) map.removeSource(INCIDENT_SOURCE);
    for (const shape of ['circle', 'square', 'diamond']) if (map.hasImage?.(`report-sym-${shape}`)) map.removeImage(`report-sym-${shape}`);
    added = false;
  }
  return {setData, setVisible, dispose, get added() { return added; }};
}

/**
 * The places surveyed by สจส. (traffic plan T-34; every monthly file since 0.9.0): a plus sign per place, a ring on the one
 * open in the panel. The counts themselves are drawn on the road lines as a series of their own (js/bma-counts.js).
 */
export function installJunctionLayer(map, {beforeId, onPick} = {}) {
  const ink = () => cssVar('--map-marker-stroke', '#182327');
  const halo = () => cssVar('--map-marker-halo', '#FFFFFF');
  const IMAGE = 'junction-sym-plus';
  let added = false, selected = '';
  const click = e => {
    if (e.originalEvent?.__citymeterSceneHandled) return;
    const f = e.features?.[0];
    if (f) onPick?.(f.properties.id);
  };
  const enter = () => { map.getCanvas().style.cursor = 'pointer'; };
  const leave = () => { map.getCanvas().style.cursor = ''; };
  function setData(fc) {
    if (added) { map.getSource(JUNCTION_SOURCE)?.setData(fc); return; }
    if (!map.hasImage?.(IMAGE)) { const img = drawSymbol('plus', {ink: ink(), halo: halo()}); if (img) map.addImage(IMAGE, img, {pixelRatio: 2}); }
    // Short (0.6.2): the phone's expanded credit had grown to five lines in English with it; the panel names the department.
    map.addSource(JUNCTION_SOURCE, {type: 'geojson', data: fc, attribution: 'ทางแยก: สจส. กทม.'});
    map.addLayer({id: JUNCTION_SELECTED, type: 'circle', source: JUNCTION_SOURCE, filter: ['==', ['get', 'id'], selected],
      paint: {'circle-radius': ['interpolate', ['linear'], ['zoom'], 8, 9, 15, 15], 'circle-opacity': 0, 'circle-stroke-width': 3,
        'circle-stroke-color': cssVar('--map-selected-stroke', '#176B82')}}, beforeId);
    map.addLayer({id: JUNCTION_LAYER, type: 'symbol', source: JUNCTION_SOURCE,
      layout: {'icon-image': IMAGE, 'icon-size': ['interpolate', ['linear'], ['zoom'], 8, 0.65, 11, 0.85, 15, 1.15], 'icon-allow-overlap': true, 'icon-ignore-placement': true}}, beforeId);
    map.on('click', JUNCTION_LAYER, click);
    map.on('mouseenter', JUNCTION_LAYER, enter);
    map.on('mouseleave', JUNCTION_LAYER, leave);
    added = true;
  }
  function setVisible(on) { for (const id of [JUNCTION_SELECTED, JUNCTION_LAYER]) if (map.getLayer(id)) map.setLayoutProperty(id, 'visibility', on ? 'visible' : 'none'); }
  function select(id = '') { selected = id || ''; if (map.getLayer(JUNCTION_SELECTED)) map.setFilter(JUNCTION_SELECTED, ['==', ['get', 'id'], selected]); }
  function dispose() {
    if (map.getLayer(JUNCTION_LAYER)) { map.off('click', JUNCTION_LAYER, click); map.off('mouseenter', JUNCTION_LAYER, enter); map.off('mouseleave', JUNCTION_LAYER, leave); map.removeLayer(JUNCTION_LAYER); }
    if (map.getLayer(JUNCTION_SELECTED)) map.removeLayer(JUNCTION_SELECTED);
    if (map.getSource(JUNCTION_SOURCE)) map.removeSource(JUNCTION_SOURCE);
    if (map.hasImage?.(IMAGE)) map.removeImage(IMAGE);
    added = false;
  }
  return {setData, setVisible, select, dispose, get added() { return added; }};
}

/**
 * HTML labels for areas (province chips): name + count badge. Collision-managed against each other and the map
 * chrome; shown only inside [minZoom, maxZoom). `areas`: [{id, name, count, state, quiet, feature|labelPoint}].
 */
export function installAreaLabels(map, container, {onSelect, reservedBottom = () => 0, className = 'area-label', hostId = 'area-labels', hostLabel = 'พื้นที่บนแผนที่', minZoom = 0, maxZoom = Infinity, verb = 'กดเพื่อสำรวจ', unit = 'ตอนและสาย'} = {}) {
  const host = document.createElement('div');
  host.id = hostId;
  host.className = 'area-labels';
  host.setAttribute('aria-label', hostLabel);
  container.append(host);
  let labels = [], frame = 0;
  const overlaps = (a, b) => a.left < b.right && a.right > b.left && a.top < b.bottom && a.bottom > b.top;

  function layout() {
    const width = container.clientWidth, height = container.clientHeight - reservedBottom();
    const panel = container.closest('.map-panel'), rect = container.getBoundingClientRect();
    const chrome = panel ? [...panel.querySelectorAll('.map-toolbar, .mode-bar, .mode-menu, .map-legend, .map-status, .map-aha, .ray-status, .maplibregl-ctrl-top-right')]
      .filter(e => e.offsetWidth && e.offsetHeight)
      .map(e => { const b = e.getBoundingClientRect(); return {left: b.left - rect.left - 4, right: b.right - rect.left + 4, top: b.top - rect.top - 4, bottom: b.bottom - rect.top + 4}; }) : [];
    const placed = [];
    const zoom = map.getZoom();
    const inWindow = zoom >= minZoom && zoom < maxZoom;
    for (const e of labels) {
      const p = map.project(e.center);
      e.button.hidden = !(e.visible && inWindow && p.x > 0 && p.x < width && p.y > 48 && p.y < height);
      if (e.button.hidden) continue;
      const w = e.button.offsetWidth, h = e.button.offsetHeight;
      let position = null;
      for (const [dx, dy] of [[0, 0], [0, -30], [0, 30], [-40, 0], [40, 0], [0, -60], [0, 60]]) {
        const x = p.x + dx, y = p.y + dy;
        const box = {left: x - w / 2 - 4, right: x + w / 2 + 4, top: y - h / 2 - 3, bottom: y + h / 2 + 3};
        if (box.left < 4 || box.right > width - 4 || box.top < 48 || box.bottom > height || placed.some(b => overlaps(box, b)) || chrome.some(b => overlaps(box, b))) continue;
        position = {x, y, box};
        break;
      }
      e.button.hidden = !position;
      if (position) { e.button.style.left = `${position.x}px`; e.button.style.top = `${position.y}px`; placed.push(position.box); }
    }
  }
  const schedule = () => { cancelAnimationFrame(frame); frame = requestAnimationFrame(layout); };

  function update(areas, {selectedId = '', visible = true, LngLatBounds} = {}) {
    host.replaceChildren();
    labels = [];
    for (const a of areas) {
      if (a.state === 'out_of_scope') continue;
      const button = document.createElement('button');
      button.type = 'button';
      button.className = `${className} is-${a.state}${a.id === selectedId ? ' is-selected' : ''}${a.quiet ? ' is-quiet' : ''}${a.state === 'measured_zero' ? ' is-zero' : ''}`;
      button.innerHTML = `<span class="label-name"></span><span class="label-count data-number" aria-hidden="true"></span>`;
      button.querySelector('.label-name').textContent = a.name;
      button.querySelector('.label-count').textContent = String(a.count);
      button.setAttribute('aria-label', `${a.name}: ${a.count} ${unit} ${verb}`);
      button.title = `${a.name} · ${a.count} ${unit}`;
      button.setAttribute('aria-pressed', String(a.id === selectedId));
      button.onclick = () => onSelect?.(a.id);
      const center = a.labelPoint || (a.feature ? featureBounds(a.feature, LngLatBounds).getCenter().toArray() : [a.longitude, a.latitude]);
      host.append(button);
      labels.push({button, center, visible});
    }
    schedule();
  }
  map.on('move', schedule);
  map.on('resize', schedule);
  return {update, layout: schedule, dispose() { cancelAnimationFrame(frame); map.off('move', schedule); map.off('resize', schedule); host.remove(); }};
}
