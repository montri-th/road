import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {PROVINCE_LIST, LEGACY_CODES, provinceByCode, resolveProvince} from '../js/provinces-list.js';

// The demo family's area index (CityMETER production base info, the codes every other demo addresses a province
// with): DOPA code → letters, read from montri-th/school data/area-index.json at c10f951
// (SHA-256 a2232a51daf9fe35f04cd4146c3b428198875ff5d88a402b59a8b974f636b8be).
const FAMILY = ['10:BKK', '11:SPK', '12:NBI', '13:PTE', '14:AYA', '15:ATG', '16:LRI', '17:SBR', '18:CNT', '19:SRI', '20:CBI', '21:RYG', '22:CTI', '23:TRT', '24:CCO', '25:PRI', '26:NYK', '27:SKW', '30:NMA', '31:BRM', '32:SRN', '33:SSK', '34:UBN', '35:YST', '36:CPM', '37:ACR', '38:BKN', '39:NBP', '40:KKN', '41:UDN', '42:LEI', '43:NKI', '44:MKM', '45:RET', '46:KSN', '47:SNK', '48:NPM', '49:MDH', '50:CMI', '51:LPN', '52:LPG', '53:UTT', '54:PRE', '55:NAN', '56:PYO', '57:CRI', '58:MSN', '60:NSN', '61:UTI', '62:KPT', '63:TAK', '64:STI', '65:PLK', '66:PCT', '67:PNB', '70:RBR', '71:KRI', '72:SPB', '73:NPT', '74:SKN', '75:SKM', '76:PBI', '77:PKN', '80:NST', '81:KBI', '82:PNA', '83:PKT', '84:SNI', '85:RNG', '86:CPN', '90:SKA', '91:STN', '92:TRG', '93:PLG', '94:PTN', '95:YLA', '96:NWT'];

test('every province code is the family area index code of the same DOPA code (0.7.1, P-T35)', () => {
  assert.equal(PROVINCE_LIST.length, 77);
  assert.deepEqual(PROVINCE_LIST.map(p => `${p.dopaCode}:${p.code}`).sort(), [...FAMILY].sort());
});

test('an old address keeps its province: UTD and NRT open Uttaradit and Nakhon Si Thammarat', () => {
  assert.deepEqual(LEGACY_CODES, {UTD: 'UTT', NRT: 'NST'});
  assert.equal(provinceByCode('UTD')?.code, 'UTT');
  assert.equal(provinceByCode('nrt')?.code, 'NST');
  assert.equal(provinceByCode('UTT')?.th, 'อุตรดิตถ์');
  assert.equal(provinceByCode('NST')?.th, 'นครศรีธรรมราช');
  assert.equal(resolveProvince('UTD')?.code, 'UTT');
  assert.equal(provinceByCode('XYZ'), null);
});

test('the data and the province outlines use the family codes only', () => {
  const codes = new Set(PROVINCE_LIST.map(p => p.code));
  const road = JSON.parse(readFileSync(new URL('../data/road.json', import.meta.url), 'utf8'));
  const f = Object.fromEntries(road.sections.fields.map((name, i) => [name, i]));
  const seen = new Set();
  for (const row of road.sections.rows) {
    seen.add(row[f.p]);
    for (const c of Array.isArray(row[f.ps]) ? row[f.ps] : []) seen.add(c);
  }
  for (const t of road.traffic.doh) if (t.provinceTable) seen.add(t.provinceTable);
  for (const p of road.provinces) seen.add(p.code);
  seen.delete('');
  assert.deepEqual([...seen].filter(c => !codes.has(c)), [], 'every province value of road.json is a family code');
  const outlines = JSON.parse(readFileSync(new URL('../data/provinces.geojson', import.meta.url), 'utf8'));
  assert.deepEqual(outlines.features.map(x => x.properties.code).sort(), [...codes].sort());
  assert.ok(outlines.features.every(x => x.id === x.properties.code));
});
