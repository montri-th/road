// Owner decision 2026-11-08: the demo stays out of search engines, and its group label follows the dataset registry
// (R01_DATASETS.dataset_group; research.TH.road is Living — proposed when read on 2026-12-04, confirmed by the owner that day).
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync } from 'node:fs';

const html = readFileSync(new URL('../index.html', import.meta.url), 'utf8');

test('the page asks search engines not to index it, with no signal that contradicts it', () => {
  assert.equal((html.match(/<meta name="robots" content="noindex, nofollow">/g) || []).length, 1);
  assert.doesNotMatch(html, /<link rel="canonical"[^>]*landometer\.com/);
  assert.ok(!existsSync(new URL('../sitemap.xml', import.meta.url)), 'a noindex demo has no sitemap');
  assert.ok(!existsSync(new URL('../robots.txt', import.meta.url)), 'crawlers must be able to read the noindex');
});

test('the group label follows the dataset registry: LIVING', () => {
  assert.deepEqual(html.match(/CITYMETER · (LAND|LOCATION|LIVING)</g), ['CITYMETER · LIVING<']);
});

test('the page declares Thai and English, and its launch script keeps the theme key the app writes', () => {
  assert.match(html, /<meta name="citymeter:languages" content="th en">/);
  const app = readFileSync(new URL('../js/app.js', import.meta.url), 'utf8');
  const key = html.match(/data-theme-key="([^"]+)"/)[1];
  assert.equal(key, 'citymeter-road-theme');
  assert.ok(app.includes(`'${key}'`), 'js/app.js writes the same key');
});

test('one cache tag for every module, stylesheet and icon of the page', () => {
  const tags = new Set([...html.matchAll(/\?v=([\w-]+)/g)].map(m => m[1]));
  assert.equal(tags.size, 1, [...tags].join(', '));
  for (const [, file] of html.matchAll(/"\.\/js\/([\w-]+\.js)":/g)) assert.ok(existsSync(new URL(`../js/${file}`, import.meta.url)), file);
});
