// The vehicle-class contract (traffic plan T-01): scripts/vehicle-classes.json, keyed by each source's own column
// names and written from docs/traffic-plan/plan.json. scripts/build-data.py stops when a table's header differs from
// it (proved by renaming one column of each table: the build exits with the contract message).
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const readJSON = path => JSON.parse(readFileSync(new URL(path, import.meta.url), 'utf8'));
const contract = readJSON('../scripts/vehicle-classes.json');
const plan = readJSON('../docs/traffic-plan/plan.json');
const method = readFileSync(new URL('../DATA_METHOD.md', import.meta.url), 'utf8');
const build = readFileSync(new URL('../scripts/build-data.py', import.meta.url), 'utf8');

test('the contract is the plan’s dataContracts.vehicleClasses, word for word', () => {
  assert.deepEqual(contract, plan.dataContracts.vehicleClasses);
});

test('every column names a known group, a fit and whether the source counts it in its total', () => {
  const groups = new Set(contract.level1.map(g => g.id));
  assert.deepEqual([...groups], ['light', 'heavy', 'other', 'motorcycle', 'outside']);
  assert.deepEqual(Object.keys(contract.sources), ['doh', 'drr', 'exat', 'bma']);
  for (const [key, source] of Object.entries(contract.sources)) {
    const names = source.columns.map(c => c.sourceColumn);
    assert.equal(new Set(names).size, names.length, `${key}: no column twice`);
    assert.ok(source.total, `${key}: names its total`);
    for (const c of source.columns) {
      assert.ok(typeof c.sourceColumn === 'string' && c.sourceColumn.length > 0, `${key}: a column name`);
      assert.ok(groups.has(c.level1), `${key} ${c.sourceColumn}: group ${c.level1}`);
      assert.ok(['exact', 'approx'].includes(c.fit), `${key} ${c.sourceColumn}: fit ${c.fit}`);
      assert.equal(typeof c.inSourceTotal, 'boolean', `${key} ${c.sourceColumn}: inSourceTotal`);
    }
  }
});

test('the sources’ own rules: DOH counts motorcycles outside its total, DRR codes are never exact, EXAT has no motorcycles', () => {
  const col = (key, name) => contract.sources[key].columns.find(c => c.sourceColumn === name);
  assert.equal(contract.sources.doh.columns.length, 12);
  assert.equal(contract.sources.doh.columns.filter(c => c.inSourceTotal).length, 10, 'ten classes add up to รวม');
  assert.equal(col('doh', 'สามล้อเครื่องและจักรยานยนต์').inSourceTotal, false);
  assert.equal(col('doh', 'สามล้อเครื่องและจักรยานยนต์').level1, 'motorcycle');
  assert.equal(col('doh', 'จักรยาน 2 ล้อ และ จักรยาน 3 ล้อ').inSourceTotal, false);
  assert.equal(contract.sources.doh.sourceHeavyPercent, '% ของยานยนต์หนัก', 'the DOH heavy share stays the DOH’s own column');
  assert.equal(contract.sources.drr.columns.length, 12);
  assert.ok(contract.sources.drr.columns.every(c => c.fit === 'approx' && c.inSourceTotal), 'DRR codes: meanings inferred, all inside sum_AADT');
  assert.equal(contract.sources.drr.total, 'sum_AADT');
  assert.ok(!contract.sources.exat.columns.some(c => c.level1 === 'motorcycle'));
  assert.equal(contract.sources.exat.shares.motorcycle, null, 'the EXAT table has no motorcycle class');
});

test('DATA_METHOD.md §5.1 lists every column of the contract as the source writes it', () => {
  assert.match(method, /### 5\.1 /);
  for (const [key, source] of Object.entries(contract.sources)) {
    for (const c of source.columns) assert.ok(method.includes(`\`${c.sourceColumn}\``), `${key}: ${c.sourceColumn}`);
  }
});

test('the build reads the contract instead of its own list of classes', () => {
  assert.match(build, /scripts' \/ 'vehicle-classes\.json'/);
  assert.match(build, /^DRR_CLASSES = VC_COLUMNS\['drr'\]$/m);
  assert.doesNotMatch(build, /'SVT', 'TB2', 'TB3'/, 'no hand-typed DRR class list');
});
