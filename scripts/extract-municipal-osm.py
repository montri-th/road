#!/usr/bin/env python3
"""CityMETER Road 0.4.0 · the named OpenStreetMap road ways inside the municipalities of the local-register pilot.

Owner 2026-12-05: approved proceeding immediately, on “จะใช้วิธีจับชื่อกับ OpenStreetMap กับถนนเทศบาลหรือไม่ โดยนำร่อง 4 แห่งก่อน”):
the roads a municipality lists in its own register (02_ROAD_RECORDS, no line of the agency) are drawn from the OSM
way(s) that carry the same name inside that municipality. This script only extracts the candidates; the matching rules
live in scripts/build-data.py (municipal pilot block) so every hold and match is counted in data/build-report.json.

Reads a Thailand OSM extract (.osm.pbf), the pilot outlines (a GeoJSON FeatureCollection with `dla` per feature, from
CityMETER production MUNICIPALITY outlines) and writes one JSON file: per outline, every road way (highway=* of the
classes below) that has a name tag and meets the outline buffered by BUFFER_M. Only ids, highway class, name tags and
geometry are kept; who maintains a road comes from the register, never from OSM. OSM data © OpenStreetMap
contributors, ODbL 1.0.

  python3 -I scripts/extract-municipal-osm.py --pbf thailand-261124.osm.pbf \
      --boundary municipal-pilot-boundaries-20261205.geojson --out municipal-osm-ways-20261205.json
"""
import argparse
import hashlib
import json
import math
from pathlib import Path

import osmium
from shapely.geometry import LineString, shape
from shapely.prepared import prep

BUFFER_M = 30  # a road on the outline belongs to both sides; the build clips each line to the outline itself
HIGHWAY = {'motorway', 'trunk', 'primary', 'secondary', 'tertiary', 'motorway_link', 'trunk_link', 'primary_link', 'secondary_link',
           'tertiary_link', 'unclassified', 'residential', 'living_street', 'service', 'road', 'track'}
NAME_TAGS = ('name', 'name:th', 'alt_name', 'old_name', 'official_name', 'loc_name', 'short_name')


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
    boundary = json.loads(Path(args.boundary).read_text(encoding='utf-8'))
    areas = []
    for f in boundary['features']:
        poly = shape(f['geometry'])
        lat = poly.centroid.y
        deg = BUFFER_M / (111320 * math.cos(math.radians(lat)))  # a buffer in degrees at the outline's latitude (display use)
        grown = poly.buffer(deg)
        areas.append({'dla': f['properties']['dla'], 'name': f['properties']['name'], 'test': prep(grown), 'box': grown.bounds, 'ways': []})
    header = osmium.io.Reader(args.pbf, osmium.osm.osm_entity_bits.NOTHING).header()
    stamp = header.get('osmosis_replication_timestamp') or header.get('timestamp') or ''
    fp = osmium.FileProcessor(args.pbf).with_locations().with_filter(osmium.filter.KeyFilter('highway'))
    for obj in fp:
        if not obj.is_way() or obj.tags.get('highway') not in HIGHWAY:
            continue
        names = {t: obj.tags.get(t) for t in NAME_TAGS if obj.tags.get(t)}
        if not names:
            continue
        try:
            coords = [(n.lon, n.lat) for n in obj.nodes]
        except osmium.InvalidLocationError:
            continue
        if len(coords) < 2:
            continue
        line = None
        for a in areas:
            minx, miny, maxx, maxy = a['box']
            if not any(minx <= x <= maxx and miny <= y <= maxy for x, y in coords):
                continue
            line = line or LineString(coords)
            if a['test'].intersects(line):
                a['ways'].append({'id': obj.id, 'highway': obj.tags.get('highway'), 'names': names, 'nameEn': obj.tags.get('name:en') or '',
                                  'oneway': obj.tags.get('oneway') or '', 'coords': [[round(x, 6), round(y, 6)] for x, y in coords]})
    for a in areas:
        a['ways'].sort(key=lambda w: w['id'])
    out = {
        'about': 'Named OpenStreetMap road ways meeting the outlines of the local-register pilot (CityMETER Road 0.4.0). '
                 'OSM data © OpenStreetMap contributors, ODbL 1.0.',
        'osm': {'file': Path(args.pbf).name, 'sha256': sha256_file(args.pbf), 'timestamp': stamp},
        'boundary': {'file': Path(args.boundary).name, 'sha256': sha256_file(args.boundary)},
        'bufferM': BUFFER_M, 'highway': sorted(HIGHWAY), 'nameTags': list(NAME_TAGS),
        'areas': {a['dla']: {'name': a['name'], 'ways': a['ways']} for a in areas},
    }
    Path(args.out).write_text(json.dumps(out, ensure_ascii=False, separators=(',', ':')), encoding='utf-8')
    print({a['dla']: len(a['ways']) for a in areas}, stamp)


if __name__ == '__main__':
    main()
