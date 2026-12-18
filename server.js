const http = require('http');
const https = require('https');
const fs = require('fs');
const path = require('path');
const { createWechatService } = require('./wechat/service');
const { createAccountService, assertSameOrigin, readJson } = require('./account/service');
const { createAiService } = require('./ai/service');
const { createChatService } = require('./chat/chat');
const {
  createAsyncTaskQueue,
  createFundFlowHistoryLoader,
  mergeFundFlowHistory,
  parseFundFlowHistoryPayload,
} = require('./fund-flow-history');
const {
  parseFundHoldings,
  parseFundNews,
  parseFundRanking,
  parseFundScript,
  parseFundSearch,
} = require('./fund-data');
const {
  normalizeSecuritySearchQuery,
  parseTencentSecuritySearch,
} = require('./stock-search');
const {
  createQuoteSnapshotCache,
  normalizeQuoteSymbols,
} = require('./quote-feed');
const { fundQuoteFromProfile } = require('./fund-quote');
const {
  FLOW_PERIODS,
  consecutiveFlowDays,
  flowRankingFields,
  mergeFlowSeries,
  normalizeFlowRankingRow,
  parseIntradayFlowPayload,
} = require('./capital-flow');
const {
  CFFEX_PRODUCTS,
  normalizeCffexFuture,
  parseEastmoneyFastNews,
  parseFuturesFlashHtml,
  parseSinaGlobalFutures,
  parseSinaSpotIndexes,
} = require('./derivatives-market');
const {
  computePreciousMetalAnalytics,
  EASTMONEY_PRECIOUS_METAL_SECIDS,
  parseEastmoneyPreciousMetalQuotes,
  parseEastmoneyPreciousMetalStockQuote,
  parsePreciousMetalDaily,
  parsePreciousMetalMinute,
  parsePreciousMetalQuotes,
  parseTencentPreciousMetalQuotes,
  parseTencentUsdCnyQuote,
  PRECIOUS_METAL_INSTRUMENTS,
  PRECIOUS_METAL_MACRO,
  preciousMetalHistoryRequest,
} = require('./precious-metals');
const {
  normalizeAnnouncementPayload,
  normalizeBusinessAnalysisPayload,
  normalizeCompanySurvey,
  normalizeEarningsForecastPayload,
  normalizeFinancialPayload,
  normalizeHolderNumberPayload,
  parseSinaStockNews,
} = require('./stock-information');
const { normalizeLimitPoolPayload } = require('./limit-pools');
const {
  buildBoardLadder,
  computeMarketSentiment,
  normalizeBrokenLimitPoolPayload,
  normalizeIndexTurnoverDelta,
  normalizeYesterdayLimitPoolPayload,
} = require('./market-recap');
const {
  normalizeLhbInstitutionPayload,
  normalizeLhbListPayload,
  normalizeLhbSeatsPayload,
  normalizeMarginMarketPayload,
  normalizeMarginStocksPayload,
  normalizeUnlockPayload,
} = require('./smart-money');
const {
  NEWS_CHANNELS,
  buildUpcomingMacroSchedule,
  normalizeDividendCalendarPayload,
  normalizeEarningsCalendarPayload,
  parseNewsFlashPayload,
} = require('./news-calendar');
const {
  createAdminConsoleHandlers,
  createUpstreamMonitor,
} = require('./system-health');
const { parseTencentOrderBook } = require('./order-book');
const {
  MAINLAND_MARKET_BREADTH_CODES,
  MAINLAND_MARKET_BREADTH_FS,
  summarizeMarketBreadth,
} = require('./market-overview');
const {
  SINA_BOARD_NODES,
  SINA_FLOW_CATEGORIES,
  sinaBoardList,
  sinaBoardStocks,
  sinaFlowRanking,
} = require('./board-fallback');
const { createStaticFileServer } = require('./static-assets');

const PORT = 3000;
const PUBLIC_DIR = path.join(__dirname, 'public');
const REFERENCE_DOC_PATH = path.join(__dirname, 'doc', '参考文档.md');
const gbkDecode = require('./iconv_gbk');
const REFERENCE_DOCUMENT_SEED = {
  title:'默认参考文档',
  description:'选股指标、行情基础和交易规则的站内阅读手册',
  content:fs.existsSync(REFERENCE_DOC_PATH) ? fs.readFileSync(REFERENCE_DOC_PATH, 'utf8') : '',
  sortOrder:0,
};

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js':   'application/javascript; charset=utf-8',
  '.css':  'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg':  'image/svg+xml',
};

const UPSTREAM_HEADERS = {
  'Referer': 'https://finance.qq.com',
  'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36',
};
// Eastmoney's public quote endpoints drop connections when this web-client
// token is omitted. It is a public request token, not an account credential.
const EASTMONEY_PUBLIC_QUOTE_TOKEN = 'bd1d9ddb04089700cf9c27f6f7426281';

const GLOBAL_TENCENT_INDEXES = [
  ['sh000001', '000001'], ['sz399001', '399001'], ['sz399006', '399006'],
  ['sh000688', '000688'], ['bj899050', '899050'],
  ['r_hkHSI', 'HSI'], ['r_hkHSTECH', 'HSTECH'],
  ['usDJI', 'DJIA'], ['usIXIC', 'IXIC'], ['usINX', 'SPX'],
  ['gzKS11', 'KOSPI'], ['gzN225', 'N225'],
];
const GLOBAL_SINA_INDEXES = [
  ['b_KOSPI', 'KOSPI'], ['b_NKY', 'N225'],
  ['b_DAX', 'GDAXI'], ['b_UKX', 'FTSE'],
];
const GLOBAL_MARKET_CACHE_MS = 5 * 1000;
const GLOBAL_MARKET_STALE_MS = 2 * 60 * 1000;
const GLOBAL_MARKET_PRIMARY_TIMEOUT_MS = 3500;
const GLOBAL_MARKET_SECONDARY_TIMEOUT_MS = 2500;
const GLOBAL_MARKET_SECONDARY_GRACE_MS = 600;
const globalMarketCache = new Map();
let globalMarketSnapshot = null;
let globalMarketRefreshPromise = null;
const quoteSnapshotCache = createQuoteSnapshotCache({ maxEntries:500, maxAgeMs:15 * 60 * 1000 });
const IPO_CACHE_MS = 15 * 60 * 1000;
let ipoCache = null;
let ipoRefreshPromise = null;
const FUNDAMENTAL_CACHE_MS = 6 * 60 * 60 * 1000;
const REALTIME_FUND_FLOW_CACHE_MS = 10 * 1000;
const REALTIME_VALUATION_CACHE_MS = 10 * 1000;
const BOARD_LIST_CACHE_MS = 60 * 1000;
const BOARD_DETAIL_CACHE_MS = 30 * 1000;
const STOCK_BOARD_CACHE_MS = 6 * 60 * 60 * 1000;
const BOARD_LIST_PAGE_SIZE = 1000;
const BOARD_COMPONENT_PAGE_SIZE = 1000;
const BOARD_KLINE_LIMIT = 320;
const BOARD_KLINE_INTRADAY_CACHE_MS = 60 * 1000;
const BOARD_KLINE_DAILY_CACHE_MS = 10 * 60 * 1000;
const BOARD_KLINE_PERIODS = new Set(['1','5','15','30','60','101','102','103']);
const CAPITAL_FLOW_RANKING_CACHE_MS = 30 * 1000;
const CAPITAL_FLOW_INTRADAY_CACHE_MS = 10 * 1000;
const CAPITAL_FLOW_HISTORY_CACHE_MS = 15 * 60 * 1000;
const MARKET_OVERVIEW_CACHE_MS = 15 * 1000;
const MARKET_OVERVIEW_CURVES_CACHE_MS = 30 * 1000;
const MARKET_OVERVIEW_STALE_MS = 2 * 60 * 1000;
const LIMIT_POOL_CACHE_MS = 30 * 1000;
const MARKET_RECAP_CACHE_MS = 60 * 1000;
const SMART_MONEY_LHB_CACHE_MS = 5 * 60 * 1000;
const SMART_MONEY_SEATS_CACHE_MS = 10 * 60 * 1000;
const SMART_MONEY_MARGIN_CACHE_MS = 10 * 60 * 1000;
const SMART_MONEY_UNLOCK_CACHE_MS = 30 * 60 * 1000;
const NEWS_FLASH_CACHE_MS = 30 * 1000;
const FINANCIAL_CALENDAR_CACHE_MS = 15 * 60 * 1000;
const DERIVATIVES_QUOTE_CACHE_MS = 10 * 1000;
const DERIVATIVES_NEWS_CACHE_MS = 2 * 60 * 1000;
const PRECIOUS_METAL_QUOTE_CACHE_MS = 10 * 1000;
const PRECIOUS_METAL_INTRADAY_CACHE_MS = 30 * 1000;
const PRECIOUS_METAL_DAILY_CACHE_MS = 10 * 60 * 1000;
const STOCK_ANNOUNCEMENT_CACHE_MS = 15 * 60 * 1000;
const STOCK_FINANCIAL_CACHE_MS = 6 * 60 * 60 * 1000;
const STOCK_EARNINGS_FORECAST_CACHE_MS = 6 * 60 * 60 * 1000;
const STOCK_NEWS_CACHE_MS = 5 * 60 * 1000;
const STOCK_PROFILE_CACHE_MS = 6 * 60 * 60 * 1000;
const STOCK_BUSINESS_ANALYSIS_CACHE_MS = 6 * 60 * 60 * 1000;
const STOCK_HOLDER_NUMBER_CACHE_MS = 6 * 60 * 60 * 1000;
const STOCK_INFORMATION_CACHE_MAX = 500;
const fundamentalCache = new Map();
const realtimeFundFlowCache = new Map();
const realtimeValuationCache = new Map();
const boardListCache = new Map();
const boardDetailCache = new Map();
const stockBoardCache = new Map();
const boardListRefreshes = new Map();
const boardDetailRefreshes = new Map();
const stockBoardRefreshes = new Map();
const boardKlineCache = new Map();
const fundRankingCache = new Map();
const fundDetailCache = new Map();
const fundSearchCache = new Map();
const fundQuoteCache = new Map();
const fundRateLimitBuckets = new Map();
const capitalFlowRateLimitBuckets = new Map();
const limitPoolRateLimitBuckets = new Map();
const capitalFlowRankingCache = new Map();
const capitalFlowIntradayCache = new Map();
const capitalFlowHistoryCache = new Map();
const marketOverviewCache = new Map();
const marketOverviewCurvesCache = new Map();
const marketBreadthCache = new Map();
const limitPoolCache = new Map();
const marketRecapCache = new Map();
const marketRecapRateLimitBuckets = new Map();
const smartMoneyLhbCache = new Map();
const smartMoneySeatsCache = new Map();
const smartMoneyMarginCache = new Map();
const smartMoneyUnlockCache = new Map();
const smartMoneyRateLimitBuckets = new Map();
const newsFlashCache = new Map();
const financialCalendarCache = new Map();
const newsCalendarRateLimitBuckets = new Map();
const upstreamMonitor = createUpstreamMonitor();
const derivativesQuoteCache = new Map();
const derivativesNewsCache = new Map();
const derivativesRateLimitBuckets = new Map();
const preciousMetalQuoteCache = new Map();
const preciousMetalHistoryCache = new Map();
const preciousMetalRateLimitBuckets = new Map();
const SINA_PRECIOUS_METAL_COOLDOWN_MS = 5 * 60 * 1000;
let sinaPreciousMetalBlockedUntil = 0;
let lastGoodPreciousMetalQuotes = null;
const stockAnnouncementCache = new Map();
const stockFinancialCache = new Map();
const stockEarningsForecastCache = new Map();
const stockNewsCache = new Map();
const stockProfileCache = new Map();
const stockBusinessAnalysisCache = new Map();
const stockHolderNumberCache = new Map();
const stockInformationRateLimitBuckets = new Map();
let derivativesQuoteRefreshPromise = null;
const boardRequestQueue = createAsyncTaskQueue({ concurrency:3, maxQueued:30 });
const fundQuoteRequestQueue = createAsyncTaskQueue({ concurrency:3, maxQueued:60 });
// Eastmoney's historical money-flow endpoint is much less tolerant of bursts
// than its realtime quote endpoint.  Serialize these refreshes; the loader
// below coalesces requests for the same symbol and serves a valid cache first.
const fundFlowHistoryRequestQueue = createAsyncTaskQueue({ concurrency:1, maxQueued:30 });

const BOARD_TYPES = {
  industry: { label:'行业板块', fs:'m:90+t:2+f:!50' },
  concept: { label:'概念板块', fs:'m:90+t:3+f:!50' },
  region: { label:'地域板块', fs:'m:90+t:1+f:!50' },
};
const FUND_TYPES = {
  all:{ upstream:'all', label:'全部基金' },
  stock:{ upstream:'gp', label:'股票型' },
  mixed:{ upstream:'hh', label:'混合型' },
  bond:{ upstream:'zq', label:'债券型' },
  index:{ upstream:'zs', label:'指数型' },
  qdii:{ upstream:'qdii', label:'QDII' },
  fof:{ upstream:'fof', label:'FOF' },
};
const FUND_RANK_PERIODS = {
  daily:{ label:'今日', upstream:'rzf' },
  week:{ label:'近一周', upstream:'zzf' },
  month:{ label:'近一月', upstream:'1yzf' },
  threeMonths:{ label:'近三月', upstream:'3yzf' },
  sixMonths:{ label:'近六月', upstream:'6yzf' },
  year:{ label:'近一年', upstream:'1nzf' },
  twoYears:{ label:'近两年', upstream:'2nzf' },
  threeYears:{ label:'近三年', upstream:'3nzf' },
  yearToDate:{ label:'今年以来', upstream:'jnzf' },
  sinceInception:{ label:'成立以来', upstream:'lnzf' },
};
const FUND_RANKING_CACHE_MS = 5 * 60 * 1000;
const FUND_DETAIL_CACHE_MS = 10 * 60 * 1000;
const FUND_SEARCH_CACHE_MS = 60 * 1000;
const FUND_QUOTE_CACHE_MS = 5 * 60 * 1000;
const FUND_QUOTE_CACHE_MAX = 1000;
const FUND_RATE_LIMIT_WINDOW_MS = 60 * 1000;
const FUND_RATE_LIMIT_MAX = 90;
const CAPITAL_FLOW_RATE_LIMIT_MAX = 120;
const LIMIT_POOL_RATE_LIMIT_MAX = 60;
const MARKET_RECAP_RATE_LIMIT_MAX = 60;
const SMART_MONEY_RATE_LIMIT_MAX = 90;
const NEWS_CALENDAR_RATE_LIMIT_MAX = 90;
const DERIVATIVES_RATE_LIMIT_MAX = 120;
const PRECIOUS_METAL_RATE_LIMIT_MAX = 120;
const STOCK_INFORMATION_RATE_LIMIT_MAX = 60;
const ORDER_BOOK_CACHE_MS = 2500;
const orderBookCache = new Map();
const ORDER_BOOK_RATE_LIMIT_MAX = 180;
const orderBookRateLimitBuckets = new Map();

const CFFEX_NODES = { IF:'qz_qh', IH:'szgz_qh', IC:'zzgz_qh', IM:'im_qh' };
const US_NEWS_KEYWORDS = [
  '美股','美国股市','盘前','盘后','纳指','纳斯达克','标普','道指','华尔街','美联储',
  '英伟达','苹果','微软','特斯拉','亚马逊','谷歌','meta','美国科技股','美国银行',
];

const STOCK_FLOW_MARKETS = {
  all:'m:0+t:6,m:0+t:80,m:1+t:2,m:1+t:23',
  sh:'m:1+t:2,m:1+t:23',
  sz:'m:0+t:6,m:0+t:80',
  main:'m:0+t:6,m:1+t:2',
  cyb:'m:0+t:80',
  kcb:'m:1+t:23',
};
const MAINLAND_MARKET_INDEXES = {
  '000001':{ name:'上证指数', secid:'1.000001' },
  '399001':{ name:'深证成指', secid:'0.399001' },
  // 399106 is the broad Shenzhen fallback leg for the mainland overview;
  // 399001 is the Shenzhen Component Index and only represents its constituent
  // basket, so its f113/f114 counts cannot stand in for the whole market.
  '399106':{ name:'深证综指', secid:'0.399106' },
  '399006':{ name:'创业板指', secid:'0.399006' },
  '000688':{ name:'科创50', secid:'1.000688' },
  '899050':{ name:'北证50', secid:'0.899050' },
};

const staticFileServer = createStaticFileServer({ mimeTypes: MIME });

function serveFile(res, filePath, req = null) {
  staticFileServer.serve(res, filePath, req);
}

function staticReferenceDocument() {
  return {
    id:'static', title:REFERENCE_DOCUMENT_SEED.title, description:REFERENCE_DOCUMENT_SEED.description,
    sortOrder:REFERENCE_DOCUMENT_SEED.sortOrder, isActive:true, updatedAt:null,
    content:REFERENCE_DOCUMENT_SEED.content,
  };
}

function serveReferenceContent(res, document, download=false) {
  if (!document) { res.writeHead(404); res.end('Not Found'); return; }
  const headers = {
    'Content-Type':'text/markdown; charset=utf-8',
    'Cache-Control':'no-cache',
  };
  if (download) {
    const filename = `${String(document.title || '参考文档').replace(/[\\/:*?"<>|\r\n]+/g, '_').slice(0, 80) || '参考文档'}.md`;
    headers['Content-Disposition'] = `attachment; filename="reference-document.md"; filename*=UTF-8''${encodeURIComponent(filename)}`;
  }
  res.writeHead(200, headers);
  res.end(String(document.content || ''));
}

async function proxyQuote(symbols, res) {
  let liveLines = new Map();
  let upstreamFailed = false;
  try {
    const buffer = await requestBuffer(
      `https://qt.gtimg.cn/q=${symbols.join(',')}`,
      UPSTREAM_HEADERS,
      { timeoutMs:8000, maxBytes:2 * 1024 * 1024 }
    );
    liveLines = quoteSnapshotCache.store(gbkDecode(buffer));
    if (!liveLines.size) throw new Error('Upstream quote payload is empty');
  } catch (error) {
    upstreamFailed = true;
    console.error('Quote upstream error:', error.message);
  }

  const result = quoteSnapshotCache.compose(symbols, { liveLines });
  if (!result.text) {
    res.writeHead(502, { 'Content-Type':'text/plain; charset=utf-8', 'Cache-Control':'no-store' });
    res.end('Quote data is temporarily unavailable');
    return;
  }
  const status = upstreamFailed ? 'stale' : result.stale.length || result.missing.length ? 'partial' : 'live';
  res.writeHead(200, {
    'Content-Type':'text/plain; charset=utf-8',
    'Cache-Control':'no-cache',
    'X-Stock-Quote-Status':status,
    'X-Stock-Stale-Symbols':result.stale.join(','),
    'X-Stock-Missing-Symbols':result.missing.join(','),
    'X-Stock-Fetched-At':String(Date.now()),
  });
  res.end(result.text);
}

async function proxyOrderBook(urlObj, res) {
  const symbol = String(urlObj.searchParams.get('symbol') || urlObj.searchParams.get('sym') || '').trim().toLowerCase();
  if (!/^s[hz]\d{6}$/.test(symbol) || !isAStockSymbol(symbol)) {
    sendJson(res, 400, { error:'Invalid A-share symbol' });
    return;
  }
  const force = urlObj.searchParams.get('refresh') === '1';
  const now = Date.now();
  const cached = orderBookCache.get(symbol);
  if (!force && cached && now - cached.fetchedAt < ORDER_BOOK_CACHE_MS) {
    sendJson(res, 200, { ...cached.data, fetchedAt:cached.fetchedAt, stale:false });
    return;
  }
  try {
    const buffer = await requestBuffer(`https://qt.gtimg.cn/q=${encodeURIComponent(symbol)}`, UPSTREAM_HEADERS, {
      timeoutMs:8000, maxBytes:256 * 1024,
    });
    const data = parseTencentOrderBook(symbol, gbkDecode(buffer));
    if (!data) throw new Error('Order book payload is empty');
    const fetchedAt = Date.now();
    if (orderBookCache.size >= 500 && !orderBookCache.has(symbol)) {
      orderBookCache.delete(orderBookCache.keys().next().value);
    }
    orderBookCache.set(symbol, { data, fetchedAt });
    sendJson(res, 200, { ...data, updatedAt:data.updated || null, fetchedAt, stale:false,
      source:'腾讯财经公开行情' });
  } catch (error) {
    console.error('Order book upstream error:', error.message);
    sendJson(res, 502, { error:'盘口数据暂时不可用' });
  }
}

function proxyJson(url, res) {
  const startedAt = Date.now();
  const req = https.get(url, { headers: UPSTREAM_HEADERS, timeout: 8000 }, (r) => {
    const chunks = [];
    r.on('data', c => chunks.push(c));
    r.on('end', () => {
      upstreamMonitor.recordSuccess(url, Date.now() - startedAt);
      let text = Buffer.concat(chunks).toString('utf-8');
      text = text.replace(/^[^=]+=/, ''); // strip JSONP wrapper
      res.writeHead(200, {
        'Content-Type': 'application/json; charset=utf-8',
        'Access-Control-Allow-Origin': '*',
        'Cache-Control': 'no-cache',
      });
      res.end(text);
    });
  });
  req.on('timeout', () => {
    upstreamMonitor.recordFailure(url, Date.now() - startedAt, new Error('Upstream timeout'));
    req.destroy();
    if (!res.headersSent) res.writeHead(504);
    if (!res.writableEnded) res.end('{}');
  });
  req.on('error', (e) => {
    upstreamMonitor.recordFailure(url, Date.now() - startedAt, e);
    if (!res.headersSent) res.writeHead(502);
    if (!res.writableEnded) res.end('{}');
  });
}

function requestBuffer(url, headers, { timeoutMs = 8000, maxBytes = 4 * 1024 * 1024 } = {}) {
  const startedAt = Date.now();
  return new Promise((resolve, reject) => {
    let settled = false;
    let req = null;
    const deadlineTimer = setTimeout(() => {
      if (req) req.destroy();
      fail(new Error('Upstream timeout'));
    }, timeoutMs);
    const fail = (error) => {
      if (!settled) {
        settled = true;
        clearTimeout(deadlineTimer);
        upstreamMonitor.recordFailure(url, Date.now() - startedAt, error);
      }
      reject(error);
    };
    const succeed = (buffer) => {
      if (!settled) {
        settled = true;
        clearTimeout(deadlineTimer);
        upstreamMonitor.recordSuccess(url, Date.now() - startedAt);
      }
      resolve(buffer);
    };
    req = https.get(url, { headers, timeout:timeoutMs }, (r) => {
      if (r.statusCode < 200 || r.statusCode >= 300) {
        r.resume();
        fail(new Error(`Upstream HTTP ${r.statusCode}`));
        return;
      }
      const chunks = [];
      let size = 0;
      r.on('data', chunk => {
        size += chunk.length;
        if (size > maxBytes) {
          req.destroy(new Error('Upstream payload is too large'));
          return;
        }
        chunks.push(chunk);
      });
      r.on('end', () => succeed(Buffer.concat(chunks)));
      r.on('error', fail);
    });
    req.on('timeout', () => { req.destroy(); fail(new Error('Upstream timeout')); });
    req.on('error', fail);
  });
}

function sendJson(res, statusCode, payload) {
  res.writeHead(statusCode, {
    'Content-Type': 'application/json; charset=utf-8',
    'Access-Control-Allow-Origin': '*',
    'Cache-Control': 'no-cache',
  });
  res.end(JSON.stringify(payload));
}

function normalizeMinuteKlineRows(lines, targetDate) {
  return lines.map(line => {
    const fields = String(line).split(',');
    const stamp = String(fields[0] || '').replace(/\D/g, '').slice(0, 12);
    if (!/^\d{12}$/.test(stamp)) return null;
    if (targetDate && !stamp.startsWith(targetDate)) return null;
    const values = fields.slice(1, 6).map(Number);
    return values.every(Number.isFinite) ? [stamp, ...values] : null;
  }).filter(Boolean);
}

function minuteKlineDateOf(row) {
  return String((row && row[0]) || '').replace(/\D/g, '').slice(0, 8);
}

function minuteKlineAvailableDates(rows) {
  return [...new Set(rows.map(minuteKlineDateOf))].filter(date => /^\d{8}$/.test(date)).sort();
}

async function fetchTencentMinuteKlines(sym, period) {
  const raw = await requestBuffer(
    `https://ifzq.gtimg.cn/appstock/app/kline/mkline?param=${sym},${period},,320`,
    UPSTREAM_HEADERS,
    { timeoutMs:8000 }
  );
  const payload = JSON.parse(raw.toString('utf-8'));
  const lines = payload?.data?.[sym]?.[period];
  return Array.isArray(lines) ? normalizeMinuteKlineRows(lines, '') : [];
}

async function fetchEastmoneyHistoricalMinuteRows(sym, period, date) {
  const klt = String(period).slice(1);
  const targetDate = date.replaceAll('-', '');
  const windowStart = new Date(`${date}T00:00:00Z`);
  const windowEnd = new Date(`${date}T00:00:00Z`);
  windowStart.setUTCDate(windowStart.getUTCDate() - 3);
  windowEnd.setUTCDate(windowEnd.getUTCDate() + 3);
  const payload = await requestEastmoneyFlowJson('/api/qt/stock/kline/get', {
    secid:eastmoneySecId(sym), klt, fqt:'1',
    beg:windowStart.toISOString().slice(0, 10).replaceAll('-', ''),
    end:windowEnd.toISOString().slice(0, 10).replaceAll('-', ''),
    lmt:'3000', fields1:'f1,f2,f3,f4,f5,f6', fields2:'f51,f52,f53,f54,f55,f56,f57,f58,f59,f60,f61',
  }, { historical:true });
  return normalizeMinuteKlineRows(payload.data?.klines || [], targetDate);
}

async function proxyHistoricalMinuteKline(sym, period, date, res) {
  if (!isAStockSymbol(sym)) {
    sendJson(res, 400, { error:'历史分时 K 目前仅支持沪深 A 股' });
    return;
  }
  const targetDate = date.replaceAll('-', '');
  let rows = [];
  let contextRows = [];
  let availableDates = [];
  try {
    // Tencent keeps only the most recent 320 minute bars (a few sessions for
    // m5+), but it is far more reliable than Eastmoney's minute endpoint.
    const tencentRows = await fetchTencentMinuteKlines(sym, period);
    availableDates = minuteKlineAvailableDates(tencentRows);
    rows = tencentRows.filter(row => minuteKlineDateOf(row) === targetDate);
    if (rows.length) contextRows = tencentRows.filter(row => minuteKlineDateOf(row) <= targetDate).slice(-160);
  } catch (error) {
    console.warn('Tencent minute K fallback error:', error.message);
  }
  if (!rows.length) {
    try {
      // Older dates fall through to Eastmoney's deeper minute history.
      rows = await fetchEastmoneyHistoricalMinuteRows(sym, period, date);
      const emDates = minuteKlineAvailableDates(rows);
      if (emDates.length) availableDates = [...new Set([...availableDates, ...emDates])].sort();
    } catch (error) {
      console.error('Historical minute K upstream error:', error.message);
      sendJson(res, 502, { error:'历史分时 K 数据暂时不可用' });
      return;
    }
  }
  sendJson(res, 200, { code:0, data:{ [sym]:{ [period]:rows } }, contextRows, availableDates });
}

async function proxyLatestMinuteKline(sym, period, res) {
  try {
    const rows = await fetchTencentMinuteKlines(sym, period);
    const availableDates = minuteKlineAvailableDates(rows);
    sendJson(res, 200, { code:0, data:{ [sym]:{ [period]:rows.slice(-160) } }, availableDates });
  } catch (error) {
    console.error('Latest minute K upstream error:', error.message);
    sendJson(res, 502, { error:'分时 K 数据暂时不可用' });
  }
}

function numberOrNull(value) {
  if (value === '' || value == null) return null;
  const number = Number(value);
  return Number.isFinite(number) ? number : null;
}

function isAShareSymbol(symbol) {
  return /^(?:sh|sz)\d{6}$/.test(symbol);
}

function isEtfSymbol(symbol) {
  // These ranges cover the exchange-traded funds supported by Tencent's quote
  // feed. Their company and money-flow fields are not A-share fields.
  return /^(?:sh5\d{5}|sz15\d{4})$/.test(symbol);
}

function isAStockSymbol(symbol) {
  return isAShareSymbol(symbol) && !isEtfSymbol(symbol);
}

function eastmoneySecuCode(symbol) {
  if (!isAStockSymbol(symbol)) return '';
  return `${symbol.slice(2)}.${symbol.startsWith('sh') ? 'SH' : 'SZ'}`;
}

function eastmoneySecId(symbol) {
  if (!isAStockSymbol(symbol)) return '';
  return `${symbol.startsWith('sh') ? 1 : 0}.${symbol.slice(2)}`;
}

async function fetchEastmoneyFundFlowHistory(symbol) {
  const fields1 = 'f1,f2,f3,f7';
  const fields2 = 'f51,f52,f53,f54,f55,f56,f57,f58,f59,f60,f61,f62,f63';
  const query = `secid=${eastmoneySecId(symbol)}&lmt=120&klt=101&fields1=${fields1}&fields2=${fields2}`;
  return fundFlowHistoryRequestQueue.run(async () => {
    const raw = await requestBuffer(
      `https://push2his.eastmoney.com/api/qt/stock/fflow/daykline/get?${query}`,
      { ...UPSTREAM_HEADERS, Referer:'https://quote.eastmoney.com/' },
      { timeoutMs:8000 }
    );
    return parseFundFlowHistoryPayload(JSON.parse(raw.toString('utf-8')));
  });
}

const fundFlowHistoryLoader = createFundFlowHistoryLoader({
  source:'eastmoney-daykline',
  fetchData:fetchEastmoneyFundFlowHistory,
  loadPersisted:symbol => accountService.loadFundFlowHistoryCache(symbol),
  savePersisted:(symbol, value) => accountService.saveFundFlowHistoryCache(symbol, value),
  freshMs:15 * 60 * 1000,
  fallbackMs:7 * 24 * 60 * 60 * 1000,
  refreshCooldownMs:60 * 1000,
  retryDelayMs:750,
  attempts:2,
  onPersistenceError:(error, symbol, operation) => {
    console.error(`Fund flow cache ${operation} error (${symbol}):`, error.message);
  },
});

const boardFundFlowHistoryLoader = createFundFlowHistoryLoader({
  source:'eastmoney-daykline',
  fetchData:key => fundFlowHistoryRequestQueue.run(async () => {
    const code = String(key).replace(/^board:/, '');
    const result = await fetchCapitalFlowHistory(`90.${code}`);
    return result.data;
  }),
  loadPersisted:key => accountService.loadFundFlowHistoryCache(key),
  savePersisted:(key, value) => accountService.saveFundFlowHistoryCache(key, value),
  freshMs:CAPITAL_FLOW_HISTORY_CACHE_MS,
  fallbackMs:7 * 24 * 60 * 60 * 1000,
  refreshCooldownMs:60 * 1000,
  retryDelayMs:750,
  attempts:2,
  onPersistenceError:(error, key, operation) => {
    console.error(`Board fund flow cache ${operation} error (${key}):`, error.message);
  },
});

async function loadFundFlowHistoryResult(symbol, { forceHistoryRefresh = false } = {}) {
  const [historyResult, points] = await Promise.all([
    fundFlowHistoryLoader.load(symbol, { force:forceHistoryRefresh })
      .then(result => ({ result, error:null }))
      .catch(error => ({ result:null, error })),
    loadRealtimeFundFlowPoints([symbol]),
  ]);
  const current = points[symbol];
  if (!historyResult.result) {
    if (!current) throw historyResult.error || new Error('Fund flow history is unavailable');
    return {
      data:[current],
      meta:{
        source:'eastmoney-realtime',
        realtime:true,
        todayOnly:true,
        realtimeUpdatedAt:current.updatedAt,
      },
    };
  }
  if (!current) return historyResult.result;
  return {
    data:mergeFundFlowHistory(historyResult.result.data, current),
    meta:{
      ...historyResult.result.meta,
      realtime:true,
      realtimeUpdatedAt:current.updatedAt,
    },
  };
}

function shanghaiDateKey(timestampMs=Date.now()) {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone:'Asia/Shanghai', year:'numeric', month:'2-digit', day:'2-digit',
  }).formatToParts(new Date(timestampMs));
  const values = Object.fromEntries(parts.map(part => [part.type, part.value]));
  return `${values.year}-${values.month}-${values.day}`;
}

function symbolFromSecuCode(secuCode) {
  const match = String(secuCode || '').match(/^(\d{6})\.(SH|SZ)$/i);
  return match ? `${match[2].toLowerCase()}${match[1]}` : '';
}

async function loadFundamentals(symbols) {
  const aShares = [...new Set(symbols.filter(isAStockSymbol))];
  const now = Date.now();
  const missing = aShares.filter(symbol => {
    const cached = fundamentalCache.get(symbol);
    return !cached || now - cached.fetchedAt >= FUNDAMENTAL_CACHE_MS;
  });

  if (missing.length) {
    try {
      const secuCodes = missing.map(eastmoneySecuCode);
      const params = new URLSearchParams({
        reportName:'RPT_F10_FINANCE_MAINFINADATA',
        columns:'SECUCODE,REPORT_DATE,REPORT_DATE_NAME,ROEJQ,XSMLL,TOTALOPERATEREVETZ,PARENTNETPROFITTZ',
        filter:`(SECUCODE in (${secuCodes.map(code => `"${code}"`).join(',')}))`,
        pageNumber:'1', pageSize:String(Math.min(500, Math.max(20, missing.length * 8))),
        sortTypes:'-1', sortColumns:'REPORT_DATE', source:'HSF10', client:'PC',
      });
      const raw = await requestBuffer(
        `https://datacenter.eastmoney.com/securities/api/data/v1/get?${params}`,
        { ...UPSTREAM_HEADERS, Referer:'https://data.eastmoney.com/' }
      );
      const payload = JSON.parse(raw.toString('utf-8'));
      const latestBySymbol = new Map();
      for (const row of payload?.result?.data || []) {
        const symbol = symbolFromSecuCode(row.SECUCODE);
        if (!symbol || latestBySymbol.has(symbol)) continue;
        latestBySymbol.set(symbol, {
          reportName:row.REPORT_DATE_NAME || String(row.REPORT_DATE || '').slice(0, 10),
          roe:numberOrNull(row.ROEJQ),
          grossMargin:numberOrNull(row.XSMLL),
          revenueGrowth:numberOrNull(row.TOTALOPERATEREVETZ),
          netProfitGrowth:numberOrNull(row.PARENTNETPROFITTZ),
        });
      }
      missing.forEach(symbol => fundamentalCache.set(symbol, {
        fetchedAt:now,
        data:latestBySymbol.get(symbol) || null,
      }));
    } catch (error) {
      console.error('Fundamental metrics error:', error.message);
    }
  }

  return Object.fromEntries(aShares.flatMap(symbol => {
    const cached = fundamentalCache.get(symbol);
    return cached?.data ? [[symbol, cached.data]] : [];
  }));
}

async function loadRealtimeValuations(symbols) {
  const aShares = [...new Set(symbols.filter(isAStockSymbol))];
  const now = Date.now();
  const missing = aShares.filter(symbol => {
    const cached = realtimeValuationCache.get(symbol);
    return !cached || now - cached.fetchedAt >= REALTIME_VALUATION_CACHE_MS;
  });

  if (missing.length) {
    try {
      const secids = missing.map(eastmoneySecId).join(',');
      const raw = await requestBuffer(
        `https://push2.eastmoney.com/api/qt/ulist.np/get?secids=${secids}&fields=f9,f12,f13,f14,f114,f115,f124`,
        { ...UPSTREAM_HEADERS, Referer:'https://quote.eastmoney.com/' }
      );
      const rows = JSON.parse(raw.toString('utf-8'))?.data?.diff || [];
      const returned = new Set();
      for (const row of rows) {
        const symbol = `${Number(row.f13) === 1 ? 'sh' : 'sz'}${row.f12}`;
        if (!isAStockSymbol(symbol)) continue;
        returned.add(symbol);
        const rawPe = numberOrNull(row.f9);
        const rawPeStatic = numberOrNull(row.f114);
        const rawPeTtm = numberOrNull(row.f115);
        const updatedAt = numberOrNull(row.f124);
        realtimeValuationCache.set(symbol, {
          fetchedAt:now,
          data:{
            peDynamic:rawPe != null && rawPe > 0 ? rawPe / 100 : null,
            peStatic:rawPeStatic != null && rawPeStatic > 0 ? rawPeStatic / 100 : null,
            peTtm:rawPeTtm != null && rawPeTtm > 0 ? rawPeTtm / 100 : null,
            valuationDate:updatedAt ? shanghaiDateKey(updatedAt * 1000) : null,
          },
        });
      }
      missing.filter(symbol => !returned.has(symbol)).forEach(symbol => {
        realtimeValuationCache.set(symbol, {
          fetchedAt:now,
          data:{ peDynamic:null, peStatic:null, peTtm:null, valuationDate:null },
        });
      });
    } catch (error) {
      console.error('Realtime valuation error:', error.message);
    }
  }

  return Object.fromEntries(aShares.map(symbol => [symbol,
    realtimeValuationCache.get(symbol)?.data || { peDynamic:null, peStatic:null, peTtm:null, valuationDate:null },
  ]));
}

async function loadRealtimeFundFlows(symbols) {
  const aShares = [...new Set(symbols.filter(isAStockSymbol))];
  const points = await loadRealtimeFundFlowPoints(aShares);
  return Object.fromEntries(aShares.map(symbol => {
    const point = points[symbol];
    return [symbol, point ? {
      mainNetInflow:point.mainNet,
      mainNetRatio:point.mainRatio,
      superLargeNet:point.superLargeNet,
      largeNet:point.largeNet,
      flowDate:point.date,
      updatedAt:point.updatedAt,
    } : {
      mainNetInflow:null, mainNetRatio:null, superLargeNet:null, largeNet:null,
      flowDate:null, updatedAt:null,
    }];
  }));
}

async function loadRealtimeFundFlowPoints(symbols) {
  const aShares = [...new Set(symbols.filter(isAStockSymbol))];
  const now = Date.now();
  const missing = aShares.filter(symbol => {
    const cached = realtimeFundFlowCache.get(symbol);
    return !cached || now - cached.fetchedAt >= REALTIME_FUND_FLOW_CACHE_MS;
  });

  if (missing.length) {
    try {
      const secids = missing.map(eastmoneySecId).join(',');
      const fields = 'f2,f3,f12,f13,f14,f62,f66,f69,f72,f75,f78,f81,f84,f87,f124,f184';
      const raw = await requestBuffer(
        `https://push2.eastmoney.com/api/qt/ulist.np/get?secids=${secids}&fields=${fields}`,
        { ...UPSTREAM_HEADERS, Referer:'https://quote.eastmoney.com/' }
      );
      const rows = JSON.parse(raw.toString('utf-8'))?.data?.diff || [];
      const returned = new Set();
      for (const row of rows) {
        const symbol = `${Number(row.f13) === 1 ? 'sh' : 'sz'}${row.f12}`;
        const updatedAt = numberOrNull(row.f124);
        if (!isAStockSymbol(symbol) || !updatedAt) continue;
        returned.add(symbol);
        realtimeFundFlowCache.set(symbol, {
          fetchedAt:now,
          data:{
            date:shanghaiDateKey(updatedAt * 1000),
            mainNet:numberOrNull(row.f62),
            smallNet:numberOrNull(row.f84),
            mediumNet:numberOrNull(row.f78),
            largeNet:numberOrNull(row.f72),
            superLargeNet:numberOrNull(row.f66),
            mainRatio:numberOrNull(row.f184) == null ? null : Number(row.f184) / 100,
            smallRatio:numberOrNull(row.f87) == null ? null : Number(row.f87) / 100,
            mediumRatio:numberOrNull(row.f81) == null ? null : Number(row.f81) / 100,
            largeRatio:numberOrNull(row.f75) == null ? null : Number(row.f75) / 100,
            superLargeRatio:numberOrNull(row.f69) == null ? null : Number(row.f69) / 100,
            close:numberOrNull(row.f2) == null ? null : Number(row.f2) / 100,
            pct:numberOrNull(row.f3) == null ? null : Number(row.f3) / 100,
            updatedAt,
          },
        });
      }
      missing.filter(symbol => !returned.has(symbol)).forEach(symbol => {
        realtimeFundFlowCache.set(symbol, { fetchedAt:now, data:null });
      });
    } catch (error) {
      console.error('Realtime fund flow error:', error.message);
    }
  }

  const today = shanghaiDateKey();
  return Object.fromEntries(aShares.flatMap(symbol => {
    const point = realtimeFundFlowCache.get(symbol)?.data;
    return point?.date === today && Number.isFinite(point.mainNet) ? [[symbol, point]] : [];
  }));
}

async function proxyStockMetrics(urlObj, res) {
  const symbols = [...new Set((urlObj.searchParams.get('symbols') || '').split(',')
    .filter(symbol => /^[a-zA-Z0-9._-]+$/.test(symbol)))]
    .slice(0, 50);
  if (!symbols.length) { sendJson(res, 400, { data:{}, error:'Missing symbols' }); return; }
  const includeFundamentals = urlObj.searchParams.get('fundamentals') === '1';
  const includeValuation = urlObj.searchParams.get('valuation') === '1';
  const includeFlow = urlObj.searchParams.get('flow') === '1';
  const data = Object.fromEntries(symbols.map(symbol => [symbol, {}]));

  const [fundamentals, valuations, flow] = await Promise.all([
    includeFundamentals ? loadFundamentals(symbols).catch(() => ({})) : {},
    includeValuation ? loadRealtimeValuations(symbols).catch(() => ({})) : {},
    includeFlow ? loadRealtimeFundFlows(symbols).catch(() => ({})) : {},
  ]);
  symbols.forEach(symbol => Object.assign(data[symbol], fundamentals[symbol], valuations[symbol], flow[symbol]));

  sendJson(res, 200, { data, fetchedAt:Date.now() });
}

function reserveStockInformationCache(cache, key) {
  if (!cache.has(key) && cache.size >= STOCK_INFORMATION_CACHE_MAX) cache.delete(cache.keys().next().value);
}

async function loadStockAnnouncements(symbol, force = false) {
  reserveStockInformationCache(stockAnnouncementCache, symbol);
  return loadCachedFundValue(stockAnnouncementCache, symbol, STOCK_ANNOUNCEMENT_CACHE_MS, async () => {
    const query = new URLSearchParams({
      sr:'-1', page_size:'100', page_index:'1', ann_type:'A', client_source:'web', stock_list:symbol.slice(2),
    });
    const raw = await requestBuffer(`https://np-anotice-stock.eastmoney.com/api/security/ann?${query}`, {
      ...UPSTREAM_HEADERS,
      Referer:`https://data.eastmoney.com/notices/stock/${symbol.slice(2)}.html`,
      Accept:'application/json,text/plain,*/*',
    }, { timeoutMs:10000, maxBytes:2 * 1024 * 1024 });
    return {
      data:normalizeAnnouncementPayload(JSON.parse(raw.toString('utf-8')), symbol),
      source:'东方财富公开公告页',
      fetchedAt:Date.now(),
    };
  }, force);
}

async function loadStockProfile(symbol, force = false) {
  reserveStockInformationCache(stockProfileCache, symbol);
  return loadCachedFundValue(stockProfileCache, symbol, STOCK_PROFILE_CACHE_MS, async () => {
    const code = `${symbol.startsWith('sh') ? 'SH' : 'SZ'}${symbol.slice(2)}`;
    const raw = await requestBuffer(
      `https://emweb.securities.eastmoney.com/PC_HSF10/CompanySurvey/CompanySurveyAjax?code=${code}`,
      { ...UPSTREAM_HEADERS, Referer:'https://quote.eastmoney.com/', Accept:'application/json,text/plain,*/*' },
      { timeoutMs:10000, maxBytes:2 * 1024 * 1024 }
    );
    return {
      data:normalizeCompanySurvey(JSON.parse(raw.toString('utf-8')), symbol),
      source:'东方财富公开公司资料',
      fetchedAt:Date.now(),
    };
  }, force);
}

async function loadStockBusinessAnalysis(symbol, force = false) {
  reserveStockInformationCache(stockBusinessAnalysisCache, symbol);
  return loadCachedFundValue(stockBusinessAnalysisCache, symbol, STOCK_BUSINESS_ANALYSIS_CACHE_MS, async () => {
    const query = new URLSearchParams({
      reportName:'RPT_F10_OP_BUSINESSANALYSIS', columns:'SECUCODE,REPORT_DATE,REPORT_NAME,BUSINESS_REVIEW,FUTURE_EXPECT',
      filter:`(SECUCODE="${eastmoneySecuCode(symbol)}")`, pageNumber:'1', pageSize:'4',
      sortColumns:'REPORT_DATE', sortTypes:'-1', source:'HSF10', client:'PC',
    });
    const raw = await requestBuffer(`https://datacenter.eastmoney.com/securities/api/data/v1/get?${query}`, {
      ...UPSTREAM_HEADERS, Referer:'https://data.eastmoney.com/', Accept:'application/json,text/plain,*/*',
    }, { timeoutMs:12000, maxBytes:4 * 1024 * 1024 });
    return {
      data:normalizeBusinessAnalysisPayload(JSON.parse(raw.toString('utf-8')), symbol),
      source:'东方财富公开经营分析', fetchedAt:Date.now(),
    };
  }, force);
}

async function loadStockHolderNumber(symbol, force = false) {
  reserveStockInformationCache(stockHolderNumberCache, symbol);
  return loadCachedFundValue(stockHolderNumberCache, symbol, STOCK_HOLDER_NUMBER_CACHE_MS, async () => {
    const query = new URLSearchParams({
      reportName:'RPT_HOLDERNUMLATEST', columns:'SECURITY_CODE,END_DATE,HOLD_NOTICE_DATE,HOLDER_NUM,PRE_HOLDER_NUM,HOLDER_NUM_CHANGE,HOLDER_NUM_RATIO,INTERVAL_CHRATE,AVG_MARKET_CAP,AVG_HOLD_NUM,TOTAL_MARKET_CAP,TOTAL_A_SHARES',
      filter:`(SECURITY_CODE="${symbol.slice(2)}")`, pageNumber:'1', pageSize:'1', source:'WEB', client:'WEB',
    });
    const raw = await requestBuffer(`https://datacenter-web.eastmoney.com/api/data/v1/get?${query}`, {
      ...UPSTREAM_HEADERS, Referer:'https://data.eastmoney.com/', Accept:'application/json,text/plain,*/*',
    }, { timeoutMs:12000, maxBytes:512 * 1024 });
    return {
      data:normalizeHolderNumberPayload(JSON.parse(raw.toString('utf-8')), symbol),
      source:'东方财富公开股东户数', fetchedAt:Date.now(),
    };
  }, force);
}

async function loadStockFinancials(symbol, force = false) {
  reserveStockInformationCache(stockFinancialCache, symbol);
  return loadCachedFundValue(stockFinancialCache, symbol, STOCK_FINANCIAL_CACHE_MS, async () => {
    const columns = [
      'SECUCODE','REPORT_DATE','REPORT_DATE_NAME','NOTICE_DATE','EPSJB','BPS','MGJYXJJE','ROEJQ','XSMLL',
      'TOTALOPERATEREVETZ','PARENTNETPROFITTZ','TOTALOPERATEREVE','PARENTNETPROFIT',
    ].join(',');
    const query = new URLSearchParams({
      reportName:'RPT_F10_FINANCE_MAINFINADATA', columns,
      filter:`(SECUCODE="${eastmoneySecuCode(symbol)}")`,
      pageNumber:'1', pageSize:'12', sortTypes:'-1', sortColumns:'REPORT_DATE', source:'HSF10', client:'PC',
    });
    const raw = await requestBuffer(`https://datacenter.eastmoney.com/securities/api/data/v1/get?${query}`, {
      ...UPSTREAM_HEADERS, Referer:'https://data.eastmoney.com/', Accept:'application/json,text/plain,*/*',
    }, { timeoutMs:10000, maxBytes:2 * 1024 * 1024 });
    return {
      data:normalizeFinancialPayload(JSON.parse(raw.toString('utf-8')), symbol),
      source:'东方财富公开财务数据',
      fetchedAt:Date.now(),
    };
  }, force);
}

async function loadStockEarningsForecasts(symbol, force = false) {
  reserveStockInformationCache(stockEarningsForecastCache, symbol);
  return loadCachedFundValue(stockEarningsForecastCache, symbol, STOCK_EARNINGS_FORECAST_CACHE_MS, async () => {
    const query = new URLSearchParams({
      reportName:'RPT_PUBLIC_OP_NEWPREDICT',
      columns:'SECURITY_CODE,NOTICE_DATE,REPORT_DATE,PREDICT_FINANCE,PREDICT_AMT_LOWER,PREDICT_AMT_UPPER,PREDICT_TYPE',
      filter:`(SECURITY_CODE="${symbol.slice(2)}")`, pageNumber:'1', pageSize:'100',
      sortColumns:'REPORT_DATE,NOTICE_DATE', sortTypes:'-1,-1', source:'WEB', client:'WEB',
    });
    const raw = await requestBuffer(`https://datacenter-web.eastmoney.com/api/data/v1/get?${query}`, {
      ...UPSTREAM_HEADERS, Referer:'https://data.eastmoney.com/bbsj/202603/yjyg.html', Accept:'application/json,text/plain,*/*',
    }, { timeoutMs:10000, maxBytes:2 * 1024 * 1024 });
    return {
      data:normalizeEarningsForecastPayload(JSON.parse(raw.toString('utf-8')), symbol),
      source:'东方财富公开业绩预告',
      fetchedAt:Date.now(),
    };
  }, force);
}

async function loadStockNews(symbol, force = false) {
  reserveStockInformationCache(stockNewsCache, symbol);
  return loadCachedFundValue(stockNewsCache, symbol, STOCK_NEWS_CACHE_MS, async () => {
    const url = `https://vip.stock.finance.sina.com.cn/corp/view/vCB_AllNewsStock.php?symbol=${encodeURIComponent(symbol)}&Page=1`;
    const raw = await requestBuffer(url, {
      ...UPSTREAM_HEADERS, Referer:'https://finance.sina.com.cn/', Accept:'text/html,application/xhtml+xml',
    }, { timeoutMs:12000, maxBytes:3 * 1024 * 1024 });
    return {
      data:parseSinaStockNews(gbkDecode(raw)),
      source:'新浪财经公开个股资讯',
      fetchedAt:Date.now(),
    };
  }, force);
}

async function proxyStockInformation(urlObj, res) {
  const symbol = String(urlObj.searchParams.get('symbol') || '').toLowerCase();
  if (!isAStockSymbol(symbol)) {
    sendJson(res, 400, { error:'目前资讯财报仅支持沪深 A 股' });
    return;
  }
  const force = urlObj.searchParams.get('refresh') === '1';
  const requestedSection = String(urlObj.searchParams.get('section') || 'overview').toLowerCase();
  const sections = {
    overview:[
      ['profile', '公司简况', loadStockProfile],
      ['businessAnalysis', '经营分析', loadStockBusinessAnalysis],
      ['holderNumber', '股东户数', loadStockHolderNumber],
    ],
    financials:[['financials', '财务指标', loadStockFinancials], ['earningsForecasts', '业绩预告', loadStockEarningsForecasts]],
    events:[['announcements', '公告与财报原文', loadStockAnnouncements]],
    news:[['news', '相关新闻', loadStockNews]],
  };
  const section = Object.hasOwn(sections, requestedSection) ? requestedSection : 'overview';
  const requested = sections[section];
  const settled = await Promise.allSettled(requested.map(([, , load]) => load(symbol, force)));
  const unavailable = settled.flatMap((result, index) => result.status === 'rejected' ? [requested[index][1]] : []);
  settled.forEach((result, index) => {
    if (result.status === 'rejected') console.error(`Stock information ${requested[index][1]} error (${symbol}):`, result.reason?.message);
  });
  if (unavailable.length === settled.length) {
    sendJson(res, 502, { error:'公开资讯数据暂时不可用，请稍后重试', unavailable });
    return;
  }
  const values = Object.fromEntries(requested.map(([key], index) => [key, settled[index].status === 'fulfilled' ? settled[index].value : null]));
  const profile = values.profile;
  const businessAnalysis = values.businessAnalysis;
  const holderNumber = values.holderNumber;
  const announcements = values.announcements;
  const financials = values.financials;
  const earningsForecasts = values.earningsForecasts;
  const news = values.news;
  const announcementRows = announcements?.data || [];
  const fetchedAt = Math.max(...Object.values(values).map(value => value?.fetchedAt || 0));
  sendJson(res, 200, {
    symbol, section,
    profile:profile?.data || null,
    businessAnalysis:businessAnalysis?.data || [],
    holderNumber:holderNumber?.data || null,
    announcements:announcementRows,
    reports:announcementRows.filter(item => item.isReport),
    financials:financials?.data || [],
    earningsForecasts:earningsForecasts?.data || [],
    news:news?.data || [],
    unavailable,
    partial:Boolean(unavailable.length),
    stale:Object.values(values).some(value => value?.stale),
    fetchedAt,
    sources:{ profile:profile?.source || '', businessAnalysis:businessAnalysis?.source || '', holderNumber:holderNumber?.source || '', announcements:announcements?.source || '', financials:financials?.source || '', earningsForecasts:earningsForecasts?.source || '', news:news?.source || '' },
  });
}

function eastmoneyNumber(value) {
  const number = Number(value);
  return Number.isFinite(number) ? number : null;
}

// 板块行情主源与延迟镜像：push2 被风控断连时自动降级到 push2delay（约延迟 15 分钟）。
const EASTMONEY_BOARD_HOSTS = ['https://push2.eastmoney.com', 'https://push2delay.eastmoney.com'];

function eastmoneyBoardUrl({ fs, fields, pageSize, pageNumber = 1, host = EASTMONEY_BOARD_HOSTS[0] }) {
  return `${host}/api/qt/clist/get?` + new URLSearchParams({
    pn:String(pageNumber), pz:String(pageSize), po:'1', np:'1', fltt:'2', invt:'2', fid:'f3', fs, fields,
    ut:EASTMONEY_PUBLIC_QUOTE_TOKEN,
  });
}

async function fetchEastmoneyBoardRows({ fs, fields, pageSize }) {
  const upstreamPageSize = 100;
  const requestedRows = Math.min(Math.max(Number(pageSize) || upstreamPageSize, 1), 1000);
  const loadPage = async (pageNumber, host) => {
    const raw = await boardRequestQueue.run(() => requestBuffer(eastmoneyBoardUrl({
      fs, fields, pageSize:upstreamPageSize, pageNumber, host,
    }), {
      ...UPSTREAM_HEADERS,
      Referer:'https://quote.eastmoney.com/',
    }, { timeoutMs:9000 }));
    const payload = JSON.parse(raw.toString('utf-8'));
    if (Number(payload?.rc) !== 0 || !Array.isArray(payload?.data?.diff)) {
      throw new Error('Invalid board market payload');
    }
    return { rows:payload.data.diff, total:eastmoneyNumber(payload.data.total) || payload.data.diff.length };
  };
  const loadAllPages = async host => {
    const firstPage = await loadPage(1, host);
    const total = firstPage.total;
    const rowsToLoad = Math.min(total, requestedRows);
    const pageCount = Math.ceil(rowsToLoad / upstreamPageSize);
    if (pageCount === 1) return { rows:firstPage.rows.slice(0, rowsToLoad), total };
    const laterPages = await Promise.all(
      Array.from({ length:pageCount - 1 }, (_, index) => loadPage(index + 2, host))
    );
    return { rows:[...firstPage.rows, ...laterPages.flatMap(page => page.rows)].slice(0, rowsToLoad), total };
  };
  // push2 主源优先；任意一页断连/超时/无效响应时，整批降级到延迟镜像重试，
  // 避免"首页成功、后续分页失败"导致请求整体失败。
  try {
    return await loadAllPages(EASTMONEY_BOARD_HOSTS[0]);
  } catch (error) {
    console.error(`Board host ${EASTMONEY_BOARD_HOSTS[0]} unavailable (${error.message}), falling back to ${EASTMONEY_BOARD_HOSTS[1]}`);
    return await loadAllPages(EASTMONEY_BOARD_HOSTS[1]);
  }
}

function saveBoundedCache(cache, key, payload, maxEntries) {
  cache.delete(key);
  cache.set(key, payload);
  while (cache.size > maxEntries) cache.delete(cache.keys().next().value);
}

function normalizedBoardRow(row) {
  const leaderMarket = Number(row.f141);
  const leaderCode = row.f140 == null ? '' : String(row.f140);
  return {
    code:String(row.f12 || ''), name:String(row.f14 || ''), price:eastmoneyNumber(row.f2),
    pct:eastmoneyNumber(row.f3), change:eastmoneyNumber(row.f4), turnover:eastmoneyNumber(row.f8),
    marketCap:eastmoneyNumber(row.f20), mainNetInflow:eastmoneyNumber(row.f62),
    flowPeriods:{
      today:{ mainNet:eastmoneyNumber(row.f62), mainRatio:eastmoneyNumber(row.f184) },
      '3d':{ mainNet:eastmoneyNumber(row.f267), mainRatio:eastmoneyNumber(row.f268) },
      '5d':{ mainNet:eastmoneyNumber(row.f164), mainRatio:eastmoneyNumber(row.f165) },
      '10d':{ mainNet:eastmoneyNumber(row.f174), mainRatio:eastmoneyNumber(row.f175) },
    },
    upCount:eastmoneyNumber(row.f104), downCount:eastmoneyNumber(row.f105),
    leader:{
      name:String(row.f128 || ''), code:leaderCode,
      symbol:leaderCode && (leaderMarket === 0 || leaderMarket === 1)
        ? `${leaderMarket === 1 ? 'sh' : 'sz'}${leaderCode}` : '',
      pct:eastmoneyNumber(row.f136),
    },
  };
}

function normalizedBoardStock(row) {
  const code = String(row.f12 || '');
  const market = Number(row.f13);
  const marketPrefix = market === 1 ? 'sh' : market === 0 ? 'sz' : code.startsWith('8') || code.startsWith('4') ? 'bj' : '';
  const symbol = /^\d{6}$/.test(code) && marketPrefix ? `${marketPrefix}${code}` : '';
  return {
    code, symbol, name:String(row.f14 || ''), price:eastmoneyNumber(row.f2),
    pct:eastmoneyNumber(row.f3), change:eastmoneyNumber(row.f4), volume:eastmoneyNumber(row.f5),
    amount:eastmoneyNumber(row.f6), turnover:eastmoneyNumber(row.f8), marketCap:eastmoneyNumber(row.f20),
    floatMarketCap:eastmoneyNumber(row.f21), pb:eastmoneyNumber(row.f23),
    mainNetInflow:eastmoneyNumber(row.f62), industry:String(row.f100 || ''),
  };
}

// 新浪兜底：东方财富按 IP 限流大响应时会直接断连，这些接口响应小、格式稳定。
async function requestSinaBoardJson(pathOrUrl) {
  const url = pathOrUrl.startsWith('http') ? pathOrUrl : `https://vip.stock.finance.sina.com.cn${pathOrUrl}`;
  const buffer = await boardRequestQueue.run(() => requestBuffer(url, {
    ...UPSTREAM_HEADERS,
    Referer:'https://finance.sina.com.cn/',
    Accept:'*/*',
  }, { timeoutMs:9000, maxBytes:2 * 1024 * 1024 }));
  return gbkDecode(buffer).toString('utf-8');
}

async function loadBoardList(type, force = false) {
  const boardType = BOARD_TYPES[type];
  if (!boardType) throw new Error('Invalid board type');
  const cached = boardListCache.get(type);
  if (!force && cached && Date.now() - cached.fetchedAt < BOARD_LIST_CACHE_MS) return cached;
  if (boardListRefreshes.has(type)) return boardListRefreshes.get(type);
  const refresh = (async () => {
    let payload;
    try {
      const { rows, total } = await fetchEastmoneyBoardRows({
        fs:boardType.fs,
        fields:'f2,f3,f4,f8,f12,f14,f20,f62,f104,f105,f128,f136,f140,f141,f184,f267,f268,f164,f165,f174,f175',
        pageSize:BOARD_LIST_PAGE_SIZE,
      });
      const data = rows.map(normalizedBoardRow).filter(item => item.code && item.name);
      payload = { type, label:boardType.label, data, total, source:'eastmoney', fetchedAt:Date.now(), truncated:total > data.length };
    } catch (error) {
      const node = SINA_BOARD_NODES[type];
      if (!node) throw error;
      console.error(`Board list Eastmoney failed (${type}: ${error.message}), falling back to Sina`);
      payload = sinaBoardList(await requestSinaBoardJson(node.url), node.varName, { type, label:boardType.label });
    }
    saveBoundedCache(boardListCache, type, payload, Object.keys(BOARD_TYPES).length);
    return payload;
  })();
  boardListRefreshes.set(type, refresh);
  try { return await refresh; } finally { boardListRefreshes.delete(type); }
}

// 东方财富 BKxxxx 与新浪板块节点没有一一对应关系；兜底时只能按现有缓存里的
// 板块名称反查新浪节点，查不到就维持东方财富的错误，不做猜测。
const sinaNodeIndex = new Map();
const SINA_NODE_CACHE_MS = 10 * 60 * 1000;
let sinaNodeIndexBuiltAt = 0;

function isSinaBoardCode(code) {
  return /^(?:new|gn|hy|dy)_[a-z0-9_-]{1,32}$/i.test(String(code || ''));
}

function boardCodeToSinaNode(code) {
  const rawCode = String(code || '').trim();
  const hit = sinaNodeIndex.get(rawCode.toUpperCase());
  if (hit && Date.now() - sinaNodeIndexBuiltAt < SINA_NODE_CACHE_MS) return hit;
  // 新浪板块清单首字段就是可直接用于成分股接口的 node，例如 new_kfq、gn_rzrq。
  return isSinaBoardCode(rawCode) ? { node:rawCode, type:'sina', name:rawCode } : '';
}

async function buildSinaNodeIndex() {
  if (Date.now() - sinaNodeIndexBuiltAt < SINA_NODE_CACHE_MS && sinaNodeIndex.size) return;
  for (const cached of boardListCache.values()) {
    for (const board of cached?.data || []) {
      if (!board?.code || !board?.name) continue;
      const name = String(board.name);
      for (const [type, node] of Object.entries(SINA_BOARD_NODES)) {
        if (cached.type !== type || !isSinaBoardCode(board.code)) continue;
        sinaNodeIndex.set(String(board.code).toUpperCase(), { url:node.url, varName:node.varName, type, name });
      }
    }
  }
  sinaNodeIndexBuiltAt = Date.now();
}

function requestSinaBoardNodePage(node, pageNumber) {
  const num = 100;
  return requestSinaBoardJson(
    `/quotes_service/api/json_v2.php/Market_Center.getHQNodeData?page=${pageNumber}&num=${num}`
    + `&sort=changepercent&asc=0&node=${encodeURIComponent(node?.node || node)}`
  );
}

async function loadBoardDetail(code) {
  const cached = boardDetailCache.get(code);
  if (cached && Date.now() - cached.fetchedAt < BOARD_DETAIL_CACHE_MS) return cached;
  if (boardDetailRefreshes.has(code)) return boardDetailRefreshes.get(code);
  const refresh = (async () => {
    let payload;
    try {
      const { rows, total } = await fetchEastmoneyBoardRows({
        fs:`b:${code}+f:!50`,
        fields:'f2,f3,f4,f5,f6,f8,f12,f13,f14,f20,f21,f23,f62,f100',
        pageSize:BOARD_COMPONENT_PAGE_SIZE,
      });
      const stocks = rows.map(normalizedBoardStock).filter(item => item.code && item.name);
      payload = { code, total, stocks, source:'eastmoney', fetchedAt:Date.now(), truncated:total > stocks.length };
    } catch (error) {
      // 东方财富板块代码是 BKxxxx，新浪用 hangye_/gn_/diyu_ 前缀，只有带映射时才兜底。
      const node = boardCodeToSinaNode(code);
      if (!node) throw error;
      console.error(`Board detail Eastmoney failed (${code}: ${error.message}), falling back to Sina`);
      const text = await requestSinaBoardNodePage(node, 1);
      payload = sinaBoardStocks(text, { code });
    }
    saveBoundedCache(boardDetailCache, code, payload, 36);
    return payload;
  })();
  boardDetailRefreshes.set(code, refresh);
  try { return await refresh; } finally { boardDetailRefreshes.delete(code); }
}

// 板块 K 线：以板块指数 secid 90.BKxxxx 拉取东方财富日/周/月与分钟 K。
// push2his/push2 被风控断连时按序降级；push2delay 是延迟镜像、不带 K 线历史，
// push2test 是官方图表库认可的备用域名，两者都放在最后作为兜底。
const BOARD_KLINE_HOSTS = [
  'https://push2his.eastmoney.com',
  'https://push2.eastmoney.com',
  'https://push2test.eastmoney.com',
  'https://push2delay.eastmoney.com',
];

function boardKlineNumber(value) {
  if (value == null || value === '' || value === '-') return null;
  const number = Number(value);
  return Number.isFinite(number) ? number : null;
}

function normalizeBoardKlineRows(lines) {
  return lines.map(line => {
    const fields = String(line).split(',');
    const date = String(fields[0] || '').trim();
    if (!/^\d{4}-\d{2}-\d{2}/.test(date)) return null;
    const open = boardKlineNumber(fields[1]);
    const close = boardKlineNumber(fields[2]);
    const high = boardKlineNumber(fields[3]);
    const low = boardKlineNumber(fields[4]);
    if (![open, close, high, low].every(Number.isFinite)) return null;
    return {
      date, open, close, high, low,
      volume:boardKlineNumber(fields[5]),
      amount:boardKlineNumber(fields[6]),
      amplitude:boardKlineNumber(fields[7]),
      pct:boardKlineNumber(fields[8]),
      change:boardKlineNumber(fields[9]),
      turnover:boardKlineNumber(fields[10]),
    };
  }).filter(Boolean);
}

function eastmoneyBoardKlineUrl({ code, period, limit, host }) {
  return `${host}/api/qt/stock/kline/get?` + new URLSearchParams({
    secid:`90.${code}`,
    klt:String(period),
    fqt:'1',
    beg:'0',
    end:'20500101',
    lmt:String(limit),
    fields1:'f1,f2,f3,f4,f5,f6',
    fields2:'f51,f52,f53,f54,f55,f56,f57,f58,f59,f60,f61',
  });
}

async function fetchBoardKlineRows(code, period) {
  const limit = period === '1' || period === '5' ? 1500
    : period === '15' || period === '30' ? 1200
      : period === '60' ? 800 : BOARD_KLINE_LIMIT;
  let lastError = null;
  for (const host of BOARD_KLINE_HOSTS) {
    try {
      const raw = await boardRequestQueue.run(() => requestBuffer(
        eastmoneyBoardKlineUrl({ code, period, limit, host }),
        { ...UPSTREAM_HEADERS, Referer:'https://quote.eastmoney.com/' },
        { timeoutMs:9000 }
      ));
      const payload = JSON.parse(raw.toString('utf-8'));
      if (Number(payload?.rc) !== 0 || !payload?.data) throw new Error('Invalid board kline payload');
      const rows = normalizeBoardKlineRows(payload.data.klines || []);
      if (!rows.length) throw new Error(`Empty board kline from ${host}`);
      return {
        code, name:String(payload.data.name || ''), period:String(period),
        rows, fetchedAt:Date.now(),
      };
    } catch (error) {
      lastError = error;
    }
  }
  throw lastError || new Error('Board kline upstream is unavailable');
}

async function loadBoardKline(code, period, force = false) {
  const key = `${code}:${period}`;
  const ttl = Number(period) <= 60 ? BOARD_KLINE_INTRADAY_CACHE_MS : BOARD_KLINE_DAILY_CACHE_MS;
  const payload = await loadCachedFundValue(
    boardKlineCache, key, ttl,
    () => fetchBoardKlineRows(code, period),
    force
  );
  while (boardKlineCache.size > 200) boardKlineCache.delete(boardKlineCache.keys().next().value);
  return payload;
}

function boardInfoValue(value) {
  const text = typeof value === 'string' ? value.trim() : '';
  return text && text !== '--' ? text : '';
}

async function loadStockBoards(symbol) {
  if (!isAStockSymbol(symbol)) return { symbol, boards:[], fetchedAt:Date.now() };
  const cached = stockBoardCache.get(symbol);
  if (cached && Date.now() - cached.fetchedAt < STOCK_BOARD_CACHE_MS) return cached;
  if (stockBoardRefreshes.has(symbol)) return stockBoardRefreshes.get(symbol);
  const refresh = (async () => {
    const code = `${symbol.startsWith('sh') ? 'SH' : 'SZ'}${symbol.slice(2)}`;
    const raw = await boardRequestQueue.run(() => requestBuffer(
      `https://emweb.securities.eastmoney.com/PC_HSF10/CompanySurvey/CompanySurveyAjax?code=${code}`,
      { ...UPSTREAM_HEADERS, Referer:'https://quote.eastmoney.com/' },
      { timeoutMs:9000 }
    ));
    const info = JSON.parse(raw.toString('utf-8'))?.jbzl || {};
    const candidates = [
      ['行业', boardInfoValue(info.sshy)],
      ['证监会行业', boardInfoValue(info.sszjhhy)],
      ['市场板块', boardInfoValue(info.zqlb)],
      ['地域', boardInfoValue(info.qy)],
    ];
    const seen = new Set();
    const boards = candidates.filter(([, name]) => {
      if (!name || seen.has(name)) return false;
      seen.add(name);
      return true;
    }).map(([kind, name]) => ({ kind, name }));
    const payload = { symbol, boards, fetchedAt:Date.now() };
    saveBoundedCache(stockBoardCache, symbol, payload, 240);
    return payload;
  })();
  stockBoardRefreshes.set(symbol, refresh);
  try { return await refresh; } finally { stockBoardRefreshes.delete(symbol); }
}

async function proxyBoardList(urlObj, res) {
  const type = urlObj.searchParams.get('type') || 'industry';
  if (!BOARD_TYPES[type]) { sendJson(res, 400, { data:[], error:'Invalid board type' }); return; }
  try {
    sendJson(res, 200, await loadBoardList(type, urlObj.searchParams.has('refresh')));
  } catch (error) {
    console.error(`Board list error (${type}):`, error.message);
    sendJson(res, 502, { data:[], error:'板块行情暂时不可用' });
  }
}

async function proxyBoardDetail(urlObj, res) {
  const rawCode = String(urlObj.searchParams.get('code') || '').trim();
  const code = /^BK\d{4,6}$/i.test(rawCode) ? rawCode.toUpperCase() : rawCode;
  if (!/^BK\d{4,6}$/.test(code) && !isSinaBoardCode(code)) { sendJson(res, 400, { stocks:[], error:'Invalid board code' }); return; }
  try {
    sendJson(res, 200, await loadBoardDetail(code));
  } catch (error) {
    console.error(`Board detail error (${code}):`, error.message);
    sendJson(res, 502, { stocks:[], error:'板块成分股暂时不可用' });
  }
}

async function proxyBoardKline(urlObj, res) {
  const code = (urlObj.searchParams.get('code') || '').toUpperCase();
  const period = urlObj.searchParams.get('period') || '101';
  if (!/^BK\d{4,6}$/.test(code)) { sendJson(res, 400, { rows:[], error:'Invalid board code' }); return; }
  if (!BOARD_KLINE_PERIODS.has(period)) { sendJson(res, 400, { rows:[], error:'Invalid board kline period' }); return; }
  try {
    sendJson(res, 200, await loadBoardKline(code, period, urlObj.searchParams.get('refresh') === '1'));
  } catch (error) {
    console.error(`Board kline error (${code} ${period}):`, error.message);
    sendJson(res, 502, { rows:[], error:'板块 K 线数据暂时不可用' });
  }
}

async function proxyStockBoards(urlObj, res) {
  const symbol = urlObj.searchParams.get('sym') || '';
  if (!isAStockSymbol(symbol)) { sendJson(res, 400, { boards:[], error:'仅支持普通 A 股板块信息' }); return; }
  try {
    sendJson(res, 200, await loadStockBoards(symbol));
  } catch (error) {
    console.error(`Stock board error (${symbol}):`, error.message);
    sendJson(res, 502, { boards:[], error:'个股板块信息暂时不可用' });
  }
}

async function proxyFundFlowHistory(urlObj, res) {
  const symbol = urlObj.searchParams.get('sym') || '';
  if (!isAStockSymbol(symbol)) { sendJson(res, 400, { data:[], error:'主力资金目前仅支持普通 A 股' }); return; }
  try {
    const result = await loadFundFlowHistoryResult(symbol, {
      forceHistoryRefresh:urlObj.searchParams.get('refresh') === '1',
    });
    sendJson(res, 200, { ...result, streak:consecutiveFlowDays(result.data), fetchedAt:Date.now() });
  } catch (error) {
    console.error(`Fund flow history error (${symbol}):`, error.message);
    sendJson(res, 502, { data:[], error:'主力资金数据暂时拿不到，请稍后重试' });
  }
}

function capitalFlowSecId(kind, code) {
  if (kind === 'stock' && isAStockSymbol(code)) return eastmoneySecId(code);
  if (kind === 'board' && /^BK\d{4,6}$/.test(code)) return `90.${code}`;
  return '';
}

async function requestEastmoneyFlowJson(pathname, params, { historical = false } = {}) {
  const hosts = historical
    ? ['https://push2his.eastmoney.com', 'https://push2.eastmoney.com', 'https://push2delay.eastmoney.com']
    : ['https://push2.eastmoney.com', 'https://push2delay.eastmoney.com'];
  let lastError;
  for (let hostIndex = 0; hostIndex < hosts.length; hostIndex += 1) {
    const host = hosts[hostIndex];
    try {
      const raw = await boardRequestQueue.run(() => requestBuffer(
        `${host}${pathname}?${new URLSearchParams({ ...params, ut:EASTMONEY_PUBLIC_QUOTE_TOKEN })}`,
        { ...UPSTREAM_HEADERS, Referer:historical ? 'https://quote.eastmoney.com/' : 'https://data.eastmoney.com/' },
        { timeoutMs:9000 }
      ));
      const payload = JSON.parse(raw.toString('utf-8'));
      if (Number(payload?.rc) !== 0 || !payload?.data) throw new Error('Invalid capital flow payload');
      return payload;
    } catch (error) {
      lastError = error;
      if (historical && hostIndex + 1 < hosts.length) await new Promise(resolve => setTimeout(resolve, 600));
    }
  }
  throw lastError || new Error('Capital flow upstream is unavailable');
}

async function fetchLimitPool(side, date) {
  const definition = side === 'up'
    ? { pathname:'/getTopicZTPool', sort:'fbt:asc' }
    : { pathname:'/getTopicDTPool', sort:'fund:asc' };
  const query = new URLSearchParams({
    ut:'7eea3edcaed734bea9cbfc24409ed989', dpt:'wz.ztzt', Pageindex:'0', pagesize:'10000',
    sort:definition.sort, date,
  });
  const raw = await boardRequestQueue.run(() => requestBuffer(
    `https://push2ex.eastmoney.com${definition.pathname}?${query}`,
    { ...UPSTREAM_HEADERS, Referer:'https://quote.eastmoney.com/' },
    { timeoutMs:9000, maxBytes:4 * 1024 * 1024 }
  ));
  const payload = JSON.parse(raw.toString('utf-8'));
  if (Number(payload?.rc) !== 0) throw new Error('Invalid limit pool payload');
  return normalizeLimitPoolPayload(payload, side, date);
}

async function loadLimitPools(force = false) {
  const date = shanghaiDateKey().replace(/-/g, '');
  const payload = await loadCachedFundValue(limitPoolCache, date, LIMIT_POOL_CACHE_MS, async () => {
    const [limitUp, limitDown] = await Promise.all([fetchLimitPool('up', date), fetchLimitPool('down', date)]);
    return { date, limitUp, limitDown, fetchedAt:Date.now() };
  }, force);
  while (limitPoolCache.size > 8) limitPoolCache.delete(limitPoolCache.keys().next().value);
  return payload;
}

async function proxyLimitPools(urlObj, res) {
  try {
    sendJson(res, 200, await loadLimitPools(urlObj.searchParams.get('refresh') === '1'));
  } catch (error) {
    console.error('Limit pools error:', error.message);
    sendJson(res, 502, { limitUp:{ data:[], total:0 }, limitDown:{ data:[], total:0 }, error:'涨跌停数据暂时不可用' });
  }
}

async function fetchBrokenLimitPool(date) {
  const query = new URLSearchParams({
    ut:'7eea3edcaed734bea9cbfc24409ed989', dpt:'wz.ztzt', Pageindex:'0', pagesize:'10000',
    sort:'fbt:asc', date,
  });
  const raw = await boardRequestQueue.run(() => requestBuffer(
    `https://push2ex.eastmoney.com/getTopicZBPool?${query}`,
    { ...UPSTREAM_HEADERS, Referer:'https://quote.eastmoney.com/' },
    { timeoutMs:9000, maxBytes:4 * 1024 * 1024 }
  ));
  const payload = JSON.parse(raw.toString('utf-8'));
  if (Number(payload?.rc) !== 0) throw new Error('Invalid broken limit pool payload');
  return normalizeBrokenLimitPoolPayload(payload, date);
}

async function fetchYesterdayLimitPool(date) {
  const query = new URLSearchParams({
    ut:'7eea3edcaed734bea9cbfc24409ed989', dpt:'wz.ztzt', Pageindex:'0', pagesize:'10000',
    sort:'zs:desc', date,
  });
  const raw = await boardRequestQueue.run(() => requestBuffer(
    `https://push2ex.eastmoney.com/getYesterdayZTPool?${query}`,
    { ...UPSTREAM_HEADERS, Referer:'https://quote.eastmoney.com/' },
    { timeoutMs:9000, maxBytes:4 * 1024 * 1024 }
  ));
  const payload = JSON.parse(raw.toString('utf-8'));
  if (Number(payload?.rc) !== 0) throw new Error('Invalid yesterday limit pool payload');
  return normalizeYesterdayLimitPoolPayload(payload, date);
}

async function fetchIndexDailyRows(sym) {
  const raw = await requestBuffer(
    `https://ifzq.gtimg.cn/appstock/app/fqkline/get?param=${sym},day,,,5,qfq`,
    UPSTREAM_HEADERS,
    { timeoutMs:8000, maxBytes:512 * 1024 }
  );
  const payload = JSON.parse(raw.toString('utf-8'));
  const root = payload?.data?.[sym] || {};
  return Array.isArray(root.day) ? root.day : Array.isArray(root.qfqday) ? root.qfqday : [];
}

async function fetchIndexTurnoverComparison() {
  const [shRows, szRows] = await Promise.all([
    fetchIndexDailyRows('sh000001'),
    fetchIndexDailyRows('sz399001'),
  ]);
  return normalizeIndexTurnoverDelta(shRows, szRows);
}

const RECAP_MAINLAND_CODES = ['000001', '399001', '399006', '000688', '899050'];

async function loadMarketRecap(force = false) {
  const date = shanghaiDateKey().replace(/-/g, '');
  const payload = await loadCachedFundValue(marketRecapCache, date, MARKET_RECAP_CACHE_MS, async () => {
    const [
      marketsResult,
      overviewResult,
      poolsResult,
      brokenResult,
      yesterdayResult,
      industryResult,
      conceptResult,
      turnoverResult,
    ] = await Promise.allSettled([
      loadGlobalMarkets(),
      fetchMainlandMarketOverview('000001', force),
      loadLimitPools(force),
      fetchBrokenLimitPool(date),
      fetchYesterdayLimitPool(date),
      loadBoardList('industry', force),
      loadBoardList('concept', force),
      fetchIndexTurnoverComparison(),
    ]);

    const unavailable = [];
    const globalRows = marketsResult.status === 'fulfilled' && Array.isArray(marketsResult.value?.data)
      ? marketsResult.value.data : [];
    const indexes = RECAP_MAINLAND_CODES
      .map(code => globalRows.find(item => item.code === code))
      .filter(Boolean);
    if (!indexes.length) unavailable.push('主要指数');

    const overview = overviewResult.status === 'fulfilled' ? overviewResult.value : null;
    if (!overview) unavailable.push('市场广度与资金');

    const pools = poolsResult.status === 'fulfilled' ? poolsResult.value : null;
    if (!pools) unavailable.push('涨跌停股票池');

    const brokenPool = brokenResult.status === 'fulfilled' ? brokenResult.value : null;
    if (!brokenPool) unavailable.push('炸板股池');

    const yesterdayPool = yesterdayResult.status === 'fulfilled' ? yesterdayResult.value : null;
    if (!yesterdayPool) unavailable.push('昨日涨停表现');

    const industryRows = industryResult.status === 'fulfilled' && Array.isArray(industryResult.value?.data)
      ? industryResult.value.data : [];
    const conceptRows = conceptResult.status === 'fulfilled' && Array.isArray(conceptResult.value?.data)
      ? conceptResult.value.data : [];
    if (!industryRows.length) unavailable.push('行业板块');

    const turnoverComparison = turnoverResult.status === 'fulfilled' ? turnoverResult.value : null;

    if (!indexes.length && !overview && !pools && !industryRows.length) {
      throw new Error('Daily market recap upstream is unavailable');
    }

    const limitUpRows = Array.isArray(pools?.limitUp?.data) ? pools.limitUp.data : [];
    const limitDownRows = Array.isArray(pools?.limitDown?.data) ? pools.limitDown.data : [];
    const limitUpTotal = Number.isFinite(Number(pools?.limitUp?.total)) ? Number(pools.limitUp.total) : limitUpRows.length;
    const limitDownTotal = Number.isFinite(Number(pools?.limitDown?.total)) ? Number(pools.limitDown.total) : limitDownRows.length;
    const brokenTotal = Number.isFinite(Number(brokenPool?.total)) ? Number(brokenPool.total) : 0;

    const breadth = overview?.breadth || null;
    const trading = overview?.trading || null;
    const mainFlow = overview?.funds?.combined || null;
    const ladder = buildBoardLadder(limitUpRows);
    const sentiment = computeMarketSentiment({
      breadth,
      limitUpTotal,
      limitDownTotal,
      brokenTotal,
      yesterdayAvgPct:yesterdayPool?.avgPct ?? null,
      turnoverDiffRatio:turnoverComparison?.diffRatio ?? null,
    });

    const comparableIndustries = industryRows.filter(item => Number.isFinite(Number(item.pct)));
    const flowIndustries = industryRows.filter(item => Number.isFinite(Number(item.mainNetInflow)));
    const comparableConcepts = conceptRows.filter(item => Number.isFinite(Number(item.pct)));
    const effectiveDate = pools?.limitUp?.date || brokenPool?.date || yesterdayPool?.date || date;

    return {
      date:effectiveDate,
      indexes,
      breadth,
      trading,
      turnoverComparison,
      mainFlow,
      sentiment,
      ladder,
      limits:{
        upTotal:limitUpTotal,
        downTotal:limitDownTotal,
        brokenTotal,
        upPreview:limitUpRows.slice(0, 20),
        downPreview:limitDownRows.slice(0, 20),
        brokenPreview:(brokenPool?.data || []).slice(0, 40),
      },
      yesterdayLimit:yesterdayPool ? {
        date:yesterdayPool.date,
        total:yesterdayPool.total,
        avgPct:yesterdayPool.avgPct,
        risingCount:yesterdayPool.risingCount,
        fallingCount:yesterdayPool.fallingCount,
        winRate:yesterdayPool.winRate,
        data:yesterdayPool.data.slice(0, 40),
      } : null,
      sectors:{
        rising:[...comparableIndustries].sort((a, b) => b.pct - a.pct).slice(0, 8),
        falling:[...comparableIndustries].sort((a, b) => a.pct - b.pct).slice(0, 8),
        inflow:[...flowIndustries].sort((a, b) => b.mainNetInflow - a.mainNetInflow).slice(0, 8),
        outflow:[...flowIndustries].sort((a, b) => a.mainNetInflow - b.mainNetInflow).slice(0, 8),
        hotConcepts:[...comparableConcepts].sort((a, b) => b.pct - a.pct).slice(0, 8),
      },
      partial:unavailable.length > 0,
      unavailable,
      fetchedAt:Date.now(),
    };
  }, force);
  while (marketRecapCache.size > 6) marketRecapCache.delete(marketRecapCache.keys().next().value);
  return payload;
}

async function proxyMarketRecap(urlObj, res) {
  try {
    sendJson(res, 200, await loadMarketRecap(urlObj.searchParams.get('refresh') === '1'));
  } catch (error) {
    console.error('Market recap error:', error.message);
    sendJson(res, 502, { error:'每日复盘数据暂时不可用，请稍后重试' });
  }
}

async function requestEastmoneyDatacenterJson(params) {
  const query = new URLSearchParams({ source:'WEB', client:'WEB', ...params });
  const raw = await boardRequestQueue.run(() => requestBuffer(
    `https://datacenter-web.eastmoney.com/api/data/v1/get?${query}`,
    { ...UPSTREAM_HEADERS, Referer:'https://data.eastmoney.com/' },
    { timeoutMs:10000, maxBytes:4 * 1024 * 1024 }
  ));
  return JSON.parse(raw.toString('utf-8'));
}

function isIsoDate(value) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(value || ''))) return false;
  const parsed = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value;
}

function shiftIsoDate(isoDate, deltaDays) {
  const parsed = new Date(`${isoDate}T00:00:00Z`);
  parsed.setUTCDate(parsed.getUTCDate() + deltaDays);
  return parsed.toISOString().slice(0, 10);
}

async function loadSmartMoneyLhb(requestedDate = '', force = false) {
  const key = requestedDate || 'latest';
  const payload = await loadCachedFundValue(smartMoneyLhbCache, key, SMART_MONEY_LHB_CACHE_MS, async () => {
    const today = shanghaiDateKey();
    let targetDate = requestedDate;
    if (!targetDate) {
      const probe = await requestEastmoneyDatacenterJson({
        reportName:'RPT_DAILYBILLBOARD_DETAILSNEW',
        columns:'TRADE_DATE',
        pageNumber:'1',
        pageSize:'1',
        sortColumns:'TRADE_DATE',
        sortTypes:'-1',
      });
      targetDate = String(probe?.result?.data?.[0]?.TRADE_DATE || '').slice(0, 10) || today;
    }

    const [detailsResult, instResult] = await Promise.allSettled([
      requestEastmoneyDatacenterJson({
        reportName:'RPT_DAILYBILLBOARD_DETAILSNEW',
        columns:'ALL',
        filter:`(TRADE_DATE='${targetDate}')`,
        pageNumber:'1',
        pageSize:'200',
        sortColumns:'BILLBOARD_NET_AMT',
        sortTypes:'-1',
      }),
      requestEastmoneyDatacenterJson({
        reportName:'RPT_ORGANIZATION_TRADE_DETAILS',
        columns:'ALL',
        filter:`(TRADE_DATE='${targetDate}')`,
        pageNumber:'1',
        pageSize:'100',
        sortColumns:'NET_BUY_AMT',
        sortTypes:'-1',
      }),
    ]);

    const details = detailsResult.status === 'fulfilled'
      ? normalizeLhbListPayload(detailsResult.value)
      : { tradeDate:targetDate, total:0, summary:{ totalCount:0, totalNetBuy:0, netBuyCount:0, netSellCount:0 }, data:[] };
    const institutions = instResult.status === 'fulfilled'
      ? normalizeLhbInstitutionPayload(instResult.value)
      : { tradeDate:targetDate, total:0, data:[] };

    if (detailsResult.status === 'rejected' && instResult.status === 'rejected') {
      throw new Error('LHB upstream is unavailable');
    }

    return {
      tradeDate:details.tradeDate || institutions.tradeDate || targetDate,
      requestedDate:requestedDate || '',
      summary:details.summary,
      stocks:details.data,
      institutions:institutions.data,
      partial:detailsResult.status === 'rejected' || instResult.status === 'rejected',
      unavailable:[
        detailsResult.status === 'rejected' ? '龙虎榜个股明细' : '',
        instResult.status === 'rejected' ? '机构席位统计' : '',
      ].filter(Boolean),
      fetchedAt:Date.now(),
    };
  }, force);
  while (smartMoneyLhbCache.size > 20) smartMoneyLhbCache.delete(smartMoneyLhbCache.keys().next().value);
  return payload;
}

async function proxySmartMoneyLhb(urlObj, res) {
  const date = String(urlObj.searchParams.get('date') || '').trim();
  if (date && !isIsoDate(date)) {
    sendJson(res, 400, { error:'日期格式无效，请使用 YYYY-MM-DD' }); return;
  }
  try {
    sendJson(res, 200, await loadSmartMoneyLhb(date, urlObj.searchParams.get('refresh') === '1'));
  } catch (error) {
    console.error('Smart money LHB error:', error.message);
    sendJson(res, 502, { error:'龙虎榜数据暂时不可用，请稍后重试' });
  }
}

async function loadSmartMoneyLhbSeats(code, date, force = false) {
  const key = `${date}:${code}`;
  const payload = await loadCachedFundValue(smartMoneySeatsCache, key, SMART_MONEY_SEATS_CACHE_MS, async () => {
    const filter = `(TRADE_DATE='${date}')(SECURITY_CODE="${code}")`;
    const [buyResult, sellResult] = await Promise.allSettled([
      requestEastmoneyDatacenterJson({
        reportName:'RPT_BILLBOARD_DAILYDETAILSBUY',
        columns:'ALL',
        filter,
        pageNumber:'1',
        pageSize:'30',
        sortColumns:'BUY',
        sortTypes:'-1',
      }),
      requestEastmoneyDatacenterJson({
        reportName:'RPT_BILLBOARD_DAILYDETAILSSELL',
        columns:'ALL',
        filter,
        pageNumber:'1',
        pageSize:'30',
        sortColumns:'SELL',
        sortTypes:'-1',
      }),
    ]);
    if (buyResult.status === 'rejected' && sellResult.status === 'rejected') {
      throw new Error('LHB seats upstream is unavailable');
    }
    const seats = normalizeLhbSeatsPayload(
      buyResult.status === 'fulfilled' ? buyResult.value : null,
      sellResult.status === 'fulfilled' ? sellResult.value : null
    );
    return {
      code,
      tradeDate:date,
      ...seats,
      partial:buyResult.status === 'rejected' || sellResult.status === 'rejected',
      fetchedAt:Date.now(),
    };
  }, force);
  while (smartMoneySeatsCache.size > 120) smartMoneySeatsCache.delete(smartMoneySeatsCache.keys().next().value);
  return payload;
}

async function proxySmartMoneyLhbSeats(urlObj, res) {
  const code = String(urlObj.searchParams.get('code') || '').trim();
  const date = String(urlObj.searchParams.get('date') || '').trim();
  if (!/^\d{6}$/.test(code) || !isIsoDate(date)) {
    sendJson(res, 400, { error:'席位明细参数无效' }); return;
  }
  try {
    sendJson(res, 200, await loadSmartMoneyLhbSeats(code, date, urlObj.searchParams.get('refresh') === '1'));
  } catch (error) {
    console.error(`Smart money LHB seats error (${code} ${date}):`, error.message);
    sendJson(res, 502, { error:'营业部席位明细暂时不可用' });
  }
}

const MARGIN_SORT_COLUMNS = {
  netBuy:'RZJME',
  balance:'RZYE',
  buy:'RZMRE',
  shortBalance:'RQYE',
};

async function loadSmartMoneyMargin(sort = 'netBuy', force = false) {
  const sortColumn = MARGIN_SORT_COLUMNS[sort] || MARGIN_SORT_COLUMNS.netBuy;
  const payload = await loadCachedFundValue(smartMoneyMarginCache, sort, SMART_MONEY_MARGIN_CACHE_MS, async () => {
    const marketPromise = requestEastmoneyDatacenterJson({
      reportName:'RPT_RZRQ_LSHJ',
      columns:'ALL',
      pageNumber:'1',
      pageSize:'30',
      sortColumns:'DIM_DATE',
      sortTypes:'-1',
    });
    const probeDatePromise = requestEastmoneyDatacenterJson({
      reportName:'RPTA_WEB_RZRQ_GGMX',
      columns:'DATE',
      pageNumber:'1',
      pageSize:'1',
      sortColumns:'DATE',
      sortTypes:'-1',
    });
    const [marketResult, probeResult] = await Promise.allSettled([marketPromise, probeDatePromise]);
    const market = marketResult.status === 'fulfilled'
      ? normalizeMarginMarketPayload(marketResult.value)
      : { latestDate:'', latest:null, series:[] };
    const stockDate = (probeResult.status === 'fulfilled'
      ? String(probeResult.value?.result?.data?.[0]?.DATE || '').slice(0, 10)
      : '') || market.latestDate;

    let stocks = { tradeDate:stockDate, total:0, data:[] };
    let stocksFailed = false;
    try {
      const stockParams = {
        reportName:'RPTA_WEB_RZRQ_GGMX',
        columns:'ALL',
        pageNumber:'1',
        pageSize:'60',
        sortColumns:sortColumn,
        sortTypes:'-1',
      };
      if (isIsoDate(stockDate)) stockParams.filter = `(DATE='${stockDate}')`;
      stocks = normalizeMarginStocksPayload(await requestEastmoneyDatacenterJson(stockParams));
    } catch (error) {
      stocksFailed = true;
      console.error('Smart money margin stocks error:', error.message);
    }

    if (marketResult.status === 'rejected' && stocksFailed) {
      throw new Error('Margin trading upstream is unavailable');
    }

    return {
      sort,
      tradeDate:stocks.tradeDate || market.latestDate || '',
      market,
      stocks:stocks.data,
      partial:marketResult.status === 'rejected' || stocksFailed,
      unavailable:[
        marketResult.status === 'rejected' ? '两市两融趋势' : '',
        stocksFailed ? '个股两融排行' : '',
      ].filter(Boolean),
      fetchedAt:Date.now(),
    };
  }, force);
  while (smartMoneyMarginCache.size > 12) smartMoneyMarginCache.delete(smartMoneyMarginCache.keys().next().value);
  return payload;
}

async function proxySmartMoneyMargin(urlObj, res) {
  const sort = String(urlObj.searchParams.get('sort') || 'netBuy').trim();
  if (!MARGIN_SORT_COLUMNS[sort]) {
    sendJson(res, 400, { error:'两融排序参数无效' }); return;
  }
  try {
    sendJson(res, 200, await loadSmartMoneyMargin(sort, urlObj.searchParams.get('refresh') === '1'));
  } catch (error) {
    console.error('Smart money margin error:', error.message);
    sendJson(res, 502, { error:'融资融券数据暂时不可用，请稍后重试' });
  }
}

const UNLOCK_DAYS_OPTIONS = new Set([7, 30, 60, 90]);

async function loadSmartMoneyUnlock(days = 30, force = false) {
  const today = shanghaiDateKey();
  const endDate = shiftIsoDate(today, days);
  const key = `${today}:${days}`;
  const payload = await loadCachedFundValue(smartMoneyUnlockCache, key, SMART_MONEY_UNLOCK_CACHE_MS, async () => {
    const raw = await requestEastmoneyDatacenterJson({
      reportName:'RPT_LIFT_STAGE',
      columns:'ALL',
      filter:`(FREE_DATE>='${today}')(FREE_DATE<='${endDate}')`,
      pageNumber:'1',
      pageSize:'250',
      sortColumns:'FREE_DATE,LIFT_MARKET_CAP',
      sortTypes:'1,-1',
    });
    const normalized = normalizeUnlockPayload(raw, { todayKey:today });
    return {
      startDate:today,
      endDate,
      days,
      ...normalized,
      fetchedAt:Date.now(),
    };
  }, force);
  while (smartMoneyUnlockCache.size > 16) smartMoneyUnlockCache.delete(smartMoneyUnlockCache.keys().next().value);
  return payload;
}

async function proxySmartMoneyUnlock(urlObj, res) {
  const days = Number(urlObj.searchParams.get('days') || 30);
  if (!UNLOCK_DAYS_OPTIONS.has(days)) {
    sendJson(res, 400, { error:'解禁查询天数仅支持 7、30、60 或 90 天' }); return;
  }
  try {
    sendJson(res, 200, await loadSmartMoneyUnlock(days, urlObj.searchParams.get('refresh') === '1'));
  } catch (error) {
    console.error('Smart money unlock error:', error.message);
    sendJson(res, 502, { error:'限售解禁数据暂时不可用，请稍后重试' });
  }
}

async function loadNewsFlash(channel = 'all', force = false) {
  const def = NEWS_CHANNELS[channel] || NEWS_CHANNELS.all;
  const payload = await loadCachedFundValue(newsFlashCache, channel, NEWS_FLASH_CACHE_MS, async () => {
    const raw = await requestBuffer(
      `https://newsapi.eastmoney.com/kuaixun/v1/getlist_${def.code}_ajaxResult_80_1_.html`,
      { ...UPSTREAM_HEADERS, Referer:'https://kuaixun.eastmoney.com/' },
      { timeoutMs:9000, maxBytes:3 * 1024 * 1024 }
    );
    const items = parseNewsFlashPayload(raw.toString('utf-8'), { channel, limit:80 });
    if (!items.length) throw new Error('Empty news flash payload');
    return {
      channel,
      label:def.label,
      total:items.length,
      items,
      fetchedAt:Date.now(),
    };
  }, force);
  while (newsFlashCache.size > 10) newsFlashCache.delete(newsFlashCache.keys().next().value);
  return payload;
}

async function proxyNewsFlash(urlObj, res) {
  const channel = String(urlObj.searchParams.get('channel') || 'all').trim();
  if (!NEWS_CHANNELS[channel]) {
    sendJson(res, 400, { error:'快讯频道参数无效' }); return;
  }
  try {
    sendJson(res, 200, await loadNewsFlash(channel, urlObj.searchParams.get('refresh') === '1'));
  } catch (error) {
    console.error(`News flash error (${channel}):`, error.message);
    sendJson(res, 502, { items:[], error:'7×24 快讯暂时不可用，请稍后重试' });
  }
}

const CALENDAR_DAYS_OPTIONS = new Set([7, 14, 30, 60]);

async function loadFinancialCalendar(days = 30, force = false) {
  const today = shanghaiDateKey();
  const endDate = shiftIsoDate(today, days);
  const key = `${today}:${days}`;
  const payload = await loadCachedFundValue(financialCalendarCache, key, FINANCIAL_CALENDAR_CACHE_MS, async () => {
    const macroEvents = buildUpcomingMacroSchedule(today, days);
    const [earningsResult, dividendResult] = await Promise.allSettled([
      requestEastmoneyDatacenterJson({
        reportName:'RPT_PUBLIC_BS_APPOIN',
        columns:'ALL',
        filter:`(APPOINT_PUBLISH_DATE>='${today}')(APPOINT_PUBLISH_DATE<='${endDate}')`,
        pageNumber:'1',
        pageSize:'200',
        sortColumns:'APPOINT_PUBLISH_DATE',
        sortTypes:'1',
      }),
      requestEastmoneyDatacenterJson({
        reportName:'RPT_SHAREBONUS_DET',
        columns:'ALL',
        filter:`(EX_DIVIDEND_DATE>='${today}')(EX_DIVIDEND_DATE<='${endDate}')`,
        pageNumber:'1',
        pageSize:'200',
        sortColumns:'EX_DIVIDEND_DATE',
        sortTypes:'1',
      }),
    ]);

    const earnings = earningsResult.status === 'fulfilled'
      ? normalizeEarningsCalendarPayload(earningsResult.value)
      : [];
    const dividends = dividendResult.status === 'fulfilled'
      ? normalizeDividendCalendarPayload(dividendResult.value)
      : [];
    const unavailable = [
      earningsResult.status === 'rejected' ? '财报预约披露日历' : '',
      dividendResult.status === 'rejected' ? '分红除权除息日历' : '',
    ].filter(Boolean);

    return {
      startDate:today,
      endDate,
      days,
      macro:macroEvents,
      earnings,
      dividends,
      summary:{
        macroCount:macroEvents.length,
        earningsCount:earnings.length,
        dividendCount:dividends.length,
      },
      partial:unavailable.length > 0,
      unavailable,
      fetchedAt:Date.now(),
    };
  }, force);
  while (financialCalendarCache.size > 10) financialCalendarCache.delete(financialCalendarCache.keys().next().value);
  return payload;
}

async function proxyFinancialCalendar(urlObj, res) {
  const days = Number(urlObj.searchParams.get('days') || 30);
  if (!CALENDAR_DAYS_OPTIONS.has(days)) {
    sendJson(res, 400, { error:'日历范围仅支持未来 7、14、30 或 60 天' }); return;
  }
  try {
    sendJson(res, 200, await loadFinancialCalendar(days, urlObj.searchParams.get('refresh') === '1'));
  } catch (error) {
    console.error('Financial calendar error:', error.message);
    sendJson(res, 502, { error:'财经日历暂时不可用，请稍后重试' });
  }
}

async function fetchCapitalFlowRankings({ scope, type, market, period, direction, limit }) {
  const definition = FLOW_PERIODS[period];
  const fs = scope === 'board' ? BOARD_TYPES[type]?.fs : STOCK_FLOW_MARKETS[market];
  if (!definition || !fs) throw new Error('Invalid capital flow ranking parameters');
  try {
    const payload = await requestEastmoneyFlowJson('/api/qt/clist/get', {
      pn:'1', pz:String(limit), po:direction === 'out' ? '0' : '1', np:'1', fltt:'2', invt:'2',
      fid:definition.sortField, fs, fields:flowRankingFields(period),
    });
    const rows = payload.data.diff || [];
    const data = rows.map(row => normalizeFlowRankingRow(row, { period, scope })).filter(item =>
      item.code && item.name && (scope === 'board' || item.symbol)
    );
    if (!data.length) throw new Error('Empty capital flow ranking payload');
    return { scope, type:scope === 'board' ? type : undefined, market:scope === 'stock' ? market : undefined,
      period, direction, data, total:numberOrNull(payload.data.total) || data.length, source:'eastmoney', fetchedAt:Date.now() };
  } catch (error) {
    // 新浪只有板块级资金排行；个股资金排行没有对应接口，直接抛出原错误。
    if (scope === 'stock') throw error;
    const sinaType = SINA_FLOW_CATEGORIES[type];
    if (!sinaType) throw error;
    console.error(`Capital flow ranking Eastmoney failed (${type}: ${error.message}), falling back to Sina`);
    const text = await requestSinaBoardJson(
      '/quotes_service/api/json_v2.php/MoneyFlow.ssl_bkzj_bk?page=1&num=' + Math.min(limit, 100)
      + `&sort=netamount&asc=${direction === 'out' ? '1' : '0'}&fenlei=${sinaType}`
    );
    return sinaFlowRanking(JSON.parse(text), { scope, type, market, period, direction });
  }
}

async function proxyCapitalFlowRankings(urlObj, res) {
  const scope = urlObj.searchParams.get('scope') || 'stock';
  const type = urlObj.searchParams.get('type') || 'industry';
  const market = urlObj.searchParams.get('market') || 'all';
  const period = urlObj.searchParams.get('period') || 'today';
  const direction = urlObj.searchParams.get('direction') || 'in';
  const limit = Math.min(100, Math.max(5, Number(urlObj.searchParams.get('limit')) || 30));
  if (!['stock','board'].includes(scope) || !FLOW_PERIODS[period] || !['in','out'].includes(direction) ||
      (scope === 'board' && !BOARD_TYPES[type]) || (scope === 'stock' && !STOCK_FLOW_MARKETS[market])) {
    sendJson(res, 400, { data:[], error:'资金排行参数无效' }); return;
  }
  const key = [scope, type, market, period, direction, limit].join(':');
  try {
    const payload = await loadCachedFundValue(capitalFlowRankingCache, key, CAPITAL_FLOW_RANKING_CACHE_MS,
      () => fetchCapitalFlowRankings({ scope, type, market, period, direction, limit }),
      urlObj.searchParams.get('refresh') === '1');
    while (capitalFlowRankingCache.size > 240) capitalFlowRankingCache.delete(capitalFlowRankingCache.keys().next().value);
    sendJson(res, 200, payload);
  } catch (error) {
    console.error('Capital flow ranking error:', error.message);
    sendJson(res, 502, { data:[], error:'资金流向排行暂时不可用' });
  }
}

async function fetchCapitalFlowIntraday(secid) {
  const payload = await requestEastmoneyFlowJson('/api/qt/stock/fflow/kline/get', {
    secid, lmt:'0', klt:'1', fields1:'f1,f2,f3,f7', fields2:'f51,f52,f53,f54,f55,f56',
  });
  return { ...parseIntradayFlowPayload(payload), fetchedAt:Date.now() };
}

async function loadCapitalFlowIntraday(secid, force = false) {
  const value = await loadCachedFundValue(capitalFlowIntradayCache, secid, CAPITAL_FLOW_INTRADAY_CACHE_MS,
    () => fetchCapitalFlowIntraday(secid), force);
  while (capitalFlowIntradayCache.size > 500) capitalFlowIntradayCache.delete(capitalFlowIntradayCache.keys().next().value);
  return value;
}

async function fetchCapitalFlowHistory(secid) {
  const payload = await requestEastmoneyFlowJson('/api/qt/stock/fflow/daykline/get', {
    secid, lmt:'120', klt:'101', fields1:'f1,f2,f3,f7',
    fields2:'f51,f52,f53,f54,f55,f56,f57,f58,f59,f60,f61,f62,f63',
  }, { historical:true });
  const data = parseFundFlowHistoryPayload(payload);
  return { code:String(payload.data?.code || ''), name:String(payload.data?.name || ''), data,
    streak:consecutiveFlowDays(data), fetchedAt:Date.now() };
}

async function loadCapitalFlowHistory(secid, force = false) {
  return loadCachedFundValue(capitalFlowHistoryCache, secid, CAPITAL_FLOW_HISTORY_CACHE_MS,
    () => fundFlowHistoryRequestQueue.run(() => fetchCapitalFlowHistory(secid)), force);
}

async function proxyCapitalFlowMarket(urlObj, res) {
  const force = urlObj.searchParams.get('refresh') === '1';
  const markets = [
    { key:'sh', name:'沪市', secid:'1.000001' },
    { key:'sz', name:'深市', secid:'0.399001' },
  ];
  const settled = await Promise.all(markets.map(async market => {
    const [intraday, history] = await Promise.allSettled([
      loadCapitalFlowIntraday(market.secid, force), loadCapitalFlowHistory(market.secid, force),
    ]);
    return {
      ...market,
      intraday:intraday.status === 'fulfilled' ? intraday.value.data : [],
      history:history.status === 'fulfilled' ? history.value.data : [],
      stale:Boolean(intraday.value?.stale || history.value?.stale),
      unavailable:[intraday.status === 'rejected' ? 'intraday' : '', history.status === 'rejected' ? 'history' : ''].filter(Boolean),
    };
  }));
  if (settled.every(market => !market.intraday.length && !market.history.length)) {
    sendJson(res, 502, { markets:[], error:'大盘资金流向暂时不可用' }); return;
  }
  sendJson(res, 200, {
    markets:settled,
    combined:{
      name:'沪深两市',
      intraday:mergeFlowSeries(settled.map(market => market.intraday), 'time'),
      history:mergeFlowSeries(settled.map(market => market.history), 'date'),
    },
    partial:settled.some(market => market.unavailable.length), fetchedAt:Date.now(),
  });
}

function latestMarketFlowPoint(rows) {
  const points = Array.isArray(rows) ? rows : [];
  return points.length ? points[points.length - 1] : null;
}

function parseMarketTurnoverPayload(payload) {
  const rows = (payload?.data?.klines || []).map(line => {
    const fields = String(line).split(',');
    const time = String(fields[0] || '').trim();
    // f56 is volume and f57 is the bar turnover amount. The line starts at f51.
    const amount = numberOrNull(fields[6]);
    return time && amount != null ? { time, amount } : null;
  }).filter(Boolean);
  if (!rows.length) throw new Error('Market turnover intraday is empty');
  return rows;
}

async function fetchMarketTurnover(secid) {
  const payload = await requestEastmoneyFlowJson('/api/qt/stock/kline/get', {
    secid, klt:'1', fqt:'1', beg:'0', end:'20500101', lmt:'240',
    fields1:'f1,f2,f3,f4,f5,f6', fields2:'f51,f52,f53,f54,f55,f56,f57',
  });
  return parseMarketTurnoverPayload(payload);
}

async function loadMarketOverviewCurves(force = false, turnoverSecids = ['1.000001', '0.399106'], flowSecids = ['1.000001', '0.399001']) {
  const [turnoverResult, flowResult] = await Promise.allSettled([
    Promise.all(turnoverSecids.map(secid => fetchMarketTurnover(secid))),
    Promise.all(flowSecids.map(secid => loadCapitalFlowIntraday(secid, force).then(value => value.data))),
  ]);
  const unavailable = [];
  let turnover = [];
  if (turnoverResult.status === 'fulfilled') {
    const byTime = new Map();
    turnoverResult.value.flat().forEach(point => byTime.set(point.time, (byTime.get(point.time) || 0) + point.amount));
    let running = 0;
    turnover = [...byTime.entries()].sort(([left], [right]) => left.localeCompare(right)).map(([time, amount]) => {
      running += amount;
      return { time, value:running };
    });
  } else unavailable.push('成交额曲线');
  let mainNet = [];
  if (flowResult.status === 'fulfilled') {
    mainNet = mergeFlowSeries(flowResult.value, 'time')
      .filter(point => Number.isFinite(Number(point.mainNet)))
      .map(point => ({ time:point.time, value:Number(point.mainNet) }));
  } else unavailable.push('主力流入曲线');
  return { curves:{ turnover, mainNet }, unavailable };
}

// 涨跌家数改用指数行情自带的聚合字段（f113 涨 / f114 跌 / f115 平）。
// 之前按 clist 翻页统计全市场需要约 60 次请求，正好卡在 push2 的每 IP 限流阈值上，
// 会被中途断开而给出偏低的数字；指数字段是上游算好的全市场聚合，只需每个市场 1 次请求。
const MAINLAND_BREADTH_SOURCES = Object.freeze([
  { key:'sh', name:'沪市', secid:'1.000001', label:'上证指数' },
  // 深证综指覆盖深市主板和创业板；不要换成深证成指 399001（只有成分股）。
  { key:'sz', name:'深市', secid:'0.399106', label:'深证综指' },
  // 北交所不计入合计：口径以沪深两市为准，取不到时由调用方标注。
  { key:'bj', name:'北交所', secid:'0.899050', label:'北证50' },
]);

async function fetchMarketIndexBreadth(source) {
  const payload = await requestEastmoneyFlowJson('/api/qt/stock/get', {
    secid:source.secid,
    fields:'f57,f58,f47,f48,f113,f114,f115,f116,f117',
  });
  const raw = payload?.data || {};
  const breadth = {
    rising:numberOrNull(raw.f113), falling:numberOrNull(raw.f114), flat:numberOrNull(raw.f115),
  };
  // 指数字段有效时三家之和应接近该市场上市公司总数；全为 0 说明该条目不提供统计。
  const total = (breadth.rising || 0) + (breadth.falling || 0) + (breadth.flat || 0);
  return {
    ...source, breadth, covered:total > 0,
    trading:{
      volume:numberOrNull(raw.f47), amount:numberOrNull(raw.f48),
      totalMarketCap:numberOrNull(raw.f116), floatMarketCap:numberOrNull(raw.f117),
    },
  };
}

async function fetchMainlandMarketBreadth() {
  const results = await Promise.all(MAINLAND_BREADTH_SOURCES.map(async source => {
    try {
      return await fetchMarketIndexBreadth(source);
    } catch (error) {
      console.error(`Market breadth error (${source.name}): ${error.message}`);
      return { ...source, breadth:null, covered:false, trading:null, unavailable:true };
    }
  }));
  const covered = results.filter(item => item.covered);
  if (!covered.length) throw new Error('No market index exposes breadth fields');
  const sumField = (key) => covered.reduce((total, item) => total + (Number(item.breadth[key]) || 0), 0);
  const sumTrading = (key) => covered.reduce((total, item) => total + (Number(item.trading?.[key]) || 0), 0);
  const missing = results.filter(item => !item.covered).map(item => item.name);
  return {
    rising:sumField('rising'), falling:sumField('falling'), flat:sumField('flat'),
    markets:results.map(({ key, name, covered:hasData }) => ({ key, name, covered:hasData })),
    missing, partial:missing.length > 0, fetchedAt:Date.now(),
    trading:{
      volume:sumTrading('volume'), amount:sumTrading('amount'),
      totalMarketCap:sumTrading('totalMarketCap'), floatMarketCap:sumTrading('floatMarketCap'),
    },
  };
}

async function loadMainlandMarketBreadth(force = false) {
  return loadCachedFundValue(
    marketBreadthCache, 'mainland', MARKET_OVERVIEW_CACHE_MS,
    fetchMainlandMarketBreadth, force,
  );
}

async function fetchMainlandMarketOverview(code, force = false, aggregate = true, includeCurves = true, includeDetails = true) {
  // 上证“大盘全景”统一覆盖沪市、深市、创业板、科创板和北交所 A 股。
  if (code === '000001' && aggregate) {
    // 上海综合指数覆盖沪市；深证综指覆盖深市主板和创业板。
    // 不要使用深证成指（399001）：它只有成分股，f113/f114 会漏掉大部分深市股票。
    const [parts, pools, marketBreadth] = await Promise.all([
      Promise.all(MAINLAND_MARKET_BREADTH_CODES.map((item, index) =>
        fetchMainlandMarketOverview(item, force, false, false, index === 0)
      )),
      loadLimitPools(force).catch(() => null),
      loadMainlandMarketBreadth(force).catch(error => {
        console.error(`Mainland market breadth error (${error.message})`);
        return null;
      }),
    ]);
    const curvesResult = includeCurves
      ? await loadMarketOverviewCurves(force)
      : { curves:{ turnover:[], mainNet:[] }, unavailable:[] };
    const sum = (path) => parts.reduce((total, item) => total + (Number(path(item)) || 0), 0);
    const flows = parts[0].funds?.markets || [];
    const combined = parts[0].funds?.combined || {};
    const fallbackBreadth = {
      rising:sum(item => item.breadth.rising), falling:sum(item => item.breadth.falling),
      flat:sum(item => item.breadth.flat),
    };
    // 北交所按约定不计入合计口径；沪市或深市缺失时把缺失市场直接写进提示。
    const breadthMissing = marketBreadth
      ? (marketBreadth.missing || []).filter(name => name === '沪市' || name === '深市')
      : [];
    return {
      ...parts[0], code:'000001', name:'沪深两市主要市场合计',
      breadth:{ ...(marketBreadth || fallbackBreadth), limitUp:pools?.limitUp?.total ?? sum(item => item.breadth.limitUp), limitDown:pools?.limitDown?.total ?? sum(item => item.breadth.limitDown) },
      trading:marketBreadth?.trading || { volume:sum(item => item.trading.volume), amount:sum(item => item.trading.amount), totalMarketCap:sum(item => item.trading.totalMarketCap), floatMarketCap:sum(item => item.trading.floatMarketCap) },
      funds:{ combined, markets:flows },
      curves:curvesResult.curves,
      unavailable:[...new Set([
        ...parts.flatMap(item => item.unavailable || []),
        marketBreadth ? '' : '沪深涨跌家数',
        ...breadthMissing.map(name => `${name}涨跌家数`),
        ...(curvesResult.unavailable || []),
      ].filter(Boolean))],
      partial:parts.some(item => item.partial) || !marketBreadth || Boolean(marketBreadth?.partial) || Boolean(curvesResult.unavailable?.length),
      stale:parts.some(item => item.stale) || Boolean(marketBreadth?.stale), fetchedAt:Date.now(),
      includedMarkets:['沪市（含科创板）','深市（含创业板）'],
    };
  }
  const definition = MAINLAND_MARKET_INDEXES[code];
  if (!definition) throw new Error('Unsupported mainland market index');
  const quote = await requestEastmoneyFlowJson('/api/qt/stock/get', {
    secid:definition.secid,
    fields:'f43,f44,f45,f46,f47,f48,f57,f58,f60,f106,f107,f113,f114,f115,f116,f117,f124',
  });
  const raw = quote.data || {};
  const flowMarkets = [
    { key:'sh', name:'沪市', secid:'1.000001' },
    { key:'sz', name:'深市', secid:'0.399001' },
  ];
  const [flowResult, boardResult] = includeDetails
    ? await Promise.allSettled([
      Promise.all(flowMarkets.map(async market => ({
        ...market,
        flow:latestMarketFlowPoint((await loadCapitalFlowIntraday(market.secid, force)).data),
      }))),
      loadBoardList('industry', force),
    ])
    : [{ status:'fulfilled', value:[] }, { status:'fulfilled', value:{ data:[] } }];
  const flows = flowResult.status === 'fulfilled' ? flowResult.value : [];
  const combinedFlow = flows.reduce((total, market) => {
    const flow = market.flow || {};
    for (const key of ['mainNet','smallNet','mediumNet','largeNet','superLargeNet']) {
      const value = numberOrNull(flow[key]);
      if (value != null) total[key] = (total[key] || 0) + value;
    }
    return total;
  }, {});
  const boardRows = boardResult.status === 'fulfilled' ? boardResult.value.data : [];
  const comparableBoards = boardRows.filter(item => Number.isFinite(item.pct));
  const flowBoards = boardRows.filter(item => Number.isFinite(item.mainNetInflow));
  const curvesResult = includeCurves
    ? await loadMarketOverviewCurves(force, [definition.secid], [definition.secid]).catch(error => {
      console.error(`Market curves error (${code}):`, error.message);
      return { curves:{ turnover:[], mainNet:[] }, unavailable:['成交额曲线','主力流入曲线'] };
    })
    : { curves:{ turnover:[], mainNet:[] }, unavailable:[] };
  return {
    code, name:String(raw.f58 || definition.name),
    breadth:{
      rising:numberOrNull(raw.f113), falling:numberOrNull(raw.f114), flat:numberOrNull(raw.f115),
      limitUp:numberOrNull(raw.f106), limitDown:numberOrNull(raw.f107),
    },
    trading:{
      volume:numberOrNull(raw.f47), amount:numberOrNull(raw.f48),
      totalMarketCap:numberOrNull(raw.f116), floatMarketCap:numberOrNull(raw.f117),
    },
    funds:{
      combined:Object.keys(combinedFlow).length ? combinedFlow : null,
      markets:flows.map(market => ({ key:market.key, name:market.name, ...(market.flow || {}) })),
    },
    curves:curvesResult.curves,
    sectors:{
      rising:[...comparableBoards].sort((left, right) => right.pct - left.pct).slice(0, 3),
      falling:[...comparableBoards].sort((left, right) => left.pct - right.pct).slice(0, 3),
      inflow:[...flowBoards].sort((left, right) => right.mainNetInflow - left.mainNetInflow).slice(0, 3),
      outflow:[...flowBoards].sort((left, right) => left.mainNetInflow - right.mainNetInflow).slice(0, 3),
    },
    unavailable:[
      flowResult.status === 'rejected' ? '沪深资金流向' : '',
      boardResult.status === 'rejected' ? '行业强弱与行业资金' : '',
      ...(curvesResult.unavailable || []),
    ].filter(Boolean),
    partial:flowResult.status === 'rejected' || boardResult.status === 'rejected' || Boolean(curvesResult.unavailable?.length),
    fetchedAt:Date.now(),
  };
}

async function proxyMainlandMarketOverview(urlObj, res) {
  const code = String(urlObj.searchParams.get('code') || '');
  if (!MAINLAND_MARKET_INDEXES[code]) {
    sendJson(res, 400, { error:'仅支持沪深主要指数的市场总览' }); return;
  }
  const force = urlObj.searchParams.get('refresh') === '1';
  try {
    const payload = await loadCachedFundValue(
      marketOverviewCache, code, MARKET_OVERVIEW_CACHE_MS,
      () => fetchMainlandMarketOverview(code, force, true, false),
      force,
      { staleWhileRevalidateMs: MARKET_OVERVIEW_STALE_MS }
    );
    while (marketOverviewCache.size > 10) marketOverviewCache.delete(marketOverviewCache.keys().next().value);
    sendJson(res, 200, payload);
  } catch (error) {
    console.error(`Mainland market overview error (${code}):`, error.message);
    sendJson(res, 502, { error:'大盘总览暂时不可用' });
  }
}

async function proxyMarketOverviewCurves(urlObj, res) {
  const code = String(urlObj.searchParams.get('code') || '');
  if (!MAINLAND_MARKET_INDEXES[code]) {
    sendJson(res, 400, { error:'仅支持沪深主要指数的市场总览' }); return;
  }
  const force = urlObj.searchParams.get('refresh') === '1';
  try {
    const payload = await loadCachedFundValue(
      marketOverviewCurvesCache, code, MARKET_OVERVIEW_CURVES_CACHE_MS,
      async () => {
        if (code === '000001') return loadMarketOverviewCurves(force);
        const definition = MAINLAND_MARKET_INDEXES[code];
        return loadMarketOverviewCurves(force, [definition.secid], [definition.secid]);
      },
      force,
      { staleWhileRevalidateMs: MARKET_OVERVIEW_STALE_MS }
    );
    sendJson(res, 200, { ...payload, fetchedAt:Date.now() });
  } catch (error) {
    console.error(`Market overview curves error (${code}):`, error.message);
    sendJson(res, 502, { curves:{ turnover:[], mainNet:[] }, unavailable:['成交额曲线','主力流入曲线'], error:'市场曲线暂时不可用' });
  }
}

async function proxyCapitalFlowHistory(urlObj, res) {
  const kind = urlObj.searchParams.get('kind') || 'stock';
  const code = urlObj.searchParams.get('code') || '';
  const secid = capitalFlowSecId(kind, code);
  if (!secid) { sendJson(res, 400, { data:[], error:'资金历史参数无效' }); return; }
  try {
    if (kind === 'stock') {
      const result = await loadFundFlowHistoryResult(code, { forceHistoryRefresh:urlObj.searchParams.get('refresh') === '1' });
      sendJson(res, 200, { ...result, streak:consecutiveFlowDays(result.data), fetchedAt:Date.now() });
      return;
    }
    const result = await boardFundFlowHistoryLoader.load(`board:${code}`, {
      force:urlObj.searchParams.get('refresh') === '1',
    });
    sendJson(res, 200, { ...result, code, streak:consecutiveFlowDays(result.data), fetchedAt:Date.now() });
  } catch (error) {
    console.error(`Capital flow history error (${kind}:${code}):`, error.message);
    sendJson(res, 502, { data:[], error:'资金历史暂时不可用' });
  }
}

async function proxyCapitalFlowIntraday(urlObj, res) {
  const kind = urlObj.searchParams.get('kind') || 'stock';
  const code = urlObj.searchParams.get('code') || '';
  const secid = capitalFlowSecId(kind, code);
  if (!secid) { sendJson(res, 400, { data:[], error:'日内资金参数无效' }); return; }
  try {
    sendJson(res, 200, await loadCapitalFlowIntraday(secid, urlObj.searchParams.get('refresh') === '1'));
  } catch (error) {
    console.error(`Capital flow intraday error (${kind}:${code}):`, error.message);
    sendJson(res, 502, { data:[], error:'日内资金流向暂时不可用' });
  }
}

async function requestSinaText(url) {
  const buffer = await requestBuffer(url, {
    ...UPSTREAM_HEADERS,
    Referer:'https://finance.sina.com.cn/',
    Accept:'text/plain,*/*;q=0.8',
  }, { timeoutMs:9000 });
  if (buffer.length > 2 * 1024 * 1024) throw new Error('Sina payload is too large');
  return gbkDecode(buffer);
}

async function loadDerivativesQuotes(force = false) {
  const cachedAt = Math.max(0, ...[...derivativesQuoteCache.values()].map(item => Number(item.cachedAt) || 0));
  if (!force && derivativesQuoteCache.size && Date.now() - cachedAt < DERIVATIVES_QUOTE_CACHE_MS) {
    const cffex = ['IF','IH','IC','IM'].map(code => derivativesQuoteCache.get(`cffex:${code}`)?.value).filter(Boolean);
    const us = ['ES','NQ','YM'].map(code => derivativesQuoteCache.get(`us:${code}`)?.value).filter(Boolean);
    const partial = cffex.length < 4 || us.length < 3 || [...derivativesQuoteCache.values()].some(item =>
      Date.now() - (Number(item.cachedAt) || 0) >= DERIVATIVES_QUOTE_CACHE_MS
    );
    return {
      cffex, us, fetchedAt:cachedAt, partial,
    };
  }
  if (derivativesQuoteRefreshPromise) return derivativesQuoteRefreshPromise;
  derivativesQuoteRefreshPromise = (async () => {
    const cffexRequests = Object.entries(CFFEX_NODES).map(async ([code, node]) => {
      const query = new URLSearchParams({ page:'1', num:'10', sort:'position', asc:'0', node, base:'futures' });
      const buffer = await requestBuffer(
        `https://vip.stock.finance.sina.com.cn/quotes_service/api/json_v2.php/Market_Center.getHQFuturesData?${query}`,
        { ...UPSTREAM_HEADERS, Referer:'https://vip.stock.finance.sina.com.cn/' },
        { timeoutMs:9000 }
      );
      if (buffer.length > 1024 * 1024) throw new Error('CFFEX quote payload is too large');
      const rows = JSON.parse(buffer.toString('utf-8'));
      return { code, row:Array.isArray(rows) ? rows.find(item => item.symbol === `${code}0`) || rows[0] : null };
    });
    const [spotsResult, usResult, ...cffexResults] = await Promise.allSettled([
      requestSinaText(`https://hq.sinajs.cn/list=${Object.values(CFFEX_PRODUCTS).map(item => item.spotSymbol).join(',')}`),
      requestSinaText('https://hq.sinajs.cn/list=hf_ES,hf_NQ,hf_YM'),
      ...cffexRequests,
    ]);
    const spots = spotsResult.status === 'fulfilled' ? parseSinaSpotIndexes(spotsResult.value) : {};
    let freshCount = 0;
    cffexResults.forEach(result => {
      if (result.status !== 'fulfilled') return;
      const value = normalizeCffexFuture(result.value.row, spots[result.value.code]);
      if (!value) return;
      derivativesQuoteCache.set(`cffex:${value.code}`, { value, cachedAt:Date.now() });
      freshCount += 1;
    });
    if (usResult.status === 'fulfilled') {
      parseSinaGlobalFutures(usResult.value).forEach(value => {
        derivativesQuoteCache.set(`us:${value.code}`, { value, cachedAt:Date.now() });
        freshCount += 1;
      });
    }
    const cffex = ['IF','IH','IC','IM'].map(code => derivativesQuoteCache.get(`cffex:${code}`)?.value).filter(Boolean);
    const us = ['ES','NQ','YM'].map(code => derivativesQuoteCache.get(`us:${code}`)?.value).filter(Boolean);
    if (!cffex.length && !us.length) throw new Error('Derivative quotes are unavailable');
    return {
      cffex, us, fetchedAt:Date.now(),
      partial:freshCount < 7 || spotsResult.status === 'rejected',
    };
  })();
  try { return await derivativesQuoteRefreshPromise; }
  finally { derivativesQuoteRefreshPromise = null; }
}

async function loadDerivativesNews(force = false) {
  return loadCachedFundValue(derivativesNewsCache, 'overview', DERIVATIVES_NEWS_CACHE_MS, async () => {
    const [futuresResult, usResult] = await Promise.allSettled([
      requestBuffer('https://qhweb.eastmoney.com/kuaixunc/page?timestamp=0', {
        ...UPSTREAM_HEADERS, Referer:'https://qhweb.eastmoney.com/kuaixun',
      }, { timeoutMs:10000 }),
      requestBuffer('https://newsapi.eastmoney.com/kuaixun/v1/getlist_105_ajaxResult_100_1_.html', {
        ...UPSTREAM_HEADERS, Referer:'https://kuaixun.eastmoney.com/',
      }, { timeoutMs:10000 }),
    ]);
    const futures = futuresResult.status === 'fulfilled' && futuresResult.value.length <= 2 * 1024 * 1024
      ? parseFuturesFlashHtml(futuresResult.value.toString('utf-8'), 14) : [];
    const us = usResult.status === 'fulfilled' && usResult.value.length <= 3 * 1024 * 1024
      ? parseEastmoneyFastNews(usResult.value.toString('utf-8'), { limit:14, keywords:US_NEWS_KEYWORDS }) : [];
    if (!futures.length && !us.length) throw new Error('Derivative news is unavailable');
    return { futures, us, fetchedAt:Date.now(), partial:!futures.length || !us.length };
  }, force);
}

const EASTMONEY_PRECIOUS_METAL_STOCK_FIELDS = 'f43,f44,f45,f46,f47,f57,f58,f60,f86,f124';

async function loadEastmoneyPreciousMetalStockQuotes() {
  const results = await Promise.allSettled(EASTMONEY_PRECIOUS_METAL_SECIDS.map(secid =>
    requestBuffer(
      `https://push2delay.eastmoney.com/api/qt/stock/get?secid=${encodeURIComponent(secid)}&fltt=2&fields=${EASTMONEY_PRECIOUS_METAL_STOCK_FIELDS}`,
      { ...UPSTREAM_HEADERS, Referer:'https://quote.eastmoney.com/' },
      { timeoutMs:8000, maxBytes:64 * 1024 }
    ).then(buffer => parseEastmoneyPreciousMetalStockQuote(JSON.parse(buffer.toString('utf-8')), secid))
  ));
  const quotes = [];
  const macro = [];
  results.forEach((result, index) => {
    if (result.status !== 'fulfilled') {
      console.error(`Precious metal delay fallback error (${EASTMONEY_PRECIOUS_METAL_SECIDS[index]}):`, result.reason?.message);
      return;
    }
    const quote = result.value;
    if (!quote) return;
    if (PRECIOUS_METAL_MACRO.some(item => item.id === quote.id)) macro.push(quote);
    else quotes.push(quote);
  });
  return { quotes, macro };
}

async function loadPreciousMetalFallbackQuotes() {
  const tencentSymbols = [
    ...PRECIOUS_METAL_INSTRUMENTS.filter(item => item.kind === 'global').map(item => item.symbol),
    'whUSDCNY',
  ].join(',');
  const eastmoneyUrl = `https://push2.eastmoney.com/api/qt/ulist.np/get?fltt=2&secids=${EASTMONEY_PRECIOUS_METAL_SECIDS.join(',')}&fields=f2,f3,f4,f5,f6,f12,f13,f14,f15,f16,f17,f18,f124`;
  const [tencentResult, eastmoneyResult] = await Promise.allSettled([
    requestBuffer(`https://qt.gtimg.cn/q=${tencentSymbols}`, UPSTREAM_HEADERS, { timeoutMs:8000, maxBytes:2 * 1024 * 1024 })
      .then(buffer => {
        const text = gbkDecode(buffer);
        const globalQuotes = parseTencentPreciousMetalQuotes(text);
        const usdCny = parseTencentUsdCnyQuote(text);
        return { quotes:globalQuotes.quotes, macro:[...globalQuotes.macro, ...(usdCny ? [usdCny] : [])] };
      }),
    requestBuffer(eastmoneyUrl, { ...UPSTREAM_HEADERS, Referer:'https://quote.eastmoney.com/' }, { timeoutMs:8000, maxBytes:1024 * 1024 })
      .then(buffer => parseEastmoneyPreciousMetalQuotes(JSON.parse(buffer.toString('utf-8')))),
  ]);
  const settled = (result, label) => {
    if (result.status === 'fulfilled') return result.value;
    console.error(`Precious metal fallback error (${label}):`, result.reason?.message);
    return { quotes:[], macro:[] };
  };
  const tencent = settled(tencentResult, 'Tencent');
  let eastmoney = settled(eastmoneyResult, 'Eastmoney');
  if (eastmoney.quotes.length + eastmoney.macro.length < EASTMONEY_PRECIOUS_METAL_SECIDS.length) {
    const delayed = await loadEastmoneyPreciousMetalStockQuotes();
    const existingIds = new Set([...eastmoney.quotes, ...eastmoney.macro].map(item => item.id));
    eastmoney = {
      quotes:[...eastmoney.quotes, ...delayed.quotes.filter(item => !existingIds.has(item.id))],
      macro:[...eastmoney.macro, ...delayed.macro.filter(item => !existingIds.has(item.id))],
    };
  }
  const usedSources = [];
  if (tencent.quotes.length || tencent.macro.length) usedSources.push('腾讯财经');
  if (eastmoney.quotes.length || eastmoney.macro.length) usedSources.push('东方财富');
  const quotesById = new Map([...tencent.quotes, ...eastmoney.quotes].map(item => [item.id, item]));
  const macroById = new Map([...tencent.macro, ...eastmoney.macro].map(item => [item.id, item]));
  return {
    quotes:PRECIOUS_METAL_INSTRUMENTS.map(item => quotesById.get(item.id)).filter(Boolean),
    macro:PRECIOUS_METAL_MACRO.map(item => macroById.get(item.id)).filter(Boolean),
    source:usedSources.length ? `${usedSources.join(' / ')}（兜底）` : '',
  };
}

function mergeLastGoodPreciousMetalQuotes(quotes, macro) {
  if (!lastGoodPreciousMetalQuotes) return { quotes, macro, usedSnapshot:false };
  const quotesById = new Map(quotes.map(item => [item.id, item]));
  const macroById = new Map(macro.map(item => [item.id, item]));
  let usedSnapshot = false;
  lastGoodPreciousMetalQuotes.quotes.forEach(item => {
    if (!quotesById.has(item.id)) { quotesById.set(item.id, item); usedSnapshot = true; }
  });
  lastGoodPreciousMetalQuotes.macro.forEach(item => {
    if (!macroById.has(item.id)) { macroById.set(item.id, item); usedSnapshot = true; }
  });
  const mergedQuotes = PRECIOUS_METAL_INSTRUMENTS.map(item => quotesById.get(item.id)).filter(Boolean);
  const mergedMacro = PRECIOUS_METAL_MACRO.map(item => macroById.get(item.id)).filter(Boolean);
  lastGoodPreciousMetalQuotes = { quotes:mergedQuotes, macro:mergedMacro };
  return { quotes:mergedQuotes, macro:mergedMacro, usedSnapshot };
}

async function loadPreciousMetalQuotes(force = false) {
  return loadCachedFundValue(preciousMetalQuoteCache, 'overview', PRECIOUS_METAL_QUOTE_CACHE_MS, async () => {
    const symbols = [...PRECIOUS_METAL_INSTRUMENTS, ...PRECIOUS_METAL_MACRO].map(item => item.symbol).join(',');
    let parsed;
    let source = '新浪财经';
    if (Date.now() < sinaPreciousMetalBlockedUntil) {
      parsed = await loadPreciousMetalFallbackQuotes();
      source = parsed.source;
    } else {
      try {
        parsed = parsePreciousMetalQuotes(await requestSinaText(`https://hq.sinajs.cn/list=${symbols}`));
        if (!parsed.quotes.length) throw new Error('Sina precious metal payload is empty');
        sinaPreciousMetalBlockedUntil = 0;
      } catch (error) {
        console.error('Sina precious metal quote error, using fallback sources:', error.message);
        sinaPreciousMetalBlockedUntil = Date.now() + SINA_PRECIOUS_METAL_COOLDOWN_MS;
        parsed = await loadPreciousMetalFallbackQuotes();
        source = parsed.source;
      }
    }
    if (!parsed.quotes.length) throw new Error('Precious metal quotes are unavailable');
    const merged = mergeLastGoodPreciousMetalQuotes(parsed.quotes, parsed.macro);
    const quotes = merged.quotes;
    const macro = merged.macro;
    if (!lastGoodPreciousMetalQuotes) lastGoodPreciousMetalQuotes = { quotes, macro };
    return {
      quotes, macro, analytics:computePreciousMetalAnalytics(quotes, macro),
      fetchedAt:Date.now(), partial:quotes.length < PRECIOUS_METAL_INSTRUMENTS.length || macro.length < PRECIOUS_METAL_MACRO.length,
      stale:merged.usedSnapshot,
      source,
    };
  }, force);
}

async function proxyPreciousMetals(urlObj, res) {
  try {
    const payload = await loadPreciousMetalQuotes(urlObj.searchParams.get('refresh') === '1');
    sendJson(res, 200, { ...payload, sources:{ quotes:payload.source || '新浪财经公开行情' } });
  } catch (error) {
    console.error('Precious metals error:', error.message);
    sendJson(res, 502, { quotes:[], macro:[], error:'贵金属行情暂时不可用' });
  }
}

async function proxyPreciousMetalHistory(urlObj, res) {
  const request = preciousMetalHistoryRequest(urlObj.searchParams.get('id'), urlObj.searchParams.get('range'));
  if (!request) { sendJson(res, 400, { points:[], error:'贵金属历史参数无效' }); return; }
  const intraday = request.range === 'intraday';
  const cacheKey = `${request.definition.id}:${intraday ? 'intraday' : 'daily'}`;
  try {
    const payload = await loadCachedFundValue(preciousMetalHistoryCache, cacheKey,
      intraday ? PRECIOUS_METAL_INTRADAY_CACHE_MS : PRECIOUS_METAL_DAILY_CACHE_MS, async () => {
        const buffer = await requestBuffer(request.url, {
          ...UPSTREAM_HEADERS, Referer:'https://finance.sina.com.cn/', Accept:'text/plain,*/*;q=0.8',
        }, { timeoutMs:10000 });
        if (buffer.length > 4 * 1024 * 1024) throw new Error('Precious metal history payload is too large');
        const text = buffer.toString('utf-8');
        if (intraday) {
          const minute = parsePreciousMetalMinute(text, request.definition.kind);
          if (!minute.points.length) throw new Error('Precious metal intraday data is empty');
          return { ...minute, fetchedAt:Date.now() };
        }
        const points = parsePreciousMetalDaily(text, 780);
        if (!points.length) throw new Error('Precious metal daily data is empty');
        return { points, fetchedAt:Date.now() };
      });
    const points = intraday ? payload.points : payload.points.slice(-request.limit);
    sendJson(res, 200, {
      id:request.definition.id, name:request.definition.name, unit:request.definition.unit, range:request.range,
      points, prevClose:payload.prevClose ?? null, date:payload.date || '', fetchedAt:payload.fetchedAt, stale:Boolean(payload.stale),
    });
  } catch (error) {
    console.error(`Precious metal history error (${request.definition.id}:${request.range}):`, error.message);
    sendJson(res, 502, { points:[], error:'贵金属走势暂时不可用' });
  }
}

async function proxyDerivativesOverview(urlObj, res) {
  const force = urlObj.searchParams.get('refresh') === '1';
  const [quotesResult, newsResult] = await Promise.allSettled([
    loadDerivativesQuotes(force), loadDerivativesNews(force),
  ]);
  if (quotesResult.status === 'rejected' && newsResult.status === 'rejected') {
    console.error('Derivatives overview error:', quotesResult.reason?.message, newsResult.reason?.message);
    sendJson(res, 502, { cffex:[], us:[], futuresNews:[], usNews:[], error:'期指与夜盘数据暂时不可用' });
    return;
  }
  const quotes = quotesResult.status === 'fulfilled' ? quotesResult.value : { cffex:[], us:[], partial:true };
  const news = newsResult.status === 'fulfilled' ? newsResult.value : { futures:[], us:[], partial:true };
  sendJson(res, 200, {
    cffex:quotes.cffex, us:quotes.us,
    futuresNews:news.futures, usNews:news.us,
    partial:Boolean(quotes.partial || news.partial || quotesResult.status === 'rejected' || newsResult.status === 'rejected'),
    fetchedAt:Math.max(Number(quotes.fetchedAt) || 0, Number(news.fetchedAt) || 0, Date.now()),
    sources:{ quotes:'新浪财经公开行情', news:'东方财富期货快讯 / 全球股市快讯' },
  });
}

function parseTencentIndexes(buffer) {
  const text = gbkDecode(buffer);
  return GLOBAL_TENCENT_INDEXES.map(([symbol, code]) => {
    const match = text.match(new RegExp(`v_${symbol}="([^"]*)"`));
    if (!match) return null;
    const fields = match[1].split('~');
    if (symbol.startsWith('gz')) {
      const [price, change, pct] = fields.slice(3, 6).map(indexQuoteNumber);
      if (!(price > 0) || change == null || pct == null || !fields[2]) return null;
      return {
        code, price, prevClose:price - change, open:null, change, pct,
        high:null, low:null, updated:fields[2] || '',
      };
    }
    return {
      code,
      price: Number(fields[3]), prevClose: Number(fields[4]), open: Number(fields[5]),
      change: Number(fields[31]), pct: Number(fields[32]),
      high: Number(fields[33]), low: Number(fields[34]), updated: fields[30] || '',
    };
  }).filter(Boolean);
}

function indexQuoteNumber(value) {
  return value?.trim() && Number.isFinite(Number(value)) ? Number(value) : null;
}

function parseSinaIndexes(buffer) {
  const text = gbkDecode(buffer);
  return GLOBAL_SINA_INDEXES.map(([symbol, code]) => {
    const match = text.match(new RegExp(`hq_str_${symbol}="([^"]*)"`));
    if (!match || !match[1]) return null;
    const fields = match[1].split(',');
    const [price, change, pct] = fields.slice(1, 4).map(indexQuoteNumber);
    if (!(price > 0) || change == null || pct == null) return null;
    const prevClose = indexQuoteNumber(fields[9]);
    return {
      code, price, change, pct,
      prevClose: prevClose ?? price - change,
      open: indexQuoteNumber(fields[8]), high: indexQuoteNumber(fields[10]), low: indexQuoteNumber(fields[11]),
      updated: fields[6] && fields[7] ? `${fields[6]} ${fields[7]}` : '',
    };
  }).filter(Boolean);
}

function composeGlobalMarketSnapshot(tencentData, sinaData) {
  const freshData = new Map(tencentData.map(item => [item.code, item]));
  for (const item of sinaData) {
    const tencent = freshData.get(item.code);
    // Sina supplies the session range. Use Tencent if Sina missed a session.
    if (!tencent || item.updated.slice(0, 10) >= tencent.updated.slice(0, 10)) freshData.set(item.code, item);
  }
  if (!freshData.size) throw new Error('Global market data unavailable');
  freshData.forEach((item, code) => globalMarketCache.set(code, item));
  const codeOrder = [...new Set([...GLOBAL_TENCENT_INDEXES, ...GLOBAL_SINA_INDEXES].map(([, code]) => code))];
  const data = codeOrder.map(code => globalMarketCache.get(code)).filter(Boolean);
  globalMarketSnapshot = {
    data,
    fetchedAt: Date.now(),
    partial: freshData.size < codeOrder.length,
  };
  return globalMarketSnapshot;
}

function refreshGlobalMarkets() {
  if (globalMarketRefreshPromise) return globalMarketRefreshPromise;

  const task = (async () => {
    const tencentSymbols = GLOBAL_TENCENT_INDEXES.map(([symbol]) => symbol).join(',');
    const sinaSymbols = GLOBAL_SINA_INDEXES.map(([symbol]) => symbol).join(',');
    let sinaSettled = false;
    let sinaResult = null;
    const tencentOutcome = requestBuffer(
      `https://qt.gtimg.cn/q=${tencentSymbols}`,
      UPSTREAM_HEADERS,
      { timeoutMs: GLOBAL_MARKET_PRIMARY_TIMEOUT_MS }
    ).then(
      value => ({ status: 'fulfilled', value }),
      reason => ({ status: 'rejected', reason })
    );
    const sinaOutcome = requestBuffer(
      `https://hq.sinajs.cn/list=${sinaSymbols}`,
      { ...UPSTREAM_HEADERS, Referer: 'https://finance.sina.com.cn' },
      { timeoutMs: GLOBAL_MARKET_SECONDARY_TIMEOUT_MS }
    ).then(
      value => { sinaSettled = true; sinaResult = { status: 'fulfilled', value }; return sinaResult; },
      reason => { sinaSettled = true; sinaResult = { status: 'rejected', reason }; return sinaResult; }
    );

    const tencentRes = await tencentOutcome;
    const tencentData = tencentRes.status === 'fulfilled' ? parseTencentIndexes(tencentRes.value) : [];

    if (!sinaSettled) {
      if (tencentData.length && typeof setTimeout === 'function') {
        let timer = null;
        await Promise.race([
          sinaOutcome,
          new Promise(resolve => {
            timer = setTimeout(resolve, GLOBAL_MARKET_SECONDARY_GRACE_MS);
          }),
        ]);
        if (timer && typeof clearTimeout === 'function') clearTimeout(timer);
      } else {
        await sinaOutcome;
      }
    }

    if (!sinaSettled) {
      sinaOutcome.then(lateRes => {
        const lateSinaData = lateRes.status === 'fulfilled' ? parseSinaIndexes(lateRes.value) : [];
        if (lateSinaData.length) composeGlobalMarketSnapshot(tencentData, lateSinaData);
      }).catch(() => {});
      return composeGlobalMarketSnapshot(tencentData, []);
    }

    const sinaData = sinaResult?.status === 'fulfilled' ? parseSinaIndexes(sinaResult.value) : [];
    return composeGlobalMarketSnapshot(tencentData, sinaData);
  })();

  const tracked = task.finally(() => {
    if (globalMarketRefreshPromise === tracked) globalMarketRefreshPromise = null;
  });
  globalMarketRefreshPromise = tracked;
  return tracked;
}

async function loadGlobalMarkets({ force = false } = {}) {
  const now = Date.now();
  if (!force && globalMarketSnapshot) {
    const age = now - globalMarketSnapshot.fetchedAt;
    if (age < GLOBAL_MARKET_CACHE_MS) return globalMarketSnapshot;
    if (age < GLOBAL_MARKET_STALE_MS) {
      refreshGlobalMarkets().catch(() => {});
      return globalMarketSnapshot;
    }
  }
  try {
    return await refreshGlobalMarkets();
  } catch (error) {
    if (globalMarketSnapshot) {
      return { ...globalMarketSnapshot, partial: true, stale: true };
    }
    throw error;
  }
}

async function proxyGlobalMarkets(res) {
  try {
    const payload = await loadGlobalMarkets();
    res.writeHead(200, {
      'Content-Type': 'application/json; charset=utf-8',
      'Access-Control-Allow-Origin': '*',
      'Cache-Control': 'no-cache',
    });
    res.end(JSON.stringify(payload));
  } catch (_) {
    res.writeHead(502, { 'Content-Type': 'application/json; charset=utf-8' });
    res.end(JSON.stringify({ data: [] }));
  }
}

async function loadIpoCalendar() {
  if (ipoCache && Date.now() - ipoCache.fetchedAt < IPO_CACHE_MS) return ipoCache;
  if (ipoRefreshPromise) return ipoRefreshPromise;
  ipoRefreshPromise = (async () => {
    // The calendar endpoint carries the public offering fields used by the expanded
    // detail card. Asking for ALL lets the upstream add newly available public
    // fields without requiring a release here; only the allowlisted fields below
    // are returned to the browser.
    const columns = 'ALL';
    const baseUrl = 'https://datacenter-web.eastmoney.com/api/data/v1/get?';
    const stockUrl = baseUrl + new URLSearchParams({
      reportName:'RPTA_APP_IPOAPPLY', columns, pageNumber:'1', pageSize:'100',
      sortColumns:'APPLY_DATE', sortTypes:'-1', source:'WEB', client:'WEB',
    });
    const bondUrl = baseUrl + new URLSearchParams({
      reportName:'RPT_BOND_CB_LIST', columns, pageNumber:'1', pageSize:'100',
      sortColumns:'PUBLIC_START_DATE,SECURITY_CODE', sortTypes:'-1,1', source:'WEB', client:'WEB',
    });
    const [stockResult, bondResult] = await Promise.allSettled([
      requestBuffer(stockUrl, { ...UPSTREAM_HEADERS, Referer:'https://data.eastmoney.com/' }),
      requestBuffer(bondUrl, { ...UPSTREAM_HEADERS, Referer:'https://data.eastmoney.com/xg/xg/?mkt=kzz' }),
    ]);
    const rowsFrom = (result, label) => {
      if (result.status === 'rejected') {
        console.warn(`IPO ${label} calendar error:`, result.reason?.message || result.reason);
        return [];
      }
      try {
        return JSON.parse(result.value.toString('utf-8'))?.result?.data || [];
      } catch (error) {
        console.warn(`IPO ${label} calendar error:`, error.message);
        return [];
      }
    };
    const stockRows = rowsFrom(stockResult, 'stock');
    const bondRows = rowsFrom(bondResult, 'bond');
    const today = new Date(); today.setHours(0,0,0,0);
    const minDate = new Date(today); minDate.setDate(minDate.getDate() - 14);
    const maxDate = new Date(today); maxDate.setDate(maxDate.getDate() + 60);
    const stocks = stockRows.map(row => ({
      type:'stock', code:row.SECURITY_CODE, name:row.SECURITY_NAME, applyCode:row.APPLY_CODE,
      applyDate:row.APPLY_DATE, listingDate:row.LISTING_DATE, ballotDate:row.BALLOT_NUM_DATE,
      price:row.ISSUE_PRICE, upperLimit:row.ONLINE_APPLY_UPPER,
      requiredMarketCap:row.TOP_APPLY_MARKETCAP, market:row.TRADE_MARKET,
      board:row.MARKET_TYPE, issueShares:row.ISSUE_NUM, industry:row.INDUSTRY_NAME,
      onlineIssueShares:row.ONLINE_ISSUE_NUM, onlineApplyLower:row.ONLINE_APPLY_LOWER,
      onlineFundUpper:row.ONLINE_FUND_UPPER, ballotShares:row.EACHBALLOT_SHARES,
      issuePe:row.AFTER_ISSUE_PE, industryPe:row.INDUSTRY_PE_NEW ?? row.INDUSTRY_PE,
      totalRaiseFunds:row.TOTAL_RAISE_FUNDS ?? row.PREDICT_RAISE_FUNDS,
      issueWay:row.ISSUE_WAY_EXPLAIN || row.ISSUE_WAY,
      recommendOrg:row.RECOMMEND_ORG, underwriterOrg:row.UNDERWRITER_ORG,
      companyName:row.SECURITY_NAME_FULL, mainBusiness:row.MAIN_BUSINESS,
      assignDate:row.ASSIGN_DATE, onlinePayDate:row.ONLINE_PAY_DATE,
      ballotPayDate:row.BALLOT_PAY_DATE, marketCapConfirmDate:row.MARKET_CAP_CONFIRMDATE,
      totalShares:row.TOTAL_SHARES,
    }));
    const bonds = bondRows.map(row => ({
      type:'bond', code:row.SECURITY_CODE, name:row.SECURITY_NAME_ABBR, applyCode:row.CORRECODE,
      applyDate:row.PUBLIC_START_DATE, listingDate:row.LISTING_DATE, ballotDate:row.BOND_START_DATE,
      price:row.ISSUE_PRICE, upperLimit:row.ONLINE_GENERAL_AAU, market:row.TRADE_MARKET,
      bondIssueScale:row.ACTUAL_ISSUE_SCALE, rating:row.RATING,
      underlyingStockCode:row.CONVERT_STOCK_CODE, underlyingStockName:row.SECURITY_SHORT_NAME,
      transferPrice:row.INITIAL_TRANSFER_PRICE, issueWay:row.PARAM_NAME, issueRemark:row.REMARK,
    }));
    const data = [...stocks, ...bonds].filter(item => {
      const date = new Date(item.applyDate);
      return Number.isFinite(date.getTime()) && date >= minDate && date <= maxDate;
    }).sort((a,b) => new Date(b.applyDate) - new Date(a.applyDate) || String(a.type).localeCompare(String(b.type)) || String(a.code).localeCompare(String(b.code)));
    if (!data.length) throw new Error('IPO calendar is empty');
    ipoCache = { data, fetchedAt:Date.now() };
    return ipoCache;
  })();
  try { return await ipoRefreshPromise; } finally { ipoRefreshPromise = null; }
}

async function proxyIpoCalendar(res) {
  try {
    const payload = await loadIpoCalendar();
    res.writeHead(200, { 'Content-Type':'application/json; charset=utf-8', 'Access-Control-Allow-Origin':'*', 'Cache-Control':'no-cache' });
    res.end(JSON.stringify(payload));
  } catch (error) {
    console.error('IPO calendar error:', error.message);
    res.writeHead(502, { 'Content-Type':'application/json; charset=utf-8' });
    res.end(JSON.stringify({ data:[], error:'打新数据暂时不可用' }));
  }
}

function fundDateKey(date = new Date()) {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
}

function fundOneYearAgoDate() {
  const date = new Date();
  date.setFullYear(date.getFullYear() - 1);
  return fundDateKey(date);
}

function allowFundRequest(req, res) {
  const now = Date.now();
  if (fundRateLimitBuckets.size > 1000) {
    for (const [key, value] of fundRateLimitBuckets) {
      if (now - value.startedAt >= FUND_RATE_LIMIT_WINDOW_MS) fundRateLimitBuckets.delete(key);
    }
  }
  const address = String(req.socket?.remoteAddress || 'unknown').slice(0, 100);
  let bucket = fundRateLimitBuckets.get(address);
  if (!bucket || now - bucket.startedAt >= FUND_RATE_LIMIT_WINDOW_MS) {
    bucket = { startedAt:now, count:0 };
    fundRateLimitBuckets.set(address, bucket);
  }
  bucket.count += 1;
  if (bucket.count <= FUND_RATE_LIMIT_MAX) return true;
  res.writeHead(429, {
    'Content-Type':'application/json; charset=utf-8',
    'Cache-Control':'no-store',
    'Retry-After':String(Math.max(1, Math.ceil((bucket.startedAt + FUND_RATE_LIMIT_WINDOW_MS - now) / 1000))),
  });
  res.end(JSON.stringify({ error:'基金行情请求过于频繁，请稍后再试' }));
  return false;
}

function allowCapitalFlowRequest(req, res) {
  const now = Date.now();
  if (capitalFlowRateLimitBuckets.size > 1000) {
    for (const [key, value] of capitalFlowRateLimitBuckets) {
      if (now - value.startedAt >= FUND_RATE_LIMIT_WINDOW_MS) capitalFlowRateLimitBuckets.delete(key);
    }
  }
  const address = String(req.socket?.remoteAddress || 'unknown').slice(0, 100);
  let bucket = capitalFlowRateLimitBuckets.get(address);
  if (!bucket || now - bucket.startedAt >= FUND_RATE_LIMIT_WINDOW_MS) {
    bucket = { startedAt:now, count:0 };
    capitalFlowRateLimitBuckets.set(address, bucket);
  }
  bucket.count += 1;
  if (bucket.count <= CAPITAL_FLOW_RATE_LIMIT_MAX) return true;
  res.writeHead(429, {
    'Content-Type':'application/json; charset=utf-8', 'Cache-Control':'no-store',
    'Retry-After':String(Math.max(1, Math.ceil((bucket.startedAt + FUND_RATE_LIMIT_WINDOW_MS - now) / 1000))),
  });
  res.end(JSON.stringify({ error:'资金流向请求过于频繁，请稍后再试' }));
  return false;
}

function allowOrderBookRequest(req, res) {
  const now = Date.now();
  if (orderBookRateLimitBuckets.size > 1000) {
    for (const [key, value] of orderBookRateLimitBuckets) {
      if (now - value.startedAt >= FUND_RATE_LIMIT_WINDOW_MS) orderBookRateLimitBuckets.delete(key);
    }
  }
  const address = String(req.socket?.remoteAddress || 'unknown').slice(0, 100);
  let bucket = orderBookRateLimitBuckets.get(address);
  if (!bucket || now - bucket.startedAt >= FUND_RATE_LIMIT_WINDOW_MS) {
    bucket = { startedAt:now, count:0 };
    orderBookRateLimitBuckets.set(address, bucket);
  }
  bucket.count += 1;
  if (bucket.count <= ORDER_BOOK_RATE_LIMIT_MAX) return true;
  res.writeHead(429, {
    'Content-Type':'application/json; charset=utf-8', 'Cache-Control':'no-store',
    'Retry-After':String(Math.max(1, Math.ceil((bucket.startedAt + FUND_RATE_LIMIT_WINDOW_MS - now) / 1000))),
  });
  res.end(JSON.stringify({ error:'盘口请求过于频繁，请稍后再试' }));
  return false;
}

function allowLimitPoolRequest(req, res) {
  const now = Date.now();
  if (limitPoolRateLimitBuckets.size > 1000) {
    for (const [key, value] of limitPoolRateLimitBuckets) {
      if (now - value.startedAt >= FUND_RATE_LIMIT_WINDOW_MS) limitPoolRateLimitBuckets.delete(key);
    }
  }
  const address = String(req.socket?.remoteAddress || 'unknown').slice(0, 100);
  let bucket = limitPoolRateLimitBuckets.get(address);
  if (!bucket || now - bucket.startedAt >= FUND_RATE_LIMIT_WINDOW_MS) {
    bucket = { startedAt:now, count:0 };
    limitPoolRateLimitBuckets.set(address, bucket);
  }
  bucket.count += 1;
  if (bucket.count <= LIMIT_POOL_RATE_LIMIT_MAX) return true;
  res.writeHead(429, {
    'Content-Type':'application/json; charset=utf-8', 'Cache-Control':'no-store',
    'Retry-After':String(Math.max(1, Math.ceil((bucket.startedAt + FUND_RATE_LIMIT_WINDOW_MS - now) / 1000))),
  });
  res.end(JSON.stringify({ error:'涨跌停数据请求过于频繁，请稍后再试' }));
  return false;
}

function allowMarketRecapRequest(req, res) {
  const now = Date.now();
  if (marketRecapRateLimitBuckets.size > 1000) {
    for (const [key, value] of marketRecapRateLimitBuckets) {
      if (now - value.startedAt >= FUND_RATE_LIMIT_WINDOW_MS) marketRecapRateLimitBuckets.delete(key);
    }
  }
  const address = String(req.socket?.remoteAddress || 'unknown').slice(0, 100);
  let bucket = marketRecapRateLimitBuckets.get(address);
  if (!bucket || now - bucket.startedAt >= FUND_RATE_LIMIT_WINDOW_MS) {
    bucket = { startedAt:now, count:0 };
    marketRecapRateLimitBuckets.set(address, bucket);
  }
  bucket.count += 1;
  if (bucket.count <= MARKET_RECAP_RATE_LIMIT_MAX) return true;
  res.writeHead(429, {
    'Content-Type':'application/json; charset=utf-8', 'Cache-Control':'no-store',
    'Retry-After':String(Math.max(1, Math.ceil((bucket.startedAt + FUND_RATE_LIMIT_WINDOW_MS - now) / 1000))),
  });
  res.end(JSON.stringify({ error:'每日复盘请求过于频繁，请稍后再试' }));
  return false;
}

function allowSmartMoneyRequest(req, res) {
  const now = Date.now();
  if (smartMoneyRateLimitBuckets.size > 1000) {
    for (const [key, value] of smartMoneyRateLimitBuckets) {
      if (now - value.startedAt >= FUND_RATE_LIMIT_WINDOW_MS) smartMoneyRateLimitBuckets.delete(key);
    }
  }
  const address = String(req.socket?.remoteAddress || 'unknown').slice(0, 100);
  let bucket = smartMoneyRateLimitBuckets.get(address);
  if (!bucket || now - bucket.startedAt >= FUND_RATE_LIMIT_WINDOW_MS) {
    bucket = { startedAt:now, count:0 };
    smartMoneyRateLimitBuckets.set(address, bucket);
  }
  bucket.count += 1;
  if (bucket.count <= SMART_MONEY_RATE_LIMIT_MAX) return true;
  res.writeHead(429, {
    'Content-Type':'application/json; charset=utf-8', 'Cache-Control':'no-store',
    'Retry-After':String(Math.max(1, Math.ceil((bucket.startedAt + FUND_RATE_LIMIT_WINDOW_MS - now) / 1000))),
  });
  res.end(JSON.stringify({ error:'龙虎榜与聪明钱请求过于频繁，请稍后再试' }));
  return false;
}

function allowNewsCalendarRequest(req, res) {
  const now = Date.now();
  if (newsCalendarRateLimitBuckets.size > 1000) {
    for (const [key, value] of newsCalendarRateLimitBuckets) {
      if (now - value.startedAt >= FUND_RATE_LIMIT_WINDOW_MS) newsCalendarRateLimitBuckets.delete(key);
    }
  }
  const address = String(req.socket?.remoteAddress || 'unknown').slice(0, 100);
  let bucket = newsCalendarRateLimitBuckets.get(address);
  if (!bucket || now - bucket.startedAt >= FUND_RATE_LIMIT_WINDOW_MS) {
    bucket = { startedAt:now, count:0 };
    newsCalendarRateLimitBuckets.set(address, bucket);
  }
  bucket.count += 1;
  if (bucket.count <= NEWS_CALENDAR_RATE_LIMIT_MAX) return true;
  res.writeHead(429, {
    'Content-Type':'application/json; charset=utf-8', 'Cache-Control':'no-store',
    'Retry-After':String(Math.max(1, Math.ceil((bucket.startedAt + FUND_RATE_LIMIT_WINDOW_MS - now) / 1000))),
  });
  res.end(JSON.stringify({ error:'快讯与日历请求过于频繁，请稍后再试' }));
  return false;
}

function allowPreciousMetalRequest(req, res) {
  const now = Date.now();
  if (preciousMetalRateLimitBuckets.size > 1000) {
    for (const [key, value] of preciousMetalRateLimitBuckets) {
      if (now - value.startedAt >= FUND_RATE_LIMIT_WINDOW_MS) preciousMetalRateLimitBuckets.delete(key);
    }
  }
  const address = String(req.socket?.remoteAddress || 'unknown').slice(0, 100);
  let bucket = preciousMetalRateLimitBuckets.get(address);
  if (!bucket || now - bucket.startedAt >= FUND_RATE_LIMIT_WINDOW_MS) {
    bucket = { startedAt:now, count:0 };
    preciousMetalRateLimitBuckets.set(address, bucket);
  }
  bucket.count += 1;
  if (bucket.count <= PRECIOUS_METAL_RATE_LIMIT_MAX) return true;
  res.writeHead(429, {
    'Content-Type':'application/json; charset=utf-8', 'Cache-Control':'no-store',
    'Retry-After':String(Math.max(1, Math.ceil((bucket.startedAt + FUND_RATE_LIMIT_WINDOW_MS - now) / 1000))),
  });
  res.end(JSON.stringify({ error:'贵金属行情请求过于频繁，请稍后再试' }));
  return false;
}

function allowDerivativesRequest(req, res) {
  const now = Date.now();
  if (derivativesRateLimitBuckets.size > 1000) {
    for (const [key, value] of derivativesRateLimitBuckets) {
      if (now - value.startedAt >= FUND_RATE_LIMIT_WINDOW_MS) derivativesRateLimitBuckets.delete(key);
    }
  }
  const address = String(req.socket?.remoteAddress || 'unknown').slice(0, 100);
  let bucket = derivativesRateLimitBuckets.get(address);
  if (!bucket || now - bucket.startedAt >= FUND_RATE_LIMIT_WINDOW_MS) {
    bucket = { startedAt:now, count:0 };
    derivativesRateLimitBuckets.set(address, bucket);
  }
  bucket.count += 1;
  if (bucket.count <= DERIVATIVES_RATE_LIMIT_MAX) return true;
  res.writeHead(429, {
    'Content-Type':'application/json; charset=utf-8', 'Cache-Control':'no-store',
    'Retry-After':String(Math.max(1, Math.ceil((bucket.startedAt + FUND_RATE_LIMIT_WINDOW_MS - now) / 1000))),
  });
  res.end(JSON.stringify({ error:'期指与夜盘请求过于频繁，请稍后再试' }));
  return false;
}

function allowStockInformationRequest(req, res) {
  const now = Date.now();
  if (stockInformationRateLimitBuckets.size > 1000) {
    for (const [key, value] of stockInformationRateLimitBuckets) {
      if (now - value.startedAt >= FUND_RATE_LIMIT_WINDOW_MS) stockInformationRateLimitBuckets.delete(key);
    }
  }
  const address = String(req.socket?.remoteAddress || 'unknown').slice(0, 100);
  let bucket = stockInformationRateLimitBuckets.get(address);
  if (!bucket || now - bucket.startedAt >= FUND_RATE_LIMIT_WINDOW_MS) {
    bucket = { startedAt:now, count:0 };
    stockInformationRateLimitBuckets.set(address, bucket);
  }
  bucket.count += 1;
  if (bucket.count <= STOCK_INFORMATION_RATE_LIMIT_MAX) return true;
  res.writeHead(429, {
    'Content-Type':'application/json; charset=utf-8', 'Cache-Control':'no-store',
    'Retry-After':String(Math.max(1, Math.ceil((bucket.startedAt + FUND_RATE_LIMIT_WINDOW_MS - now) / 1000))),
  });
  res.end(JSON.stringify({ error:'资讯财报请求过于频繁，请稍后再试' }));
  return false;
}

async function loadCachedFundValue(cache, key, maxAgeMs, loader, force = false, { staleWhileRevalidateMs = 0 } = {}) {
  const now = Date.now();
  const existing = cache.get(key);
  if (!force && existing?.value && now - existing.fetchedAt < maxAgeMs) return existing.value;
  const canServeStale = !force && existing?.value && staleWhileRevalidateMs > 0
    && now - existing.fetchedAt < maxAgeMs + staleWhileRevalidateMs;
  if (existing?.promise) {
    return canServeStale ? existing.value : existing.promise;
  }
  const promise = Promise.resolve().then(loader).then(value => {
    cache.set(key, { value, fetchedAt:Date.now(), promise:null });
    return value;
  }).catch(error => {
    if (existing?.value) {
      const staleValue = { ...existing.value, stale:true, upstreamError:error.message };
      cache.set(key, { value:staleValue, fetchedAt:existing.fetchedAt, promise:null });
      return staleValue;
    }
    cache.delete(key);
    throw error;
  });
  cache.set(key, { value:existing?.value || null, fetchedAt:existing?.fetchedAt || 0, promise });
  if (canServeStale) {
    promise.catch(() => {});
    return existing.value;
  }
  return promise;
}

async function requestFundText(url, referer, maxBytes = 5 * 1024 * 1024) {
  const buffer = await requestBuffer(url, {
    ...UPSTREAM_HEADERS,
    Referer:referer,
    Accept:'application/json,text/javascript,text/html;q=0.9,*/*;q=0.8',
  }, { timeoutMs:10000 });
  if (buffer.length > maxBytes) throw new Error('Fund upstream payload is too large');
  return buffer.toString('utf-8').replace(/^\uFEFF/, '');
}

async function loadFundRanking(type, period = 'daily', force = false) {
  const definition = FUND_TYPES[type];
  const rankPeriod = FUND_RANK_PERIODS[period];
  if (!definition || !rankPeriod) throw new Error('Unsupported fund ranking');
  return loadCachedFundValue(fundRankingCache, `${type}:${period}`, FUND_RANKING_CACHE_MS, async () => {
    const query = new URLSearchParams({
      op:'ph', dt:'kf', ft:definition.upstream, rs:'', gs:'0', sc:rankPeriod.upstream, st:'desc',
      sd:fundOneYearAgoDate(), ed:fundDateKey(), qdii:'', tabSubtype:',,,,,', pi:'1', pn:'50', dx:'1',
    });
    const text = await requestFundText(
      `https://fund.eastmoney.com/data/rankhandler.aspx?${query}`,
      'https://fund.eastmoney.com/data/fundranking.html',
      2 * 1024 * 1024
    );
    const parsed = parseFundRanking(text, type);
    return { ...parsed, type, typeLabel:definition.label, period, periodLabel:rankPeriod.label, fetchedAt:Date.now(), source:'天天基金公开行情' };
  }, force);
}

async function loadFundSearch(query) {
  const cacheKey = query.toLocaleLowerCase('zh-CN');
  return loadCachedFundValue(fundSearchCache, cacheKey, FUND_SEARCH_CACHE_MS, async () => {
    const text = await requestFundText(
      `https://fundsuggest.eastmoney.com/FundSearch/api/FundSearchAPI.ashx?m=1&key=${encodeURIComponent(query)}`,
      'https://fund.eastmoney.com/',
      512 * 1024
    );
    return { data:parseFundSearch(JSON.parse(text)).slice(0, 12), fetchedAt:Date.now() };
  });
}

async function loadFundDetail(code, force = false) {
  return loadCachedFundValue(fundDetailCache, code, FUND_DETAIL_CACHE_MS, async () => {
    const referer = `https://fund.eastmoney.com/${code}.html`;
    const [scriptResult, searchResult, holdingsResult, pageResult] = await Promise.allSettled([
      requestFundText(`https://fund.eastmoney.com/pingzhongdata/${code}.js?v=${Date.now()}`, referer),
      loadFundSearch(code),
      requestFundText(`https://fundf10.eastmoney.com/FundArchivesDatas.aspx?type=jjcc&code=${code}&topline=10&year=&month=&rt=${Math.random()}`, 'https://fundf10.eastmoney.com/', 2 * 1024 * 1024),
      requestFundText(referer, referer, 4 * 1024 * 1024),
    ]);
    const profile = scriptResult.status === 'fulfilled' ? parseFundScript(scriptResult.value) : null;
    const basicRows = searchResult.status === 'fulfilled' ? searchResult.value.data : [];
    const basic = basicRows.find(item => item.code === code) || basicRows[0] || null;
    if ((!profile || profile.code !== code) && !basic) throw new Error('Fund detail is unavailable');
    const holdings = holdingsResult.status === 'fulfilled' ? parseFundHoldings(holdingsResult.value) : { date:'', data:[], totalRatio:0 };
    const information = pageResult.status === 'fulfilled' ? parseFundNews(pageResult.value) : { news:[], announcements:[] };
    const unavailable = [];
    if (scriptResult.status === 'rejected') unavailable.push('净值与档案');
    if (holdingsResult.status === 'rejected') unavailable.push('持仓');
    if (pageResult.status === 'rejected') unavailable.push('资讯');
    return {
      code, basic, profile, holdings, information, unavailable,
      fetchedAt:Date.now(), source:'天天基金公开行情',
    };
  }, force);
}

async function loadFundQuote(code) {
  if (!fundQuoteCache.has(code) && fundQuoteCache.size >= FUND_QUOTE_CACHE_MAX) {
    fundQuoteCache.delete(fundQuoteCache.keys().next().value);
  }
  return loadCachedFundValue(fundQuoteCache, code, FUND_QUOTE_CACHE_MS, async () => {
    const referer = `https://fund.eastmoney.com/${code}.html`;
    const source = await fundQuoteRequestQueue.run(() => requestFundText(
      `https://fund.eastmoney.com/pingzhongdata/${code}.js?v=${Date.now()}`,
      referer,
      2 * 1024 * 1024
    ));
    const quote = fundQuoteFromProfile(code, parseFundScript(source));
    return { ...quote, fetchedAt:Date.now(), source:'天天基金公开行情' };
  });
}

async function proxyFundRanking(urlObj, res) {
  const type = urlObj.searchParams.get('type') || 'all';
  const period = urlObj.searchParams.get('period') || 'daily';
  const limit = Math.min(50, Math.max(5, Number(urlObj.searchParams.get('limit')) || 30));
  if (!FUND_TYPES[type] || !FUND_RANK_PERIODS[period]) { sendJson(res, 400, { error:'不支持的基金榜单选项' }); return; }
  try {
    const payload = await loadFundRanking(type, period, urlObj.searchParams.get('refresh') === '1');
    sendJson(res, 200, { ...payload, data:payload.data.slice(0, limit) });
  } catch (error) {
    console.error('Fund ranking error:', error.message);
    sendJson(res, 502, { data:[], error:'基金榜单暂时不可用' });
  }
}

async function proxyFundSearch(urlObj, res) {
  const query = String(urlObj.searchParams.get('q') || '').trim();
  if (!query || query.length > 40) { sendJson(res, 400, { error:'请输入 1—40 个字符的基金名称或代码' }); return; }
  try { sendJson(res, 200, await loadFundSearch(query)); }
  catch (error) {
    console.error('Fund search error:', error.message);
    sendJson(res, 502, { data:[], error:'基金搜索暂时不可用' });
  }
}

async function proxyFundDetail(urlObj, res) {
  const code = String(urlObj.searchParams.get('code') || '');
  if (!/^\d{6}$/.test(code)) { sendJson(res, 400, { error:'基金代码格式不正确' }); return; }
  try { sendJson(res, 200, await loadFundDetail(code, urlObj.searchParams.get('refresh') === '1')); }
  catch (error) {
    console.error(`Fund detail error (${code}):`, error.message);
    sendJson(res, 502, { error:'基金详情暂时不可用' });
  }
}

async function proxyFundQuotes(urlObj, res) {
  const rawCodes = String(urlObj.searchParams.get('codes') || '').split(',').map(code => code.trim()).filter(Boolean);
  const codes = [...new Set(rawCodes)];
  if (!codes.length || codes.length > 30 || codes.some(code => !/^\d{6}$/.test(code))) {
    sendJson(res, 400, { error:'基金代码格式不正确，单次最多查询 30 只' });
    return;
  }
  const settled = await Promise.allSettled(codes.map(loadFundQuote));
  const data = {};
  const unavailable = [];
  settled.forEach((result, index) => {
    if (result.status === 'fulfilled') data[`fund${codes[index]}`] = result.value;
    else unavailable.push(codes[index]);
  });
  if (!Object.keys(data).length) {
    sendJson(res, 502, { data, unavailable, error:'基金净值行情暂时不可用' });
    return;
  }
  sendJson(res, 200, { data, unavailable, fetchedAt:Date.now(), partial:unavailable.length > 0 });
}

function oneYearAgoDate() {
  const date = new Date();
  date.setFullYear(date.getFullYear() - 1);
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

const wechatService = createWechatService({ loadIpoCalendar });
const accountService = createAccountService({ referenceDocumentSeed:REFERENCE_DOCUMENT_SEED });
const aiService = createAiService({ accountService });
const chatService = createChatService({
  saveMessage:(userId, message) => accountService.createChatMessage(userId, message),
  listMessages:options => accountService.listChatMessages(options),
});

function buildSystemCacheSummary() {
  const groups = [
    { key:'quotes', label:'实时行情与五档盘口快照', entries:(quoteSnapshotCache.size ? quoteSnapshotCache.size() : 0) + orderBookCache.size + globalMarketCache.size },
    { key:'boards', label:'板块列表、成分股与K线', entries:boardListCache.size + boardDetailCache.size + boardKlineCache.size + stockBoardCache.size },
    { key:'capitalFlow', label:'大盘广度与主力资金排行', entries:capitalFlowRankingCache.size + capitalFlowIntradayCache.size + capitalFlowHistoryCache.size + marketOverviewCache.size + marketBreadthCache.size + realtimeFundFlowCache.size + realtimeValuationCache.size },
    { key:'recap', label:'每日复盘与涨跌停股池', entries:marketRecapCache.size + limitPoolCache.size },
    { key:'smartMoney', label:'龙虎榜、两融与限售解禁', entries:smartMoneyLhbCache.size + smartMoneySeatsCache.size + smartMoneyMarginCache.size + smartMoneyUnlockCache.size },
    { key:'newsCalendar', label:'7×24 快讯与宏观财报日历', entries:newsFlashCache.size + financialCalendarCache.size },
    { key:'funds', label:'公募基金榜单与详情', entries:fundRankingCache.size + fundDetailCache.size + fundSearchCache.size + fundQuoteCache.size },
    { key:'stockInfo', label:'个股F10、财报、公告与资讯', entries:fundamentalCache.size + stockAnnouncementCache.size + stockFinancialCache.size + stockEarningsForecastCache.size + stockNewsCache.size + stockProfileCache.size + stockBusinessAnalysisCache.size + stockHolderNumberCache.size },
    { key:'metalsDerivatives', label:'期指夜盘与贵金属走势', entries:derivativesQuoteCache.size + derivativesNewsCache.size + preciousMetalQuoteCache.size + preciousMetalHistoryCache.size },
    { key:'ipos', label:'新股与可转债打新日历', entries:ipoCache ? 1 : 0 },
  ];
  return groups;
}

function clearSystemCaches(target = 'all') {
  const actions = {
    quotes: () => {
      if (typeof quoteSnapshotCache.clear === 'function') quoteSnapshotCache.clear();
      orderBookCache.clear();
      globalMarketCache.clear();
      globalMarketSnapshot = null;
    },
    boards: () => {
      boardListCache.clear();
      boardDetailCache.clear();
      boardKlineCache.clear();
      stockBoardCache.clear();
    },
    capitalFlow: () => {
      capitalFlowRankingCache.clear();
      capitalFlowIntradayCache.clear();
      capitalFlowHistoryCache.clear();
      marketOverviewCache.clear();
      marketOverviewCurvesCache.clear();
      marketBreadthCache.clear();
      realtimeFundFlowCache.clear();
      realtimeValuationCache.clear();
    },
    recap: () => {
      marketRecapCache.clear();
      limitPoolCache.clear();
    },
    smartMoney: () => {
      smartMoneyLhbCache.clear();
      smartMoneySeatsCache.clear();
      smartMoneyMarginCache.clear();
      smartMoneyUnlockCache.clear();
    },
    newsCalendar: () => {
      newsFlashCache.clear();
      financialCalendarCache.clear();
    },
    funds: () => {
      fundRankingCache.clear();
      fundDetailCache.clear();
      fundSearchCache.clear();
      fundQuoteCache.clear();
    },
    stockInfo: () => {
      fundamentalCache.clear();
      stockAnnouncementCache.clear();
      stockFinancialCache.clear();
      stockEarningsForecastCache.clear();
      stockNewsCache.clear();
      stockProfileCache.clear();
      stockBusinessAnalysisCache.clear();
      stockHolderNumberCache.clear();
    },
    metalsDerivatives: () => {
      derivativesQuoteCache.clear();
      derivativesNewsCache.clear();
      preciousMetalQuoteCache.clear();
      preciousMetalHistoryCache.clear();
      sinaPreciousMetalBlockedUntil = 0;
      lastGoodPreciousMetalQuotes = null;
    },
    ipos: () => {
      ipoCache = null;
    },
  };
  if (target === 'all') {
    Object.values(actions).forEach(fn => fn());
    return Object.keys(actions);
  }
  if (!actions[target]) return null;
  actions[target]();
  return [target];
}

const {
  handleAdminWechatRoute,
  handleAdminSystemRoute,
} = createAdminConsoleHandlers({
  accountService,
  wechatService,
  aiService,
  chatService,
  upstreamMonitor,
  buildSystemCacheSummary,
  clearSystemCaches,
  requestBuffer,
  shanghaiDateKey,
  sendJson,
  probeSpecs: {
    tencent: { url:'https://qt.gtimg.cn/q=sh000001', headers:UPSTREAM_HEADERS },
    eastmoney: { url:`https://push2.eastmoney.com/api/qt/stock/get?secid=1.000001&fields=f43,f57,f58&ut=${EASTMONEY_PUBLIC_QUOTE_TOKEN}`, headers:{ ...UPSTREAM_HEADERS, Referer:'https://quote.eastmoney.com/' } },
    sina: { url:'https://hq.sinajs.cn/list=s_sh000001', headers:{ ...UPSTREAM_HEADERS, Referer:'https://finance.sina.com.cn/' } },
  },
});

const server = http.createServer(async (req, res) => {
  const urlObj = new URL(req.url, `http://localhost:${PORT}`);
  const pathname = urlObj.pathname;

  try {
    if (await accountService.handleRoute(req, res, urlObj)) return;
  } catch (error) {
    console.error('Account request error:', error.message);
    if (!res.headersSent) {
      res.writeHead(error.statusCode || 500, { 'Content-Type':'application/json; charset=utf-8', 'Cache-Control':'no-store' });
    }
    if (!res.writableEnded) res.end(JSON.stringify({ error:'账号服务处理失败' }));
    return;
  }

  try {
    if (await aiService.handleRoute(req, res, urlObj)) return;
  } catch (error) {
    console.error('AI request error:', error.message);
    if (!res.headersSent) {
      res.writeHead(error.statusCode || 500, { 'Content-Type':'application/json; charset=utf-8', 'Cache-Control':'no-store' });
    }
    if (!res.writableEnded) res.end(JSON.stringify({ error:'问股服务处理失败' }));
    return;
  }

  try {
    if (await handleAdminWechatRoute(req, res, urlObj)) return;
    if (await handleAdminSystemRoute(req, res, urlObj)) return;
  } catch (error) {
    const status = error.statusCode || 500;
    if (status >= 500) console.error('Admin console error:', error.message);
    if (!res.headersSent) {
      res.writeHead(status, { 'Content-Type':'application/json; charset=utf-8', 'Cache-Control':'no-store' });
    }
    if (!res.writableEnded) {
      res.end(JSON.stringify({ error:status >= 500 ? '管理后台服务处理失败' : error.message }));
    }
    return;
  }

  try {
    if (await wechatService.handleRoute(req, res, urlObj)) return;
  } catch (error) {
    console.error('WeChat request error:', error.message);
    if (!res.headersSent) {
      res.writeHead(error.statusCode || 500, { 'Content-Type':'application/json; charset=utf-8', 'Cache-Control':'no-store' });
    }
    if (!res.writableEnded) res.end(JSON.stringify({ error:'微信服务处理失败' }));
    return;
  }

  // Chat routes - resolve session user for context
  if (urlObj.pathname.startsWith('/api/chat')) {
    let sessionUser = null;
    try {
      const session = await accountService.sessionFromRequest(req);
      sessionUser = session?.user || null;
    } catch (_) {}
    try {
      if (await chatService.handleRoute(req, res, urlObj, sessionUser)) return;
    } catch (error) {
      console.error('Chat request error:', error.message);
      const status = error.statusCode || 500;
      if (!res.headersSent) {
        res.writeHead(status, { 'Content-Type':'application/json; charset=utf-8', 'Cache-Control':'no-store' });
      }
      if (!res.writableEnded) {
        res.end(JSON.stringify({ error:status >= 500 ? '聊天服务处理失败' : error.message }));
      }
      return;
    }
  }

  if (pathname === '/api/quote') {
    const symbols = normalizeQuoteSymbols(urlObj.searchParams.get('symbols'));
    if (!symbols) { res.writeHead(400); res.end('Invalid symbols or too many symbols'); return; }
    await proxyQuote(symbols, res);
    return;
  }

  // Level-5 style snapshot (five bid/ask levels) plus a lightweight
  // intraday signal derived from the current quote and book imbalance.
  if (pathname === '/api/order-book' || pathname === '/api/intraday-signals') {
    if (!allowOrderBookRequest(req, res)) return;
    await proxyOrderBook(urlObj, res);
    return;
  }

  if (pathname === '/api/reference-documents') {
    const documents = await accountService.listPublicReferenceDocuments();
    const fallback = documents && documents.length ? documents : [staticReferenceDocument()];
    sendJson(res, 200, { documents:fallback });
    return;
  }

  if (pathname === '/api/reference-document') {
    const requestedId = urlObj.searchParams.get('id');
    const documents = await accountService.listPublicReferenceDocuments();
    let document = null;
    if (requestedId && requestedId !== 'static') document = await accountService.getPublicReferenceDocument(requestedId);
    if (!document && documents?.length) {
      const selected = requestedId ? documents.find(item => String(item.id) === String(requestedId)) : documents[0];
      if (selected) document = await accountService.getPublicReferenceDocument(selected.id);
    }
    serveReferenceContent(res, document || staticReferenceDocument());
    return;
  }

  if (pathname === '/download/reference-document') {
    const requestedId = urlObj.searchParams.get('id');
    const documents = await accountService.listPublicReferenceDocuments();
    let document = null;
    if (requestedId && requestedId !== 'static') document = await accountService.getPublicReferenceDocument(requestedId);
    if (!document && documents?.length) {
      const selected = requestedId ? documents.find(item => String(item.id) === String(requestedId)) : documents[0];
      if (selected) document = await accountService.getPublicReferenceDocument(selected.id);
    }
    serveReferenceContent(res, document || staticReferenceDocument(), true);
    return;
  }

  if (pathname === '/api/markets') {
    proxyGlobalMarkets(res);
    return;
  }

  if (pathname === '/api/boards') {
    await proxyBoardList(urlObj, res);
    return;
  }

  if (pathname === '/api/board') {
    await proxyBoardDetail(urlObj, res);
    return;
  }

  if (pathname === '/api/board-kline') {
    await proxyBoardKline(urlObj, res);
    return;
  }

  if (pathname === '/api/stock-boards') {
    await proxyStockBoards(urlObj, res);
    return;
  }

  if (pathname === '/api/capital-flow/rankings') {
    if (!allowCapitalFlowRequest(req, res)) return;
    await proxyCapitalFlowRankings(urlObj, res);
    return;
  }

  if (pathname === '/api/capital-flow/market') {
    if (!allowCapitalFlowRequest(req, res)) return;
    await proxyCapitalFlowMarket(urlObj, res);
    return;
  }

  if (pathname === '/api/market-overview') {
    if (!allowCapitalFlowRequest(req, res)) return;
    await proxyMainlandMarketOverview(urlObj, res);
    return;
  }

  if (pathname === '/api/market-overview-curves') {
    if (!allowCapitalFlowRequest(req, res)) return;
    await proxyMarketOverviewCurves(urlObj, res);
    return;
  }

  if (pathname === '/api/limit-pools') {
    if (!allowLimitPoolRequest(req, res)) return;
    await proxyLimitPools(urlObj, res);
    return;
  }

  if (pathname === '/api/market-recap') {
    if (!allowMarketRecapRequest(req, res)) return;
    await proxyMarketRecap(urlObj, res);
    return;
  }

  if (pathname === '/api/smart-money/lhb') {
    if (!allowSmartMoneyRequest(req, res)) return;
    await proxySmartMoneyLhb(urlObj, res);
    return;
  }

  if (pathname === '/api/smart-money/lhb-seats') {
    if (!allowSmartMoneyRequest(req, res)) return;
    await proxySmartMoneyLhbSeats(urlObj, res);
    return;
  }

  if (pathname === '/api/smart-money/margin') {
    if (!allowSmartMoneyRequest(req, res)) return;
    await proxySmartMoneyMargin(urlObj, res);
    return;
  }

  if (pathname === '/api/smart-money/unlock') {
    if (!allowSmartMoneyRequest(req, res)) return;
    await proxySmartMoneyUnlock(urlObj, res);
    return;
  }

  if (pathname === '/api/news-flash') {
    if (!allowNewsCalendarRequest(req, res)) return;
    await proxyNewsFlash(urlObj, res);
    return;
  }

  if (pathname === '/api/financial-calendar') {
    if (!allowNewsCalendarRequest(req, res)) return;
    await proxyFinancialCalendar(urlObj, res);
    return;
  }

  if (pathname === '/api/capital-flow/history') {
    if (!allowCapitalFlowRequest(req, res)) return;
    await proxyCapitalFlowHistory(urlObj, res);
    return;
  }

  if (pathname === '/api/capital-flow/intraday') {
    if (!allowCapitalFlowRequest(req, res)) return;
    await proxyCapitalFlowIntraday(urlObj, res);
    return;
  }

  if (pathname === '/api/precious-metals') {
    if (!allowPreciousMetalRequest(req, res)) return;
    await proxyPreciousMetals(urlObj, res);
    return;
  }

  if (pathname === '/api/precious-metals/history') {
    if (!allowPreciousMetalRequest(req, res)) return;
    await proxyPreciousMetalHistory(urlObj, res);
    return;
  }

  if (pathname === '/api/derivatives/overview') {
    if (!allowDerivativesRequest(req, res)) return;
    await proxyDerivativesOverview(urlObj, res);
    return;
  }

  if (pathname === '/api/ipos') {
    proxyIpoCalendar(res);
    return;
  }

  if (pathname === '/api/funds') {
    if (!allowFundRequest(req, res)) return;
    await proxyFundRanking(urlObj, res);
    return;
  }

  if (pathname === '/api/fund-search') {
    if (!allowFundRequest(req, res)) return;
    await proxyFundSearch(urlObj, res);
    return;
  }

  if (pathname === '/api/fund-detail') {
    if (!allowFundRequest(req, res)) return;
    await proxyFundDetail(urlObj, res);
    return;
  }

  if (pathname === '/api/fund-quotes') {
    if (!allowFundRequest(req, res)) return;
    await proxyFundQuotes(urlObj, res);
    return;
  }

  if (pathname === '/api/stock-metrics') {
    await proxyStockMetrics(urlObj, res);
    return;
  }

  if (pathname === '/api/stock-information') {
    if (!allowStockInformationRequest(req, res)) return;
    await proxyStockInformation(urlObj, res);
    return;
  }

  if (pathname === '/api/fund-flow-history') {
    await proxyFundFlowHistory(urlObj, res);
    return;
  }

  if (pathname === '/api/kline') {
    const sym = urlObj.searchParams.get('sym') || '';
    if (!/^[a-zA-Z0-9._-]+$/.test(sym)) { res.writeHead(400); res.end('Invalid sym'); return; }
    // Fetch no more than one calendar year. The client keeps the default viewport
    // at the latest 30 sessions and exposes the rest via zoom.
    proxyJson(`https://ifzq.gtimg.cn/appstock/app/fqkline/get?param=${sym},day,${oneYearAgoDate()},,320,qfq`, res);
    return;
  }

  if (pathname === '/api/minute') {
    const sym = urlObj.searchParams.get('sym') || '';
    if (!/^[a-zA-Z0-9._-]+$/.test(sym)) { res.writeHead(400); res.end('Invalid sym'); return; }
    proxyJson(`https://ifzq.gtimg.cn/appstock/app/minute/query?code=${sym}`, res);
    return;
  }

  if (pathname === '/api/minute-kline') {
    const sym = urlObj.searchParams.get('sym') || '';
    const period = urlObj.searchParams.get('period') || 'm5';
    const date = urlObj.searchParams.get('date') || '';
    if (!/^[a-zA-Z0-9._-]+$/.test(sym)) { res.writeHead(400); res.end('Invalid sym'); return; }
    if (!/^m(?:1|5|15|30|60)$/.test(period)) { res.writeHead(400); res.end('Invalid period'); return; }
    const parsedDate = date ? new Date(`${date}T00:00:00Z`) : null;
    if (date && (!/^\d{4}-\d{2}-\d{2}$/.test(date) || Number.isNaN(parsedDate.getTime()) || parsedDate.toISOString().slice(0, 10) !== date)) { res.writeHead(400); res.end('Invalid date'); return; }
    if (date) {
      await proxyHistoricalMinuteKline(sym, period, date, res);
      return;
    }
    if (isAStockSymbol(sym)) {
      // Structured response also carries the dates Tencent can actually serve,
      // so the client can bound the history picker to real coverage.
      await proxyLatestMinuteKline(sym, period, res);
      return;
    }
    // Keep Tencent as the latest-session fallback for non-historical requests
    // (for example, Hong Kong and US symbols).
    proxyJson(`https://ifzq.gtimg.cn/appstock/app/kline/mkline?param=${sym},${period},,80`, res);
    return;
  }

  if (pathname === '/api/search') {
    const rawQuery = urlObj.searchParams.get('q') || '';
    const q = normalizeSecuritySearchQuery(rawQuery);
    if (!q || rawQuery.length > 60) { res.writeHead(400); res.end('Invalid q'); return; }
    const url = `https://smartbox.gtimg.cn/s3/?v=2&q=${encodeURIComponent(q)}&t=all&c=8`;
    const sreq = https.get(url, { headers: UPSTREAM_HEADERS, timeout: 8000 }, (r) => {
      const chunks = [];
      r.on('data', c => chunks.push(c));
      r.on('end', () => {
        const text = Buffer.concat(chunks).toString('utf-8');
        const results = parseTencentSecuritySearch(text);
        res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8', 'Access-Control-Allow-Origin': '*', 'Cache-Control': 'no-cache' });
        res.end(JSON.stringify(results));
      });
    });
    sreq.on('timeout', () => { sreq.destroy(); res.writeHead(504); res.end('[]'); });
    sreq.on('error', () => { res.writeHead(502); res.end('[]'); });
    return;
  }

  let filePath = path.join(PUBLIC_DIR, pathname === '/' ? 'index.html' : pathname);
  filePath = path.normalize(filePath);
  if (!filePath.startsWith(PUBLIC_DIR)) { res.writeHead(403); res.end('Forbidden'); return; }
  serveFile(res, filePath, req);
});

server.listen(PORT, () => {
  console.log(`Stock monitor running at http://localhost:${PORT}`);
  loadGlobalMarkets().catch(() => {});
  accountService.start().catch(error => console.error('Account service start failed:', error.message));
  wechatService.start().catch(error => console.error('WeChat service start failed:', error.message));
});

let shuttingDown = false;
function shutdown(signal) {
  if (shuttingDown) return;
  shuttingDown = true;
  console.log(`Received ${signal}, shutting down...`);
  server.close(async () => {
    chatService.close();
    const results = await Promise.allSettled([accountService.close(), wechatService.close()]);
    if (results[0].status === 'rejected') console.error('Account shutdown error:', results[0].reason.message);
    if (results[1].status === 'rejected') console.error('WeChat shutdown error:', results[1].reason.message);
    process.exit(0);
  });
  setTimeout(() => process.exit(1), 10000).unref();
}
process.on('SIGTERM', () => shutdown('SIGTERM'));
process.on('SIGINT', () => shutdown('SIGINT'));
