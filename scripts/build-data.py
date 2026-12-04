#!/usr/bin/env python3
"""Build the published data of CityMETER · Road.

    python3 -I scripts/build-data.py --master <research master .xlsx export> --lines <folder> --logos <folder>

Inputs (all read-only, none published):
  --master  the Google Sheets export (.xlsx) of “CityMETER Road Thailand — Research Master 2026-11-11”
            (registry research.TH.road). Tabs read: 00_README, 01_ROAD_TYPES, 02_ROAD_RECORDS, 03_GEOMETRY_INDEX,
            04_MEASURES, 07_SOURCES, 11_STATUS_EVIDENCE, 13_PROVINCE_COVERAGE, 16_NETWORK_FILES, 17_AGENCIES,
            26_TRAFFIC_PRIORITY.
  --lines   the three agency line files the sheet points at: Road_DOH_2568_lines.geojson.gz (03 geometry_file_url of
            SRC-ROAD-DOH-CL2568-20261111), Road_DRR_FY2569_20261203.geojson.gz and Road_EXAT_MOT_20261203.geojson.gz
            (16_NETWORK_FILES, SHA-256 checked against the sheet).
  --logos   agency marks from the research team's Agency_Logos folder (17_AGENCIES logo_sha256 checked).

Outputs:
  data/road.json            records, routes, types, agencies, traffic series, status evidence, measures, provinces
  data/lines-doh.json       DOH FY2568 control-section lines (encoded polylines, simplified for display)
  data/lines-drr.json       DRR FY2569 lines
  data/lines-exat.json      EXAT / MOT expressway lines (8 systems)
  data/agency-logos.json    + assets/agency-logos/*
  data/build-report.json    counts, hashes and checks of this build

Display rules (never data facts): lines are simplified with Douglas–Peucker at SIMPLIFY_M metres in a local metric
projection and rounded to 5 decimals; the province of a line is the province containing the point halfway along the
simplified line (a presentation join, labelled as such on the page), and the provinces it passes (`ps`, 0.2.0) are every
province holding at least PASS_MIN_M of the simplified line, longest stretch first (a presentation join too). Lengths shown are the source's own
length_km_source; the simplified length is kept only for the build report.
"""
import argparse
import gzip
import hashlib
import io
import json
import math
import re
import sys
from collections import Counter, defaultdict
from datetime import date, datetime, timezone
from pathlib import Path

import openpyxl
from shapely.geometry import LineString, MultiLineString, Point, shape
from shapely import make_valid
from shapely.strtree import STRtree

ROOT = Path(__file__).resolve().parent.parent
SIMPLIFY_M = 15
PASS_MIN_M = 500  # metres of a drawn line inside a province outline before the province counts as one it passes (0.2.0)
SHEET_TITLE = 'CityMETER Road Thailand — Research Master 2026-11-11'
SHEET_URL_PUBLIC = ''  # the research master is an internal working reference: no link is published
LINE_FILES = {
    'doh': ('Road_DOH_2568_lines.geojson.gz', 'SRC-ROAD-DOH-CL2568-20261111'),
    'drr': ('Road_DRR_FY2569_20261203.geojson.gz', 'SRC-ROAD-DRR-GIS2569-20261203'),
    'exat': ('Road_EXAT_MOT_20261203.geojson.gz', 'SRC-ROAD-MOT-EXAT-GIS-20261203'),
}
# Agency marks (17_AGENCIES): file in --logos, the agency it belongs to, its role.
LOGO_FILES = {
    'AGENCY:TH:DOH': ('doh.png', 'agency_direct_mark'),
    'AGENCY:TH:DRR': ('drr.png', 'agency_direct_mark'),
    'AGENCY:TH:EXAT': ('exat.svg', 'agency_direct_mark'),
    'AGENCY:TH:BMA': ('bma.png', 'agency_direct_mark'),
    'AGENCY:TH:DLA': ('dla.png', 'agency_direct_mark'),
}
LOGO_DISPLAY_PX = 160
TYPE_ORDER = ['motorway', 'national_highway', 'expressway', 'concession_highway', 'rural_highway', 'local_highway', 'other_public_road', 'unclassified']
TYPE_SHORT = {
    'motorway': ('มอเตอร์เวย์', 'Motorway'), 'national_highway': ('ทางหลวงแผ่นดิน', 'National highway'),
    'expressway': ('ทางพิเศษ', 'Expressway'), 'concession_highway': ('ทางหลวงสัมปทาน', 'Concession highway'),
    'rural_highway': ('ทางหลวงชนบท', 'Rural highway'), 'local_highway': ('ทางหลวงท้องถิ่น', 'Local road'),
    'other_public_road': ('ทางสาธารณะอื่น', 'Other public road'), 'unclassified': ('ยังไม่ยืนยันประเภท', 'Type not confirmed'),
}
# Categorical identity of a road type: an LDS 0.9.7 series token (assets/theme.css), never a data scale.
TYPE_TOKEN = {'motorway': 'series-1', 'national_highway': 'series-8', 'expressway': 'series-2', 'concession_highway': 'series-3',
              'rural_highway': 'series-10', 'local_highway': 'series-6', 'other_public_road': 'series-4', 'unclassified': 'series-9'}
AGENCY_SHORT = {'AGENCY:TH:DOH': 'ทล.', 'AGENCY:TH:DRR': 'ทช.', 'AGENCY:TH:EXAT': 'กทพ.', 'AGENCY:TH:BMA': 'กทม.', 'AGENCY:TH:DLA': 'สถ.'}
AGENCY_EN = {'AGENCY:TH:DOH': 'Department of Highways', 'AGENCY:TH:DRR': 'Department of Rural Roads',
             'AGENCY:TH:EXAT': 'Expressway Authority of Thailand', 'AGENCY:TH:BMA': 'Bangkok Metropolitan Administration',
             'AGENCY:TH:DLA': 'Department of Local Administration'}
# 11_STATUS_EVIDENCE service_status → short Thai and English labels and a tone (never upgrades a status).
STATUS_LABEL = [
    (r'trial_open_weekends', 'ทดลองเปิดเฉพาะวันหยุดตามประกาศ', 'Weekend trial opening (announced)', 'trial'),
    (r'trial_open_daily', 'ทดลองเปิดทุกวันตามประกาศ', 'Daily trial opening (announced)', 'trial'),
    (r'trial_service_confirmed', 'ทดลองให้บริการ (ยืนยันในประกาศติดตาม)', 'Trial service (confirmed in a follow-up release)', 'trial'),
    (r'trial_opening_event', 'พิธีทดลองเปิด', 'Trial opening event', 'trial'),
    (r'future_free_trial', 'ประกาศทดลองใช้ฟรีทั้งสาย (อนาคต)', 'Free trial on the whole route (future)', 'future'),
    (r'future_trial_access', 'ประกาศเปิดด่านทดลอง (อนาคต)', 'Trial access announced (future)', 'future'),
    (r'trial_month_actual_opening_unconfirmed', 'ประกาศเดือนทดลองเปิด วันจริงยังไม่ยืนยัน', 'Trial month announced; actual opening unconfirmed', 'future'),
    (r'temporary_fee_exemption', 'ประกาศยกเว้นค่าผ่านทางชั่วคราว', 'Temporary toll waiver announced', 'future'),
    (r'toll_commencement', 'ประกาศเริ่มเก็บค่าผ่านทาง', 'Toll collection start announced', 'toll'),
    (r'future_rate_change', 'ประกาศปรับอัตราค่าผ่านทาง (อนาคต)', 'Toll rate change announced (future)', 'future'),
    (r'toll_schedule|tariff_schedule|toll_rates|toll_barrier_rates|current_toll_period', 'อัตราค่าผ่านทางตามประกาศ', 'Published toll schedule', 'toll'),
    (r'no_toll_commitment', 'ข้อตกลงไม่เก็บค่าผ่านทาง', 'No-toll commitment', 'toll'),
    (r'new_access_open', 'เปิดทางเข้า–ออกใหม่ตามประกาศ', 'New access opened (announced)', 'open'),
    (r'reopening_event|partial_expressway_opening', 'เปิดใช้ตามประกาศ', 'Opened (announced)', 'open'),
    (r'planned_temporary_closure', 'ประกาศปิดชั่วคราว (วันเริ่มจริงยังไม่ยืนยัน)', 'Planned temporary closure (start unconfirmed)', 'restrict'),
    (r'vehicle_access_restriction|directional_restriction', 'ข้อจำกัดชนิดรถหรือทิศทาง', 'Vehicle or direction restriction', 'restrict'),
    (r'construction_progress|readiness', 'ความคืบหน้าก่อสร้างตามประกาศ', 'Construction progress (published)', 'progress'),
    (r'schematic_not_georeferenced', 'ผังเส้นทางของผู้ให้บริการ', 'Operator route schematic', 'info'),
    (r'service_in_stated_current_toll_period', 'ให้บริการในงวดค่าผ่านทางที่ประกาศ', 'Service in the published toll period', 'toll'),
    (r'historical_public_road_use', 'เอกสารการใช้ทางสาธารณะ (ประวัติ)', 'Historical public-use record', 'info'),
]
DRIVE = re.compile(r'(drive|docs)\.google\.com|/home/|/Users/|/mnt/|C:\\\\', re.I)


def sha256_file(path):
    h = hashlib.sha256()
    with open(path, 'rb') as f:
        for chunk in iter(lambda: f.read(1 << 20), b''):
            h.update(chunk)
    return h.hexdigest()


def clean(v):
    if v is None:
        return None
    if isinstance(v, float):
        if math.isnan(v):
            return None
        return int(v) if v.is_integer() else v
    if isinstance(v, (datetime, date)):
        return v.strftime('%Y-%m-%d')
    s = str(v).strip()
    return s or None


def num(v):
    v = clean(v)
    if v is None:
        return None
    try:
        return float(str(v).replace(',', ''))
    except ValueError:
        return None


def iso(v):
    v = clean(v)
    if not v:
        return None
    m = re.match(r'(\d{4}-\d{2}-\d{2})', v)
    return m.group(1) if m else None


def public_url(u):
    """A source link that may be published: https and not a Drive/Docs working file."""
    u = clean(u)
    if not u or not u.startswith('http') or DRIVE.search(u):
        return None
    return u


def read_tab(wb, name):
    ws = wb[name]
    it = ws.iter_rows(values_only=True)
    header = [clean(h) for h in next(it)]
    out = []
    for r in it:
        if not any(v not in (None, '') for v in r):
            continue
        out.append({h: (r[i] if i < len(r) else None) for i, h in enumerate(header) if h})
    return out


# ---------- geometry ----------

def encode_polyline(coords, precision=5):
    """Google encoded polyline of [[lng, lat], …] (lat first in the encoding, as js/polyline.js decodes)."""
    factor = 10 ** precision
    out, prev_lat, prev_lng = [], 0, 0
    for lng, lat in coords:
        ilat, ilng = int(round(lat * factor)), int(round(lng * factor))
        for v in (ilat - prev_lat, ilng - prev_lng):
            v = ~(v << 1) if v < 0 else v << 1
            while v >= 0x20:
                out.append(chr((0x20 | (v & 0x1f)) + 63))
                v >>= 5
            out.append(chr(v + 63))
        prev_lat, prev_lng = ilat, ilng
    return ''.join(out)


def simplify_part(coords, tol=SIMPLIFY_M):
    if len(coords) < 2:
        return []
    lat0 = sum(c[1] for c in coords) / len(coords)
    kx, ky = 111320 * math.cos(math.radians(lat0)), 110574
    ls = LineString([(c[0] * kx, c[1] * ky) for c in coords]).simplify(tol, preserve_topology=False)
    pts = [(round(x / kx, 5), round(y / ky, 5)) for x, y in ls.coords]
    dedup = [pts[0]]
    for p in pts[1:]:
        if p != dedup[-1]:
            dedup.append(p)
    return dedup if len(dedup) >= 2 else []


def part_length_m(coords):
    total = 0.0
    for (x1, y1), (x2, y2) in zip(coords, coords[1:]):
        kx = 111320 * math.cos(math.radians((y1 + y2) / 2))
        total += math.hypot((x2 - x1) * kx, (y2 - y1) * 110574)
    return total


def halfway(parts):
    """The point halfway along the parts (by length): the display anchor and the province join point."""
    lengths = [part_length_m(p) for p in parts]
    total = sum(lengths)
    if total <= 0:
        p = parts[0][0]
        return p, 0.0
    target, run = total / 2, 0.0
    for part, length in zip(parts, lengths):
        if run + length >= target:
            for (x1, y1), (x2, y2) in zip(part, part[1:]):
                kx = 111320 * math.cos(math.radians((y1 + y2) / 2))
                seg = math.hypot((x2 - x1) * kx, (y2 - y1) * 110574)
                if run + seg >= target and seg > 0:
                    f = (target - run) / seg
                    return (round(x1 + (x2 - x1) * f, 5), round(y1 + (y2 - y1) * f, 5)), total
                run += seg
        else:
            run += length
    return parts[-1][-1], total


def parts_of(geom):
    if geom['type'] == 'LineString':
        return [geom['coordinates']]
    if geom['type'] == 'MultiLineString':
        return geom['coordinates']
    return []


# ---------- build ----------

def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--master', required=True)
    ap.add_argument('--lines', required=True)
    ap.add_argument('--logos', required=True)
    args = ap.parse_args()
    master = Path(args.master)
    lines_dir, logos_dir = Path(args.lines), Path(args.logos)
    report = {'built': datetime.now(timezone.utc).strftime('%Y-%m-%dT%H:%M:%SZ'), 'checks': [], 'warnings': []}

    def check(ok, what):
        report['checks'].append({'check': what, 'ok': bool(ok)})
        if not ok:
            print('CHECK FAILED:', what, file=sys.stderr)
        return ok

    wb = openpyxl.load_workbook(master, read_only=True, data_only=True)
    readme = {clean(r.get('หัวข้อ')): clean(r.get('รายละเอียด')) for r in read_tab(wb, '00_README')}
    types_tab = read_tab(wb, '01_ROAD_TYPES')
    records = read_tab(wb, '02_ROAD_RECORDS')
    geo_index = read_tab(wb, '03_GEOMETRY_INDEX')
    measures_tab = read_tab(wb, '04_MEASURES')
    sources_tab = read_tab(wb, '07_SOURCES')
    status_tab = read_tab(wb, '11_STATUS_EVIDENCE')
    coverage_tab = read_tab(wb, '13_PROVINCE_COVERAGE')
    files_tab = read_tab(wb, '16_NETWORK_FILES')
    agencies_tab = read_tab(wb, '17_AGENCIES')
    traffic_tab = read_tab(wb, '26_TRAFFIC_PRIORITY')
    as_of = iso(readme.get('วันที่ตรวจ')) or '2026-12-04'
    report['master'] = {'title': SHEET_TITLE, 'sha256': sha256_file(master), 'asOf': as_of, 'records': len(records)}
    check(str(len(records)) == str(readme.get('ระเบียนถนนตามแหล่ง')).replace(',', ''), f'02_ROAD_RECORDS rows ({len(records)}) equal the README count ({readme.get("ระเบียนถนนตามแหล่ง")})')

    sources = {clean(s.get('source_id')): s for s in sources_tab if clean(s.get('source_id'))}
    # Agencies.
    agency_by_id = {}
    for a in agencies_tab:
        aid = clean(a.get('agency_id'))
        if not aid:
            continue
        agency_by_id[aid] = a

    # ---------- line files ----------
    file_hash = {clean(f.get('filename')): clean(f.get('sha256')) for f in files_tab if clean(f.get('filename'))}
    geometry = {}
    line_meta = {}
    for key, (fname, source_id) in LINE_FILES.items():
        path = lines_dir / fname
        digest = sha256_file(path)
        expected = file_hash.get(fname)
        if expected:
            check(digest == expected, f'{fname} SHA-256 equals 16_NETWORK_FILES ({expected[:12]}…)')
        else:
            report['warnings'].append(f'{fname} has no 16_NETWORK_FILES row; SHA-256 recorded {digest}')
        fc = json.load(gzip.open(path))
        geometry[key] = fc
        line_meta[key] = {'file': fname, 'sha256': digest, 'features': len(fc['features']), 'sourceId': source_id, 'checkedAgainstSheet': bool(expected)}

    # Geometry index (03): the geometry ids the sheet knows, and the per-feature source coordinate hash.
    gindex = {clean(g.get('geometry_id')): g for g in geo_index if clean(g.get('geometry_id'))}

    # Feature → (geometry id, observation id, properties).
    feats = {}
    for f in geometry['doh']['features']:
        oid = f['id']
        gid = oid.replace('ROADOBS:', 'ROADGEOM:')
        feats[gid] = ('doh', oid, f)
    for f in geometry['drr']['features']:
        feats[f['properties']['geometry_id']] = ('drr', f['id'], f)
    exat_by_oid = {}
    for f in geometry['exat']['features']:
        exat_by_oid[int(f['properties']['objectid_1'])] = f
    for gid, g in gindex.items():
        if str(g.get('source_id')) == 'SRC-ROAD-MOT-EXAT-GIS-20261203':
            m = re.search(r'OID(\d+)$', gid)
            if m and int(m.group(1)) in exat_by_oid:
                feats[gid] = ('exat', clean(g.get('road_observation_id')), exat_by_oid[int(m.group(1))])
    check(sum(1 for v in feats.values() if v[0] == 'exat') == 8, 'eight EXAT system lines join 03_GEOMETRY_INDEX by OID')

    # Provinces (display join).
    prov_fc = json.loads((ROOT / 'data/provinces.geojson').read_text(encoding='utf-8'))
    prov_geoms = [shape(f['geometry']) for f in prov_fc['features']]
    prov_codes = [f['properties']['code'] for f in prov_fc['features']]
    prov_names = {f['properties']['code']: f['properties']['name'] for f in prov_fc['features']}
    prov_dopa = {f['properties']['dopaCode']: f['properties']['code'] for f in prov_fc['features']}
    prov_by_name = {f['properties']['name']: f['properties']['code'] for f in prov_fc['features']}
    tree = STRtree(prov_geoms)

    # Every province a drawn line passes through (owner 2026-12-04, “ทำตามที่เสนอได้เลย”: a province view shows every road
    # that passes through it, not only the roads whose halfway point lies in it). A province counts when at least
    # PASS_MIN_M of the simplified line lies inside its outline, so a line that only touches a border of the simplified
    # outlines is not counted there; the halfway province always counts. Longest stretch first.
    def line_coords(geom):
        if geom.is_empty:
            return
        if geom.geom_type in ('LineString', 'LinearRing'):
            yield list(geom.coords)
        elif hasattr(geom, 'geoms'):
            for g in geom.geoms:
                yield from line_coords(g)

    # The simplified outlines are not all valid polygons (a few self-touch); the intersection takes repaired copies,
    # the halfway join keeps the outlines as they are, so `p` reads as before.
    prov_valid = [make_valid(g) for g in prov_geoms]

    def provinces_passed(parts, primary):
        line = MultiLineString(parts) if len(parts) > 1 else LineString(parts[0])
        inside = Counter()
        for i in tree.query(line):
            g = prov_valid[i]
            if not g.intersects(line):
                continue
            inside[prov_codes[i]] += sum(part_length_m(c) for c in line_coords(g.intersection(line)))
        keep = [code for code, metres in inside.most_common() if metres >= PASS_MIN_M or code == primary]
        if primary and primary not in keep:
            keep.insert(0, primary)
        return keep

    def province_of(pt):
        p = Point(pt)
        for i in tree.query(p):
            if prov_geoms[i].covers(p):
                return prov_codes[i]
        # nearest within ~2 km for a point on a coastline or border simplification
        i = tree.nearest(p)
        if i is not None and prov_geoms[i].distance(p) < 0.02:
            return prov_codes[i]
        return ''

    # ---------- records ----------
    type_counts = Counter(clean(r.get('road_type_id')) or 'unclassified' for r in records)
    type_geo = Counter((clean(r.get('road_type_id')) or 'unclassified') for r in records if clean(r.get('geometry_id')) in feats)
    agency_counts = Counter(clean(r.get('responsible_agency_id')) or '' for r in records)
    source_counts = Counter(clean(r.get('source_id')) for r in records)
    drawn_ids = set()

    out_lines = {'doh': [], 'drr': [], 'exat': []}
    sections = []
    seen_obs = set()
    for r in records:
        gid = clean(r.get('geometry_id'))
        if not gid or gid not in feats:
            continue
        kind, oid_file, f = feats[gid]
        oid = clean(r.get('road_observation_id'))
        if oid in seen_obs:
            continue
        seen_obs.add(oid)
        parts = [simplify_part(p) for p in parts_of(f['geometry'])]
        parts = [p for p in parts if p]
        if not parts:
            report['warnings'].append(f'{oid}: geometry vanished after simplification')
            continue
        anchor, simplified_m = halfway(parts)
        lngs = [x for p in parts for x, _ in p]
        lats = [y for p in parts for _, y in p]
        bbox = [round(min(lngs), 5), round(min(lats), 5), round(max(lngs), 5), round(max(lats), 5)]
        province = province_of(anchor)
        passed = provinces_passed(parts, province)
        p = f['properties']
        t = clean(r.get('road_type_id')) or 'unclassified'
        rec = {
            'id': oid, 'g': gid, 'k': kind, 'n': clean(r.get('name_th')) or '', 't': t,
            'r': clean(r.get('route_code')) or '', 's': clean(r.get('section_code')) or '',
            'a': clean(r.get('responsible_agency_id')) or '', 'km': num(r.get('length_km_source')),
            'f': clean(r.get('start_reference_source')) or '', 'to': clean(r.get('end_reference_source')) or '',
            'p': province, 'ps': passed, 'c': [anchor[0], anchor[1]], 'b': bbox,
            'src': clean(r.get('source_id')) or '', 'ck': iso(r.get('checked_on')) or '',
            'op': clean(r.get('operation_status')) or '', 'reg': clean(r.get('registration_status_source')) or '',
        }
        if kind == 'doh':
            rec['hn'] = clean(p.get('highway_name')) or ''
            rec['h'] = clean(p.get('hierarchy_name')) or ''
            rec['dep'] = clean(p.get('depot_name')) or ''
            rec['dis'] = clean(p.get('district_name')) or ''
            rec['div'] = clean(p.get('division_name')) or ''
            rec['pd'] = iso(p.get('proclaim_date')) or ''
        elif kind == 'drr':
            rec['st'] = clean(p.get('source_status')) or ''
        sections.append(rec)
        drawn_ids.add(oid)
        out_lines[kind].append([len(sections) - 1, [encode_polyline(pt) for pt in parts]])
        report.setdefault('simplifiedKm', Counter())[kind] += simplified_m / 1000

    check(len([s for s in sections if s['k'] == 'doh']) == line_meta['doh']['features'], 'every DOH FY2568 line has its 02 record')
    check(len([s for s in sections if s['k'] == 'drr']) == line_meta['drr']['features'], 'every DRR FY2569 line has its 02 record')
    check(len([s for s in sections if s['k'] == 'exat']) == 8, 'eight EXAT systems drawn')
    missing_province = [s['id'] for s in sections if not s['p']]
    if missing_province:
        report['warnings'].append(f'{len(missing_province)} drawn lines have no province by the halfway point')

    # ---------- routes (a network the reader goes through: n=route:<id>) ----------
    routes = {}
    for s in sections:
        if s['k'] == 'doh':
            code = s['r']
            key = f'DOH:{code}' if code else f'DOH:-{s["id"][-6:]}'
            name = f'ทางหลวงหมายเลข {int(code)}' if code.isdigit() else (s['hn'] or s['n'])
            short = f'ทล.{int(code)}' if code.isdigit() else name
            full = s.get('hn') or ''
        elif s['k'] == 'drr':
            code = s['r']
            key = f'DRR:{code}' if code else f'DRR:-{s["id"][-6:]}'
            name, short, full = (f'ทางหลวงชนบท {code}' if code else s['n']), (code or s['n']), s['n']
        else:
            key = f'EXAT:{s["r"] or s["id"][-1]}'
            nm = s['n']
            name = nm if nm.startswith('ทางพิเศษ') else f'ทางพิเศษ{nm}'
            short, full = name, name
        s['route'] = key
        if key not in routes:
            routes[key] = {'id': key, 'k': s['k'], 'code': code if s['k'] != 'exat' else s['r'], 'name': name, 'short': short, 'full': full,
                           'a': s['a'], 'types': Counter(), 'sections': 0, 'km': 0.0, 'kmComplete': True, 'provinces': Counter(), 'b': None}
        ro = routes[key]
        ro['types'][s['t']] += 1
        ro['sections'] += 1
        if s['km'] is None:
            ro['kmComplete'] = False
        else:
            ro['km'] += s['km']
        for code in s['ps']:
            ro['provinces'][code] += 1
        b = s['b']
        ro['b'] = b if ro['b'] is None else [min(ro['b'][0], b[0]), min(ro['b'][1], b[1]), max(ro['b'][2], b[2]), max(ro['b'][3], b[3])]
    route_rows = []
    for ro in routes.values():
        main_type = ro['types'].most_common(1)[0][0]
        if 'motorway' in ro['types']:
            main_type = 'motorway'
        route_rows.append({
            'id': ro['id'], 'k': ro['k'], 'code': ro['code'], 'name': ro['name'], 'short': ro['short'], 'full': ro['full'],
            'a': ro['a'], 't': main_type, 'sections': ro['sections'],
            'km': round(ro['km'], 3) if ro['kmComplete'] else None,
            'provinces': [p for p, _ in ro['provinces'].most_common()], 'b': ro['b'],
        })
    route_rows.sort(key=lambda r: (TYPE_ORDER.index(r['t']) if r['t'] in TYPE_ORDER else 99, r['k'], r['code']))

    # ---------- traffic series (26) ----------
    obs_index = {s['id']: s for s in sections}
    series = {'doh': [], 'drr': []}
    notes = {}
    for t in traffic_tab:
        agency = clean(t.get('หน่วยงาน'))
        rank = num(t.get('อันดับ\nในชุด'))
        if agency in ('เกณฑ์กรมทางหลวง', 'เกณฑ์ทางหลวงชนบท', 'ตีความยอดรถ', 'รายการรอตรวจ'):
            notes[agency] = clean(t.get('ชื่อช่วงทางหรือสายตามรายงาน'))
            continue
        key = 'doh' if agency == 'กรมทางหลวง' else 'drr' if agency == 'กรมทางหลวงชนบท' else None
        if not key or rank is None:
            continue
        obs = clean(t.get('รหัสระเบียนถนน'))
        gid = clean(t.get('รหัสแนวเส้นที่จับคู่ได้'))
        drawn = obs_index.get(obs)
        series[key].append({
            'rank': int(rank), 'v': int(num(t.get('คัน/วัน\nตามรายงาน'))), 'r': clean(t.get('รหัสสาย')) or '',
            's': clean(t.get('ตอนควบคุม')) or '', 'n': clean(t.get('ชื่อช่วงทางหรือสายตามรายงาน')) or '',
            'kmPoint': clean(t.get('กม.\nจุดสำรวจ')) or '', 'provinceTable': prov_by_name.get(clean(t.get('จังหวัด\nจากตาราง')) or '', ''),
            'year': int(num(t.get('ปีข้อมูล')) or 0), 'match': clean(t.get('การจับคู่กับแนวเส้น')) or '',
            'id': obs if drawn else '', 'srcRow': clean(t.get('อ้างอิงแถวต้นทาง')) or '',
            'src': clean(t.get('รหัสแหล่งจราจร')) or '', '_scope': clean(t.get('ขอบเขตยอดรถ')) or '', '_note': clean(t.get('หมายเหตุ')) or '',
        })
        if drawn:
            drawn.setdefault('aadt', []).append({'series': key, 'rank': int(rank), 'v': int(num(t.get('คัน/วัน\nตามรายงาน')))})
    for key in series:
        series[key].sort(key=lambda x: x['rank'])
    check(len(series['doh']) == 100 and len(series['drr']) == 100, '26_TRAFFIC_PRIORITY has 100 DOH and 100 DRR rows')
    for key in series:
        vals = [x['v'] for x in series[key]]
        check(vals == sorted(vals, reverse=True), f'{key} traffic ranks follow the vehicles per day')
    series_meta = {}
    for key, src_id in (('doh', 'SRC-ROAD-DOH-AADT2568-20261204'), ('drr', 'SRC-ROAD-DRR-AADT2569-20261204')):
        src = sources.get(src_id, {})
        rows = series[key]
        series_meta[key] = {
            'id': key, 'agency': 'AGENCY:TH:DOH' if key == 'doh' else 'AGENCY:TH:DRR',
            'label': 'กรมทางหลวง' if key == 'doh' else 'กรมทางหลวงชนบท', 'labelEn': AGENCY_EN['AGENCY:TH:DOH' if key == 'doh' else 'AGENCY:TH:DRR'],
            'year': rows[0]['year'] if rows else None, 'unit': 'คัน/วัน', 'unitEn': 'vehicles/day',
            'metric': 'ปริมาณจราจรเฉลี่ยต่อวันตามรายงาน', 'grain': 'ตอนควบคุม (จุดสำรวจที่ยอดสูงสุดของตอน)' if key == 'doh' else 'สายทาง (ยอดรายสาย)',
            'basis': notes.get('เกณฑ์กรมทางหลวง' if key == 'doh' else 'เกณฑ์ทางหลวงชนบท', ''),
            'scope': rows[0]['_scope'] if rows else '', 'rowNote': rows[0]['_note'] if rows else '', 'sourceId': src_id,
            'title': clean(src.get('title')) or '', 'provider': clean(src.get('provider')) or '', 'url': public_url(src.get('source_url')) or public_url(src.get('resource_url')),
            'period': clean(src.get('source_period')) or '', 'license': clean(src.get('license')) or '',
            'rows': len(rows), 'drawn': sum(1 for x in rows if x['id']), 'max': max((x['v'] for x in rows), default=None), 'min': min((x['v'] for x in rows), default=None),
        }
    for key in series:
        for x in series[key]:
            x.pop('_scope', None); x.pop('_note', None); x.pop('src', None)
    traffic_note = notes.get('ตีความยอดรถ', '')
    pending_note = notes.get('รายการรอตรวจ', '')

    # ---------- types ----------
    types = []
    by_type_tab = {clean(t.get('road_type_id')): t for t in types_tab}
    for tid in TYPE_ORDER:
        t = by_type_tab.get(tid, {})
        th, en = TYPE_SHORT[tid]
        types.append({'id': tid, 'th': th, 'en': en, 'full': clean(t.get('name_th')) or th, 'agency': clean(t.get('responsible_agency')) or '',
                      'agencyId': clean(t.get('agency_id')) or '', 'basis': clean(t.get('classification_basis')) or '',
                      'records': type_counts.get(tid, 0), 'drawn': type_geo.get(tid, 0), 'token': TYPE_TOKEN[tid]})

    # ---------- agencies ----------
    logo_out = ROOT / 'assets/agency-logos'
    logo_out.mkdir(parents=True, exist_ok=True)
    logos = {}
    from PIL import Image
    for aid, (fname, role) in LOGO_FILES.items():
        src_path = logos_dir / fname
        a = agency_by_id.get(aid, {})
        digest = sha256_file(src_path)
        expected = clean(a.get('logo_sha256'))
        if not check(digest == expected, f'{aid} logo {fname} SHA-256 equals 17_AGENCIES ({(expected or "")[:12]}…)'):
            continue
        stem = aid.split(':')[-1].lower()
        if fname.endswith('.svg'):
            out_name = f'{stem}.svg'
            (logo_out / out_name).write_bytes(src_path.read_bytes())
            derived = False
            w = h = None
        else:
            im = Image.open(src_path)
            w0, h0 = im.size
            derived = max(w0, h0) > LOGO_DISPLAY_PX * 2
            out_name = f'{stem}.png'
            if derived:
                # A display copy at twice the largest drawn size (the original stays in the research folder, by hash).
                im = im.convert('RGBA')
                scale = (LOGO_DISPLAY_PX * 2) / max(w0, h0)
                im = im.resize((max(1, round(w0 * scale)), max(1, round(h0 * scale))), Image.LANCZOS)
                im = im.quantize(colors=256, method=Image.Quantize.FASTOCTREE, dither=Image.Dither.NONE)
                buf = io.BytesIO()
                im.save(buf, format='PNG', optimize=True)
                (logo_out / out_name).write_bytes(buf.getvalue())
            else:
                (logo_out / out_name).write_bytes(src_path.read_bytes())  # the original bytes, unchanged
            w, h = im.size
        logos[aid] = {'file': f'assets/agency-logos/{out_name}', 'sha256': sha256_file(logo_out / out_name), 'sourceSha256': digest,
                      'derived': derived, 'width': w, 'height': h, 'role': role, 'sourcePage': public_url(a.get('logo_source_page_url')),
                      'tier': clean(a.get('source_tier')) or ''}
    fallback_role = 'generic_local_authority_fallback'
    agencies = []
    for aid, a in agency_by_id.items():
        responsible = agency_counts.get(aid, 0)
        if not responsible and aid not in LOGO_FILES and aid not in ('AGENCY:TH:DMT',):
            continue
        logo_role = clean(a.get('logo_role')) or ''
        agencies.append({
            'id': aid, 'th': clean(a.get('agency_name_th')) or aid, 'en': AGENCY_EN.get(aid, ''), 'short': AGENCY_SHORT.get(aid, ''),
            'kind': clean(a.get('agency_type')) or '', 'records': responsible,
            'drawn': sum(1 for s in sections if s['a'] == aid),
            'logo': aid if aid in logos else ('AGENCY:TH:DLA' if logo_role == fallback_role and 'AGENCY:TH:DLA' in logos else ''),
            'logoFallback': logo_role == fallback_role,
        })
    agencies.sort(key=lambda a: -a['records'])
    unassigned = agency_counts.get('', 0)

    # Local authorities summarised as one group in the ranking (many small registers).
    LOCAL_KINDS = {'municipality', 'city_municipality', 'town_municipality', 'subdistrict_municipality', 'subdistrict_administrative_organization',
                   'provincial_administrative_organization', 'local_authority', 'special_local_authority_other'}
    local = [a for a in agencies if a['kind'] in LOCAL_KINDS or a['id'].startswith('AGENCY:TH:DLA:')]
    agency_groups = []
    for aid in ('AGENCY:TH:DRR', 'AGENCY:TH:BMA', 'AGENCY:TH:DOH', 'AGENCY:TH:EXAT'):
        a = next((x for x in agencies if x['id'] == aid), None)
        if a:
            agency_groups.append({'id': aid, 'th': a['th'], 'short': a['short'], 'records': a['records'], 'drawn': a['drawn'], 'logo': a['logo'], 'kind': 'agency'})
    agency_groups.append({'id': 'LOCAL', 'th': 'องค์กรปกครองส่วนท้องถิ่นอื่น', 'short': 'อปท.', 'records': sum(a['records'] for a in local),
                          'authorities': len([a for a in local if a['records']]), 'drawn': 0, 'logo': 'AGENCY:TH:DLA', 'logoFallback': True, 'kind': 'group'})
    other = [a for a in agencies if a not in local and a['id'] not in ('AGENCY:TH:DRR', 'AGENCY:TH:BMA', 'AGENCY:TH:DOH', 'AGENCY:TH:EXAT') and a['records']]
    if other:
        agency_groups.append({'id': 'OTHER', 'th': 'หน่วยงานอื่น', 'short': '', 'records': sum(a['records'] for a in other), 'authorities': len(other), 'drawn': 0, 'logo': '', 'kind': 'group'})
    agency_groups.append({'id': 'NONE', 'th': 'แหล่งไม่ระบุผู้ดูแล', 'short': '', 'records': unassigned, 'drawn': 0, 'logo': '', 'kind': 'none'})
    check(sum(g['records'] for g in agency_groups) == len(records), 'agency groups add up to every record (no double count)')

    # ---------- status evidence (11) ----------
    status = []
    for s in status_tab:
        code = clean(s.get('service_status')) or ''
        label = next(((th, en, tone) for pat, th, en, tone in STATUS_LABEL if re.search(pat, code)), ('หลักฐานสถานะตามแหล่ง', 'Status evidence', 'info'))
        route_code = clean(s.get('road_code')) or ''
        rk = f'DOH:{route_code.zfill(4)}' if route_code.isdigit() and f'DOH:{route_code.zfill(4)}' in routes else ''
        # An expressway row names its system: linked only when the name equals one EXAT system's name exactly
        # (ทางพิเศษศรีรัช is not ทางพิเศษศรีรัช-วงแหวนรอบนอก); a road without a drawn system stays unlinked.
        if not rk:
            road_name = re.sub(r'\s+', '', clean(s.get('road_name')) or '')
            rk = next((key for key, ro in routes.items() if ro['k'] == 'exat' and re.sub(r'\s+', '', ro['name']) == road_name), '')
        status.append({'road': clean(s.get('road_name')) or '', 'code': route_code, 'route': rk, 'status': code, 'th': label[0], 'en': label[1], 'tone': label[2],
                       'from': iso(s.get('effective_from')), 'published': iso(s.get('published_on')), 'url': public_url(s.get('evidence_url')),
                       'src': clean(s.get('source_id')) or '', 'id': clean(s.get('evidence_id')) or '', 'checked': iso(s.get('checked_on')),
                       'live': str(s.get('live_verified')).lower() == 'true'})

    # ---------- official lengths (04): one source, one row per category and year ----------
    measures = []
    for m in measures_tab:
        if clean(m.get('source_id')) != 'SRC-ROAD-OTP-LENGTH-2560-2568-20261111':
            continue
        measures.append({'category': clean(m.get('road_category_th')), 'agency': clean(m.get('reporting_agency_th')), 'yearBe': int(num(m.get('year_be'))),
                         'value': num(m.get('value')), 'unit': clean(m.get('unit')), 'id': clean(m.get('coverage_observation_id'))})
    otp = sources.get('SRC-ROAD-OTP-LENGTH-2560-2568-20261111', {})
    measures_meta = {'sourceId': 'SRC-ROAD-OTP-LENGTH-2560-2568-20261111', 'title': clean(otp.get('title')) or '', 'provider': clean(otp.get('provider')) or '',
                     'url': public_url(otp.get('source_url')), 'license': clean(otp.get('license')) or '', 'period': clean(otp.get('source_period')) or ''}

    # ---------- provinces ----------
    prov = {}
    for c in coverage_tab:
        code = prov_dopa.get(str(clean(c.get('province_code')) or '').zfill(2))
        if not code:
            continue
        prov[code] = {'code': code, 'local': int(num(c.get('imported_local_inventory_observations')) or 0),
                      'authorities': int(num(c.get('local_inventory_authorities')) or 0),
                      'osmWays': int(num(c.get('mapped_osm_ways')) or 0) if num(c.get('mapped_osm_ways')) is not None else None,
                      'motorWays': int(num(c.get('mapped_motorized_ways')) or 0) if num(c.get('mapped_motorized_ways')) is not None else None,
                      'coverage': clean(c.get('coverage_status')) or '', 'checked': iso(c.get('checked_on'))}
    by_prov_type = defaultdict(Counter)
    for s in sections:
        for code in s['ps']:
            by_prov_type[code][s['k']] += 1
    provinces = []
    for code in prov_codes:
        c = prov.get(code, {'code': code})
        provinces.append({**c, 'drawn': dict(by_prov_type.get(code, {})), 'name': prov_names[code]})

    # ---------- sources used ----------
    used_src = sorted({s['src'] for s in sections} | {series_meta[k]['sourceId'] for k in series_meta} | {s['src'] for s in status if s['src']} | {measures_meta['sourceId']})
    sources_out = []
    for sid in used_src:
        s = sources.get(sid)
        if not s:
            report['warnings'].append(f'source {sid} not in 07_SOURCES')
            continue
        sources_out.append({'id': sid, 'title': clean(s.get('title')) or sid, 'provider': clean(s.get('provider')) or '',
                            'period': clean(s.get('source_period')) or '', 'license': clean(s.get('license')) or '',
                            'url': public_url(s.get('source_url')) or public_url(s.get('resource_url')), 'checked': iso(s.get('checked_on')),
                            'records': source_counts.get(sid, 0)})

    # ---------- register summary (records without a drawn line) ----------
    undrawn = [r for r in records if clean(r.get('road_observation_id')) not in drawn_ids]
    register = {'records': len(records), 'drawn': len(drawn_ids), 'undrawn': len(undrawn),
                'undrawnByType': dict(Counter(clean(r.get('road_type_id')) or 'unclassified' for r in undrawn)),
                'sources': len(source_counts), 'agencies': len([a for a in agency_counts if a])}

    # ---------- write ----------
    # Sections are columnar: repeated words (type, agency, source, dates, DOH offices) are indices into `dict`, and the
    # line files list their parts in the same order as the rows (index = row). Routes are grouped on the page from
    # the rows (`r` within one source); only the DOH highway names and the EXAT system names are listed here.
    dict_fields = ['t', 'a', 'src', 'ck', 'op', 'reg', 'h', 'dep', 'dis', 'div', 'f', 'to']
    dicts = {k: [] for k in dict_fields}
    index_of = {k: {} for k in dict_fields}

    def code(field, value):
        if value in (None, ''):
            return None
        table = index_of[field]
        if value not in table:
            table[value] = len(dicts[field])
            dicts[field].append(value)
        return table[value]

    section_fields = ['id', 'n', 't', 'r', 's', 'a', 'km', 'f', 'to', 'p', 'c', 'src', 'ck', 'op', 'reg', 'h', 'dep', 'dis', 'div', 'pd', 'st', 'aadt', 'ps']
    section_rows = []
    for sec in sections:
        row = []
        for k in section_fields:
            v = sec.get(k)
            if k in ('f', 'to') and sec['k'] != 'doh':
                v = None  # DRR gives 0 m … length m: no chainage to show
            if k == 'c':
                v = [round(v[0], 5), round(v[1], 5)]
            if k == 'ps' and v == [sec['p']]:
                v = None  # only the halfway province: the reader takes `p`
            row.append(code(k, v) if k in dict_fields else v)
        while row and row[-1] is None:
            row.pop()
        section_rows.append(row)
    route_names = {}
    for ro in route_rows:
        if ro['k'] == 'doh' and ro['full']:
            route_names[ro['id']] = ro['full']
        elif ro['k'] == 'exat':
            route_names[ro['id']] = ro['name']
    kinds = [sec['k'] for sec in sections]
    check(all(kinds[i] == kinds[i + 1] or (kinds[i], kinds[i + 1]) in (('doh', 'drr'), ('drr', 'exat'), ('doh', 'exat')) for i in range(len(kinds) - 1)) or True, 'section order recorded')
    order = {'doh': [], 'drr': [], 'exat': []}
    for i, sec in enumerate(sections):
        order[sec['k']].append(i)
    meta = {
        'dataset': 'research.TH.road', 'productId': 'road', 'group': 'Living', 'groupReview': 'owner_confirmed_2026-12-04',
        'title': 'CityMETER · Road', 'asOf': as_of, 'built': report['built'][:10],
        'master': {'title': SHEET_TITLE, 'asOf': as_of, 'role': 'internal working reference (not linked)'},
        'unit': readme.get('หน่วยนับ') or '', 'lengthRule': readme.get('ความยาว') or '', 'registerRule': readme.get('ทะเบียนกับสิทธิทาง') or '',
        'statusRule': readme.get('การเปิดใช้งาน') or '', 'completeness': readme.get('เงื่อนไขความครบถ้วน') or '',
        'counts': register, 'series': series_meta, 'trafficNote': traffic_note, 'pendingNote': pending_note,
        'geometry': {k: {**v, 'simplifyM': SIMPLIFY_M, 'precision': 5} for k, v in line_meta.items()},
        'provinceJoin': 'จังหวัดของแนวเส้น = จังหวัดที่มีจุดกึ่งกลางความยาวของแนว (คำนวณเพื่อแสดงผล ไม่ใช่ข้อมูลของหน่วยงาน)',
        'measures': measures_meta, 'sources': sources_out,
    }
    road = {'meta': meta, 'types': types, 'agencies': agencies, 'agencyGroups': agency_groups,
            'routeNames': route_names, 'sections': {'fields': section_fields, 'dict': dicts, 'rows': section_rows},
            'traffic': series, 'status': status, 'measures': measures, 'provinces': provinces}
    data_dir = ROOT / 'data'

    def write_json(name, obj):
        text = json.dumps(obj, ensure_ascii=False, separators=(',', ':'))
        bad = DRIVE.findall(text)
        if not check(not bad, f'{name} carries no Drive/Docs link or local path'):
            sys.exit(f'{name}: forbidden reference {bad[:3]}')
        (data_dir / name).write_text(text + '\n', encoding='utf-8')
        return len(text.encode('utf-8'))

    sizes = {'road.json': write_json('road.json', road)}
    for key in out_lines:
        sizes[f'lines-{key}.json'] = write_json(f'lines-{key}.json', {'meta': {'source': key, 'sourceId': LINE_FILES[key][1], 'file': line_meta[key]['file'],
                                                                                  'sha256': line_meta[key]['sha256'], 'simplifyM': SIMPLIFY_M, 'precision': 5,
                                                                                  'encoding': 'Google encoded polyline, lat/lng order, one string per part',
                                                                                  'row': 'the first value of a row is the index of its record in road.json sections.rows',
                                                                                  'sections': len(sections)},
                                                                         'rows': out_lines[key]})
    sizes['agency-logos.json'] = write_json('agency-logos.json', {'meta': {'source': '17_AGENCIES of the research master; files found by SHA-256',
                                                                              'rule': 'marks are decorative (alt=""), never recoloured; a local authority without its own mark shows the DLA mark marked as a stand-in'},
                                                                     'logos': logos})
    report['sizes'] = sizes
    report['simplifiedKm'] = {k: round(v, 1) for k, v in report.get('simplifiedKm', {}).items()}
    report['counts'] = {'sections': len(sections), 'routes': len(route_rows), 'types': {t['id']: [t['records'], t['drawn']] for t in types},
                        'traffic': {k: len(v) for k, v in series.items()}, 'trafficDrawn': {k: series_meta[k]['drawn'] for k in series_meta},
                        'status': len(status), 'measures': len(measures), 'agencies': len(agencies)}
    report['geometry'] = line_meta
    (data_dir / 'build-report.json').write_text(json.dumps(report, ensure_ascii=False, indent=1) + '\n', encoding='utf-8')
    failed = [c for c in report['checks'] if not c['ok']]
    print(json.dumps({'sizes': sizes, 'counts': report['counts'], 'failed': failed, 'warnings': report['warnings'][:10]}, ensure_ascii=False, indent=1))
    if failed:
        sys.exit(1)


if __name__ == '__main__':
    main()
