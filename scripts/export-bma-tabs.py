#!/usr/bin/env python3
"""The research-master tabs of Bangkok's traffic counts (0.9.0), written from the published files and nothing else.

    python3 -I scripts/export-bma-tabs.py --data data --out tabs.xlsx

34_BMA_ROAD_COUNTS     one row per road line or bridge that has a value on the page, and per main city road without one; the
                       records of one stretch of road share its value, its stretch_id and its kilometres (0.9.7: count each once)
35_BMA_TEN_YEARS       one row per road and junction of the yearly book, 2559–2568
36_BMA_BRIDGES_TUNNELS one row per count of a river bridge, a flyover or a tunnel
32_ROWS                the tests of the Bangkok estimates in the columns of 32_TRAFFIC_ESTIMATE_TESTS, to go under it

The surveys themselves stay in data/bma-intersections.json (the master is close to the size that can still be exported and
checked). Numbers are the files' own; nothing is typed by hand. A cell without a value is empty, never 0.
"""
import argparse
import json
import math
from pathlib import Path

from openpyxl import Workbook
from openpyxl.styles import Font

ap = argparse.ArgumentParser()
ap.add_argument('--data', default='data')
ap.add_argument('--out', required=True)
a = ap.parse_args()
data = Path(a.data)
load = lambda n: json.load(open(data / n, encoding='utf-8'))
T, J, R = load('bma-traffic.json'), load('bma-intersections.json'), load('road.json')
m = T['meta']
table = lambda t: [dict(zip(t['fields'], r)) for r in t['rows']]
S = R['sections']
at = {f: i for i, f in enumerate(S['fields'])}


def look(r, f):
    """One field of a road record: rows leave out their empty tail, and repeated words stand in a dictionary."""
    v = r[at[f]] if at[f] < len(r) else None
    return S['dict'][f][v] if v is not None and f in S['dict'] else v


sections = {r[at['id']]: r for r in S['rows']}
row_of = {r[at['id']]: i for i, r in enumerate(S['rows'])}
lines = {i: parts for k in ('bma', 'drr') for i, parts in load(f'lines-{k}.json')['rows']}
cut = {r['id']: r for r in table(T['stretches'])}               # records drawn on one stretch of their drawing, and stretches without a record


def metres(encoded):
    """The length of a drawn piece, on the plane of the build (scripts/build-bma-counts.py)."""
    kx, ky, out, i, la, lo = 111320 * math.cos(math.radians(13.75)), 110574, [], 0, 0, 0
    while i < len(encoded):
        v = []
        for _ in range(2):
            shift = r = 0
            while True:
                b = ord(encoded[i]) - 63
                i += 1
                r |= (b & 31) << shift
                shift += 5
                if b < 32:
                    break
            v.append(~(r >> 1) if r & 1 else r >> 1)
        la, lo = la + v[0], lo + v[1]
        out.append((lo / 1e5 * kx, la / 1e5 * ky))
    return sum(math.dist(a, b) for a, b in zip(out, out[1:]))


def drawn(i):
    """The pieces a line is drawn with: all of its record's, or those of its own stretch."""
    x = cut.get(i)
    whole = lines[row_of[x['of'] or i] if x else row_of[i]]
    return tuple(whole[k] for k in x['pieces']) if x else tuple(whole)


stretch_id = {}                                                  # one stretch of road → the first line drawn on it


def stretch(i):
    """[stretch_id, km] of a line: the records of one stretch share both."""
    p = drawn(i)
    return [stretch_id.setdefault(p, i), round(sum(map(metres, p)) / 1000, 3)]
surveys = {r['id']: r for r in J['rows']}
thai = lambda iso: int(iso[:4]) + 543 if iso else None
wb = Workbook()
wb.remove(wb.active)


def tab(name, head, rows):
    ws = wb.create_sheet(name)
    ws.append(head)
    for r in rows:
        ws.append([None if v == '' else v for v in r])
    for c in ws[1]:
        c.font = Font(bold=True)
    ws.freeze_panes = 'A2'
    print(name, ws.max_row, 'rows', ws.max_column, 'columns')


def place_name(k):
    return T['surveys'].get(k) or surveys[k]['name']


# 34 · the value of every line
LEVEL = ['น้อยกว่า 1,000', '1,000–2,999', '3,000–9,999', '10,000–29,999', '30,000 ขึ้นไป']
head = ['road_observation_id', 'road_name', 'keeper_unit', 'district', 'value_kind', 'vehicles_12h', 'lower_bound', 'survey_date', 'survey_year_be', 'counted_at', 'survey_id', 'places_on_line',
        'counts_on_line', 'lowest_count', 'highest_count', 'level_band_vehicles_12h', 'range80_low', 'range80_high', 'what_the_estimate_leans_on', 'test_same_level_pct', 'test_within_1_level_pct',
        'no_value_reason', 'evidence_label', 'stretch_id', 'stretch_km']
rows = []
info = lambda i: (lambda r: [look(r, 'n'), look(r, 'u'), 'ช่วงที่ไม่มีระเบียน' if '~' in i else look(r, 'bd')])(sections[i.split('~')[0]])
for c in table(T['counted']):
    same = [h[2] for h in c['history'] if h[3] == c['end']]
    rows.append([c['id'], *info(c['id']), 'ยอดนับ', c['v'], 'ใช่' if c['end'] else '', c['date'], thai(c['date']), place_name(c['survey']), c['survey'], c['spots'], len(same), min(same), max(same),
                 '', '', '', '', '', '', '', 'Observed fact', *stretch(c['id'])])
for b in T['bridges']:
    for i in b['ids'] or ['']:
        v = [h[2] for h in b['history']]
        rows.append([i or b['name'], b['name'], 'กรมทางหลวงชนบท', '', 'ยอดนับ', b['v'], '', b['date'], thai(b['date']), b['name'], b['survey'] if not b['survey'].startswith('bridge-') else '', 1, len(v), min(v), max(v),
                     '', '', '', '', '', '', '' if i else 'สะพานนี้ไม่มีแนวบนแผนที่ของหน้า ยอดอยู่ในกราฟและรายการ', 'Observed fact', *(stretch(i) if i else ['', ''])])
for f in table(T['filled']):
    g = m['groups'][f['group']] if f['tier'] == 3 else None
    rows.append([f['id'], *info(f['id']), 'ประมาณการ' if g else 'ยังไม่มีค่า', '', '', '', '', '', '', '', '', '', '', LEVEL[f['level']] if g else '', f['low'] if g else '', f['high'] if g else '',
                 m['around'].get(f['around'], '') if g else '', g['sameLevelPct'] if g else '', g['within1LevelPct'] if g else '', '' if g else m['basis'][f['basis']], 'Inference' if g else '', *stretch(f['id'])])
tab('34_BMA_ROAD_COUNTS', head, rows)
km = {k: round(sum({r[23]: r[24] for r in rows if r[4] == k and r[2] == 'สำนักการโยธา'}.values()), 1) for k in ('ยอดนับ', 'ประมาณการ', 'ยังไม่มีค่า')}
print('main roads, km of road once per stretch', km, 'the page says', m['km']['works'])

file_of = lambda i: next((f['file'] for f in J['meta']['files'] if i.startswith(f['month'].replace('-', ''))), None) or next(f['file'] for f in J['meta']['yearly'] if i.startswith(str(f['year'] - 543)))

# 35 · ten years
c = m['change']


def median(v):
    v = sorted(v)
    n = len(v)
    return (v[n // 2] if n % 2 else (v[n // 2 - 1] + v[n // 2]) / 2) if v else None


rows = []
for r in table(T['tenYear']):
    span = lambda s: [v for y, v in zip(T['tenYear']['years'], r['values']) if v and s[0] <= y <= s[1]]
    a_, b_ = span(c['from']), span(c['to'])
    before, after = median(a_), median(b_)
    unclear = any(s and max(s) > c['unclearOver'] * min(s) for s in (a_, b_))          # counts of one span too far apart (0.9.1)
    pct = round(100 * (after / before - 1), 1) if before and after and not unclear else None
    word = 'ยังบอกไม่ได้' if before and after and unclear else '' if pct is None else 'มากขึ้น' if after / before > 1 + c['noisePct'] / 100 else 'น้อยลง' if after / before < 1 / (1 + c['noisePct'] / 100) else 'ใกล้เคียงเดิม'
    rows.append([r['road'], r['junction'], *r['values'], pct, word, r['place'], ' '.join(r['lines']), ' '.join(f'{y}:{s}' for y, s in r['surveys'].items())])
tab('35_BMA_TEN_YEARS', ['road_name', 'junction_name', *[f'vehicles_12h_{y}' for y in T['tenYear']['years']], 'change_pct_2566_2568_vs_2559_2562', 'change_group', 'place_id', 'road_lines', 'survey_ids'], rows)

# 36 · bridges, flyovers, tunnels
rows = []
source = lambda k: {'bridge-2564': 'BridgeJan2021.pdf', 'bridge-2567': 'Bridge67.xlsx', 'book-2566': 'หนังสือสถิติจราจร ปี 2566', 'book-2567': 'หนังสือสถิติจราจร ปี 2567'}.get(k) or file_of(k)
for b in T['bridges']:
    rows += [['สะพานข้ามแม่น้ำ รวมสองทิศทาง', b['name'], '', h[1], thai(h[1]), h[2], source(h[0]), ' '.join(b['ids'])] for h in b['history']]
for g in T['grade']:
    kind = 'อุโมงค์ลอดทางแยก' if g['name'].startswith('อุโมงค์') else 'สะพานข้ามแยก'
    rows += [[kind, g['name'], g['road'], h[0], thai(h[0]), h[1], source(h[2]), ' '.join(g['places'])] for h in g['history']]
tab('36_BMA_BRIDGES_TUNNELS', ['structure_type', 'structure_name', 'road_name', 'survey_date', 'survey_year_be', 'vehicles_12h', 'source_file', 'road_line_or_place_id'], rows)

# 32 · the tests, in the columns of the tab that already holds the others
rows, n = [], 107                     # the tab ends at ET-106
rule = m['gateRules']['estimate']
NAME = {'works': 'ถนนสายหลักของ กทม. (สำนักการโยธา)', 'district': 'ถนนและซอยของสำนักงานเขต กทม.'}
for k in ('works', 'district'):
    t, g = m['tests'][k], m['gates'][k]
    rows.append([f'ET-{n}', 3, 'คัน/12 ชม. ของวันสำรวจ ไม่นับจักรยานยนต์', 'กรุงเทพมหานคร', NAME[k], f"ซ่อนยอดสำรวจ {t['splits']} รอบ แล้วอ่านผลถ่วงตามแนวที่ยังไม่มียอด (หนึ่งแนว = ถนนหนึ่งช่วงที่ต่อกัน)", t['linesWithNoCount'], t['model']['medianAbsErrorPct'],
                 t['model']['within2xPct'], t['model']['sameLevelPct'], t['model']['within1LevelPct'], t['rangeHoldsPct'], t['rangeMedianWidthX'], 'ค่ากลางของถนนกว้างเท่ากัน', t['classMedian']['medianAbsErrorPct'],
                 t['classMedian']['within2xPct'], t['classMedian']['sameLevelPct'], t['classMedian']['within1LevelPct'], rule, 'ผ่าน' if g['pass'] else 'ไม่ผ่าน',
                 f"แนวที่มียอด {t['counted']:,}" + ('' if g['pass'] else ' · จึงยังไม่ประมาณถนนกลุ่มนี้')])
    n += 1
AROUND = {'works|road': 'ถนนสายเดียวกันมียอดที่แนวอื่น', 'works|narrow': 'ไม่มียอดบนถนนสายนี้ · ถนนแคบ', 'works|wide': 'ไม่มียอดบนถนนสายนี้ · ถนนกว้าง', 'district|meets': 'บรรจบถนนที่มียอด', 'district|alone': 'ไม่บรรจบถนนที่มียอด'}
for g in m['groups']:
    k = g['key'].split('|', 1)[1]
    rows.append([f'ET-{n}', 3, 'คัน/12 ชม. ของวันสำรวจ ไม่นับจักรยานยนต์', 'กรุงเทพมหานคร', f"{NAME[k.split('|')[0]]} · {AROUND[k]}", 'ผลของกลุ่มย่อยจากการซ่อนยอดชุดเดียวกัน', g['lines'], '', '', g['sameLevelPct'], g['within1LevelPct'],
                 '', '', '', '', '', '', '', '', '', ''])
    n += 1
x = m['tests']
for what, lines, err, same, one, note in [
        ('นับที่จุดเดิมคนละวัน', x['repeat']['pairs'], x['repeat']['medianDifferencePct'], x['repeat']['sameLevelPct'], x['repeat']['within1LevelPct'], 'ความต่างปกติของการสำรวจหนึ่งวัน'),
        ('นับที่จุดอื่นบนแนวเดียวกัน', x['along']['pairs'], x['along']['medianDifferencePct'], x['along']['sameLevelPct'], x['along']['within1LevelPct'], 'ยอดหนึ่งจุดแทนทั้งแนวได้แค่ไหน')]:
    rows.append([f'ET-{n}', 1, 'คัน/12 ชม. ของวันสำรวจ ไม่นับจักรยานยนต์', 'กรุงเทพมหานคร', what, 'เทียบยอดนับกับยอดนับ (คู่)', lines, err, '', same, one, '', '', '', '', '', '', '', '', '', note])
    n += 1
tab('32_ROWS', ['test_id', 'tier', 'measure', 'agency', 'group', 'what_was_tried', 'lines', 'median_abs_error_pct', 'within_2x_pct', 'same_level_pct', 'within_1_level_pct', 'range80_holds_pct', 'range80_median_width_x',
                'baseline', 'baseline_median_abs_error_pct', 'baseline_within_2x_pct', 'baseline_same_level_pct', 'baseline_within_1_level_pct', 'gate_rule', 'gate_result', 'note'], rows)
wb.save(a.out)
