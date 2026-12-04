#!/usr/bin/env python3
"""CityMETER Road 0.3.0 · the OpenStreetMap ways that draw the Pattaya City roads of scripts/pattaya-roads.json.

Reads a Thailand OSM extract (.osm.pbf, e.g. Geofabrik thailand-261124.osm.pbf), the NSO survey polygon of Pattaya
(Pattaya_Road_NSO_SurveyBoundary_20261204.geojson, OBJECTID 2120, SHA-256 in 28_PATTAYA_ROADS' source files) and the
crosswalk, and writes one JSON file: per crosswalk road, the OSM ways whose `name` is one of its OSM names and whose
line meets the polygon. Only geometry and names are kept (OSM ids, highway class, name, name:en); who maintains a road
comes from the evidence rows, never from OSM. The output is an input of scripts/build-data.py (--raw); its SHA-256 is
recorded in data/build-report.json. OSM data © OpenStreetMap contributors, ODbL 1.0.

  python3 -I scripts/extract-pattaya-osm.py --pbf thailand-261124.osm.pbf \
      --boundary Pattaya_Road_NSO_SurveyBoundary_20261204.geojson --out pattaya-osm-lines-20261204.json
"""
import argparse
import hashlib
import json
from pathlib import Path

import osmium
from shapely.geometry import LineString, shape
from shapely.prepared import prep

CROSSWALK = Path(__file__).with_name('pattaya-roads.json')


def sha256_file(path):
    h = hashlib.sha256()
    with open(path, 'rb') as f:
        for chunk in iter(lambda: f.read(1 << 20), b''):
            h.update(chunk)
    return h.hexdigest()


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--pbf', required=True)
    ap.add_argument('--boundary', required=True)
    ap.add_argument('--out', required=True)
    args = ap.parse_args()
    crosswalk = json.loads(CROSSWALK.read_text(encoding='utf-8'))
    wanted = {}
    for road in crosswalk['roads']:
        for name in road['osm']:
            wanted[name] = road['key']
    boundary = json.loads(Path(args.boundary).read_text(encoding='utf-8'))
    poly = shape(boundary['features'][0]['geometry'])
    inside = prep(poly)
    minx, miny, maxx, maxy = poly.bounds
    header = osmium.io.Reader(args.pbf, osmium.osm.osm_entity_bits.NOTHING).header()
    stamp = header.get('osmosis_replication_timestamp') or header.get('timestamp') or ''
    roads = {road['key']: {'osmNames': road['osm'], 'ways': []} for road in crosswalk['roads']}
    fp = osmium.FileProcessor(args.pbf).with_locations().with_filter(osmium.filter.KeyFilter('highway'))
    for obj in fp:
        if not obj.is_way():
            continue
        name = obj.tags.get('name')
        key = wanted.get(name)
        if not key:
            continue
        try:
            coords = [(n.lon, n.lat) for n in obj.nodes]
        except osmium.InvalidLocationError:
            continue
        if len(coords) < 2 or not any(minx <= x <= maxx and miny <= y <= maxy for x, y in coords):
            continue
        if not inside.intersects(LineString(coords)):
            continue
        roads[key]['ways'].append({'id': obj.id, 'highway': obj.tags.get('highway'), 'name': name, 'nameEn': obj.tags.get('name:en') or '',
                                   'coords': [[round(x, 6), round(y, 6)] for x, y in coords]})
    for road in roads.values():
        road['ways'].sort(key=lambda w: w['id'])
    out = {
        'about': 'OpenStreetMap ways drawing the Pattaya City roads of scripts/pattaya-roads.json (CityMETER Road 0.3.0). OSM data © OpenStreetMap contributors, ODbL 1.0.',
        'osm': {'file': Path(args.pbf).name, 'sha256': sha256_file(args.pbf), 'timestamp': stamp},
        'boundary': {'file': Path(args.boundary).name, 'sha256': sha256_file(args.boundary)},
        'crosswalkSha256': sha256_file(CROSSWALK),
        'roads': roads,
    }
    Path(args.out).write_text(json.dumps(out, ensure_ascii=False, separators=(',', ':')), encoding='utf-8')
    print({k: len(v['ways']) for k, v in roads.items() if v['osmNames']}, stamp)


if __name__ == '__main__':
    main()
