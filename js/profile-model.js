/**
 * Road insight and profile models — pure.
 *
 *  computeInsight — the first finding: the busiest records of ONE traffic series inside the record scope (vehicles
 *                   per day as the source reports them, one year, one agency); never mixed across series.
 *  agencyRanking  — who maintains the roads in the research master: source observations per responsible agency
 *                   group (counts of records, never lengths).
 *  buildRouteProfile / buildSectionDetail — the route and record panels.
 */
import {KIND, provinceByCode, highwayNumber} from './model.js';

/**
 * Top rows of a series whose record is in the scope (or every row when no scope). `rows`: data/road.json
 * traffic[series]; `sectionById`; `scopeIds`: Set of record ids after the filters, or null.
 */
/** The first finding's province share is read over this many of the busiest rows of the scope. */
export const SHARE_TOP = 100;

export function computeInsight(rows = [], {sectionById = new Map(), scopeIds = null, top = 3, meta = {}} = {}) {
  // A row stands on its own record, else on the first other drawn line of its route in the scope (DRR `ids`, 0.3.0).
  const inScope = [];
  for (const r of rows) {
    const id = (r.ids || (r.id ? [r.id] : [])).find(x => sectionById.has(x) && (!scopeIds || scopeIds.has(x)));
    if (id) inScope.push(id === r.id ? r : {...r, id});
  }
  const lead = inScope.slice(0, top).map(r => ({...r, section: sectionById.get(r.id)}));
  // The province of a value: the one the agency's table names for it (DOH: the survey station's), else the province
  // holding the halfway point of the record's drawn line (DRR tables name none). Counted over the busiest SHARE_TOP
  // rows of the scope (0.3.0: the full tables would make it the province with the most survey stations, not the busiest).
  const provinces = new Map();
  const shareRows = inScope.slice(0, SHARE_TOP);
  const tableBasis = shareRows.some(r => r.provinceTable);
  for (const r of shareRows) {
    const p = tableBasis ? r.provinceTable : provinceOfRow(r, sectionById);
    if (p) provinces.set(p, (provinces.get(p) || 0) + 1);
  }
  const topProvince = [...provinces.entries()].sort((a, b) => b[1] - a[1])[0] || null;
  return {
    // `ranked`: a Bangkok road counted only where it ends is a lower bound and holds no rank (0.9.0).
    series: meta.id || '', rows: inScope.length, ranked: inScope.filter(r => !r.end).length, total: rows.length, lead,
    max: inScope[0]?.v ?? null, min: inScope.length ? inScope[inScope.length - 1].v : null,
    topProvince: topProvince ? {code: topProvince[0], count: topProvince[1], of: shareRows.length, name: provinceByCode(topProvince[0])?.th || topProvince[0], basis: tableBasis ? 'table' : 'line'} : null,
    unmapped: rows.filter(r => !r.id).length,
  };
}

/** The province of a traffic row: the table's own (provinceTable), else its record's drawn-line province. */
export const provinceOfRow = (r, sectionById = new Map()) => r?.provinceTable || sectionById.get(r?.id)?.provinceCode || '';

/** Records per responsible-agency group (data/road.json agencyGroups), largest first; the “none” group last. */
export function agencyRanking(groups = []) {
  const named = groups.filter(g => g.kind !== 'none').sort((a, b) => b.records - a.records);
  return [...named, ...groups.filter(g => g.kind === 'none')];
}

/** Routes ranked inside the scope: by their highest AADT in the series first, then by sections in the scope. */
export function rankRoutes(scope, routeById, {series = 'doh', limit = 12} = {}) {
  const counts = new Map();
  for (const s of scope) counts.set(s.routeId, (counts.get(s.routeId) || 0) + 1);
  const rows = [...counts.entries()].map(([id, n]) => {
    const r = routeById.get(id);
    const peak = r?.aadt.find(a => a.series === series)?.v ?? null;
    return {id, route: r, inScope: n, peak};
  }).filter(x => x.route);
  rows.sort((a, b) => (b.peak ?? -1) - (a.peak ?? -1) || b.inScope - a.inScope || a.route.name.localeCompare(b.route.name, 'th'));
  return rows.slice(0, limit);
}

export function buildRouteProfile(route, {scopeIds = null, statusByRoute = new Map(), trafficById = new Map()} = {}) {
  if (!route) return null;
  const sections = route.sections.map(s => ({...s, inScope: !scopeIds || scopeIds.has(s.id), traffic: trafficById.get(s.id) || []}));
  const provinces = route.provinceCodes.map(code => provinceByCode(code)).filter(Boolean);
  const peak = route.aadt[0] || null;
  return {
    route, kind: KIND[route.kind], sections, provinces,
    lengthKm: route.lengthKm, sectionsCount: route.sections.filter(s => !s.stretchOf).length,
    peak, status: statusByRoute.get(route.id) || [],
    title: route.kind === 'doh' && route.code ? `ทางหลวงหมายเลข ${highwayNumber(route.code)}` : route.name,
  };
}

export function buildSectionDetail(section, {routeById = new Map(), trafficById = new Map(), sourcesById = new Map(), statusByRoute = new Map(), series = {}} = {}) {
  if (!section) return null;
  const route = routeById.get(section.routeId) || null;
  const traffic = (trafficById.get(section.id) || []).map(t => ({...t, meta: series[t.series] || {}}));
  const source = sourcesById.get(section.sourceId) || null;
  const siblings = route ? route.sections.length : 0;
  const provinces = (section.provinceCodes?.length ? section.provinceCodes : [section.provinceCode]).map(code => provinceByCode(code)).filter(Boolean);
  return {section, route, traffic, source, siblings, province: provinceByCode(section.provinceCode), provinces, status: route ? statusByRoute.get(route.id) || [] : []};
}
