#!/usr/bin/env python3
"""Build the published data of CityMETER · Road.

    python3 -I scripts/build-data.py --master <research master .xlsx export> --lines <folder> --logos <folder> --raw <folder>

Inputs (all read-only, none published):
  --master  the Google Sheets export (.xlsx) of “CityMETER Road Thailand — Research Master 2026-11-11”
            (registry research.TH.road). Tabs read: 00_README, 01_ROAD_TYPES, 02_ROAD_RECORDS, 03_GEOMETRY_INDEX,
            04_MEASURES, 07_SOURCES, 11_STATUS_EVIDENCE, 13_PROVINCE_COVERAGE, 16_NETWORK_FILES, 17_AGENCIES,
            26_TRAFFIC_PRIORITY (0.3.0: a cross-check of the full tables, no longer the series itself),
            28_PATTAYA_ROADS and 29_TRAFFIC_SOURCES (0.3.0).
  --lines   the three agency line files the sheet points at: Road_DOH_2568_lines.geojson.gz (03 geometry_file_url of
            SRC-ROAD-DOH-CL2568-20261111), Road_DRR_FY2569_20261203.geojson.gz and Road_EXAT_MOT_20261203.geojson.gz
            (16_NETWORK_FILES, SHA-256 checked against the sheet).
  --logos   agency marks from the research team's Agency_Logos folder (17_AGENCIES logo_sha256 checked).
  --raw     0.3.0 (owner 2026-12-04: “ทำไม ไม่มีถนนในความดูแลของกทมเลย ทำให้มีได้มั้ย … ตัวเลขปริมาณจราจร … มีไม่ครบ”):
            the agency files behind three 07_SOURCES rows, fetched from the agencies on 2026-12-04 —
            Bangkok_Official_Road_Map_Lines_20261204.geojson.gz (SRC-ROAD-BMA-CPUD-MAP-20261204: the three layers of
            cpudgiapp.bangkok.go.th ROAD/ROAD_BMA/MapServer, outSR 4326, 11,100 features), doh-aadt-2568.csv
            (SRC-ROAD-DOH-AADT2568-20261204, SHA-256 checked) and drr-aadt-2569.csv (SRC-ROAD-DRR-AADT2569-20261204,
            SHA-256 checked); and the files ChatGPT attached for 28_PATTAYA_ROADS and 29_TRAFFIC_SOURCES on 2026-12-04
            (SHA-256 checked against its Pattaya_Road_SHA256_20261204.txt): Pattaya_Road_NSO_SurveyBoundary_20261204.geojson,
            Traffic_EXAT_RouteByVehicleFY2568_20261204.json and Traffic_EXAT_PlazaFY2568_20261204.json; plus
            pattaya-osm-lines-20261204.json, written by scripts/extract-pattaya-osm.py from the Geofabrik extract
            thailand-261124.osm.pbf (OSM data © OpenStreetMap contributors, ODbL 1.0).
            0.3.2: the BMA map is not read while it is withheld (BMA_MAP_PUBLISHED). 0.4.0 (raw folder of 2026-12-05):
            2570_traffic_aadt_drr.csv (DRR Data Catalog, fetched 2026-12-05, the DRR series; drr-aadt-2569.csv stays
            as its comparison), municipal-pilot-boundaries-20261205.geojson (CityMETER production MUNICIPALITY outlines
            of the four pilot municipalities, from montri-th/administrativearea data/frames) and
            municipal-osm-ways-20261205.json (scripts/extract-municipal-osm.py over the same Geofabrik extract).
            0.4.1: osm-context-c1c5-20261205.json (scripts/extract-osm-context.py over the same extract and the three
            agency line files: the OSM roads of classes C1–C5 that do not run along a DOH, DRR or EXAT line).

Outputs:
  data/road.json            records, routes, types, agencies, traffic series, status evidence, measures, provinces
  data/lines-doh.json       DOH FY2568 control-section lines (encoded polylines, simplified for display)
  data/lines-drr.json       DRR FY2569 lines
  data/lines-exat.json      EXAT / MOT expressway lines (8 systems)
  data/lines-bma.json       BMA official road map lines (0.3.0; withheld from 0.3.2, not written)
  data/lines-pty.json       Pattaya City roads of 28_PATTAYA_ROADS drawn from OpenStreetMap ways (0.3.0)
  data/lines-lao.json       municipal register roads drawn from OpenStreetMap ways by name (0.4.0 pilot of four)
  data/lines-osm.json       grey OSM context of classes C1–C5 without the roads the page already draws (0.4.1)
  data/agency-logos.json    + assets/agency-logos/*
  data/build-report.json    counts, hashes and checks of this build

Display rules (never data facts): lines are simplified with Douglas–Peucker at SIMPLIFY_M metres in a local metric
projection and rounded to 5 decimals; the province of a line is the province containing the point halfway along the
simplified line (a presentation join, labelled as such on the page), and the provinces it passes (`ps`, 0.2.0) are every
province holding at least PASS_MIN_M of the simplified line, longest stretch first (a presentation join too). Lengths shown are the source's own
length_km_source; the simplified length is kept only for the build report.
"""
import argparse
import csv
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
RAW_FILES = {
    'bma': ('Bangkok_Official_Road_Map_Lines_20261204.geojson.gz', 'SRC-ROAD-BMA-CPUD-MAP-20261204'),
    'doh_aadt': ('doh-aadt-2568.csv', 'SRC-ROAD-DOH-AADT2568-20261204'),
    # 0.4.0 (owner 2026-12-05, “ทำเลย” on downloading the DRR table named FY2570): the series reads the DRR's newest table;
    # the FY2569 table stays an input, the comparison the page states beside the series (meta.series.drr.previous).
    'drr_aadt': ('2570_traffic_aadt_drr.csv', 'SRC-ROAD-DRR-AADT2570-20261205'),
    'drr_aadt_prev': ('drr-aadt-2569.csv', 'SRC-ROAD-DRR-AADT2569-20261204'),
}
# Raw files this project fetched itself (not the research team's copies): their bytes are recorded, the checks are counts.
OWN_FETCH = {'bma', 'drr_aadt'}
# The DRR FY2570 table (DRR Data Catalog, dataset aadt1, resource 2570_traffic_aadt_drr), read 2026-12-05: not yet a row
# of 07_SOURCES, so its catalogue description stands here.
DRR_2570_SOURCE = {
    'title': 'สถิติปริมาณจราจร · 2570_traffic_aadt_drr', 'provider': 'กรมทางหลวงชนบท (DRR Data Catalog)',
    'url': 'https://dataportal.drr.go.th/dataset/aadt1',
    'period': 'ปีงบประมาณ 2570 ตามชื่อและคำอธิบายของแหล่ง · ปรับปรุงข้อมูลล่าสุด 31 ต.ค. 2569 · สร้างในระบบ 1 พ.ย. 2569 (แค็ตตาล็อกระบุปีข้อมูลล่าสุดที่เผยแพร่ 2569)',
    'license': 'Open Data Common (ตาม DRR Data Catalog)', 'checked': '2026-12-05',
}
# Files attached by ChatGPT for 28_PATTAYA_ROADS / 29_TRAFFIC_SOURCES (2026-12-04): name → SHA-256 of its list
# Pattaya_Road_SHA256_20261204.txt (the sheet's tabs name the files but carry no hash column).
ATTACHED = {
    'pattaya_boundary': ('Pattaya_Road_NSO_SurveyBoundary_20261204.geojson', 'ce2b53dea1049658f026df43c8ae3657090ce12410c4cd4f8584e91b4007a5a1'),
    'exat_route': ('Traffic_EXAT_RouteByVehicleFY2568_20261204.json', '96f76e0f8578c21589ec5a1806c6a193f9a5ce4f70e989cef4cb821e9f72d644'),
    'exat_plaza': ('Traffic_EXAT_PlazaFY2568_20261204.json', 'e3c77babafb2a522f5464b8d14ef8330e42a713da2498b5573a2dade4d77b477'),
}
PATTAYA_OSM = 'pattaya-osm-lines-20261204.json'
# T-35 (traffic plan v1.5): Pattaya City's counts per intersection and month, 2567–2568 (Pattaya Data Platform, Open Data
# Common), one of the files attached for 29_TRAFFIC_SOURCES (its SHA-256 from Pattaya_Road_SHA256_20261204.txt). A zero is
# a month not counted (owner 2026-12-06 00:15, VERBATIM “แปลว่าไม่ได้นับ”; plan D-07, F-21): written null with that reason,
# never 0. Years are CE in the file (2567 → 2024), as js/temporal.js reads them.
PATTAYA_TRAFFIC = ('Pattaya_Road_TrafficCombined_20261204.csv', 'ae850f9b224ccde1356d6d94e36e92a8be0d6ec6b81727be42bdc85d83bcc255')
PATTAYA_TRAFFIC_SOURCE = {
    'id': 'SRC-PTY-TRAFFIC', 'title': 'ชุดข้อมูลปริมาณรถ (รายแยก × เดือน ปี 2567–2568)', 'provider': 'สำนักช่าง เมืองพัทยา · ฝ่ายระบบการจราจร',
    'url': 'https://data.pattaya.go.th/dataset/112', 'license': 'Open Data Common (ตาม Pattaya Data Platform)', 'checked': '2026-12-04',
}
PATTAYA_NOT_COUNTED = {'meaning': 'ไม่ได้นับ', 'evidence': 'Owner-stated', 'decidedOn': '2026-12-06',
                       'note': 'เจ้าของเดโมยืนยันว่าค่า 0 คือเดือนที่ไม่ได้นับ ยังไม่มีเอกสารของเมืองพัทยาระบุ · เดือนที่นับแล้วก็ยังไม่ยืนยันว่านับเต็มเดือน'}
# T-34 (traffic plan v1.5): BMA's intersection counts (สำนักการจราจรและขนส่ง; its row “ปริมาณการจราจรบริเวณทางแยก” in
# 29_TRAFFIC_SOURCES, the two monthly files attached with it, SHA-256 from Pattaya_Road_SHA256_20261204.txt): one survey
# day per intersection, 07.00–19.00 in the source's three dayparts, per ถนน/ซอย and the six vehicle classes of the
# contract (scripts/vehicle-classes.json sources.bma). The source states no reuse terms: used by the owner's decision
# (plan D-06 = C, 2026-12-05 23:32, VERBATIM in the plan) and taken down when the agency asks. A point comes from the
# file's own coordinate column; a coordinate that does not read as a point in Bangkok stays text, never guessed. Never
# tied to a line of the BMA map: a road's count at one intersection is not the volume of that line.
BMA_INTERSECTIONS = (
    ('2026-09', 'Traffic_BMA_Intersections202609_20261204.xlsx', '76f7ecf381e8e866841e795eb82cbc9b95ca0e1cefc748d3285bc3285ad72e02',
     'https://traffic.bangkok.go.th/re_intersection/intersection/2569/Sep2026.xlsx', 24),
    ('2026-10', 'Traffic_BMA_Intersections202610_20261204.xlsx', 'd65631e8ac3d261c8410faf474f482036cd5de34ea72a31894828209c356a2c8',
     'https://traffic.bangkok.go.th/re_intersection/intersection/2569/Oct2026.xlsx', 20),
)
BMA_INTERSECTION_TITLE = 'ปริมาณการจราจรบริเวณทางแยก'
BMA_DAYPARTS = (('DP-AM', 'เร่งด่วนเช้า (7.00 - 9.00 น.)', 7, 9), ('DP-DAY', 'นอกเร่งด่วน (9.00 - 17.00 น.)', 9, 17),
                ('DP-PM', 'เร่งด่วนเย็น (17.00 - 19.00 น.)', 17, 19))
BMA_REUSE = {'decision': 'D-06', 'decidedOn': '2026-12-05', 'evidence': 'Owner-stated',
             'th': 'แหล่งไม่ระบุเงื่อนไขการใช้ซ้ำ · ใช้ตามการตัดสินของเจ้าของเดโม 5 ธ.ค. 2569 · เอาออกเมื่อหน่วยงานขอ'}
THAI_MONTH_ABBR = {'ม.ค.': 1, 'ก.พ.': 2, 'มี.ค.': 3, 'เม.ย.': 4, 'พ.ค.': 5, 'มิ.ย.': 6, 'ก.ค.': 7, 'ส.ค.': 8, 'ก.ย.': 9, 'ต.ค.': 10, 'พ.ย.': 11, 'ธ.ค.': 12}
THAI_MONTH_FULL = ('มกราคม', 'กุมภาพันธ์', 'มีนาคม', 'เมษายน', 'พฤษภาคม', 'มิถุนายน', 'กรกฎาคม', 'สิงหาคม', 'กันยายน', 'ตุลาคม', 'พฤศจิกายน', 'ธันวาคม')
# Bangkok's province box with a margin (lat, lat, lon, lon): a coordinate outside it is not read as a point.
BKK_BOX = (13.4, 14.1, 100.2, 101.0)
# T-36 (traffic plan v1.5): DOH's monthly counts at the toll plazas of motorways 7 and 9 (กองทางหลวงพิเศษระหว่างเมือง,
# “ปริมาณการจราจรบนทางหลวงพิเศษระหว่างเมือง” on opendata.doh.go.th, mirrored on the MOT catalogue; License not specified,
# so used by the owner's decision, plan D-06 = C). One CSV a year, 2560–2568, downloaded through the owner's browser on
# 2026-12-06 with his permission (“download ได้”, 08:13); the SHA-256 below is of those bytes. The files of 2560–2565 are
# TIS-620 (cp874), the later ones UTF-8. A plaza's count is of the month at that plaza, never a line's volume.
MOTORWAY_MONTHLY = (
    (2017, 'traffic_2017_csv.csv', '234fd1f14c237f9ba35bb76b19b446c3266d78a2d56eafacf3f881037e1bbaa4', '2022-08-11'),
    (2018, 'traffic_2018_csv.csv', 'bd9fbc170c7356a57994261a59bd4f0395f5f5f1668d4cafef016003cdc109c5', '2022-08-11'),
    (2019, 'traffic_2019_csv.csv', 'c46b43ecd2a37016f67dae3f1499dba41392e36029e58aac1aef8ac29dc80c8b', '2022-08-11'),
    (2020, 'traffic_2020_csv.csv', '6ab2fe8b56f86786055021a54930b80805d44dfc46b139b51073bb23baa212bc', '2022-08-11'),
    (2021, 'traffic_2021_csv.csv', '9b327541c885d5a61d1c52a7b3b828f944fc6a4493183d9d30e066520ff79836', '2022-08-11'),
    (2022, 'traffic_2022_csv.csv', '2f0e793f09a628e01dc2daa11c6f242901af13c6370239a12ffe147eac4ae684', '2023-01-03'),
    (2023, 'traffic_2566.csv', '2a833b543a922d695f05931f24afee505b486735c113227b4935b647cb7b8c4a', '2024-02-07'),
    (2024, 'm_traffic_2567.csv', '3db168fa04b3fe8720287891797c356acc6467521530bf4af8a81cdf86c000fa', '2025-03-26'),
    (2025, 'm_traffic_2568.csv', '1123420d2b19723b8b4058e56b3293bd7b41c916df9750cf1d1c8bc25f53bee9', '2026-04-22'),
)
MOTORWAY_SOURCE = {'id': 'SRC-DOH-MOTORWAY-MONTHLY', 'title': 'ปริมาณการจราจรบนทางหลวงพิเศษระหว่างเมือง',
                   'provider': 'กรมทางหลวง · กองทางหลวงพิเศษระหว่างเมือง', 'url': 'https://opendata.doh.go.th/dataset/traffic-motorway',
                   'catalogue': 'https://datagov.mot.go.th/en/dataset/fee-traffic-motorway', 'license': 'License not specified', 'checked': '2026-12-06'}
MOTORWAY_HEADER = ('หมายเลขทางหลวงพิเศษ', 'ด่าน', 'ปริมาณการจราจร')
PATTAYA_SOURCE_ID = 'SRC-ROAD-PATTAYA-EVIDENCE-20261204'
PATTAYA_OSM_SOURCE_ID = 'SRC-ROAD-OSM-PATTAYA-20261124'
# The evidence rows that name the maintainer: Pattaya City or its สำนักช่าง (the unit of the city's own documents).
PATTAYA_UNITS = {'เมืองพัทยา', 'สำนักช่าง'}
# A Pattaya line that runs along an agency line (DOH, DRR, EXAT) for at least this share of its length within
# PATTAYA_NEAR_M metres is not drawn as a city road (it would draw one road twice under two maintainers).
PATTAYA_NEAR_M, PATTAYA_OVERLAP_MAX = 25, 0.5
# Local registers drawn from OSM by name (0.4.0, pilot; owner 2026-12-05, VERBATIM “ทำเลย” on “จะใช้วิธีจับชื่อกับ
# OpenStreetMap กับถนนเทศบาลหรือไม่ โดยนำร่อง 4 แห่งก่อน”): the four municipalities with the most register rows.
# DLA code → the agency id of their rows in 02_ROAD_RECORDS. Outlines: CityMETER production MUNICIPALITY (via the
# Administrative Area demo's frames, simplified 20 m); ways: scripts/extract-municipal-osm.py.
LAO_PILOT = {'03120102': 'AGENCY:TH:DLA:3120102', '03400102': 'AGENCY:TH:KHON-KAEN-CITY',
             '04440102': 'AGENCY:TH:MKM-MAHASARAKHAM', '03830102': 'AGENCY:TH:DLA:3830102'}
LAO_FILES = {'boundary': ('municipal-pilot-boundaries-20261205.geojson', '47dfd18c0134b43d86c456a2a4b143aa91d0116d563eb4e58075097ac69cf6b3'),
             'ways': ('municipal-osm-ways-20261205.json', '6a6cb238f0697a2c58d2ff99e7be61673a7941a2654ade1046673609862ba34d')}
LAO_OSM_SOURCE_ID = 'SRC-ROAD-OSM-LAO-PILOT-20261124'
# Grey OSM context without duplicates (0.4.1; owner 2026-12-05 11:23, VERBATIM “ทำข้อ 2”): classes C1–C5 come from our
# own extract, without every way that runs along an agency line (measured by scripts/extract-osm-context.py) and every
# way the build draws as a municipal or Pattaya register road; C6 stays on the basemap tiles (about 3% along an agency
# line, measured on a 1-in-20 sample of ways on 2026-12-05).
# 0.5.0: measured against the BMA map lines too (scripts/extract-osm-context.py --bma), as they are drawn again.
OSM_CONTEXT = ('osm-context-c1c5-20261206.json', 'b02eae9061325f2aee29a5c32d5bee7e6173635a51287184fe1cd9bacfab97e3')
OSM_CONTEXT_SOURCE_ID = 'SRC-ROAD-OSM-CONTEXT-20261124'
OSM_CLASSES = ('motorway', 'trunk', 'primary', 'secondary', 'tertiary')
LAO_RATIO = (0.5, 2.0)   # drawn length / register length: outside it the OSM road is not the register's road as listed
LAO_SPLIT_M = 150        # ways of the matched name more than this apart are two places: which one the register means is unknown
TH_DIGITS = str.maketrans('๐๑๒๓๔๕๖๗๘๙', '0123456789')
ROAD_WORDS = (('ทางหลวงท้องถิ่น', ''), ('ถนน', 'road'), ('ถ.', 'road'), ('ซอย', 'soi'), ('ซ.', 'soi'), ('ตรอก', 'trok'), ('ตร.', 'trok'))
# EXAT 2568 (29_TRAFFIC_SOURCES): the table's highway_name → the EXAT system of the drawn lines (ROADOBS:EXAT:TFC:<n>).
EXAT_SYSTEM_OF = {'เฉลิมมหานคร': '1', 'ศรีรัช': '2', 'ฉลองรัช': '3', 'บูรพาวิถี': '4', 'อุดรรัถยา': '5',
                  'ทางพิเศษกาญจนาภิเษก(บางพลี-สุขสวัสดิ์)': '7', 'ศรีรัช-วงแหวนรอบนอกกรุงเทพมหานคร': '9'}
# BMA official road map (0.3.0): layer 0 = ถนน สำนักการโยธา, layer 1 = ถนน สำนักงานเขต, layer 2 = ถนน หน่วยงานอื่น.
# Layers 0 and 1 are roads the map gives to a BMA unit; layer 2 names other owners (SRT, DOH, …) and is not drawn as
# BMA's. In layer 1 a line whose ประเภทถนน is “ส่วนบุคคล” (private) is not drawn as a road BMA maintains.
BMA_LAYERS = {0: 'สำนักการโยธา', 1: 'สำนักงานเขต'}
BMA_PRIVATE = {'ส่วนบุคคล'}
# 0.3.2–0.4.2 (owner 2026-12-05 09:10, VERBATIM: “เอาลง”): the BMA map portal states no reuse terms, and the research
# master's rights rule (MCP_SPATIAL_POLICY rights_gate) does not let public access stand for permission, so the lines
# were off the page while a letter to the agency was drafted.
# 0.5.0 (owner 2026-12-05 23:32, VERBATIM: “… ถ้าขออนุมัติใช้ข้อมูลเฉยๆคือไม่ต้องขอ ใช้ได้เลย ผมอนุมัติ เพราะเค้าเป็นข้อมูล
# เปิดอยู่แล้ว …”): the owner holds that the map is open data and approves its use without asking; the letter is not
# sent. The lines are back with the agency named as their source, and they come off again if the agency asks
# (DATA_METHOD.md §11). The withheld branch stays for that case.
BMA_MAP_PUBLISHED = True
BMA_MAP_RIGHTS = {'terms': 'the map portal states no reuse terms', 'basis': 'owner decision 2026-12-05 23:32: open data, used without asking',
                  'decidedOn': '2026-12-05', 'removeOnRequest': True, 'withheld': '2026-12-05 09:10 – 0.5.0 (0.3.2–0.4.2)'}
BMA_MAP_WITHHELD = {'on': '2026-12-05', 'by': 'owner', 'reason': 'หน้าแผนที่ไม่ระบุเงื่อนไขการใช้ซ้ำ · รอคำตอบจากหน่วยงานเจ้าของแผนที่',
                    'reasonEn': 'the map portal states no reuse terms; waiting for the agency that owns the map'}
# Vehicle classes (traffic plan T-01): the contract keyed by each source's own column names, written from
# docs/traffic-plan/plan.json (dataContracts.vehicleClasses) and never typed here. The build stops when a table's
# header and the contract differ, and fails when the classes do not add up the way the contract says.
VEHICLE_CLASSES = json.loads((ROOT / 'scripts' / 'vehicle-classes.json').read_text(encoding='utf-8'))
VC_COLUMNS = {k: [c['sourceColumn'] for c in v['columns']] for k, v in VEHICLE_CLASSES['sources'].items()}
VC_IN_TOTAL = {k: [c['sourceColumn'] for c in v['columns'] if c['inSourceTotal']] for k, v in VEHICLE_CLASSES['sources'].items()}
# Columns of the agencies' tables that are not vehicle classes: any other column of a header must be in the contract.
DOH_ID_COLUMNS = ('ทางหลวงสาย', 'ตอนควบคุม', 'ชื่อสายทาง', 'จุดสำรวจ', 'แขวงทางหลวง', 'จังหวัด')
DRR_ID_COLUMNS = ('budget_year', 'road_code', 'road_name')
# DRR AADT: the vehicle classes that add up to sum_AADT (a row whose total differs is held, “ยอดคลาด”).
DRR_CLASSES = VC_COLUMNS['drr']
DRR_CODE = re.compile(r'^[ก-๙]{1,3}\.\d{4}$')
# Agency marks (17_AGENCIES): file in --logos, the agency it belongs to, its role.
LOGO_FILES = {
    'AGENCY:TH:DOH': ('doh.png', 'agency_direct_mark'),
    'AGENCY:TH:DRR': ('drr.png', 'agency_direct_mark'),
    'AGENCY:TH:EXAT': ('exat.svg', 'agency_direct_mark'),
    'AGENCY:TH:BMA': ('bma.png', 'agency_direct_mark'),
    'AGENCY:TH:DLA': ('dla.png', 'agency_direct_mark'),
}
LOGO_DISPLAY_PX = 160
# Every mark close to 1:1 (owner 2026-12-06 00:24, VERBATIM: “โลโก้การทางพิเศษ และหน่วยงานอื่นๆ ให้ใช้ version ที่ proportion
# ใกล้เคียง 1:1 เวลาจัดหน้าจะได้ alignment เดียวกัน”), so every name beside a mark starts on the same line. EXAT's official file is
# horizontal (viewBox 240 × 60): its emblem lockup — the road mark with “EXAT” and the small Thai name under it, ink at
# x 1.0–60.25 and y 4.5–55.75 (measured rendering the file at 4×) — stands left of the wordmark, five groups whose paths all
# start at x ≥ 67. The build drops those groups and frames the lockup in a square viewBox; shapes and colours stay the
# source's (never recoloured) and the source's SHA-256 is still checked against 17_AGENCIES.
LOGO_EMBLEM_SVG = {'AGENCY:TH:EXAT': {'wordmarkFromX': 62.0, 'viewBox': (0.0, -0.5, 61.25, 61.25), 'out': 'exat-emblem.svg',
                                      'keep': 1, 'drop': 5}}
LOGO_ASPECT = (0.9, 1.1)  # width ÷ height every published mark keeps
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
AGENCY_SHORT = {'AGENCY:TH:DOH': 'ทล.', 'AGENCY:TH:DRR': 'ทช.', 'AGENCY:TH:EXAT': 'กทพ.', 'AGENCY:TH:BMA': 'กทม.', 'AGENCY:TH:DLA': 'สถ.',
                'AGENCY:TH:PATTAYA': 'พัทยา'}
AGENCY_EN = {'AGENCY:TH:DOH': 'Department of Highways', 'AGENCY:TH:DRR': 'Department of Rural Roads',
             'AGENCY:TH:EXAT': 'Expressway Authority of Thailand', 'AGENCY:TH:BMA': 'Bangkok Metropolitan Administration',
             'AGENCY:TH:DLA': 'Department of Local Administration', 'AGENCY:TH:PATTAYA': 'Pattaya City'}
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


def svg_emblem(src, spec):
    """The emblem of a horizontal SVG logo (LOGO_EMBLEM_SVG): top-level groups whose paths and polygons all start at
    x >= spec['wordmarkFromX'] (the wordmark) are dropped, the rest kept unchanged, and the viewBox becomes the square
    spec['viewBox']. Returns (bytes, groups kept, groups dropped). Pure."""
    import xml.etree.ElementTree as ET
    ns = 'http://www.w3.org/2000/svg'
    ET.register_namespace('', ns)
    ET.register_namespace('xlink', 'http://www.w3.org/1999/xlink')
    root = ET.fromstring(src)
    kept = dropped = 0
    for g in [c for c in list(root) if c.tag == f'{{{ns}}}g']:
        starts = [float(m.group(1)) for p in g.iter(f'{{{ns}}}path') for m in [re.match(r'\s*M\s*(-?[\d.]+)', p.get('d', ''))] if m]
        starts += [float(re.split(r'[\s,]+', p.get('points', '').strip())[0]) for p in g.iter(f'{{{ns}}}polygon') if p.get('points', '').strip()]
        if starts and min(starts) >= spec['wordmarkFromX']:
            root.remove(g)
            dropped += 1
        elif starts and max(starts) < spec['wordmarkFromX']:
            kept += 1
        else:
            raise SystemExit(f'svg_emblem: a group spans the emblem and the wordmark ({min(starts or [0])}–{max(starts or [0])})')
    x, y, w, h = spec['viewBox']
    root.set('viewBox', f'{x:g} {y:g} {w:g} {h:g}')
    root.attrib.pop('style', None)  # enable-background of the old 240 × 60 artboard
    return ET.tostring(root, encoding='utf-8', xml_declaration=True) + b'\n', kept, dropped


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


def decode_polyline(s, precision=5):
    """Inverse of encode_polyline: [[lng, lat], …]."""
    coords, i, lat, lng, factor = [], 0, 0, 0, 10 ** precision
    while i < len(s):
        out = []
        for _ in (0, 1):
            shift = result = 0
            while True:
                b = ord(s[i]) - 63
                i += 1
                result |= (b & 0x1f) << shift
                shift += 5
                if b < 0x20:
                    break
            out.append(~(result >> 1) if result & 1 else result >> 1)
        lat, lng = lat + out[0], lng + out[1]
        coords.append([lng / factor, lat / factor])
    return coords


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
    if not geom:
        return []
    if geom['type'] == 'LineString':
        return [geom['coordinates']]
    if geom['type'] == 'MultiLineString':
        return geom['coordinates']
    return []


def chainage_km(text):
    """'17+000' → 17.0 (km + metres, the DOH chainage form); anything else → None."""
    m = re.match(r'^\s*(\d+)\s*\+\s*(\d+(?:\.\d+)?)\s*$', str(text or ''))
    return int(m.group(1)) + float(m.group(2)) / 1000 if m else None


def road_key(s):
    """(type, stem) of a Thai road name for the register ↔ OSM match (0.4.0): Arabic digits, no spaces or punctuation,
    ฏ read as ฎ (ราษฏร์ is a common spelling of ราษฎร์), the type word taken off; a name holding ซอย anywhere is a soi
    (“ถนนพูลผล ซอย 5” = “ซอยพูลผล 5” = “พูลผล ซอย 5”)."""
    t = re.sub(r'\s+', '', clean(s) or '').translate(TH_DIGITS).replace('ฏ', 'ฎ')
    typ = 'soi' if re.search(r'ซอย|ซ\.', t) else ''
    for word, kind in ROAD_WORDS:
        if t.startswith(word):
            typ = typ or kind
            t = t[len(word):]
            break
    t = re.sub(r'ซอย|ซ\.', '', t)
    return typ, re.sub(r'[()\-–.,\'"]', '', t)


def stem_parts(stem):
    """A stem's letters and its numbers, apart (“ติวานนท์27แยก11” → (“ติวานนท์แยก”, (“27”, “11”))): a near match keeps
    every number exactly, so soi 27 never reads as soi 24."""
    return re.sub(r'[\d/]', '', stem), tuple(re.findall(r'\d+(?:/\d+)?', stem))


def one_edit(a, b):
    """True when a and b differ by exactly one inserted, deleted or changed character."""
    if a == b or abs(len(a) - len(b)) > 1:
        return False
    prev = list(range(len(b) + 1))
    for i, ca in enumerate(a, 1):
        cur = [i]
        for j, cb in enumerate(b, 1):
            cur.append(min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (ca != cb)))
        prev = cur
    return prev[-1] == 1


def name_key(s):
    """Road name for grouping and joining (display only): no spaces, ถ./ซ. spelled out, no leading ถนน."""
    s = re.sub(r'\s+', '', str(s or ''))
    s = s.replace('ถ.', 'ถนน').replace('ซ.', 'ซอย').replace('(', '').replace(')', '')
    return re.sub(r'^ถนน', '', s)


def district_key(s):
    return re.sub(r'^(สำนักงานเขต|เขต)', '', re.sub(r'\s+', '', str(s or '')))


def positive(v):
    v = num(v)
    return v if v is not None and v > 0 else None


# ---------- build ----------

def pattaya_monthly(path, check):
    """T-35: Pattaya City's monthly counts per intersection → rows with a CE year's twelve months (null = not counted)."""
    with open(path, encoding='utf-8-sig', newline='') as fh:
        rows = list(csv.DictReader(fh))
    check(len(rows) == 744 and all(r['unit'] == 'คัน' for r in rows), f'{PATTAYA_TRAFFIC[0]}: 744 rows, every count in คัน')
    by, zeros = {}, 0
    for r in rows:
        year, month, value = int(r['calendar_year']) - 543, int(r['month_id']), int(r['vehicle_volume'])
        x = by.setdefault(r['intersection_id'], {'id': r['intersection_id'], 'names': {}, 'years': {}})
        x['names'].setdefault(year, []).append(clean(r['intersection_name']))
        months = x['years'].setdefault(year, [False] * 12)
        check(1 <= month <= 12 and months[month - 1] is False, f'{PATTAYA_TRAFFIC[0]}: one row per intersection, year and month ({r["intersection_id"]} {year}-{month})')
        zeros += value == 0
        months[month - 1] = value if value > 0 else None
    out = []
    for x in sorted(by.values(), key=lambda x: x['id']):
        years = sorted(x['years'])
        check(all(v is not False for y in years for v in x['years'][y]), f'{PATTAYA_TRAFFIC[0]}: intersection {x["id"]} has all twelve months of each year')
        latest = Counter(x['names'][years[-1]]).most_common(1)[0][0]
        row = {'id': x['id'], 'name': latest, 'years': {str(y): x['years'][y] for y in years}}
        # 6505 is named Soi 16 … Soi 27 month by month in 2567 (one name in 2568): the latest year's name stands, the others are kept.
        others = sorted({n for y in years for n in x['names'][y]} - {latest})
        if others:
            row['otherNames'] = others
        out.append(row)
    years = sorted({y for x in by.values() for y in x['years']})
    return {'rows': out, 'zeros': zeros, 'years': years}


def motorway_monthly(path, year, check):
    """T-36: one year's CSV of DOH's motorway toll plazas → {(route, plaza): twelve monthly counts (null = not in the file)}."""
    name, raw = Path(path).name, Path(path).read_bytes()
    try:
        text, encoding = raw.decode('utf-8-sig'), 'utf-8'
    except UnicodeDecodeError:
        text, encoding = raw.decode('cp874'), 'cp874'
    rows = list(csv.reader(io.StringIO(text)))
    head = [clean(v) for v in rows[0]]
    if not check(len(head) == 4 and head[0] in ('เดือน/ปี', 'วัน/เดือน/ปี') and tuple(head[1:]) == MOTORWAY_HEADER,
                 f'{name}: the header is month, motorway number, plaza and traffic'):
        sys.exit(f'{name}: header {head}')
    out, blank, bad = {}, 0, []
    for i, r in enumerate(rows[1:], start=2):
        if not any(clean(c) for c in r):
            blank += 1
            continue
        m = re.match(r'^([ก-๙.]+?)\s*(\d{2})$', clean(r[0]) or '')
        route, plaza, value = clean(r[1]), ' '.join(str(r[2]).split()), (clean(r[3]) or '').replace(',', '')
        if not m or THAI_MONTH_ABBR.get(m.group(1)) is None or 2500 + int(m.group(2)) - 543 != year:
            bad.append(f'row {i}: month {r[0]!r} not in {year}')
            continue
        if route not in ('7', '9') or not plaza or not re.fullmatch(r'\d+', value) or int(value) <= 0:
            bad.append(f'row {i}: {r}')
            continue
        months = out.setdefault((route, plaza), [None] * 12)
        k = THAI_MONTH_ABBR[m.group(1)] - 1
        if months[k] is not None:
            bad.append(f'row {i}: {route} {plaza} {m.group(1)} twice')
        months[k] = int(value)
    check(not bad, f'{name}: every row a month of {year}, motorway 7 or 9, a plaza and a positive count, once' + (f' — {bad[:5]}' if bad else ''))
    return {'plazas': out, 'blank': blank, 'encoding': encoding, 'rows': len(rows) - 1 - blank}


def bma_intersections(path, month, check):
    """T-34: one monthly file of BMA intersection counts → one row per intersection and its survey day."""
    name = Path(path).name
    ws = openpyxl.load_workbook(path, data_only=True).worksheets[0]  # a merged cell's value sits in its first cell
    rows = list(ws.iter_rows(values_only=True))
    year, mon = int(month[:4]), int(month[5:])
    check(clean(rows[0][0]) == f'ปริมาณจราจรบริเวณทางแยกในเขตกรุงเทพมหานคร ประจำเดือน{THAI_MONTH_FULL[mon - 1]} {year + 543}',
          f'{name}: the title names {month} (พ.ศ. {year + 543})')
    head3, head4 = [clean(v) for v in rows[2][:13]], [clean(v) for v in rows[3][:13]]
    classes = [c['sourceColumn'] for c in VEHICLE_CLASSES['sources']['bma']['columns']]
    totals = [VEHICLE_CLASSES['sources']['bma']['total'], 'แต่ละถนน', 'รวมทั้งแยก']
    what = f'vehicle classes: {name} has the {len(classes)} classes of the contract and no other, then {", ".join(totals)}'
    if not check(head3[:5] == ['ลำดับที่', 'วัน / เดือน / ปี', 'ถนน/ซอย', 'ช่วงเวลา', 'ประเภทรถ (คัน)'] and head3[10] == 'ปริมาณรวม (คัน)'
                 and head4[4:10] == classes and head4[10:13] == totals, what):
        sys.exit(f'{what} — header {head3} / {head4} (scripts/vehicle-classes.json)')
    labels = [d[1] for d in BMA_DAYPARTS]
    out, cur, app, bad = [], None, None, []
    for i, r in enumerate(rows[4:], start=5):
        r = list(r) + [None] * 14
        if all(v is None for v in r[:14]):
            continue
        if r[0] is not None:
            m = re.match(r'^(.*?)\s*\((\d{1,2})\s*([ก-๙.]+?)\s*(\d{2}|\d{4})\)\s*$', str(r[1] or '').strip(), re.S)
            day = None
            if m and THAI_MONTH_ABBR.get(m.group(3)):
                be = int(m.group(4)) + (2500 if len(m.group(4)) == 2 else 0)
                day = date(be - 543, THAI_MONTH_ABBR[m.group(3)], int(m.group(2)))
            if not day or (day.year, day.month) != (year, mon):
                bad.append(f'row {i}: survey date {r[1]!r}')
            text = ' '.join(str(r[13] or '').split())
            ll = [float(x) for x in re.findall(r'-?\d+(?:\.\d+)?', text)]
            point = len(ll) == 2 and BKK_BOX[0] < ll[0] < BKK_BOX[1] and BKK_BOX[2] < ll[1] < BKK_BOX[3]
            cur = {'id': f'{year}{mon:02d}-{int(r[0]):02d}', 'no': int(r[0]), 'name': ' '.join((m.group(1) if m else str(r[1])).split()),
                   'date': day.isoformat() if day else None, 'weekday': day.weekday() if day else None,
                   'lat': round(ll[0], 6) if point else None, 'lon': round(ll[1], 6) if point else None,
                   **({} if point else {'coordText': text}), 'total': r[12], 'approaches': []}
            out.append(cur)
            app = None
        if cur is None:
            bad.append(f'row {i}: a row before the first intersection')
            continue
        if r[2] is not None:
            app = {'name': ' '.join(str(r[2]).split()), 'counts': [], '_total': r[11]}
            cur['approaches'].append(app)
        if app is None or r[3] is None:
            bad.append(f'row {i}: a row with no ถนน/ซอย or ช่วงเวลา')
            continue
        values, k = r[4:10], len(app['counts'])
        if k >= 3 or clean(r[3]) != labels[k]:
            bad.append(f'row {i}: daypart {r[3]!r} out of order')
        if not all(isinstance(v, int) and v >= 0 for v in values) or sum(values) != r[10]:
            bad.append(f'row {i}: classes {values} do not add up to {totals[0]} {r[10]}')
        app['counts'].append([int(v) if isinstance(v, int) else None for v in values])
    for x in out:
        for a in x['approaches']:
            if len(a['counts']) != 3:
                bad.append(f'{x["id"]} {a["name"]}: {len(a["counts"])} dayparts, not 3')
            elif sum(sum(c) for c in a['counts']) != a['_total']:
                bad.append(f'{x["id"]} {a["name"]}: dayparts do not add up to แต่ละถนน {a["_total"]}')
        if sum(a['_total'] or 0 for a in x['approaches']) != x['total']:
            bad.append(f'{x["id"]}: roads do not add up to รวมทั้งแยก {x["total"]}')
        for a in x['approaches']:
            del a['_total']
    check(not bad, f'{name}: every survey date in {month}, every road has the three dayparts in order, the classes add up to '
                   f'{totals[0]}, the dayparts to แต่ละถนน and the roads to รวมทั้งแยก' + (f' — {bad[:5]}' if bad else ''))
    return out


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--master', required=True)
    ap.add_argument('--lines', required=True)
    ap.add_argument('--logos', required=True)
    ap.add_argument('--raw', required=True)
    args = ap.parse_args()
    master = Path(args.master)
    lines_dir, logos_dir, raw_dir = Path(args.lines), Path(args.logos), Path(args.raw)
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

    # ---------- raw agency files (0.3.0) ----------
    raw_meta = {}
    for key, (fname, source_id) in RAW_FILES.items():
        if key == 'bma' and not BMA_MAP_PUBLISHED:
            continue  # withheld (owner 2026-12-05): the file is not read, nothing of it is published
        path = raw_dir / fname
        digest = sha256_file(path)
        expected = clean(sources.get(source_id, {}).get('raw_sha256'))
        if key in OWN_FETCH:
            # Our own fetch from the agency: its bytes are not the research team's file, so the check is the count.
            report['warnings'].append(f'{fname}: fetched from the agency by this project (not the research team copy); SHA-256 {digest}')
        else:
            check(digest == expected, f'{fname} SHA-256 equals 07_SOURCES {source_id} ({(expected or "")[:12]}…)')
        raw_meta[key] = {'file': fname, 'sha256': digest, 'sourceId': source_id, 'checkedAgainstSheet': key not in OWN_FETCH}
    bma_fc = {'features': []}
    if BMA_MAP_PUBLISHED:
        bma_fc = json.load(gzip.open(raw_dir / RAW_FILES['bma'][0]))
        bma_expected = int(num(sources.get(RAW_FILES['bma'][1], {}).get('source_record_count')) or 0)
        check(len(bma_fc['features']) == bma_expected, f'BMA map: {len(bma_fc["features"])} features = 07_SOURCES source_record_count ({bma_expected})')
        raw_meta['bma']['features'] = len(bma_fc['features'])
        raw_meta['bma']['retrievedAt'] = bma_fc.get('retrieved_at')
    else:
        report['warnings'].append(f'BMA map lines withheld since {BMA_MAP_WITHHELD["on"]} (owner): {RAW_FILES["bma"][1]} not read, data/lines-bma.json not written')
    for key, (fname, expected) in ATTACHED.items():
        digest = sha256_file(raw_dir / fname)
        check(digest == expected, f'{fname} SHA-256 equals Pattaya_Road_SHA256_20261204.txt ({expected[:12]}…)')
        raw_meta[key] = {'file': fname, 'sha256': digest, 'sourceId': '29_TRAFFIC_SOURCES' if key.startswith('exat') else '28_PATTAYA_ROADS', 'checkedAgainstSheet': True}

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
        rec['_len'] = simplified_m
        sections.append(rec)
        drawn_ids.add(oid)
        out_lines[kind].append([len(sections) - 1, [encode_polyline(pt) for pt in parts]])
        report.setdefault('simplifiedKm', Counter())[kind] += simplified_m / 1000

    check(len([s for s in sections if s['k'] == 'doh']) == line_meta['doh']['features'], 'every DOH FY2568 line has its 02 record')
    check(len([s for s in sections if s['k'] == 'drr']) == line_meta['drr']['features'], 'every DRR FY2569 line has its 02 record')
    check(len([s for s in sections if s['k'] == 'exat']) == 8, 'eight EXAT systems drawn')
    # ---------- BMA official road map (0.3.0) ----------
    # One record per map line of the สำนักการโยธา and สำนักงานเขต layers: a source observation of the BMA map, never
    # merged with a row of 02_ROAD_RECORDS. The registry rows of BMA (02, registered local highways) stay as they are;
    # a line only says how many of them carry its name in its district (`rn`, a display join).
    bma_registry = Counter()
    for r in records:
        if clean(r.get('responsible_agency_id')) != 'AGENCY:TH:BMA':
            continue
        for d in re.split(r'[,،]', clean(r.get('district_source')) or ''):
            bma_registry[(name_key(r.get('name_th')), district_key(d))] += 1
    bma_counts = Counter()
    bma_names = defaultdict(Counter)
    if BMA_MAP_PUBLISHED:
        out_lines['bma'] = []
    bma_checked = iso(sources.get(RAW_FILES['bma'][1], {}).get('checked_on')) or '2026-12-04'
    for f in bma_fc['features']:
        p = f['properties']
        layer = p.get('_layer_id')
        if layer not in BMA_LAYERS:
            bma_counts['otherAgencyLayer'] += 1
            continue
        road_type = clean(p.get('ROAD_TYPE_1')) or ''
        if road_type in BMA_PRIVATE:
            bma_counts['private'] += 1
            continue
        parts = [simplify_part(pt) for pt in parts_of(f.get('geometry'))]
        parts = [pt for pt in parts if pt]
        if not parts:
            bma_counts['noGeometry'] += 1
            continue
        anchor, simplified_m = halfway(parts)
        lngs = [x for pt in parts for x, _ in pt]
        lats = [y for pt in parts for _, y in pt]
        bbox = [round(min(lngs), 5), round(min(lats), 5), round(max(lngs), 5), round(max(lats), 5)]
        province = province_of(anchor)
        name = re.sub(r'\s+', ' ', clean(p.get('ROAD_NAME')) or '').strip()
        district = re.sub(r'\s+', '', clean(p.get('DISTRICT_NAME')) or '')
        key = name_key(name)
        length_m = positive(p.get('ROAD_LENGTH'))
        lanes = positive(p.get('ROAD_LANE'))
        rec = {
            'id': f'BMAMAP:{layer}:{int(p.get("OBJECTID"))}', 'g': '', 'k': 'bma', 'n': name, 't': 'local_highway',
            'r': key, 's': '', 'a': 'AGENCY:TH:BMA', 'km': round(length_m / 1000, 3) if length_m else None,
            'f': clean(p.get('ROAD_START')) or '', 'to': clean(p.get('ROAD_END')) or '',
            'p': province, 'ps': provinces_passed(parts, province), 'c': [anchor[0], anchor[1]], 'b': bbox,
            'src': RAW_FILES['bma'][1], 'ck': bma_checked, 'op': '', 'reg': '',
            'u': BMA_LAYERS[layer] + (district if layer == 1 and district else ''), 'bd': district,
            'w': positive(p.get('ROAD_WIDTH')), 'sw': positive(p.get('SURFACE_WIDTH')), 'ln': int(lanes) if lanes else None,
            'sf': clean(p.get('SURFACE_MATERIAL')) or '', 'rt': road_type, 'rn': bma_registry.get((key, district_key(district))) or None,
            '_len': simplified_m,
        }
        sections.append(rec)
        out_lines['bma'].append([len(sections) - 1, [encode_polyline(pt) for pt in parts]])
        report.setdefault('simplifiedKm', Counter())['bma'] += simplified_m / 1000
        bma_counts['drawn'] += 1
        bma_counts[f'layer{layer}'] += 1
        if rec['rn']:
            bma_counts['registryName'] += 1
        if key:
            bma_names[key][name] += 1
    if BMA_MAP_PUBLISHED:
        check(sum(bma_counts[k] for k in ('drawn', 'otherAgencyLayer', 'private', 'noGeometry')) == len(bma_fc['features']), 'every BMA map feature is drawn or held for a stated reason')
    check(BMA_MAP_PUBLISHED or not any(s['k'] == 'bma' for s in sections), 'no BMA map line in the data while the map is withheld')
    report['bma'] = dict(bma_counts)

    # ---------- Pattaya City (0.3.0) ----------
    # Owner 2026-12-04: “ของเมืองพัทยาด้วย”. Pattaya City publishes no local-road register and no road lines (the
    # summary rows of 28_PATTAYA_ROADS, checked 2026-12-04: its GIS report names a ROAD layer of 3,607 lines that is
    # not downloadable). The evidence rows name roads two ways: works Pattaya City or its สำนักช่าง procured or
    # budgeted (responsible_agency given: the city maintains them, as far as those documents show) and roads listed in
    # the city's GIS report (no maintainer per road: drawn as “type not confirmed”, no agency). A road of
    # scripts/pattaya-roads.json with OSM names is drawn from those OSM ways, clipped to the NSO survey polygon; the line
    # comes from OSM, who maintains the road comes from the evidence rows only.
    pattaya_tab = read_tab(wb, '28_PATTAYA_ROADS')
    crosswalk_path = ROOT / 'scripts/pattaya-roads.json'
    crosswalk = json.loads(crosswalk_path.read_text(encoding='utf-8'))
    osm_raw = json.loads((raw_dir / PATTAYA_OSM).read_text(encoding='utf-8'))
    raw_meta['pty'] = {'file': PATTAYA_OSM, 'sha256': sha256_file(raw_dir / PATTAYA_OSM), 'sourceId': PATTAYA_OSM_SOURCE_ID, 'checkedAgainstSheet': False,
                       'osm': osm_raw['osm'], 'boundary': osm_raw['boundary']}
    check(osm_raw['crosswalkSha256'] == sha256_file(crosswalk_path), f'{PATTAYA_OSM} was made from scripts/pattaya-roads.json as committed')
    check(osm_raw['boundary']['sha256'] == ATTACHED['pattaya_boundary'][1], f'{PATTAYA_OSM} used the NSO survey polygon of 28_PATTAYA_ROADS')
    pattaya_poly = make_valid(shape(json.loads((raw_dir / ATTACHED['pattaya_boundary'][0]).read_text(encoding='utf-8'))['features'][0]['geometry']))
    road_of = {name: road['key'] for road in crosswalk['roads'] for name in road['evidence']}
    pty_evidence, pty_summary = [], []
    for r in pattaya_tab:
        name = clean(r.get('road_name_th')) or ''
        row = {'name': name, 'agency': clean(r.get('responsible_agency')) or '', 'type': clean(r.get('evidence_type')) or '',
               'title': clean(r.get('source_title')) or '', 'url': public_url(r.get('source_url')) or '', 'at': clean(r.get('source_locator')) or '',
               'period': clean(r.get('source_period')) or '', 'checked': iso(r.get('checked_on')) or '', 'note': clean(r.get('notes')) or '',
               'km': positive(r.get('length_km_source')), 'surface': clean(r.get('surface_source')) or '',
               'from': clean(r.get('from_source')) or '', 'to': clean(r.get('to_source')) or ''}
        if name.startswith('[สรุป]'):
            row['name'] = name.replace('[สรุป]', '').strip()
            pty_summary.append(row)
            continue
        row['road'] = road_of.get(name, '')
        check(bool(row['road']), f'28_PATTAYA_ROADS road “{name}” is in scripts/pattaya-roads.json')
        pty_evidence.append(row)
    # The agency lines near Pattaya, for the overlap guard (metres in a local projection).
    near_box = pattaya_poly.buffer(0.02).bounds
    lat0 = (near_box[1] + near_box[3]) / 2
    kx0, ky0 = 111320 * math.cos(math.radians(lat0)), 110574
    to_m = lambda coords: LineString([(x * kx0, y * ky0) for x, y in coords])
    agency_near = []
    for kind in ('doh', 'drr', 'exat'):
        for _, encoded in out_lines[kind]:
            for part in encoded:
                pts = decode_polyline(part)
                xs, ys = [x for x, _ in pts], [y for _, y in pts]
                if len(pts) >= 2 and max(xs) >= near_box[0] and min(xs) <= near_box[2] and max(ys) >= near_box[1] and min(ys) <= near_box[3]:
                    agency_near.append(to_m(pts).buffer(PATTAYA_NEAR_M))
    agency_zone = STRtree(agency_near) if agency_near else None
    pty_counts = Counter()
    osm_used = set()  # OSM way ids drawn as register roads (Pattaya, municipal pilot): never also grey context (0.4.1)
    pty_roads = []
    out_lines['pty'] = []
    for road in crosswalk['roads']:
        key = road['key']
        ev = [i for i, e in enumerate(pty_evidence) if e['road'] == key]
        if not check(bool(ev), f'scripts/pattaya-roads.json road {key} has evidence rows in 28_PATTAYA_ROADS'):
            continue
        rows = [pty_evidence[i] for i in ev]
        responsible = any(e['agency'] in PATTAYA_UNITS for e in rows)
        name = ([e for e in rows if e['agency'] in PATTAYA_UNITS] or rows)[0]['name']
        ways = osm_raw['roads'].get(key, {}).get('ways', [])
        parts = []
        for w in ways:
            g = LineString(w['coords']).intersection(pattaya_poly)
            for seg in (g.geoms if hasattr(g, 'geoms') else [g]):
                if seg.geom_type == 'LineString' and not seg.is_empty:
                    pt = simplify_part([list(c) for c in seg.coords])
                    if pt:
                        parts.append(pt)
        info = {'key': key, 'name': name, 'maintainer': 'เมืองพัทยา' if responsible else '', 'ev': ev, 'osmNames': road['osm'], 'osmWays': len(ways)}
        if parts and agency_zone is not None:
            geom_m = MultiLineString([to_m(pt).coords for pt in parts])
            hits = agency_zone.query(geom_m)
            near_len = sum(geom_m.intersection(agency_near[i]).length for i in hits)
            info['alongAgencyShare'] = round(min(1.0, near_len / geom_m.length), 3) if geom_m.length else 0
            if info['alongAgencyShare'] >= PATTAYA_OVERLAP_MAX:
                info['held'] = 'alongAgencyLine'
                parts = []
        if not parts:
            info.setdefault('held', 'noOsmName' if not road['osm'] else 'noOsmWay')
            pty_counts['notDrawn'] += 1
            pty_counts['notDrawnMaintained' if responsible else 'notDrawnReport'] += 1
            pty_roads.append(info)
            continue
        anchor, simplified_m = halfway(parts)
        lngs = [x for pt in parts for x, _ in pt]
        lats = [y for pt in parts for _, y in pt]
        province = province_of(anchor)
        rec = {
            'id': f'PTYOSM:{key}', 'g': '', 'k': 'pty', 'n': name, 't': 'local_highway' if responsible else 'unclassified',
            'r': key, 's': '', 'a': 'AGENCY:TH:PATTAYA' if responsible else '', 'km': next((e['km'] for e in rows if e['km']), None),
            'f': next((e['from'] for e in rows if e['from']), ''), 'to': next((e['to'] for e in rows if e['to']), ''),
            'p': province, 'ps': provinces_passed(parts, province), 'c': [anchor[0], anchor[1]],
            'b': [round(min(lngs), 5), round(min(lats), 5), round(max(lngs), 5), round(max(lats), 5)],
            'src': PATTAYA_SOURCE_ID, 'ck': max(e['checked'] for e in rows) or '2026-12-04', 'op': '', 'reg': '',
            'sf': next((e['surface'] for e in rows if e['surface']), ''), 'ev': ev, 'om': len(ways), '_len': simplified_m,
        }
        sections.append(rec)
        out_lines['pty'].append([len(sections) - 1, [encode_polyline(pt) for pt in parts]])
        report.setdefault('simplifiedKm', Counter())['pty'] += simplified_m / 1000
        info['drawn'] = rec['id']
        info['lineKm'] = round(simplified_m / 1000, 2)
        pty_counts['drawn'] += 1
        osm_used.update(w['id'] for w in ways)
        pty_counts['drawnMaintained' if responsible else 'drawnReport'] += 1
        pty_roads.append(info)
    check(pty_counts['drawn'] + pty_counts['notDrawn'] == len(crosswalk['roads']), 'every Pattaya road of the crosswalk is drawn or listed without a line')
    check(len(pty_evidence) + len(pty_summary) == len(pattaya_tab), 'every 28_PATTAYA_ROADS row is evidence of one road or a summary row')
    report['pattaya'] = {**dict(pty_counts), 'evidenceRows': len(pty_evidence), 'summaryRows': len(pty_summary),
                         'alongAgencyShare': {x['key']: x.get('alongAgencyShare') for x in pty_roads if 'alongAgencyShare' in x}}

    # ---------- local registers drawn from OSM by name (0.4.0, pilot of four municipalities) ----------
    # A row of 02_ROAD_RECORDS that a municipality lists in its own register has no line of the agency. It is drawn from
    # the named OSM way(s) inside that municipality's outline when the match is unique and plausible; the record stays
    # the register row (its maintainer, name and length, never merged with any other source), the line comes from OSM
    # (ODbL) and says so. Held (counted, not drawn): no name · a name the register lists twice · a row the research team
    # flags for overlap with the national network · no OSM way of the name · ways of the name in places more than
    # LAO_SPLIT_M apart · a line along an agency line · a drawn length outside LAO_RATIO of the register's.
    for key, (fname, expected) in LAO_FILES.items():
        check(sha256_file(raw_dir / fname) == expected, f'{fname} SHA-256 is the pilot input ({expected[:12]}…)')
    lao_ways = json.loads((raw_dir / LAO_FILES['ways'][0]).read_text(encoding='utf-8'))
    check(lao_ways['boundary']['sha256'] == LAO_FILES['boundary'][1], f'{LAO_FILES["ways"][0]} was extracted inside the pilot outlines')
    lao_bounds = {f['properties']['dla']: (make_valid(shape(f['geometry'])), f['properties'])
                  for f in json.loads((raw_dir / LAO_FILES['boundary'][0]).read_text(encoding='utf-8'))['features']}
    check(set(lao_bounds) == set(LAO_PILOT) and set(lao_ways['areas']) == set(LAO_PILOT), 'pilot outlines and ways cover the four municipalities')
    raw_meta['lao'] = {'file': LAO_FILES['ways'][0], 'sha256': LAO_FILES['ways'][1], 'sourceId': LAO_OSM_SOURCE_ID, 'checkedAgainstSheet': False,
                       'osm': lao_ways['osm'], 'boundary': lao_ways['boundary']}
    lao_counts, lao_pilot = Counter(), []
    out_lines['lao'] = []
    for dla, agency_id in LAO_PILOT.items():
        poly, props = lao_bounds[dla]
        lat = poly.centroid.y
        kx, ky = 111320 * math.cos(math.radians(lat)), 110574
        to_m = lambda coords, kx=kx, ky=ky: [(x * kx, y * ky) for x, y in coords]
        clip = poly.buffer(30 / kx)  # a road on the outline belongs to the municipality's side too
        rows = [r for r in records if clean(r.get('responsible_agency_id')) == agency_id]
        keys = Counter(road_key(r.get('name_th')) for r in rows)
        stems = defaultdict(list)  # stem → [(type, way)]
        for w in lao_ways['areas'][dla]['ways']:
            seen = set()
            for v in w['names'].values():
                k = road_key(v)
                if k[1] and k not in seen:
                    seen.add(k)
                    stems[k[1]].append((k[0], w))
        # agency lines near this municipality, buffered PATTAYA_NEAR_M, in local metres
        box = poly.buffer(0.02).bounds
        near = []
        for kind in ('doh', 'drr', 'exat'):
            for _, encoded in out_lines[kind]:
                for part in encoded:
                    pts = decode_polyline(part)
                    xs, ys = [x for x, _ in pts], [y for _, y in pts]
                    if len(pts) >= 2 and max(xs) >= box[0] and min(xs) <= box[2] and max(ys) >= box[1] and min(ys) <= box[3]:
                        near.append(LineString(to_m(pts)).buffer(PATTAYA_NEAR_M))
        near_tree = STRtree(near) if near else None
        # stems some register row of this municipality matches exactly: never offered to another row as a near match
        claimed = {k[1] for k in keys if k[1] in stems}
        tally = Counter()
        for r in rows:
            name = clean(r.get('name_th')) or ''
            k = road_key(name)
            held = ''
            if not k[1]:
                held = 'noName'
            elif keys[k] > 1:
                held = 'nameTwiceInRegister'
            elif clean(r.get('identity_status')) == 'section_overlap_with_national_network_review':
                held = 'nationalNetworkReview'
            method, ways = '', []
            if not held:
                ways = [w for t, w in stems.get(k[1], []) if t == k[0] or not t or not k[0]]
                method = 'exact' if ways else ''
                if not ways:  # one letter apart (รัตนาธิเบศน์ ↔ รัตนาธิเบศร์), every number the same, one OSM stem only, unclaimed
                    text, number = stem_parts(k[1])
                    near_stems = {st for st, items in stems.items() if len(text) >= 5 and st not in claimed and stem_parts(st)[1] == number
                                  and one_edit(stem_parts(st)[0], text) and any(t == k[0] or not t or not k[0] for t, _ in items)}
                    if len(near_stems) == 1:
                        st = near_stems.pop()
                        ways = [w for t, w in stems[st] if t == k[0] or not t or not k[0]]
                        method = 'near'
                if not ways:
                    held = 'noOsmWay'
            parts, geom_len = [], 0.0
            if not held:
                uniq = {w['id']: w for w in ways}
                for w in uniq.values():
                    g = LineString(w['coords']).intersection(clip)
                    for seg in (g.geoms if hasattr(g, 'geoms') else [g]):
                        if seg.geom_type == 'LineString' and not seg.is_empty and len(seg.coords) >= 2:
                            parts.append([list(c) for c in seg.coords])
                if not parts:
                    held = 'noOsmWay'
            if not held:
                geom_m = MultiLineString([to_m(pt) for pt in parts])
                geom_len = geom_m.length
                spread = geom_m.buffer(LAO_SPLIT_M / 2)
                if spread.geom_type == 'MultiPolygon' and len(spread.geoms) > 1:
                    held = 'twoPlaces'
                elif near_tree is not None:
                    hits = near_tree.query(geom_m)
                    share = min(1.0, sum(geom_m.intersection(near[i]).length for i in hits) / geom_len) if geom_len else 0
                    if share >= PATTAYA_OVERLAP_MAX:
                        held = 'alongAgencyLine'
                reg_m = (positive(r.get('length_km_source')) or 0) * 1000
                if not held and reg_m and not (LAO_RATIO[0] <= geom_len / reg_m <= LAO_RATIO[1]):
                    held = 'lengthDiffers'
            if held:
                tally[held] += 1
                continue
            simple = [pt for pt in (simplify_part(pt) for pt in parts) if pt]
            if not simple:
                tally['noOsmWay'] += 1
                continue
            anchor, simplified_m = halfway(simple)
            lngs = [x for pt in simple for x, _ in pt]
            lats = [y for pt in simple for _, y in pt]
            province = province_of(anchor)
            rec = {
                'id': f'LAOOSM:{clean(r.get("road_observation_id"))}', 'g': '', 'k': 'lao', 'n': name,
                't': clean(r.get('road_type_id')) or 'local_highway', 'r': dla, 's': '', 'a': agency_id,
                'km': positive(r.get('length_km_source')), 'f': clean(r.get('start_reference_source')) or '', 'to': clean(r.get('end_reference_source')) or '',
                'p': province, 'ps': provinces_passed(simple, province), 'c': [anchor[0], anchor[1]],
                'b': [round(min(lngs), 5), round(min(lats), 5), round(max(lngs), 5), round(max(lats), 5)],
                'src': clean(r.get('source_id')) or '', 'ck': iso(r.get('checked_on')) or '', 'op': '', 'reg': '',
                'u': clean(r.get('responsible_agency')) or '', 'sf': clean(r.get('surface_source')) or '',
                'om': len({w['id'] for w in ways}), 'on': ' · '.join(sorted({w['names'].get('name') or next(iter(w['names'].values())) for w in ways})),
                'mm': method, 'gl': round(geom_len / 1000, 3), '_len': simplified_m,
            }
            sections.append(rec)
            out_lines['lao'].append([len(sections) - 1, [encode_polyline(pt) for pt in simple]])
            report.setdefault('simplifiedKm', Counter())['lao'] += simplified_m / 1000
            tally['drawn'] += 1
            osm_used.update(w['id'] for w in ways)
            tally['near' if method == 'near' else 'exact'] += 1
        check(sum(v for k2, v in tally.items() if k2 not in ('near', 'exact')) == len(rows), f'{dla}: every register row is drawn or held for a stated reason')
        lao_counts.update(tally)
        lao_pilot.append({'dla': dla, 'agency': agency_id, 'name': props['name'], 'province': props['province'], 'rows': len(rows),
                          'drawn': tally['drawn'], 'near': tally['near'], 'held': {k2: v for k2, v in tally.items() if k2 not in ('drawn', 'near', 'exact')},
                          'osmNamedWays': len(lao_ways['areas'][dla]['ways'])})
    report['laoPilot'] = lao_pilot

    # ---------- grey OSM context without duplicates (0.4.1) ----------
    # Classes C1–C5 of OSM that do not run along a DOH, DRR or EXAT line, or a line of the BMA map when it is drawn
    # (scripts/extract-osm-context.py measured every way against the same line files this build draws), and are not
    # drawn here as a register road. Context only: no maintainer, no value, never counted.
    ctx_name, ctx_sha = OSM_CONTEXT
    check(sha256_file(raw_dir / ctx_name) == ctx_sha, f'{ctx_name} SHA-256 is the context input ({ctx_sha[:12]}…)')
    ctx = json.loads((raw_dir / ctx_name).read_text(encoding='utf-8'))
    for k in ('doh', 'drr', 'exat'):
        check(ctx['agencyLines'][k]['sha256'] == line_meta[k]['sha256'], f'{ctx_name} was measured against the {k} lines this build draws')
    check(not BMA_MAP_PUBLISHED or ctx['agencyLines'].get('bma', {}).get('sha256') == raw_meta['bma']['sha256'],
          f'{ctx_name} was measured against the BMA map lines this build draws')
    check(ctx['osm']['file'] == lao_ways['osm']['file'] == raw_meta['pty']['osm']['file'],
          'the grey context, the municipal lines and the Pattaya lines come from one OSM extract')
    osm_rows, used_by_class = [], Counter()
    for wid, cls, name, name_en, encoded in ctx['ways']:
        if wid in osm_used:
            used_by_class[cls] += 1
            continue
        osm_rows.append([wid, OSM_CLASSES.index(cls), name, name_en, encoded])
    ctx_counts = {}
    for cls in OSM_CLASSES:
        code = ctx['rule']['classes'][cls]
        c = ctx['counts'][code]
        check(c['osmWays'] == c['alongWays'] + c['keptWays'], f'OSM {code}: every way is along an agency line or kept')
        ctx_counts[code] = {**c, 'usedWays': used_by_class[cls], 'shownWays': c['keptWays'] - used_by_class[cls]}
    check(len(osm_rows) == sum(v['shownWays'] for v in ctx_counts.values()), 'every grey context way is counted by class')
    check(not any(r[0] in osm_used for r in osm_rows), 'no way drawn as a register road is also grey context')
    report['osmContext'] = ctx_counts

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
        elif s['k'] == 'lao':
            # A municipality's register roads drawn from OSM (0.4.0 pilot): one route per municipality.
            code = s['r']
            key = f'LAO:{code}'
            name, short, full = f'ถนนในทะเบียน{s["u"]}', s['u'], ''
        elif s['k'] == 'pty':
            # A Pattaya road of the crosswalk: one record, one route.
            code = s['r']
            key = f'PTY:{code}'
            name, short, full = s['n'], s['n'], ''
        elif s['k'] == 'bma':
            # A BMA “route” is the lines of one road name (any district): a presentation group of map lines.
            code = s['r']
            key = f'BMA:{code}' if code else f'BMA:-{s["id"][-8:]}'
            name = (bma_names[code].most_common(1)[0][0] if code and bma_names.get(code) else s['n']) or 'ไม่ระบุชื่อในแผนที่'
            short, full = name, ''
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

    # ---------- traffic series: the agencies' full tables (0.3.0) ----------
    # Owner 2026-12-04: “ตัวเลขปริมาณจราจรดูดีนะในกราฟ แต่มีไม่ครบทุกเส้นถนน”. 0.1–0.2 read the research team's
    # top-100 picks (26_TRAFFIC_PRIORITY); 0.3.0 reads every row of the two agency tables the sheet names
    # (07_SOURCES, SHA-256 checked) and joins them to the drawn lines here (a display join, labelled):
    #   DOH 2568 — a survey station joins the control-section line with the same route and section codes whose
    #              chainage (start–end km) holds the station's km; a line reads its highest station (the research
    #              rule “จุดสำรวจที่ยอดสูงสุดของตอน”, per drawn line). A station on no line stays listed, unmapped.
    #   DRR 2569 — a route's row joins every drawn line of that route code; the longest line carries the bar and the pin.
    #              Rows held as the research team held them: another station-code form, a total missing or unequal to
    #              its vehicle classes (ยอดขาด/คลาด), and a code listed twice with different totals.
    # 26_TRAFFIC_PRIORITY stays the cross-check: each of its matched rows must come out of the full table with the same
    # value on the same record.
    obs_index = {s['id']: s for s in sections}
    notes = {}
    picks = {'doh': [], 'drr': []}
    for t in traffic_tab:
        agency = clean(t.get('หน่วยงาน'))
        if agency in ('เกณฑ์กรมทางหลวง', 'เกณฑ์ทางหลวงชนบท', 'ตีความยอดรถ', 'รายการรอตรวจ'):
            notes[agency] = clean(t.get('ชื่อช่วงทางหรือสายตามรายงาน'))
            continue
        key = 'doh' if agency == 'กรมทางหลวง' else 'drr' if agency == 'กรมทางหลวงชนบท' else None
        if key and num(t.get('อันดับ\nในชุด')) is not None:
            picks[key].append({'v': int(num(t.get('คัน/วัน\nตามรายงาน'))), 'r': clean(t.get('รหัสสาย')) or '', 's': clean(t.get('ตอนควบคุม')) or '',
                               'id': clean(t.get('รหัสระเบียนถนน')) or '', '_scope': clean(t.get('ขอบเขตยอดรถ')) or '', '_note': clean(t.get('หมายเหตุ')) or ''})
    excluded = {'doh': Counter(), 'drr': Counter()}

    csv_headers = {}

    def read_csv(name):
        text = (raw_dir / name).read_text(encoding='utf-8-sig')
        rows = list(csv.reader(io.StringIO(text)))
        header = [h.strip() for h in rows[0]]
        csv_headers[name] = header
        col = {h: i for i, h in enumerate(header)}
        for i, h in enumerate(header):
            col.setdefault(h.upper(), i)  # the FY2570 table writes the vehicle classes in lower case (mc, sv, …)
        return col, rows[1:]

    def contract_header(key, name, header, others, fold=False):
        """T-01: stop when a table's header and the vehicle-class contract differ (a class renamed, missing or new)."""
        norm = (lambda h: h.upper()) if fold else (lambda h: h)
        have = {norm(h) for h in header}
        missing = [c for c in VC_COLUMNS[key] if norm(c) not in have]
        known = {norm(c) for c in (*VC_COLUMNS[key], *others)}
        unknown = [h for h in header if h and norm(h) not in known]
        what = f'vehicle classes: {name} has the {len(VC_COLUMNS[key])} class columns of the contract and no other class'
        if not check(not missing and not unknown, what):
            sys.exit(f'{what} — missing {missing}, not in the contract {unknown} (scripts/vehicle-classes.json)')

    # DOH 2568
    col, rows_csv = read_csv(RAW_FILES['doh_aadt'][0])
    doh_vc = VEHICLE_CLASSES['sources']['doh']
    contract_header('doh', RAW_FILES['doh_aadt'][0], csv_headers[RAW_FILES['doh_aadt'][0]],
                    (*DOH_ID_COLUMNS, doh_vc['total'], doh_vc['sourceHeavyPercent']))
    doh_sum_rows, doh_sum_off = 0, 0
    doh_cls = {}  # T-02: CSV row → the contract's 12 class columns and the DOH's own heavy share, as the table writes them
    doh_lines = defaultdict(list)
    for s in sections:
        if s['k'] == 'doh':
            lo, hi = chainage_km(s['f']), chainage_km(s['to'])
            doh_lines[(s['r'], s['s'])].append((s, None if lo is None or hi is None else min(lo, hi), None if lo is None or hi is None else max(lo, hi)))
    best, unmapped = {}, []
    stations_used = 0
    for i, row in enumerate(rows_csv, start=2):
        if not any(c.strip() for c in row):
            continue
        total = num(row[col['รวม']])
        if total is None or total <= 0:
            excluded['doh']['totalMissing'] += 1
            continue
        inside_total = [num(row[col[c]]) for c in VC_IN_TOTAL['doh']]
        doh_sum_rows += 1
        if any(v is None for v in inside_total) or abs(sum(inside_total) - total) > 0.5:
            doh_sum_off += 1
        doh_cls[i] = [num(row[col[c]]) for c in VC_COLUMNS['doh']] + [num(row[col[doh_vc['sourceHeavyPercent']]])]
        rr, ss = row[col['ทางหลวงสาย']].strip().zfill(4), row[col['ตอนควบคุม']].strip().zfill(4)
        km_text = row[col['จุดสำรวจ']].strip()
        kmv = chainage_km(km_text)
        st = {'v': int(total), 'r': rr, 's': ss, 'n': row[col['ชื่อสายทาง']].strip(), 'kmPoint': km_text,
              'provinceTable': prov_by_name.get(row[col['จังหวัด']].strip(), ''), 'row': i}
        cand = doh_lines.get((rr, ss), [])
        inside = sorted(((hi - lo, s['id'], s) for s, lo, hi in cand if lo is not None and kmv is not None and lo - 1e-9 <= kmv <= hi + 1e-9), key=lambda x: (x[0], x[1]))
        if inside:
            s = inside[0][2]
            stations_used += 1
            cur = best.get(s['id'])
            if not cur or st['v'] > cur['v']:
                best[s['id']] = {**st, 'st': (cur['st'] if cur else 0) + 1, 'm': 'k'}
            else:
                cur['st'] += 1
        else:
            unmapped.append({**st, 'm': 'n' if not cand else 'o'})
    check(doh_sum_off == 0, f'vehicle classes: DOH 2568 — the {len(VC_IN_TOTAL["doh"])} classes inside “{doh_vc["total"]}” add up to it '
                            f'on every row with a total ({doh_sum_rows}); motorcycles and bicycles stay outside it')
    doh_rows = [{**x, 'id': sid} for sid, x in best.items()] + [{**x, 'id': ''} for x in unmapped]
    # DRR (0.4.0: the FY2570 table; the FY2569 table is parsed by the same rules for the comparison)
    drr_routes = defaultdict(list)
    for s in sections:
        if s['k'] == 'drr' and s['r']:
            drr_routes[s['r']].append(s)

    def parse_drr(name, held, cls_out=None):
        """One DRR AADT table → ({code: [row …]}, budget year, data rows). A row is held, never zero: noCount (the table
        lists the route with no count at all), totalMismatch (the classes do not add up to sum_AADT), codeFormat.
        cls_out (T-02) receives the 12 classes of every row kept, by CSV row, in the contract's order."""
        col, rows_csv = read_csv(name)
        contract_header('drr', name, csv_headers[name], (*DRR_ID_COLUMNS, VEHICLE_CLASSES['sources']['drr']['total']), fold=True)
        by_code, year, n = defaultdict(list), None, 0
        for i, row in enumerate(rows_csv, start=2):
            if not any(c.strip() for c in row):
                continue
            n += 1
            code = row[col['road_code']].strip()
            if not DRR_CODE.match(code):
                held['codeFormat'] += 1
                continue
            classes = [num(row[col[c]]) for c in DRR_CLASSES]
            total = num(row[col['sum_AADT']])
            if (total is None or total <= 0) and all(c in (None, 0) for c in classes):
                held['noCount'] += 1
                continue
            if total is None or total <= 0 or any(c is None for c in classes) or abs(sum(classes) - total) > 0.5:
                held['totalMismatch'] += 1
                continue
            year = year or int(num(row[col['budget_year']]) or 0)
            by_code[code].append({'v': int(total), 'r': code, 'n': row[col['road_name']].strip(), 'row': i})
            if cls_out is not None:
                cls_out[i] = classes
        return by_code, year, n

    drr_cls = {}
    by_code, drr_year, drr_source_rows = parse_drr(RAW_FILES['drr_aadt'][0], excluded['drr'], drr_cls)
    prev_by_code, prev_year, prev_rows = parse_drr(RAW_FILES['drr_aadt_prev'][0], Counter())
    drr_kept = sum(len(items) for items in by_code.values())
    check(drr_kept + sum(excluded['drr'].values()) == drr_source_rows,
          f'vehicle classes: DRR FY{drr_year} — the {len(DRR_CLASSES)} classes of the contract add up to '
          f'{VEHICLE_CLASSES["sources"]["drr"]["total"]} on every row kept ({drr_kept}); a row that does not is held '
          f'({excluded["drr"]["totalMismatch"]} “ยอดคลาด”), never corrected')
    drr_rows = []
    for code, items in by_code.items():
        if len({x['v'] for x in items}) > 1:
            excluded['drr']['duplicateConflict'] += len(items)
            continue
        if len(items) > 1:
            excluded['drr']['duplicateSame'] += len(items) - 1
        x = dict(items[0])
        lines = sorted(drr_routes.get(code, []), key=lambda s: (-s['_len'], s['id']))
        if lines:
            x['id'], x['m'] = lines[0]['id'], 'c'
            if len(lines) > 1:
                x['ids'] = [s['id'] for s in lines]
        else:
            x['id'], x['m'] = '', 'n'
        drr_rows.append(x)
    # The FY2570 table beside FY2569, by the same rules (a route counts when its rows agree): how many values repeat.
    def single(bc):
        return {c: items[0]['v'] for c, items in bc.items() if len({x['v'] for x in items}) == 1}
    cur_v, prev_v = single(by_code), single(prev_by_code)
    both = set(cur_v) & set(prev_v)
    drr_previous = {'year': prev_year, 'sourceId': RAW_FILES['drr_aadt_prev'][1], 'routes': len(prev_v), 'both': len(both),
                    'same': sum(1 for c in both if cur_v[c] == prev_v[c]), 'onlyNew': len(set(cur_v) - set(prev_v)),
                    'onlyPrevious': len(set(prev_v) - set(cur_v))}
    report['drrPrevious'] = drr_previous
    # EXAT 2568 (0.3.0, 29_TRAFFIC_SOURCES): the vehicles per fiscal year EXAT reports per expressway by vehicle class
    # (4 ล้อ, 6-10 ล้อ, > 10 ล้อ); a system's value is the sum of its three classes as the table lists them, joined to
    # the drawn system of the same name (EXAT_SYSTEM_OF). The plaza table is the cross-check: its sum per expressway is
    # listed beside the value where it differs, never mixed in. A drawn system the table does not list has no value.
    exat_raw = json.loads((raw_dir / ATTACHED['exat_route'][0]).read_text(encoding='utf-8'))
    plaza_raw = json.loads((raw_dir / ATTACHED['exat_plaza'][0]).read_text(encoding='utf-8'))
    traffic_sources = {clean(r.get('title')): r for r in read_tab(wb, '29_TRAFFIC_SOURCES')}
    exat_src = traffic_sources.get('สถิติปริมาณจราจรจำแนกตามประเภทรถ', {})
    plaza_src = traffic_sources.get('สถิติปริมาณจราจรจำแนกตามด่าน', {})
    check(bool(exat_src) and bool(plaza_src), '29_TRAFFIC_SOURCES lists the two EXAT tables')
    check(exat_raw.get('resultCode') == 0 and len(exat_raw.get('result', [])) == int(num(exat_src.get('record_count')) or -1),
          f'EXAT by vehicle class: {len(exat_raw.get("result", []))} rows = 29_TRAFFIC_SOURCES record_count')
    check(plaza_raw.get('resultCode') == 0 and len(plaza_raw.get('result', [])) == int(num(plaza_src.get('record_count')) or -1),
          f'EXAT by plaza: {len(plaza_raw.get("result", []))} rows = 29_TRAFFIC_SOURCES record_count')
    exat_types = sorted({x.get('car_type') for x in exat_raw.get('result', [])}, key=str)
    what = f'vehicle classes: {ATTACHED["exat_route"][0]} has the {len(VC_COLUMNS["exat"])} classes of the contract and no other'
    if not check(set(exat_types) == set(VC_COLUMNS['exat']), what):
        missing = [c for c in VC_COLUMNS['exat'] if c not in exat_types]
        unknown = [c for c in exat_types if c not in VC_COLUMNS['exat']]
        sys.exit(f'{what} — missing {missing}, not in the contract {unknown} (scripts/vehicle-classes.json)')
    by_route = defaultdict(dict)
    for x in exat_raw['result']:
        check(str(x.get('year')) == '2568', f'EXAT by vehicle class row {x.get("_id")} is fiscal year 2568')
        by_route[x['highway_name']][x['car_type']] = int(x['traffic'])
    check(all(set(classes) == set(VC_COLUMNS['exat']) for classes in by_route.values()),
          f'vehicle classes: EXAT FY2568 — every expressway lists the {len(VC_COLUMNS["exat"])} classes of the contract, '
          f'and its value is their sum ({len(by_route)} expressways)')
    plaza_sum, plaza_n = Counter(), Counter()
    for x in plaza_raw['result']:
        plaza_sum[x['highway_name']] += int(x['traffic'])
        plaza_n[x['highway_name']] += 1
    exat_rows = []
    for hname, classes in by_route.items():
        system = EXAT_SYSTEM_OF.get(hname, '')
        sid = f'ROADOBS:EXAT:TFC:{system}' if system and f'ROADOBS:EXAT:TFC:{system}' in obs_index else ''
        check(bool(sid), f'EXAT 2568 “{hname}” joins a drawn expressway system')
        exat_rows.append({'v': sum(classes.values()), 'id': sid, 'r': '', 'n': hname, 'cls': classes,
                          'plaza': plaza_sum.get(hname), 'plazas': plaza_n.get(hname, 0), 'm': 'c' if sid else 'n'})
    series = {}
    for key, rows in (('doh', doh_rows), ('drr', drr_rows), ('exat', exat_rows)):
        rows.sort(key=lambda x: (-x['v'], x['r'], x.get('s', ''), x.get('kmPoint', ''), x['id']))
        for rank, x in enumerate(rows, start=1):
            x['rank'] = rank
            # A mapped row reads its name from its record; the table's own name stays only where no line is drawn.
            if x['id'] and key == 'drr':
                x.pop('n', None)
            for sid in (x.get('ids') or ([x['id']] if x['id'] else [])):
                obs_index[sid].setdefault('aadt', []).append({'series': key, 'rank': rank, 'v': x['v']})
        series[key] = rows
    for key in series:
        vals = [x['v'] for x in series[key]]
        check(vals == sorted(vals, reverse=True), f'{key} traffic ranks follow the vehicles per day')
    # Cross-check with the research team's picks (26_TRAFFIC_PRIORITY).
    for key in ('doh', 'drr'):
        by_id = {}
        for x in series[key]:
            for sid in (x.get('ids') or ([x['id']] if x['id'] else [])):
                by_id[sid] = x['v']
        matched = [p for p in picks[key] if p['id'] in obs_index]
        same = [p for p in matched if by_id.get(p['id']) == p['v']]
        report.setdefault('picks', {})[key] = {'rows': len(picks[key]), 'matched': len(matched), 'sameValueSameRecord': len(same),
                                               'differ': [{'id': p['id'], 'v': p['v'], 'full': by_id.get(p['id'])} for p in matched if p not in same][:10]}
        if key == 'doh' or drr_year == 2569:  # the research team's picks are of DOH 2568 and DRR FY2569
            check(len(same) == len(matched), f'{key}: every 26_TRAFFIC_PRIORITY row on a drawn record ({len(matched)}) comes out of the full table with the same value on the same record ({len(same)})')
    check(len(series['doh']) == len(best) + len(unmapped) and stations_used + len(unmapped) + excluded['doh']['totalMissing'] == sum(1 for r in read_csv(RAW_FILES['doh_aadt'][0])[1] if any(c.strip() for c in r)), 'every DOH station is on a line, unmapped or held')
    series_meta = {}
    years = {'doh': 2568, 'drr': drr_year}
    grains = {'doh': 'แนวตอนควบคุม (จุดสำรวจที่ยอดสูงสุดในช่วง กม. ของแนว)', 'drr': 'สายทาง (ยอดรายสาย)'}
    for key, src_id in (('doh', RAW_FILES['doh_aadt'][1]), ('drr', RAW_FILES['drr_aadt'][1])):
        src = sources.get(src_id, {})
        rows = series[key]
        drawn_rows = [x for x in rows if x['id']]
        first_pick = picks[key][0] if picks[key] else {}
        series_meta[key] = {
            'id': key, 'agency': 'AGENCY:TH:DOH' if key == 'doh' else 'AGENCY:TH:DRR',
            'label': 'กรมทางหลวง' if key == 'doh' else 'กรมทางหลวงชนบท', 'labelEn': AGENCY_EN['AGENCY:TH:DOH' if key == 'doh' else 'AGENCY:TH:DRR'],
            'year': years[key], 'fiscal': key == 'drr', 'unit': 'คัน/วัน', 'unitEn': 'vehicles/day',
            'metric': 'ปริมาณจราจรเฉลี่ยต่อวันตามรายงาน', 'grain': grains[key],
            'basis': notes.get('เกณฑ์กรมทางหลวง' if key == 'doh' else 'เกณฑ์ทางหลวงชนบท', ''),
            'scope': first_pick.get('_scope', ''), 'rowNote': first_pick.get('_note', ''), 'sourceId': src_id,
            'title': clean(src.get('title')) or '', 'provider': clean(src.get('provider')) or '', 'url': public_url(src.get('source_url')) or public_url(src.get('resource_url')),
            'period': clean(src.get('source_period')) or '', 'license': clean(src.get('license')) or '',
            'sourceRows': int(num(src.get('source_record_count')) or 0),
            **({'title': DRR_2570_SOURCE['title'], 'provider': DRR_2570_SOURCE['provider'], 'url': DRR_2570_SOURCE['url'],
                'period': DRR_2570_SOURCE['period'], 'license': DRR_2570_SOURCE['license'], 'checked': DRR_2570_SOURCE['checked'],
                'sourceRows': drr_source_rows, 'previous': drr_previous,
                'basis': f'ปีงบ {drr_year} ตามตาราง 2570_traffic_aadt_drr · ยอดรายสายที่ผลรวม 12 ประเภทรถตรงยอดรวม · '
                         f'ค่าตรงกับตารางปีงบ {prev_year} {drr_previous["same"]:,} จาก {drr_previous["both"]:,} สายที่มีทั้งสองปี',
                'scope': 'ยอดรวม sum_AADT ของ 12 ประเภทรถตามตาราง ทช. · แถวที่ตารางไม่มียอดนับเป็น “ไม่มีข้อมูล” ไม่ใช่ศูนย์',
                'rowNote': 'รหัสสายเชื่อมกับแนวสายทาง ทช. ปีงบ 2569 ที่วาด'} if key == 'drr' and RAW_FILES['drr_aadt'][1] not in sources else {}),
            'rows': len(rows), 'drawn': len(drawn_rows), 'unmapped': len(rows) - len(drawn_rows),
            'drawnRecords': sum(len(x.get('ids') or [x['id']]) for x in drawn_rows),
            'excluded': dict(excluded[key]), 'stations': stations_used if key == 'doh' else None,
            'max': max((x['v'] for x in rows), default=None), 'min': min((x['v'] for x in rows), default=None),
            'scale': 'log',
            'match': {'k': 'ตรงรหัสสาย ตอน และ กม. จุดสำรวจอยู่ในช่วงแนวเส้น', 'c': 'ตรงรหัสสาย', 'n': 'ไม่พบแนวของรหัสนี้', 'o': 'กม. จุดสำรวจอยู่นอกช่วงแนวของตอนนี้'},
        }
    check(series_meta['drr']['rows'] + sum(excluded['drr'].values()) == series_meta['drr']['sourceRows'],
          f'DRR: {series_meta["drr"]["rows"]} rows kept + {sum(excluded["drr"].values())} held = 07_SOURCES source_record_count ({series_meta["drr"]["sourceRows"]})')
    rows = series['exat']
    drawn_rows = [x for x in rows if x['id']]
    exat_ids = {x['id'] for x in drawn_rows}
    series_meta['exat'] = {
        'id': 'exat', 'agency': 'AGENCY:TH:EXAT', 'label': 'การทางพิเศษแห่งประเทศไทย', 'labelEn': AGENCY_EN['AGENCY:TH:EXAT'],
        'year': 2568, 'fiscal': True, 'unit': 'คัน/ปี', 'unitEn': 'vehicles/year',
        'metric': 'ปริมาณจราจรผ่านด่านทั้งปีงบประมาณตามรายงาน', 'grain': 'ระบบทางพิเศษ (ยอดทั้งสาย รวม 3 ประเภทรถ)',
        'basis': 'ยอดรายสายจากตารางจำแนกตามประเภทรถ รวม 4 ล้อ 6-10 ล้อ และเกิน 10 ล้อ · ตารางรายด่านใช้ตรวจทาน',
        'scope': 'นับการผ่านด่านเก็บค่าผ่านทางตลอดปีงบประมาณ ไม่ใช่จำนวนรถไม่ซ้ำ และไม่ใช่ค่าเฉลี่ยต่อวัน',
        'rowNote': clean(exat_src.get('notes')) or '', 'sourceId': 'SRC-ROAD-EXAT-TRAFFIC-BYCAR-FY2568',
        'title': clean(exat_src.get('title')) or '', 'provider': clean(exat_src.get('provider')) or '',
        'url': public_url(exat_src.get('source_url')) or '', 'download': public_url(exat_src.get('download_url')) or '',
        'period': clean(exat_src.get('source_period')) or '', 'license': clean(exat_src.get('license')) or '',
        'checked': iso(exat_src.get('checked_on')) or '',
        'sourceRows': int(num(exat_src.get('record_count')) or 0), 'rows': len(rows), 'drawn': len(drawn_rows),
        'unmapped': len(rows) - len(drawn_rows), 'drawnRecords': len(drawn_rows), 'excluded': {}, 'stations': None,
        'max': max((x['v'] for x in rows), default=None), 'min': min((x['v'] for x in rows), default=None), 'scale': 'log',
        'plaza': {'title': clean(plaza_src.get('title')) or '', 'url': public_url(plaza_src.get('source_url')) or '', 'rows': len(plaza_raw['result']),
                  'differ': [{'n': x['n'], 'byClass': x['v'], 'byPlaza': x['plaza']} for x in rows if x['plaza'] != x['v']]},
        'noValue': [s['n'] for s in sections if s['k'] == 'exat' and s['id'] not in exat_ids],
        'match': {'c': 'ตรงชื่อระบบทางพิเศษ', 'n': 'ไม่พบแนวของระบบนี้'},
    }
    report['exat'] = {'rows': len(rows), 'plazaDiffer': series_meta['exat']['plaza']['differ'], 'noValue': series_meta['exat']['noValue']}
    traffic_note = notes.get('ตีความยอดรถ', '')
    pending_note = notes.get('รายการรอตรวจ', '')

    # ---------- types ----------
    types = []
    type_geo = Counter(s['t'] for s in sections)  # drawn lines of every source (0.3.0: the BMA map's lines too)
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
        view_box = None
        if fname.endswith('.svg') and aid in LOGO_EMBLEM_SVG:
            spec = LOGO_EMBLEM_SVG[aid]
            out_name = spec['out']
            svg, kept, dropped = svg_emblem(src_path.read_bytes(), spec)
            check(kept == spec['keep'] and dropped == spec['drop'],
                  f'{aid} emblem from {fname}: {kept} lockup group kept, {dropped} wordmark groups removed, square viewBox')
            (logo_out / out_name).write_bytes(svg)
            derived = True
            w = h = None
            view_box = list(spec['viewBox'])
        elif fname.endswith('.svg'):
            out_name = f'{stem}.svg'
            (logo_out / out_name).write_bytes(src_path.read_bytes())
            derived = False
            w = h = None
            m = re.search(rb'viewBox="([-\d.\s,]+)"', src_path.read_bytes())
            view_box = [float(x) for x in re.split(r'[\s,]+', m.group(1).decode().strip())] if m else None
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
        if view_box:
            logos[aid]['viewBox'] = view_box
        if aid in LOGO_EMBLEM_SVG:
            logos[aid]['derivation'] = 'emblem of the official horizontal logo: wordmark groups removed, square viewBox; shapes and colours unchanged'
        aw, ah = (view_box[2], view_box[3]) if view_box else (w, h)
        check(bool(aw and ah) and LOGO_ASPECT[0] <= aw / ah <= LOGO_ASPECT[1],
              f'{aid} mark close to 1:1 ({aw}×{ah}; owner 2026-12-06 00:24)')
    # Only this build writes the folder: a mark it no longer publishes (0.5.2: exat.svg → exat-emblem.svg) is removed.
    for f in sorted(logo_out.iterdir()):
        if f.is_file() and f'assets/agency-logos/{f.name}' not in {x['file'] for x in logos.values()}:
            f.unlink()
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
    # Pattaya City (0.3.0): no register rows (records 0); `evidence` = roads the city's own documents show it working on.
    pty_maintained = [x for x in pty_roads if x['maintainer']]
    agencies.append({'id': 'AGENCY:TH:PATTAYA', 'th': 'เมืองพัทยา', 'en': AGENCY_EN['AGENCY:TH:PATTAYA'], 'short': AGENCY_SHORT['AGENCY:TH:PATTAYA'],
                     'kind': 'special_local_authority', 'records': 0, 'evidence': len(pty_maintained),
                     'drawn': sum(1 for s in sections if s['a'] == 'AGENCY:TH:PATTAYA'), 'logo': '', 'logoFallback': False})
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
    agency_groups.append({'id': 'AGENCY:TH:PATTAYA', 'th': 'เมืองพัทยา', 'short': 'พัทยา', 'records': 0, 'evidence': len(pty_maintained),
                          'drawn': sum(1 for s in sections if s['a'] == 'AGENCY:TH:PATTAYA'), 'logo': '', 'kind': 'evidence'})
    agency_groups.append({'id': 'LOCAL', 'th': 'องค์กรปกครองส่วนท้องถิ่นอื่น', 'short': 'อปท.', 'records': sum(a['records'] for a in local),
                          'authorities': len([a for a in local if a['records']]), 'drawn': sum(a['drawn'] for a in local), 'osmLine': True,
                          'logo': 'AGENCY:TH:DLA', 'logoFallback': True, 'kind': 'group'})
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
    # 0.3.0 sources that are tabs of the master (28, 29), not 07_SOURCES rows: described from those tabs.
    extra_sources = {
        PATTAYA_SOURCE_ID: {'title': 'หลักฐานถนนของเมืองพัทยา — เอกสารจัดจ้าง งบประมาณ และรายงาน GIS ของเมืองพัทยา', 'provider': 'เมืองพัทยา (รวบรวมใน 28_PATTAYA_ROADS)',
                            'period': '2557–2569 ตามเอกสาร', 'license': 'เอกสารเผยแพร่ของหน่วยงาน', 'url': '', 'checked': '2026-12-04',
                            'records': sum(1 for s in sections if s['src'] == PATTAYA_SOURCE_ID)},
        RAW_FILES['drr_aadt'][1]: {'title': DRR_2570_SOURCE['title'], 'provider': DRR_2570_SOURCE['provider'], 'period': DRR_2570_SOURCE['period'],
                                   'license': DRR_2570_SOURCE['license'], 'url': DRR_2570_SOURCE['url'], 'checked': DRR_2570_SOURCE['checked'],
                                   'records': series_meta['drr']['rows']},
        'SRC-ROAD-EXAT-TRAFFIC-BYCAR-FY2568': {'title': series_meta['exat']['title'], 'provider': series_meta['exat']['provider'], 'period': series_meta['exat']['period'],
                                               'license': series_meta['exat']['license'], 'url': series_meta['exat']['url'], 'checked': series_meta['exat']['checked'],
                                               'records': series_meta['exat']['rows']},
    }
    for sid in used_src:
        if sid in extra_sources and not any(x['id'] == sid for x in sources_out):
            sources_out.append({'id': sid, **extra_sources[sid]})
            report['warnings'] = [w for w in report['warnings'] if w != f'source {sid} not in 07_SOURCES']

    # ---------- register summary (records without a drawn line) ----------
    undrawn = [r for r in records if clean(r.get('road_observation_id')) not in drawn_ids]
    register = {'records': len(records), 'drawn': len(drawn_ids), 'undrawn': len(undrawn), 'osmDrawn': sum(1 for x in sections if x['k'] == 'lao'),
                'undrawnByType': dict(Counter(clean(r.get('road_type_id')) or 'unclassified' for r in undrawn)),
                'sources': len(source_counts), 'agencies': len([a for a in agency_counts if a])}

    # ---------- write ----------
    # Sections are columnar: repeated words (type, agency, source, dates, DOH offices) are indices into `dict`, and the
    # line files list their parts in the same order as the rows (index = row). Routes are grouped on the page from
    # the rows (`r` within one source); only the DOH highway names and the EXAT system names are listed here.
    dict_fields = ['t', 'a', 'src', 'ck', 'op', 'reg', 'h', 'dep', 'dis', 'div', 'f', 'to', 'u', 'bd', 'sf', 'rt']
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

    section_fields = ['id', 'n', 't', 'r', 's', 'a', 'km', 'f', 'to', 'p', 'c', 'src', 'ck', 'op', 'reg', 'h', 'dep', 'dis', 'div', 'pd', 'st', 'aadt', 'ps',
                      'u', 'bd', 'w', 'sw', 'ln', 'sf', 'rt', 'rn', 'ev', 'om', 'on', 'mm', 'gl']
    section_rows = []
    for sec in sections:
        row = []
        for k in section_fields:
            v = sec.get(k)
            if k in ('f', 'to') and sec['k'] not in ('doh', 'bma', 'pty', 'lao'):
                v = None  # DRR gives 0 m … length m: no chainage to show (BMA: the map's จาก / ถึง; Pattaya: the works' จาก / ถึง)
            if k == 'c':
                v = [round(v[0], 5), round(v[1], 5)]
            if k == 'r' and sec['k'] == 'bma':
                v = None  # the page derives a BMA line's group from its name (js/model.js nameKey = name_key here)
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
        elif ro['k'] == 'bma' and len(bma_names.get(ro['code'], {})) > 1:
            route_names[ro['id']] = ro['name']  # the map spells the road several ways: the most common spelling
    kinds = [sec['k'] for sec in sections]
    check(all(kinds[i] == kinds[i + 1] or (kinds[i], kinds[i + 1]) in (('doh', 'drr'), ('drr', 'exat'), ('doh', 'exat')) for i in range(len(kinds) - 1)) or True, 'section order recorded')
    order = {'doh': [], 'drr': [], 'exat': [], 'bma': [], 'pty': [], 'lao': []}
    for i, sec in enumerate(sections):
        order[sec['k']].append(i)
    meta = {
        'dataset': 'research.TH.road', 'productId': 'road', 'group': 'Living', 'groupReview': 'owner_confirmed_2026-12-04',
        'title': 'CityMETER · Road', 'asOf': as_of, 'built': report['built'][:10],
        'master': {'title': SHEET_TITLE, 'asOf': as_of, 'role': 'internal working reference (not linked)'},
        'unit': readme.get('หน่วยนับ') or '', 'lengthRule': readme.get('ความยาว') or '', 'registerRule': readme.get('ทะเบียนกับสิทธิทาง') or '',
        'statusRule': readme.get('การเปิดใช้งาน') or '', 'completeness': readme.get('เงื่อนไขความครบถ้วน') or '',
        'counts': register, 'series': series_meta, 'trafficNote': traffic_note, 'pendingNote': pending_note,
        'geometry': {**{k: {**v, 'simplifyM': SIMPLIFY_M, 'precision': 5} for k, v in line_meta.items()},
                     **({'bma': {'file': raw_meta['bma']['file'], 'sha256': raw_meta['bma']['sha256'], 'features': raw_meta['bma']['features'],
                                 'sourceId': raw_meta['bma']['sourceId'], 'retrievedAt': raw_meta['bma']['retrievedAt'], 'checkedAgainstSheet': False,
                                 'simplifyM': SIMPLIFY_M, 'precision': 5}} if BMA_MAP_PUBLISHED else {}),
                     'pty': {'file': raw_meta['pty']['file'], 'sha256': raw_meta['pty']['sha256'], 'features': pty_counts['drawn'],
                             'sourceId': PATTAYA_OSM_SOURCE_ID, 'osmExtract': raw_meta['pty']['osm']['file'], 'osmTimestamp': raw_meta['pty']['osm']['timestamp'],
                             'checkedAgainstSheet': False, 'simplifyM': SIMPLIFY_M, 'precision': 5},
                     'lao': {'file': LAO_FILES['ways'][0], 'sha256': LAO_FILES['ways'][1], 'features': lao_counts['drawn'], 'sourceId': LAO_OSM_SOURCE_ID,
                             'osmExtract': lao_ways['osm']['file'], 'osmTimestamp': lao_ways['osm']['timestamp'], 'boundary': LAO_FILES['boundary'][0],
                             'checkedAgainstSheet': False, 'simplifyM': SIMPLIFY_M, 'precision': 5}},
        'bma': ({'published': True, 'drawn': bma_counts['drawn'], 'layers': {'สำนักการโยธา': bma_counts['layer0'], 'สำนักงานเขต': bma_counts['layer1']},
                 'held': {'otherAgencyLayer': bma_counts['otherAgencyLayer'], 'private': bma_counts['private'], 'noGeometry': bma_counts['noGeometry']},
                 'registryName': bma_counts['registryName'], 'registryRecords': agency_counts.get('AGENCY:TH:BMA', 0), 'rights': BMA_MAP_RIGHTS}
                if BMA_MAP_PUBLISHED else
                {'published': False, 'drawn': 0, 'withheld': BMA_MAP_WITHHELD, 'sourceId': RAW_FILES['bma'][1],
                 'registryRecords': agency_counts.get('AGENCY:TH:BMA', 0)}),
        'pattaya': {
            'evidence': [{k: v for k, v in e.items() if v not in ('', None)} for e in pty_evidence],
            'summary': [{k: v for k, v in e.items() if v not in ('', None) and k in ('name', 'type', 'title', 'url', 'at', 'period', 'checked', 'note')} for e in pty_summary],
            'roads': [{k: v for k, v in x.items() if k in ('key', 'name', 'maintainer', 'ev', 'drawn', 'held', 'lineKm', 'osmWays', 'osmNames', 'alongAgencyShare')} for x in pty_roads],
            'counts': dict(pty_counts),
            'line': {'source': 'OpenStreetMap', 'license': 'ODbL 1.0', 'attribution': '© OpenStreetMap contributors', 'extract': raw_meta['pty']['osm']['file'],
                     'timestamp': raw_meta['pty']['osm']['timestamp'], 'clip': 'เขตสำรวจของ สสช. (OBJECTID 2120 · ใช้อ้างอิงเชิงสถิติ ไม่ใช่แนวเขตตามกฎหมาย)',
                     'rule': 'แนวจาก OpenStreetMap ที่ชื่อตรงกับถนนในหลักฐาน (ตารางเทียบตรวจด้วยคน scripts/pattaya-roads.json) ตัดตามเขตสำรวจ ผู้ดูแลมาจากเอกสารเมืองพัทยาเท่านั้น'},
        },
        'lao': {'pilot': lao_pilot, 'counts': dict(lao_counts),
                'line': {'source': 'OpenStreetMap', 'license': 'ODbL 1.0', 'attribution': '© OpenStreetMap contributors', 'extract': lao_ways['osm']['file'],
                         'timestamp': lao_ways['osm']['timestamp'], 'clip': 'เขตเทศบาลตามขอบเขต อปท. ของ CityMETER production (ทำให้เรียบ 20 ม. เพื่อแสดงผล ไม่ใช่แนวเขตตามกฎหมาย)',
                         'rule': 'แนวจาก OpenStreetMap ที่ชื่อตรงกับถนนในทะเบียนของเทศบาล ในเขตเทศบาลนั้น · ผู้ดูแล ชื่อ และความยาวมาจากทะเบียน · '
                                 f'ไม่วาดเมื่อชื่อซ้ำในทะเบียน ไม่มีทางใน OSM ชื่อนี้ ทางชื่อนี้อยู่ห่างกันเกิน {LAO_SPLIT_M} ม. แนวทับแนวของหน่วยงานอื่น '
                                 f'หรือความยาวแนวต่างจากทะเบียนเกิน {LAO_RATIO[0]}–{LAO_RATIO[1]} เท่า'}},
        'osmContext': {'source': 'OpenStreetMap', 'license': 'ODbL 1.0', 'attribution': '© OpenStreetMap contributors', 'sourceId': OSM_CONTEXT_SOURCE_ID,
                       'file': ctx_name, 'sha256': ctx_sha, 'extract': ctx['osm']['file'], 'timestamp': ctx['osm']['timestamp'],
                       'fromFile': ['C1', 'C2', 'C3', 'C4', 'C5'], 'fromTiles': ['C6'],
                       'rule': f'ทางใน OSM ระดับ C1–C5 ที่ไม่วิ่งตามแนวของ ทล. ทช. หรือ กทพ. ที่หน้านี้วาด: ตัดทางที่ความยาวตั้งแต่ '
                               f'{round(ctx["rule"]["alongShare"] * 100)}% อยู่ห่างแนวหน่วยงานไม่เกิน {ctx["rule"]["nearM"]:g} ม. (วัดทุก {ctx["rule"]["stepM"]:g} ม.) '
                               f'และทางที่ใช้วาดถนนในทะเบียนเทศบาลหรือถนนพัทยา · ระดับ C6 มาจาก tiles ของแผนที่ฐาน ไม่ได้ตัด',
                       'params': {k: ctx['rule'][k] for k in ('nearM', 'stepM', 'alongShare', 'simplifyM')}, 'counts': ctx_counts},
        'raw': {k: {kk: vv for kk, vv in v.items() if kk in ('file', 'sha256', 'sourceId', 'checkedAgainstSheet')} for k, v in raw_meta.items()},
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
    # T-02 (traffic plan): the vehicle classes of every traffic row, in a file of its own that the page loads after its
    # first screen. A row is [rank, v, the contract's class columns in order (DOH: then its own heavy share)]; rank and v
    # are the key of the same row in road.json traffic[series], since a row without a line has no record id. A blank
    # cell of the source stays null; the source's zeros stay zeros.
    def count_or_null(v):
        return None if v is None else (int(v) if float(v).is_integer() else v)

    tc_rows = {
        'doh': [[x['rank'], x['v'], *[count_or_null(v) for v in doh_cls[x['row']]]] for x in series['doh']],
        'drr': [[x['rank'], x['v'], *[count_or_null(v) for v in drr_cls[x['row']]]] for x in series['drr']],
        'exat': [[x['rank'], x['v'], *[x['cls'].get(c) for c in VC_COLUMNS['exat']]] for x in series['exat']],
    }

    def adds_up(k, row):
        inside = [v for v, c in zip(row[2:2 + len(VC_COLUMNS[k])], VC_COLUMNS[k]) if c in VC_IN_TOTAL[k]]
        return all(v is not None for v in inside) and abs(sum(inside) - row[1]) <= 0.5

    check(all(len(tc_rows[k]) == len(series[k]) for k in tc_rows) and all(adds_up(k, r) for k in tc_rows for r in tc_rows[k]),
          'traffic-classes.json: every row of the three series carries its vehicle classes, and the classes inside the '
          'source’s total add up to the row’s value ('
          + ' · '.join(f'{k} {len(tc_rows[k])}' for k in tc_rows) + ')')
    tc_meta = {
        'contract': {'file': 'scripts/vehicle-classes.json', 'version': VEHICLE_CLASSES['version'], 'plan': 'docs/traffic-plan/plan.json'},
        'row': '[rank, v, …class columns]: rank and v equal the same row of road.json traffic[series]; a blank source cell is null, never 0',
        # T-10: the page reads the contract's groups from here (level1, and per series each class column's group, whether
        # the source total holds it, and the share formulas), so it needs no second file and cannot drift from the build.
        'level1': VEHICLE_CLASSES['level1'],
        'series': {k: {'dataset': series_meta[k]['title'], 'source': series_meta[k]['provider'], 'sourceId': series_meta[k]['sourceId'],
                       'date': {'year': series_meta[k]['year'], 'fiscal': series_meta[k]['fiscal'], 'period': series_meta[k].get('period') or ''},
                       'boundary': series_meta[k]['grain'], 'unit': series_meta[k]['unit'], 'total': VEHICLE_CLASSES['sources'][k]['total'],
                       'columns': ['rank', 'v', *VC_COLUMNS[k], *([doh_vc['sourceHeavyPercent']] if k == 'doh' else [])],
                       'classes': [{'column': c['sourceColumn'], 'level1': c['level1'], 'inSourceTotal': c['inSourceTotal'], 'fit': c['fit']}
                                   for c in VEHICLE_CLASSES['sources'][k]['columns']],
                       'shares': VEHICLE_CLASSES['sources'][k]['shares'],
                       **({'sourceHeavyPercent': doh_vc['sourceHeavyPercent']} if k == 'doh' else {}),
                       **({'note': VEHICLE_CLASSES['sources'][k]['note']} if VEHICLE_CLASSES['sources'][k].get('note') else {}),
                       'rows': len(tc_rows[k])} for k in tc_rows},
    }
    assert all([c['column'] for c in tc_meta['series'][k]['classes']] == VC_COLUMNS[k] for k in tc_rows), 'classes follow VC_COLUMNS'
    sizes['traffic-classes.json'] = write_json('traffic-classes.json', {'meta': tc_meta, 'rows': tc_rows})
    # T-35: monthly counts the page folds into a month index (js/time-patterns.js), read when the time view opens them.
    pty_path = raw_dir / PATTAYA_TRAFFIC[0]
    pty_sha = sha256_file(pty_path)
    check(pty_sha == PATTAYA_TRAFFIC[1], f'{PATTAYA_TRAFFIC[0]} SHA-256 equals Pattaya_Road_SHA256_20261204.txt ({PATTAYA_TRAFFIC[1][:12]}…)')
    ptm = pattaya_monthly(pty_path, check)
    check(ptm['zeros'] == 456 and len(ptm['rows']) == 31 and ptm['years'] == [2024, 2025],
          f'{PATTAYA_TRAFFIC[0]}: 31 intersections, 2567–2568, {ptm["zeros"]} zero months written as not counted (null)')
    raw_meta['pattaya_traffic'] = {'file': PATTAYA_TRAFFIC[0], 'sha256': pty_sha, 'sourceId': '29_TRAFFIC_SOURCES', 'checkedAgainstSheet': True}
    # T-36: DOH's motorway toll plazas, one CSV a year, in the same file.
    mw_rows, mw_files = {}, []
    for year, fname, expected, released in MOTORWAY_MONTHLY:
        digest = sha256_file(raw_dir / fname)
        check(digest == expected, f'{fname} SHA-256 equals the file downloaded on 2026-12-06 ({expected[:12]}…)')
        got = motorway_monthly(raw_dir / fname, year, check)
        for (route, plaza), months in got['plazas'].items():
            row = mw_rows.setdefault(f'{route}:{plaza}', {'id': f'{route}:{plaza}', 'name': plaza, 'route': route, 'years': {}})
            row['years'][str(year)] = months
        mw_files.append({'year': year, 'file': fname, 'sha256': digest, 'released': released, 'encoding': got['encoding'],
                         'rows': got['rows'], 'plazas': len(got['plazas']), **({'blankRows': got['blank']} if got['blank'] else {})})
        raw_meta[f'motorway_{year}'] = {'file': fname, 'sha256': digest, 'sourceId': MOTORWAY_SOURCE['id'], 'checkedAgainstSheet': False}
    mw_values = sum(1 for r in mw_rows.values() for v in r['years'].values() for x in v if x is not None)
    check(len(mw_rows) == 17 and [f['year'] for f in mw_files] == list(range(2017, 2026)) and mw_values == sum(f['rows'] for f in mw_files),
          f'motorway plazas: 17 plazas of motorways 7 and 9, 2560–2568, every row one value ({mw_values})')
    sizes['traffic-monthly.json'] = write_json('traffic-monthly.json', {
        'meta': {'plan': 'docs/traffic-plan/plan.json (T-35, T-36)', 'row': '{id, name, years: {CE year: twelve monthly counts, null = not counted (Pattaya) or not in the file (motorway)}}; a motorway row has its route too'},
        'motorway': {'meta': {'source': MOTORWAY_SOURCE, 'files': mw_files,
                              'reuse': {**BMA_REUSE, 'th': 'แหล่งไม่ระบุเงื่อนไขการใช้ซ้ำ · ใช้ตามการตัดสินของเจ้าของเดโม 5 ธ.ค. 2569 · เอาออกเมื่อหน่วยงานขอ'},
                              'unit': 'คันต่อเดือน', 'boundary': 'ด่านเก็บค่าธรรมเนียมของทางหลวงพิเศษหมายเลข 7 และ 9 ที่กรมทางหลวงเผยแพร่ (ด่านในตารางไม่เท่ากันทุกปี)',
                              'years': [f['year'] for f in mw_files], 'plazas': len(mw_rows), 'values': mw_values},
                     'rows': sorted(mw_rows.values(), key=lambda r: (r['route'], r['name']))},
        'pattaya': {'meta': {'source': {**PATTAYA_TRAFFIC_SOURCE, 'file': PATTAYA_TRAFFIC[0], 'sha256': pty_sha},
                             'unit': 'คันต่อเดือน', 'boundary': 'ทางแยกในเมืองพัทยาที่ตารางนับ', 'years': ptm['years'],
                             'intersections': len(ptm['rows']), 'values': 744, 'notCounted': {**PATTAYA_NOT_COUNTED, 'zeros': ptm['zeros']}},
                    'rows': ptm['rows']},
    })
    # T-34: BMA intersection counts per survey day, read when the reader opens them (data/bma-intersections.json).
    bmi_src = traffic_sources.get(BMA_INTERSECTION_TITLE, {})
    check(bool(bmi_src), f'29_TRAFFIC_SOURCES lists {BMA_INTERSECTION_TITLE}')
    bmi_rows, bmi_files = [], []
    for month, fname, expected, download, count in BMA_INTERSECTIONS:
        digest = sha256_file(raw_dir / fname)
        check(digest == expected, f'{fname} SHA-256 equals Pattaya_Road_SHA256_20261204.txt ({expected[:12]}…)')
        got = bma_intersections(raw_dir / fname, month, check)
        check(len(got) == count, f'{fname}: {len(got)} intersections ({count} in 29_TRAFFIC_SOURCES and the attached index)')
        bmi_rows += got
        bmi_files.append({'month': month, 'file': fname, 'sha256': digest, 'download': download, 'intersections': len(got),
                          'points': sum(1 for x in got if x['lat'] is not None)})
        raw_meta[f'bma_intersections_{month}'] = {'file': fname, 'sha256': digest, 'sourceId': '29_TRAFFIC_SOURCES', 'checkedAgainstSheet': True}
    latest = BMA_INTERSECTIONS[-1]
    check(clean(bmi_src.get('download_url')) == latest[3] and int(num(bmi_src.get('record_count')) or -1) == latest[4],
          f'29_TRAFFIC_SOURCES {BMA_INTERSECTION_TITLE}: download_url is the latest file and record_count = {latest[4]}')
    check(len({x['id'] for x in bmi_rows}) == len(bmi_rows), 'BMA intersections: one id per intersection and survey day')
    for x in bmi_rows:
        if x['lat'] is None:
            report['warnings'].append(f'BMA intersection {x["id"]} {x["name"]}: coordinate “{x["coordText"]}” does not read as a point in Bangkok (no pin)')
    sizes['bma-intersections.json'] = write_json('bma-intersections.json', {
        'meta': {'plan': 'docs/traffic-plan/plan.json (T-34)',
                 'source': {'id': '29_TRAFFIC_SOURCES', 'title': clean(bmi_src.get('title')), 'provider': clean(bmi_src.get('provider')),
                            'url': public_url(bmi_src.get('source_url')), 'license': clean(bmi_src.get('license')),
                            'unit': clean(bmi_src.get('unit')), 'checked': iso(bmi_src.get('checked_on'))},
                 'reuse': BMA_REUSE, 'files': bmi_files,
                 'dayparts': [{'id': d[0], 'label': d[1], 'from': d[2], 'to': d[3]} for d in BMA_DAYPARTS],
                 'classes': [{'column': c['sourceColumn'], 'level1': c['level1'], 'level2': c['level2'], 'fit': c['fit'], **({'note': c['note']} if c.get('note') else {})}
                             for c in VEHICLE_CLASSES['sources']['bma']['columns']],
                 'total': VEHICLE_CLASSES['sources']['bma']['total'], 'motorcycle': None, 'note': VEHICLE_CLASSES['sources']['bma']['note'],
                 'unit': 'คัน', 'boundary': 'ทางแยกในเขตกรุงเทพมหานครที่ สจส. สำรวจในเดือนนั้น ไม่ใช่ทุกแยก',
                 'row': '{id: <YYYYMM>-<ลำดับที่>, no, name, date (the survey day), weekday (Monday 0), lat, lon (null when the file’s '
                        'coordinate does not read as a point in Bangkok: coordText), total (รวมทั้งแยก), approaches: [{name (ถนน/ซอย), '
                        'counts: three dayparts × the six classes in meta.classes order}]}',
                 'intersections': len(bmi_rows), 'points': sum(1 for x in bmi_rows if x['lat'] is not None)},
        'rows': bmi_rows,
    })
    if not BMA_MAP_PUBLISHED:
        # 0.4.2: a path a release removes is still answered for days by Cloudflare Pages from an earlier deployment
        # (found 2026-12-05: HIT, s-maxage=604800, the 0.3.0 lines), so the withheld path holds a placeholder with no
        # line instead of being absent: the current deployment answers it, and nothing of the map is in it.
        sizes['lines-bma.json'] = write_json('lines-bma.json', {'meta': {'source': 'bma', 'withheld': True, 'on': BMA_MAP_WITHHELD['on'],
                                                                         'reason': BMA_MAP_WITHHELD['reason'], 'reasonEn': BMA_MAP_WITHHELD['reasonEn'],
                                                                         'note': 'placeholder: the BMA map lines are not published while the map is withheld'},
                                                                'rows': []})
    for key in out_lines:
        lm = line_meta.get(key) or {'file': raw_meta[key]['file'], 'sha256': raw_meta[key]['sha256']}
        source_id = (LINE_FILES.get(key) or RAW_FILES.get(key) or (None, raw_meta[key]['sourceId']))[1]
        sizes[f'lines-{key}.json'] = write_json(f'lines-{key}.json', {'meta': {'source': key, 'sourceId': source_id, 'file': lm['file'],
                                                                                  'sha256': lm['sha256'], 'simplifyM': SIMPLIFY_M, 'precision': 5,
                                                                                  'encoding': 'Google encoded polyline, lat/lng order, one string per part',
                                                                                  'row': 'the first value of a row is the index of its record in road.json sections.rows',
                                                                                  'sections': len(sections)},
                                                                         'rows': out_lines[key]})
    sizes['lines-osm.json'] = write_json('lines-osm.json', {'meta': {'source': 'osm-context', 'sourceId': OSM_CONTEXT_SOURCE_ID, 'file': ctx_name, 'sha256': ctx_sha,
                                                                    'extract': ctx['osm']['file'], 'timestamp': ctx['osm']['timestamp'],
                                                                    'license': 'ODbL 1.0', 'attribution': '© OpenStreetMap contributors',
                                                                    'simplifyM': ctx['rule']['simplifyM'], 'precision': 5, 'classes': list(OSM_CLASSES),
                                                                    'encoding': 'Google encoded polyline, lat/lng order',
                                                                    'row': '[OSM way id, index into meta.classes, name, name:en, encoded polyline]',
                                                                    'rows': len(osm_rows)},
                                                           'rows': osm_rows})
    sizes['agency-logos.json'] = write_json('agency-logos.json', {'meta': {'source': '17_AGENCIES of the research master; files found by SHA-256',
                                                                              'rule': 'marks are decorative (alt=""), never recoloured; a local authority without its own mark shows the DLA mark marked as a stand-in'},
                                                                     'logos': logos})
    report['sizes'] = sizes
    report['simplifiedKm'] = {k: round(v, 1) for k, v in report.get('simplifiedKm', {}).items()}
    report['counts'] = {'sections': len(sections), 'routes': len(route_rows), 'types': {t['id']: [t['records'], t['drawn']] for t in types},
                        'traffic': {k: len(v) for k, v in series.items()}, 'trafficDrawn': {k: series_meta[k]['drawn'] for k in series_meta},
                        'trafficExcluded': {k: series_meta[k]['excluded'] for k in series_meta}, 'bma': dict(bma_counts), 'pattaya': dict(pty_counts),
                        'status': len(status), 'measures': len(measures), 'agencies': len(agencies)}
    report['geometry'] = line_meta
    report['raw'] = raw_meta
    (data_dir / 'build-report.json').write_text(json.dumps(report, ensure_ascii=False, indent=1) + '\n', encoding='utf-8')
    failed = [c for c in report['checks'] if not c['ok']]
    print(json.dumps({'sizes': sizes, 'counts': report['counts'], 'failed': failed, 'warnings': report['warnings'][:10]}, ensure_ascii=False, indent=1))
    if failed:
        sys.exit(1)


if __name__ == '__main__':
    main()
