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
