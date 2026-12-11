'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const {
  MAINLAND_MARKET_BREADTH_CODES,
  MAINLAND_MARKET_BREADTH_FS,
  summarizeMarketBreadth,
} = require('../market-overview');

test('mainland breadth uses the broad Shenzhen composite, not the component basket', () => {
  assert.deepEqual(MAINLAND_MARKET_BREADTH_CODES, ['000001', '399106']);
  assert.equal(MAINLAND_MARKET_BREADTH_CODES.includes('399001'), false);
});

test('market breadth follows the common沪深京 A-share scope and excludes suspended rows', () => {
  assert.match(MAINLAND_MARKET_BREADTH_FS, /m:0\+t:81\+s:2048/);
  const result = summarizeMarketBreadth([
    { f3:2.1, f5:10, f6:100, f20:1000, f21:800 },
    { f3:-1.2, f5:20, f6:200, f20:2000, f21:1600 },
    { f3:0, f5:30, f6:300, f20:3000, f21:2400 },
    { f3:'-', f5:999, f6:999, f20:999, f21:999 },
  ]);
  assert.deepEqual(result, {
    rising:1, falling:1, flat:1, quoted:3,
    trading:{ volume:60, amount:600, totalMarketCap:6000, floatMarketCap:4800 },
  });
});

test('mainland breadth reads per-market index aggregate fields instead of crawling clist', () => {
  // Crawling the whole universe needs ~60 push2 requests and trips the per-IP throttle,
  // which silently yields understated counts. Index quotes already carry f113/f114/f115.
  const source = fs.readFileSync(require.resolve('../server'), 'utf-8');
  const breadthSection = source.slice(
    source.indexOf('const MAINLAND_BREADTH_SOURCES'),
    source.indexOf('async function fetchMainlandMarketBreadth('),
  );
  assert.match(breadthSection, /secid:'1\.000001'/, 'Shanghai composite aggregates Shanghai A');
  assert.match(breadthSection, /secid:'0\.399106'/, 'Shenzhen composite aggregates Shenzhen A');
  assert.equal(/secid:'0\.399001'/.test(breadthSection), false, '399001 is a component basket');

  const fetchSection = source.slice(
    source.indexOf('const MAINLAND_BREADTH_SOURCES'),
    source.indexOf('async function loadMainlandMarketBreadth('),
  );
  assert.equal(/clist\/get/.test(fetchSection), false, 'breadth must not page through clist');
  assert.match(fetchSection, /requestEastmoneyFlowJson\('\/api\/qt\/stock\/get'/);
  assert.match(fetchSection, /f113,f114,f115/);
  assert.match(fetchSection, /missing/, 'per-market gaps must be reported, not silently summed');
});

test('market overview exposes minute turnover and main-flow curve sources', () => {
  const source = fs.readFileSync(require.resolve('../server'), 'utf-8');
  assert.match(source, /fetchMarketTurnover/);
  assert.match(source, /fields2:'f51,f52,f53,f54,f55,f56,f57'/);
  assert.match(source, /curves:\{ turnover, mainNet \}/);
  assert.match(source, /staleWhileRevalidateMs:\s*MARKET_OVERVIEW_STALE_MS/);
  const html = fs.readFileSync(require.resolve('../public/index.html'), 'utf-8');
  assert.match(html, /market-overview-curves/);
  assert.match(html, /marketCurveSvg/);
  assert.match(html, /__initialMarketsPromise/);
  assert.match(html, /hydrateCachedMarkets/);
});
