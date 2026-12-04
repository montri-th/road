// The English dictionary (js/lang-en.js) on the shared translator (js/shell/i18n.js): sentences the panels build read
// in English, names stay as the sources write them, and a part without English gives way instead of printing “null”.
import test from 'node:test';
import assert from 'node:assert/strict';
import { registerDictionary, registerNames, keepThai, translate, translateIn, SHELL_EN } from '../js/shell/i18n.js';
import ROAD_EN from '../js/lang-en.js';

registerDictionary(SHELL_EN);
registerDictionary(ROAD_EN);
registerNames([['กรุงเทพมหานคร', 'Bangkok'], ['นนทบุรี', 'Nonthaburi']]);
registerDictionary({exact: {'กรมทางหลวง': 'Department of Highways', 'กรมทางหลวงชนบท': 'Department of Rural Roads'}});
keepThai(['แขวงคลองสองต้นนุ่น - พิมพา', 'นบ.3021', 'ถนนราชพฤกษ์ (กม.ที่ 28+000 - 42+200)']);

test('road labels, ranks and series years', () => {
  assert.equal(translate('ทล.7'), 'Hwy 7');
  assert.equal(translate('ทล.7 แขวงคลองสองต้นนุ่น - พิมพา'), 'Hwy 7 แขวงคลองสองต้นนุ่น - พิมพา');
  assert.equal(translate('นบ.3021 ถนนราชพฤกษ์ (กม.ที่ 28+000 - 42+200)'), 'นบ.3021 ถนนราชพฤกษ์ (กม.ที่ 28+000 - 42+200)');
  assert.equal(translate('1 · ทล.7'), '1 · Hwy 7');
  assert.equal(translate('คัน/วัน · กรมทางหลวง 2568'), 'vehicles/day · Department of Highways 2025');
  assert.equal(translate('คัน/วัน · กรมทางหลวงชนบท 2569'), 'vehicles/day · Department of Rural Roads FY2026');
  assert.equal(translate('ช่วงทางที่รถมากที่สุดของกรมทางหลวง · ปี 2568'), 'The busiest section of the Department of Highways · 2025');
  assert.equal(translate('สายที่รถมากที่สุดของกรมทางหลวงชนบท · ปีงบประมาณ 2569'), 'The busiest line of the Department of Rural Roads · FY2026');
  assert.equal(translate('ใน 96 อันดับอยู่ในนนทบุรี'), 'of 96 ranked are in Nonthaburi');
  assert.equal(translate('ใน 100 อันดับแรกอยู่ในนนทบุรี'), 'of the top 100 ranked are in Nonthaburi');
  // 0.3.0: three series, each in its own unit (EXAT counts toll-plaza passages per fiscal year).
  assert.equal(translate('กทพ. 2568'), 'EXAT FY2025');
  assert.equal(translate('การทางพิเศษแห่งประเทศไทย ปีงบประมาณ 2568'), 'Expressway Authority of Thailand FY2025');
  assert.equal(translate('ทางพิเศษที่รถผ่านด่านมากที่สุดของการทางพิเศษแห่งประเทศไทย · ปีงบประมาณ 2568'), 'The expressway with the most toll-plaza passages of the Expressway Authority of Thailand · FY2025');
  assert.equal(translate('30 แรกจาก 2,181 อันดับในตัวกรอง'), 'first 30 of 2,181 ranked in the filter');
  assert.equal(translate('อันดับ 1 ศรีรัช: 221,867,998 คัน/ปี กดเพื่อดูช่วงทางนี้'), 'Rank 1 ศรีรัช: 221,867,998 vehicles/year — press to open this record');
  assert.equal(translate('กรมทางหลวง · 2568'), 'Department of Highways · 2025', 'the series switcher');
  assert.equal(translate('กรมทางหลวงชนบท · 2569'), 'Department of Rural Roads · FY2026');
});

test('a part without English gives way: never “null” in a sentence', () => {
  assert.equal(translate('ช่วงทางที่รถมากที่สุดของหน่วยงานสมมติ'), null);
  assert.equal(translate('สายทาง · หน่วยงานสมมติ'), null);
});

test('dates and counts', () => {
  assert.equal(translate('ประกาศยกเว้นค่าผ่านทางชั่วคราว · มีผล 30 ธ.ค. 2569'), null, 'the status label itself comes from the data');
  assert.equal(translate('มีผล 30 ธ.ค. 2569'), 'effective 30 Dec 2026');
  assert.equal(translate('12 หมุด · 6,781 ตอนและสายบนแผนที่'), '12 pins · 6,781 records on the map');
  assert.equal(translate('1 รายงาน'), '1 report');
});

test('the reports near a record’s line count in English by their number (live 0.1.1 read “8 Report”)', () => {
  const span = n => ({matches: sel => sel === '.mode-near-list .mode-text > span', querySelector: () => ({textContent: n})});
  assert.equal(translateIn(span('8'), 'รายงาน'), 'reports');
  assert.equal(translateIn(span('1'), 'รายงาน'), 'report');
  assert.equal(translateIn(span('1,204'), 'รายงาน'), 'reports');
  assert.equal(translateIn({matches: () => false}, 'รายงาน'), 'Report', 'elsewhere the word stays the column label');
});
