#!/usr/bin/env python3
"""The Bangkok traffic surveys: every monthly file of สจส. กทม. and the bridge file, on the map and on the roads.

    python3 -I scripts/build-bma-counts.py --raw <unpacked source archive> --data data [--out data]

Sources (owner 2026-12-25 13:11, VERBATIM: “เพิ่ม sources ให้ครับ … ช่วยปรับปรุง web demo และ sheet และ publish”): the page
traffic.bangkok.go.th/re_intersection/intersection/intersection.html — 53 monthly files (June 2565 – November 2569, June
2569 is not on the page) and the river-bridge file of October 2567; the list of every survey of 2564 (015.pdf of the
statistics page TrafficINFO/TrafficStat/eng.html, read by its printed totals); and three yearly books of the same department, whose
picture tables stand as numbers in scripts/bma-statbook.json (ten years at the main junctions, tunnels and flyovers, the
bridges of January 2564). scripts/bma-counts-files.json pins every file by SHA-256; a file that differs stops the build.

What one number is: the vehicles counted on one road at one survey point on one weekday, 07.00–19.00 (12 hours), without
motorcycles. It is not an average day and never becomes one here: against the DOH's daily averages at the same roads 80% of
the ratios lie between 0.3 and 1.0 (meta.tests.againstDoh), so nothing is converted and the numbers stay a series of their own.

Two files are written:
  bma-intersections.json  every survey (the pins and the survey panel): point, roads, three dayparts × six classes
  bma-traffic.json        the same counts read on the lines of the BMA road map and on the DRR's river bridges, and an
                          estimate for the main city roads (สำนักการโยธา) that have no survey

Rules (DATA_METHOD §18):
  * one line is one stretch of road (0.9.7). The BMA map gives every record of a road's name the same drawing, made of all its
    pieces: pieces more than 100 m apart are different stretches, a record is drawn on the one it speaks of (the roads it runs
    from and to, else its district and length), a stretch no record speaks of is a line of its own (`<record>~2`), and each
    stretch is counted, estimated and measured once however many records stand on it;
  * a count goes on a line only when the line carries the road's own name (spelling folded, names in brackets, a short
    reviewed list) and passes within 40 m of the survey point; a main road's count never goes on a lane of the same name;
  * a survey without a readable coordinate gets the point where its two named roads cross, when that point is one; this
    was tried on the surveys that have a coordinate (meta.tests.crossing); otherwise it has no point;
  * a line shows one real survey: of each place on it the latest, and of those the middle one by size (meta.tests.shown:
    it comes closer to the next survey than the latest one, or the middle one of all); the others are listed with their dates;
  * at the end of a road the table counts only the vehicles entering the junction, so such a count is marked, and a count
    of a through road is preferred; a road goes on when its name crosses a ring 80 m around the point on both sides;
  * a street that runs one way out of the junction has nothing to enter it: such a count (scripts/bma-counts-review.json,
    read by hand, 0.9.9) stays in the survey and goes on no line; a street counted only where it ends, below END_FLOOR, stops
    the build until it has been read there;
  * a roundabout printed as an inbound and an outbound table (Victory and Democracy Monuments) stays a survey: a vehicle
    driving straight through stands in both tables, so its counts go on no line;
  * the count at a junction leaves out the vehicles on a flyover or in a tunnel there (the department's own note): theirs
    stand beside the road's count, never added to it, and never become it;
  * the estimate is a level (the five bands of data/estimates.json, here per 12 hours) and an 80% range, tested by hiding
    counts six times over; it is published per group of roads only when the gates pass. The gates are those of 0.8.0.
"""
import argparse
import collections
import difflib
import hashlib
import json
import math
import re
import sys
import warnings
import zlib
from datetime import date
from itertools import combinations
from pathlib import Path

import numpy as np
import openpyxl
import pdfplumber
import sklearn
from scipy.spatial import cKDTree
from shapely.geometry import LineString, MultiLineString, Point
from shapely.strtree import STRtree
from sklearn.ensemble import HistGradientBoostingRegressor

warnings.filterwarnings('ignore')
BUILT = '2026-12-25'
SCHEMA = 'citymeter-road-bma-traffic/1'
LEVELS = (1000, 3000, 10000, 30000)
TIE_M, CROSS_M, PLACE_M, SEED = 40, 60, 35, 7
# One line of the BMA map is one stretch of road (0.9.7): the map draws some roads as pieces kilometres apart, the same
# pieces on every record of the road's name. Pieces further apart than STRETCH_M are different stretches; a loose piece
# shorter than LOOSE_M that belongs to no record is left out. RING_M: how far from a junction a road is looked for on both sides.
STRETCH_M, LOOSE_M, RING_M = 100, 50, 80
GRADE = re.compile(r'(อุโมงค์|สะพานข้ามแยก)')   # a tunnel or a flyover at a junction: not the road's count at grade
RANGE, GATE_WITHIN1, GATE_COVER, MIN_GROUP, SPLITS = 0.80, 95.0, (77, 83), 30, 6
END_FLOOR = 1000   # a main road counted only at its end, below this: one direction of a road that leaves the junction
UNCLEAR = 2                          # counts of one place within a span of the ten years that differ by more than this many times
BKK_BOX = (13.4, 14.1, 100.2, 101.0)
MONTH_ABBR = {'ม.ค.': 1, 'ก.พ.': 2, 'มี.ค.': 3, 'เม.ย.': 4, 'พ.ค.': 5, 'มิ.ย.': 6, 'ก.ค.': 7, 'ส.ค.': 8, 'ก.ย.': 9, 'ต.ค.': 10, 'พ.ย.': 11, 'ธ.ค.': 12}
MONTH_FULL = ('มกราคม', 'กุมภาพันธ์', 'มีนาคม', 'เมษายน', 'พฤษภาคม', 'มิถุนายน', 'กรกฎาคม', 'สิงหาคม', 'กันยายน', 'ตุลาคม', 'พฤศจิกายน', 'ธันวาคม')
DAYPARTS = (('DP-AM', 'เร่งด่วนเช้า (7.00 - 9.00 น.)', 7, 9), ('DP-DAY', 'นอกเร่งด่วน (9.00 - 17.00 น.)', 9, 17), ('DP-PM', 'เร่งด่วนเย็น (17.00 - 19.00 น.)', 17, 19))
# The seven files of June – December 2565 cut the same twelve hours at 16.00 instead of 17.00.
DAYPARTS_2565 = (DAYPARTS[0], ('DP-DAY', 'นอกเร่งด่วน (9.00 - 16.00 น.)', 9, 16), ('DP-PM', 'เร่งด่วนเย็น (16.00 - 19.00 น.)', 16, 19))
# Two spellings of one road, each pair seen at the same survey points and read by hand (2026-12-25). The map draws the two
# sides of ถนนสาทร under two names; the table counts both, as on every road the map draws as two lines.
SPELLINGS = {
    'สาทร': ('สาทรเหนือ', 'สาทรใต้'),
    'เพชรบุรี': 'เพชรบุรีตัดใหม่', 'พัฒนาการ': 'พัฒนาการตัดใหม่', 'สุทธิสาร': 'สุทธิสารวินิฉัย', 'สุทธิสารวินิจฉัย': 'สุทธิสารวินิฉัย', 'ตีทอง': 'ตรีทอง',
    'อรุณอมรินทร์': 'อรุณอัมรินทร์', 'มเหสักข์': 'มเหศักดิ์', 'มหาเศรษฐ์': 'มหาเศรฐ์', 'แฮปปี้แลนด์': 'แฮปปี้แลนด์สาย1', 'แบริ่งลาซาล': 'เชื่อมลาซาลแบริ่ง',
    'เทียนทะเล': 'บางขุนเทียนชายทะเล', 'บางแค': 'บางแคบางบอน', 'นราธิวาสราขนครินทร์': 'นราธิวาสราชนครินทร์', 'ราชดำเนิน': 'ราชดำเนินกลาง',
    'ทางรถไฟสายเก่าปากน้ำ': 'ทางรถไฟสายปากน้ำเก่า', 'หนองแขมวัดศรีนวล': 'วัดหนองแขมวัดศรีนวล',
}
# The bridge file's names → the DRR's bridge codes (02_ROAD_RECORDS, ส.001 – ส.013), read by name.
BRIDGE_CODES = {'สะพานกรุงเทพ': 'ส.001', 'สะพานกรุงธน': 'ส.002', 'สะพานพระพุทธยอดฟ้า': 'ส.003', 'สะพานพระราม 3': 'ส.004', 'สะพานพระราม 7': 'ส.007',
                'สะพานสมเด็จพระเจ้าตากสิน': 'ส.009', 'สะพานพระปกเกล้า': 'ส.010', 'สะพานสมเด็จพระปิ่นเกล้า': 'ส.011', 'สะพานภูมิพล 1': 'ส.012'}
# The two bridges the DRR's list does not hold, or that a file names shorter.
OTHER_BRIDGES, BRIDGE_ALIAS = {'สะพานพระราม 8': None}, {'สะพานภูมิพล': 'สะพานภูมิพล 1'}
KX, KY = 111320 * math.cos(math.radians(13.75)), 110574

clean = lambda v: ' '.join(str(v).split()) if v is not None else ''
sha256 = lambda p: hashlib.sha256(Path(p).read_bytes()).hexdigest()
xy = lambda lon, lat: (lon * KX, lat * KY)
band = lambda v: sum(bool(v >= t) for t in LEVELS)
pct = lambda a, b: round(100 * a / b, 1) if b else None


def fold(name):
    """A road name for comparing: no prefix, spaces or marks, Arabic digits, one spelling of ฎ/ฏ and วงศ์/วงค์."""
    n = clean(name).translate(str.maketrans('๐๑๒๓๔๕๖๗๘๙', '0123456789'))
    n = re.sub(r'^(ถนน|ถ\.|ซอย|ซ\.|ตรอก)\s*', '', n)
    n = re.sub(r'\s*(ซอย|ซ\.)\s*', ' ', n)
    n = n.replace('พระรามที่', 'พระราม').replace('ฏ', 'ฎ').replace('วงค์', 'วงศ์').replace('ฯ', '')
    return re.sub(r'[\s.\-–]+', '', n)


def names_of(line_name):
    """Every name a map line carries: the name, and the ones in brackets (“ถนนสุขุมวิท 77 (ซอยอ่อนนุช)”)."""
    text = clean(line_name)
    out = {fold(re.sub(r'\(.*?\)', '', text))}
    for inside in re.findall(r'\((.*?)\)', text):
        out |= {fold(p) for p in re.split(r'[/,]', inside)}
    return {n for n in out if len(n) >= 2}


def polyline(s):
    out, i, la, lo = [], 0, 0, 0
    while i < len(s):
        v = []
        for _ in range(2):
            shift = r = 0
            while True:
                b = ord(s[i]) - 63
                i += 1
                r |= (b & 31) << shift
                shift += 5
                if b < 32:
                    break
            v.append(~(r >> 1) if r & 1 else r >> 1)
        la, lo = la + v[0], lo + v[1]
        out.append(xy(lo / 1e5, la / 1e5))
    return out


class Checks:
    def __init__(self):
        self.done, self.bad = [], []

    def __call__(self, ok, what):
        self.done.append({'check': what, 'ok': bool(ok)})
        if not ok:
            self.bad.append(what)
            print('CHECK FAILED:', what, file=sys.stderr)
        return ok


# ---------------------------------------------------------------------------------------------- the surveys

def read_month(path, month, classes, held):
    """One monthly file → its surveys. A road without three complete dayparts, or whose classes do not add up, is held."""
    ws = openpyxl.load_workbook(path, data_only=True).worksheets[0]
    rows = [list(r) + [None] * 20 for r in ws.iter_rows(values_only=True)]
    year, mon = int(month[:4]), int(month[5:])
    if f'{MONTH_FULL[mon - 1]} {year + 543}' not in clean(rows[0][0]):
        sys.exit(f'{path}: the title does not name {month}: {clean(rows[0][0])!r}')
    head = [clean(v) for v in rows[3][4:13]]
    if head[:6] != classes or head[6:9] != ['แต่ละช่วงเวลา', 'แต่ละถนน', 'รวมทั้งแยก']:
        sys.exit(f'{path}: the columns are not the contract’s: {head}')
    windows = DAYPARTS_2565 if year == 2022 else DAYPARTS
    labels = [d[1] for d in windows]
    out, cur, road = [], None, None
    for r in rows[4:]:
        if all(v is None for v in r[:18]):
            continue
        if re.fullmatch(r'\d+(\.0)?', clean(r[0])):
            cur, road = {'text': [], 'roads': [], 'total': r[12], 'coord': ''}, None
            out.append(cur)
        if cur is None:
            sys.exit(f'{path}: a row before the first survey')
        if clean(r[1]):
            cur['text'].append(clean(r[1]))
        if clean(r[2]):
            road = {'name': clean(r[2]), 'counts': [], 'sums': [], 'labels': []}
            cur['roads'].append(road)
        if clean(r[3]) and road is not None and any(v is not None for v in r[4:10]):
            road['labels'].append(clean(r[3]))
            held['a class cell printed with decimals (rounded to a whole vehicle)'] += sum(isinstance(v, float) and v != int(v) for v in r[4:10])
            road['counts'].append([int(round(v)) if isinstance(v, (int, float)) else None for v in r[4:10]])
            road['sums'].append(r[10])
        for v in r[13:18]:
            if v is not None and re.search(r'1[34]\.\d', clean(v)):
                cur['coord'] = clean(v)
    surveys = []
    for k, c in enumerate(out, start=1):
        text = ' '.join(c['text'])
        m = re.search(r'\(?\s*(\d{1,2})\s*([ก-๙]+\.[ก-๙]*\.?)\s*(\d{4}|\d{2})\s*\)', text)
        day = None
        if m and MONTH_ABBR.get(m.group(2)):
            be = int(m.group(3)) + (2500 if len(m.group(3)) == 2 else 0)
            try:
                day = date(be - 543, MONTH_ABBR[m.group(2)], int(m.group(1)))
            except ValueError:
                day = None
        name = clean(text.replace(m.group(0), ' ')) if m else text
        good = []
        for a in c['roads']:
            if a['labels'] != labels or any(v is None or v < 0 for q in a['counts'] for v in q):
                held['the three dayparts are not complete'] += 1
            elif any(abs(sum(q) - s) >= 1 for q, s in zip(a['counts'], a['sums'])):
                held['the classes do not add up to the daypart'] += 1
            else:
                good.append({'name': a['name'], 'counts': a['counts']})
        if not good:
            held['a survey with no complete road'] += 1
            continue
        ll = [float(x) for x in re.findall(r'-?\d+(?:\.\d+)?', c['coord'])]
        point = len(ll) == 2 and BKK_BOX[0] < ll[0] < BKK_BOX[1] and BKK_BOX[2] < ll[1] < BKK_BOX[3]
        surveys.append({'id': f'{year}{mon:02d}-{k:02d}', 'no': k, 'early': windows is DAYPARTS_2565, 'name': name, 'date': day.isoformat() if day else None,
                        'weekday': day.weekday() if day else None, 'lat': round(ll[0], 6) if point else None, 'lon': round(ll[1], 6) if point else None,
                        'coordText': None if point else c['coord'], 'total': sum(sum(map(sum, a['counts'])) for a in good), 'fileTotal': c['total'],
                        'approaches': good})
        if day is None:
            held['a survey whose date does not read'] += 1
        elif (day.year, day.month) != (year, mon):
            held['a survey dated outside its file’s month (kept)'] += 1
    return surveys


def read_year(path, year, classes):
    """The yearly list of 2564, a PDF of one ruled table: its characters by column and row. Every daypart, road and junction
    prints its own total, and one that does not add up stops the build."""
    edges = (26, 60, 164, 268, 377, 421, 464, 508, 552, 596, 640, 703, 762, 819)       # the table's rules, the same on every page
    middle_y = lambda c: (c['top'] + c['bottom']) / 2
    number = lambda t: 0 if t.strip() in ('-', '') else int(re.sub(r'[,\s]', '', t))

    def text(t):                                                                          # the font writes ำ as a gap and า
        return re.sub(r'\s+', ' ', re.sub(r'([ก-ฮ][่้๊๋]?)[\sํ]+า', r'\1ำ', t)).strip()

    def lines(chars):
        out = []
        for c in chars:
            row = next((r for r in out if abs(r[0] - middle_y(c)) <= 4), None)
            if row is None:
                out.append(row := (middle_y(c), []))
            row[1].append(c['text'])
        return sorted((y, ''.join(t)) for y, t in out)

    roads, totals, names, order = [], [], [], []
    with pdfplumber.open(path) as pdf:
        head = [clean(v) for v in pdf.pages[0].extract_tables()[0][1][4:13]]
        if head != classes + ['แต่ละช่วงเวลา', 'แต่ละถนน', 'รวมทั้งแยก'] or f'ปี {year}' not in pdf.pages[0].extract_text():
            sys.exit(f'{path}: not the list of {year}: {head}')
        for page in pdf.pages:
            table, cells = page.find_tables()[0], collections.defaultdict(list)
            top, bottom = table.rows[1].bbox[3] - 1, table.bbox[3] + 1
            for c in page.chars:
                x = (c['x0'] + c['x1']) / 2
                k = next((k for k, (a, b) in enumerate(zip(edges, edges[1:])) if a <= x < b), None)
                if k is not None and top < middle_y(c) < bottom:
                    cells[k].append(c)
            parts = [y for y, _ in lines(cells[3])]
            if len(parts) % 3 or [re.sub(r'\D', '', t)[:3] for _, t in lines(cells[3])] != ['700', '900', '160'] * (len(parts) // 3):
                sys.exit(f'{path}: the dayparts of page {page.page_number} are not in threes')
            cell = lambda k, y: number(''.join(c['text'] for c in sorted((c for c in cells[k] if abs(middle_y(c) - y) <= 4), key=lambda c: c['x0'])))
            for a in range(0, len(parts), 3):
                q = parts[a:a + 3]
                inside = lambda k: [t for y, t in lines(cells[k]) if q[0] - 7 <= y <= q[2] + 7]
                counts = [[cell(k, y) for k in range(4, 10)] for y in q]
                if [sum(c) for c in counts] != [cell(10, y) for y in q] or [number(t) for t in inside(11) if re.search(r'\d', t)] != [sum(map(sum, counts))]:
                    sys.exit(f"{path}: page {page.page_number}: {text(''.join(inside(2)))}: the classes do not add up")
                roads.append({'name': text(''.join(inside(2))), 'counts': counts})
            totals += [number(t) for _, t in lines(cells[12]) if re.search(r'\d', t)]
            order += [number(t) for _, t in lines(cells[0]) if re.search(r'\d', t)]
            waiting = []
            for _, t in lines(cells[1]):
                m = re.search(r'\(\s*(\d{1,2})\s*([ก-๙]+\.[ก-๙]*\.?)\s*(\d{2})\s*\)', text(t))
                waiting.append(text(t)[:m.start()] if m else text(t))
                if m:
                    names.append((re.sub(r'^.*\(ต่อ\)\s*', '', text(' '.join(waiting))), date(int(m.group(3)) + 2500 - 543, MONTH_ABBR[m.group(2)], int(m.group(1)))))
                    waiting = []
    if not len(totals) == len(names) == len(order) or order != list(range(1, len(order) + 1)):
        sys.exit(f'{path}: {len(order)} numbers, {len(names)} names, {len(totals)} totals')
    surveys, i = [], 0
    for no, (name, day), total in zip(order, names, totals):
        good = []
        while i < len(roads) and sum(sum(map(sum, a['counts'])) for a in good) < total:     # a junction may run over a page break
            good.append(roads[i])
            i += 1
        if sum(sum(map(sum, a['counts'])) for a in good) != total:
            sys.exit(f'{path}: {no} {name}: the roads do not add up to {total}')
        surveys.append({'id': f'{day:%Y%m}-{no:03d}', 'no': no, 'early': True, 'name': name, 'date': day.isoformat(), 'weekday': day.weekday(), 'lat': None, 'lon': None,
                        'coordText': '', 'total': total, 'fileTotal': total, 'approaches': good})
    if i != len(roads):
        sys.exit(f'{path}: {len(roads) - i} roads belong to no junction')
    return surveys


def read_bridges(path, classes):
    """The river-bridge file: ten bridges, each direction its own rows, 07.00–19.00 of one day."""
    ws = openpyxl.load_workbook(path, data_only=True).worksheets[0]
    rows = [list(r) + [None] * 20 for r in ws.iter_rows(values_only=True)]
    title = clean(rows[0][0])
    if 'สะพานข้ามแม่น้ำ 2567' not in title or [clean(v) for v in rows[3][4:10]] != classes:
        sys.exit(f'{path}: not the bridge file of 2567: {title}')
    out, texts, k = [], [], 0
    blocks = [r for r in rows[4:] if clean(r[3])]
    if len(blocks) != 60:
        sys.exit(f'{path}: {len(blocks)} daypart rows, not 10 bridges × 2 directions × 3')
    for b in range(10):
        part = blocks[b * 6:b * 6 + 6]
        text = [clean(r[1]) for r in part if clean(r[1])]
        m = re.search(r'\((\d{1,2})\s*([ก-๙.]+?)\s*(\d{2})\)', ' '.join(text))
        dirs = []
        for d in range(2):
            q = part[d * 3:d * 3 + 3]
            counts = [[int(v) for v in r[4:10]] for r in q]
            if any(sum(c) != r[10] for c, r in zip(counts, q)):
                sys.exit(f'{path}: {text}: the classes do not add up')
            dirs.append({'name': clean(q[0][2]), 'counts': counts})
        out.append({'name': next(t for t in text if t.startswith('สะพาน')),
                    'date': date(int(m.group(3)) + 2500 - 543, MONTH_ABBR[m.group(2)], int(m.group(1))).isoformat(), 'directions': dirs})
    return out


# ---------------------------------------------------------------------------------------------- the model

class City:
    """The BMA map's roads by stretch, what they meet and the counts on them.

    The map gives several records of one road name the same drawn line, made of every piece of that road (ถนนรัชดาภิเษก:
    three records, one of ยานนาวา, one of ดินแดง and one of ห้วยขวาง, each with both stretches, six kilometres apart). Here
    one line is one stretch (`ids`): it is counted, measured and estimated once, and every record is drawn on the stretch it
    speaks of (`home`). A stretch that no record speaks of keeps a line of its own (`<record>~2`), without a width."""

    def __init__(self, road, data):
        S = road['sections']
        self.F = {f: i for i, f in enumerate(S['fields'])}
        self.dict = S['dict']
        self.rows = S['rows']
        self.unit_name = S['dict']['u']
        load = lambda k: {i: [polyline(p) for p in parts] for i, parts in json.load(open(data / f'lines-{k}.json', encoding='utf-8'))['rows']}
        drawn = {i: parts for i, parts in json.load(open(data / 'lines-bma.json', encoding='utf-8'))['rows']}
        self.agency = {i: self.shape(p) for k in ('doh', 'drr') for i, p in load(k).items()}
        self.agency_ids = sorted(self.agency)
        self.agency_tree = STRtree([self.agency[i] for i in self.agency_ids])
        self.cut(drawn)
        self.ids = sorted(self.geo)
        self.pos = {i: k for k, i in enumerate(self.ids)}
        self.shapes = [self.geo[i] for i in self.ids]
        self.tree = STRtree(self.shapes)
        self.names = {i: names_of(self.get(i, 'n')) for i in self.ids}
        self.key = {i: fold(re.sub(r'\(.*?\)', '', clean(self.get(i, 'n')))) for i in self.ids}
        self.by_name = collections.defaultdict(list)
        for i in self.ids:
            for n in self.names[i]:
                self.by_name[n].append(i)

    @staticmethod
    def shape(parts):
        ls = [LineString(p) for p in parts if len(p) >= 2]
        return ls[0] if len(ls) == 1 else MultiLineString(ls)

    # ---- one line, one stretch
    def cut(self, drawn):
        """`geo` line → geometry · `records` line → the map records drawn on it (the first gives its width) · `pieces`
        line → (a record that carries the drawing, which of its pieces) · `loose` lines no record speaks of."""
        cell = lambda i, f: (lambda v: self.dict[f][v] if f in self.dict and isinstance(v, int) else v)(self.rows[i][self.F[f]] if self.F[f] < len(self.rows[i]) else None)
        pts = {i: [polyline(p) for p in parts] for i, parts in drawn.items()}
        whole = {i: self.shape(p) for i, p in pts.items()}
        named, lanes = collections.defaultdict(list), collections.defaultdict(list)
        for i in drawn:
            for n in names_of(cell(i, 'n')):
                named[n].append(i)
            if cell(i, 'u') != 'สำนักการโยธา' and cell(i, 'bd'):
                lanes[cell(i, 'bd')].append(whole[i])
        spots = [(g, d) for d, gs in lanes.items() for g in gs]
        lane_tree, of_district = STRtree([g for g, _ in spots]), {d: STRtree(gs) for d, gs in lanes.items()}

        def stretches(parts):
            """Which pieces belong together: no more than STRETCH_M apart. The longest stretch first."""
            ls = [(k, LineString(p)) for k, p in enumerate(parts) if len(p) >= 2]
            left, out = list(range(len(ls))), []
            while left:
                run, got = [left.pop(0)], []
                while run:
                    a = run.pop()
                    got.append(a)
                    near = [b for b in left if ls[a][1].distance(ls[b][1]) <= STRETCH_M]
                    left = [b for b in left if b not in near]
                    run += near
                out.append(sorted(ls[a][0] for a in got))
            return sorted(out, key=lambda ks: (-sum(LineString(parts[k]).length for k in ks), ks[0]))

        def inside(line, district):
            """Metres of a stretch whose nearest lane (each lane is of one district office) is one of that district."""
            m = 0
            for g in line.geoms if hasattr(line, 'geoms') else [line]:
                n = max(1, round(g.length / 50))
                m += g.length / n * sum(spots[int(lane_tree.nearest(g.interpolate((k + .5) / n, normalized=True)))][1] == district for k in range(n))
            return m

        def by_district(i, lines):
            """The stretch with as much road in the record's own district as the record states; else the nearest to it."""
            district, km = cell(i, 'bd'), cell(i, 'km')
            if district not in of_district:
                return 0
            m = [inside(g, district) for g in lines]
            if not any(m):
                return min(range(len(lines)), key=lambda k: lanes[district][int(of_district[district].nearest(lines[k]))].distance(lines[k]))
            return min((k for k in range(len(lines)) if m[k]), key=lambda k: abs(math.log(m[k] / (1000 * km))) if km else -m[k])

        def by_cross_streets(i, lines, same):
            """The one stretch that meets the most of the roads the record runs from and to, or None."""
            met = [sum(any(whole[j].distance(g) <= CROSS_M for n in spelled(cell(i, f) or '') for j in named.get(n, ()) if j not in same) for f in ('f', 'to')) for g in lines]
            return met.index(max(met)) if max(met) and met.count(max(met)) == 1 else None
        groups = collections.defaultdict(list)
        for i in sorted(drawn):
            groups[tuple(drawn[i])].append(i)
        self.geo, self.records, self.pieces, self.loose, self.of = {}, {}, {}, set(), {}
        self.homes, self.agree, spare, self.fragments = collections.Counter(), [0, 0], len(self.rows), collections.defaultdict(list)      # homes, agree: of the main roads
        for same in groups.values():
            parts = pts[same[0]]
            cuts = stretches(parts)
            lines = [self.shape([parts[k] for k in ks]) for ks in cuts]
            home = {}
            for i in same:
                if len(cuts) == 1:
                    home[i] = 0
                    continue
                a, b = by_cross_streets(i, lines, set(same)), by_district(i, lines)
                home[i] = b if a is None else a
                if cell(i, 'u') == 'สำนักการโยธา':
                    self.homes['crossStreets' if a is not None else 'district'] += 1
                    if a is not None:              # where both rules can tell: how often the second one says the same
                        self.agree[0] += 1
                        self.agree[1] += a == b
            for k, (ks, g) in enumerate(zip(cuts, lines)):
                here = sorted((i for i in same if home[i] == k), key=lambda i: (-(cell(i, 'km') or 0), i))
                if not here and g.length < LOOSE_M:
                    self.fragments[tuple(same)].append(g.length)
                    continue
                if here:
                    u = here[0]
                else:
                    u, spare = spare, spare + 1
                    self.loose.add(u)
                self.geo[u], self.records[u], self.pieces[u], self.of[u] = g, here, ks, (tuple(same), k, len(cuts))

    def id_of(self, u):
        """The line's own id: its first record's, or that of a record with the same drawing and the stretch's number."""
        if u not in self.loose:
            return self.rows[u][0]
        same, k, _ = self.of[u]
        return f'{self.rows[same[0]][0]}~{k + 1}'

    def ids_on(self, u):
        """Every map record drawn on the line (one count or one estimate stands for all of them)."""
        return [self.id_of(u)] if u in self.loose else [self.rows[i][0] for i in sorted(self.records[u])]

    def get(self, u, f):
        """A cell of the line's record. A stretch no record speaks of has the road's name and keeper, and nothing else."""
        if u in self.loose:
            if f not in ('n', 'u'):
                return None
            u = self.of[u][0][0]
        r = self.rows[u]
        k = self.F[f]
        return r[k] if k < len(r) else None

    def near(self, point, metres):
        return [(self.ids[j], self.shapes[j].distance(point)) for j in self.tree.query(point.buffer(metres)) if self.shapes[j].distance(point) <= metres]

    def works(self, i):
        """A main city road: the map gives it to สำนักการโยธา (every other line is a district office’s)."""
        return self.unit_name[self.get(i, 'u')] == 'สำนักการโยธา'

    def own_name(self, i):
        """A district line whose name says which lane it is. “ราษฎร์อุทิศ (ไยโซ)” or one of four “สุวินทวงศ์” does not."""
        n = clean(self.get(i, 'n'))
        return bool(re.match(r'(ถนน|ซอย|ตรอก)', n) or re.search(r'\d', n) or len(self.by_name[self.key[i]]) == 1)

    def width(self, i):
        """Class of the carriageway width in the map: 0 not given · 1 ≤ 6 m · 2 ≤ 10 · 3 ≤ 15 · 4 wider."""
        w = self.get(i, 'sw') or self.get(i, 'w')
        return 0 if not w else 1 + sum(w > t for t in (6, 10, 15))

    def goes_on(self, i, p):
        """Does the road leave the junction at p on two sides? The road = every line of its name near p, and where it crosses
        a ring RING_M wide: on both sides (more than 90° apart), or on one (the two carriageways of its end count as one)."""
        ring = p.buffer(RING_M, 64).exterior
        at = []
        for j, _ in self.near(p, RING_M):
            if j == i or self.names[j] & self.names[i]:
                q = self.geo[j].intersection(ring)
                at += [math.atan2(g.y - p.y, g.x - p.x) for g in (q.geoms if hasattr(q, 'geoms') else [q]) if not g.is_empty and g.geom_type == 'Point']
        return any(math.cos(a - b) < 0 for a, b in combinations(at, 2))


def spelled(name):
    n = fold(re.sub(r'\(.*?\)', '', clean(name)))
    other = SPELLINGS.get(n, ())
    return {n, *map(fold, (other,) if isinstance(other, str) else other)}


def crossing(city, names):
    """The one place where two of the named roads meet, or None."""
    pts = []
    for a, b in combinations(sorted(names), 2):
        for i in {i for n in spelled(a) for i in city.by_name.get(n, [])}:
            for j in {j for n in spelled(b) for j in city.by_name.get(n, [])}:
                if i != j and city.geo[i].distance(city.geo[j]) <= 20:
                    q = city.geo[i].buffer(12).intersection(city.geo[j].buffer(12))
                    if not q.is_empty:
                        pts += [(g.centroid.x, g.centroid.y) for g in (q.geoms if hasattr(q, 'geoms') else [q])]
    if not pts:
        return None
    p = np.array(pts)
    c = np.median(p, axis=0)
    return tuple(c) if np.hypot(*(p - c).T).max() <= CROSS_M else None


def swapped(survey):
    """Roads of a survey whose names look exchanged in the table: a numbered lane with more than twice its own main road."""
    out = set()
    for j, a in enumerate(survey['approaches']):
        for k, b in enumerate(survey['approaches']):
            x, y = fold(a['name']), fold(b['name'])
            if j != k and y != x and y.startswith(x) and y[len(x)].isdigit() and volume(b) > 2 * volume(a):
                out |= {j, k}
    return out


volume = lambda a: sum(map(sum, a['counts']))


def tie(city, survey, point):
    """The road counts of a survey on the map lines that carry the road’s name within TIE_M of the point."""
    p = Point(point)
    if GRADE.match(survey['name']) or any(GRADE.match(clean(a['name'])) for a in survey['approaches']):
        return []
    close, skip, legs = city.near(p, TIE_M), swapped(survey), {}
    for k, a in enumerate(survey['approaches']):
        want = spelled(a['name'])
        hit = [(i, d) for i, d in close if city.names[i] & want] if k not in skip else []
        main = [h for h in hit if city.works(h[0])]
        for i, d in main or [h for h in hit if city.own_name(h[0])]:
            legs.setdefault(i, {'m': round(d), 'roads': []})['roads'].append(k)
    out = []
    for i, t in legs.items():                      # a road that bends at the junction stands in two rows: both sides add up
        mid = len(survey['approaches']) == 1       # one road in the table: a count in mid-block holds both directions
        out.append({'line': i, 'survey': survey['id'], 'roads': t['roads'], 'v': sum(volume(survey['approaches'][k]) for k in t['roads']), 'm': t['m'],
                    'end': len(t['roads']) == 1 and not mid and not city.goes_on(i, p), 'mid': mid, 'date': survey['date']})
    return out


def halves(surveys):
    """A roundabout is printed as two tables of one day, “(ขาเข้า)” and “(ขาออก)”: {inbound survey: outbound survey}, every survey
    that is only a half, and the names of those roundabouts. A vehicle driving straight through one stands in both tables,
    while the other junctions count it once, so no count of these places goes on a road line."""
    found = collections.defaultdict(dict)
    for s in surveys:
        side = re.search(r'\((ขาเข้า|ขาออก)\)$', clean(s['name']))
        if side:
            found[(junction_key(s['name']), s['date'])][side.group(1)] = s['id']
    both = {k: h for k, h in found.items() if len(h) == 2}
    return {h['ขาเข้า']: h['ขาออก'] for h in both.values()}, {i for h in found.values() for i in h.values()}, {k[0] for k in both}


def middle(counts):
    """The middle count by size; of two middle ones the later."""
    s = sorted(counts, key=lambda c: (c['v'], c['date'], c['survey']))
    n = len(s)
    return s[n // 2] if n % 2 else max(s[n // 2 - 1], s[n // 2], key=lambda c: (c['date'], c['survey']))


def stands_for(counts, place):
    """The survey a line shows, and at how many places it was counted: of its through counts (else of those at its end) the
    latest of each place, then the middle one of these. One place alone shows its latest count."""
    last = {}
    for c in sorted([c for c in counts if not c['end']] or counts, key=lambda c: (c['date'], c['survey'])):
        last[place(c['survey'])] = c
    return middle(last.values()), len(last)


def halfway(line):
    """The point halfway along a line, by length: where its bar and its pin stand (as scripts/build-data.py has it)."""
    parts = list(line.geoms) if hasattr(line, 'geoms') else [line]
    left = sum(g.length for g in parts) / 2
    for g in parts:
        if left <= g.length:
            break
        left -= g.length
    q = g.interpolate(left)
    return [round(q.x / KX, 5), round(q.y / KY, 5)]


def junction_key(name):
    """One spelling for the name of a junction, a tunnel or a flyover: “สะพานข้ามแยกพระราม 3 - รัชดาภิเษก” = “พระราม 3 -รัชดา”."""
    n = re.sub(r'^(อุโมงค์|สะพานข้ามแยก|แยก)', '', clean(re.sub(r'\(.*?\)', '', clean(name))))
    n = fold(n).replace('รัชดาภิเษก', 'รัชดา').replace('อมรินทร์', 'อัมรินทร์').replace('วงเวียน', '').replace('อนุสาวรีย์หลักสี่', 'หลักสี่')
    return {'สุทธิสาร': 'รัชดาสุทธิสาร'}.get(n, n)


def road_names(text):
    """The road or roads a table names in one cell: “งามวงศ์วาน-ประเสริฐมนูกิจ”, “อินทรพิทักษ์ - เพชรเกษม”, “อโศกดินแดง”."""
    return {n for part in re.split(r'\s*-\s*', clean(text)) for n in spelled(part)} | spelled(text)


def same_road(name, want):
    """A road of the book is a road of a survey: the same name or nearly, and the same numbers in it — ลาดพร้าว is not ลาดพร้าว 64,
    สุขุมวิท not สุขุมวิท 77 (0.9.1: in 0.9.0 the ten years of a main road also stood on the lanes that carry its name)."""
    digits = lambda n: re.findall(r'\d+', n)
    return name in want or any(digits(name) == digits(w) and (name in w or w in name or difflib.SequenceMatcher(None, name, w).ratio() >= .85) for w in want)


def by_name(surveys):
    """Point the surveys whose file has no usable coordinate at the other surveys of their junction: the same junction name, at
    least two of the same roads, and all of those at one spot. A coordinate far from two such surveys that agree is not used.
    Returns how far apart two located surveys of one name and two roads stand, in metres (the test of the rule)."""
    own = {s['id']: {fold(re.sub(r'\(.*?\)', '', a['name'])) for a in s['approaches']} for s in surveys}
    named = collections.defaultdict(list)
    for s in surveys:
        if s['_p'] is not None:
            named[junction_key(s['name'])].append(s)
    same = lambda a, b: len(own[a['id']] & own[b['id']]) >= 2
    apart = [math.dist(a['_p'], b['_p']) for l in named.values() for a, b in combinations(l, 2) if same(a, b)]
    known = {k: list(l) for k, l in named.items()}
    for s in surveys:
        others = [o for o in known.get(junction_key(s['name']), []) if o is not s and same(o, s)]
        if not others or max((math.dist(a['_p'], b['_p']) for a, b in combinations(others, 2)), default=0) > CROSS_M:
            continue
        last = max(others, key=lambda o: (o['date'] or '', o['id']))
        if s['_p'] is None or (len(others) >= 2 and math.dist(s['_p'], last['_p']) > 1000):
            if s['_p'] is not None:
                s['coordText'] = f"{s['lat']}, {s['lon']}"
            s['_q'], s['lat'], s['lon'], s['where'] = last['_p'], last['lat'], last['lon'], 'same'
    for s in surveys:
        s['_p'] = s.pop('_q', s['_p'])
    return apart


def places(surveys):
    """Surveys of one place: within PLACE_M of each other and with a road in common. Named by the place’s latest survey."""
    at = [s for s in surveys if s['_p'] is not None]
    root = {s['id']: s['id'] for s in at}

    def find(i):
        while root[i] != i:
            root[i] = root[root[i]]
            i = root[i]
        return i
    names = {s['id']: {n for a in s['approaches'] for n in spelled(a['name'])} for s in at}
    for a, b in cKDTree([s['_p'] for s in at]).query_pairs(PLACE_M):
        x, y = at[a]['id'], at[b]['id']
        if names[x] & names[y]:
            root[find(x)] = find(y)
    groups = collections.defaultdict(list)
    for s in at:
        groups[find(s['id'])].append(s)
    return {s['id']: max(g, key=lambda q: (q['date'] or '', q['id']))['id'] for g in groups.values() for s in g}


class Model:
    def __init__(self, city, value, end, groups):
        self.c, self.y, self.end, self.group = city, {i: math.log10(max(20, v)) for i, v in value.items()}, end, groups
        n = len(city.ids)
        self.mid = np.array([[s.interpolate(.5, normalized=True).x, s.interpolate(.5, normalized=True).y] for s in city.shapes])
        self.length = np.array([s.length for s in city.shapes])
        kt = cKDTree(self.mid)
        self.density = np.array([self.length[q].sum() / 1000 for q in kt.query_ball_point(self.mid, 1000)])
        self.crowd = np.array([len(q) for q in kt.query_ball_point(self.mid, 400)])
        self.meets, self.agencies, self.open_ends = {}, {}, {}
        for i in city.ids:
            s = city.geo[i]
            self.meets[i] = [city.ids[j] for j in city.tree.query(s.buffer(20)) if city.ids[j] != i and city.shapes[j].distance(s) <= 20]
            self.agencies[i] = [city.agency_ids[j] for j in city.agency_tree.query(s.buffer(25)) if city.agency[city.agency_ids[j]].distance(s) <= 25]
            parts = list(s.geoms) if hasattr(s, 'geoms') else [s]
            tips = [Point(parts[0].coords[0]), Point(parts[-1].coords[-1])]
            self.open_ends[i] = sum(any(city.geo[k].distance(t) <= 25 for k in self.meets[i]) or any(city.agency[k].distance(t) <= 25 for k in self.agencies[i]) for t in tips)
        self.counted = sorted(self.y)
        self.where = self.mid[[city.pos[i] for i in self.counted]]
        self.same = collections.defaultdict(list)
        for i in self.counted:
            if city.key[i]:
                self.same[city.key[i]].append(i)

    def aadt(self, table):
        self.agency_v = table
        self.base = {i: self._base(i) for i in self.c.ids}

    def _base(self, i):
        c, k = self.c, self.c.pos[i]
        name = clean(c.get(i, 'n'))
        kind = 0 if name.startswith('ถนน') else 1 if name.startswith(('ซอย', 'ตรอก')) else 2 if name else 3
        v = [self.agency_v[c.rows[j][0]] for j in self.agencies[i] if c.rows[j][0] in self.agency_v]
        num = lambda f: float(c.get(i, f)) if c.get(i, f) else np.nan
        centre = np.hypot(*(self.mid[k] - np.array(xy(100.5018, 13.7563)))) / 1000
        return [0 if c.works(i) else 1, kind, math.log10(max(20, self.length[k])), num('w'), num('sw'), num('ln'), self.mid[k][0] / 1000, self.mid[k][1] / 1000,
                math.log10(centre + .1), self.density[k], self.crowd[k], len(self.meets[i]), len({c.key[j] for j in self.meets[i] if c.works(j)}), self.open_ends[i],
                len(self.agencies[i]), math.log10(max(v)) if v else np.nan, float(c.get(i, 'rn') or 0)]

    def context(self, i, hidden, same_road=True):
        c, k = self.c, self.c.pos[i]
        d = lambda j: float(np.hypot(*(self.mid[c.pos[j]] - self.mid[k])))
        same = sorted((d(j), self.y[j]) for j in self.same.get(c.key[i], []) if j != i and j not in hidden) if c.key[i] else []
        same = [s for s in same if s[0] <= 5000]
        met = [self.y[j] for j in self.meets[i] if j in self.y and j not in hidden]
        far = np.hypot(*(self.where - self.mid[k]).T)
        order = [(far[q], self.counted[q]) for q in np.argsort(far, kind='stable')[:60]]
        order = [(a, j) for a, j in order if j != i and j not in hidden]
        near = [self.y[j] for _, j in order if c.works(j) == c.works(i)][:5]
        out = [same[0][1] if same else np.nan, float(np.mean([s[1] for s in same])) if same else np.nan, len(same), same[0][0] / 1000 if same else np.nan] if same_road else []
        return out + [float(np.mean(met)) if met else np.nan, max(met) if met else np.nan, len(met), float(np.mean(near)) if near else np.nan, order[0][0] / 1000 if order else np.nan]

    def around(self, i, hidden=()):
        c = self.context(i, set(hidden) | {i})
        return 'road' if c[2] else 'meets' if c[6] else 'alone'

    @staticmethod
    def fit(x, y):
        return HistGradientBoostingRegressor(max_iter=250, learning_rate=.05, max_leaf_nodes=12, min_samples_leaf=12, l2_regularization=2., random_state=SEED).fit(np.array(x, float), np.array(y))

    def baseline(self, train):
        """The median count of roads of the same width class and office — what the estimate has to beat."""
        by, unit = collections.defaultdict(list), collections.defaultdict(list)
        for i in train:
            by[(self.c.works(i), self.c.width(i))].append(self.y[i])
            unit[self.c.works(i)].append(self.y[i])
        return lambda i: float(np.median(k if len(k := by.get((self.c.works(i), self.c.width(i)), [])) >= 8 else unit[self.c.works(i)]))

    def features(self, ids, end, hidden, same_road):
        return np.array([self.base[i] + [float(end[i])] + self.context(i, hidden(i), same_road) for i in ids], float)

    def hide(self, scheme, split):
        """Hide a fifth of the counted lines at a time and estimate them back. 'line' hides the lines of one survey place,
        'road' a whole named road. In training a line never sees the counts of its own fold either."""
        key = (lambda i: self.group[i]) if scheme == 'line' else (lambda i: self.c.key[i] or f'#{i}')
        fold_of = lambda i, salt: zlib.crc32(f'{scheme}|{salt}|{split}|{key(i)}'.encode()) % 5
        same_road, out = scheme == 'line', {}
        for k in range(5):
            test = [i for i in self.counted if fold_of(i, 'out') == k]
            train = [i for i in self.counted if fold_of(i, 'out') != k]
            gone, inner = set(test), collections.defaultdict(set)
            for j in train:
                inner[fold_of(j, 'in')].add(j)
            model = self.fit(self.features(train, self.end, lambda i: gone | inner[fold_of(i, 'in')], same_road), [self.y[i] for i in train])
            base = self.baseline(train)
            for i, g in zip(test, model.predict(self.features(test, self.end, lambda i: gone, same_road))):
                out[i] = {'guess': (float(g) + base(i)) / 2, 'base': base(i), 'around': self.around(i, gone), 'fold': k}
        return out

    def predict(self, todo, same_road):
        """Both-ways volume of a road without a count: halfway (in log) between the model and the median of its width class."""
        if not todo:
            return {}
        fold_of = lambda i: zlib.crc32(f'final|{self.group[i]}'.encode()) % 5
        inner = collections.defaultdict(set)
        for j in self.counted:
            inner[fold_of(j)].add(j)
        model = self.fit(self.features(self.counted, self.end, lambda i: inner[fold_of(i)], same_road), [self.y[i] for i in self.counted])
        base = self.baseline(self.counted)
        return {i: (float(g) + base(i)) / 2 for i, g in zip(todo, model.predict(self.features(todo, collections.defaultdict(int), lambda i: {i}, same_road)))}


def held_range(res, lines):
    """The 80% range of held-out errors, with the rank corrected for a small number of lines (split-conformal)."""
    q = min(1.0, math.ceil((lines + 1) * (1 + RANGE) / 2) / lines)
    return float(np.quantile(res, 1 - q)), float(np.quantile(res, q))


def score(ids, y, guess):
    v, p = np.array([10 ** y[i] for i in ids]), np.array([10 ** guess[i] for i in ids])
    b = np.array([abs(band(a) - band(c)) for a, c in zip(v, p)])
    return {'lines': len(ids), 'medianAbsErrorPct': round(float(100 * np.median(np.abs(p / v - 1))), 1), 'within2xPct': pct(int(np.sum((p / v <= 2) & (p / v >= .5))), len(ids)),
            'sameLevelPct': pct(int(np.sum(b == 0)), len(ids)), 'within1LevelPct': pct(int(np.sum(b <= 1)), len(ids)), '_within1': 100 * float(np.mean(b <= 1))}


def two(v):
    """Two significant digits: a range is never written finer than it is known."""
    if v <= 0:
        return 0
    k = 10 ** (math.floor(math.log10(v)) - 1)
    return int(round(v / k) * k)


# ---------------------------------------------------------------------------------------------- main

def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--raw', required=True)
    ap.add_argument('--data', required=True)
    ap.add_argument('--out')
    args = ap.parse_args()
    raw, data = Path(args.raw), Path(args.data)
    out_dir = Path(args.out) if args.out else data
    here = Path(__file__).resolve().parent
    check = Checks()
    files = json.load(open(here / 'bma-counts-files.json', encoding='utf-8'))
    contract = json.load(open(here / 'vehicle-classes.json', encoding='utf-8'))['sources']['bma']
    classes = [c['sourceColumn'] for c in contract['columns']]
    review = json.load(open(here / 'bma-counts-review.json', encoding='utf-8'))
    road = json.load(open(data / 'road.json', encoding='utf-8'))

    # 1 · the surveys
    held, surveys = collections.Counter(), []
    for f in files['yearly']:
        path = raw / 'bma/pdf' / f['file']
        if sha256(path) != f['sha256']:
            sys.exit(f"{f['file']}: not the file this build was written for")
        whole = read_year(path, f['year'], classes)
        f['_surveys'] = len(whole)
        surveys += whole
    for f in files['months']:
        path = raw / 'bma/intersections' / f['file']
        if sha256(path) != f['sha256']:
            sys.exit(f"{f['file']}: not the file this build was written for")
        month = read_month(path, f['month'], classes, held)
        f['_surveys'] = len(month)
        surveys += month
    check(len({s['id'] for s in surveys}) == len(surveys), 'every survey has an id of its own')
    off = [s['id'] for s in surveys if isinstance(s['fileTotal'], (int, float)) and abs(s['total'] - s['fileTotal']) >= 1]
    held['a survey total that differs from the file’s (the roads’ own sum is shown)'] = len(off)
    check(len(off) <= 5, f'the roads add up to the file’s own total in all but {len(off)} of {len(surveys)} surveys')

    # 2 · where they are
    city = City(road, data)
    tried = []
    for s in surveys:
        cross = crossing(city, {a['name'] for a in s['approaches']}) if len(s['approaches']) >= 2 else None
        s['_p'] = xy(s['lon'], s['lat']) if s['lat'] is not None else None
        if s['_p'] is None:
            if cross:
                s['_p'], s['where'] = cross, 'crossing'
                s['lon'], s['lat'] = round(cross[0] / KX, 6), round(cross[1] / KY, 6)
        elif cross:
            gap = math.dist(cross, s['_p'])
            tried.append(gap)
            named = [min(city.geo[i].distance(Point(s['_p'])) for i in ids) for a in s['approaches'] if (ids := {i for n in spelled(a['name']) for i in city.by_name.get(n, [])})]
            if gap > 300 and len(named) >= 2 and min(named) > 300:
                held['a coordinate that is on none of the survey’s own roads (no pin)'] += 1
                s['coordText'], s['_p'], s['lat'], s['lon'], s['where'] = f"{s['lat']}, {s['lon']}", None, None, None, 'conflict'
    gaps = np.array(tried)
    crossing_test = {'surveys': len(tried), 'medianM': round(float(np.median(gaps))), 'p95M': round(float(np.percentile(gaps, 95))), 'within60mPct': pct(int((gaps <= CROSS_M).sum()), len(gaps))}
    check(crossing_test['within60mPct'] >= 90, f"the crossing of two named roads finds the file's own coordinate within {CROSS_M} m in {crossing_test['within60mPct']}% of {len(tried)} surveys (at least 90%)")
    apart = np.array(by_name(surveys))
    same_name_test = {'pairs': len(apart), 'medianM': round(float(np.median(apart))), 'within60mPct': pct(int((apart <= CROSS_M).sum()), len(apart))}
    check(same_name_test['within60mPct'] >= 90, f"two surveys with one junction name and two of the same roads stand within {CROSS_M} m in {same_name_test['within60mPct']}% of {len(apart)} pairs (at least 90%)")
    place = places(surveys)

    # 3 · the counts on the lines
    on, (pairs, parts, rounds) = collections.defaultdict(list), halves(surveys)
    away, aside = {(x['survey'], fold(x['road'])) for x in review['away']}, set()
    for s in surveys:
        if len(swapped(s)):
            held['a survey whose two road names look exchanged (kept on the pin, on no line)'] += 1
        if s['id'] in parts or junction_key(s['name']) in rounds:
            held['a survey of a roundabout counted as inbound and outbound tables, or one of the two (kept as a survey, on no line)'] += 1
            continue
        if s['_p'] is None or s['date'] is None:
            continue
        for x in tie(city, s, s['_p']):
            if {(s['id'], fold(s['approaches'][k]['name'])) for k in x['roads']} & away:
                aside.add(x['line'])
            elif x['v'] > 0:
                on[x['line']].append(x)
    held['a count of a one-way street that leaves the junction (kept in the survey, on no line)'] = len(aside)
    check({k for i in aside for k in city.ids_on(i)} == {x['line'] for x in review['away']}, 'the counts set aside by hand are the ones the review names')
    spot = lambda s: place.get(s, s)
    low = [i for i, c in on.items() if city.works(i) and stands_for(c, spot)[0]['end'] and stands_for(c, spot)[0]['v'] < END_FLOOR]
    held[f'a main road counted only where it ends, below {END_FLOOR} vehicles (no value on the line)'] = len(low)
    for i in low:
        del on[i]
    read = {x['line'] for k in ('kept', 'quiet') for x in review[k]}
    quiet = [k for i, c in on.items() if not city.works(i) and city.get(i, 'n').startswith('ถนน') and stands_for(c, spot)[0]['end'] and stands_for(c, spot)[0]['v'] < END_FLOOR for k in city.ids_on(i)]
    check(set(quiet) <= read, f'every street of a district office counted only where it ends, below {END_FLOOR} vehicles, was read by hand ({len(quiet)}: {sorted(set(quiet) - read) or "all read"})')
    shown, spots_on = {i: stands_for(c, spot)[0] for i, c in on.items()}, {i: stands_for(c, spot)[1] for i, c in on.items()}
    value, end = {i: c['v'] for i, c in shown.items()}, {i: c['end'] for i, c in shown.items()}
    survey_of = {s['id']: s for s in surveys}
    for i, c in on.items():
        for x in c:
            for k in x['roads']:
                survey_of[x['survey']]['approaches'][k].setdefault('lines', []).extend(city.ids_on(i))
    root = {i: i for i in value}                     # lines that share a survey are hidden together

    def find(i):
        while root[i] != i:
            root[i] = root[root[i]]
            i = root[i]
        return i
    by_survey = collections.defaultdict(list)
    for i in value:
        for c in on[i]:
            for k in c['roads']:
                by_survey[(c['survey'], k)].append(i)
    for group in by_survey.values():
        for i in group[1:]:
            root[find(i)] = find(group[0])
    model = Model(city, value, end, {i: find(i) for i in value})
    table = {r['id']: r['v'] for r in road['traffic']['doh'] if r.get('id')}
    for r in road['traffic']['drr']:
        for k in r.get('ids') or [r.get('id')]:
            table[k] = r['v']
    model.aadt(table)

    # 4 · what one survey is worth
    again, along, done, ends_vs, mids_vs, nxt = [], [], set(), [], [], {'latest': [], 'middleOfAll': [], 'shown': []}
    for i, c in on.items():
        seen = sorted({(x['date'], x['survey'], x['v'], x['end'], x['mid']) for x in c})
        thru = [x for x in seen if not x[3]]
        spots = collections.defaultdict(list)
        for x in thru:
            spots[spot(x[1])].append(x)
        last = [g[-1] for g in spots.values()]
        for into, runs in ((again, spots.values()), (along, [last])):
            for run in runs:
                for a, b in zip(run, run[1:]):
                    if (a[1], b[1], a[2], b[2]) not in done:      # two carriageways share their surveys: one pair, once
                        done.add((a[1], b[1], a[2], b[2]))
                        into.append((a[2], b[2]))
        if any(x[3] for x in seen) and thru:
            ends_vs.append(np.median([x[2] for x in seen if x[3]]) / np.median([x[2] for x in thru]))
        mid, cross = [x[2] for x in thru if x[4]], [x[2] for x in thru if not x[4]]
        if mid and cross:
            mids_vs.append(np.median(cross) / np.median(mid))
        for k in range(3, len(thru)):
            if (thru[k][1], thru[k][2], k) in done:
                continue
            done.add((thru[k][1], thru[k][2], k))
            past = [{'v': x[2], 'date': x[0], 'survey': x[1], 'end': False} for x in thru[:k]]
            for how, guess_v in (('latest', past[-1]['v']), ('middleOfAll', middle(past)['v']), ('shown', stands_for(past, spot)[0]['v'])):
                nxt[how].append(abs(math.log10(guess_v / thru[k][2])))
    near = lambda k: {'medianX': round(float(10 ** np.median(nxt[k])), 2), 'within1.5xPct': pct(int(np.sum(np.array(nxt[k]) <= math.log10(1.5))), len(nxt[k]))}
    steady = lambda p: {'pairs': len(p), 'medianDifferencePct': round(float(100 * (np.median([max(a, b) / min(a, b) for a, b in p]) - 1))), 'within2xPct': pct(sum(max(a, b) <= 2 * min(a, b) for a, b in p), len(p)),
                        'sameLevelPct': pct(sum(band(a) == band(b) for a, b in p), len(p)), 'within1LevelPct': pct(sum(abs(band(a) - band(b)) <= 1 for a, b in p), len(p))}
    repeat, along = steady(again), steady(along)          # the same place on another day · another place of the same line
    shown_test = {'next': len(nxt['latest']), **{k: near(k) for k in nxt}}
    # The rule against each other way of choosing, survey by survey: how often only one of the two came within 1.5 times of the
    # next survey, and how likely so uneven a split is by chance (exact sign test).
    hit = {k: np.array(v) <= math.log10(1.5) for k, v in nxt.items()}
    for k in ('latest', 'middleOfAll'):
        a, b = int(np.sum(hit['shown'] & ~hit[k])), int(np.sum(hit[k] & ~hit['shown']))
        shown_test[k].update(onlyShown=a, onlyThis=b, chance=round(min(1.0, 2 * sum(math.comb(a + b, x) for x in range(min(a, b) + 1)) / 2 ** (a + b)), 4))
    one, other = shown_test['latest'], shown_test['middleOfAll']
    check(one['onlyShown'] > one['onlyThis'] and one['chance'] < .05 and (other['onlyShown'] >= other['onlyThis'] or other['chance'] >= .05),
          f"the survey a line shows comes closer to the next one than the latest survey does ({one['onlyShown']} to {one['onlyThis']}), and as close as the middle one of all ({other['onlyShown']} to {other['onlyThis']}, no more than chance)")
    at_end = {'lines': len(ends_vs), 'medianOfThrough': round(float(np.median(ends_vs)), 2)}
    mid_block = {'lines': len(mids_vs), 'medianOfMidBlock': round(float(np.median(mids_vs)), 2)}
    check(0.85 <= mid_block['medianOfMidBlock'] <= 1.15, f"a through road at a junction reads like a count in mid-block ({mid_block['medianOfMidBlock']} times, {mid_block['lines']} lines)")
    street = {'รามอินทรา': '0304', 'แจ้งวัฒนะ': '0304', 'สุวินทวงศ์': '0304', 'สุขสวัสดิ์': '0303', 'ประเสริฐมนูกิจ': '0351', 'บรมราชชนนี': '0338'}
    F = city.F
    doh = [i for i in city.agency_ids if city.rows[i][0].startswith('ROADOBS:DOH:') and city.rows[i][0] in table]
    against = []
    for s in surveys:
        if s['_p'] is None:
            continue
        p = Point(s['_p'])
        for a in s['approaches']:
            code = street.get(fold(a['name']))
            close = [(city.agency[i].distance(p), i) for i in doh if city.rows[i][F['r']] == code] if code else []
            if close and min(close)[0] <= 60:
                against.append(volume(a) / table[city.rows[min(close)[1]][0]])
    against_doh = {'pairs': len(against), 'median': round(float(np.median(against)), 2), 'low': round(float(np.percentile(against, 10)), 2), 'high': round(float(np.percentile(against, 90)), 2)}

    # 5 · hide and estimate, six times over
    todo = [i for i in city.ids if i not in value]
    hidden = {k: [model.hide(k, n) for n in range(SPLITS)] for k in ('line', 'road')}
    around = {i: model.around(i) for i in todo}
    # What a line without a count is read from: 'road' = its own road is counted elsewhere (the test that hides one place);
    # else the test that hides the whole road, apart for narrow and wide main roads (their errors differ).
    works_group = lambda a, i: 'road' if a == 'road' else 'narrow' if city.width(i) <= 2 else 'wide'
    district_group = lambda a, i: 'alone' if a == 'alone' else 'meets'
    tests, gates, groups, ranges = {}, {}, [], {}
    for unit, is_works, group_of, order in (('works', True, works_group, ('road', 'narrow', 'wide')), ('district', False, district_group, ('meets', 'alone'))):
        gap = [i for i in todo if city.works(i) == is_works and (city.width(i) or not is_works)]
        mix, rows = collections.Counter(group_of(around[i], i) for i in gap), []
        for g in order:
            runs, res, lines = [], [], set()
            for h in hidden['line' if g == 'road' else 'road']:
                ids = [i for i in h if city.works(i) == is_works and (city.width(i) or not is_works) and group_of(h[i]['around'], i) == g]
                lines |= set(ids)
                err = {i: model.y[i] - h[i]['guess'] for i in ids}
                inside = 0
                for i in ids:                            # the range of a fold comes from the other folds
                    other = [e for j, e in err.items() if h[j]['fold'] != h[i]['fold']]
                    lo, hi = held_range(other, len(other))
                    inside += lo <= err[i] <= hi
                runs.append((score(ids, model.y, {i: h[i]['guess'] for i in ids}), score(ids, model.y, {i: h[i]['base'] for i in ids}), 100 * inside / len(ids)))
                res += err.values()
            mean = lambda k: {q: float(np.mean([r[k][q] for r in runs])) for q in ('medianAbsErrorPct', 'within2xPct', 'sameLevelPct', '_within1')}
            m, b, cover = mean(0), mean(1), float(np.mean([r[2] for r in runs]))
            lo, hi = held_range(res, len(lines))
            ranges[(unit, g)] = (lo, hi, len(groups))
            groups.append({'key': f'bma|{unit}|{g}', 'lines': len(lines), 'sameLevelPct': round(m['sameLevelPct'], 1), 'within1LevelPct': round(m['_within1'], 1)})
            rows.append((g, mix[g], m, b, cover, 10 ** (hi - lo), len(lines)))
        w = sum(r[1] for r in rows)
        avg = lambda get: sum(r[1] * get(r) for r in rows) / w
        pack = lambda k: {q.replace('_within1', 'within1LevelPct'): round(avg(lambda r: r[k][q]), 1) for q in ('medianAbsErrorPct', 'within2xPct', 'sameLevelPct', '_within1')}
        cover, raw1 = avg(lambda r: r[4]), avg(lambda r: r[2]['_within1'])
        tests[unit] = {'linesWithNoCount': len(gap), 'counted': sum(city.works(i) == is_works for i in value), 'splits': SPLITS, 'mix': {r[0]: {'lines': r[1], 'readFrom': r[6]} for r in rows},
                       'model': pack(2), 'classMedian': pack(3), 'rangeHoldsPct': round(cover, 1), 'rangeMedianWidthX': round(avg(lambda r: r[5]), 1), 'within1LevelUnrounded': round(raw1, 3)}
        beats = tests[unit]['model']['medianAbsErrorPct'] < tests[unit]['classMedian']['medianAbsErrorPct'] and tests[unit]['model']['sameLevelPct'] > tests[unit]['classMedian']['sameLevelPct']
        gates[unit] = {'beatsClassMedian': bool(beats), 'within1LevelPct': round(raw1, 3), 'rangeHoldsPct': round(cover, 1), 'smallestGroup': min(r[6] for r in rows),
                       'pass': bool(beats and raw1 >= GATE_WITHIN1 and GATE_COVER[0] <= cover <= GATE_COVER[1] and min(r[6] for r in rows) >= MIN_GROUP)}

    # 6 · the estimates (only of a group whose gates pass); a main road with no width in the map has none
    works_todo = [i for i in todo if city.works(i)]
    can = [i for i in works_todo if city.width(i)]
    guess = {**model.predict([i for i in can if around[i] == 'road'], True), **model.predict([i for i in can if around[i] != 'road'], False)}
    filled = []
    for i in works_todo:
        if i not in guess:
            filled += [[k, 0, None, None, None, around[i], None, 'loose' if i in city.loose else 'width'] for k in city.ids_on(i)]
            continue
        lo, hi, g = ranges[('works', works_group(around[i], i))]
        filled += [[k, 3, band(10 ** guess[i]), two(10 ** (guess[i] + lo)), two(10 ** (guess[i] + hi)), around[i], g, 'model'] for k in city.ids_on(i)]
    with_count = {k for i in value for k in city.ids_on(i)}
    check(len(filled) == len({r[0] for r in filled}) and not with_count & {r[0] for r in filled}
          and {r[0] for r in filled} | {k for i in value if city.works(i) for k in city.ids_on(i)} == {k for i in city.ids if city.works(i) for k in city.ids_on(i)}, 'every main city road has a count, an estimate or a reason')
    check(all(r[3] <= r[4] for r in filled if r[1] == 3), 'every estimate has a range, low ≤ high')

    # 7 · the river bridges: the file of October 2567, the bridges in the monthly files and the table of January 2564
    bridge_path = raw / 'bma/intersections' / files['bridges']['file']
    if sha256(bridge_path) != files['bridges']['sha256']:
        sys.exit('the bridge file is not the one this build was written for')
    book = json.load(open(here / 'bma-statbook.json', encoding='utf-8'))
    if book.get('schema') != 'citymeter-road-bma-statbook/1':
        sys.exit('scripts/bma-statbook.json: unknown schema')
    by_code, known, seen_on = collections.defaultdict(list), {**BRIDGE_CODES, **OTHER_BRIDGES}, collections.defaultdict(list)
    for r in city.rows:
        if r[0].startswith('ROADOBS:DRR:') and str(r[F['r']] or '').startswith('ส.'):
            by_code[r[F['r']]].append(r)
    sums = []
    six = lambda quarters: [sum(q[k] for q in quarters) for k in range(6)]
    for b in read_bridges(bridge_path, classes):
        cells = six([q for d in b['directions'] for q in d['counts']])
        seen_on[b['name']].append({'v': sum(cells), 'date': b['date'], 'survey': 'bridge-2567', 'end': False, 'cells': cells,
                                   'directions': [{'name': d['name'], 'v': sum(map(sum, d['counts']))} for d in b['directions']]})
    for name, day, quarters, total in book['bridges2564']['rows']:
        sums.append(sum(map(sum, quarters)) == total)
        seen_on[name].append({'v': total, 'date': day, 'survey': 'bridge-2564', 'end': False, 'cells': six(quarters)})
    for s in surveys:
        name = clean(s['name'])
        name = BRIDGE_ALIAS.get(name, name)
        if name in known and len(s['approaches']) == 1:
            seen_on[name].append({'v': s['total'], 'date': s['date'], 'survey': s['id'], 'end': False, 'cells': six(s['approaches'][0]['counts'])})
    bridges = []
    for name, code in known.items():
        c, all_of = stands_for(seen_on[name], lambda _: name)[0], sorted(seen_on[name], key=lambda c: c['date'], reverse=True)
        bridges.append({'name': name, 'code': code, 'v': c['v'], 'date': c['date'], 'survey': c['survey'], 'ids': [r[0] for r in sorted(by_code.get(code, []), key=lambda r: -(r[F['km']] or 0))],
                        'cells': c['cells'], **({'directions': c['directions']} if c.get('directions') else {}), 'history': [[x['survey'], x['date'], x['v'], 0] for x in all_of]})
    check(all(b['ids'] for b in bridges if b['code']) and all(len(b['history']) >= 4 for b in bridges), f'{len(BRIDGE_CODES)} bridges are DRR bridges on the map, each of the {len(bridges)} counted at least four times')

    # 7b · tunnels and flyovers: what the count at the junction leaves out, beside the roads that pass there
    here_by_name = collections.defaultdict(list)
    for s in surveys:
        if s['_p'] is not None and not GRADE.match(s['name']):
            here_by_name[junction_key(s['name'])].append(s)
    structures, twins = collections.defaultdict(list), []
    for year, page, no, name, road_text, day, quarters, total in book['grade']['rows']:
        sums.append(sum(quarters) == total)
        structures[(name, road_text)].append({'v': total, 'date': day, 'book': year})
    for s in surveys:
        if GRADE.match(s['name']) and len(s['approaches']) == 1:
            same = [k for k in structures if k[0] == clean(s['name'])]
            key = same[0] if len(same) == 1 else (clean(s['name']), '' if GRADE.match(clean(s['approaches'][0]['name'])) else clean(s['approaches'][0]['name']))
            twin = [x for x in structures[key] if x['date'] == s['date']]
            if twin:
                twins.append(twin[0]['v'] == s['total'])
                twin[0]['survey'] = s['id']
            else:
                structures[key].append({'v': s['total'], 'date': s['date'], 'survey': s['id']})
    check(all(sums), f'the book tables add up to their own totals ({len(sums)} rows)')
    check(all(twins), f'{len(twins)} tunnels stand in the book and in the monthly files with the same count')
    grade = []
    for (name, road_text), c in structures.items():
        c.sort(key=lambda x: (x['date'], x.get('book', 0)), reverse=True)
        at = here_by_name.get(junction_key(name), [])
        want = road_names(road_text) if road_text else set()
        hits = [(s, a) for s in at for a in s['approaches'] if not want or spelled(a['name']) & want or same_road(fold(a['name']), want)]
        grade.append({'name': name, 'road': road_text, 'v': c[0]['v'], 'date': c[0]['date'], 'places': sorted({place[s['id']] for s, _ in hits}),
                      'lines': sorted({i for _, a in hits for i in a.get('lines', [])}) if want else [], 'history': [[x['date'], x['v'], x.get('survey') or f"book-{x['book']}"] for x in c]})
    grade.sort(key=lambda g: -g['v'])
    check(sum(bool(g['places']) for g in grade) >= 25, f"{sum(bool(g['places']) for g in grade)} of {len(grade)} tunnels and flyovers stand at a surveyed junction")

    # 7c · ten years at the main junctions
    years, ten, found = book['tenYear']['years'], [], collections.Counter()
    by_value = collections.defaultdict(list)
    for s in surveys:
        legs = collections.defaultdict(list)
        for a in s['approaches']:
            legs[fold(re.sub(r'\(.*?\)', '', a['name']))].append(a)
        for n, group in legs.items():
            for v, use in [(volume(a), [a]) for a in group] + ([(sum(map(volume, group)), group)] if len(group) > 1 else []):
                by_value[(int(s['id'][:4]) + 543, v)].append((s, n, use))
    for a, b in pairs.items():
        for p, q in ((p, q) for p in survey_of[a]['approaches'] for q in survey_of[b]['approaches'] if fold(p['name']) == fold(q['name'])):
            by_value[(int(a[:4]) + 543, volume(p) + volume(q))].append((survey_of[a], fold(p['name']), [p, q]))
    for page, road_text, junction, values in book['tenYear']['rows']:
        want = road_names(road_text) | ({'เพลินจิต'} if road_text == 'สุขุมวิท' else set())        # one road under two names at the expressway
        hits, values, stands = [], list(values), {}         # stands: the survey that holds the year's count, where a monthly file does
        for k, (y, v) in enumerate(zip(years, values)):
            if v is None or y < 2564:
                continue
            all_same = by_value.get((y, v), [])
            same = [(s, a) for s, n, use in all_same if same_road(n, want) for a in use]
            if all_same and not same and any(junction_key(s['name']) in junction_key(junction) or junction_key(junction) in junction_key(s['name']) for s, _, _ in all_same):
                values[k] = None                    # the book prints the count of another road of that junction
                held['a ten-year count that the monthly file gives to another road (left out)'] += 1
                continue
            found[(y, bool(same))] += 1
            hits += same
            if same:
                stands[str(y)] = same[0][0]['id']
        named = []
        for s in here_by_name.get(junction_key(junction), []):       # by the junction's name: the road itself, else one spelled nearly so
            own = [a for a in s['approaches'] if spelled(a['name']) & want]
            named += [(s, a) for a in own or [a for a in s['approaches'] if same_road(fold(a['name']), want)]]
        spots = [(s, a) for s, a in hits + named if s['_p'] is not None]
        lines = sorted({i for _, a in spots for i in a.get('lines', [])})
        ten.append([road_text, junction, max((place[s['id']] for s, _ in spots), default=None), lines, values, stands])
    late = {ok: sum(n for (y, k), n in found.items() if k == ok and (y == 2564 or y >= 2566)) for ok in (True, False)}      # 2565 has no files before June
    print('ten-year cells found in the surveys', dict(found))
    check(late[True] / (late[True] + late[False]) >= 0.98, f'ten-year table: {late[True]} of {late[True] + late[False]} counts of 2564 and 2566–2568 stand in the survey files with the same value')
    span = lambda v, a, b: [x for y, x in zip(years, v) if a <= y <= b and x]
    both = [p for p in ((span(r[4], 2559, 2562), span(r[4], 2566, 2568)) for r in ten) if all(p)]
    # Two counts of one span more than twice apart (4% of repeated counts are) say nothing sure of the change between the
    # spans: such a place is listed with its counts and stands in no group (0.9.1; พระรามที่ 4 at เกษมราษฎร์: 8,936 in 2560).
    told = [p for p in both if all(max(s) <= UNCLEAR * min(s) for s in p)]
    moved = [np.median(b) / np.median(a) for a, b in told]
    steady_by = 1 + repeat['medianDifferencePct'] / 100
    change = {'from': [2559, 2562], 'to': [2566, 2568], 'places': len(told), 'unclear': len(both) - len(told), 'unclearOver': UNCLEAR, 'medianPct': round(float(100 * (np.median(moved) - 1)), 1), 'down': sum(m < 1 for m in moved), 'up': sum(m > 1 for m in moved),
              'downBeyondNoise': sum(m < 1 / steady_by for m in moved), 'upBeyondNoise': sum(m > steady_by for m in moved), 'noisePct': repeat['medianDifferencePct']}

    # 8 · write
    slim = []
    for s in surveys:
        row = {k: s[k] for k in ('id', 'no', 'name', 'date', 'weekday', 'lat', 'lon')}
        if s['early']:
            row['early'] = 1
        if s['lat'] is None or (s.get('where') and s['coordText']):
            row['coordText'] = s['coordText'] or ''
        if s['lat'] is not None and place[s['id']] != s['id']:
            row['place'] = place[s['id']]
        if s.get('where'):
            row['where'] = s['where']
        row['total'] = s['total']
        row['approaches'] = [{'name': a['name'], 'counts': a['counts'], **({'lines': sorted(set(a['lines']))} if a.get('lines') else {})} for a in s['approaches']]
        slim.append(row)
    source = {'id': 'SRC-ROAD-BMA-TRAFFIC-INTERSECTION-20261225', 'title': 'ปริมาณการจราจรบริเวณทางแยก', 'provider': 'สำนักการจราจรและขนส่ง กรุงเทพมหานคร', 'url': files['page'],
              'license': 'หน้าแหล่งไม่ระบุเงื่อนไขการใช้ซ้ำ', 'unit': 'คันต่อช่วงสำรวจ (07.00–19.00 น. รวม 3 ช่วง)', 'checked': files['retrieved']}
    reuse = {'decision': 'D-06', 'decidedOn': '2026-12-05', 'evidence': 'Owner-stated', 'th': 'แหล่งไม่ระบุเงื่อนไขการใช้ซ้ำ · ใช้ตามการตัดสินของเจ้าของเดโม 5 ธ.ค. 2569 และแหล่งที่เจ้าของส่งให้ 25 ธ.ค. 2569 · เอาออกเมื่อหน่วยงานขอ'}
    klass = [{'column': c['sourceColumn'], 'level1': c['level1'], 'level2': c['level2'], 'fit': c['fit']} for c in contract['columns']]
    window = lambda d: [{'id': x[0], 'label': x[1], 'from': x[2], 'to': x[3]} for x in d]
    located = collections.Counter('file' if s['lat'] is not None and not s.get('where') else s.get('where') or 'none' for s in surveys)
    pins = {place[s['id']] for s in surveys if s['_p'] is not None}
    junctions = {'meta': {
        'plan': 'docs/traffic-plan/plan.json (T-34)', 'built': BUILT, 'source': source, 'reuse': reuse,
        'files': [{'month': f['month'], 'file': f['file'], 'sha256': f['sha256'], 'download': f['url'], 'intersections': f['_surveys'],
                   'points': sum(s['lat'] is not None for s in surveys if s['id'].startswith(f['month'].replace('-', '')))} for f in files['months']],
        'yearly': [{'year': f['year'], 'title': f['title'], 'file': f['file'], 'sha256': f['sha256'], 'download': f['url'], 'intersections': f['_surveys'],
                    'points': sum(s['lat'] is not None for s in surveys if s['id'].startswith(str(f['year'] - 543)))} for f in files['yearly']],
        'missing': files['missingOnThePage'], 'dayparts': window(DAYPARTS), 'daypartsEarly': window(DAYPARTS_2565), 'classes': klass, 'total': contract['total'], 'motorcycle': None,
        'note': 'ไม่นับจักรยานยนต์', 'unit': 'คัน', 'boundary': 'จุดที่ สจส. สำรวจในเขตกรุงเทพมหานครในเดือนนั้น ไม่ใช่ทุกแยก',
        'row': '{id: <YYYYMM>-<order in the file> (three digits for the yearly list of 2564, whose YYYYMM is the survey day’s), no, name, date (the survey day; null when the file’s date does not read), weekday (Monday 0), lat, lon, early (1 = the daypart windows of '
               '2564–2565, meta.daypartsEarly), place (the id of the latest survey of the same place, absent on that one), where (absent = the file’s coordinate · crossing = computed where the '
               'survey’s two named roads meet · same = the point of the other surveys with this junction name and two of these roads · conflict = the file’s coordinate is on none of its roads, no pin), coordText (the file’s own text when it does not read as a point), total, approaches: [{name (ถนน/ซอย), counts: three '
               'dayparts × the six classes in meta.classes order, lines: the map records this count is read on}]}',
        'intersections': len(slim), 'points': sum(r['lat'] is not None for r in slim), 'places': len(pins), 'located': dict(located), 'held': dict(held)}, 'rows': slim}
    counted = []
    for i in value:
        c = shown[i]
        legs = [survey_of[c['survey']]['approaches'][k]['counts'] for k in c['roads']]
        seen = sorted({(x['date'], x['survey'], x['v'], int(x['end'])) for x in on[i]}, reverse=True)
        counted += [[k, c['v'], c['date'], c['survey'], int(c['end']), spots_on[i], spot(c['survey']), [sum(q[x] for l in legs for q in l) for x in range(6)], [[s, d, v, e] for d, s, v, e in seen]] for k in city.ids_on(i)]
    counted.sort(key=lambda r: (-r[1], r[0]))
    check(all(sum(r[7]) == r[1] for r in counted) and all(sum(b['cells']) == b['v'] for b in bridges), 'the six classes add up to every value shown')
    on_line = {r[0] for r in counted}
    check(all(i in on_line or i in {k for j in low for k in city.ids_on(j)} for r in ten for i in r[3]), 'the ten-year rows stand on lines with a count')
    km = lambda ids: round(sum(city.geo[i].length for i in ids) / 1000, 1)
    works_all, dist_all = [i for i in city.ids if city.works(i)], [i for i in city.ids if not city.works(i)]
    records_on = lambda ids: sum(len(city.records[i]) for i in ids)
    # What the page draws for a record whose drawing holds several stretches: its own, and a line of its own for each stretch
    # no record speaks of. A lane without a count keeps its drawing: nothing on it is said of the wrong place.
    together, cuts, left_out = collections.defaultdict(list), [], []
    for i in city.ids:
        together[city.of[i][0]].append(i)
    for same, on_it in together.items():
        n = city.of[on_it[0]][2]
        if n > 1 and (city.works(on_it[0]) or any(i in value for i in on_it)):
            left_out += city.fragments.get(same, [])
            for i in on_it:
                a = city.geo[i]
                cuts += [[k, city.rows[same[0]][0] if i in city.loose else None, city.pieces[i], halfway(a), round(a.length / 1000, 3), len(on_it)] for k in city.ids_on(i)]
    cuts.sort(key=lambda r: r[0])
    drawn_cut = [same for same, on_it in together.items() if city.works(on_it[0]) and city.of[on_it[0]][2] > 1]
    shared = [same for same, on_it in together.items() if city.works(on_it[0]) and len(same) > 1]
    loose = [i for i in works_all if i in city.loose]
    check(sum(records_on([i]) for i in city.ids) == sum(r[0].startswith('BMAMAP:') for r in city.rows), 'every record of the BMA map is drawn on one line')
    vals = [r[1] for r in counted] + [b['v'] for b in bridges if b['ids']]
    meta = {
        'schema': SCHEMA, 'built': BUILT, 'roadBuilt': road['meta']['built'],
        'series': {'id': 'bma', 'agency': 'AGENCY:TH:BMA', 'label': 'กรุงเทพมหานคร', 'labelEn': 'Bangkok Metropolitan Administration', 'year': '2564–69', 'fiscal': False, 'unit': 'คัน/12 ชม.',
                   'unitEn': 'vehicles/12 h', 'metric': 'ยอดที่นับ 7.00–19.00 น. ในวันสำรวจ', 'grain': 'แนวถนนที่จุดสำรวจตั้งอยู่',
                   'scope': 'รถ 6 ประเภทตามตาราง ไม่นับจักรยานยนต์ · สำรวจวันเดียว', 'sourceId': source['id'], 'title': source['title'], 'provider': source['provider'], 'url': source['url'],
                   'period': 'สำรวจปี 2564 และ มิ.ย. 2565 – พ.ย. 2569', 'from': f"{files['yearly'][0]['year'] - 543}-01", 'to': files['months'][-1]['month'], 'license': '', 'rows': len(vals), 'drawn': len(vals),
                   'max': max(vals), 'min': min(vals), 'scale': 'log'},
        'classes': klass, 'classTotal': contract['total'], 'reuse': reuse, 'definition': 'คันใน 12 ชั่วโมง (7.00–19.00 น.) ของวันสำรวจ ไม่นับจักรยานยนต์ · ถนนที่ผ่านแยกนับรถที่เข้าแยกจากทั้งสองด้าน',
        'levels': [{'id': 0, 'max': LEVELS[0] - 1}, *({'id': k + 1, 'min': a, 'max': b - 1} for k, (a, b) in enumerate(zip(LEVELS, LEVELS[1:]))), {'id': len(LEVELS), 'min': LEVELS[-1]}], 'range': RANGE,
        'tie': {'withinM': TIE_M, 'rule': 'ชื่อถนนในตารางตรงกับชื่อของแนวในแผนที่ กทม. และแนวผ่านในระยะ 40 เมตรจากจุดสำรวจ', 'spellings': len(SPELLINGS),
                'medianM': round(float(np.median([x['m'] for c in on.values() for x in c]))), 'roadCounts': len({(x['survey'], k) for c in on.values() for x in c for k in x['roads']})},
        'counts': {'surveys': len(slim), 'roadCounts': sum(len(r['approaches']) for r in slim), 'places': len(pins),
                   # lines: records of the BMA map · stretches: roads on the ground, each once · loose: stretches no record speaks of
                   'works': {'lines': records_on(works_all), 'counted': records_on(i for i in works_all if i in value), 'estimated': records_on(guess), 'none': records_on(i for i in works_todo if i not in guess),
                             'stretches': {'counted': sum(i in value for i in works_all), 'estimated': len(guess), 'none': sum(i not in guess for i in works_todo)},
                             'loose': {'counted': sum(i in value for i in loose), 'none': sum(i not in value for i in loose)}},
                   'district': {'lines': records_on(dist_all), 'counted': records_on(i for i in dist_all if i in value), 'none': records_on(i for i in dist_all if i not in value)},
                   'atEnd': sum(end.values()), 'bridges': sum(bool(b['ids']) for b in bridges)},
        'stretch': {'overM': STRETCH_M, 'looseUnderM': LOOSE_M, 'drawings': len(drawn_cut), 'records': sum(map(len, drawn_cut)), 'sameDrawing': {'drawings': len(shared), 'records': sum(map(len, shared))},
                    'home': dict(city.homes), 'homeTest': {'records': city.agree[0], 'same': city.agree[1]}, 'loose': {'lines': len(loose), 'km': km(loose)}, 'fragments': {'pieces': len(left_out), 'm': round(sum(left_out))}, 'ringM': RING_M,
                    'rule': 'หนึ่งยอดใช้กับถนนช่วงที่ต่อกันเท่านั้น (ช่องว่างไม่เกิน 100 เมตร) และแต่ละระเบียนของแผนที่ กทม. วาดบนช่วงที่ตรงกับถนนต้นทาง–ปลายทางหรือเขตของระเบียน'},
        # kilometres of road, each stretch once however many records of the map stand on it
        'km': {'works': {'counted': km([i for i in works_all if i in value]), 'estimated': km(guess), 'none': km([i for i in works_todo if i not in guess])},
               'district': {'counted': km([i for i in dist_all if i in value]), 'none': km([i for i in dist_all if i not in value])}},
        'basis': {'model': f'ยอดสำรวจบนถนน {len(value):,} ช่วงของแผนที่ กทม.', 'width': 'แผนที่ กทม. ไม่มีความกว้างของถนนนี้ ซึ่งเป็นข้อมูลหลักที่ใช้ประมาณ',
                  'loose': 'ช่วงนี้ไม่มีจุดสำรวจ และแผนที่ กทม. ไม่มีระเบียนที่บอกความกว้างของช่วงนี้ จึงประมาณไม่ได้',
                  'district': f"ถนนและซอยที่สำนักงานเขตดูแล: มียอดสำรวจ {records_on(i for i in dist_all if i in value):,} จาก {records_on(dist_all):,} แนว และค่าประมาณยังไม่ผ่านเกณฑ์กับถนนกลุ่มนี้"},
        'notes': {'away': 'สจส. นับเฉพาะรถที่เข้าแยก แต่ถนนช่วงนี้เดินรถทางเดียวออกจากแยก (ตาม OpenStreetMap) จึงยังไม่มียอดของถนนนี้',
                  'frontage': 'จุดสำรวจอยู่บนทางขนาน และตารางไม่บอกว่านับช่องทางใด ยอดนี้จึงอาจไม่รวมทางหลัก'},
        'around': {'road': 'ถนนสายเดียวกันมียอดสำรวจที่แนวอื่น', 'meets': 'ไม่มียอดบนถนนสายนี้ แต่บรรจบถนนที่มียอดสำรวจ', 'alone': 'ไม่บรรจบถนนที่มียอดสำรวจ'},
        'gateRules': {'estimate': 'ชนะค่ากลางของถนนกว้างเท่ากัน · คลาดไม่เกิน 1 ระดับ ≥ 95% · ช่วง 80% ครอบยอดที่ซ่อนไว้ 77–83% · อย่างน้อย 30 แนวต่อกลุ่ม · อ่านผลถ่วงตามกลุ่มของแนวที่ยังไม่มียอด'},
        'gates': gates, 'publish': {'works': gates['works']['pass'], 'district': gates['district']['pass']}, 'groups': groups,
        'tests': {**tests, 'repeat': repeat, 'along': along, 'shown': shown_test, 'atEnd': at_end, 'midBlock': mid_block, 'againstDoh': against_doh, 'crossing': crossing_test, 'sameName': same_name_test},
        'bridgeSource': {'title': 'ปริมาณการจราจรบริเวณสะพานข้ามแม่น้ำ', 'file': files['bridges']['file'], 'url': files['bridges']['url'], 'sha256': files['bridges']['sha256'], 'period': f"สำรวจ {len(bridges)} สะพาน ม.ค. 2564 – มี.ค. 2569 · รวมสองทิศทาง"},
        'books': [{k: b[k] for k in ('year', 'title', 'url', 'sha256', 'pages')} for b in book['books']], 'bookNote': book['note'],
        'gradeSource': {'title': book['grade']['title'], 'note': 'ยอดที่ทางแยกไม่รวมรถบนสะพานข้ามแยกและในอุโมงค์ (หมายเหตุของ สจส. ในหนังสือสถิติจราจร ปี 2568 หน้า 124)'},
        'tenYearSource': {'title': book['tenYear']['title'], 'unit': 'คัน/12 ชม.', 'rows': len(ten), 'onLines': sum(bool(r[3]) for r in ten), 'sameAsSurveys': late[True], 'differs': late[False]}, 'change': change,
        'model': {'kind': 'ค่ากึ่งกลาง (log) ของ HistGradientBoostingRegressor กับค่ากลางของถนนกว้างเท่ากัน', 'seed': SEED, 'libraries': {'python': sys.version.split()[0], 'numpy': np.__version__, 'scikit-learn': sklearn.__version__}},
        'inputs': [{'file': n, 'sha256': sha256(data / n)} for n in ('road.json', 'lines-bma.json', 'lines-doh.json', 'lines-drr.json')] + [{'file': 'scripts/bma-statbook.json', 'sha256': sha256(here / 'bma-statbook.json')}],
        'checks': check.done}
    traffic = {'meta': meta, 'counted': {'fields': ['id', 'v', 'date', 'survey', 'end', 'spots', 'place', 'cells', 'history'], 'rows': counted}, 'bridges': bridges,
               'surveys': {**{k: survey_of[k]['name'] for k in sorted({x['survey'] for c in on.values() for x in c} | {h[0] for b in bridges for h in b['history'] if not h[0].startswith('bridge-')})},
                           'bridge-2564': 'ไฟล์สะพานข้ามแม่น้ำ 2564', 'bridge-2567': 'ไฟล์สะพานข้ามแม่น้ำ 2567'},
               # pieces: which parts of the record's row in lines-bma.json make the stretch (of: the record whose drawing it is, for a stretch without a record)
               'stretches': {'fields': ['id', 'of', 'pieces', 'c', 'km', 'n'], 'rows': cuts}, 'grade': grade, 'tenYear': {'years': years, 'fields': ['road', 'junction', 'place', 'lines', 'values', 'surveys'], 'rows': ten},
               'filled': {'fields': ['id', 'tier', 'level', 'low', 'high', 'around', 'group', 'basis'], 'rows': filled}}
    # a remark on a line, in words of meta.notes: why it has no count, or what its count may leave out
    wide = {(x['survey'], x['line']) for x in review['frontage']}
    notes = [[x['line'], 'away', x['survey']] for x in review['away'] if x['line'] not in {r[0] for r in counted}] + [[r[0], 'frontage', ''] for r in counted if (r[3], r[0]) in wide]
    traffic['notes'] = {'fields': ['id', 'note', 'survey'], 'rows': notes}
    check({n[0] for n in notes} == {x['line'] for k in ('away', 'frontage') for x in review[k]}, 'every remark stands on its line')
    if check.bad:
        sys.exit(f'{len(check.bad)} checks failed')
    plain = lambda v: v.item() if isinstance(v, np.generic) else sys.exit(f'not JSON: {type(v)}')
    dump = lambda p, d: Path(p).write_text(json.dumps(d, ensure_ascii=False, separators=(',', ':'), default=plain) + '\n', encoding='utf-8')
    dump(out_dir / 'bma-intersections.json', junctions)
    dump(out_dir / 'bma-traffic.json', traffic)
    print(json.dumps({'counts': meta['counts'], 'km': meta['km'], 'tie': meta['tie'], 'located': dict(located), 'held': dict(held)}, ensure_ascii=False, indent=1))
    print(json.dumps({'tests': meta['tests'], 'gates': gates, 'groups': groups}, ensure_ascii=False))
    for n in ('bma-intersections.json', 'bma-traffic.json'):
        print(n, (out_dir / n).stat().st_size, sha256(out_dir / n))


if __name__ == '__main__':
    main()
