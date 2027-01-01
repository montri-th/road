/**
 * CityMETER · Road — application orchestration.
 *
 * One committed selection drives everything (the Transit pattern). Record scopes:
 *   scope — drawn records (DOH FY2568 control sections, DRR FY2569 lines, EXAT systems and, from 0.3.0, the lines
 *           of the BMA official road map) after the search, type,
 *           agency and province filters, BEFORE any route selection: the comparison base of the first finding, the
 *           charts and the province chips.
 *   base  — scope narrowed to the open route (if any): the table and the counts.
 *
 * Traffic: two series that are never mixed — DOH 2568 (per control-section line) and DRR FY2569 (per route), the
 * agencies' full tables from 0.3.0. One is read at a time (state.series); its records are thick lines in 2D, coloured by
 * the LDS `activity` 41-sample LUT on a log scale within the series' own range; bars in 3D and pins (the keyboard way
 * in) go to the busiest MARK_LIMIT records of the scope and to every record of an open route (thousands of DOM pins and
 * meshes would not keep a phone responsive; the lines carry every value).
 *
 * Focus (state.focusMode):
 *   auto  — default overview: the busiest three records of the series in the scope are the camera focus;
 *   none  — ?focus=all: the camera frames the whole scope.
 * A route (n=route:<id>) or a record (e=section:<id>) carries the detail; the other routes go quiet.
 *
 * Map: MapLibre (paper basemap, province frames, road lines by type, traffic lines) plus one three.js custom layer
 * (js/scene.js) for the traffic bars and the focus massing. Optional layer: road reports of the last 30 days from
 * CityMETER production's Traffic Incidents (iTIC via Longdo), off by default, fetched when switched on.
 * URL state (own names inside): q, type, agency, province, route, section, series, layers, focus, view, view3d —
 * written in the shared grammar d · at · e · n · f.* · focus · view · v3d by citymeter-shell (js/shell/url.js);
 * opening a route or a record adds one browser history entry (the back button goes up a level).
 */
import {registerDataNames, keepThaiNames} from './lang.js';
import {decodeSections, buildRoutes, filterSections, summarize, lutIndex, lutValue, provinceByCode, PROVINCE_LIST, highwayNumber, countNearLine, SERIES, thaiDate} from './model.js';
import {decodePolyline} from './polyline.js';
import {computeInsight, agencyRanking, buildRouteProfile, buildSectionDetail} from './profile-model.js';
import {renderOverview, renderRoute, renderSection, renderJunction, renderFilterChips, typeSwatch, link, esc, num, dec} from './panel.js';
import {indexJunctions, junctionSummary, junctionFeatures, surveysAt, hasPoint as junctionPoint, periodLabel} from './junctions.js';
import {renderInsightChart} from './charts.js';
import {loadAccidentPattern, loadSpeedPattern, loadMonthlyFile, MONTHLY_SETS, SPEED_DISTRICTS, districtByKey} from './time-patterns.js';
import {plazaDocs, lengthDocs, vehiclesHtml, VEHICLES_FILE} from './trend-view.js';
import {LANG} from './shell/i18n.js';
import {rankByShare, quantile, hasMotorcycle, sharesFor, pct} from './mix.js';
import {loadMapLibrary, loadThree} from './vendors.js';
import {installStationPins} from './pins.js';
import {installRoadLines, roadLinesAttribution, installReportLayer, installJunctionLayer, junctionAt, installAreaLabels, installOsmContext, REPORT_KINDS, ROAD_LAYERS, OSM_HIT, OSM_MAJOR_HIT, OSM_CLASS} from './map-layers.js';
import {installProvinceLayers} from './provinces.js';
import {buildMapStyle, basemapPalette, TILEJSON_URL, MASSING_BEFORE, SOURCE_ID} from './map-style.js';
import {installMassing} from './massing.js';
import {installScene} from './scene.js';
import {presetFor, applyPreset, fitPitched} from './camera.js';
import {buildBreadcrumb, renderBreadcrumb, breadcrumbText} from './breadcrumb.js';
import {createCodec, createNavigator} from './shell/url.js';
import {mapBudget, budgetPixelRatio, reloadOnContextLoss, mapTrouble} from './shell/maplibre-guard.js';
import {pageTitle} from './shell/title.js';
import {installFinder} from './shell/finder.js';
import * as FIND from './find.js';
import {createMarket} from './shell/market.js';
import {pageFreshness} from './shell/fresh-line.js';
import {FAMILIES, inkFor} from './scales.js';
import {BMA_TRAFFIC_URL, decodeBmaTraffic, placeStretches, isRecord, bmaSeriesMeta, bmaClassInfo, bmaCoverage, bmaChangeBlock, tenYearReadout} from './bma-counts.js';
import {ESTIMATES_URL, LEVEL_FILLS, decodeEstimates, estimateCounts, estimateLegend, osmLevelNote, publishedRow} from './estimates.js';

const freshness = pageFreshness();        // which source waits for its next round (data/freshness.json)

const $ = id => document.getElementById(id);
const FIELDS = ['search', 'type', 'agency', 'province'];
const AGENCY_OF = Object.freeze({doh: 'AGENCY:TH:DOH', drr: 'AGENCY:TH:DRR', exat: 'AGENCY:TH:EXAT', bma: 'AGENCY:TH:BMA', pty: 'AGENCY:TH:PATTAYA', lao: ''});
const AGENCY_LABEL = Object.freeze({doh: 'กรมทางหลวง', drr: 'กรมทางหลวงชนบท', exat: 'การทางพิเศษแห่งประเทศไทย', bma: 'กรุงเทพมหานคร', pty: 'เมืองพัทยา', lao: 'ถนนในทะเบียนเทศบาล (นำร่อง)'});
/** Bars and pins: the busiest records of the series in the scope (plus every record of an open route). */
const MARK_LIMIT = 150;
/** Bangkok's counts stand side by side in one city (0.9.0): fewer bars there, or they hide the lines that carry every value. */
const markLimit = () => (state.series === 'bma' ? 50 : MARK_LIMIT);
/** The chart lists the busiest rows of the scope; the table and the lines carry the rest. */
const CHART_LIMIT = 30;
const SERIES_IDS = SERIES;
/** The series the page has: Bangkok's counts are a file of their own, and without it the page keeps the other three. */
const hasSeries = id => SERIES_IDS.includes(id) && Boolean(state.seriesMeta[id]);
const VIEWS = Object.freeze(['traffic', 'agencies', 'length', 'time']);
/** T-11: rank the chosen series by volume, or by the heavy or motorcycle share inside it (never across series). */
const RANKS = Object.freeze(['volume', 'heavy', 'motorcycle']);
const BANGKOK = {center: [100.56, 13.76], zoom: 10.4};
/** Province chips show only at the country scale: around the first finding they would cover its bars. */
const PROVINCE_CHIPS_MAX_ZOOM = 8;
/** Focus massing: the ring drawn around each focused record's halfway point. */
const FOCUS_RADIUS_M = 700;
/** Road reports (production Traffic Incidents, iTIC via Longdo): the window and the distance counted near a line. */
const REPORT_IDS = Object.freeze(Object.keys(REPORT_KINDS));
const REPORT_API = 'https://landometer.com/api/v2/citymeter-v3/trafficIncident/points';
const REPORT_DAYS = 30;
const NEAR_M = 200;
const reduced = () => matchMedia('(prefers-reduced-motion: reduce)').matches;
const mobilePortrait = () => matchMedia('(max-width: 760px) and (orientation: portrait)').matches;
const animate = () => !reduced();

const state = {
  data: null, sections: [], sectionById: new Map(), routeById: new Map(), typeById: new Map(), agencyById: new Map(), sourcesById: new Map(),
  statusByRoute: new Map(), trafficById: new Map(), seriesMeta: {}, geometry: new Map(), bbox: new Map(), features: [], logos: {}, provinces: null,
  scope: [], records: [], base: [], scopeIds: new Set(),
  routeId: '', series: 'doh', view: 'traffic', page: 0, rankBy: 'volume',
  focusMode: 'auto', panel: {mode: 'overview', id: ''}, history: [],
  map: null, loaded: false, mapTheme: '', initialCameraDone: false, tileTemplate: '', lastPreset: '',
  view3d: true, layers: Object.fromEntries(REPORT_IDS.map(k => [k, false])), reports: {},
  // Roads of OpenStreetMap as quiet context (0.4.0), on unless the address says `noosm`.
  osmRoads: true,
  pins: null, lines: null, reportLayer: null, provinceLayers: null, provinceLabels: null, provinceModel: null, massing: null, scene: null, THREE: null,
  // Filled-in traffic values (0.8.0, data/estimates.json): loaded after the first screen, null until then or when it
  // fails. On unless the address says `noest`; the expected levels of OSM context roads are experimental and off unless
  // the address says `est4` (no road of that group has a count to test against).
  estimates: null, estimatesOn: true, osmEstimatesOn: false,
  // Bangkok's own counts on its roads and the estimates of its main roads (0.9.0, data/bma-traffic.json): a fourth series,
  // read with the page's data. seriesPicked: the reader chose the series (else the Bangkok view opens on Bangkok's).
  bma: null, seriesPicked: false,
  // Vehicle classes per traffic row (traffic plan T-02): loaded after the first screen, null until then or when it fails.
  trafficClasses: null, trafficClassesPromise: null, trafficClassesFailed: false,
  // Time patterns (traffic plan T-31, T-33), read from production when the time view is first shown. `source` is ''
  // until the reader picks one: the Bangkok view then opens on the speed drop, any other view on accident reports.
  time: {source: '', district: SPEED_DISTRICTS[0].key, accidents: {status: 'idle'}, speed: {}, monthly: {status: 'idle'}, year: {}},
  // TS-20: readings over several years — a motorway plaza (f.plaza) and its range, a length category and its range, and
  // the new-vehicle context of the overview read from Administrative Area's shared file.
  trend: {plaza: '', chip: '', cat: '', lengthChip: '', vehicles: {status: 'idle', doc: null}, vehiclesChip: ''}, lengths: null,
  // The BMA intersection counts (traffic plan T-34): read when the reader opens Bangkok, the pins or an intersection.
  junctions: {status: 'idle', index: null}, junctionsOn: false, junctionLayer: null, junctionData: false, panelShow: null,
  ready: false,
};

/* ---------- helpers ---------- */
const values = () => ({search: $('search').value.trim(), type: $('type').value, agency: $('agency').value, province: $('province').value});
// The municipal register roads (0.4.0 pilot) are several agencies: that choice filters on the kind of record.
const filterOf = f => ({search: f.search, type: f.type, agency: AGENCY_OF[f.agency] || '', kind: f.agency === 'lao' ? 'lao' : '', province: f.province});
const theme = () => document.documentElement.dataset.theme;
const announce = text => { $('announcement').textContent = text; };
const activeFilterCount = f => FIELDS.filter(k => f[k]).length;
const cssVar = (name, fallback) => getComputedStyle(document.documentElement).getPropertyValue(name).trim() || fallback;
const currentRoute = () => state.routeById.get(state.routeId) || null;
const currentSection = () => (state.panel.mode === 'section' ? state.sectionById.get(state.panel.id) || null : null);
/** The BMA intersection open in the panel (T-34), once its file is read. */
const currentJunction = () => (state.panel.mode === 'junction' ? state.junctions.index?.byId.get(state.panel.id) || null : null);
/** The route that carries the detail: the open route, else the open record's route. */
const focusRoute = () => currentRoute() || (currentSection() ? state.routeById.get(currentSection().routeId) || null : null);
const hasPoint = s => Number.isFinite(s?.lng) && Number.isFinite(s?.lat);
const typeColor = id => cssVar(`--${state.typeById.get(id)?.token || 'series-9'}-fill`, '#8AA4AA');
const routeShort = route => (route ? route.short : '');
const trafficRows = (series = state.series) => state.data?.traffic?.[series] || [];
const seriesRow = (s, series = state.series) => state.seriesMeta[series]?.rowsById.get(s?.id) || null;
/** The unit a series' table reports (DOH, DRR: คัน/วัน · EXAT: คัน/ปี, passages through its toll plazas). */
const unitOf = (series = state.series) => state.seriesMeta[series]?.unit || 'คัน/วัน';
const sheetOpen = () => mobilePortrait() && $('panel').classList.contains('is-open');
const cameraPreset = () => presetFor({view3d: state.view3d, mode: state.panel.mode === 'overview' ? 'overview' : 'detail', twoPoint: false});

/** A value as a list writes it: “≥” where the survey stood at the road's end and counted one direction (0.9.0). */
const counted = row => `${row.end ? '≥' : ''}${num(row.v)}`;

/** The LDS `activity` sample of a value inside its own series' range (same HEX on both themes). */
function fillFor(value, series = state.series) {
  const m = state.seriesMeta[series];
  const i = m ? lutIndex(value, m.min, m.max) : null;
  if (i == null) return null;
  const fill = FAMILIES.activity.lut[i];
  return {fill, ink: inkFor(fill), index: i};
}

/** How a record reads in one line: “ทล.7 แขวงคลองสองต้นนุ่น - พิมพา”, “นบ.3021 ถนนราชพฤกษ์ …”, “ทางพิเศษศรีรัช”. */
function sectionLabel(s) {
  if (!s) return '';
  if (s.kind === 'doh') return s.routeCode ? `ทล.${highwayNumber(s.routeCode)} ${s.name}` : s.name;
  if (s.kind === 'drr') return s.routeCode ? `${s.routeCode} ${s.name}` : s.name;
  if (s.kind === 'bma') return [s.name || 'ถนนไม่ระบุชื่อ', s.bmaDistrict ? `เขต${s.bmaDistrict}` : s.stretchOf ? 'ช่วงที่ไม่มีระเบียน' : ''].filter(Boolean).join(' · ');
  if (s.kind === 'pty') return `${s.name} · พัทยา`;
  if (s.kind === 'lao') return `${s.name} · ${s.unit}`;
  return state.routeById.get(s.routeId)?.name || s.name;
}

/* ---------- address (citymeter-shell, js/shell/url.js) ---------- */
// The page keeps its own parameter names inside; the shell writes them in the shared grammar. A route is a network
// (`n=route:DOH:0007`), a record the thing open (`e=section:ROADOBS:DOH:CL2568:…`, the research master's
// road_observation_id); a province is `at=BKK`. Filters are `f.q`, `f.type`, `f.agency`, `f.series`, `f.layers`.
// `road` is the product code in the dataset registry; production has not been checked for it, so the crumbs'
// production links carry no `d`.
const nav = createNavigator(createCodec({
  dataset: 'road', levels: ['P'], place: {province: 'province'},
  items: {section: 'section', intersection: 'intersection'}, networks: {route: 'route'}, filters: ['q', 'type', 'agency', 'series', 'layers', 'rank', 'time', 'plaza'],
  rename: {focus: 'focus', view: 'view', view3d: 'v3d'},
}), {onPop: restoreFromHistory});

function saveURL() {
  const f = values(), p = new URLSearchParams();
  if (f.search) p.set('q', f.search);
  if (f.type) p.set('type', f.type);
  if (f.agency) p.set('agency', f.agency);
  if (f.province) p.set('province', f.province);
  if (state.routeId) p.set('route', state.routeId);
  if (state.panel.mode === 'section' && state.panel.id) p.set('section', state.panel.id);
  if (state.panel.mode === 'junction' && state.panel.id) p.set('intersection', state.panel.id);
  if (state.series !== defaultSeries(f)) p.set('series', state.series);
  if (state.rankBy !== 'volume') p.set('rank', state.rankBy);
  if (state.focusMode === 'none') p.set('focus', 'all');
  if (state.view !== 'traffic') p.set('view', state.view);
  // f.time: accidents · a district (speed) · monthly or motorway, with the year chosen if any (motorway-2020).
  if (state.view === 'time' && state.time.source) p.set('time', state.time.source === 'speed' ? state.time.district : `${state.time.source}${state.time.year[state.time.source] ? `-${state.time.year[state.time.source]}` : ''}`);
  // f.plaza (TS-20): the motorway plaza whose years the time view shows, by the DOH table's own id (7:บางบ่อ).
  if (state.view === 'time' && state.time.source === 'motorway' && state.trend.plaza) p.set('plaza', state.trend.plaza);
  if (!state.view3d) p.set('view3d', '0');
  const on = [...REPORT_IDS.filter(k => state.layers[k]), ...(state.junctionsOn ? ['junctions'] : []), ...(state.osmRoads ? [] : ['noosm']),
    ...(state.estimatesOn ? [] : ['noest']), ...(state.osmEstimatesOn ? ['est4'] : [])];
  if (on.length) p.set('layers', on.join(','));
  nav.commit(p);
}

/* ---------- theme ---------- */
function scenePalette() {
  return {
    lineQuiet: cssVar('--scene-line-quiet', '#B4BDB7'), edge: cssVar('--map-marker-stroke', '#182327'),
    hover: cssVar('--map-hover-stroke', '#347DA8'), selected: cssVar('--map-selected-stroke', '#176B82'), shadowOpacity: Number(cssVar('--scene-shadow-opacity', '0.2')) || 0.2,
  };
}
function applyTheme() {
  const value = $('theme').value;
  const next = value === 'auto' ? (matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light') : value;
  document.documentElement.dataset.theme = next;
  try { localStorage.setItem('citymeter-road-theme', value); } catch {}
  if (state.ready) { renderPanel(); renderLegend(); updatePins(); }
  if (state.map && next !== state.mapTheme) {
    state.loaded = false;
    disposeSpatial();
    state.mapTheme = next;
    state.map.setStyle(buildMapStyle(next), {diff: false});
  }
  if (state.data) drawChart();
}

/* ---------- selection ---------- */
function update({fit = false} = {}) {
  const f = values();
  if (!state.seriesPicked) state.series = defaultSeries(f);
  state.scope = filterSections(state.sections, filterOf(f), {routeById: state.routeById});
  state.scopeIds = new Set(state.scope.map(s => s.id));
  // What the page counts and lists are records of the sources; the map also draws the stretches the BMA map holds that no
  // record speaks of (0.9.7, js/bma-counts.js placeStretches).
  state.records = state.scope.filter(isRecord);
  const route = currentRoute();
  state.base = route ? state.records.filter(s => s.routeId === route.id) : state.records;
  state.page = 0;

  // Keep the panel honest: a route that no longer exists closes; an open route shows its panel.
  if (state.panel.mode === 'section' && !state.sectionById.has(state.panel.id)) state.panel = route ? {mode: 'route', id: route.id} : {mode: 'overview', id: ''};
  if (state.panel.mode === 'route' && !route) state.panel = {mode: 'overview', id: ''};
  if (route && state.panel.mode === 'overview') state.panel = {mode: 'route', id: route.id};
  const jx = state.junctions;
  if (state.panel.mode === 'junction' && (jx.status === 'error' || (jx.status === 'ready' && !jx.index.byId.has(state.panel.id)))) state.panel = {mode: 'overview', id: ''};

  $('result-count').textContent = num(state.base.length);
  $('filter-count').textContent = activeFilterCount(f) ? String(activeFilterCount(f)) : '';
  $('filter-chips').innerHTML = renderFilterChips(f, {
    type: Object.fromEntries(state.data.types.map(t => [t.id, t.th])),
    agency: AGENCY_LABEL,
    route: () => '',
    province: Object.fromEntries(PROVINCE_LIST.map(p => [p.code, p.th])),
  });
  renderPanel();
  renderLegend();
  updatePins();
  if (state.loaded) {
    updateSpatialLayers();
    if (fit) fitMap();
    else if (state.lastPreset && cameraPreset() !== state.lastPreset) applyPreset(state.map, cameraPreset(), {animate: animate()});
    state.lastPreset = cameraPreset();
  }
  drawChart();
  renderTable();
  saveURL();
  announce(`พบ ${num(state.base.length)} ตอนและสายบนแผนที่`);
}

/** The record a row is marked on inside a set: its own record, else the first other drawn line of its route (`ids`). */
const rowIds = r => r.ids || (r.id ? [r.id] : []);
const anchorIn = (r, ids) => rowIds(r).find(id => ids.has(id) && hasPoint(state.sectionById.get(id))) || '';

/** Traffic rows of the current series with a drawn record in the scope (rank order), each anchored on that record. */
function inScopeTraffic(series = state.series) {
  const out = [];
  for (const r of trafficRows(series)) {
    const id = anchorIn(r, state.scopeIds);
    if (id) out.push(id === r.id ? r : {...r, id});
  }
  return out;
}

function pinRow(s, row) {
  // Bangkok's series (0.9.0): a bridge is named by the survey, and a count at a road's end has no rank.
  return {id: s.id, index: s.index, lng: s.lng, lat: s.lat, name: s.name, value: row?.v ?? null, rank: row?.end ? null : row?.rank ?? null, end: Boolean(row?.end), as: row?.bridge ? row.n : ''};
}

/**
 * Pins are the keyboard and screen-reader way into the map: the records of the current traffic series in the scope;
 * with a route open, its records carry the detail and the series' other records stay as quiet context.
 */
function updatePins() {
  if (!state.pins) return;
  const route = focusRoute();
  const traffic = inScopeTraffic().slice(0, markLimit());
  if (route) {
    const rows = route.sections.filter(hasPoint).map(s => pinRow(s, seriesRow(s)));
    const ids = new Set(rows.map(r => r.id));
    state.pins.update(rows, {contextRows: traffic.filter(r => !ids.has(r.id)).map(r => pinRow(state.sectionById.get(r.id), r))});
  } else {
    state.pins.update(traffic.map(r => pinRow(state.sectionById.get(r.id), r)));
  }
  const sec = currentSection();
  if (sec) state.pins.select(sec.id);
}

/* ---------- breadcrumb ---------- */
function renderCrumbs() {
  const jn = currentJunction();
  if (jn) {
    const crumbs = buildBreadcrumb({provinceCode: 'BKK', section: {id: jn.id, name: jn.name}});
    $('crumbs').innerHTML = renderBreadcrumb(crumbs);
    document.title = pageTitle(`ทางแยก ${jn.name}`);
    return crumbs;
  }
  const sec = currentSection();
  const route = state.panel.mode === 'route' ? currentRoute() : sec ? state.routeById.get(sec.routeId) : null;
  const routeCrumb = route && (state.panel.mode === 'route' || route.sections.length > 1) ? {id: route.id, name: route.short} : null;
  // A record's crumb keeps the province in view when its line passes it, else the province of its halfway point.
  const inView = $('province').value;
  const provinceCode = sec ? (inView && sec.provinceCodes.includes(inView) ? inView : sec.provinceCode) : inView || '';
  const crumbs = buildBreadcrumb({provinceCode, route: routeCrumb, section: sec ? {id: sec.id, name: sec.kind === 'exat' ? route?.name || sec.name : sec.name} : null});
  $('crumbs').innerHTML = renderBreadcrumb(crumbs);
  // Tab title: what the view shows, then the product, ≤ 60 characters (LDS FAVICON-01, js/shell/title.js).
  document.title = pageTitle(sec ? sectionLabel(sec) : state.panel.mode === 'route' && route ? route.name : `ถนน ${crumbs[crumbs.length - 1].label}`);
  return crumbs;
}

/* ---------- panel ---------- */
/** Status evidence that says something is changing (trial, opening, closure, works, a future announcement), newest
 * first; one row per announcement (the same words, dates and source), naming every road it covers; inside a filter
 * only rows linked to a route in the scope. */
function changeRows({limit = 5} = {}) {
  const filtered = activeFilterCount(values()) > 0;
  const routes = filtered ? new Set(state.scope.map(s => s.routeId)) : null;
  const groups = new Map();
  const when = s => s.from || s.published || '';
  for (const s of [...state.data.status].sort((a, b) => when(b).localeCompare(when(a)))) {
    if (!['trial', 'future', 'open', 'restrict', 'progress'].includes(s.tone)) continue;
    if (routes && !(s.route && routes.has(s.route))) continue;
    const key = [s.th, s.from, s.published, s.url].join('|');
    if (!groups.has(key)) groups.set(key, {...s, items: []});
    const g = groups.get(key);
    if (!g.items.some(i => i.road === s.road)) g.items.push({road: s.road, route: s.route});
  }
  return [...groups.values()].slice(0, limit);
}

/** Drawn records and routes per province in the scope (the province crumb's own count). */
function provinceRows() {
  const by = new Map();
  for (const s of state.records) {
    for (const code of new Set([...s.provinceCodes, s.surveyProvince].filter(Boolean))) {
      const e = by.get(code) || {code, name: provinceByCode(code)?.th || code, stations: 0, routes: new Set()};
      e.stations++;
      e.routes.add(s.routeId);
      by.set(code, e);
    }
  }
  return [...by.values()].map(e => ({...e, lines: e.routes.size})).sort((a, b) => b.stations - a.stations || a.name.localeCompare(b.name, 'th'));
}

/**
 * The vehicle mix the panels draw (traffic plan T-10): the classes of a traffic row by series and rank, the contract's
 * groups from data/traffic-classes.json meta, and the ink inkFor() gives for the light and heavy fills of this theme.
 */
function mixContext() {
  const tc = state.trafficClasses;
  return {
    state: tc ? 'ready' : state.trafficClassesFailed ? 'failed' : 'loading',
    info: tc?.meta?.series || {},
    cellsFor: (series, rank) => tc?.series?.[series]?.get(rank) || null,
    ink: {light: inkFor(cssVar('--border-default', '#C9D0CB')), heavy: inkFor(cssVar('--series-5-fill', '#7BD0A3'))},
  };
}

/**
 * T-11: `rows` of the chosen series ranked by the share `state.rankBy` names, or null when the ranking is by volume or the
 * classes are not here. The low-volume cut is the series' 10th percentile over the whole series (js/mix.js quantile).
 */
function shareRanking(rows, key = state.rankBy, series = state.series) {
  const tc = state.trafficClasses;
  if (key === 'volume' || !tc) return null;
  const info = tc.meta?.series?.[series], byRank = tc.series?.[series];
  if (!info || !byRank) return null;
  const cut = quantile(trafficRows(series).map(r => r.v), 0.1);
  return {...rankByShare(rows, {info, cellsFor: rank => byRank.get(rank) || null, key, cut}), by: key, cut, has: key !== 'motorcycle' || hasMotorcycle(info)};
}

/** What the chart and the first finding say about the ranking: by what, how many, the cut, the file's state. */
function rankInfo(ranking) {
  return {by: ranking ? ranking.by : 'volume', state: state.trafficClasses ? 'ready' : state.trafficClassesFailed ? 'failed' : 'loading',
    n: ranking?.rows.length ?? 0, cut: ranking?.cut ?? null, missing: ranking?.missing ?? 0, has: ranking?.has ?? true};
}

function panelContext() {
  return {types: state.typeById, logos: state.logos, agencies: state.agencyById, fillFor, series: state.series, seriesMeta: state.seriesMeta,
    pattaya: state.data.meta.pattaya || {}, lao: state.data.meta.lao || {}, bma: state.data.meta.bma || null, mix: mixContext(), junctionsOn: state.junctionsOn,
    // 0.8.0: the filled-in values of lines with no count, shown while their layer is on.
    estimates: state.estimatesOn ? state.estimates : null,
    // 0.9.0: Bangkok's counts and estimates; the estimates follow the same switch.
    bmaTraffic: state.bma, showFilled: state.estimatesOn};
}

// Reading the market (shared shell, js/shell/market.js): the area on screen, or the whole country without one, or the stretch of road or the crossing that is open.
const market = createMarket({fetchJSON, dataset: 'road'});
function marketView() {
  const {mode} = state.panel, s = mode === 'section' && currentSection(), j = mode === 'junction' && currentJunction();
  if (s) return hasPoint(s) ? {lon: s.lng, lat: s.lat, province: s.provinceCode || ''} : {code: s.provinceCode || ''};
  if (j) return Number.isFinite(j.lon) && Number.isFinite(j.lat) ? {lon: j.lon, lat: j.lat, province: 'BKK'} : {code: 'BKK'};        // the crossings are Bangkok's own survey
  return mode === 'overview' ? {code: $('province').value || 'TH'} : null;
}

function renderPanel() {
  const view = $('panel-view');
  const mode = state.panel.mode;
  renderCrumbs();
  let html = '';
  if (mode === 'route') {
    html = renderRoute(buildRouteProfile(currentRoute(), {scopeIds: state.scopeIds, statusByRoute: state.statusByRoute, trafficById: state.trafficById}), panelContext());
  } else if (mode === 'section') {
    html = renderSection(buildSectionDetail(currentSection(), {routeById: state.routeById, trafficById: state.trafficById, sourcesById: state.sourcesById, statusByRoute: state.statusByRoute, series: state.seriesMeta}), panelContext());
  } else if (mode === 'junction') {
    const ix = state.junctions.index;
    html = ix ? renderJunction(junctionSummary(currentJunction(), ix.meta), {meta: ix.meta, mix: mixContext(), others: surveysAt(ix, currentJunction()), hasLine: id => state.sectionById.has(id), bmaTraffic: state.bma, fillFor})
      : '<section class="detail-head station"><button type="button" class="btn quiet back" data-action="back">กลับ</button><p class="hint">กำลังโหลดทางแยกที่ สจส. สำรวจ</p></section>';
  }
  if (wantsJunctions() && state.junctions.status === 'idle') loadJunctions().catch(() => {});
  if (!html) {
    const ranking = shareRanking(inScopeTraffic());
    const insight = computeInsight(ranking ? ranking.rows : trafficRows(), {sectionById: state.sectionById, scopeIds: state.scopeIds, top: 3, meta: state.seriesMeta[state.series]});
    insight.rank = rankInfo(ranking);
    const summary = summarize(state.scope);
    html = renderOverview({
      insight, series: state.series, seriesMeta: state.seriesMeta, summary: {...summary, unit: 'ตอนและสายบนแผนที่'},
      agencies: agencyRanking(state.data.agencyGroups), logos: state.logos, types: state.data.types, typeCounts: summary.byType,
      provinces: $('province').value ? [] : provinceRows(), status: changeRows(), focusMode: state.focusMode, asOf: state.data.meta.asOf,
      provinceName: provinceByCode($('province').value)?.th || '', counts: state.data.meta.counts, routeById: state.routeById, fillFor,
      filtered: activeFilterCount(values()) > 0,
      // Pattaya City (0.3.0): what is known and the roads with no line yet, when the reader filters on the city.
      pattaya: values().agency === 'pty' ? state.data.meta.pattaya : null,
      bma: state.data.meta.bma || null,
      // Municipal register pilot (0.4.0): per municipality, drawn and held, when the reader filters on it.
      lao: values().agency === 'lao' ? state.data.meta.lao : null,
      // T-34: the intersections สจส. surveyed, in the Bangkok view or the country view with their pins on.
      junctions: junctionListShown() ? {index: state.junctions.index, on: state.junctionsOn, status: state.junctions.status} : null,
      // TS-20: new vehicle registrations of the province in view (or the country), when the shared file is there.
      vehicles: vehiclesBlock(),
      // 0.8.0: how far the traffic values of the series' own lines go in the filter.
      coverage: coverageOf(state.scope),
      // 0.9.0: ten years at the same Bangkok places, beside Bangkok's own series.
      change: state.series === 'bma' && ['', 'BKK'].includes($('province').value) ? bmaChangeBlock(state.bma) : '',
    });
    renderMapAha(insight);
  } else {
    $('map-aha').hidden = true;
  }
  view.innerHTML = html;
  market.mount(view, marketView());
  view.dataset.mode = mode;
  if (mode === 'section') renderSectionReports();
  const key = `${mode}:${state.panel.id}:${state.routeId}:${$('province').value}`;
  if (key !== renderPanel.lastKey) $('panel').scrollTop = 0;
  renderPanel.lastKey = key;
  showPart(view);
}

/**
 * A place opened from the ten-year list shows its ten years, not the top of its panel (0.9.1). The wish waits while the
 * survey file loads and ends once it is met or another panel is open.
 */
function showPart(view) {
  const wish = state.panelShow;
  if (!wish) return;
  if (state.panel.mode !== 'junction' || state.panel.id !== wish.id) { state.panelShow = null; return; }
  const part = view.querySelector(`#${wish.show}-title`)?.closest('section'), panel = $('panel');
  if (!part) return;
  state.panelShow = null;
  // What stays in place over the scrolling part: the panel's head, on a phone the sheet's close button.
  const head = Math.max(0, ...[...panel.children].filter(e => getComputedStyle(e).position === 'sticky').map(e => e.offsetHeight));
  panel.scrollTop += part.getBoundingClientRect().top - panel.getBoundingClientRect().top - head - 8;      // room for the marks above Thai letters
}

/** The compact first finding over the map (phone): the busiest record of the series, then two actions. */
function renderMapAha(insight) {
  const el = $('map-aha');
  const first = insight.lead[0];
  if (!first) { el.hidden = true; return; }
  el.hidden = $('panel').classList.contains('is-open');
  const meta = state.seriesMeta[state.series];
  const c = fillFor(first.v);
  const crumb = `<p class="map-aha-crumb">${esc(breadcrumbText(buildBreadcrumb({provinceCode: $('province').value})))}</p>`;
  // T-11: ranked by a share, the map's first finding says the share (the colour chip of a volume would mislead).
  const by = insight.rank?.by || 'volume';
  const head = by === 'volume'
    ? `<i class="volume-chip" style="background:${esc(c?.fill || '')}" aria-hidden="true"></i><span class="data-number">${counted(first)}</span> ${esc(unitOf())}`
    : `<i class="mix-swatch ${by === 'heavy' ? 'is-heavy' : 'is-moto'}" aria-hidden="true"></i><span class="data-number">${esc(pct(first.share))}</span> <span>${by === 'heavy' ? 'รถหนัก' : 'จักรยานยนต์'}</span>`;
  el.innerHTML = `<div>${crumb}<h2>${head} · <span>${esc(routeShort(state.routeById.get(first.section.routeId)))}</span></h2><p>${esc(first.section.name)} · ${esc(meta.label)} ${meta.fiscal ? 'ปีงบ ' : ''}${esc(String(meta.year))}</p></div>${state.focusMode === 'auto'
    ? '<button type="button" class="btn" data-action="clear-focus">ดูทั้งหมด</button>'
    : '<button type="button" class="btn primary" data-action="explore-top">โฟกัส</button>'}`;
}

/** A year of a ten-year chart: say its count, and lead to the survey when its file is here (js/bma-counts.js). */
function pickTenYear(button) {
  const fig = button.closest('.ten-year');
  for (const b of fig.querySelectorAll('button.ten-col')) b.setAttribute('aria-pressed', String(b === button));
  fig.querySelector('.ten-readout').innerHTML = tenYearReadout({year: button.dataset.id, v: button.dataset.v, survey: button.dataset.survey});
}

function pushHistory() { state.history.push({...state.panel, route: state.routeId}); if (state.history.length > 20) state.history.shift(); }

/* ---------- BMA intersections (traffic plan T-34) ---------- */
const JUNCTIONS_URL = 'data/bma-intersections.json';
/** The overview lists the surveyed intersections in Bangkok, and in the country view while their pins are on. */
const junctionListShown = () => state.panel.mode === 'overview' && ($('province').value === 'BKK' || (state.junctionsOn && !$('province').value));
const wantsJunctions = () => state.panel.mode === 'junction' || state.junctionsOn || junctionListShown();
let junctionLoad = null;
function loadJunctions() {
  if (state.junctions.status === 'ready') return Promise.resolve(state.junctions.index);
  if (!junctionLoad) {
    state.junctions = {status: 'loading', index: null};
    junctionLoad = fetchJSON(JUNCTIONS_URL).then(set => {
      const index = indexJunctions(set);
      // Intersection and road names have no English in the source: they stay Thai on the English page.
      keepThaiNames([...index.rows.map(r => r.name), ...index.rows.flatMap(r => r.approaches.map(a => a.name)), index.meta.source?.title]);
      state.junctions = {status: 'ready', index};
      refreshJunctionLayer();
      // Whatever asked for the file is drawn once it is read: an open intersection is framed, the overview's list filled.
      if (state.panel.mode === 'junction') {
        update({fit: true});
        const row = currentJunction();
        if (row) announce(`เลือกทางแยก${row.name}`);
      } else { renderPanel(); renderModeMenu(); }
      return index;
    }).catch(e => {
      junctionLoad = null;
      state.junctions = {status: 'error', index: null};
      state.junctionsOn = false;
      console.warn('BMA intersections', e);
      update();
      renderModeMenu();
      throw e;
    });
  }
  return junctionLoad;
}
/** The pins follow the switch; the ring follows the open intersection. */
function refreshJunctionLayer() {
  const layer = state.junctionLayer;
  if (!state.loaded || !layer) return;
  const ix = state.junctions.index;
  if (ix && !state.junctionData) { layer.setData(junctionFeatures(ix.rows)); state.junctionData = true; }
  layer.setVisible(state.junctionsOn);
  // One pin per place (0.9.0): an earlier survey opens under the pin of the place's latest one.
  const open = currentJunction();
  layer.select(open ? open.place || open.id : '');
}
function selectJunction(id, {fromMap = false, show = ''} = {}) {
  if (state.panel.mode !== 'junction' || state.panel.id !== id) pushHistory();
  state.panel = {mode: 'junction', id};
  state.panelShow = show ? {id, show} : null;
  state.routeId = '';
  // Opening an intersection shows the pins, so the open one is on the map with its ring.
  if (!state.junctionsOn) { state.junctionsOn = true; renderModeMenu(); }
  if (!fromMap || mobilePortrait()) openMobilePanel();
  // Read already: frame it now. Else the panel says it is loading, and the file's arrival frames it (loadJunctions).
  update({fit: state.junctions.status === 'ready'});
  const row = currentJunction();
  if (row) announce(`เลือกทางแยก${row.name}`);
}

function goBack() {
  // Every level is a browser history entry (citymeter-shell): go up the way the browser's button does.
  if (nav.canGoBack()) { nav.back(); return; }
  const previous = state.history.pop();
  state.routeId = previous?.route || '';
  state.panel = previous && previous.mode !== 'overview' ? {mode: previous.mode, id: previous.id} : {mode: 'overview', id: ''};
  update({fit: true});
}

function selectRoute(id, {fromMap = false} = {}) {
  const route = state.routeById.get(id);
  if (!route) return;
  if (state.panel.mode !== 'route' || state.routeId !== id) pushHistory();
  state.routeId = id;
  state.panel = {mode: 'route', id};
  // The phone's sheet opens before the camera moves, so the route is framed in the strip of map above it.
  if (!fromMap) openMobilePanel();
  update({fit: true});
  announce(`เลือก${route.name}`);
}

function selectSection(id, {fromMap = false, fly = true} = {}) {
  const s = state.sectionById.get(id);
  if (!s) return;
  if (state.panel.mode !== 'section' || state.panel.id !== id) pushHistory();
  // A record opened from its own route keeps the route open (the way back); another record leaves it.
  if (state.routeId && state.routeId !== s.routeId) state.routeId = '';
  state.panel = {mode: 'section', id};
  if (!fromMap || mobilePortrait()) openMobilePanel();
  update({fit: fly});
  announce(`เลือก${sectionLabel(s)}`);
}

function selectProvince(code) {
  if (![...$('province').options].some(o => o.value === code)) return;
  $('province').value = code;
  state.routeId = '';
  state.panel = {mode: 'overview', id: ''};
  state.history = [];
  update({fit: true});
  announce(`จังหวัด${provinceByCode(code)?.th || code}`);
}

function setSeries(id) {
  if (!hasSeries(id) || id === state.series) return;
  state.series = id;
  state.seriesPicked = true;
  update({fit: state.panel.mode === 'overview' && state.focusMode === 'auto'});
  announce(`ปริมาณจราจรของ${state.seriesMeta[id].label}`);
}

/** Bangkok, or its agency, opens on Bangkok's own counts (0.9.0); every other view on DOH's — until the reader picks one. */
const defaultSeries = f => (hasSeries('bma') && (f.province === 'BKK' || f.agency === 'bma') ? 'bma' : 'doh');

function setRank(id) {
  if (!RANKS.includes(id) || id === state.rankBy) return;
  if (id !== 'volume' && !state.trafficClasses) return;
  state.rankBy = id;
  update({fit: state.panel.mode === 'overview' && state.focusMode === 'auto'});
  announce(id === 'heavy' ? 'เรียงตามสัดส่วนรถหนัก' : id === 'motorcycle' ? 'เรียงตามสัดส่วนจักรยานยนต์' : 'เรียงตามปริมาณรถ');
}

function exploreTop() { state.focusMode = 'auto'; update({fit: true}); closeMobilePanel(); }
function clearFocus() { state.focusMode = 'none'; update({fit: true}); }

function resetToOverview({fit = true} = {}) {
  state.panel = {mode: 'overview', id: ''};
  state.routeId = '';
  state.history = [];
  update({fit});
}

function clearFilter(key) {
  if (key === 'all') { $('filters').reset(); resetToOverview(); return; }
  if ($(key)) $(key).value = '';
  update({fit: key !== 'search'});
}

function onPanelAction(event) {
  const chip = event.target.closest('[data-trend-chip]');
  if (chip) { state.trend.vehiclesChip = chip.dataset.trendChip; renderPanel(); return; }
  const target = event.target.closest('[data-action]');
  if (!target) return;
  const {action, id} = target.dataset;
  switch (action) {
    case 'select-route': selectRoute(id); break;
    case 'select-section': selectSection(id); break;
    case 'select-junction': selectJunction(id, {show: target.dataset.show || ''}); break;
    case 'select-province': selectProvince(id); break;
    case 'ten-year': pickTenYear(target); break;
    case 'change-group': { const g = target.closest('.change-block').querySelector(`[data-group="${id}"]`); g.open = !g.open; if (g.open) g.querySelector('summary').focus(); break; }
    case 'select-type': $('type').value = id; state.history = []; update({fit: true}); break;
    case 'series': setSeries(id); break;
    case 'rank': setRank(id); break;
    case 'back': goBack(); break;
    case 'explore-top': exploreTop(); break;
    case 'clear-focus': clearFocus(); break;
    case 'open-charts': openInsights(true); closeMobilePanel(); break;
    case 'open-table': $('results').hidden = false; closeMobilePanel(); $('toggle-table').focus({preventScroll: true}); break;
    case 'clear-filter': clearFilter(id); break;
    case 'toggle-layer': toggleLayer(id).then(() => renderSectionReports()); break;
    case 'crumb-country': $('province').value = ''; resetToOverview(); break;
    case 'crumb-province': $('province').value = id; resetToOverview(); break;
    case 'crumb-network': selectRoute(id); break;
    case 'crumb-site': if (state.panel.mode !== 'junction') selectSection(id); break;
    case 'crumb-expand': { const ol = target.closest('.crumbs'); ol.classList.add('is-expanded'); target.setAttribute('aria-expanded', 'true'); ol.querySelector('.crumb:not(.crumb-more)')?.focus({preventScroll: true}); break; }
    default: break;
  }
}

/* ---------- legend ---------- */
function renderLegend() {
  const meta = state.seriesMeta[state.series];
  // Short: the unit, the series as its switch names it (ทล. 2568 · ทช. 2569 · กทพ. 2568) and the scale.
  $('legend-title').textContent = `${unitOf()} · ${{doh: 'ทล.', drr: 'ทช.', exat: 'กทพ.', bma: 'กทม.'}[state.series] || meta.label} ${meta.year} · สีแบบลอการิทึม`;
  if ($('legend-bar-text')) $('legend-bar-text').textContent = `แท่งสูงตาม${unitOf()}`;
  if ($('legend-marks-text')) $('legend-marks-text').textContent = `หมุดและแท่ง = ${markLimit()} อันดับแรกในตัวกรอง`;
  $('legend-ramp').innerHTML = FAMILIES.activity.lut.map(c => `<i style="background:${c}"></i>`).join('');
  // Ticks of a series in the millions (EXAT, vehicles/year) read in millions so three fit a phone's legend (0.3.1).
  const tick = v => (meta.max >= 1e6 ? `${dec(v / 1e6)} ล้าน` : num(v));
  $('legend-min').textContent = `${meta.floor ? '≤' : ''}${tick(meta.min)}`;
  $('legend-max').textContent = tick(meta.max);
  // The middle tick of the log scale: the value at the ramp's centre.
  const mid = lutValue(0.5, meta.min, meta.max);
  if ($('legend-mid')) $('legend-mid').textContent = mid ? tick(Math.round(mid)) : '';
  for (const e of document.querySelectorAll(".legend-bar, .legend-traffic-line")) e.style.background = FAMILIES.activity.lut[30];
  $('legend-ramp').parentElement.title = `สีตามค่าในชุดนี้ (LDS activity 41 ระดับ สเกลลอการิทึม) จาก ${num(meta.min)} ถึง ${num(meta.max)} ${unitOf()} · ${num(meta.rows)} อันดับของ${meta.label} · สีเดียวกันทั้งสองธีม`;
  // 0.8.0: the dashed lines have a legend of their own (five levels, one definition), never the series' ramp.
  const filled = estimatesDrawn() || osmEstimatesDrawn();
  $('legend-estimates').hidden = !filled;
  $('legend-estimates').innerHTML = filled ? estimateLegend(state.series === 'bma' ? state.bma : state.estimates, {osm: osmEstimatesDrawn(), bma: state.series === 'bma'}) : '';
  const inScope = new Set(state.scope.map(s => s.typeId));
  $('type-items').innerHTML = state.data.types.filter(t => inScope.has(t.id)).map(t => `<span>${typeSwatch(t, {wide: true})}${esc(t.th)}</span>`).join('')
    + (state.osmRoads ? `<span><i class="osm-swatch" aria-hidden="true"></i>ถนนใน OSM · ยังไม่ทราบผู้ดูแล</span>` : '');
  const on = REPORT_IDS.filter(k => state.layers[k]);
  const junctions = state.junctionsOn ? '<span><i class="report-sym is-junctions" aria-hidden="true"></i>ทางแยกที่ สจส. สำรวจ</span>' : '';
  $('legend-reports').hidden = !on.length && !junctions;
  $('legend-reports').innerHTML = on.map(k => `<span><i class="report-sym is-${k}" aria-hidden="true"></i>${esc(REPORT_KINDS[k].th)}</span>`).join('') + (on.length ? '<span class="hint">รายงาน 30 วัน (iTIC)</span>' : '') + junctions;
  const panel = document.querySelector('.map-panel');
  panel.classList.toggle('is-3d', state.view3d);
  panel.classList.toggle('is-province-zoom', (state.map?.getZoom?.() ?? 12) < PROVINCE_CHIPS_MAX_ZOOM);
}

/* ---------- charts ---------- */
let chartDispose = null;
function chartTrafficRows() {
  const filtered = activeFilterCount(values()) > 0 || Boolean(state.routeId);
  const base = state.routeId ? new Set(state.scope.filter(s => s.routeId === state.routeId).map(s => s.id)) : state.scopeIds;
  // A row without a drawn line has no province or type to filter by: it is listed only when nothing is filtered.
  const out = [];
  for (const r of trafficRows()) {
    if (!r.id) { if (!filtered) out.push(r); continue; }
    const id = rowIds(r).find(x => base.has(x));
    if (id) out.push(id === r.id ? r : {...r, id});
  }
  return out;
}
/* ---------- new vehicles in the area (TS-20: Administrative Area's shared file, read beside this page) ---------- */
/**
 * The new-vehicle context of the overview: the province in view against the country, or the country. The file is
 * optional: read once when the overview first shows; a site without it (404) does not offer the section and says
 * nothing; another failure is said like any optional file.
 */
function vehiclesBlock() {
  const v = state.trend.vehicles;
  if (v.status === 'idle') {
    state.trend.vehicles = {status: 'loading', doc: null};
    fetchJSON(VEHICLES_FILE)
      .then(doc => { state.trend.vehicles = {status: 'ready', doc}; if (state.panel.mode === 'overview') renderPanel(); })
      .catch(e => {
        state.trend.vehicles = {status: e?.status === 404 ? 'absent' : 'error', doc: null};
        if (e?.status !== 404) { partial('vehicles'); console.warn('Optional dataset unavailable', VEHICLES_FILE, e); }
      });
    return '';
  }
  if (v.status !== 'ready') return '';
  const nameOf = at => (at === 'TH' ? (LANG === 'en' ? 'Thailand' : 'ประเทศไทย') : (LANG === 'en' ? provinceByCode(at)?.en : provinceByCode(at)?.th) || at);
  return vehiclesHtml(v.doc, {province: $('province').value, chip: state.trend.vehiclesChip, lang: LANG, nameOf});
}

/* ---------- time patterns (traffic plan T-31, T-33: production, read when opened) ---------- */
/** The Bangkok view opens on the speed drop of some of its districts; any other view on the country's accident reports. */
const timeSource = () => state.time.source || ($('province').value === 'BKK' ? 'speed' : 'accidents');
function loadTimeData() {
  const settle = () => { if (state.view === 'time') drawChart(); };
  if (MONTHLY_SETS[timeSource()]) {
    if (state.time.monthly.status !== 'idle') return;
    state.time.monthly = {status: 'loading'};
    // T-35 and T-36: the page's own file of Pattaya City's and DOH's open tables (built by scripts/build-data.py), read
    // when first opened. Intersection and plaza names stay Thai on the English page.
    loadMonthlyFile(fetchJSON)
      .then(({sets: data, file}) => {
        keepThaiNames(Object.values(data).flatMap(set => set.years.flatMap(y => [...y.steady, ...y.unsteady].map(r => r.name))));
        // TS-20: each plaza's months over every year of the table (a plaza named in the address that the file lacks falls back).
        const plazas = plazaDocs(file.motorway);
        if (state.trend.plaza && !plazas.byId.has(state.trend.plaza)) state.trend.plaza = '';
        state.time.monthly = {status: 'ready', data, plazas};
      },
        e => { console.warn('Monthly counts unavailable', e); state.time.monthly = {status: 'error'}; announce('อ่านไฟล์ปริมาณรถรายเดือนไม่สำเร็จ'); })
      .finally(settle);
    return;
  }
  if (timeSource() === 'accidents') {
    if (state.time.accidents.status !== 'idle') return;
    state.time.accidents = {status: 'loading'};
    loadAccidentPattern(fetchJSON)
      .then(data => { state.time.accidents = {status: 'ready', data}; announce('อ่านรายงานอุบัติเหตุตามวันและชั่วโมงแล้ว'); },
        e => { console.warn('Accident reports by time unavailable', e); state.time.accidents = {status: 'error'}; announce('อ่านรายงานอุบัติเหตุจาก CityMETER ไม่สำเร็จ'); })
      .finally(settle);
    return;
  }
  const key = state.time.district, district = districtByKey(key);
  if (!district || (state.time.speed[key] && state.time.speed[key].status !== 'idle')) return;
  state.time.speed[key] = {status: 'loading'};
  loadSpeedPattern(fetchJSON, district)
    .then(data => { state.time.speed[key] = {status: 'ready', data}; announce(`อ่านความเร็วของเขต${district.th}แล้ว`); },
      e => { console.warn(`Speed drop of ${key} unavailable`, e); state.time.speed[key] = {status: 'error'}; announce(`อ่านความเร็วของเขต${district.th}ไม่สำเร็จ`); })
    .finally(settle);
}
function onTimeSelect(selection) {
  if (selection.type === 'time-source') state.time.source = ['speed', 'monthly', 'motorway'].includes(selection.id) ? selection.id : 'accidents';
  if (selection.type === 'time-year' && MONTHLY_SETS[timeSource()] && /^\d{4}$/.test(selection.id)) state.time.year[timeSource()] = Number(selection.id);
  if (selection.type === 'time-district' && districtByKey(selection.id)) { state.time.source = 'speed'; state.time.district = selection.id; }
  if (selection.type === 'time-plaza' && state.time.monthly.plazas?.byId.has(selection.id)) { state.trend.plaza = selection.id; state.trend.chip = ''; }
  if (selection.type === 'trend-chip') state.trend.chip = selection.id;
  if (selection.type === 'time-retry') {
    if (timeSource() === 'accidents') state.time.accidents = {status: 'idle'};
    else if (MONTHLY_SETS[timeSource()]) state.time.monthly = {status: 'idle'};
    else state.time.speed[state.time.district] = {status: 'idle'};
  }
  saveURL();
  drawChart();
}
/** Open the chart tray on the time view (from the road reports menu: T-31's way in from the reports layer). */
function openTimeView(source) {
  state.view = 'time';
  state.time.source = source;
  setModeMenu(false);
  closeMobilePanel();
  saveURL();
  if ($('insight-content').hidden) openInsights(true); else drawChart();
  $('tab-time')?.focus();
}

/** On a phone the four tabs scroll sideways: keep the chosen one in view (0.6.0 added the fourth). */
function showActiveTab() {
  const tab = $('tab-' + state.view), row = tab?.parentElement;
  if (!row || $('insight-content').hidden || row.scrollWidth <= row.clientWidth) return;
  const t = tab.getBoundingClientRect(), r = row.getBoundingClientRect();
  if (t.left < r.left || t.right > r.right) row.scrollLeft += t.left - r.left - 8;
}
function drawChart() {
  if (!state.data) return;
  chartDispose?.(); chartDispose = null;
  for (const b of document.querySelectorAll('[data-view]')) b.setAttribute('aria-selected', String(b.dataset.view === state.view));
  $('chart').setAttribute('aria-labelledby', 'tab-' + state.view);
  showActiveTab();
  if (state.view === 'time') {
    const source = timeSource(), district = districtByKey(state.time.district) || SPEED_DISTRICTS[0];
    $('chart-scope').textContent = source === 'speed' ? `ความเร็วลดลง เขต${district.th}` : source === 'monthly' ? 'ปริมาณรถรายเดือน เมืองพัทยา'
      : source === 'motorway' ? 'ปริมาณรถผ่านด่านมอเตอร์เวย์รายเดือน' : 'รายงานอุบัติเหตุทั้งประเทศ';
    if ($('insight-content').hidden) return;
    loadTimeData();
    chartDispose = renderInsightChart({
      elementId: 'chart', view: 'time', theme: theme(),
      time: {source, district: district.key, year: state.time.year[source] || null, plaza: state.trend.plaza, chip: state.trend.chip, accidents: state.time.accidents, speed: state.time.speed[district.key] || {status: 'idle'}, monthly: state.time.monthly},
    }, onTimeSelect);
    return;
  }
  const ranking = shareRanking(chartTrafficRows());
  const rows = ranking ? ranking.rows : chartTrafficRows();
  $('chart-scope').textContent = `${num(rows.filter(r => !r.end).length)} อันดับของ${state.seriesMeta[state.series].label}ในตัวกรอง`;
  if ($('insight-content').hidden) return;
  const note = state.series === 'bma' ? 'แต่ละจุดนับวันเดียว คนละวันกัน · ≥ คือยอดขั้นต่ำของถนนที่จุดนับอยู่ปลายถนน ไม่จัดอันดับ' : state.data.meta.trafficNote;
  const meta = {...state.seriesMeta[state.series], all: state.seriesMeta, note, total: rows.filter(r => !r.end).length, limit: CHART_LIMIT};
  // A mapped DRR row reads its name from its record (data/road.json keeps the table's name only where no line is drawn).
  const nameOf = r => r.n || state.sectionById.get(r.id)?.name || '';
  const labelFor = r => (state.series === 'doh' ? `ทล.${highwayNumber(r.r)} ${nameOf(r)}` : state.series === 'exat' ? nameOf(r)
    : state.series === 'bma' ? bmaRowLabel(r, nameOf(r)) : `${r.r} ${nameOf(r)}`);
  chartDispose = renderInsightChart({
    elementId: 'chart', view: state.view, theme: theme(),
    traffic: {rows: rows.slice(0, CHART_LIMIT), meta, series: state.series, selectedId: currentSection()?.id || '', fillFor, labelFor, rank: rankInfo(ranking)},
    groups: agencyRanking(state.data.agencyGroups), measures: state.data.measures, measuresMeta: state.data.meta.measures,
    lengths: state.lengths ? {set: state.lengths, cat: state.trend.cat, chip: state.trend.lengthChip} : null,
  }, selection => {
    // TS-20: the length view's category and range (one category at a time, never added into one total).
    if (selection.type === 'length-cat' && state.lengths?.byKey.has(selection.id)) { state.trend.cat = selection.id; state.trend.lengthChip = ''; drawChart(); }
    if (selection.type === 'trend-chip' && state.view === 'length') { state.trend.lengthChip = selection.id; drawChart(); }
    if (selection.type === 'section') selectSection(selection.id, {fromMap: true});
    if (selection.type === 'series') setSeries(selection.id);
    if (selection.type === 'rank') setRank(selection.id);
    // a bar of «ผู้ดูแล» shows that agency's records (owner 2026-12-17: a chart's bars open what they count)
    if (selection.type === 'agency' && [...$('agency').options].some(o => o.value === selection.id)) { $('agency').value = selection.id; state.history = []; update({fit: true}); }
  });
}
/** A row of Bangkok's series: the road and the place it was counted at (one road is counted at many), or the bridge. */
const bmaRowLabel = (r, name) => [name, r.place].filter(Boolean).join(' · ');
function openInsights(open) {
  $('insight-content').hidden = !open;
  $('insights').classList.toggle('is-collapsed', !open);
  $('toggle-insights').setAttribute('aria-expanded', String(open));
  $('toggle-insights').textContent = open ? 'ย่อกราฟ' : 'เปิดกราฟ';
  requestAnimationFrame(() => { syncBottomPanel(); drawChart(); });
}
function syncBottomPanel() {
  document.documentElement.style.setProperty('--bottom-panel-height', `${$('insights').getBoundingClientRect().height}px`);
  syncMapChrome();
  state.pins?.layout();
  state.provinceLabels?.layout();
}
/**
 * The legend stands above the map's attribution and the phone's first finding above the legend, by their measured
 * heights: the attribution is expanded (up to three lines on a phone) until the map is first moved, and it must stay
 * readable while it is (keep-substance-in-view: nothing secondary covers it).
 */
function syncMapChrome() {
  const panel = document.querySelector('.map-panel');
  const attrib = panel?.querySelector('.maplibregl-ctrl-attrib');
  const legend = $('map-legend');
  if (!panel) return;
  // The credit wraps before it reaches the status line at the bottom left (0.5.2: the BMA map's name made it long enough
  // to run under it); the legend still stands above the credit's measured height.
  const status = $('map-status');
  if (attrib) {
    const shown = status && status.offsetWidth > 0 && getComputedStyle(status).display !== 'none';
    // max-width is the content box: MapLibre's compact credit adds its padding (8 + 28 px) outside it (0.5.3).
    const cs = getComputedStyle(attrib);
    const sides = ['paddingLeft', 'paddingRight', 'borderLeftWidth', 'borderRightWidth'].reduce((sum, k) => sum + (parseFloat(cs[k]) || 0), 0);
    const room = shown ? Math.floor(attrib.getBoundingClientRect().right - status.getBoundingClientRect().right - 8 - sides) : 0;
    const max = shown && room > 160 ? `${room}px` : '';
    if (attrib.style.maxWidth !== max) attrib.style.maxWidth = max;
  }
  panel.style.setProperty('--attrib-h', `${attrib && attrib.offsetHeight ? Math.ceil(attrib.getBoundingClientRect().height) : 24}px`);
  panel.style.setProperty('--legend-h', `${legend && legend.offsetHeight ? Math.ceil(legend.getBoundingClientRect().height) : 0}px`);
}

/* ---------- table ---------- */
let tableRows = [];
/** T-11: the light, heavy and motorcycle shares of a record's row in the chosen series; blank when there are none. */
function shareCells(row) {
  const tc = state.trafficClasses;
  const info = tc?.meta?.series?.[state.series];
  const cells = row && info ? tc.series?.[state.series]?.get(row.rank) : null;
  const m = cells ? sharesFor(info, {v: row.v, cells}) : null;
  const c = m?.composition;
  const moto = m?.motorcycle?.state === 'value' ? pct(m.motorcycle.share) : '—';
  return `<td class="data-number">${c ? esc(pct(c.light.share)) : '—'}</td><td class="data-number">${c ? esc(pct(c.heavy.share)) : '—'}</td><td class="data-number">${esc(moto)}</td>`;
}
function renderTable() {
  // The current series' records first (by vehicles per day), then by route and section code.
  const value = s => seriesRow(s)?.v ?? -1;
  tableRows = [...state.base].sort((a, b) => value(b) - value(a) || a.routeId.localeCompare(b.routeId) || String(a.sectionCode).localeCompare(String(b.sectionCode)) || a.name.localeCompare(b.name, 'th'));
  const pageSize = 25, start = state.page * pageSize, rs = tableRows.slice(start, start + pageSize);
  const meta = state.seriesMeta[state.series];
  $('table-series').textContent = `${unitOf()} ${meta.label} ${meta.fiscal ? 'ปีงบ ' : ''}${meta.year}`;
  $('result-rows').innerHTML = rs.map(s => {
    const route = state.routeById.get(s.routeId), type = state.typeById.get(s.typeId), agency = state.agencyById.get(s.agencyId), row = seriesRow(s);
    const source = state.sourcesById.get(s.sourceId);
    return `<tr><td><button type="button" class="row-name" data-id="${esc(s.id)}">${esc(s.kind === 'exat' ? route?.name || s.name : s.name)}</button><small>${esc(s.kind === 'bma' ? [s.unit, s.bmaDistrict ? `เขต${s.bmaDistrict}` : ''].filter(Boolean).join(' · ') : [routeShort(route), s.kind === 'doh' && s.sectionCode ? `ตอน ${s.sectionCode}` : ''].filter(Boolean).join(' · '))}</small></td>
      <td>${typeSwatch(type)} ${esc(type?.th || '')}</td>
      <td>${esc(agency?.short || agency?.th || '')}</td>
      <td>${esc(s.provinceCodes.map(code => provinceByCode(code)?.th || code).join(' · ') || '—')}</td>
      <td class="data-number">${Number.isFinite(s.lengthKm) ? dec(s.lengthKm) : '—'}</td>
      <td class="data-number">${row ? counted(row) : '—'}</td>
      ${shareCells(row)}
      <td class="links">${source?.url ? link(source.url, source.provider || 'แหล่ง') : esc(s.sourceId)}</td></tr>`;
  }).join('') || '<tr><td colspan="10">ไม่พบถนนตามตัวกรอง</td></tr>';
  $('page-label').textContent = tableRows.length ? `${num(start + 1)}–${num(Math.min(start + pageSize, tableRows.length))} / ${num(tableRows.length)}` : '0 รายการ';
  $('prev-page').disabled = state.page === 0;
  $('next-page').disabled = start + pageSize >= tableRows.length;
  for (const b of $('result-rows').querySelectorAll('[data-id]')) b.onclick = () => { selectSection(b.dataset.id); $('panel').scrollTop = 0; };
}

/* ---------- map ---------- */
/** Bottom edge of the top map chrome: the toolbar and the report row under it. */
function topChrome() {
  const toolbar = document.querySelector('.map-toolbar').getBoundingClientRect();
  const bar = $('mode-bar');
  return {bottom: bar && bar.offsetHeight ? Math.max(toolbar.bottom, bar.getBoundingClientRect().bottom) : toolbar.bottom};
}
function cameraPadding() {
  const height = $('map').clientHeight, panel = $('insights').getBoundingClientRect().height;
  const edge = Math.min(48, Math.max(12, (height - panel) / 6));
  const mapTop = $('map').getBoundingClientRect().top, toolbar = topChrome();
  const aha = $('map-aha'), legend = $('map-legend');
  const chromeTop = !aha.hidden && aha.offsetHeight ? aha.getBoundingClientRect().top : legend.offsetHeight ? legend.getBoundingClientRect().top : null;
  let bottom = chromeTop != null ? height - (chromeTop - mapTop) + 12 : panel + edge;
  if (sheetOpen()) bottom = Math.max(bottom, Math.round(window.innerHeight * 0.64) - (window.innerHeight - height - mapTop) + 8);
  return {top: Math.max(edge, toolbar.bottom - mapTop + 12), left: edge, right: edge, bottom: Math.min(height * 0.7, bottom)};
}
function pitchedPadding() {
  const mapTop = $('map').getBoundingClientRect().top, toolbar = topChrome();
  const legend = $('map-legend');
  const left = legend.offsetWidth && !mobilePortrait() ? Math.min(240, legend.offsetWidth + 24) : 24;
  return {top: Math.round(toolbar.bottom - mapTop + 12), bottom: Math.round($('insights').getBoundingClientRect().height + 40), left, right: 24};
}

/** A ring of `radius` metres around a point (lon/lat), closed — the focus region of one record. */
function circleRing([lng, lat], radius = FOCUS_RADIUS_M, steps = 24) {
  const kx = 111320 * Math.cos((lat * Math.PI) / 180), ky = 110574;
  const ring = Array.from({length: steps}, (_, i) => { const a = (i / steps) * 2 * Math.PI; return [lng + (Math.cos(a) * radius) / kx, lat + (Math.sin(a) * radius) / ky]; });
  ring.push([...ring[0]]);
  return ring;
}

/** [minLng, minLat, maxLng, maxLat] of records (their drawn lines, else their halfway points). */
function boundsOf(sections) {
  let b = null;
  for (const s of sections) {
    const x = state.bbox.get(s.index) || (hasPoint(s) ? [s.lng, s.lat, s.lng, s.lat] : null);
    if (!x) continue;
    b = b ? [Math.min(b[0], x[0]), Math.min(b[1], x[1]), Math.max(b[2], x[2]), Math.max(b[3], x[3])] : [...x];
  }
  return b;
}

/** The records the first finding names (the busiest three of the series in the scope). */
function leadSections() {
  const ranking = shareRanking(inScopeTraffic());
  return (ranking ? ranking.rows : inScopeTraffic()).slice(0, 3).map(r => state.sectionById.get(r.id));
}

/** What the camera frames now: a record, a route, the first finding, or the whole scope. */
function focusBox() {
  const jn = currentJunction();
  if (jn && junctionPoint(jn)) return {box: [jn.lon - 0.003, jn.lat - 0.003, jn.lon + 0.003, jn.lat + 0.003], kind: 'junction', bars: false};
  const sec = currentSection();
  if (sec) return {box: boundsOf([sec]), kind: 'section', bars: Boolean(seriesRow(sec))};
  const route = currentRoute();
  if (route) return {box: boundsOf(route.sections), kind: 'route', bars: route.sections.some(s => seriesRow(s))};
  if (state.focusMode === 'auto') { const lead = leadSections(); if (lead.length) return {box: boundsOf(lead), kind: 'aha', bars: true}; }
  return {box: boundsOf(state.scope), kind: 'scope', bars: false};
}

function fitMap({instant = false} = {}) {
  if (!state.loaded) return;
  const {box, kind, bars} = focusBox();
  if (!box) return;
  const pad = kind === 'aha' ? 0.012 : kind === 'section' ? 0.004 : 0.002;
  const b = new maplibregl.LngLatBounds([box[0] - pad, box[1] - pad], [box[2] + pad, box[3] + pad]);
  const wide = box[3] - box[1] > 1.2 || box[2] - box[0] > 1.2;
  const preset = wide ? 'plan' : cameraPreset();
  const pitched = preset !== 'plan' && !mobilePortrait();
  const padding = pitched ? pitchedPadding() : cameraPadding();
  // Room above the ground box for the bars that rise from it (their display height is screen pixels); none when the
  // phone's sheet leaves only a strip of map, where a record still keeps a street-scale zoom (minZoom).
  if (state.view3d && bars && state.scene && !sheetOpen()) padding.top += mobilePortrait() ? 40 : 90;
  const corners = [[b.getWest(), b.getSouth()], [b.getEast(), b.getSouth()], [b.getEast(), b.getNorth()], [b.getWest(), b.getNorth()]];
  const minZoom = kind === 'section' || kind === 'junction' ? 8 : kind === 'aha' ? 7 : 4.5;
  // Under the phone's open sheet the map is a strip between the toolbar and the sheet: the camera centres the box in
  // that strip (recenter) instead of the whole map, or a route ends at the lowest zoom under the sheet (live 0.1.0).
  const recenter = sheetOpen();
  fitPitched(state.map, b, {preset, padding, maxZoom: kind === 'section' || kind === 'junction' ? 15.5 : 14, minZoom, animate: animate() && !instant, points: pitched ? corners : null, shift: mobilePortrait() && !wide && !recenter ? -0.12 : null, recenter});
  state.lastPreset = preset;
}

/** Records drawn on the map: the scope, plus the focused route's records (a route is shown whole). null = all. */
function drawnScope() {
  const ids = new Set(state.scope.map(s => s.index));
  const route = focusRoute();
  if (route) for (const s of route.sections) ids.add(s.index);
  return ids.size === state.sections.length ? null : ids;
}

/**
 * One bar per traffic row at the halfway point of its record: the busiest MARK_LIMIT of the current series in the
 * scope, and every row of the focused route (a route's own bars are never cut). A DRR route's one value stands once,
 * on its longest drawn line, not once per line.
 */
function sceneBars() {
  const route = focusRoute();
  const rows = inScopeTraffic().slice(0, markLimit());
  if (route) {
    const seen = new Set(rows.map(r => r.rank));
    const routeIds = new Set(route.sections.map(s => s.id));
    for (const s of route.sections) {
      const r = seriesRow(s);
      if (!r || seen.has(r.rank)) continue;
      const id = anchorIn(r, routeIds);
      if (id) { seen.add(r.rank); rows.push(id === r.id ? r : {...r, id}); }
    }
  }
  return rows.map(r => {
    const s = state.sectionById.get(r.id);
    if (!hasPoint(s)) return null;
    const own = Boolean(route) && s.routeId === route.id;
    return {id: s.id, sid: s.index, lng: s.lng, lat: s.lat, value: r.v, fill: fillFor(r.v)?.fill, quiet: Boolean(route) && !own};
  }).filter(Boolean);
}

/** Massing around the focus: the open record, else the first finding's records. */
function massingAnchors() {
  const jn = currentJunction();
  if (jn) return junctionPoint(jn) ? [[jn.lon, jn.lat]] : [];
  const sec = currentSection();
  if (sec) return hasPoint(sec) ? [[sec.lng, sec.lat]] : [];
  if (state.panel.mode === 'overview' && state.focusMode === 'auto') return leadSections().filter(hasPoint).map(s => [s.lng, s.lat]);
  return [];
}

function provinceScope() {
  return filterSections(state.sections, {...filterOf(values()), province: ''}, {routeById: state.routeById}).filter(isRecord);
}

function updateSpatialLayers() {
  if (!state.loaded) return;
  const map = state.map;
  const code = $('province').value;
  const pm = state.provinceLayers?.update({rows: provinceScope(), selectedCode: code, visible: true}) || null;
  state.provinceModel = pm;
  // Province chips are the way down from the country view; inside a route or a record they would only add noise.
  state.provinceLabels?.update(pm && state.panel.mode === 'overview' ? pm.provinces.filter(p => p.stations > 0 || p.code === code).map(p => ({id: p.code, name: p.name, count: p.stations, state: p.state, quiet: Boolean(code) && p.code !== code, labelPoint: p.feature.properties?.labelPoint, feature: p.feature})) : [], {selectedId: code, visible: true, LngLatBounds: maplibregl.LngLatBounds});
  renderLegend();
  const route = focusRoute(), sec = currentSection();
  state.lines?.update({scope: drawnScope(), focusRoute: route ? route.id : '', selectedRoute: state.panel.mode === 'route' && route ? route.id : '', selectedSid: sec ? sec.index : -1, series: state.series, showEstimates: estimatesDrawn()});
  if (state.scene) {
    state.scene.setEnabled(state.view3d);
    state.scene.setBars(sceneBars(), {max: state.seriesMeta[state.series].max});
    state.scene.setSelected(sec ? sec.id : '');
    if (state.scene.setScale({zoom: map.getZoom(), latitude: map.getCenter().lat})) state.pins?.layout();
  }
  const anchors = massingAnchors();
  const c = map.getCenter();
  state.massing?.update({regions: state.view3d ? anchors.map(p => circleRing(p, FOCUS_RADIUS_M)) : [], hosts: [], anchors, enabled: true, city: state.view3d, zoom: map.getZoom(), latitude: c.lat})?.catch(e => console.warn('Massing', e));
  if (state.reportLayer?.added) state.reportLayer.setVisible(REPORT_IDS.some(k => state.layers[k]));
  refreshJunctionLayer();
  state.pins?.layout();
}

function disposeSpatial() {
  for (const k of ['scene', 'massing', 'lines', 'junctionLayer', 'reportLayer', 'provinceLayers']) { try { state[k]?.dispose(); } catch (e) { console.warn('dispose', k, e); } state[k] = null; }
  state.junctionData = false;
}

/** The categorical colour of every line for the current theme (LDS series tokens: identity, not a scale). */
function refreshFeatureColors() {
  for (const f of state.features) f.properties.color = typeColor(f.properties.t);
}

function installSpatialLayers() {
  const map = state.map;
  state.loaded = true;
  const palette = basemapPalette(theme());
  state.provinceLayers = state.provinces?.features?.length ? installProvinceLayers(map, state.provinces, {fill: false, outlineBefore: MASSING_BEFORE}) : null;
  refreshFeatureColors();
  // OSM roads as context (0.4.0) under the agencies' lines. 0.4.1: classes C1–C5 from data/lines-osm.json without the
  // roads the page draws for an agency (fetched beside the page's data, installed when it arrives); C6 from the tiles.
  const osm = installOsmContext(map, {sourceId: SOURCE_ID, beforeId: MASSING_BEFORE, visible: state.osmRoads, major: state.osmMajor || null, levelFills: LEVEL_FILLS, estimate: osmEstimatesDrawn()});
  state.osm = osm;
  if (!state.osmMajor && state.osmMajorPromise) {
    state.osmMajorPromise.then(fc => { if (fc && state.osm === osm) { state.osmMajor = fc; levelOsmContext(); osm.setMajor(fc); osm.setEstimate(osmEstimatesDrawn()); renderLegend(); } });
  }
  if (!state.osmClickBound) {  // once: a theme change re-installs the layers, not the handlers
    map.on('click', OSM_HIT, showOsmPopup);
    map.on('click', OSM_MAJOR_HIT, showOsmPopup);
    state.osmClickBound = true;
  }
  state.lines = state.features.length ? installRoadLines(map, state.features, {
    beforeId: MASSING_BEFORE,
    attribution: roadLinesAttribution({bma: state.data.meta.bma?.published === true}),
    onSelect: sid => { const s = state.sections[sid]; if (s) selectSection(s.id, {fromMap: true}); },
    onHover: sid => state.scene?.setHover(state.sections[sid]?.id || ''),
  }) : null;
  // The buildings stand under the roads: a road is drawn over what it passes, never behind it.
  state.massing = installMassing(map, {
    beforeId: map.getLayer(ROAD_LAYERS.casing) ? ROAD_LAYERS.casing : MASSING_BEFORE, colors: {quiet: palette.massingQuiet, focus: palette.massingFocus, ground: palette.ground},
    tileUrl: t => (state.tileTemplate ? state.tileTemplate.replace('{z}', t.z).replace('{x}', t.x).replace('{y}', t.y) : ''),
    onResult: result => { $('map-status').dataset.massing = `${result.features || 0}`; },
  });
  if (state.THREE) {
    try {
      state.scene = installScene(map, state.THREE, maplibregl, {
        beforeId: MASSING_BEFORE, palette: scenePalette(), reducedMotion: reduced,
        onHover: (top, hits, cycle) => renderRayStatus(hits, cycle),
        onCycle: ({objects, cycle}) => renderRayStatus(objects, {cycle}),
        onSelect: hit => { if (hit?.kind === 'bar') selectSection(hit.id, {fromMap: true}); },
      });
    } catch (e) { state.scene = null; console.warn('3D scene unavailable', e); }
  }
  // The BMA intersections (T-34) and the reports sit above every other layer, so a pin is never under a building or a
  // bar; reports above the intersections.
  state.junctionLayer = installJunctionLayer(map, {onPick: id => selectJunction(id, {fromMap: true})});
  state.junctionData = false;
  refreshJunctionLayer();
  state.reportLayer = installReportLayer(map, {onPick: showReportPopup});
  if (REPORT_IDS.some(k => state.layers[k])) refreshReportLayer();
  updateSpatialLayers();
  if (!state.initialCameraDone) { state.initialCameraDone = true; fitMap({instant: true}); }
}

/** The pmndrs raycast-cycling status: one dot per bar under the cursor, the active one highlighted. */
function renderRayStatus(objects = [], cycle = {cycle: 0}) {
  const el = $('ray-status');
  const list = (objects || []).slice(0, 8);
  if (list.length < 1) { el.hidden = true; return; }
  const active = Math.min(list.length - 1, Number(cycle?.cycle) || 0);
  const s = state.sectionById.get(list[active].id);
  const row = seriesRow(s);
  el.innerHTML = `<span class="ray-dots" aria-hidden="true">${list.map((_, i) => `<i class="ray-dot${i === active ? ' is-active' : ''}"></i>`).join('')}</span><span class="ray-name">${esc(sectionLabel(s))}<small>${row ? `${counted(row)} ${unitOf()}` : ''}${list.length > 1 ? ` · ${num(active + 1)}/${num(list.length)} กดซ้ำเพื่อสลับ` : ''}</small></span>`;
  el.hidden = false;
}

/* ---------- road reports (production Traffic Incidents, optional) ---------- */
const reportLoads = new Map();
/** Fetch one kind of report for the last REPORT_DAYS days once (the window ends on a 10-minute step, so a reload
 * within the step reuses the browser's copy). Production answers {value: {points, total, returned, truncated, …}}. */
function loadReports(kind) {
  if (state.reports[kind]?.status === 'ready') return Promise.resolve(state.reports[kind]);
  if (!reportLoads.has(kind)) {
    const to = Math.floor(Date.now() / 600000) * 600000, from = to - REPORT_DAYS * 86400000;
    const url = `${REPORT_API}?level=COUNTRY&from=${from}&to=${to}&typeCodes=${REPORT_KINDS[kind].code}&limit=5000`;
    state.reports[kind] = {status: 'loading'};
    reportLoads.set(kind, fetchJSON(url).then(json => {
      const v = json?.value ?? json;
      if (!Array.isArray(v?.points)) throw new Error('unexpected answer');
      const points = v.points.filter(p => Number.isFinite(p.lng) && Number.isFinite(p.lat));
      state.reports[kind] = {status: 'ready', points, total: v.total ?? points.length, returned: v.returned ?? points.length, truncated: Boolean(v.truncated), coverageMode: v.coverageMode || '', fromMs: v.fromMs ?? from, toMs: v.toMs ?? to};
      return state.reports[kind];
    }).catch(e => { reportLoads.delete(kind); state.reports[kind] = {status: 'error', message: e.message || ''}; throw e; }));
  }
  return reportLoads.get(kind);
}

function refreshReportLayer() {
  if (!state.loaded || !state.reportLayer) return;
  const features = [];
  for (const k of REPORT_IDS) {
    const r = state.reports[k];
    if (!state.layers[k] || r?.status !== 'ready') continue;
    for (const p of r.points) features.push({type: 'Feature', properties: {kind: k, shape: REPORT_KINDS[k].shape, startMs: p.startMs, eid: p.eid}, geometry: {type: 'Point', coordinates: [p.lng, p.lat]}});
  }
  state.reportLayer.setData({type: 'FeatureCollection', features});
  state.reportLayer.setVisible(features.length > 0);
}

async function toggleLayer(kind, on) {
  if (kind === 'junctions') { await toggleJunctions(on ?? !state.junctionsOn); return; }
  on ??= !state.layers[kind];
  if (kind === 'osm') {
    state.osmRoads = !state.osmRoads;
    state.osm?.setVisible(state.osmRoads);
    renderModeMenu();
    renderLegend();
    saveURL();
    announce(state.osmRoads ? 'แสดงถนนใน OpenStreetMap' : 'ซ่อนถนนใน OpenStreetMap');
    return;
  }
  if (kind === 'est') {       // 0.8.0: the filled-in values of DOH and DRR lines with no count
    state.estimatesOn = !state.estimatesOn;
    update();
    renderModeMenu();
    announce(state.estimatesOn ? 'แสดงค่าที่เติม' : 'ซ่อนค่าที่เติม');
    return;
  }
  if (kind === 'est4') {      // 0.8.0: the expected levels of OSM context roads — experimental; needs the grey context on
    state.osmEstimatesOn = !state.osmEstimatesOn;
    if (state.osmEstimatesOn && !state.osmRoads) { state.osmRoads = true; state.osm?.setVisible(true); }
    state.osm?.setEstimate(osmEstimatesDrawn());
    renderModeMenu();
    renderLegend();
    saveURL();
    announce(state.osmEstimatesOn ? 'แสดงระดับที่คาดของถนนใน OSM (ทดลอง)' : 'ซ่อนระดับที่คาดของถนนใน OSM');
    return;
  }
  if (!REPORT_KINDS[kind]) return;
  state.layers[kind] = on;
  renderModeMenu();
  if (on) {
    try { await loadReports(kind); }
    catch (e) {
      console.warn(`Road reports (${kind}) unavailable`, e);
      state.layers[kind] = false;
      renderModeMenu();
      $('map-status').textContent = `โหลดรายงาน${REPORT_KINDS[kind].th}จาก CityMETER ไม่สำเร็จ`;
      announce(`โหลดรายงาน${REPORT_KINDS[kind].th}ไม่สำเร็จ`);
      return;
    }
  }
  refreshReportLayer();
  renderModeMenu();
  renderLegend();
  saveURL();
  if (on) announce(`เปิดรายงาน${REPORT_KINDS[kind].th} ${REPORT_DAYS} วัน`);
}

async function toggleJunctions(on) {
  state.junctionsOn = on;
  renderModeMenu();
  if (on) {
    try { await loadJunctions(); }
    catch (e) {
      state.junctionsOn = false;
      renderModeMenu();
      renderPanel();
      $('map-status').textContent = 'โหลดทางแยกที่ สจส. สำรวจไม่สำเร็จ';
      announce('โหลดทางแยกที่ สจส. สำรวจไม่สำเร็จ');
      return;
    }
  }
  refreshJunctionLayer();
  renderModeMenu();
  renderLegend();
  renderPanel();
  saveURL();
  announce(on ? `แสดงทางแยกที่ สจส. สำรวจ ${num(state.junctions.index?.places || 0)} จุด` : 'ซ่อนทางแยกที่ สจส. สำรวจ');
}
const junctionNote = () => {
  const ix = state.junctions.index;
  return ['กรุงเทพมหานคร · ปริมาณรถตามประเภทรถ ครั้งละหนึ่งวัน', ix ? `${num(ix.places)} จุด · ${periodLabel(ix)}` : ''].filter(Boolean).join(' · ');
};

const reportNote = k => {
  const r = state.reports[k];
  const base = `${REPORT_DAYS} วันล่าสุด · iTIC ผ่าน Longdo`;
  if (r?.status !== 'ready') return base;
  return [`${num(r.total)} รายงาน`, base, r.truncated ? `แสดง ${num(r.returned)} ล่าสุด` : '', r.coverageMode === 'partial' ? 'บางช่วงเวลาไม่มีข้อมูล' : ''].filter(Boolean).join(' · ');
};
/** 0.8.0: the filled-in layer's two switches (the second one experimental, under the grey context it colours). */
function estimateMenuItem() {
  if (!state.estimates && !state.bma) return '';
  const c = estimateCounts(state.estimates);
  const bkk = state.bma?.meta.publish?.works === true ? [...state.bma.byId.values()].filter(r => r.tier === 3).length : 0;
  return `<li><button type="button" class="mode-item" data-layer="est" aria-pressed="${state.estimatesOn}"><i class="est-swatch" style="--level:${LEVEL_FILLS[2]}" aria-hidden="true"></i><span class="mode-text"><strong>ค่าที่เติมของเส้นที่ไม่มียอดนับ</strong><small>เส้นประ · ทล. และ ทช. ยอดนับปีก่อนหน้า ${num(c.carried)} เส้น ประมาณการ ${num(c.estimated)} เส้น${bkk ? ` · ถนนสายหลักของ กทม. ประมาณการ ${num(bkk)} แนว` : ''} · ไม่ใช่ยอดนับ ไม่อยู่ในอันดับ</small></span><span class="mode-state" aria-hidden="true">${state.estimatesOn ? 'เปิด' : 'ปิด'}</span></button></li>`;
}
function estimateOsmMenuItem() {
  if (!state.estimates?.osm) return '';
  return `<li><button type="button" class="mode-item" data-layer="est4" aria-pressed="${state.osmEstimatesOn}"><i class="est-swatch is-osm" style="--level:${LEVEL_FILLS[1]}" aria-hidden="true"></i><span class="mode-text"><strong>ระดับที่คาดของถนนใน OSM (ทดลอง)</strong><small>ถนนระดับ C1–C5 ที่ยังไม่ทราบผู้ดูแล · ยังไม่มีจุดนับของถนนกลุ่มนี้ให้ทดสอบ · ปิดอยู่ตั้งต้น</small></span><span class="mode-state" aria-hidden="true">${state.osmEstimatesOn ? 'เปิด' : 'ปิด'}</span></button></li>`;
}
function renderModeMenu() {
  $('mode-chips').innerHTML = REPORT_IDS.map(k => `<button type="button" class="mode-chip" data-layer="${k}" aria-pressed="${state.layers[k]}" title="${esc(reportNote(k))}"><i class="report-sym is-${k}" aria-hidden="true"></i><span>${esc(REPORT_KINDS[k].th)}</span></button>`).join('');
  $('mode-list').innerHTML = estimateMenuItem() + `<li><button type="button" class="mode-item" data-layer="osm" aria-pressed="${state.osmRoads}"><i class="osm-swatch" aria-hidden="true"></i><span class="mode-text"><strong>ถนนใน OpenStreetMap</strong><small>ถนนที่ยังไม่ทราบผู้ดูแล แบ่งระดับ C1–C6 แบบ RoadDNA · ระดับ C1–C5 ไม่รวมถนนที่วาดเป็นของหน่วยงานแล้ว</small></span><span class="mode-state" aria-hidden="true">${state.osmRoads ? 'เปิด' : 'ปิด'}</span></button></li>` + estimateOsmMenuItem() + REPORT_IDS.map(k => `<li><button type="button" class="mode-item" data-layer="${k}" aria-pressed="${state.layers[k]}"><i class="report-sym is-${k}" aria-hidden="true"></i><span class="mode-text"><strong>${esc(REPORT_KINDS[k].th)}</strong><small>${esc(reportNote(k))}</small></span><span class="mode-state" aria-hidden="true">${state.layers[k] ? 'เปิด' : 'ปิด'}</span></button></li>`).join('')
    + `<li><button type="button" class="mode-item" data-layer="junctions" aria-pressed="${state.junctionsOn}"><i class="report-sym is-junctions" aria-hidden="true"></i><span class="mode-text"><strong>ทางแยกที่ สจส. สำรวจ</strong><small>${esc(junctionNote())}</small></span><span class="mode-state" aria-hidden="true">${state.junctionsOn ? 'เปิด' : 'ปิด'}</span></button></li>`
    + `<li><button type="button" class="mode-item" data-time-open="accidents"><i class="report-sym is-accident" aria-hidden="true"></i><span class="mode-text"><strong>รายงานอุบัติเหตุตามวันและชั่วโมง</strong><small>ทั้งประเทศ · ปีล่าสุดที่มีข้อมูลครบ · เปิดในกราฟ</small></span><span class="mode-state" aria-hidden="true">กราฟ</span></button></li>`;
}
function setModeMenu(open, {focus = false} = {}) {
  $('mode-menu').hidden = !open;
  $('toggle-modes').setAttribute('aria-expanded', String(open));
  renderModeMenu();
  if (open) $('mode-list').querySelector('button')?.focus();
  else if (focus) $('toggle-modes').focus();
}

const DATETIME = new Intl.DateTimeFormat('th-TH', {day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit', timeZone: 'Asia/Bangkok'});
let reportPopup = null;
function showReportPopup({properties: p, lngLat}) {
  const kind = REPORT_KINDS[p.kind];
  const when = Number.isFinite(Number(p.startMs)) ? DATETIME.format(new Date(Number(p.startMs))) : '';
  const html = `<div class="ctx-popup"><strong>${esc(kind?.th || 'รายงาน')}</strong>${when ? `<span>เริ่ม ${esc(when)}</span>` : ''}<small>รายงานจาก iTIC ผ่าน Longdo · CityMETER Traffic Incidents · ไม่ใช่เหตุที่ยืนยัน</small></div>`;
  reportPopup?.remove();
  reportPopup = new maplibregl.Popup({closeButton: true, maxWidth: '280px', className: 'ctx-popup-wrap'}).setLngLat(lngLat).setHTML(html).addTo(state.map);
}

/** RoadDNA's road classes (production web-v3 dataset-roadDna, roadClassDescriptions), short. */
const OSM_CLASS_TH = Object.freeze({C1: 'ทางด่วน / มอเตอร์เวย์', C2: 'ถนนสายหลักระดับประเทศ', C3: 'ถนนสายหลักระดับภูมิภาค', C4: 'ถนนสายรอง',
  C5: 'ถนนระดับย่าน', C6: 'ถนนท้องถิ่น / ทางเข้าพื้นที่'});
/** The OSM tiles' date from the TileJSON tile address (…/planet/20261122_124456_pt/…), or ''. */
const osmTilesDate = () => { const m = /planet\/(\d{4})(\d{2})(\d{2})_/.exec(state.tileTemplate || ''); return m ? `${m[1]}-${m[2]}-${m[3]}` : ''; };
function showOsmPopup(e) {
  const map = state.map;
  // A bar, or a line of an agency or a register under the pointer, is the reader's target: its own click opens it.
  if (e.originalEvent?.__citymeterSceneHandled) return;
  if (map.getLayer(ROAD_LAYERS.hit) && map.queryRenderedFeatures(e.point, {layers: [ROAD_LAYERS.hit]}).length) return;
  if (junctionAt(map, e.point)) return;
  const f = e.features?.[0];
  if (!f) return;
  const fromFile = f.layer?.id === OSM_MAJOR_HIT;
  // A C1–C5 line of our file under the pointer wins over a C6 line of the tiles crossing it.
  if (!fromFile && map.getLayer(OSM_MAJOR_HIT) && map.queryRenderedFeatures(e.point, {layers: [OSM_MAJOR_HIT]}).length) return;
  const level = OSM_CLASS[f.properties.class] || 'C6';
  let name = f.properties.name || '';
  if (!fromFile) {
    const box = [[e.point.x - 8, e.point.y - 8], [e.point.x + 8, e.point.y + 8]];
    const labels = ['road-name-major', 'road-name-minor'].filter(id => map.getLayer(id));
    const named = labels.length ? map.queryRenderedFeatures(box, {layers: labels}).find(x => x.properties['name:th'] || x.properties.name) : null;
    name = named ? named.properties['name:th'] || named.properties.name : '';
  }
  const ctx = state.data?.meta?.osmContext;
  const note = fromFile
    ? `ยังไม่ทราบผู้ดูแล · ไม่วิ่งตามแนวของ ทล. ทช. หรือ กทพ. ในหน้านี้ · OpenStreetMap${ctx?.timestamp ? ` ข้อมูล ${esc(thaiDate(String(ctx.timestamp).slice(0, 10)))}` : ''}`
    : `ยังไม่ทราบผู้ดูแล · ยังจับคู่กับทะเบียนของหน่วยงานไม่ได้ · OpenStreetMap ผ่าน OpenFreeMap${osmTilesDate() ? ` ข้อมูล ${esc(thaiDate(osmTilesDate()))}` : ''}`;
  const wid = Number(f.properties.wid);
  const link = fromFile && Number.isInteger(wid) ? `<a href="https://www.openstreetmap.org/way/${wid}" target="_blank" rel="noopener">ดูทางนี้ใน OpenStreetMap</a>` : '';
  // A road's own name stays Thai on the English page too (as the agencies' road names do): marked, not translated.
  const title = name ? `<strong translate="no" lang="th">${esc(name)}</strong>` : '<strong>ถนนใน OpenStreetMap</strong>';
  // 0.8.0: the experimental expected level, only while its switch is on and for a line of our own file.
  const lv = fromFile && osmEstimatesDrawn() ? Number(f.properties.lv) : NaN;
  const expected = Number.isInteger(lv) ? `<span class="ctx-estimate">${esc(osmLevelNote(state.estimates, lv))}</span>` : '';
  const html = `<div class="ctx-popup">${title}<span>ระดับ ${esc(level)} · ${esc(OSM_CLASS_TH[level])}</span>${expected}<small>${note}</small>${link}</div>`;
  reportPopup?.remove();
  reportPopup = new maplibregl.Popup({closeButton: true, maxWidth: '280px', className: 'ctx-popup-wrap'}).setLngLat(e.lngLat).setHTML(html).addTo(map);
}

/** The record panel's “reports near this line” block: counts within NEAR_M of the drawn line, by kind. */
function renderSectionReports() {
  const el = $('section-reports');
  const s = currentSection();
  const parts = s ? state.geometry.get(s.index) : null;
  if (!el || !s || !parts) { if (el) el.hidden = true; return; }
  // Kinds never requested are fetched now (a failed kind is fetched again only when its layer is switched on).
  const missing = REPORT_IDS.filter(k => !state.reports[k]);
  const line = k => {
    const r = state.reports[k];
    if (!r || r.status === 'loading') return '<span class="hint">กำลังนับ…</span>';
    if (r.status === 'error') return '<span class="hint">โหลดไม่สำเร็จ</span>';
    const n = countNearLine(r.points, parts, NEAR_M);
    return n ? `<strong class="data-number">${num(n)}</strong> รายงาน` : 'ไม่พบรายงานในระยะนี้';
  };
  el.hidden = false;
  el.innerHTML = `<div class="section-heading"><h3 id="section-reports-title">รายงานเหตุใกล้แนวนี้</h3><span class="hint">${num(REPORT_DAYS)} วัน · ห่างแนวไม่เกิน ${num(NEAR_M)} ม.</span></div>
    <ul class="mode-near-list">${REPORT_IDS.map(k => `<li><i class="report-sym is-${k}" aria-hidden="true"></i><span class="mode-text"><strong>${esc(REPORT_KINDS[k].th)}</strong><span>${line(k)}</span></span><button type="button" class="btn quiet small" data-action="toggle-layer" data-id="${k}" aria-pressed="${state.layers[k]}">${state.layers[k] ? 'ซ่อนบนแผนที่' : 'ดูบนแผนที่'}</button></li>`).join('')}</ul>
    <p class="hint">รายงานจาก iTIC ผ่าน Longdo ใน CityMETER Traffic Incidents ไม่ใช่เหตุที่ยืนยัน · ระยะเส้นตรงจากแนวที่วาด ถนนอื่นที่ขนานหรือตัดผ่านในระยะนี้ถูกนับด้วย</p>`;
  if (missing.length) Promise.allSettled(missing.map(loadReports)).then(() => { if (currentSection()?.id === s.id) renderSectionReports(); });
}

function initMap() {
  if (!window.maplibregl) throw new Error('Map library is unavailable');
  state.mapTheme = theme();
  state.map = new maplibregl.Map({container: 'map', pixelRatio: budgetPixelRatio(mapBudget()), maxTileCacheZoomLevels: mapBudget().cacheZoomLevels, center: BANGKOK.center, zoom: BANGKOK.zoom, pitch: 0, maxPitch: 85, attributionControl: {compact: true}, style: buildMapStyle(state.mapTheme)});
  state.map.addControl(new maplibregl.NavigationControl({showCompass: true, visualizePitch: true}), 'top-right');
  const chrome = typeof ResizeObserver === 'function' ? new ResizeObserver(() => { syncMapChrome(); state.pins?.layout(); }) : null;
  const attrib = $('map').querySelector('.maplibregl-ctrl-attrib');
  if (chrome) { if (attrib) chrome.observe(attrib); chrome.observe($('map-legend')); chrome.observe($('map-status')); }
  syncMapChrome();
  const reservedBottom = () => $('insights').getBoundingClientRect().height + 12;
  state.provinceLabels = installAreaLabels(state.map, $('map'), {className: 'province-label', hostId: 'province-labels', hostLabel: 'จังหวัดบนแผนที่', minZoom: 0, maxZoom: PROVINCE_CHIPS_MAX_ZOOM, verb: 'กดเพื่อดูจังหวัด', unit: 'ตอนและสาย', onSelect: code => selectProvince(code), reservedBottom});
  state.pins = installStationPins(state.map, $('map'), {
    reservedBottom, labelMinZoom: 8, labelLimit: zoom => (zoom < 10 ? 10 : zoom < 12 ? 24 : 60), overlayLabel: 'หมุดช่วงทางที่มีปริมาณจราจร ใช้ลูกศรเลือกหมุดถัดไป',
    altitude: row => (state.view3d && state.scene && Number.isFinite(row.value) ? state.scene.heightOf(row.value) + 3 : 0),
    describe: row => {
      const s = state.sectionById.get(row.id), route = state.routeById.get(s.routeId);
      const c = Number.isFinite(row.value) ? fillFor(row.value) : null;
      return {
        label: `${row.rank ? `อันดับ ${row.rank} · ` : ''}${row.as || sectionLabel(s)}${c ? ` · ${row.end ? 'อย่างน้อย ' : ''}${num(row.value)} ${unitOf()}` : ''}`,
        shortLabel: row.rank ? `${row.rank} · ${row.as || routeShort(route)}` : s.name,
        once: state.series === 'bma' && row.rank ? `bma ${row.rank}` : '',
        color: c?.fill || typeColor(s.typeId), priority: row.rank ? 200 - row.rank : 1,
      };
    },
    onSelect: r => selectSection(r.id, {fromMap: true}),
    onHover: r => state.scene?.setHover(r ? r.id : ''),
    onLayout: stats => { $('map-status').textContent = `${num(stats.visiblePins)} หมุด · ${num(state.records.length)} ตอนและสายบนแผนที่`; },
  });
  updatePins();
  state.map.on('style.load', installSpatialLayers);
  state.map.on('zoomend', () => {
    if (!state.loaded) return;
    renderLegend();
    if (state.scene?.setScale({zoom: state.map.getZoom(), latitude: state.map.getCenter().lat})) state.pins?.layout();
  });
  state.map.on('error', e => console.warn('Map resource', e.error?.message || e));
  // A lost WebGL context (a phone under memory pressure): say so and reload once, lean (js/shell/maplibre-guard.js).
  reloadOnContextLoss(state.map);
  fetch(TILEJSON_URL).then(r => r.json()).then(j => { state.tileTemplate = j.tiles?.[0] || ''; if (state.loaded) updateSpatialLayers(); }).catch(e => { partial('basemap'); console.warn('TileJSON', e); });
}

async function startMap() {
  const el = $('map-failure');
  try {
    await loadMapLibrary();
    // three.js is optional: without it the map still shows the lines, the traffic lines and the pins.
    try { state.THREE = await loadThree(); } catch (e) { state.THREE = null; console.warn('3D unavailable, 2D lines only', e); }
    el.hidden = true;
    initMap();
  } catch (e) {
    el.hidden = false;
    el.innerHTML = `<p>โหลดแผนที่ไม่สำเร็จ ข้อมูล ตาราง และกราฟยังใช้งานได้</p><p class="hint">${esc(mapTrouble(e))}</p><button type="button" class="btn">ลองโหลดแผนที่ใหม่</button>`;
    el.querySelector('button').onclick = event => { event.target.disabled = true; startMap(); };
    console.warn(e);
  }
}

/** 3D ↔ 2D: the bars and the massing follow; the camera eases to the matching preset at the current centre/zoom. */
function toggle3d() {
  state.view3d = !state.view3d;
  $('toggle-3d').setAttribute('aria-pressed', String(state.view3d));
  renderLegend();
  updateSpatialLayers();
  updatePins();
  if (state.map) { applyPreset(state.map, cameraPreset(), {animate: animate()}); state.lastPreset = cameraPreset(); }
  saveURL();
}

/* ---------- mobile sheet ---------- */
function openMobilePanel() {
  if (!mobilePortrait()) return;
  $('panel').classList.add('is-open');
  $('mobile-panel').setAttribute('aria-expanded', 'true');
  $('map-aha').hidden = true;
}
function closeMobilePanel() {
  const wasOpen = $('panel').classList.contains('is-open');
  $('panel').classList.remove('is-open');
  $('mobile-panel').setAttribute('aria-expanded', 'false');
  if (mobilePortrait()) {
    $('mobile-panel').focus({preventScroll: true});
    if (state.panel.mode === 'overview') renderPanel();
    else if (wasOpen && state.loaded) fitMap();
    updateSpatialLayers();
  }
}

/* ---------- data loading ---------- */
// citymeter-shell 0.7.1 (2026-12-13): right after a release a large file can take tens of seconds to arrive, so each
// data file may take at least 90 s before the page gives up on it; the launch card then reloads the page once.
const DATA_WAIT_MS = 90000;
async function fetchJSON(resource) {
  const controller = new AbortController(), timer = setTimeout(() => controller.abort(), DATA_WAIT_MS);
  try {
    const r = await fetch(resource, {signal: controller.signal, cache: 'no-cache'});
    if (!r.ok) { const e = new Error('โหลดข้อมูลไม่สำเร็จ'); e.status = r.status; throw e; }
    return await r.json();
  } catch (e) { e.resource = resource; e.phase = 'data'; throw e; }
  finally { clearTimeout(timer); }
}

function fillOptions() {
  const add = (id, items) => { const s = $(id); for (const [v, label] of items) { const o = document.createElement('option'); o.value = v; o.textContent = label; s.append(o); } };
  const drawnTypes = new Set(state.sections.map(s => s.typeId));
  add('type', state.data.types.filter(t => drawnTypes.has(t.id)).map(t => [t.id, t.th]));
  // An agency whose lines are withheld (the BMA map since 0.3.2) is not offered as a filter that can only come back empty.
  add('agency', Object.entries(AGENCY_LABEL).filter(([k]) => k !== 'bma' || state.data.meta.bma?.published !== false));
  const codes = new Set(state.sections.flatMap(s => [...s.provinceCodes, s.surveyProvince]).filter(Boolean));
  add('province', PROVINCE_LIST.filter(p => codes.has(p.code)).sort((a, b) => a.th.localeCompare(b.th, 'th')).map(p => [p.code, p.th]));
}

function restoreFromURL() {
  const p = nav.read();
  const set = (id, v) => { if (v != null && [...$(id).querySelectorAll('option')].some(o => o.value === v)) $(id).value = v; };
  $('search').value = p.get('q') || '';
  set('type', p.get('type'));
  set('agency', p.get('agency'));
  set('province', provinceByCode(p.get('province'))?.code || ''); // an old letter (UTD, NRT) opens its province (0.7.1)
  state.series = hasSeries(p.get('series')) ? p.get('series') : defaultSeries(values());
  state.seriesPicked = p.has('series');
  state.rankBy = RANKS.includes(p.get('rank')) ? p.get('rank') : 'volume';
  if (VIEWS.includes(p.get('view'))) state.view = p.get('view');
  const t = p.get('time');
  const tm = /^(monthly|motorway)(?:-(\d{4}))?$/.exec(t || '');
  state.time.source = t === 'accidents' ? t : tm ? tm[1] : districtByKey(t) ? 'speed' : '';
  state.time.year = tm?.[2] ? {[tm[1]]: Number(tm[2])} : {};
  if (districtByKey(t)) state.time.district = t;
  state.trend.plaza = state.time.source === 'motorway' ? (p.get('plaza') || '') : '';
  state.focusMode = p.get('focus') === 'all' ? 'none' : 'auto';
  state.view3d = p.get('view3d') !== '0';
  const listed = (p.get('layers') || '').split(',');
  for (const k of REPORT_IDS) state.layers[k] = listed.includes(k);
  state.junctionsOn = listed.includes('junctions');
  state.osmRoads = !listed.includes('noosm');
  state.estimatesOn = !listed.includes('noest');
  state.osmEstimatesOn = listed.includes('est4');
  state.routeId = state.routeById.has(p.get('route')) ? p.get('route') : '';
  if (state.routeId) state.panel = {mode: 'route', id: state.routeId};
  if (p.get('section') && state.sectionById.has(p.get('section'))) state.panel = {mode: 'section', id: p.get('section')};
  // An intersection is checked against its file once read (update() closes an unknown one).
  else if (/^\d{6}-\d{2}$/.test(p.get('intersection') || '')) { state.panel = {mode: 'junction', id: p.get('intersection')}; state.junctionsOn = true; }
  // A link to a road of the BMA map, or to a survey, opens on Bangkok's own counts (0.9.0).
  const opened = currentSection()?.kind || currentRoute()?.kind || (state.panel.mode === 'junction' ? 'bma' : '');
  if (opened === 'bma' && !state.seriesPicked && hasSeries('bma')) { state.series = 'bma'; state.seriesPicked = true; }
}

/** Browser back / forward (citymeter-shell): show the level the restored address names; the report layers follow. */
function restoreFromHistory() {
  const shown = {...state.layers}, shownJunctions = state.junctionsOn;
  for (const f of FIELDS) $(f).value = '';
  Object.assign(state, {view: 'traffic', focusMode: 'auto', panel: {mode: 'overview', id: ''}, history: [], routeId: ''});
  state.time.source = '';
  restoreFromURL();
  $('toggle-3d').setAttribute('aria-pressed', String(state.view3d));
  renderModeMenu();
  update({fit: true});
  for (const k of REPORT_IDS) if (shown[k] !== state.layers[k]) toggleLayer(k, state.layers[k]);
  if (shownJunctions !== state.junctionsOn) toggleJunctions(state.junctionsOn);
}

function wireEvents() {
  let timer;
  for (const f of FIELDS) $(f).addEventListener(f === 'search' ? 'input' : 'change', () => {
    clearTimeout(timer);
    timer = setTimeout(() => {
      state.history = [];
      if (state.panel.mode === 'section') state.panel = state.routeId ? {mode: 'route', id: state.routeId} : {mode: 'overview', id: ''};
      update({fit: f !== 'search'});
    }, f === 'search' ? 180 : 0);
  });
  $('filters').addEventListener('reset', () => setTimeout(() => resetToOverview(), 0));
  for (const id of ['panel-view', 'filter-chips', 'map-aha', 'crumbs']) $(id).addEventListener('click', onPanelAction);
  const tabs = [...document.querySelectorAll('[data-view]')];
  tabs.forEach((b, i) => {
    b.onclick = () => { state.view = b.dataset.view; drawChart(); saveURL(); };
    b.addEventListener('keydown', e => {
      if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(e.key)) return;
      e.preventDefault();
      const j = e.key === 'Home' ? 0 : e.key === 'End' ? tabs.length - 1 : (i + (e.key === 'ArrowRight' ? 1 : -1) + tabs.length) % tabs.length;
      tabs[j].focus(); tabs[j].click();
    });
  });
  $('fit-map').onclick = () => { state.focusMode = 'none'; if (state.panel.mode === 'section') state.panel = state.routeId ? {mode: 'route', id: state.routeId} : {mode: 'overview', id: ''}; update({fit: true}); };
  $('bangkok-map').onclick = () => { if (state.map) applyPreset(state.map, state.view3d ? 'city' : 'plan', {center: BANGKOK.center, zoom: BANGKOK.zoom, animate: animate()}); };
  $('toggle-3d').onclick = toggle3d;
  $('toggle-modes').onclick = () => setModeMenu($('mode-menu').hidden);
  $('close-modes').onclick = () => setModeMenu(false, {focus: true});
  $('mode-list').addEventListener('click', e => {
    const t = e.target.closest('[data-time-open]');
    if (t) { openTimeView(t.dataset.timeOpen); return; }
    const b = e.target.closest('[data-layer]');
    if (b) toggleLayer(b.dataset.layer);
  });
  $('mode-chips').addEventListener('click', e => { const b = e.target.closest('[data-layer]'); if (b) toggleLayer(b.dataset.layer); });
  document.addEventListener('keydown', e => { if (e.key === 'Escape' && !$('mode-menu').hidden) setModeMenu(false, {focus: true}); });
  document.addEventListener('pointerdown', e => { if (!$('mode-menu').hidden && !e.target.closest('#mode-menu, #toggle-modes, #mode-chips')) setModeMenu(false); });
  $('mobile-panel').onclick = () => { $('panel').classList.contains('is-open') ? closeMobilePanel() : openMobilePanel(); };
  $('close-mobile-panel').onclick = closeMobilePanel;
  document.querySelector('.skip').onclick = () => { openMobilePanel(); $('dataset-title').focus(); };
  $('toggle-insights').onclick = () => openInsights($('insight-content').hidden);
  if (typeof ResizeObserver === 'function') new ResizeObserver(syncBottomPanel).observe($('insights')); else window.addEventListener('resize', syncBottomPanel);
  $('open-table').onclick = () => { $('results').hidden = false; closeMobilePanel(); $('toggle-table').focus(); };
  $('toggle-table').onclick = () => { $('results').hidden = true; $('open-table').focus(); };
  $('prev-page').onclick = () => { state.page--; renderTable(); };
  $('next-page').onclick = () => { state.page++; renderTable(); };
  $('theme').onchange = applyTheme;
  const colorMedia = matchMedia('(prefers-color-scheme: dark)');
  const onColorChange = () => { if ($('theme').value === 'auto') applyTheme(); };
  if (colorMedia.addEventListener) colorMedia.addEventListener('change', onColorChange); else colorMedia.addListener(onColorChange);
  matchMedia('(max-width: 760px) and (orientation: portrait)').addEventListener?.('change', () => { if (!mobilePortrait()) $('panel').classList.remove('is-open'); renderPanel(); });
  document.addEventListener('keydown', e => { if (e.key === 'Escape' && !$('results').hidden) { $('results').hidden = true; $('open-table').focus(); } });
}

/**
 * data/lines-*.json: per drawn record, its line as encoded polyline parts (build-data.py, 15 m simplification). A record
 * of the BMA map with a stretch of its own draws that one, and the stretches no record speaks of come from the same row
 * (0.9.7: `pieces`, js/bma-counts.js placeStretches).
 */
function addLines(raw) {
  const extra = new Map();
  for (const s of state.sections) if (s.stretchOf) { if (!extra.has(s.stretchOf)) extra.set(s.stretchOf, []); extra.get(s.stretchOf).push(s); }
  for (const [index, parts] of raw?.rows || []) {
    const record = state.sections[index];
    if (!record) continue;
    for (const s of [record, ...(extra.get(record.id) || [])]) drawLine(s.index, s.pieces ? s.pieces.map(k => parts[k]).filter(Boolean) : parts);
  }
}
function drawLine(index, parts) {
  const decoded = parts.map(p => decodePolyline(p)).filter(p => p.length >= 2);
  if (!decoded.length) return;
  state.geometry.set(index, decoded);
  let b = null;
  for (const part of decoded) for (const [x, y] of part) b = b ? [Math.min(b[0], x), Math.min(b[1], y), Math.max(b[2], x), Math.max(b[3], y)] : [x, y, x, y];
  state.bbox.set(index, b);
}

/** One GeoJSON feature per drawn record; filters and focus change layer filters and states, never this data. */
function buildFeatures() {
  state.features = [];
  for (const [index, parts] of state.geometry) {
    const s = state.sections[index];
    const properties = {sid: index, t: s.typeId, k: s.kind, route: s.routeId, color: null};
    for (const a of s.aadt) {
      const c = fillFor(a.v, a.series);
      if (!c) continue;
      if (a.series === 'doh') { properties.vd = a.v; properties.fd = c.fill; }
      if (a.series === 'drr') { properties.vr = a.v; properties.fr = c.fill; }
      if (a.series === 'exat') { properties.ve = a.v; properties.fe = c.fill; }
      if (a.series === 'bma') { properties.vb = a.v; properties.fb = c.fill; }
    }
    // A main road of the BMA map with no count carries its estimated level (0.9.0), as the DOH and DRR lines do later.
    const filled = s.kind === 'bma' ? state.bma?.byId.get(s.id) : null;
    if (filled && filled.tier !== 0 && publishedRow(state.bma, filled, 'bma')) { properties.el = filled.level; properties.ef = LEVEL_FILLS[filled.level]; }
    state.features.push({type: 'Feature', id: index, properties, geometry: parts.length === 1 ? {type: 'LineString', coordinates: parts[0]} : {type: 'MultiLineString', coordinates: parts}});
  }
}

function indexData() {
  const d = state.data;
  state.sections = decodeSections(d.sections);
  state.sections.push(...placeStretches(state.sections, state.bma));
  for (const s of state.sections) s.lineIds = [s.routeId]; // the province model counts routes per province through lineIds
  state.sectionById = new Map(state.sections.map(s => [s.id, s]));
  state.routeById = buildRoutes(state.sections, d.routeNames || {});
  state.typeById = new Map(d.types.map(t => [t.id, t]));
  state.agencyById = new Map(d.agencies.map(a => [a.id, a]));
  state.sourcesById = new Map((d.meta.sources || []).map(s => [s.id, s]));
  // Bangkok's counts (0.9.0) join the records they were read on as one more series, before anything is indexed by value.
  if (state.bma) {
    d.traffic.bma = state.bma.rows;
    for (const [id, line] of state.bma.byLine) state.sectionById.get(id)?.aadt.push({series: 'bma', v: line.v, rank: line.rank});
    for (const r of state.routeById.values()) if (r.sections.some(s => state.bma.byLine.has(s.id))) r.aadt = r.sections.flatMap(s => s.aadt.map(a => ({...a, sectionId: s.id}))).sort((a, b) => b.v - a.v);
  }
  state.trafficById = new Map(state.sections.filter(s => s.aadt.length).map(s => [s.id, s.aadt]));
  state.statusByRoute = new Map();
  for (const st of d.status) if (st.route) { if (!state.statusByRoute.has(st.route)) state.statusByRoute.set(st.route, []); state.statusByRoute.get(st.route).push(st); }
  // A DRR route's row reads on every drawn line of the route (`ids`); its longest line (`id`) carries the bar and the pin.
  state.seriesMeta = Object.fromEntries(SERIES_IDS.filter(k => d.meta.series[k] && d.traffic[k]).map(k => [k, {...d.meta.series[k], rowsById: new Map(d.traffic[k].flatMap(r => (r.ids || (r.id ? [r.id] : [])).map(id => [id, r])))}]));
  if (state.bma) state.seriesMeta.bma = bmaSeriesMeta(state.bma);
  // The survey station's province as the agency's table gives it (DOH only; DRR tables name none): a province view
  // also holds the ranked records counted there (filterSections).
  for (const r of d.traffic.doh || []) { const s = r.id && r.provinceTable ? state.sectionById.get(r.id) : null; if (s) s.surveyProvince = r.provinceTable; }
}

/** data/agency-logos.json → {agencyId: {file, …}}; each file is decorative (alt="") on a fixed light plate. */
function decodeLogos(raw) {
  const out = {};
  for (const [id, logo] of Object.entries(raw?.logos || {})) if (logo?.file && /^assets\/agency-logos\/[\w.-]+$/.test(logo.file)) out[id] = logo;
  return out;
}

/**
 * A part of the data that did not load is said on the page (citymeter-shell 0.6.0, js/shell/launch.js
 * `citymeter:partial`): what is missing and what that does to the result on screen, with a reload that keeps the
 * address. The words live here, by file: [Thai name, Thai effect, English name, English effect].
 */
const PARTIAL = {
  'data/provinces.geojson': ['กรอบจังหวัด', 'แผนที่ไม่แสดงขอบจังหวัด', 'Province outlines', 'The map shows no province outlines'],
  'basemap': ['แผนที่ฐาน', 'ถนน แหล่งน้ำ และอาคารพื้นหลังอาจไม่แสดง ข้อมูลในแผงและตารางยังใช้ได้', 'Basemap', 'Roads, water and background buildings may be missing; the panel and the table still work'],
  'data/lines-doh.json': ['แนวตอนควบคุมกรมทางหลวง', 'แผนที่ไม่แสดงแนวทางหลวง ตัวเลขในแผงและตารางยังครบ', 'Department of Highways lines', 'The map shows no highway lines; the panel and the table are complete'],
  'data/lines-drr.json': ['แนวสายทางหลวงชนบท', 'แผนที่ไม่แสดงแนวทางหลวงชนบท ตัวเลขในแผงและตารางยังครบ', 'Department of Rural Roads lines', 'The map shows no rural highway lines; the panel and the table are complete'],
  'data/lines-exat.json': ['แนวทางพิเศษ', 'แผนที่ไม่แสดงแนวทางพิเศษ', 'Expressway lines', 'The map shows no expressway lines'],
  'data/lines-bma.json': ['แนวถนนในแผนที่ กทม.', 'แผนที่ไม่แสดงแนวถนนของกรุงเทพมหานคร ตัวเลขในแผงและตารางยังครบ', 'Bangkok road map lines', 'The map shows no Bangkok (BMA) road lines; the panel and the table are complete'],
  'data/lines-lao.json': ['แนวถนนในทะเบียนเทศบาล', 'แผนที่ไม่แสดงแนวถนนในทะเบียนเทศบาล (นำร่อง 4 แห่ง)', 'Municipal register road lines', 'The map shows no municipal register road lines (pilot of four)'],
  'data/lines-pty.json': ['แนวถนนพัทยา', 'แผนที่ไม่แสดงแนวถนนในหลักฐานเมืองพัทยา', 'Pattaya road lines', 'The map shows no Pattaya City road lines'],
  'data/agency-logos.json': ['ตราหน่วยงาน', 'หน่วยงานแสดงด้วยชื่ออย่างเดียว ไม่มีตรา', 'Agency marks', 'Agencies are shown by name only, without marks'],
  'data/lines-osm.json': ['ถนนใน OSM ระดับ C1–C5 ที่ตัดเส้นซ้ำแล้ว', 'เส้นเทาระดับ C1–C5 มาจากแผนที่ฐานแบบเดิม จึงซ้อนกับแนวของหน่วยงานได้', 'OSM roads C1–C5 without duplicates', 'The grey C1–C5 lines come from the basemap as before, so they can overlap the agencies’ lines'],
  'vehicles': ['รถจดทะเบียนใหม่ในพื้นที่ (จาก Administrative Area)', 'ภาพรวมไม่แสดงบริบทรถจดทะเบียนใหม่ ส่วนอื่นของหน้ายังครบ', 'New vehicles in the area (from Administrative Area)', 'The overview shows no new-vehicle context; the rest of the page is complete'],
  'data/estimates.json': ['ค่าที่เติมของเส้นที่ไม่มียอดนับ', 'เส้นที่ไม่มียอดนับไม่แสดงยอดปีก่อนหน้าหรือค่าประมาณ ยอดนับของหน่วยงานยังครบ', 'Filled-in values of lines with no count', 'Lines with no count show no earlier-year count or estimate; the agencies’ counts are complete'],
  [BMA_TRAFFIC_URL]: ['ยอดนับรถบนถนนของ กทม.', 'ไม่มีชุดปริมาณจราจรของ กทม. ให้เลือก ชุดของหน่วยงานอื่นยังครบ', 'Traffic counts on Bangkok roads', 'The Bangkok traffic series is not offered; the other agencies’ series are complete'],
  'data/traffic-classes.json': ['ประเภทรถของแต่ละระเบียน', 'ไม่แสดงประเภทรถ ปริมาณจราจรรวมยังครบ', 'Vehicle classes of each record', 'Vehicle classes are not shown; traffic totals are complete'],
};
/**
 * data/traffic-classes.json (traffic plan T-02) → {meta, series: {k: Map(rank → class values)}}. A row is
 * [rank, v, …class columns]: it is kept only when rank and v equal the same row of road.json traffic[k], so a file
 * of another build never lends its classes to a row. The columns are meta.series[k].columns; a blank cell is null.
 */
function decodeTrafficClasses(raw, traffic) {
  const series = {};
  for (const [k, rows] of Object.entries(raw?.rows || {})) {
    const ref = traffic?.[k] || [];
    const byRank = new Map();
    for (const [rank, v, ...cells] of rows || []) if (ref[rank - 1]?.rank === rank && ref[rank - 1]?.v === v) byRank.set(rank, cells);
    series[k] = byRank;
  }
  return {meta: raw?.meta || {}, series};
}
/** Not the first screen's data: fetched once the page is ready, said on the page when it fails. */
function loadTrafficClasses() {
  return fetchJSON('data/traffic-classes.json')
    .then(raw => {
      state.trafficClasses = decodeTrafficClasses(raw, state.data?.traffic);
      // Bangkok's counts bring their own six classes (0.9.0, data/bma-traffic.json): the same reading, inside that series.
      if (state.bma) { state.trafficClasses.meta.series = {...state.trafficClasses.meta.series, bma: bmaClassInfo(state.bma)}; state.trafficClasses.series.bma = state.bma.cells; }
      // T-10: an open record or route draws its mix now (the panel showed “loading” until the file came); T-11: a share
      // ranking from the address takes effect, the table's share columns fill and the chart's switch opens.
      if (state.rankBy !== 'volume') update({fit: state.panel.mode === 'overview' && state.focusMode === 'auto'});
      else { if (state.panel.mode !== 'overview') renderPanel(); renderTable(); drawChart(); }
      return state.trafficClasses;
    })
    .catch(e => {
      state.trafficClassesFailed = true;
      // A share ranking from the address falls back to volume (said on the page by the partial notice).
      state.rankBy = 'volume';
      update();
      partial('data/traffic-classes.json'); console.warn('Optional dataset unavailable', 'data/traffic-classes.json', e); return null;
    });
}
/* ---------- filled-in traffic values (0.8.0) ---------- */
/**
 * The series' own drawn lines in a scope, by what their traffic value is: counted, carried from an earlier year,
 * estimated, or none (held back, or the file is not in). Lines only — never lengths, never added to the counts.
 */
function coverageOf(scope) {
  const kind = state.series;
  if (kind === 'bma') return state.estimatesOn ? bmaCoverage(state.bma, scope, {drawn: s => state.geometry.has(s.index)}) : null;
  if (!state.estimates || !state.estimatesOn || (kind !== 'doh' && kind !== 'drr')) return null;
  const out = {unit: kind === 'doh' ? 'ตอนควบคุม ทล.' : 'สาย ทช.', total: 0, counted: 0, carried: 0, estimated: 0, none: 0};
  for (const s of scope) {
    if (s.kind !== kind || !state.geometry.has(s.index)) continue;
    out.total += 1;
    const own = s.aadt.some(a => a.series === kind);          // a DRR bridge may carry Bangkok's count, which is not DRR's
    const row = own ? null : state.estimates.byId.get(s.id);
    if (own) out.counted += 1;
    else if (row && row.tier === 2 && publishedRow(state.estimates, row, kind)) out.carried += 1;
    else if (row && row.tier === 3 && publishedRow(state.estimates, row, kind)) out.estimated += 1;
    else out.none += 1;
  }
  return out;
}
/** The dashed lines are on screen: the file is in, the switch is on, and the series is an agency's the layer fills. */
const estimatesDrawn = () => state.estimatesOn && (state.series === 'bma' ? state.bma?.meta.publish?.works === true : Boolean(state.estimates) && (state.series === 'doh' || state.series === 'drr'));
/** The experimental levels of the grey context: the reader's switch, the context itself and both files. */
const osmEstimatesDrawn = () => Boolean(state.estimates?.osm) && state.osmEstimatesOn && state.osmRoads && Boolean(state.osmMajor);
/** Give each C1–C5 context line its expected level (by its row in data/lines-osm.json), once both files are in. */
function levelOsmContext() {
  const levels = state.estimates?.osm;
  if (!levels || !state.osmMajor || state.osmMajor.leveled) return;
  for (const f of state.osmMajor.features) { const v = levels[f.properties.n]; if (v !== undefined) f.properties.lv = Number(v); }
  state.osmMajor.leveled = true;
}
/** Put the filled-in levels on the lines that have no count (never on a line with one) and draw them. */
function applyEstimates() {
  const est = state.estimates;
  if (!est) return;
  for (const f of state.features) {
    const s = state.sections[f.properties.sid];
    const row = s && s.kind !== 'bma' && !s.aadt.some(a => a.series === s.kind) ? est.byId.get(s.id) : null;
    if (row && row.tier !== 0 && publishedRow(est, row, s.kind)) { f.properties.el = row.level; f.properties.ef = LEVEL_FILLS[row.level]; }
  }
  levelOsmContext();
  if (state.loaded) {
    state.lines?.refresh();
    if (state.osmMajor) state.osm?.setMajor(state.osmMajor);
    state.osm?.setEstimate(osmEstimatesDrawn());
    updateSpatialLayers();
  } else renderLegend();
  renderModeMenu();
  // An open record or route shows its filled-in value now; the overview gains its “how complete” block.
  renderPanel();
}
/** Not the first screen's data: fetched once the page is ready, said on the page when it fails. */
function loadEstimates() {
  return fetchJSON(ESTIMATES_URL)
    .then(raw => { state.estimates = decodeEstimates(raw, {roadBuilt: state.data?.meta?.built}); applyEstimates(); return state.estimates; })
    .catch(e => { state.estimates = null; partial(ESTIMATES_URL); console.warn('Optional dataset unavailable', ESTIMATES_URL, e); return null; });
}
/** data/lines-osm.json (0.4.1) → a FeatureCollection of the grey C1–C5 context; rows [way id, class index, name, name:en, polyline]. */
function decodeOsmContext(raw) {
  const classes = raw?.meta?.classes || [];
  const features = [];
  // `n` is the row's place in the file: data/estimates.json gives the expected level of row n (0.8.0).
  (raw?.rows || []).forEach(([wid, ci, name, nameEn, encoded], n) => {
    const coordinates = decodePolyline(encoded);
    if (coordinates.length < 2 || !classes[ci]) return;
    features.push({type: 'Feature', properties: {class: classes[ci], name: name || '', nameEn: nameEn || '', wid, n}, geometry: {type: 'LineString', coordinates}});
  });
  return {type: 'FeatureCollection', features};
}
function partial(key) {
  const words = PARTIAL[key];
  if (!words || typeof window === 'undefined') return;
  window.dispatchEvent(new CustomEvent('citymeter:partial', {detail: {id: key, label: words[0], effect: words[1], labelEn: words[2], effectEn: words[3]}}));
}

async function init() {
  try {
    // The BMA map's lines (data/lines-bma.json) were withheld in 0.3.2–0.4.2 (owner 2026-12-05 09:10, remove the entire set of Bangkok road lines) and are
    // back from 0.5.0 (owner 23:32: open data, used without asking); while withheld the build writes a placeholder
    // with no line (BMA_MAP_PUBLISHED), which adds nothing to the map.
    const resources = ['data/road.json', 'data/lines-doh.json', 'data/lines-drr.json', 'data/lines-exat.json', 'data/provinces.geojson', 'data/agency-logos.json', 'data/lines-pty.json', 'data/lines-lao.json', 'data/lines-bma.json', BMA_TRAFFIC_URL];
    // The grey C1–C5 context (0.4.1) is context, not the page's data: it does not hold up the first screen.
    state.osmMajorPromise = fetchJSON('data/lines-osm.json').then(decodeOsmContext)
      .catch(e => { partial('data/lines-osm.json'); console.warn('Optional dataset unavailable', 'data/lines-osm.json', e); return null; });
    const results = await Promise.allSettled(resources.map(fetchJSON));
    if (results[0].status === 'rejected') throw results[0].reason;
    state.data = results[0].value;
    // A file that did not load is said on the page (citymeter-shell 0.6.0).
    resources.forEach((r, i) => { if (results[i].status === 'rejected') { partial(r); console.warn('Optional dataset unavailable', r, results[i].reason); } });
    // Bangkok's counts (0.9.0): a file of another build is refused like one that did not load.
    if (results[9].status === 'fulfilled') {
      try { state.bma = decodeBmaTraffic(results[9].value, {roadBuilt: state.data.meta.built}); }
      catch (e) { partial(BMA_TRAFFIC_URL); console.warn('Optional dataset unavailable', BMA_TRAFFIC_URL, e); }
    }
    indexData();
    // TS-20: the OTP's lengths by category as year-by-year readings (the length view's lower half).
    state.lengths = lengthDocs(state.data.measures, state.data.meta.measures);
    for (const i of [1, 2, 3, 6, 7, 8]) if (results[i].status === 'fulfilled') addLines(results[i].value);
    buildFeatures();
    const provinces = results[4].status === 'fulfilled' ? results[4].value : null;
    state.provinces = provinces?.type === 'FeatureCollection' && Array.isArray(provinces.features) ? provinces : {type: 'FeatureCollection', features: []};
    state.logos = results[5].status === 'fulfilled' ? decodeLogos(results[5].value) : {};
    registerDataNames(state);
    fillOptions();
    restoreFromURL();
    $('toggle-3d').setAttribute('aria-pressed', String(state.view3d));
    renderModeMenu();
    try { $('theme').value = localStorage.getItem('citymeter-road-theme') || 'auto'; } catch {}
    applyTheme();
    wireEvents();
    // A name typed opens what it names (js/shell/finder.js; the names of this page: js/find.js).
    state.finder = installFinder({register: FIND, context: async () => { const junctions = await fetchJSON('data/bma-intersections.json').catch(() => null); return {routeNames: state.data.routeNames, sections: state.sections, junctions: junctions?.rows || [], provinceName: code => (state.provinces?.features || []).filter(f => (f.id || f.properties.code) === code).flatMap(f => [f.properties.name, f.properties.nameEn])}; }});
    update();
    if (state.panel.mode !== 'overview') openMobilePanel();
    state.ready = true;
    window.dispatchEvent(new CustomEvent('citymeter:ready'));
    // Vehicle classes per traffic row (traffic plan T-02) wait for the first screen; they are not in `resources`.
    state.trafficClassesPromise = loadTrafficClasses();
    // The filled-in values of lines with no count (0.8.0) wait for the first screen too.
    state.estimatesPromise = loadEstimates();
    for (const k of REPORT_IDS) {
      if (!state.layers[k]) continue;
      loadReports(k).then(() => { refreshReportLayer(); renderModeMenu(); renderLegend(); })
        .catch(e => { console.warn('Road reports', k, e); state.layers[k] = false; renderModeMenu(); renderLegend(); saveURL(); });
    }
    startMap();
  } catch (e) {
    window.dispatchEvent(new CustomEvent('citymeter:load-error', {detail: {message: 'โหลดข้อมูลถนนไม่สำเร็จ กรุณาลองอีกครั้ง', resource: e.resource, status: e.status, phase: e.phase || 'startup', diagnostic: e.message}}));
    console.error(e);
  }
}

// Developer hook for live tuning in a browser console (not an API; may change without notice).
window.__citymeter = {state, get map() { return state.map; }, update, fitMap, updateSpatialLayers, applyPreset: (name, opts) => state.map && applyPreset(state.map, name, opts), selectSection, selectRoute, setSeries};

init();
