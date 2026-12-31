/**
 * CityMETER · Road — the names a reader of this page may type (js/shell/finder.js lists them and opens what they name).
 * A numbered route, a named road or section, or a junction of Bangkok where vehicles were counted.
 */
import {decodeSections} from './model.js';

export const SEARCH_KINDS = Object.freeze([{id: 'route', auto: true}, {id: 'intersection'}, {id: 'section'}]);
export const SEARCH_HEADS = Object.freeze([['ทางหลวงแผ่นดินหมายเลข', 'ทางหลวงหมายเลข', 'ทางหลวง', 'ทล.'], ['ถนน', 'ถ.'], ['ซอย', 'ซ.'], ['แยก', 'สี่แยก']]);
export const SEARCH_HINT = 'ลองเลขทางหลวง ชื่อถนน ชื่อแยก หรือจังหวัด';
const plain = code => String(code || '').replace(/^0+/, '');

export function* searchEntries({routeNames = {}, sections = [], junctions = [], provinceName = () => []}) {
  const used = new Map();
  for (const s of sections) if (s.routeId) used.set(s.routeId, (used.get(s.routeId) || 0) + 1);
  for (const [id, name] of Object.entries(routeNames)) if (used.has(id)) { const code = id.split(':').pop(); yield {id, kind: 'route', name: `ทางหลวงหมายเลข ${plain(code)}`, aka: [name, `ทล.${plain(code)}`], codes: [plain(code), code], full: name, weight: used.get(id)}; }
  for (const j of junctions) yield {id: j.id, kind: 'intersection', name: j.name, province: 'BKK', within: provinceName('BKK'), at: [j.lon, j.lat]};
  for (const s of sections) if (s.name) yield {id: s.id, kind: 'section', name: s.name, within: (s.provinceCodes || [s.provinceCode]).flatMap(provinceName), province: s.provinceCode || '', weight: s.lengthKm || 0, at: [s.lng, s.lat], row: s};
}

export function searchNote(entry, {provinceName = () => []}) {
  if (entry.kind === 'route') return ['เส้นทาง', entry.full].filter(Boolean).join(' · ');
  if (entry.kind === 'intersection') return 'แยกที่นับรถ · กรุงเทพมหานคร';
  const s = entry.row;
  return [s.routeCode && s.kind === 'doh' ? `ทางหลวง ${plain(s.routeCode)}` : 'ถนน', provinceName(s.provinceCode)[0]].filter(Boolean).join(' · ');
}

/** The address a name opens, in the shared grammar (js/shell/url.js). */
export const searchAddress = entry => (entry.kind === 'route' ? `n=route:${encodeURIComponent(entry.id)}` : `e=${entry.kind}:${encodeURIComponent(entry.id)}`);

/** The files the names come from, and how they are read, for the pictures and titles of shared links. */
export const SEARCH_FILES = Object.freeze({road: 'data/road.json', junctions: 'data/bma-intersections.json', provinces: 'data/provinces.geojson'});
export function searchContext(f) {
  const names = new Map(f.provinces.features.map(p => [p.id || p.properties.code, [p.properties.name, p.properties.nameEn]]));
  return {routeNames: f.road.routeNames, sections: decodeSections(f.road.sections), junctions: f.junctions.rows, provinceName: code => names.get(code) || []};
}
