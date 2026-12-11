'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const test = require('node:test');
const vm = require('node:vm');
const gbkDecode = require('../iconv_gbk');

const serverSource = fs.readFileSync(require.resolve('../server'), 'utf-8');
const marketConfig = serverSource.slice(
  serverSource.indexOf('const GLOBAL_TENCENT_INDEXES'),
  serverSource.indexOf('const quoteSnapshotCache'),
);
const marketLoader = serverSource.slice(
  serverSource.indexOf('function parseTencentIndexes'),
  serverSource.indexOf('async function proxyGlobalMarkets'),
);

const tencentQuotes = [
  'v_gzKS11="KS11~KOSPI~2026-12-07 09:48:50~5240.77~-0.78~-0.01~AP~";',
  'v_gzN225="N225~Nikkei~2026-12-07 09:48:50~59642.32~-302.41~-0.50~AP~";',
].join('\n');
const sinaKorea = 'var hq_str_b_KOSPI="KOSPI,5241.92,0.37,0.01,,,2026-12-07,09:42:30,5341.38,5241.55,5341.44,5128.12,0";';
const sinaJapan = 'var hq_str_b_NKY="Nikkei,60480.86,-1128.82,-1.83,,,2026-12-04,12:28:00,61000,61609.68,62157.84,60205.90,0";';

async function loadQuotes({ tencent, sina }) {
  const requestBuffer = async url => {
    const payload = url.startsWith('https://qt.gtimg.cn/') ? tencent : sina;
    if (payload == null) throw new Error('Upstream timeout');
    return Buffer.from(payload);
  };
  return vm.runInNewContext(`${marketConfig}\n${marketLoader}\nloadGlobalMarkets()`, {
    gbkDecode, requestBuffer, UPSTREAM_HEADERS:{},
  });
}

test('global markets return both Asian indexes when Sina is unavailable', async () => {
  const payload = await loadQuotes({ tencent:tencentQuotes });
  const [kospi, nikkei] = payload.data;
  assert.equal(payload.data.length, 2);
  assert.equal(payload.partial, true);
  assert.equal(kospi.code, 'KOSPI');
  assert.equal(kospi.price, 5240.77);
  assert.equal(kospi.prevClose, 5241.55);
  assert.equal(nikkei.code, 'N225');
  assert.equal(nikkei.pct, -0.50);
  assert.equal(nikkei.high, null);
  assert.equal(nikkei.updated, '2026-12-07 09:48:50');
});

test('global markets keep the Sina range for the same session and skip an older Sina quote', async () => {
  const { data:[kospi, nikkei] } = await loadQuotes({ tencent:tencentQuotes, sina:`${sinaKorea}\n${sinaJapan}` });
  assert.equal(kospi.price, 5241.92);
  assert.equal(kospi.high, 5341.44);
  assert.equal(nikkei.price, 59642.32);
});

test('global markets use Sina when Tencent omits a valid price', async () => {
  const tencent = tencentQuotes.replace('5240.77', '');
  const { data:[kospi] } = await loadQuotes({ tencent, sina:sinaKorea });
  assert.equal(kospi.code, 'KOSPI');
  assert.equal(kospi.price, 5241.92);
});

test('global markets do not block on a slow Sina response and merge late Sina data in background', async () => {
  const sinaEurope = 'var hq_str_b_DAX="DAX,20410.50,120.30,0.59,,,2026-12-07,16:10:00,20300.00,20290.20,20450.00,20280.00,0";';
  let releaseSina;
  const sinaBarrier = new Promise(resolve => { releaseSina = resolve; });
  const context = vm.createContext({
    gbkDecode,
    UPSTREAM_HEADERS: {},
    setTimeout,
    clearTimeout,
    requestBuffer: async url => {
      if (url.startsWith('https://qt.gtimg.cn/')) return Buffer.from(tencentQuotes);
      await sinaBarrier;
      return Buffer.from(sinaEurope);
    },
  });
  vm.runInContext(`${marketConfig}\n${marketLoader}`, context);
  vm.runInContext('globalThis.__fastTestGrace = () => loadGlobalMarkets()', context);

  const startedAt = Date.now();
  const initial = await context.__fastTestGrace();
  const elapsedMs = Date.now() - startedAt;
  assert.ok(elapsedMs < 2000, `expected fast return without waiting 8s, got ${elapsedMs}ms`);
  assert.equal(initial.data.some(item => item.code === 'KOSPI'), true);
  assert.equal(initial.data.some(item => item.code === 'GDAXI'), false);

  releaseSina();
  await new Promise(resolve => setTimeout(resolve, 30));
  const cached = await context.__fastTestGrace();
  assert.equal(cached.data.some(item => item.code === 'GDAXI'), true);
});

test('global markets serve stale snapshot immediately during background revalidation and on transient failure', async () => {
  let now = 100_000;
  let tencentPrice = '5240.77';
  let shouldFail = false;
  let upstreamCalls = 0;
  let releaseRefresh = null;

  const MockDate = class extends Date {
    static now() { return now; }
  };
  const context = vm.createContext({
    gbkDecode,
    UPSTREAM_HEADERS: {},
    __MockDate: MockDate,
    requestBuffer: async url => {
      if (!url.startsWith('https://qt.gtimg.cn/')) throw new Error('Sina offline');
      upstreamCalls += 1;
      if (releaseRefresh) await releaseRefresh;
      if (shouldFail) throw new Error('Upstream timeout');
      return Buffer.from(tencentQuotes.replace('5240.77', tencentPrice));
    },
  });
  vm.runInContext(`Date = __MockDate;\n${marketConfig}\n${marketLoader}`, context);
  const load = () => vm.runInContext('loadGlobalMarkets()', context);

  const first = await load();
  assert.equal(first.data[0].price, 5240.77);
  assert.equal(upstreamCalls, 1);

  // Advance past fresh TTL (5s) but within SWR window (2m): returns stale immediately while refreshing
  now += 8_000;
  tencentPrice = '5299.00';
  let unblock;
  releaseRefresh = new Promise(resolve => { unblock = resolve; });
  const staleImmediate = await load();
  assert.equal(staleImmediate.data[0].price, 5240.77);
  assert.equal(upstreamCalls, 2);

  unblock();
  releaseRefresh = null;
  await new Promise(resolve => setTimeout(resolve, 20));
  const refreshed = await load();
  assert.equal(refreshed.data[0].price, 5299.00);

  // Past SWR window (2m+), if both upstreams fail, fallback to last snapshot instead of throwing
  now += 5 * 60 * 1000;
  shouldFail = true;
  const fallback = await load();
  assert.equal(fallback.stale, true);
  assert.equal(fallback.data[0].price, 5299.00);
});
