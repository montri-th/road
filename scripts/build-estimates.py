#!/usr/bin/env python3
"""Build data/estimates.json — the filled-in traffic layer of CityMETER · Road (0.8.0).

    python3 -I scripts/build-estimates.py --data data --doh-history <doh_aadt_2560_2567.csv>

Owner, 2026-12-25 (VERBATIM): “พี่ช่วยเสนอแนวทางในการคาดการณ์ปริมาณจราจร ในเส้นถนนที่เรายังไม่มีข้อมูลจราจรตอนนี้ ให้ครบถ้วนทุกเส้นได้อย่างไร”
and, on the proposal, “ปรับปรุงตามที่พี่เสนอ update google sheet ให้ตรงกัน แล้ว publish”.

The page keeps every observed count as it is. This file adds, for the DOH and DRR lines that have none, the best value
the evidence allows, on a ladder — and says which rung each value stands on:

  tier 2  a count that is not this line's count of the series year, kept as a number with its year. Two kinds are
          tried on lines that do have a count: the line's own survey point in an earlier DOH table (2560–2567), and the
          2568 count of another piece of the same control section. A kind stays in tier 2 only when it lands within
          twice the real count and on the same level more often than the model of tier 3 does (and within one level at
          least 95% of the time). On this build the earlier tables pass; the other piece of the section does not, and
          is shown as context beside the estimate.
  tier 3  an estimate for a line with no count at all: a level (one of five bands) and an 80% range, never one number,
          from a model tested by hiding counts that exist. On by default only when the gates below hold, read for the
          lines that are actually filled (what they have around them, short or long).
  tier 0  no value, with the reason: a road with an announced trial opening, construction or a toll start in or after
          the series year (road.json `status`); an elevated tollway whose whole route has no count; a DRR bridge
          (code ส.) — kinds of road the test never saw, or with no year of ordinary service yet.
  tier 4  an expected level for an OpenStreetMap road of classes C1–C5 that the page draws as context. No road of this
          group has a count, so nothing here can be tested on its own roads: experimental, off by default.

One definition for every estimate (decision 1): vehicles with four wheels or more per day — the DOH total as its table
writes it, the DRR total without motorcycles (scripts/vehicle-classes.json) — and motorcycles as a value of their own.
Estimates are levels and ranges, never one number (decision 2). Sois (OSM class C6) and the lines of the BMA map, Pattaya
City and the municipal pilot get no value: no source in hand counts a road of that kind, or gives it a class that can
be set beside the counted roads.

Inputs (read-only):
  --data          the published data folder: road.json, lines-doh.json, lines-drr.json, lines-exat.json, lines-osm.json,
                  traffic-classes.json (their SHA-256 are written into the output, and tests/estimates.test.js checks
                  that the output still belongs to the files beside it)
  --doh-history   doh_aadt_2560_2567.csv: the eight DOH traffic tables 2560–2567 in one file (data.doh.go.th, Open Data
                  Common, fetched 2026-12-24; SHA-256 checked below). Not published.
  scripts/drr-earlier-tables.json   what the DRR's earlier tables say about the routes with no count (an extract with its
                  own provenance). Shown as “the agency once published”, never as a count — see its `withdrawn` note.

Output: data/estimates.json (schema citymeter-road-estimates/1). Nothing in it is an observed count of the series year.
"""
import argparse
import csv
import hashlib
import json
import math
import re
import sys
import zlib
from collections import Counter, defaultdict
from pathlib import Path

import numpy as np
import scipy
import sklearn
from scipy.spatial import cKDTree
from sklearn.ensemble import HistGradientBoostingRegressor
from sklearn.model_selection import GroupKFold

SCHEMA = 'citymeter-road-estimates/1'
BUILT = '2026-12-25'
DOH_HISTORY_SHA256 = 'd98dd80b051716acd093d73c842848c3952efd4a42968917d94d4f026346e2e3'
LEVELS = [1000, 3000, 10000, 30000]          # five bands: <1,000 · 1,000–2,999 · 3,000–9,999 · 10,000–29,999 · ≥30,000
LAT0 = 13.0
KX = 111320.0 * math.cos(math.radians(LAT0))
KY = 110574.0
STEP_M = 50.0        # spacing of the points a line is sampled at
JOIN_M = 75.0        # an end of one line this close to another line: the two meet
DENSITY_M = 3000.0   # “road around”: length of drawn major roads within this distance of the line's midpoint
BANGKOK = (100.5018, 13.7563)
SEED = 7
RANGE = 0.80         # the range every tier-3 value states
GATE_WITHIN1 = 95.0  # tier 3 and tier 2: share within one level of the hidden count, at least
GATE_COVER = (77.0, 83.0)  # the stated 80% range must hold this share of hidden counts
MIN_GROUP = 30       # a group of hidden counts smaller than this is not read on its own
GATE_CALIBRATION = 25      # tier 4: counted roads of its own group per level before it may be on by default
SHORT_KM = 5.0       # the lines with no count are mostly short: tests and ranges read short and long lines apart
CHECKS = []


def check(ok, what):
    CHECKS.append({'check': what, 'ok': bool(ok)})
    if not ok:
        print('CHECK FAILED:', what, file=sys.stderr)
    return ok


def sha256_file(p):
    return hashlib.sha256(Path(p).read_bytes()).hexdigest()


def level_of(v):
    return int(np.searchsorted(LEVELS, v, side='right'))


def sig2(v):
    """Two significant digits: a range end is never written as if it were exact."""
    if v <= 0:
        return 0
    e = int(math.floor(math.log10(v)))
    return int(round(v / 10 ** (e - 1)) * 10 ** (e - 1)) if e >= 1 else int(round(v))


def decode(s):
    pts, i, lat, lon, n = [], 0, 0, 0, len(s)
    while i < n:
        for which in (0, 1):
            shift = result = 0
            while True:
                b = ord(s[i]) - 63
                i += 1
                result |= (b & 0x1F) << shift
                shift += 5
                if b < 0x20:
                    break
            delta = ~(result >> 1) if result & 1 else result >> 1
            if which == 0:
                lat += delta
            else:
                lon += delta
        pts.append((lat / 1e5, lon / 1e5))
    return pts


def to_xy(latlon):
    a = np.asarray(latlon, dtype=float)
    return np.column_stack([a[:, 1] * KX, a[:, 0] * KY])


def densify(xy):
    if len(xy) < 2:
        return xy, 0.0
    seg = np.diff(xy, axis=0)
    d = np.hypot(seg[:, 0], seg[:, 1])
    total = float(d.sum())
    if total == 0:
        return xy[:1], 0.0
    cum = np.concatenate([[0.0], np.cumsum(d)])
    t = np.linspace(0.0, total, max(2, int(total // STEP_M) + 2))
    return np.column_stack([np.interp(t, cum, xy[:, 0]), np.interp(t, cum, xy[:, 1])]), total


def midpoint(xy_dense):
    return xy_dense[len(xy_dense) // 2]


def chainage(text):
    m = re.match(r'^\s*(\d+)\s*\+\s*(\d+(?:\.\d+)?)\s*$', str(text or ''))
    return int(m.group(1)) + float(m.group(2)) / 1000 if m else None


def num(text):
    t = str(text or '').replace(',', '').strip()
    try:
        return float(t) if t else None
    except ValueError:
        return None


def metrics(y, p):
    y, p = np.asarray(y, float), np.asarray(p, float)
    ok = ~np.isnan(p)
    y, p = y[ok], p[ok]
    if len(y) == 0:
        return {'n': 0}
    ratio = p / y
    ly = np.array([level_of(v) for v in y])
    lp = np.array([level_of(v) for v in p])
    return {'n': int(len(y)),
            'medianAbsErrorPct': round(float(np.median(np.abs(ratio - 1))) * 100, 1),
            'within2xPct': round(float(((ratio >= 0.5) & (ratio <= 2)).mean()) * 100, 1),
            'sameLevelPct': round(float((ly == lp).mean()) * 100, 1),
            'within1LevelPct': round(float((np.abs(ly - lp) <= 1).mean()) * 100, 1),
            '_within1': float((np.abs(ly - lp) <= 1).mean()) * 100}   # unrounded, for the gate only (dropped on output)


def stable_group(text):
    return zlib.crc32(text.encode('utf-8'))


# ------------------------------------------------------------------------------------------------ load
def load(data):
    road = json.load(open(data / 'road.json', encoding='utf-8'))
    S = road['sections']
    F, D = S['fields'], S['dict']
    recs = []
    for i, r in enumerate(S['rows']):
        o = {k: (r[j] if j < len(r) else None) for j, k in enumerate(F)}
        kind = 'doh' if o['id'].startswith('ROADOBS:DOH:') else 'drr' if o['id'].startswith('ROADOBS:DRR:') else None
        recs.append({'i': i, 'id': o['id'], 'kind': kind, 'name': o['n'] or '', 'route': o['r'] or '', 'sec': o['s'] or '',
                     'km': o['km'], 'p': o['p'], 'c': o['c'],
                     'type': D['t'][o['t']] if o['t'] is not None else None,
                     'h': D['h'][o['h']] if o.get('h') is not None else None,
                     'fk': chainage(D['f'][o['f']]) if o.get('f') is not None else None,
                     'tk': chainage(D['to'][o['to']]) if o.get('to') is not None else None})
    tc = json.load(open(data / 'traffic-classes.json', encoding='utf-8'))
    id2 = {r['id']: r for r in recs}
    for series, mc_col in (('doh', 'สามล้อเครื่องและจักรยานยนต์'), ('drr', 'MC')):
        cols = tc['meta']['series'][series]['columns']
        by_rank = {r[0]: r for r in tc['rows'][series]}
        for t in road['traffic'][series]:
            cls = by_rank.get(t['rank'])
            mc = cls[cols.index(mc_col)] if cls is not None else None
            for sid in (t.get('ids') or ([t['id']] if t.get('id') else [])):
                r = id2.get(sid)
                if r is not None and r['kind'] == series:
                    r['v'], r['mc'], r['kmPoint'] = t['v'], mc, t.get('kmPoint')
    return road, recs


def geometry(data, recs):
    """Sampled points of every DOH, DRR and EXAT line and of the OSM context roads of classes C1–C5."""
    lines = {}
    for kind in ('doh', 'drr', 'exat'):
        for idx, parts in json.load(open(data / f'lines-{kind}.json', encoding='utf-8'))['rows']:
            dense, ends, total = [], [], 0.0
            for p in parts:
                dd, ln = densify(to_xy(decode(p)))
                dense.append(dd)
                total += ln
                ends += [dd[0], dd[-1]]
            pts = np.vstack(dense)
            lines[('sec', idx)] = {'pts': pts, 'ends': np.array(ends), 'len': total, 'mid': midpoint(max(dense, key=len))}
    osm = json.load(open(data / 'lines-osm.json', encoding='utf-8'))
    for n, row in enumerate(osm['rows']):
        dd, ln = densify(to_xy(decode(row[-1])))
        lines[('osm', n)] = {'pts': dd, 'ends': np.array([dd[0], dd[-1]]), 'len': ln, 'mid': midpoint(dd), 'level': row[1]}
    keys = list(lines)
    kid = {k: n for n, k in enumerate(keys)}
    owner = np.concatenate([np.full(len(lines[k]['pts']), kid[k], dtype=np.int32) for k in keys])
    tree = cKDTree(np.vstack([lines[k]['pts'] for k in keys]))
    return lines, keys, kid, owner, tree, osm


# ------------------------------------------------------------------------------------------------ tier 2 (DOH)
def read_doh_history(path):
    by_year = defaultdict(list)
    with open(path, encoding='utf-8-sig', newline='') as f:
        for r in csv.DictReader(f):
            by_year[int(r['year_be'])].append(r)
    return by_year


def doh_tier2(recs, history):
    doh = [r for r in recs if r['kind'] == 'doh']
    by_code = defaultdict(list)
    for r in doh:
        by_code[(r['route'], r['sec'])].append(r)

    def span_gap(a, b):
        if None in (a['fk'], a['tk'], b['fk'], b['tk']):
            return 1e9
        return max(0.0, max(min(a['fk'], a['tk']), min(b['fk'], b['tk'])) - min(max(a['fk'], a['tk']), max(b['fk'], b['tk'])))

    def nearest_counted(r, pool):
        cand = sorted(((span_gap(r, c), c['id'], c) for c in pool if c is not r), key=lambda x: (x[0], x[1]))
        return cand[0][2] if cand else None

    # (a) another piece of the same control section that carries the 2568 count
    sibling, sib_pairs = {}, []
    for code, L in by_code.items():
        if not code[0] or not code[1]:
            continue
        counted = [r for r in L if r.get('v')]
        for r in L:
            if r.get('v') or not counted:
                continue
            c = nearest_counted(r, counted)
            sibling[r['id']] = {'v': int(c['v']), 'year': 2568, 'basis': 'section', 'ref': c['id'], 'kmPoint': c.get('kmPoint') or '',
                                'sameName': r['name'] == c['name']}
        if len(counted) >= 2:   # the same rule, tried on pieces that do have a count
            for r in counted:
                c = nearest_counted(r, counted)
                sib_pairs.append((r['v'], c['v']))
    # (b) the line's own survey point in an earlier table: the build's matching rule (route + section, km inside the
    # line's range, the narrowest range wins; a line takes its highest point)
    best = {}
    unmatched = Counter()
    for year, rows in history.items():
        for row in rows:
            v = num(row['total_vehicles'])
            if v is None or v <= 0:
                unmatched[(year, 'no total')] += 1
                continue
            rr, ss, km = row['route'].strip().zfill(4), row['section'].strip().zfill(4), chainage(row['km_point'])
            cand = by_code.get((rr, ss), [])
            inside = sorted(((abs(r['tk'] - r['fk']), r['id'], r) for r in cand
                             if r['fk'] is not None and r['tk'] is not None and km is not None
                             and min(r['fk'], r['tk']) - 1e-9 <= km <= max(r['fk'], r['tk']) + 1e-9), key=lambda x: (x[0], x[1]))
            if not inside:
                unmatched[(year, 'no line of this code' if not cand else 'km outside the lines of this code')] += 1
                continue
            r = inside[0][2]
            cur = best.get((r['id'], year))
            if cur is None or v > cur['v']:
                best[(r['id'], year)] = {'v': int(v), 'kmPoint': row['km_point'].strip(), 'file': row['source_file'], 'row': int(row['source_row']),
                                         'mc': num(row.get('motorcycles'))}
    earlier = {}
    for (rid, year), x in best.items():
        if rid not in earlier or year > earlier[rid]['year']:
            earlier[rid] = {**x, 'year': year, 'basis': 'year'}
    # the same carry-forward, tried on the lines that do have a 2568 count: by the year of the earlier table
    by_id = {r['id']: r for r in doh}
    lag = {}
    for year in sorted(history):
        a, b = [], []
        for (rid, y), x in best.items():
            if y == year and by_id[rid].get('v'):
                a.append(by_id[rid]['v'])
                b.append(x['v'])
        lag[year] = metrics(a, b)
    latest_a, latest_b = [], []
    for rid, x in earlier.items():
        if by_id[rid].get('v'):
            latest_a.append(by_id[rid]['v'])
            latest_b.append(x['v'])
    out = {}
    for r in doh:
        if r.get('v'):
            continue
        if r['id'] in sibling:
            out[r['id']] = sibling[r['id']]
        elif r['id'] in earlier:
            out[r['id']] = earlier[r['id']]
    tests = {'section': metrics([a for a, _ in sib_pairs], [b for _, b in sib_pairs]),
             'yearLatest': metrics(latest_a, latest_b),
             'yearByTable': {str(y): m for y, m in lag.items()}}
    return out, tests, {f'{y} {k}': n for (y, k), n in sorted(unmatched.items())}


# ------------------------------------------------------------------------------------------------ tier 3 features
class Net:
    """What a line has around it, from the published files only."""

    def __init__(self, recs, lines, keys, kid, owner, tree, road):
        self.lines, self.keys, self.kid, self.owner, self.tree = lines, keys, kid, owner, tree
        self.rows = [r for r in recs if r['kind'] in ('doh', 'drr') and ('sec', r['i']) in lines]
        prov = {p['code']: p for p in road['provinces']}
        self.p_levels = sorted({r['p'] or '-' for r in self.rows})
        self.h_levels = sorted({r['h'] or '-' for r in self.rows if r['kind'] == 'doh'})
        bkk = np.array([BANGKOK[0] * KX, BANGKOK[1] * KY])
        mids = np.array([lines[('sec', r['i'])]['mid'] for r in self.rows])
        dens = tree.query_ball_point(mids, DENSITY_M, return_length=True, workers=-1) * STEP_M / 1000.0
        for n, r in enumerate(self.rows):
            r['n'] = kid[('sec', r['i'])]
            r['xy'] = mids[n]
            r['dens'] = float(dens[n])
            r['dbkk'] = float(np.hypot(*(mids[n] - bkk))) / 1000.0
            r['posm'] = (prov.get(r['p']) or {}).get('motorWays')
            digits = len(r['route'].lstrip('0')) if r['kind'] == 'doh' else 0
            r['digits'] = digits
            r['short'] = (r['km'] or 0) <= SHORT_KM
            # the road level the OSM community's Thailand convention gives the same road (see DATA_METHOD §17.5)
            if r['kind'] == 'drr':
                r['ul'] = 4
            elif r['type'] == 'motorway' and r['route'] != '0009':
                r['ul'] = 0
            elif digits in (1, 2):
                r['ul'] = 1
            elif digits == 3:
                r['ul'] = 2
            elif digits == 4:
                r['ul'] = 3
            else:
                r['ul'] = None
        # lines that meet: an end within JOIN_M of the other line
        sec_of = {kid[('sec', r['i'])]: r['i'] for r in self.rows}
        self.sec_of = sec_of
        adj = defaultdict(set)
        for r in self.rows:
            for hit in tree.query_ball_point(lines[('sec', r['i'])]['ends'], JOIN_M):
                for m in set(owner[hit].tolist()):
                    if m != r['n'] and m in sec_of:
                        adj[r['i']].add(sec_of[m])
                        adj[sec_of[m]].add(r['i'])
        self.adj = adj
        self.by_route = defaultdict(list)
        for r in self.rows:
            if r['kind'] == 'doh' and r['route']:
                self.by_route[r['route']].append(r)
        for L in self.by_route.values():
            L.sort(key=lambda r: (r['fk'] if r['fk'] is not None else 1e9, r['id']))
        self.pos = {r['i']: n for L in self.by_route.values() for n, r in enumerate(L)}

    def route_neighbours(self, r, known):
        L = self.by_route.get(r['route']) if r['kind'] == 'doh' else None
        if not L or r['i'] not in self.pos:
            return None, None
        pos = self.pos[r['i']]
        before = next((L[j] for j in range(pos - 1, -1, -1) if L[j]['i'] in known), None)
        after = next((L[j] for j in range(pos + 1, len(L)) if L[j]['i'] in known), None)
        return before, after

    def surroundings(self, r, known, same_road=True):
        """The words the tests are grouped by: what a line with no count has to lean on."""
        b, a = self.route_neighbours(r, known) if same_road else (None, None)
        if b is not None and a is not None:
            return 'both'
        if b is not None or a is not None:
            return 'one'
        return 'meets' if any(m in known for m in self.adj.get(r['i'], ())) else 'alone'

    def features(self, rows, known, same_road=True):
        """known: {section index: log10 value} of the counts the estimate may look at."""
        X = np.full((len(rows), len(FEATS)), np.nan)
        kn = self.knn(rows, known)
        for n, r in enumerate(rows):
            X[n, 0] = 0 if r['kind'] == 'doh' else 1
            X[n, 1] = 1 + self.h_levels.index(r['h'] or '-') if r['kind'] == 'doh' else 0
            X[n, 2] = r['digits']
            X[n, 3] = self.p_levels.index(r['p'] or '-')
            X[n, 4] = math.log10(max(r['km'] or 0.05, 0.05))
            X[n, 5], X[n, 6] = r['xy'][0] / 1e5, r['xy'][1] / 1e5
            X[n, 7] = math.log10(r['dens'] + 1)
            X[n, 8] = math.log10(r['dbkk'] + 1)
            X[n, 9] = math.log10(r['posm']) if r['posm'] else np.nan
            if same_road:
                vals, w = [], []
                for o in self.route_neighbours(r, known):
                    if o is not None:
                        vals.append(known[o['i']])
                        d = abs(((o['fk'] or 0) + (o['tk'] or 0)) / 2 - ((r['fk'] or 0) + (r['tk'] or 0)) / 2)
                        w.append(1.0 / (d + 1.0))
                if vals:
                    X[n, 10], X[n, 11], X[n, 12] = float(np.average(vals, weights=w)), len(vals), 1.0 / max(w) - 1.0
            jv = [known[m] for m in self.adj.get(r['i'], ()) if m in known]
            X[n, 15] = len(jv)
            if jv:
                X[n, 13], X[n, 14] = float(np.mean(jv)), float(np.max(jv))
            X[n, 16], X[n, 17] = kn[n]
        return X

    def knn(self, rows, known, k=5):
        """Counted lines of the same agency nearest to the line (midpoint to midpoint), weighted by distance."""
        out = np.full((len(rows), 2), np.nan)
        idx = {r['i']: r for r in self.rows}
        for kind in ('doh', 'drr'):
            tr = [idx[i] for i in known if idx[i]['kind'] == kind]
            te = [n for n, r in enumerate(rows) if r['kind'] == kind]
            if len(tr) <= k or not te:
                continue
            t = cKDTree(np.array([r['xy'] for r in tr]))
            ly = np.array([known[r['i']] for r in tr])
            d, ix = t.query(np.array([rows[n]['xy'] for n in te]), k=k + 1)
            for row, n in enumerate(te):
                keep = [(a, b) for a, b in zip(d[row], ix[row]) if tr[b]['i'] != rows[n]['i']][:k]
                w = np.array([1.0 / (a + 500.0) for a, _ in keep])
                out[n, 0] = float(np.average(ly[[b for _, b in keep]], weights=w))
                out[n, 1] = float(keep[0][0]) / 1000.0
        return out


FEATS = ['agency', 'hierarchy', 'route_digits', 'province', 'log_km', 'x', 'y', 'log_road_km_within_3km', 'log_km_to_bangkok',
         'log_province_osm_ways', 'same_road_log', 'same_road_n', 'same_road_gap_km', 'meeting_mean_log', 'meeting_max_log',
         'meeting_n', 'nearest_counted_log', 'nearest_counted_km']
CAT = [0, 1, 3]
SAME_ROAD = [10, 11, 12]


def columns(same_road):
    """The columns a model reads: without the same-road ones when whole roads are hidden (they would be empty)."""
    return [i for i in range(len(FEATS)) if same_road or i not in SAME_ROAD]


def gbm(same_road=True):
    cols = columns(same_road)
    return HistGradientBoostingRegressor(max_iter=350, learning_rate=0.05, max_leaf_nodes=15, min_samples_leaf=20,
                                         l2_regularization=1.0, categorical_features=[cols.index(c) for c in CAT], random_state=SEED)


def groups_of(rows, scheme):
    """random: a DOH line is hidden on its own, a DRR route as a whole (its count is per route). route: whole roads."""
    if scheme == 'route':
        return np.array([stable_group(r['kind'] + '|' + r['route']) for r in rows])
    return np.array([stable_group(r['kind'] + '|' + r['route']) if r['kind'] == 'drr' else -(n + 1) for n, r in enumerate(rows)])


def train_features(net, rows, y, scheme, same_road):
    """Features of the training rows as an estimate would see them: a row never sees its own count, and some of its
    neighbours are hidden too (inner five folds)."""
    X = np.zeros((len(rows), len(FEATS)))
    for a, b in GroupKFold(n_splits=5).split(np.zeros(len(rows)), groups=groups_of(rows, scheme)):
        known = {rows[i]['i']: y[i] for i in a}
        X[b] = net.features([rows[i] for i in b], known, same_road)
    return X


def class_median(train, ytrain, test):
    g = defaultdict(list)
    for r, v in zip(train, ytrain):
        g[(r['kind'], r['h'] or '-', r['digits'])].append(v)
    allmed = float(np.median(ytrain))
    return np.array([float(np.median(g[(r['kind'], r['h'] or '-', r['digits'])])) if (r['kind'], r['h'] or '-', r['digits']) in g else allmed for r in test])


def hide_and_estimate(net, rows, y, scheme):
    """Five folds: hide the counts of a fold, estimate them from the rest. Returns log10 estimates, the class-median
    baseline and what each hidden line had around it."""
    same_road = scheme == 'random'
    n = len(rows)
    pred, base = np.full(n, np.nan), np.full(n, np.nan)
    around = np.empty(n, dtype=object)
    for tr, te in GroupKFold(n_splits=5).split(np.zeros(n), groups=groups_of(rows, scheme)):
        train, test = [rows[i] for i in tr], [rows[i] for i in te]
        known = {rows[i]['i']: y[i] for i in tr}
        cols = columns(same_road)
        m = gbm(same_road).fit(train_features(net, train, y[tr], scheme, same_road)[:, cols], y[tr])
        pred[te] = m.predict(net.features(test, known, same_road)[:, cols])
        base[te] = class_median(train, y[tr], test)
        for k, i in enumerate(te):
            around[i] = net.surroundings(test[k], known, same_road)
    return pred, base, around


def length_class(r):
    return 'short' if r['short'] else 'long'


def strata(r, around):
    """From the narrowest group to the widest: agency, what the line has around it, short or long."""
    return [f"{r['kind']}|{around}|{length_class(r)}", f"{r['kind']}|{length_class(r)}", r['kind']]


def residual_bands(rows, y, pred, around, exclude=None, min_n=100):
    """Lower and upper log10 offsets of the stated range, by agency, by what the line had around it and by short or
    long; a group with fewer than min_n hidden counts falls back to the next wider one."""
    res = defaultdict(list)
    for i, r in enumerate(rows):
        if exclude is not None and exclude[i]:
            continue
        for k in strata(r, around[i]):
            res[k].append(y[i] - pred[i])
    lo_q, hi_q = (1 - RANGE) / 2, 1 - (1 - RANGE) / 2
    return {k: (float(np.quantile(v, lo_q)), float(np.quantile(v, hi_q)), len(v)) for k, v in res.items() if len(v) >= (min_n if '|' in k else 1)}


def band_for(bands, r, around):
    return next(bands[k] for k in strata(r, around) if k in bands)


def coverage_test(rows, y, pred, around, scheme):
    """Does the stated range hold? For each fold the offsets come from the other folds' hidden counts only."""
    n = len(rows)
    inside = np.zeros(n, dtype=bool)
    width = np.zeros(n)
    for _, te in GroupKFold(n_splits=5).split(np.zeros(n), groups=groups_of(rows, scheme)):
        mask = np.zeros(n, dtype=bool)
        mask[te] = True
        bands = residual_bands(rows, y, pred, around, exclude=mask)
        for i in te:
            lo, hi, _ = band_for(bands, rows[i], around[i])
            inside[i] = pred[i] + lo <= y[i] <= pred[i] + hi
            width[i] = 10 ** (hi - lo)
    return inside, width


# ------------------------------------------------------------------------------------------------ tier 4
M4_FEATS = ['road_level', 'x', 'y', 'log_road_km_within_3km', 'log_km_to_bangkok', 'meeting_mean_log', 'meeting_max_log', 'meeting_n',
            'nearest_counted_log', 'nearest_counted_km', 'nearest_same_level_log', 'nearest_same_level_km']


def m4_features(points, levels, dens, meets, known_rows, known_y, bkk, own=None, k=5):
    """points: midpoints; meets: per row, the indices (into known_rows) of counted lines it meets."""
    X = np.full((len(points), len(M4_FEATS)), np.nan)
    X[:, 0] = levels
    X[:, 1], X[:, 2] = points[:, 0] / 1e5, points[:, 1] / 1e5
    X[:, 3] = np.log10(dens + 1)
    X[:, 4] = np.log10(np.hypot(points[:, 0] - bkk[0], points[:, 1] - bkk[1]) / 1000.0 + 1)
    for n, js in enumerate(meets):
        vals = [known_y[j] for j in js if j in known_y]
        X[n, 7] = len(vals)
        if vals:
            X[n, 5], X[n, 6] = float(np.mean(vals)), float(np.max(vals))
    ids = sorted(known_y)
    if len(ids) > k:
        xy = np.array([known_rows[j]['xy'] for j in ids])
        ly = np.array([known_y[j] for j in ids])
        lv = np.array([known_rows[j]['ul'] for j in ids])

        def nearest(sel, cols, rows_ix):
            if sel.sum() <= k or len(rows_ix) == 0:
                return
            t = cKDTree(xy[sel])
            d, ix = t.query(points[rows_ix], k=k + 1)
            sub_ids = np.array(ids)[sel]
            for row, n in enumerate(rows_ix):
                keep = [(a, b) for a, b in zip(d[row], ix[row]) if own is None or sub_ids[b] != own[n]][:k]
                w = np.array([1.0 / (a + 500.0) for a, _ in keep])
                X[n, cols[0]] = float(np.average(ly[sel][[b for _, b in keep]], weights=w))
                X[n, cols[1]] = float(keep[0][0]) / 1000.0
        nearest(np.ones(len(ids), dtype=bool), (8, 9), np.arange(len(points)))
        for L in range(5):
            nearest(lv == L, (10, 11), np.where(levels == L)[0])
    return X


# ------------------------------------------------------------------------------------------------ main
def table(counted, y, pred, base, around, inside, width, scheme):
    """The hide-and-estimate results of one scheme: by agency, by what the hidden line had around it, short and long."""
    res = {}
    for kind in ('doh', 'drr'):
        ix = np.array([i for i, r in enumerate(counted) if r['kind'] == kind])
        res[f'{scheme}|{kind}'] = {'model': metrics(10 ** y[ix], 10 ** pred[ix]), 'classMedian': metrics(10 ** y[ix], 10 ** base[ix]),
                                   'rangeHoldsPct': round(float(inside[ix].mean()) * 100, 1), 'rangeMedianWidthX': round(float(np.median(width[ix])), 2)}
        for a in ('both', 'one', 'meets', 'alone'):
            jx = np.array([i for i in ix if around[i] == a], dtype=int)
            for name, sel in ((f'{scheme}|{kind}|{a}', jx),
                              (f'{scheme}|{kind}|{a}|short', np.array([i for i in jx if counted[i]['short']], dtype=int)),
                              (f'{scheme}|{kind}|{a}|long', np.array([i for i in jx if not counted[i]['short']], dtype=int))):
                if len(sel) >= MIN_GROUP:
                    res[name] = {'model': metrics(10 ** y[sel], 10 ** pred[sel]), 'classMedian': metrics(10 ** y[sel], 10 ** base[sel]),
                                 'rangeHoldsPct': round(float(inside[sel].mean()) * 100, 1), 'rangeMedianWidthX': round(float(np.median(width[sel])), 2)}
    return res


def group_key(res, r, around):
    """The group of hidden counts a line with no count is read from (see for_the_gaps)."""
    scheme = 'random' if around in ('both', 'one') else 'route'
    kind, ln = r['kind'], length_class(r)
    return next(k for k in (f'{scheme}|{kind}|{around}|{ln}', f'{scheme}|{kind}|{around}', f'{scheme}|{kind}') if k in res)


def for_the_gaps(res, todo, around_gap):
    """What the tests say about the lines that will be filled: each group of them (what it has around it, short or
    long) is read from the matching group of hidden counts — a line with a counted piece of its own road on a side
    from the test that hid single lines, a line without from the test that hid whole roads — weighted by its size."""
    parts = ('model', 'classMedian')
    fields = ('medianAbsErrorPct', 'within2xPct', 'sameLevelPct', 'within1LevelPct')
    out = {}
    for kind in ('doh', 'drr'):
        mix = Counter((around_gap[r['i']], length_class(r)) for r in todo if r['kind'] == kind)
        total = sum(mix.values())
        if not total:
            continue
        acc, used = defaultdict(float), {}
        for (a, ln), n in sorted(mix.items()):
            key = group_key(res, {'kind': kind, 'short': ln == 'short'}, a)
            used[f'{a}|{ln}'] = {'lines': n, 'readFrom': key}
            for part in parts:
                for f in fields:
                    acc[(part, f)] += n * res[key][part][f]
            acc['range'] += n * res[key]['rangeHoldsPct']
            acc['width'] += n * res[key]['rangeMedianWidthX']
            acc['w1'] += n * res[key]['model']['_within1']
        out[kind] = {'lines': total, 'mix': used,
                     **{part: {f: round(acc[(part, f)] / total, 1) for f in fields} for part in parts},
                     'rangeHoldsPct': round(acc['range'] / total, 1), 'rangeMedianWidthX': round(acc['width'] / total, 2),
                     'within1LevelUnrounded': round(acc['w1'] / total, 3)}
    return out


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--data', required=True)
    ap.add_argument('--doh-history', required=True)
    ap.add_argument('--out')
    args = ap.parse_args()
    data = Path(args.data)
    here = Path(__file__).resolve().parent
    hist_sha = sha256_file(args.doh_history)
    if not check(hist_sha == DOH_HISTORY_SHA256, 'doh_aadt_2560_2567.csv is the file this build was written against (SHA-256)'):
        sys.exit(f'the DOH history file differs from the pinned one: {hist_sha}')
    road, recs = load(data)
    lines, keys, kid, owner, tree, osm = geometry(data, recs)
    history = read_doh_history(args.doh_history)
    drr_prev_doc = json.load(open(here / 'drr-earlier-tables.json', encoding='utf-8'))
    print('lines sampled:', len(keys), 'points:', len(owner))

    # ---- tier 2 candidates
    tier2_all, t2_tests, t2_unmatched = doh_tier2(recs, history)
    net = Net(recs, lines, keys, kid, owner, tree, road)
    rows_all = net.rows
    by_i = {r['i']: r for r in rows_all}
    for r in rows_all:
        if r.get('v'):
            # four wheels or more: the DOH total as written; the DRR total without motorcycles
            r['y4'] = float(r['v']) if r['kind'] == 'doh' else (float(r['v'] - r['mc']) if r.get('mc') is not None else None)
    rows_t = {'vehicles': [r for r in rows_all if r.get('v') and r.get('y4') and r['y4'] > 0],
              'motorcycles': [r for r in rows_all if r.get('v') and r.get('mc') is not None]}
    gaps = [r for r in rows_all if not r.get('v')]
    print('counted lines:', {t: dict(Counter(r['kind'] for r in L)) for t, L in rows_t.items()}, 'no count:', dict(Counter(r['kind'] for r in gaps)),
          'tier-2 candidates:', dict(Counter(x['basis'] for x in tier2_all.values())))
    check(all(by.startswith('ROADOBS:DOH:') for by in tier2_all), 'tier-2 candidates are DOH lines only')

    # ---- tier 3: hide and estimate, both targets
    targets = {'vehicles': np.log10([r['y4'] for r in rows_t['vehicles']]), 'motorcycles': np.log10([r['mc'] + 1.0 for r in rows_t['motorcycles']])}
    known_all = {t: {r['i']: float(v) for r, v in zip(rows_t[t], y)} for t, y in targets.items()}
    around_gap = {r['i']: net.surroundings(r, known_all['vehicles']) for r in gaps}
    hidden, final = {}, {}
    for target, y in targets.items():
        counted = rows_t[target]
        res, runs = {}, {}
        for scheme in ('random', 'route'):
            pred, base, around = hide_and_estimate(net, counted, y, scheme)
            inside, width = coverage_test(counted, y, pred, around, scheme)
            runs[scheme] = (pred, around)
            res.update(table(counted, y, pred, base, around, inside, width, scheme))
        hidden[target] = res
        # the models that fill the gaps: every count known; the offsets of the range come from the matching test
        model = gbm(True).fit(train_features(net, counted, y, 'random', True), y)
        model_r = gbm(False).fit(train_features(net, counted, y, 'route', False)[:, columns(False)], y)
        bands = {scheme: residual_bands(counted, y, runs[scheme][0], runs[scheme][1]) for scheme in ('random', 'route')}
        final[target] = (model, model_r, bands)

    # ---- tier 2 gate: a carried count stays a number only when, tried on lines that do have a count, it lands within
    # twice the count and on the same level more often than the model does, and within one level at least 95% of the time
    bar = hidden['vehicles']['random|doh']['model']

    def carried_ok(m):
        return (m.get('n', 0) >= MIN_GROUP and m['within1LevelPct'] >= GATE_WITHIN1
                and m['within2xPct'] > bar['within2xPct'] and m['sameLevelPct'] > bar['sameLevelPct'])

    t2_gate = {'modelToBeat': {'within2xPct': bar['within2xPct'], 'sameLevelPct': bar['sameLevelPct']},
               'section': {**t2_tests['section'], 'pass': carried_ok(t2_tests['section'])},
               'year': {y: {**m, 'pass': carried_ok(m)} for y, m in t2_tests['yearByTable'].items()}}
    tier2 = {}
    for rid, x in tier2_all.items():
        if (x['basis'] == 'section' and t2_gate['section']['pass']) or (x['basis'] == 'year' and t2_gate['year'][str(x['year'])]['pass']):
            tier2[rid] = x
    print('tier 2 kept:', dict(Counter(x['basis'] for x in tier2.values())), 'of', dict(Counter(x['basis'] for x in tier2_all.values())))

    # ---- tier 3: fill every line with no count (a tier-2 line keeps its estimate for the check below)
    est = {}
    for target in targets:
        model, model_r, bands = final[target]
        known = known_all[target]
        for r in gaps:
            a = around_gap[r['i']]
            use_road = a in ('both', 'one')
            X = net.features([r], known, use_road)[:, columns(use_road)]
            mu = float((model if use_road else model_r).predict(X)[0])
            lo, hi, _ = band_for(bands['random' if use_road else 'route'], r, a)
            est.setdefault(r['i'], {'around': a})[target] = (mu, mu + lo, mu + hi)
    # a DRR count is per route: the lines of a route share one estimate (length-weighted)
    drr_routes = defaultdict(list)
    for r in gaps:
        if r['kind'] == 'drr':
            drr_routes[r['route']].append(r)
    for L in drr_routes.values():
        if len(L) > 1:
            w = np.array([max(r['km'] or 0.05, 0.05) for r in L])
            for target in targets:
                pooled = tuple(float(np.average([est[r['i']][target][k] for r in L], weights=w)) for k in range(3))
                for r in L:
                    est[r['i']][target] = pooled

    # ---- lines that get no value: the model was never tried on a road like them, or the road was not in ordinary
    # service in the series year (the register does not say a road is open; the status evidence names these)
    series_start = f"{road['meta']['series']['doh']['year'] - 543}-01-01"
    opening = {x['route'] for x in road['status'] if x.get('route') and (x['tone'] in ('trial', 'progress')
               or ('commencement' in x['status'] and (x.get('from') or '') >= series_start))}
    counted_motorways = {r['route'] for r in rows_all if r['kind'] == 'doh' and r['type'] == 'motorway' and r.get('v')}
    drr_code = re.compile(r'^[ก-๙]{1,3}\.\d{4}$')

    def held(r):
        if r['kind'] == 'drr' and not drr_code.match(r['route']):
            return 'bridge'
        if r['kind'] == 'doh' and f"DOH:{r['route']}" in opening:
            return 'opening'
        if r['kind'] == 'doh' and r['type'] == 'motorway' and r['route'] not in counted_motorways:
            return 'tollway'
        return None

    held_why = {r['id']: held(r) for r in gaps if r['id'] not in tier2 and held(r)}
    tier3_lines = [r for r in gaps if r['id'] not in tier2 and r['id'] not in held_why]
    print('no value:', dict(Counter(held_why.values())), 'tier 3:', dict(Counter(r['kind'] for r in tier3_lines)))
    tests3 = {t: {'hidden': hidden[t], 'forTheLinesWithNoCount': for_the_gaps(hidden[t], tier3_lines, around_gap)} for t in targets}
    # the model against counts it never saw, on lines with no 2568 count of their own: the carried counts of tier 2 and
    # the counts of other pieces of the same control section
    for name, basis in (('againstCountsOfEarlierYears', 'year'), ('againstCountsOfTheSameSection', 'section')):
        L = [by_i[r['i']] for r in gaps if tier2_all.get(r['id'], {}).get('basis') == basis]
        if L:
            m = metrics([tier2_all[r['id']]['v'] for r in L], [10 ** est[r['i']]['vehicles'][0] for r in L])
            m['rangeHoldsPct'] = round(float(np.mean([est[r['i']]['vehicles'][1] <= math.log10(tier2_all[r['id']]['v']) <= est[r['i']]['vehicles'][2] for r in L])) * 100, 1)
            tests3['vehicles'][name] = m
    # ... and against what the DRR once published for routes it lists with no count now (class tables only: the
    # four-wheel part can be taken out). A consistency check, not a test: see `withdrawn` in the extract.
    # An earlier DRR table is shown from the fiscal year after which every table, set against the FY2570 table, stays
    # within one level at least 95% of the time (the extract's lagTest); older tables are not shown at all.
    lag = {int(r[0].split()[1]): r[6] for r in drr_prev_doc['lagTest']['rows']}
    drr_prev_min_year = min(y for y in lag if all(v >= GATE_WITHIN1 for z, v in lag.items() if z >= y))
    prev = {}
    for code, year, total, mc, kind, flag in drr_prev_doc['rows']:
        if year >= drr_prev_min_year:
            prev[code] = {'year': year, 'v': total, 'mc': mc, 'table': kind, 'flag': flag}
    a, b = [], []
    for code, L in sorted(drr_routes.items()):
        p = prev.get(code)
        if p and p['mc'] is not None and p['v'] - p['mc'] > 0:
            a.append(p['v'] - p['mc'])
            b.append(10 ** est[L[0]['i']]['vehicles'][0])
    tests3['vehicles']['againstEarlierDrrTables'] = metrics(a, b)

    # ---- gates
    gates = {'tier2': t2_gate}
    for target in targets:
        for kind in ('doh', 'drr'):
            w = tests3[target]['forTheLinesWithNoCount'][kind]
            ok_base = w['model']['medianAbsErrorPct'] < w['classMedian']['medianAbsErrorPct'] and w['model']['sameLevelPct'] > w['classMedian']['sameLevelPct']
            ok_level = w['within1LevelUnrounded'] >= GATE_WITHIN1
            ok_range = GATE_COVER[0] <= w['rangeHoldsPct'] <= GATE_COVER[1]
            gates[f'tier3.{target}.{kind}'] = {'beatsClassMedian': ok_base, 'within1Level': ok_level, 'rangeHolds': ok_range, 'pass': ok_base and ok_level and ok_range}
    gates['tier4'] = {'countedRoadsOfItsOwnGroup': 0, 'neededPerLevel': GATE_CALIBRATION, 'pass': False}
    publish = {'tier2': bool(tier2),
               'tier3': {t: {k: gates[f'tier3.{t}.{k}']['pass'] for k in ('doh', 'drr')} for t in targets},
               'tier4': False}

    # ---- tier 4: OSM context roads of classes C1–C5
    bkk = np.array([BANGKOK[0] * KX, BANGKOK[1] * KY])
    m4_rows = [r for r in rows_t['vehicles'] if r['ul'] is not None]
    y4 = np.log10([r['y4'] for r in m4_rows])
    pos = {r['i']: n for n, r in enumerate(m4_rows)}
    pts = np.array([r['xy'] for r in m4_rows])
    lv = np.array([r['ul'] for r in m4_rows], float)
    dens = np.array([r['dens'] for r in m4_rows])
    meets = [[pos[m] for m in net.adj.get(r['i'], ()) if m in pos] for r in m4_rows]
    g_route = np.array([stable_group(r['kind'] + '|' + r['route']) for r in m4_rows])

    def m4_model():
        return HistGradientBoostingRegressor(max_iter=300, learning_rate=0.05, max_leaf_nodes=15, min_samples_leaf=20, l2_regularization=1.0, random_state=SEED)

    def m4_train(tr):
        """Features of the training roads as an estimate would see them (inner folds: a road never leans on its own count)."""
        Xtr = np.zeros((len(tr), len(M4_FEATS)))
        for a, b in GroupKFold(n_splits=5).split(np.zeros(len(tr)), groups=g_route[tr]):
            known = {int(tr[i]): float(y4[tr[i]]) for i in a}
            Xtr[b] = m4_features(pts[tr[b]], lv[tr[b]], dens[tr[b]], [meets[i] for i in tr[b]], m4_rows, known, bkk, own=tr[b])
        return Xtr

    def m4_hide(folds):
        pred = np.full(len(m4_rows), np.nan)
        for tr, te in folds:
            m = m4_model().fit(m4_train(tr), y4[tr])
            known = {int(i): float(y4[i]) for i in tr}
            pred[te] = m.predict(m4_features(pts[te], lv[te], dens[te], [meets[i] for i in te], m4_rows, known, bkk, own=te))
        return pred

    p_in = m4_hide(GroupKFold(n_splits=5).split(np.zeros(len(m4_rows)), groups=g_route))
    t4 = {'amongCountedRoads': {'all': metrics(10 ** y4, 10 ** p_in)}, 'ifAWholeLevelIsUnseen': {}}
    for L in range(5):
        ix = np.where(lv == L)[0]
        if len(ix) >= MIN_GROUP:
            t4['amongCountedRoads'][f'C{L + 1}'] = metrics(10 ** y4[ix], 10 ** p_in[ix])
    for L in (1, 2, 3, 4):
        ix = np.where(lv == L)[0]
        p = m4_hide([(np.where(lv != L)[0], ix)])
        t4['ifAWholeLevelIsUnseen'][f'C{L + 1}'] = {**metrics(10 ** y4[ix], 10 ** p[ix]), 'medianEstimateOverCount': round(float(np.median(10 ** (p[ix] - y4[ix]))), 2)}
    everything = np.arange(len(m4_rows))
    m4 = m4_model().fit(m4_train(everything), y4)
    osm_keys = [('osm', n) for n in range(len(osm['rows']))]
    opts = np.array([lines[k]['mid'] for k in osm_keys])
    olv = np.array([lines[k]['level'] for k in osm_keys], float)
    odens = tree.query_ball_point(opts, DENSITY_M, return_length=True, workers=-1) * STEP_M / 1000.0
    omeets = []
    for k in osm_keys:
        hit_owners = set()
        for hit in tree.query_ball_point(lines[k]['ends'], JOIN_M):
            hit_owners.update(owner[hit].tolist())
        omeets.append(sorted(pos[net.sec_of[m]] for m in hit_owners if m in net.sec_of and net.sec_of[m] in pos))
    known = {int(i): float(v) for i, v in enumerate(y4)}
    po = m4.predict(m4_features(opts, olv, odens, omeets, m4_rows, known, bkk))
    osm_levels = [level_of(10 ** v) for v in po]
    t4['roads'] = {'ways': len(osm_levels), 'meetACountedLine': int(sum(1 for m in omeets if m)),
                   'byClassAndLevel': {f'C{c + 1}': [int(sum(1 for x, y_ in zip(olv, osm_levels) if x == c and y_ == L)) for L in range(5)] for c in range(5)}}

    # ---- output rows
    fields = ['id', 'tier', 'level', 'value', 'year', 'basis', 'kmPoint', 'low', 'high', 'mcLevel', 'mcLow', 'mcHigh', 'around',
              'nearId', 'nearValue', 'nearKmPoint', 'prevYear', 'prevValue', 'prevTable', 'group', 'mcGroup']
    group_list = {t: sorted({group_key(hidden[t], r, around_gap[r['i']]) for r in tier3_lines}) for t in targets}
    groups = {t: [{'key': k, 'lines': hidden[t][k]['model']['n'], **{f: hidden[t][k]['model'][f] for f in ('medianAbsErrorPct', 'within2xPct', 'sameLevelPct', 'within1LevelPct')},
                   'rangeHoldsPct': hidden[t][k]['rangeHoldsPct']} for k in L] for t, L in group_list.items()}
    rows_out = []
    counts, km = defaultdict(Counter), defaultdict(Counter)
    for r in rows_all:
        if r.get('v'):
            counts[r['kind']]['observed'] += 1
            km[r['kind']]['observed'] += r['km'] or 0
            continue
        t2 = tier2.get(r['id'])
        if t2:
            rows_out.append([r['id'], 2, level_of(t2['v']), t2['v'], t2['year'], t2['basis'], t2.get('kmPoint') or None] + [None] * 14)
            counts[r['kind']]['tier2'] += 1
            km[r['kind']]['tier2'] += r['km'] or 0
            continue
        if r['id'] in held_why:
            rows_out.append([r['id'], 0, None, None, None, held_why[r['id']]] + [None] * 15)
            counts[r['kind']]['none'] += 1
            km[r['kind']]['none'] += r['km'] or 0
            continue
        e = est[r['i']]
        mu, lo, hi = e['vehicles']
        mmu, mlo, mhi = e['motorcycles']
        near = tier2_all.get(r['id']) if tier2_all.get(r['id'], {}).get('basis') == 'section' else None
        p = prev.get(r['route']) if r['kind'] == 'drr' else None
        rows_out.append([r['id'], 3, level_of(10 ** mu), None, None, 'model', None, sig2(10 ** lo), sig2(10 ** hi),
                         level_of(max(10 ** mmu - 1, 0)), sig2(max(10 ** mlo - 1, 0)), sig2(max(10 ** mhi - 1, 0)), e['around'],
                         near['ref'] if near else None, near['v'] if near else None, (near.get('kmPoint') or None) if near else None,
                         p['year'] if p else None, p['v'] if p else None, p['table'] if p else None,
                         group_list['vehicles'].index(group_key(hidden['vehicles'], r, e['around'])),
                         group_list['motorcycles'].index(group_key(hidden['motorcycles'], r, e['around']))])
        counts[r['kind']]['tier3'] += 1
        km[r['kind']]['tier3'] += r['km'] or 0
    rows_out.sort(key=lambda x: x[0])
    F = {f: n for n, f in enumerate(fields)}
    check(len({x[0] for x in rows_out}) == len(rows_out), 'one row per line')
    check(all(x[F['year']] and x[F['value']] for x in rows_out if x[1] == 2), 'every tier-2 value states its year')
    check(all(x[F['low']] is not None and x[F['high']] is not None and x[F['low']] <= x[F['high']] for x in rows_out if x[1] == 3), 'every tier-3 value has a range, low ≤ high')
    check(all(x[F['value']] is None for x in rows_out if x[1] == 3), 'no tier-3 row carries a single number')
    counted_ids = {r['id'] for r in rows_all if r.get('v')}
    check(not any(x[0] in counted_ids for x in rows_out), 'no line with an observed count is given another value')
    check(len(rows_out) == len(gaps), 'every DOH and DRR line with no count has a row')
    check(all(x[F['level']] is None and x[F['low']] is None for x in rows_out if x[1] == 0), 'a line held back carries no level and no range')

    inputs = [{'file': f, 'sha256': sha256_file(data / f)} for f in ('road.json', 'lines-doh.json', 'lines-drr.json', 'lines-exat.json', 'lines-osm.json', 'traffic-classes.json')]
    inputs.append({'file': 'doh_aadt_2560_2567.csv', 'sha256': hist_sha, 'published': False,
                   'what': 'ตารางปริมาณจราจรบนทางหลวง 2560–2567 ของกรมทางหลวง 8 ตารางรวมเป็นไฟล์เดียว', 'provider': 'กรมทางหลวง', 'url': 'https://data.doh.go.th',
                   'license': 'Open Data Common', 'retrieved': '2026-12-24', 'rowsByYear': {str(y): len(v) for y, v in sorted(history.items())}})
    inputs.append({'file': 'scripts/drr-earlier-tables.json', 'sha256': sha256_file(here / 'drr-earlier-tables.json'),
                   'what': 'ค่าที่ตารางปีงบก่อนหน้าของกรมทางหลวงชนบทลงไว้ สำหรับสายที่ไม่มียอดในตารางปีงบ 2570', 'provider': 'กรมทางหลวงชนบท (DRR Data Catalog)',
                   'url': drr_prev_doc['portal'], 'license': drr_prev_doc['license'], 'retrieved': drr_prev_doc['retrieved']})
    meta = {
        'schema': SCHEMA, 'built': BUILT, 'dataset': 'research.TH.road', 'layer': 'traffic-estimates',
        'roadBuilt': road['meta'].get('built'), 'series': {'doh': road['meta']['series']['doh']['year'], 'drr': road['meta']['series']['drr']['year']},
        'definition': {'vehicles': 'รถ 4 ล้อขึ้นไปต่อวัน: ทล. ใช้ยอด “รวม” ตามตาราง (ไม่รวมสามล้อเครื่อง จักรยานยนต์ และจักรยาน) · ทช. ใช้ sum_AADT ลบจักรยานยนต์ (MC)',
                       'motorcycles': 'จักรยานยนต์ต่อวัน: ทล. ใช้ช่อง “สามล้อเครื่องและจักรยานยนต์” · ทช. ใช้ช่อง MC', 'unit': 'คัน/วัน'},
        'levels': [{'id': 0, 'max': 999}, {'id': 1, 'min': 1000, 'max': 2999}, {'id': 2, 'min': 3000, 'max': 9999}, {'id': 3, 'min': 10000, 'max': 29999}, {'id': 4, 'min': 30000}],
        'range': RANGE, 'shortKm': SHORT_KM,
        'tiers': {'0': 'ยังไม่ประมาณ (บอกเหตุผล)', '2': 'ยอดนับของช่วงนี้เองจากตารางปีก่อนหน้า (ตัวเลข + ปี)', '3': 'ประมาณการ ทดสอบย้อนได้ (ระดับ + ช่วง)',
                  '4': 'ระดับที่คาดของถนนใน OpenStreetMap ระดับ C1–C5 ยังไม่มีจุดสอบเทียบ (ทดลอง)'},
        'basis': {'year': 'ยอดจากจุดสำรวจบนช่วงนี้ในตารางปีก่อนหน้า', 'section': 'ยอดปี 2568 ของอีกช่วงในตอนควบคุมเดียวกัน', 'model': 'แบบจำลองจากยอดนับของ ทล. 2568 และ ทช. ปีงบ 2570',
                  'opening': 'สายที่มีประกาศทดลองเปิด งานก่อสร้าง หรือเริ่มเก็บค่าผ่านทางตั้งแต่ปีของชุดข้อมูล: ยังไม่มีปีที่เปิดใช้ตามปกติให้ประมาณ',
                  'tollway': 'ทางยกระดับเก็บค่าผ่านทางที่ทั้งสายไม่มียอดนับ: ไม่มีถนนลักษณะเดียวกันให้ทดสอบ',
                  'bridge': 'สะพานของ ทช. (รหัส ส.): ตารางปริมาณจราจรของ ทช. ไม่มีสายกลุ่มนี้ จึงไม่มีถนนลักษณะเดียวกันให้ทดสอบ'},
        'openingRoutes': sorted(opening),
        'around': {'both': 'ถนนสายเดียวกันมียอดนับทั้งสองด้าน', 'one': 'ถนนสายเดียวกันมียอดนับด้านเดียว', 'meets': 'ไม่มียอดนับบนสายนี้ แต่บรรจบถนนที่มียอดนับ', 'alone': 'ไม่บรรจบถนนที่มียอดนับ'},
        'gateRules': {'tier2': f'ทุกค่าระบุปี · เมื่อลองกับเส้นที่มียอดนับ ค่าที่ยกมาต้องอยู่ในช่วงไม่เกิน 2 เท่าและตรงระดับบ่อยกว่าแบบจำลอง และคลาดไม่เกิน 1 ระดับ ≥ {GATE_WITHIN1:.0f}% (อย่างน้อย {MIN_GROUP} คู่)',
                      'tier3': f'ชนะค่ากลางของชั้นถนน · คลาดไม่เกิน 1 ระดับ ≥ {GATE_WITHIN1:.0f}% · ช่วง {RANGE * 100:.0f}% ครอบยอดที่ซ่อนไว้ {GATE_COVER[0]:.0f}–{GATE_COVER[1]:.0f}% · อ่านผลถ่วงตามสิ่งที่เส้นที่ขาดมีรอบตัวและความยาว',
                      'tier4': f'เปิดเป็นค่าเริ่มต้นได้เมื่อมีจุดนับบนถนนกลุ่มนี้เองอย่างน้อย {GATE_CALIBRATION} จุดต่อระดับ'},
        'gates': gates, 'publish': publish, 'groups': groups,
        'counts': {k: dict(v) for k, v in counts.items()}, 'km': {k: {a: round(b, 1) for a, b in v.items()} for k, v in km.items()},
        'tests': {'tier2': t2_tests, 'tier3': tests3, 'tier4': t4},
        'tier2Candidates': dict(Counter(x['basis'] for x in tier2_all.values())), 'tier2Unmatched': t2_unmatched,
        'model': {'kind': 'gradient boosting (scikit-learn HistGradientBoostingRegressor) on log10', 'features': FEATS, 'tier4Features': M4_FEATS,
                  'trainedOn': {t: dict(Counter(r['kind'] for r in L)) for t, L in rows_t.items()}, 'seed': SEED, 'joinM': JOIN_M, 'densityM': DENSITY_M, 'sampleM': STEP_M,
                  'libraries': {'python': sys.version.split()[0], 'numpy': np.__version__, 'scipy': scipy.__version__, 'scikit-learn': sklearn.__version__}},
        'roadLevel': {'rule': 'มอเตอร์เวย์ของ ทล. (ยกเว้นสาย 9) = C1 · ทล. เลข 1–2 หลักและสาย 9 = C2 · 3 หลัก = C3 · 4 หลัก = C4 · ทช. = C5',
                      'source': 'OpenStreetMap Wiki · WikiProject Thailand/Roads (แก้ไขล่าสุด 19 ก.ค. 2568)', 'url': 'https://wiki.openstreetmap.org/wiki/WikiProject_Thailand/Roads',
                      'evidence': 'Benchmark interpretation: ข้อตกลงของชุมชน OSM ถนนแต่ละเส้นอาจถูกแท็กต่างจากข้อตกลง'},
        'drrEarlier': {'minYear': drr_prev_min_year, 'shown': sum(1 for x in rows_out if x[F['prevYear']]),
                       'note': 'แสดงเป็น “ค่าที่ ทช. เคยเผยแพร่” ไม่ใช่ยอดนับ: ตารางแต่ละปีงบลงค่าซ้ำปีก่อนเป็นส่วนใหญ่ และค่าของสายที่หายจากตารางปีถัดมามีกลุ่มค่าคล้ายค่าตั้งต้น (scripts/drr-earlier-tables.json)'},
        'notEstimated': {'exat': 'ระบบทางพิเศษที่ไม่มียอด 1 ระบบ: หน่วยเป็นคันต่อปีที่ด่าน และมีเพียง 7 ระบบให้เทียบ', 'c6': 'ซอยและถนนท้องถิ่น (OSM ระดับ C6): ไม่มีแหล่งใดในมือนับถนนระดับนี้',
                         'registers': 'เส้นของ กทม. พัทยา และเทศบาลนำร่อง: ไม่มีชั้นถนนที่เทียบกับชุดสอนได้ · ดูระดับของแนวเดียวกันในชั้นถนนใน OpenStreetMap', 'undrawn': 'ระเบียนที่ยังไม่มีแนวเส้น'},
        'inputs': inputs, 'checks': CHECKS,
    }
    out = {'meta': meta, 'sections': {'fields': fields, 'rows': rows_out},
           'osm': {'file': 'lines-osm.json', 'rows': len(osm_levels), 'levels': ''.join(str(v) for v in osm_levels),
                   'row': 'อักขระตัวที่ n คือระดับ (0–4) ของแถวที่ n ใน data/lines-osm.json'}}
    def public(o):
        if isinstance(o, dict):
            return {k: public(v) for k, v in o.items() if not str(k).startswith('_')}
        return [public(v) for v in o] if isinstance(o, list) else o

    target = Path(args.out) if args.out else data / 'estimates.json'
    target.write_text(json.dumps(public(out), ensure_ascii=False, separators=(',', ':')) + '\n', encoding='utf-8')
    print('wrote', target, target.stat().st_size, 'bytes')
    print(json.dumps({'counts': meta['counts'], 'km': meta['km'], 'publish': publish, 'gates': {k: v for k, v in gates.items() if k != 'tier2'}}, ensure_ascii=False))
    if not all(c['ok'] for c in CHECKS):
        sys.exit('a check failed')


if __name__ == '__main__':
    main()
