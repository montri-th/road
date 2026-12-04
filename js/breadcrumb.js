/**
 * Breadcrumb — ประเทศไทย › จังหวัด › สายทาง › ตอน, through the shared shell (js/shell/breadcrumb.js, citymeter-shell).
 *
 * The province crumb links its production page /v3/citymeter/{code}; production has no road dataset checked yet
 * (`road` is the product code in the dataset registry), so the links carry no `d`. A route is a network the reader
 * came through and a record (a DOH control section, a DRR line, an EXAT system) the place the reader is in: neither is
 * a production area, so neither crumb has a production link. The address names them `n=route:<id>` and
 * `e=section:<id>` (js/app.js). Rules:
 *   - the province crumb comes from the record's own province (the province holding the halfway point of its drawn
 *     line, a display join made at build time), else the filter;
 *   - a record belongs to one route, so its route crumb is always there — unless the route is the record itself
 *     (an EXAT system, a DRR line alone on its code);
 *   - a route that spans several provinces shows the province only when the province filter is set;
 *   - with four crumbs on narrow screens the upper levels collapse behind “…”.
 */
import {provinceByCode} from './provinces-list.js';
import {buildBreadcrumb as shellBreadcrumb, renderBreadcrumb, breadcrumbText} from './shell/breadcrumb.js';

/** Production carries no road dataset yet (not checked): crumbs link the place alone (no `?d=`). */
const PRODUCTION_DATASET = '';
const shellProvince = code => { const p = provinceByCode(code); return p ? {code: p.code, th: p.th} : null; };

/** Pure model. `provinceCode`: the record's or filter's province; `route`: {id, name} or null; `section`: {id, name} or null. */
export function buildBreadcrumb({provinceCode = '', route = null, section = null} = {}) {
  const code = provinceByCode(provinceCode)?.code || '';
  return shellBreadcrumb({
    province: code,
    network: route ? {id: route.id, name: route.name} : null,
    site: section ? {id: section.id, name: section.name, province: code} : null,
  }, {dataset: PRODUCTION_DATASET, provinceByCode: shellProvince});
}

export {renderBreadcrumb, breadcrumbText};
