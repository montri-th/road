#!/usr/bin/env python3
"""Write the research master's tabs of the filled-in traffic layer from the published files.

    python3 -I scripts/export-estimates-tabs.py --data data --out <estimates-tabs.xlsx>

The research master keeps what the page shows (owner 2026-12-25: bring the Google Sheet into line with the demo). Three tabs, values only,
one header row each, written from data/estimates.json, data/road.json and scripts/drr-earlier-tables.json — never typed:

  31_TRAFFIC_ESTIMATES    one row per DOH or DRR line with no count of the series year: its tier, level, carried count or
                          range, what the estimate leans on, the test of its own group, and why a line has no value
  32_TRAFFIC_ESTIMATE_TESTS  every test the build ran and every gate, with the numbers the page and DATA_METHOD §17 quote
  33_DRR_EARLIER_TABLES   what the DRR's earlier tables say about the routes with no count in its FY2570 table

A cell is a number or a text; an empty cell is “no value” (never 0). No link to a private file is written.
"""
import argparse
import json
from pathlib import Path

from openpyxl import Workbook

TIER_TH = {0: 'ยังไม่ประมาณ', 2: 'ยอดนับปีก่อนหน้า (ตัวเลข + ปี)', 3: 'ประมาณการ (ระดับ + ช่วง 80%)'}
EVIDENCE = {0: '', 2: 'Observed fact — ยอดนับของแหล่งในปีที่ระบุ ไม่ใช่ปีของชุด', 3: 'Inference — ประมาณการของผู้จัดทำ ทดสอบโดยซ่อนยอดจริง ไม่ใช่ยอดนับ'}


def level_band(levels, i):
    if i is None:
        return None
    b = levels[i]
    if b.get('min') is None:
        return f"น้อยกว่า {b['max'] + 1:,}"
    if b.get('max') is None:
        return f"{b['min']:,} ขึ้นไป"
    return f"{b['min']:,}–{b['max']:,}"


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--data', required=True)
    ap.add_argument('--out', required=True)
    args = ap.parse_args()
    data = Path(args.data)
    here = Path(__file__).resolve().parent
    est = json.load(open(data / 'estimates.json', encoding='utf-8'))
    road = json.load(open(data / 'road.json', encoding='utf-8'))
    drr = json.load(open(here / 'drr-earlier-tables.json', encoding='utf-8'))
    m = est['meta']
    S = road['sections']
    RF = {f: i for i, f in enumerate(S['fields'])}
    rec = {r[0]: r for r in S['rows']}
    get = lambda r, f: r[RF[f]] if RF[f] < len(r) else None
    F = {f: i for i, f in enumerate(est['sections']['fields'])}
    levels = m['levels']
    wb = Workbook()

    # ---- 31_TRAFFIC_ESTIMATES
    ws = wb.active
    ws.title = '31_TRAFFIC_ESTIMATES'
    ws.append(['road_observation_id', 'agency', 'route_code', 'section_code', 'road_name', 'length_km_source', 'province_code',
               'traffic_tier', 'tier_meaning', 'level_index', 'level_band_vehicles_per_day', 'carried_count_vehicles_per_day', 'carried_count_year',
               'carried_count_km_point', 'range80_low', 'range80_high', 'motorcycle_level_band', 'motorcycle_range80_low', 'motorcycle_range80_high',
               'basis', 'what_the_estimate_leans_on', 'test_group', 'test_group_lines', 'test_same_level_pct', 'test_within_1_level_pct',
               'same_section_other_piece_id', 'same_section_other_piece_count', 'same_section_other_piece_km_point',
               'drr_earlier_table_fiscal_year', 'drr_earlier_table_value', 'drr_earlier_table_kind', 'no_value_reason',
               'definition', 'dataset', 'source', 'computed_on', 'boundary', 'evidence_label'])
    for x in est['sections']['rows']:
        r = rec[x[F['id']]]
        kind = 'doh' if x[F['id']].startswith('ROADOBS:DOH:') else 'drr'
        tier = x[F['tier']]
        g = m['groups']['vehicles'][x[F['group']]] if x[F['group']] is not None else None
        mc_on = tier == 3 and m['publish']['tier3']['motorcycles'][kind]
        ws.append([
            x[F['id']], 'กรมทางหลวง' if kind == 'doh' else 'กรมทางหลวงชนบท', get(r, 'r'), get(r, 's') if kind == 'doh' else None, get(r, 'n'), get(r, 'km'), get(r, 'p'),
            tier, TIER_TH[tier], x[F['level']], level_band(levels, x[F['level']]), x[F['value']], x[F['year']], x[F['kmPoint']],
            x[F['low']], x[F['high']], level_band(levels, x[F['mcLevel']]) if mc_on else None, x[F['mcLow']] if mc_on else None, x[F['mcHigh']] if mc_on else None,
            m['basis'].get(x[F['basis']]) if tier != 0 else None, m['around'].get(x[F['around']]) if x[F['around']] else None,
            g['key'] if g else None, g['lines'] if g else None, g['sameLevelPct'] if g else None, g['within1LevelPct'] if g else None,
            x[F['nearId']], x[F['nearValue']], x[F['nearKmPoint']], x[F['prevYear']], x[F['prevValue']],
            {'class': 'ตารางแยกประเภทรถ', 'sum': 'ตารางยอดรวม'}.get(x[F['prevTable']]) if x[F['prevTable']] else None,
            m['basis'].get(x[F['basis']]) if tier == 0 else None,
            None if tier == 0 else ('ยอด “รวม” ของ ทล. ตามตาราง คัน/วัน' if tier == 2 else 'รถ 4 ล้อขึ้นไป คัน/วัน · จักรยานยนต์แยก'),
            None if tier == 0 else (f"ปริมาณจราจรบนทางหลวง {x[F['year']]}" if tier == 2 else 'CityMETER Road · ชั้นค่าที่เติม (data/estimates.json)'),
            None if tier == 0 else ('กรมทางหลวง' if tier == 2 else f"แบบจำลองจากยอดนับของ ทล. ปี {m['series']['doh']} และ ทช. ปีงบ {m['series']['drr']}"),
            None if tier == 0 else m['built'],
            None if tier == 0 else ('จุดสำรวจบนช่วงนี้' if tier == 2 else 'แนวของระเบียนนี้'),
            EVIDENCE[tier] or None])

    # ---- 32_TRAFFIC_ESTIMATE_TESTS
    ws = wb.create_sheet('32_TRAFFIC_ESTIMATE_TESTS')
    ws.append(['test_id', 'tier', 'measure', 'agency', 'group', 'what_was_tried', 'lines', 'median_abs_error_pct', 'within_2x_pct', 'same_level_pct',
               'within_1_level_pct', 'range80_holds_pct', 'range80_median_width_x', 'baseline', 'baseline_median_abs_error_pct', 'baseline_within_2x_pct',
               'baseline_same_level_pct', 'baseline_within_1_level_pct', 'gate_rule', 'gate_result', 'note'])
    n = [0]

    def add(tier, measure, agency, group, what, mm, rng=None, width=None, base_name=None, base=None, rule=None, result=None, note=None):
        n[0] += 1
        base = base or {}
        ws.append([f'ET-{n[0]:03d}', tier, measure, agency, group, what, mm.get('n') or mm.get('lines'), mm.get('medianAbsErrorPct'), mm.get('within2xPct'),
                   mm.get('sameLevelPct'), mm.get('within1LevelPct'), rng, width, base_name, base.get('medianAbsErrorPct'), base.get('within2xPct'),
                   base.get('sameLevelPct'), base.get('within1LevelPct'), rule, result, note])

    T = m['tests']
    AG = {'doh': 'กรมทางหลวง', 'drr': 'กรมทางหลวงชนบท'}
    MEASURE = {'vehicles': 'รถ 4 ล้อขึ้นไป', 'motorcycles': 'จักรยานยนต์'}
    ok = lambda b: 'ผ่าน' if b else 'ไม่ผ่าน'
    g2 = m['gates']['tier2']
    bar = g2['modelToBeat']
    for y, t in g2['year'].items():
        add(2, 'ยอด “รวม” ของ ทล.', AG['doh'], f'ตารางปี {y}', f"ยกยอดของตารางปี {y} มาเทียบยอดปี {m['series']['doh']} ของช่วงเดียวกัน", t,
            base_name='แบบจำลองขั้น 3 (ทล.)', base=bar, rule=m['gateRules']['tier2'], result=ok(t['pass']))
    add(2, 'ยอด “รวม” ของ ทล.', AG['doh'], 'อีกช่วงของตอนควบคุมเดียวกัน', f"ใช้ยอดปี {m['series']['doh']} ของอีกช่วงในตอนควบคุมเดียวกัน", g2['section'],
        base_name='แบบจำลองขั้น 3 (ทล.)', base=bar, rule=m['gateRules']['tier2'], result=ok(g2['section']['pass']),
        note=f"เข้าข่าย {m['tier2Candidates'].get('section', 0)} ช่วง ไม่ผ่านเกณฑ์ จึงอยู่ขั้น 3 และแสดงยอดของอีกช่วงเป็นข้อมูลประกอบ")
    for target in ('vehicles', 'motorcycles'):
        H = T['tier3'][target]['hidden']
        for key, v in H.items():
            scheme, kind, *rest = key.split('|')
            add(3, MEASURE[target], AG[kind], key, 'ซ่อนทีละตอน (สาย ทช. ซ่อนทั้งสาย)' if scheme == 'random' else 'ซ่อนทั้งถนน', v['model'],
                rng=v.get('rangeHoldsPct'), width=v.get('rangeMedianWidthX'), base_name='ค่ากลางของชั้นถนน', base=v['classMedian'])
        for kind, w in T['tier3'][target]['forTheLinesWithNoCount'].items():
            g = m['gates'][f'tier3.{target}.{kind}']
            add(3, MEASURE[target], AG[kind], 'เส้นที่เติมจริง (ถ่วงตามกลุ่ม)', 'อ่านผลตามสิ่งที่เส้นที่ขาดมีรอบตัวและความยาว', {**w['model'], 'lines': w['lines']},
                rng=w['rangeHoldsPct'], width=w['rangeMedianWidthX'], base_name='ค่ากลางของชั้นถนน', base=w['classMedian'], rule=m['gateRules']['tier3'], result=ok(g['pass']),
                note=f"คลาดไม่เกิน 1 ระดับก่อนปัด {w['within1LevelUnrounded']}% · " + ' · '.join(f"{a}: {x['lines']} เส้น อ่านจาก {x['readFrom']}" for a, x in w['mix'].items()))
        for key, label in (('againstCountsOfEarlierYears', 'เทียบกับยอดปีก่อนหน้าของช่วงในขั้น 2 (แบบจำลองไม่เคยเห็น)'),
                           ('againstCountsOfTheSameSection', 'เทียบกับยอดของอีกช่วงในตอนควบคุมเดียวกัน'),
                           ('againstEarlierDrrTables', 'เทียบกับค่าที่ ทช. เคยเผยแพร่ (ไม่ใช่การทดสอบ: ค่าเหล่านี้ไม่ใช่ยอดนับ)')):
            if key in T['tier3'][target]:
                v = T['tier3'][target][key]
                add(3, MEASURE[target], AG['drr'] if 'Drr' in key else AG['doh'], key, label, v, rng=v.get('rangeHoldsPct'))
    for key, v in T['tier4']['amongCountedRoads'].items():
        add(4, MEASURE['vehicles'], 'ทล. และ ทช.', f'ในหมู่ถนนที่มียอดนับ · {key}', 'ซ่อนทั้งถนนแล้วประมาณกลับ ด้วยตัวแปรที่ถนนใน OSM มี', v)
    for key, v in T['tier4']['ifAWholeLevelIsUnseen'].items():
        add(4, MEASURE['vehicles'], 'ทล. และ ทช.', f'ซ่อนทั้งชั้นถนน {key}', 'เรียนจากชั้นอื่นแล้วประมาณชั้นนี้', v,
            note=f"ค่าประมาณสูงกว่ายอดจริงค่ากลาง {v['medianEstimateOverCount']} เท่า")
    add(4, MEASURE['vehicles'], 'ถนนใน OSM ระดับ C1–C5', 'เกณฑ์เปิดเป็นค่าเริ่มต้น', 'จุดนับของถนนกลุ่มนี้เอง', {'lines': T['tier4']['roads']['ways']},
        rule=m['gateRules']['tier4'], result=ok(m['gates']['tier4']['pass']),
        note=f"มีจุดนับของถนนกลุ่มนี้ {m['gates']['tier4']['countedRoadsOfItsOwnGroup']} จุด · ระดับตามชั้นถนน C1–C5: " + ' · '.join(f'{c} {v}' for c, v in T['tier4']['roads']['byClassAndLevel'].items()))
    for row in drr['lagTest']['rows']:
        add('ทช. ตารางก่อนหน้า', 'sum_AADT รวมจักรยานยนต์', AG['drr'], row[0], 'ค่าของตารางก่อนหน้าเทียบตารางปีงบ 2570 ของสายเดียวกัน',
            {'n': row[1], 'medianAbsErrorPct': row[3], 'within2xPct': row[4], 'sameLevelPct': row[5], 'within1LevelPct': row[6]}, note=f'ค่าเหมือนกันทุกหลัก {row[2]} สาย')

    # ---- 33_DRR_EARLIER_TABLES
    ws = wb.create_sheet('33_DRR_EARLIER_TABLES')
    ws.append(['route_code', 'table_fiscal_year', 'total_vehicles_per_day', 'motorcycles_per_day', 'table_kind', 'flag', 'shown_on_page', 'lines_on_page', 'note'])
    shown = {}
    for x in est['sections']['rows']:
        if x[F['prevYear']] is not None:
            code = get(rec[x[F['id']]], 'r')
            shown[code] = shown.get(code, 0) + 1
    for code, year, total, mc, kind, flag in drr['rows']:
        ws.append([code, year, total, mc, 'ตารางแยกประเภทรถ' if kind == 'class' else 'ตารางยอดรวม', 'ค่า 12 ประเภทเหมือนสายอื่นในตารางเดียวกัน' if flag == 'dup' else None,
                   'แสดงเป็นค่าที่ ทช. เคยเผยแพร่' if code in shown else 'ไม่แสดง', shown.get(code),
                   None if code in shown else (f"ตารางเก่ากว่าปีงบ {m['drrEarlier']['minYear']}" if year < m['drrEarlier']['minYear'] else 'ไม่มีแนวของรหัสนี้ที่ได้ค่าประมาณ')])
    wb.save(args.out)
    print('wrote', args.out, {s.title: s.max_row for s in wb.worksheets})


if __name__ == '__main__':
    main()
