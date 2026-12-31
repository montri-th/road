#!/usr/bin/env python3
"""CityMETER Road 0.4.1 · the OpenStreetMap roads of classes C1–C5 that do NOT run along an agency line of the demo.

Owner 2026-12-05 11:23 (implement option 2 for the grey OSM layer, on Claude's option 2 of 10:5x): the grey OSM context of 0.4.0 drew every
motor road of the basemap tiles, and 88–93% of the length of classes C1–C4 (56% of C5) runs within 25 m of a DOH,
DRR or EXAT line the demo already draws, so one road showed twice and the grey line's “maintainer not known” was
wrong for most major roads. The basemap tiles carry no way ids, so they cannot be thinned per road. This script
builds our own grey layer for C1–C5 from the same Geofabrik extract as the municipal pilot instead: a way is
dropped when at least ALONG_SHARE of its length lies within NEAR_M of an agency line (sampled every STEP_M);
C6 (minor and service roads, about 3% along an agency line) stays on the basemap tiles.

Classes follow OpenMapTiles `transportation` (as the tiles and RoadDNA): motorway C1 · trunk C2 · primary C3 ·
secondary C4 · tertiary C5 (each *_link joins its class). Tunnels and highway areas are left out, as on the tiles.
Distances use x = lon·111320·cos(lat), y = lat·110574 (metres, a few percent inside Thailand — enough for a 25 m
corridor). Lines are simplified SIMPLIFY_M in a local projection and stored as Google encoded polylines (precision 5).
Ways the build draws as municipal or Pattaya register roads are removed later by scripts/build-data.py (it knows
which ways it used). OSM data © OpenStreetMap contributors, ODbL 1.0. Nothing here says who maintains a road.

0.5.0 (owner 2026-12-05 23:32: open data is used without asking, so the BMA map's lines are back on the page): with
--bma, the lines of the BMA official road map the build draws (layers สำนักการโยธา and สำนักงานเขต, private roads held,
as scripts/build-data.py BMA_LAYERS and BMA_PRIVATE) count as agency lines too, so a Bangkok road is not drawn twice.

  python3 -I scripts/extract-osm-context.py --pbf thailand-261124.osm.pbf --lines <dir of Road_*_lines.geojson.gz> \
      --bma Bangkok_Official_Road_Map_Lines_20261204.geojson.gz --out osm-context-c1c5-20261206.json
"""
import argparse
import gzip
import hashlib
import json
import math
from pathlib import Path

import numpy as np
import osmium
import shapely
from shapely import STRtree

NEAR_M, STEP_M, ALONG_SHARE, SIMPLIFY_M = 25.0, 20.0, 0.5, 15.0
CLASS_OF = {'motorway': 'motorway', 'motorway_link': 'motorway', 'trunk': 'trunk', 'trunk_link': 'trunk',
            'primary': 'primary', 'primary_link': 'primary', 'secondary': 'secondary', 'secondary_link': 'secondary',
            'tertiary': 'tertiary', 'tertiary_link': 'tertiary'}
CODE = {'motorway': 'C1', 'trunk': 'C2', 'primary': 'C3', 'secondary': 'C4', 'tertiary': 'C5'}
AGENCY_FILES = {'doh': 'Road_DOH_2568_lines.geojson.gz', 'drr': 'Road_DRR_FY2569_20261203.geojson.gz', 'exat': 'Road_EXAT_MOT_20261203.geojson.gz'}
BMA_LAYERS = {0, 1}          # สำนักการโยธา, สำนักงานเขต (scripts/build-data.py BMA_LAYERS)
BMA_PRIVATE = {'ส่วนบุคคล'}   # held by the build, so not an agency line here either


def sha256_file(path):
    h = hashlib.sha256()
    with open(path, 'rb') as f:
        for chunk in iter(lambda: f.read(1 << 20), b''):
            h.update(chunk)
    return h.hexdigest()


def proj(coords):
    a = np.asarray(coords, dtype=float)
    return np.column_stack((a[:, 0] * 111320.0 * np.cos(np.radians(a[:, 1])), a[:, 1] * 110574.0))


def encode_polyline(coords, precision=5):
    factor, out, prev = 10 ** precision, [], [0, 0]
    for lng, lat in coords:
        cur = [int(round(lat * factor)), int(round(lng * factor))]
        for i in (0, 1):
            v = cur[i] - prev[i]
            v = ~(v << 1) if v < 0 else v << 1
            while v >= 0x20:
                out.append(chr((0x20 | (v & 0x1f)) + 63))
                v >>= 5
            out.append(chr(v + 63))
        prev = cur
    return ''.join(out)


def simplify(coords):
    """Douglas–Peucker at SIMPLIFY_M in a projection local to the way, back to lon/lat exactly."""
    a = np.asarray(coords, dtype=float)
    lon0, lat0 = a[0]
    k = math.cos(math.radians(lat0))
    xy = np.column_stack(((a[:, 0] - lon0) * 111320.0 * k, (a[:, 1] - lat0) * 110574.0))
    kept = shapely.get_coordinates(shapely.simplify(shapely.linestrings(xy), SIMPLIFY_M))
    return [(round(lon0 + x / (111320.0 * k), 6), round(lat0 + y / 110574.0, 6)) for x, y in kept]


def agency_tree(lines_dir, bma=None):
    pieces, meta = [], {}
    files = {k: Path(lines_dir) / name for k, name in AGENCY_FILES.items()}
    if bma:
        files['bma'] = Path(bma)
    for key, path in files.items():
        meta[key] = {'file': path.name, 'sha256': sha256_file(path)}
        fc = json.loads(gzip.open(path, 'rt', encoding='utf-8').read())
        n = 0
        for f in fc['features']:
            if key == 'bma':
                p = f.get('properties') or {}
                if p.get('_layer_id') not in BMA_LAYERS or (p.get('ROAD_TYPE_1') or '').strip() in BMA_PRIVATE:
                    continue
            g = f.get('geometry') or {}
            parts = [g.get('coordinates')] if g.get('type') == 'LineString' else g.get('coordinates') if g.get('type') == 'MultiLineString' else []
            for part in parts or []:
                if not part or len(part) < 2:
                    continue
                p = proj([c[:2] for c in part])
                for i in range(0, len(p) - 1, 40):  # short pieces keep the tree's boxes tight
                    if len(p[i:i + 41]) >= 2:
                        pieces.append(shapely.linestrings(p[i:i + 41]))
            n += 1
        meta[key]['features'] = n
    return STRtree(pieces), meta


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--pbf', required=True)
    ap.add_argument('--lines', required=True)
    ap.add_argument('--bma', help='the BMA official road map lines (geojson.gz) the build draws (0.5.0)')
    ap.add_argument('--out', required=True)
    args = ap.parse_args()
    tree, agency_meta = agency_tree(args.lines, args.bma)
    header = osmium.io.Reader(args.pbf, osmium.osm.osm_entity_bits.NOTHING).header()
    stamp = header.get('osmosis_replication_timestamp') or header.get('timestamp') or ''
    counts = {c: {'osmWays': 0, 'osmKm': 0.0, 'alongWays': 0, 'alongKm': 0.0, 'keptWays': 0, 'keptKm': 0.0} for c in CODE.values()}
    ways, batch = [], []

    def flush():
        lines = [shapely.linestrings(b['xy']) for b in batch]
        lengths = shapely.length(lines)
        n = np.maximum(1, np.ceil(lengths / STEP_M).astype(int))
        idx = np.repeat(np.arange(len(lines)), n)
        frac = np.concatenate([(np.arange(k) + 0.5) / k for k in n])
        pts = shapely.line_interpolate_point(np.asarray(lines, dtype=object)[idx], frac, normalized=True)
        near = np.zeros(len(pts), dtype=bool)
        near[np.unique(tree.query(pts, predicate='dwithin', distance=NEAR_M)[0])] = True
        share = np.bincount(idx, weights=near, minlength=len(lines)) / n
        for b, length, s in zip(batch, lengths, share):
            c = counts[CODE[b['cls']]]
            km = float(length) / 1000
            c['osmWays'] += 1
            c['osmKm'] += km
            if s >= ALONG_SHARE:
                c['alongWays'] += 1
                c['alongKm'] += km
                continue
            c['keptWays'] += 1
            c['keptKm'] += km
            ways.append([b['id'], b['cls'], b['name'], b['nameEn'], encode_polyline(simplify(b['coords']))])
        batch.clear()

    fp = osmium.FileProcessor(args.pbf).with_locations().with_filter(osmium.filter.KeyFilter('highway'))
    for obj in fp:
        if not obj.is_way():
            continue
        cls = CLASS_OF.get(obj.tags.get('highway'))
        if not cls or obj.tags.get('tunnel', 'no') != 'no' or obj.tags.get('area') == 'yes':
            continue
        try:
            coords = [(nd.lon, nd.lat) for nd in obj.nodes]
        except osmium.InvalidLocationError:
            continue
        if len(coords) < 2:
            continue
        batch.append({'id': obj.id, 'cls': cls, 'name': obj.tags.get('name') or obj.tags.get('name:th') or '',
                      'nameEn': obj.tags.get('name:en') or '', 'coords': coords, 'xy': proj(coords)})
        if len(batch) >= 20000:
            flush()
    if batch:
        flush()
    ways.sort(key=lambda w: w[0])
    out = {
        'about': 'OpenStreetMap roads C1–C5 not along an agency line of CityMETER Road (DOH, DRR, EXAT and, with --bma, the BMA map; scripts/extract-osm-context.py)',
        'osm': {'file': Path(args.pbf).name, 'sha256': sha256_file(args.pbf), 'timestamp': stamp, 'license': 'ODbL 1.0',
                'attribution': '© OpenStreetMap contributors'},
        'agencyLines': agency_meta,
        'rule': {'nearM': NEAR_M, 'stepM': STEP_M, 'alongShare': ALONG_SHARE, 'simplifyM': SIMPLIFY_M, 'precision': 5,
                 'classes': CODE, 'highway': CLASS_OF, 'left out': 'tunnel ≠ no, area = yes'},
        'counts': {c: {k: round(v, 1) if k.endswith('Km') else v for k, v in d.items()} for c, d in counts.items()},
        'row': '[OSM way id, OpenMapTiles class, name, name:en, encoded polyline (lat/lng, precision 5)]',
        'ways': ways,
    }
    Path(args.out).write_text(json.dumps(out, ensure_ascii=False, separators=(',', ':')) + '\n', encoding='utf-8')
    print(json.dumps({'counts': out['counts'], 'ways': len(ways), 'bytes': Path(args.out).stat().st_size}, ensure_ascii=False, indent=1))


if __name__ == '__main__':
    main()
