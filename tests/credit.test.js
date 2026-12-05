// The map's credit and the terms of the BMA map's lines (0.5.1): release 0.5.0 drew the BMA official road map again
// without naming it on the map, and its English credit stayed half Thai while the missing list read empty.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { roadLinesAttribution } from '../js/map-layers.js';
import { registerDictionary, translate, SHELL_EN } from '../js/shell/i18n.js';
import ROAD_EN from '../js/lang-en.js';
import { renderSection } from '../js/panel.js';

registerDictionary(SHELL_EN);
registerDictionary(ROAD_EN);
registerDictionary({exact: {'กรมทางหลวง': 'Department of Highways', 'กรมทางหลวงชนบท': 'Department of Rural Roads'}});

const data = JSON.parse(readFileSync(new URL('../data/road.json', import.meta.url), 'utf8'));

test('the credit names the BMA map exactly when its lines are drawn', () => {
  assert.match(roadLinesAttribution({bma: true}), /แผนที่ถนน กทม\. \(สำนักการวางผังและพัฒนาเมือง\)/);
  assert.doesNotMatch(roadLinesAttribution({bma: false}), /กทม\./);
  assert.equal(roadLinesAttribution(), roadLinesAttribution({bma: false}), 'the default names no withheld source');
  const app = readFileSync(new URL('../js/app.js', import.meta.url), 'utf8');
  assert.match(app, /roadLinesAttribution\(\{bma: state\.data\.meta\.bma\?\.published === true\}\)/, 'the page asks the data');
  if (data.meta.bma.published) assert.ok(data.meta.sources.some(x => x.id === 'SRC-ROAD-BMA-CPUD-MAP-20261204'));
});

test('the credit reads in English as a whole, or is listed as missing', () => {
  // MapLibre writes the credits into one text node up to the next link: “… | ขอบเขตจังหวัด:” before the province
  // credit, “… |” before the basemap's (0.5.2: the live English page of 0.5.1 kept that one Thai).
  for (const bma of [true, false]) for (const tail of [' | ขอบเขตจังหวัด:', ' |', '']) {
    const en = translate(`${roadLinesAttribution({bma})}${tail}`);
    assert.ok(en, `bma=${bma} tail=“${tail}”: translated`);
    assert.doesNotMatch(en, /[ก-๙]/, `bma=${bma}: no Thai left in “${en}”`);
    assert.match(en, /^Road lines: Department of Highways · Department of Rural Roads · EXAT \/ Ministry of Transport · /);
    if (tail === ' |') assert.match(en, / \|$/, 'the separator stays');
  }
  assert.match(translate(roadLinesAttribution({bma: true})), /BMA road map \(Department of City Planning and Urban Development\)/);
  assert.equal(translate('แนวถนน: หน่วยงานสมมติ'), null, 'an unknown part leaves the credit on the missing list');
});

test('a BMA line says the source states no reuse terms, on what basis it is shown, in Thai and English', () => {
  const bma = {rights: {terms: 'the map portal states no reuse terms', decidedOn: '2026-12-05', removeOnRequest: true}};
  const d = {section: {kind: 'bma', id: 'BMAMAP:0:1', name: 'ซอยทดสอบ', checkedOn: '2026-12-04'}, provinces: [], status: [], source: null};
  const html = renderSection(d, {bma});
  assert.match(html, /<dt>เงื่อนไขการใช้<\/dt><dd>หน้าแหล่งไม่ระบุเงื่อนไขการใช้ซ้ำ<br><span class="hint">ใช้ตามการตัดสินของเจ้าของเดโม 5 ธ\.ค\. 2569 · เอาออกเมื่อหน่วยงานขอ<\/span><\/dd>/);
  assert.doesNotMatch(renderSection(d, {bma: null}), /เงื่อนไขการใช้/, 'no terms line without the record');
  assert.equal(translate('เงื่อนไขการใช้'), 'Terms of use');
  assert.equal(translate('หน้าแหล่งไม่ระบุเงื่อนไขการใช้ซ้ำ'), 'The source page states no reuse terms');
  assert.equal(translate('ใช้ตามการตัดสินของเจ้าของเดโม 5 ธ.ค. 2569 · เอาออกเมื่อหน่วยงานขอ'), 'Used by the demo owner’s decision of 5 Dec 2026 · removed if the agency asks');
});

test('the status line: one pin, many pins (0.5.2)', () => {
  assert.equal(translate('1 หมุด · 18,091 ตอนและสายบนแผนที่'), '1 pin · 18,091 records on the map');
  assert.equal(translate('150 หมุด · 18,091 ตอนและสายบนแผนที่'), '150 pins · 18,091 records on the map');
});

test('the credit keeps clear of the status line (0.5.2)', () => {
  const app = readFileSync(new URL('../js/app.js', import.meta.url), 'utf8');
  assert.match(app, /attrib\.style\.maxWidth = max/, 'syncMapChrome bounds the credit by the status line');
  assert.match(app, /status\.getBoundingClientRect\(\)\.right - 8 - sides/, 'max-width is the content box: the padding comes off (0.5.3)');
  assert.match(app, /chrome\.observe\(\$\('map-status'\)\)/, 'a new status text re-measures');
});

test('every agency mark is close to 1:1 and sits in the same square box (owner 2026-12-06 00:24)', () => {
  const logos = JSON.parse(readFileSync(new URL('../data/agency-logos.json', import.meta.url), 'utf8')).logos;
  assert.ok(Object.keys(logos).length >= 5);
  for (const [id, l] of Object.entries(logos)) {
    const [w, h] = l.viewBox ? l.viewBox.slice(2) : [l.width, l.height];
    assert.ok(w && h && w / h >= 0.9 && w / h <= 1.1, `${id}: ${w}×${h}`);
    assert.ok(readFileSync(new URL(`../${l.file}`, import.meta.url)).length > 0, `${id}: ${l.file} is published`);
  }
  const exat = logos['AGENCY:TH:EXAT'];
  assert.equal(exat.file, 'assets/agency-logos/exat-emblem.svg');
  assert.equal(exat.derived, true, 'derived by the build from the official file');
  assert.equal(exat.sourceSha256, '95571f23c1e86fc54c7c3f54bd9a85c3c8906d30a850f6229b4301eac3cd8325', 'the official horizontal file of 17_AGENCIES');
  const svg = readFileSync(new URL(`../${exat.file}`, import.meta.url), 'utf8');
  assert.doesNotMatch(svg, /M67\.4,26\.7/, 'the wordmark is not in the emblem');
  for (const fill of ['#03056A', '#E91111', '#0A0A0A']) assert.ok(svg.includes(fill), `colour ${fill} unchanged`);
  const css = readFileSync(new URL('../styles.css', import.meta.url), 'utf8');
  assert.match(css, /\.logo-plate img \{[^}]*width: var\(--logo-h, 24px\); height: var\(--logo-h, 24px\); object-fit: contain;/);
});
