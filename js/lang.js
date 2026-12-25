/**
 * CityMETER · Road · page language (citymeter-shell, js/shell/i18n.js). js/app.js imports this module first, so an
 * English page is translated before anything renders. The fixed words of the page and the sentences the panels build
 * are in js/lang-en.js (exact words and patterns keyed by the Thai). Names come from the data's own English and are
 * never translated here (demo-platform-review §5.8): provinces from js/provinces-list.js (CityMETER production
 * codes), road types, the national agencies and the status labels from data/road.json (the research master's own
 * English columns). Road and section names, highway names, local governments, DOH offices and source titles have no
 * English in the research master, so they stay Thai (keepThai) and are marked lang="th" where they stand alone.
 */
import {LANG, registerDictionary, registerNames, keepThai, startTranslation, translate} from './shell/i18n.js';
import {PROVINCE_LIST} from './provinces-list.js';
import ROAD_EN from './lang-en.js';

if (LANG === 'en') {
  registerDictionary(ROAD_EN);
  startTranslation();
  // The English is a draft until reviewed (demo-platform-review §5.8): the help dialog says so.
  const note = () => {
    const intro = document.querySelector('.usage-dialog .help-intro');
    if (!intro || document.getElementById('draft-english-note')) return;
    const p = document.createElement('p');
    p.id = 'draft-english-note';
    p.className = 'help-intro';
    p.textContent = 'English is a draft translation from the Thai. The research master has no English names for roads, sections, highway offices or local governments, so they stay in Thai; the product statement is in Thai.';
    intro.after(p);
  };
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', note, {once: true}); else note();
}

/** Register the English the data carries (state = js/app.js state after indexData). */
export function registerDataNames(state) {
  if (LANG !== 'en' || !state?.data) return;
  const d = state.data;
  const pairs = [];
  for (const p of PROVINCE_LIST) if (p.en) pairs.push([p.th, p.en], [`จังหวัด${p.th}`, p.en]);
  const exact = {};
  for (const t of d.types || []) if (t.en) exact[t.th] = t.en;
  // An agency named like a province (กรุงเทพมหานคร) keeps the province's English here; js/lang-en.js names the agency in
  // the agency list by context.
  const provinceNames = new Set(PROVINCE_LIST.map(p => p.th));
  for (const a of d.agencies || []) if (a.en && !provinceNames.has(a.th)) exact[a.th] = a.en;
  for (const s of d.status || []) if (s.en) exact[s.th] = s.en;
  registerDictionary({exact});
  registerNames(pairs);
  const thai = new Set();
  const add = v => { if (v && /[ก-๙]/.test(v)) thai.add(v); };
  // A period the dictionary reads (ปีงบประมาณ 2569 = FY2026, a Thai date) is not a name: kept Thai it left the series
  // period of the first finding in Thai inside an English sentence (live 0.1.1: “… Rural Roads · ปีงบประมาณ 2569”).
  const period = v => { if (v && translate(v) == null) add(v); };
  // Section and line names, DOH offices and DRR route codes (นบ.3021: the agency's own code) stay as the sources write them.
  for (const s of state.sections) { add(s.name); add(s.depot); add(s.district); add(s.division); if (s.kind === 'drr') add(s.routeCode); }
  // 0.3.0: the BMA map's districts, from/to names and surface words, and the Pattaya City evidence (road names,
  // document titles, the place in each document) stay as the sources write them.
  for (const s of state.sections) {
    if (s.kind !== 'bma' && s.kind !== 'pty') continue;
    if (s.bmaDistrict) { add(s.bmaDistrict); add(`เขต${s.bmaDistrict}`); }
    add(s.fromRef); add(s.toRef); add(s.surface);
  }
  // 0.4.0: the municipal register roads drawn from OSM keep their register and OSM names Thai.
  for (const s of state.sections) {
    if (s.kind !== 'lao') continue;
    add(s.unit); add(s.fromRef); add(s.toRef); add(s.surface);
    for (const part of String(s.osmNames || '').split(' · ')) add(part);
  }
  for (const x of d.meta?.lao?.pilot || []) { add(x.name); add(String(x.name).replace(/\s+/g, '')); }
  const pattaya = d.meta?.pattaya || {};
  for (const r of pattaya.roads || []) add(r.name);
  for (const e of [...(pattaya.evidence || []), ...(pattaya.summary || [])]) {
    add(e.name); add(e.title); add(e.at); for (const part of String(e.at || '').split(' · ')) add(part);
    for (const part of String(e.period || '').split(' · ')) period(part);
  }
  for (const r of state.routeById.values()) { add(r.full); if (r.kind === 'exat') add(r.name); }
  for (const a of d.agencies || []) if (!a.en) add(a.th);
  for (const s of d.status || []) add(s.road);
  for (const s of d.meta?.sources || []) { add(s.title); add(String(s.title || '').split(' — ')[0]); add(s.provider); period(s.period); }
  for (const k of Object.keys(d.traffic || {})) for (const r of d.traffic[k] || []) { add(r.n); add(r.place); }
  // 0.9.0: the places สจส. surveyed, the directions of a bridge and the survey tables' own titles.
  if (state.bma) {
    for (const l of state.bma.byLine.values()) { for (const h of l.history) add(h.name); for (const x of l.bridge?.directions || []) add(x.name); }
    const m = state.bma.meta;
    for (const v of [m.series.title, m.series.provider, m.bridgeSource?.title]) add(v);
  }
  keepThai([...thai]);
}

/** Names read after the first screen (the Pattaya intersections of the monthly view, 0.6.1) stay as the source writes them. */
export function keepThaiNames(list) {
  if (LANG !== 'en') return;
  keepThai([...new Set((list || []).filter(v => v && /[ก-๙]/.test(v)))]);
}

