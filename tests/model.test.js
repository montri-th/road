import test from 'node:test';
import assert from 'node:assert/strict';
import { lutIndex, lutValue, countNearLine, highwayNumber, routeKeyOf, kindOf, nameKey, thaiDate, SERIES } from '../js/model.js';
import { computeInsight, provinceOfRow } from '../js/profile-model.js';
import { barScale, barHeight, barRing, cycleHits, metresPerPixel } from '../js/scene.js';
import { FAMILIES } from '../js/scales.js';

test('a value maps to its sample of the 41-value LUT inside its own series, on a log scale (0.3.0)', () => {
  assert.equal(lutIndex(10, 10, 1000), 0);
  assert.equal(lutIndex(1000, 10, 1000), 40);
  assert.equal(lutIndex(100, 10, 1000), 20, 'the geometric middle takes the middle sample');
  assert.equal(lutIndex(60, 10, 110), 30, 'a linear middle sits above the middle on a log scale');
  assert.equal(lutIndex(null, 0, 1), null);
  assert.equal(lutIndex(0, 10, 110), null, 'zero or less has no sample: missing is never a colour');
  assert.equal(Math.round(lutValue(0.5, 10, 1000)), 100, 'the legend middle tick reads the same scale');
  assert.equal(FAMILIES.activity.lut.length, 41);
});

test('reports near a line: straight-line metres from the segments, the line\'s box first', () => {
  const line = [[[100.5, 13.7], [100.51, 13.7]]];
  const points = [{lng: 100.505, lat: 13.7015}, {lng: 100.505, lat: 13.705}, {lng: 100.512, lat: 13.7}, {lng: 100.4999, lat: 13.7}];
  assert.equal(countNearLine(points, line, 200), 2);
  assert.equal(countNearLine(points, line, 1000), 4);
  assert.equal(countNearLine(points, [], 200), 0);
});

test('codes and dates read the way the panels write them', () => {
  assert.equal(highwayNumber('0007'), '7');
  assert.equal(highwayNumber('นบ.3021'), 'นบ.3021');
  assert.equal(kindOf('ROADOBS:DRR:GIS2569:1'), 'drr');
  assert.equal(kindOf('BMAMAP:1:42'), 'bma');
  assert.equal(kindOf('PTYOSM:pattaya-tai'), 'pty');
  assert.equal(nameKey('ถ. พหลโยธิน (ช่วง 1)'), 'พหลโยธินช่วง1', 'the page groups BMA lines by the build\'s name key');
  assert.deepEqual([...SERIES], ['doh', 'drr', 'exat', 'bma']);
  assert.equal(routeKeyOf({kind: 'doh', routeCode: '0007', id: 'x'}), 'DOH:0007');
  assert.equal(routeKeyOf({kind: 'exat', routeCode: '1', id: 'ROADOBS:EXAT:TFC:1'}), 'EXAT:1');
  assert.equal(thaiDate('2026-12-04'), '4 ธ.ค. 2569');
});

test('the first finding names a province only from the agency\'s table, else says it is the drawn line\'s', () => {
  const sectionById = new Map([['a', {id: 'a', provinceCode: 'SPK'}], ['b', {id: 'b', provinceCode: 'NBI'}], ['c', {id: 'c', provinceCode: 'NBI'}]]);
  const doh = [{id: 'a', v: 3, provinceTable: 'BKK'}, {id: 'b', v: 2, provinceTable: 'NBI'}, {id: 'c', v: 1, provinceTable: 'NBI'}];
  const i = computeInsight(doh, {sectionById, top: 2});
  assert.equal(i.lead.length, 2);
  assert.deepEqual([i.topProvince.code, i.topProvince.count, i.topProvince.basis], ['NBI', 2, 'table']);
  assert.equal(provinceOfRow(doh[0], sectionById), 'BKK');
  const drr = doh.map(r => ({...r, provinceTable: ''}));
  const j = computeInsight(drr, {sectionById, scopeIds: new Set(['b', 'c'])});
  assert.deepEqual([j.rows, j.topProvince.code, j.topProvince.basis], [2, 'NBI', 'line']);
});

test('bars: height alone carries the value; the series maximum keeps a screen height at every zoom', () => {
  assert.equal(barHeight(50, 100, 1000), 500);
  assert.equal(barHeight(0, 100, 1000), 0);
  assert.equal(barHeight(null, 100, 1000), 0);
  for (const z of [6, 9, 11, 13, 16]) {
    const px = barScale(z) / metresPerPixel(z);
    assert.ok(px >= 79 && px <= 161, `${z}: ${px}`);
  }
  const ring = barRing([0, 0], 10);
  assert.deepEqual(ring[0], ring[ring.length - 1]);
  assert.equal(ring.length, 9);
});

test('raycast cycling: a repeated click on the same stack brings the next object forward', () => {
  let c = cycleHits({ids: [], cycle: 0}, ['bar:a', 'bar:b']);
  assert.equal(c.cycle, 0);
  c = cycleHits(c, ['bar:a', 'bar:b']);
  assert.equal(c.cycle, 1);
  c = cycleHits(c, ['bar:c']);
  assert.equal(c.cycle, 0);
});
