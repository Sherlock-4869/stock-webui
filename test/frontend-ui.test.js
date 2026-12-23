'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const html = fs.readFileSync(path.join(__dirname, '..', 'public', 'index.html'), 'utf8');
const floatHtml = fs.readFileSync(path.join(__dirname, '..', 'public', 'float.html'), 'utf8');
const pipHtml = fs.readFileSync(path.join(__dirname, '..', 'public', 'pip.html'), 'utf8');
const referenceHtml = fs.readFileSync(path.join(__dirname, '..', 'public', 'reference.html'), 'utf8');
const referenceReaderScript = fs.readFileSync(path.join(__dirname, '..', 'public', 'reference-reader.js'), 'utf8');
const noteReaderHtml = fs.readFileSync(path.join(__dirname, '..', 'public', 'note.html'), 'utf8');
const noteReaderScript = fs.readFileSync(path.join(__dirname, '..', 'public', 'note-reader.js'), 'utf8');
const serverSource = fs.readFileSync(path.join(__dirname, '..', 'server.js'), 'utf8');

test('main browser script parses as JavaScript', () => {
  const scriptStart = html.indexOf('<script>\nconst STORAGE_KEY');
  const scriptEnd = html.lastIndexOf('</script>');
  assert.ok(scriptStart >= 0 && scriptEnd > scriptStart, 'main browser script must be present');
  const script = html.slice(scriptStart + '<script>'.length, scriptEnd);
  assert.doesNotThrow(() => new Function(script));
});

test('standalone quote windows parse as JavaScript', () => {
  for (const source of [floatHtml, pipHtml]) {
    const scriptStart = source.lastIndexOf('<script>');
    const scriptEnd = source.lastIndexOf('</script>');
    assert.ok(scriptStart >= 0 && scriptEnd > scriptStart);
    assert.doesNotThrow(() => new Function(source.slice(scriptStart + '<script>'.length, scriptEnd)));
  }
});

function markdownFunctions() {
  const start = html.indexOf('function safeMarkdownUrl');
  const end = html.indexOf('function updateNotePreview', start);
  assert.ok(start >= 0 && end > start, 'Markdown functions must exist in index.html');
  const context = {
    escapeHtml(value) {
      return String(value).replace(/[&<>"']/g, character => ({
        '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
      })[character]);
    },
  };
  vm.createContext(context);
  vm.runInContext(html.slice(start, end), context);
  return context;
}

test('Markdown heading navigation ignores fenced code and matches preview anchors', () => {
  const { extractMarkdownHeadings, renderMarkdown } = markdownFunctions();
  const markdown = [
    '# 总览',
    '```md',
    '# 代码里的伪标题',
    '```',
    '## 交易计划',
    '### 风险提示',
  ].join('\n');

  const headings = JSON.parse(JSON.stringify(extractMarkdownHeadings(markdown)));
  assert.deepEqual(headings, [
    { level: 1, text: '总览', id: 'note-heading-0' },
    { level: 2, text: '交易计划', id: 'note-heading-1' },
    { level: 3, text: '风险提示', id: 'note-heading-2' },
  ]);

  const preview = renderMarkdown(markdown);
  assert.match(preview, /<h1 id="note-heading-0">总览<\/h1>/);
  assert.match(preview, /<h2 id="note-heading-1">交易计划<\/h2>/);
  assert.match(preview, /<h3 id="note-heading-2">风险提示<\/h3>/);
  assert.match(preview, /<pre><code class="lang-md"># 代码里的伪标题/);
  assert.doesNotMatch(preview, /id="note-heading-3"/);
});

test('notes keep file and heading navigation in fixed sidebar tabs with folder controls', () => {
  assert.match(html, /data-page="notes"[^>]*title="个人笔记"/);
  assert.match(html, /<span class="app-tab-label">个人笔记<\/span>/);
  assert.match(html, /\.note-sidebar\{position:sticky;top:66px/);
  assert.match(html, /\.note-toolbar\{position:sticky;z-index:25;top:66px/);
  assert.match(html, /id="note-files-tab"[^>]*role="tab"[^>]*>文件列表<\/button>/);
  assert.match(html, /id="note-headings-tab"[^>]*role="tab"[^>]*>标题导航<\/button>/);
  assert.match(html, /id="note-toc-list"[^>]*aria-label="当前笔记标题导航"/);
  assert.match(html, /id="note-folder-list"/);
  assert.match(html, /onclick="createNoteFolder\(\)"/);
  assert.match(html, /id="note-create-folder-select"[^>]*onchange="setNoteCreateFolder\(this\.value\)"/);
  assert.match(html, />新建\/导入到<select/);
  assert.match(html, /id="note-folder-select"[^>]*onchange="moveCurrentNoteToFolder\(this\.value\)"/);
  assert.match(html, />归类到<select/);
  assert.match(html, /async function createNoteFolder\(\)/);
  assert.match(html, /async function renameNoteFolder\(folderId\)/);
  assert.match(html, /async function deleteNoteFolder\(folderId\)/);
  assert.match(html, /笔记会移到“未分类”，不会被删除/);
  assert.doesNotMatch(html, /note-toc-popover|toggleNoteToc/);
});

test('personal notes can export Markdown and open a secured standalone reader', () => {
  assert.match(html, /onclick="exportCurrentNote\(\)"[^>]*>⇩ 导出 Markdown/);
  assert.match(html, /onclick="openCurrentNoteInWindow\(\)"[^>]*>↗ 新窗口打开/);
  assert.match(html, /async function exportCurrentNote\(\)/);
  assert.match(html, /async function openCurrentNoteInWindow\(\)/);
  assert.match(html, /function noteExportFileName\(title\)/);
  assert.match(noteReaderHtml, /<script src="\/reference-reader\.js"><\/script>/);
  assert.match(noteReaderHtml, /<script src="\/note-reader\.js"><\/script>/);
  assert.match(noteReaderScript, /fetch\(`\/api\/notes\/\$\{encodeURIComponent\(noteId\)\}`/);
  assert.match(noteReaderScript, /ReferenceReader\.renderMarkdown/);
  assert.match(noteReaderHtml, /id="note-reader-font-decrease"/);
  assert.match(noteReaderHtml, /id="note-reader-font-increase"/);
  assert.match(noteReaderHtml, /--reader-font-scale:1/);
  assert.match(noteReaderHtml, /grid-template-columns:minmax\(180px,220px\) minmax\(0,1fr\)/);
  assert.doesNotMatch(noteReaderHtml, /max-width:1110px/);
  assert.match(noteReaderScript, /FONT_SCALE_STORAGE_KEY = 'stock_note_reader_font_scale_v1'/);
  assert.match(noteReaderScript, /FONT_SCALE_MIN = 0\.85/);
  assert.match(noteReaderScript, /FONT_SCALE_MAX = 1\.8/);
  assert.match(noteReaderScript, /function applyFontScale\(value, persist = false\)/);
  assert.doesNotThrow(() => new Function(noteReaderScript));
});

test('brand navigation returns home without reloading the current application', () => {
  assert.match(html, /class="app-brand"[^>]*href="\/"[^>]*onclick="handleAppBrandClick\(event\)"/);
  const start = html.indexOf('function handleAppBrandClick');
  const end = html.indexOf('async function loadReferenceDocument', start);
  assert.ok(start >= 0 && end > start);
  const pages = [];
  const context = { switchAppPage:page => pages.push(page) };
  vm.createContext(context);
  vm.runInContext(html.slice(start, end), context);

  let prevented = false;
  context.handleAppBrandClick({ button:0, metaKey:false, ctrlKey:false, shiftKey:false, altKey:false, preventDefault:() => { prevented = true; } });
  assert.equal(prevented, true);
  assert.deepEqual(pages, ['market']);

  prevented = false;
  context.handleAppBrandClick({ button:0, metaKey:true, ctrlKey:false, shiftKey:false, altKey:false, preventDefault:() => { prevented = true; } });
  assert.equal(prevented, false);
  assert.deepEqual(pages, ['market']);
});

test('note heading navigation scrolls the selected preview heading into view', () => {
  const start = html.indexOf('function jumpToNoteHeading');
  const end = html.indexOf('function setNoteView', start);
  assert.ok(start >= 0 && end > start);
  let selector = '';
  let scrollOptions = null;
  const heading = { scrollIntoView:options => { scrollOptions = options; } };
  const preview = { querySelector:value => { selector = value; return heading; } };
  const context = {
    noteViewMode:'split',
    document:{ getElementById:id => id === 'note-preview' ? preview : null },
    setNoteView() {},
  };
  vm.createContext(context);
  vm.runInContext(html.slice(start, end), context);
  context.jumpToNoteHeading('note-heading-2');
  assert.equal(selector, '[id="note-heading-2"]');
  assert.deepEqual(JSON.parse(JSON.stringify(scrollOptions)), { behavior:'smooth', block:'start', inline:'nearest' });
});

test('sidebar groups navigation and supports collapse on desktop plus overlay on mobile', () => {
  const navStart = html.indexOf('<div class="app-nav-inner">');
  const navEnd = html.indexOf('</nav>', navStart);
  const nav = html.slice(navStart, navEnd);
  const referenceIndex = nav.indexOf('data-page="reference"');
  const chatIndex = nav.indexOf('id="chat-entry-btn"');
  const researchGroup = nav.indexOf('id="sidebar-group-research"');
  const aiGroup = nav.indexOf('id="sidebar-group-ai"');
  const communityGroup = nav.indexOf('id="sidebar-group-community"');
  assert.ok(referenceIndex > researchGroup);
  assert.ok(nav.indexOf('id="ai-entry-btn"') > aiGroup);
  assert.ok(nav.indexOf('id="user-ai-models-entry"') > aiGroup);
  assert.ok(chatIndex > communityGroup);
  assert.ok(nav.indexOf('class="sidebar-collapse"') < nav.indexOf('<div class="sidebar-scroll">'));
  assert.match(nav, /id="admin-navigation" hidden/);
  assert.match(nav, /<svg class="app-tab-icon"/);
  assert.doesNotMatch(nav, /<span class="app-tab-icon">/);
  assert.match(html, /class="sidebar-mobile-icon"/);
  assert.match(html, /SIDEBAR_COLLAPSED_STORAGE_KEY/);
  assert.match(html, /function toggleSidebar\(\)/);
  assert.match(html, /body\.sidebar-collapsed/);
  assert.match(html, /@media\(max-width:860px\).*sidebar-open/s);
  assert.match(html, /id="sidebar-mobile-toggle"/);
  assert.match(html, /id="sidebar-hover-label" role="tooltip"/);
  assert.match(html, /item\.addEventListener\('pointerenter', showTooltip\)/);
  assert.match(html, /item\.removeAttribute\('title'\)/);
  assert.match(html, /body\.sidebar-collapsed \.account-trigger\{width:48px;height:48px/);
  assert.match(html, /<section class="app-page" id="page-reference">/);
  assert.match(html, /href="\/reference\.html" target="_blank" rel="noopener noreferrer"/);
});

test('mobile market view prioritizes core actions and keeps a visible page identity', () => {
  assert.match(html, /class="mobile-app-bar"[^>]*aria-label="移动端页面标题"/);
  assert.match(html, /id="mobile-page-title">自选行情<\/strong>/);
  assert.match(html, /id="mobile-tools-toggle"[^>]*aria-expanded="false"[^>]*aria-controls="market-secondary-tools"/);
  assert.match(html, /id="market-secondary-tools"/);
  assert.match(html, /function toggleMobileMarketTools\(\)/);
  assert.match(html, /\.market-secondary-tools\{display:none;grid-template-columns:/);
  assert.match(html, /\.market-secondary-tools\.open\{display:grid\}/);
  assert.match(html, /mobileTitle\.textContent = activeTab/);
});

test('watchlist keeps prior quotes visible while clearly marking degraded data', () => {
  assert.match(html, /X-Stock-Quote-Status/);
  assert.match(html, /X-Stock-Stale-Symbols/);
  assert.match(html, /index<marketSymbols\.length; index\+=100/);
  assert.match(html, /Object\.assign\(\{\}, lastRawQuoteData, freshData\)/);
  assert.match(html, /staleQuoteSymbols = new Set/);
  assert.match(html, /quote-state-badge/);
  assert.match(html, /网络离线 · 保留现有行情/);
  assert.match(html, /刷新失败 · 保留现有行情/);
  assert.match(html, /class="watchlist-empty"/);
});

test('site recommendations open a searchable right-side directory with safe new-tab links', () => {
  assert.match(html, /data-page="sites"[^>]*onclick="switchAppPage\('sites'\)"/);
  assert.match(html, /id="site-recommendations"[^>]*onmouseenter="showSiteRecommendationsPreview\(\)"/);
  assert.match(html, /id="site-recommendation-menu"[^>]*aria-label="推荐站点预览"/);
  assert.match(html, /function renderSiteRecommendationsPreview\(\)/);
  assert.match(html, /function positionSiteRecommendationsPreview\(\)/);
  assert.match(html, /site-recommendation-menu,body\.sidebar-collapsed \.site-recommendation-menu\{position:fixed/);
  assert.match(html, /document\.body\.appendChild\(siteMenu\)/);
  assert.match(html, /body\{overflow-x:clip\}/);
  assert.match(html, /\.app-nav:has\(#site-recommendations:hover\)/);
  assert.match(html, /id="page-sites"/);
  assert.match(html, /id="site-directory-search"[^>]*oninput="filterSiteDirectory\(\)"/);
  assert.match(html, /id="site-directory-grid"/);
  assert.match(html, /\.site-directory-grid\{display:grid/);
  assert.match(html, /apiRequest\('\/api\/site-recommendations'/);
  assert.match(html, /link\.target = '_blank'/);
  assert.match(html, /link\.rel = 'noopener noreferrer'/);

  const start = html.indexOf('function safeRecommendedSiteUrl');
  const end = html.indexOf('function renderSiteDirectory', start);
  assert.ok(start >= 0 && end > start);
  const context = { URL };
  vm.createContext(context);
  vm.runInContext(html.slice(start, end), context);
  assert.equal(context.safeRecommendedSiteUrl('https://pro.momoyu.cc'), 'https://pro.momoyu.cc/');
  assert.equal(context.safeRecommendedSiteUrl('javascript:alert(1)'), '');
  assert.equal(context.safeRecommendedSiteUrl('/relative'), '');
});

test('reference reader escapes source HTML and generates stable unique anchors', () => {
  const context = {};
  context.window = context;
  vm.createContext(context);
  vm.runInContext(referenceReaderScript, context);

  const rendered = context.ReferenceReader.renderMarkdown([
    '# <script>alert(1)</script>',
    '## 重复标题',
    '## 重复标题',
    '正文 <img src=x onerror=alert(1)>',
  ].join('\n'));

  assert.doesNotMatch(rendered, /<script>|<img/);
  assert.match(rendered, /&lt;script&gt;alert\(1\)&lt;\/script&gt;/);
  assert.match(rendered, /id="reference-重复标题"/);
  assert.match(rendered, /id="reference-重复标题-2"/);
  assert.match(rendered, /&lt;img src=x onerror=alert\(1\)&gt;/);
});

test('reference documents expose an administrator-managed multi-document reader', () => {
  assert.match(html, /data-page="reference"[^>]*>.*参考文档/s);
  assert.match(html, /id="reference-document-select"/);
  assert.match(referenceReaderScript, /\/api\/reference-documents/);
  assert.match(html, /id="page-admin-reference"/);
  assert.match(html, /id="admin-reference-form"/);
  assert.match(html, /id="admin-reference-content"/);
  assert.match(html, /data-admin-reference-mode="split"/);
  assert.match(html, /id="admin-reference-preview"/);
  assert.match(html, /function setAdminReferenceEditorMode\(mode = 'split'\)/);
  assert.match(html, /function updateAdminReferencePreview\(\)/);
  assert.match(html, /handleAdminReferenceEditorKeydown\(event\)/);
  assert.match(html, /loadAdminReferenceDocuments\(force = false\)/);
  assert.match(html, /importAdminReferenceFile\(event\)/);
  assert.match(html, /\/api\/admin\/reference-documents/);
  assert.match(referenceHtml, /id="reference-document-select"/);
  assert.match(referenceReaderScript, /fetchDocumentList/);
  assert.match(referenceReaderScript, /selectedDocumentId/);
  assert.match(referenceReaderScript, /const selected = queryId \|\| selector\?\.value/);
  assert.doesNotMatch(referenceReaderScript, /selector\.disabled = documents\.length <= 1/);
});

test('reference document table of contents explicitly scrolls to the selected heading', () => {
  assert.match(referenceReaderScript, /link\.addEventListener\('click', event =>/);
  assert.match(referenceReaderScript, /event\.preventDefault\(\)/);
  assert.match(referenceReaderScript, /heading\.scrollIntoView\(\{ behavior:'smooth', block:'start', inline:'nearest' \}\)/);
});

test('standalone and in-page reference views share the same renderer', () => {
  assert.match(html, /<script src="\/reference-reader\.js"><\/script>/);
  assert.match(referenceHtml, /<script src="\/reference-reader\.js"><\/script>/);
  assert.match(referenceHtml, /ReferenceReader\.mount\(\{article:'document',toc:'toc-links',selector:'reference-document-select',download:'reference-download-link'\}\)/);
  assert.doesNotMatch(referenceHtml, /function renderMarkdown/);
});

test('all app pages support direct URL navigation and browser history', () => {
  assert.match(html, /const APP_PAGES = \['market','boards','limit-pools','capital-flow','derivatives','funds','ipo','alerts','notes','reference','sites','ai','user-ai-models','admin-users','admin-sites','admin-reference','admin-ai'\]/);
  assert.match(html, /let activeAppPage = APP_PAGES\.includes\(requestedAppPage\)\s*\? requestedAppPage\s*: 'market';/);
  assert.match(html, /return APP_PAGES\.includes\(page\) \? page : 'market';/);
  assert.match(html, /if \(page === 'market'\) url\.searchParams\.delete\('page'\);/);
  assert.match(html, /document\.title = '深度学习';/);
  assert.doesNotMatch(html, /APP_PAGE_TITLES/);
  assert.match(html, /history\.pushState\(\{ page \}, '', url\)/);
  assert.match(html, /addEventListener\('popstate'/);
  assert.match(html, /aria-current/);
});

test('market hub groups limit pools with the other market views and guards data loading', () => {
  assert.match(html, /data-page="boards"[^>]*data-market-hub="true"[^>]*onclick="switchAppPage\('boards'\)"/);
  assert.match(html, /id="market-hub-navigation"/);
  assert.match(html, /\.market-hub-navigation\[hidden\]\{display:none!important\}/);
  assert.match(html, /data-market-hub-page="boards"[^>]*onclick="switchAppPage\('boards'\)"/);
  assert.match(html, /data-market-hub-page="limit-pools"[^>]*onclick="switchAppPage\('limit-pools'\)"/);
  assert.match(html, /data-market-hub-page="capital-flow"[^>]*onclick="switchAppPage\('capital-flow'\)"/);
  assert.match(html, /data-market-hub-page="funds"[^>]*onclick="switchAppPage\('funds'\)"/);
  assert.match(html, /const MARKET_HUB_PAGES = new Set\(\['boards','limit-pools','capital-flow','funds','precious-metals'\]\)/);
  assert.match(html, /marketHubNavigation\.hidden = !MARKET_HUB_PAGES\.has\(page\)/);
  assert.match(html, /id="page-limit-pools"/);
  assert.match(html, /id="limit-up-count"/);
  assert.match(html, /id="limit-down-count"/);
  assert.match(html, /function setLimitPoolView\(view\)/);
  assert.match(html, /fetch\(`\/api\/limit-pools\$\{force \? '\?refresh=1' : ''\}`\)/);
  assert.match(serverSource, /pathname === '\/api\/limit-pools'/);
  assert.match(serverSource, /allowLimitPoolRequest/);
  assert.match(serverSource, /getTopicZTPool/);
  assert.match(serverSource, /getTopicDTPool/);
});

test('board market page exposes sector categories, rankings, and stock drill-down', () => {
  assert.match(html, /data-page="boards"[^>]*onclick="switchAppPage\('boards'\)"/);
  assert.match(html, /id="page-boards"/);
  assert.match(html, /data-board-type="industry"/);
  assert.match(html, /data-board-type="concept"/);
  assert.match(html, /data-board-type="region"/);
  assert.match(html, /涨幅前十/);
  assert.match(html, /跌幅前十/);
  assert.match(html, /资金流入前五/);
  assert.match(html, /function openBoardStock\(symbol\)/);
  assert.match(html, /function openStockBoard\(board\)/);
  assert.match(html, /async function stockBoardExists\(board, type\)/);
  assert.match(html, /function openStockBoardByIndex\(index\)/);
  assert.match(html, /stock-board-tag clickable/);
  const stockBoardJumpStart = html.indexOf('async function openStockBoard(board)');
  const stockBoardJumpEnd = html.indexOf('function openStockBoardByIndex', stockBoardJumpStart);
  assert.match(html.slice(stockBoardJumpStart, stockBoardJumpEnd), /search\.value = board\.name; filterBoardList\(\)/);
  assert.match(html.slice(stockBoardJumpStart, stockBoardJumpEnd), /const exists = await stockBoardExists\(board, targetType\)/);
  assert.match(html.slice(stockBoardJumpStart, stockBoardJumpEnd), /板块行情中未找到/);
  assert.doesNotMatch(html.slice(stockBoardJumpStart, stockBoardJumpEnd), /selectBoard\(matched\.code\)/);
  assert.match(html, /id="stock-board-context"/);
  assert.match(html, /function loadStockBoards\(sym\)/);
  assert.match(html, /id="modal-watchlist-btn"[^>]*onclick="openWatchlistAddDialog\(modalSym\)"/);
  assert.match(html, /id="watchlist-add-mask"/);
  assert.match(html, /id="watchlist-add-groups"/);
  assert.match(html, /function openWatchlistAddDialog\(sym\)/);
  assert.match(html, /function confirmWatchlistAdd\(\)/);
  assert.match(serverSource, /const BOARD_TYPES = \{/);
  assert.match(serverSource, /pathname === '\/api\/boards'/);
  assert.match(serverSource, /pathname === '\/api\/board'/);
  assert.match(serverSource, /pathname === '\/api\/stock-boards'/);
  assert.match(serverSource, /CompanySurveyAjax\?code=/);

  const start = html.indexOf('function boardNumber');
  const end = html.indexOf('function filteredBoardRows', start);
  assert.ok(start >= 0 && end > start);
  const context = {
    sign:value => Number(value) > 0 ? '+' : '',
    cls:value => Number(value) > 0 ? 'up' : Number(value) < 0 ? 'down' : 'flat',
  };
  vm.createContext(context);
  vm.runInContext(`${html.slice(start, end)}\nthis.boardPctForTest = boardPct; this.boardMoneyForTest = boardMoney;`, context);
  assert.equal(context.boardPctForTest(3.2), '+3.20%');
  assert.equal(context.boardPctForTest(-1.25), '-1.25%');
  assert.equal(context.boardMoneyForTest(123000000), '+1.23亿');
});

test('capital flow radar exposes market, board, stock, history and intraday views', () => {
  assert.match(html, /data-market-hub-page="capital-flow"[^>]*onclick="switchAppPage\('capital-flow'\)"/);
  assert.match(html, /id="page-capital-flow"/);
  assert.match(html, /id="capital-market-chart"/);
  assert.match(html, /id="capital-board-ranking"/);
  assert.match(html, /id="capital-stock-ranking"/);
  assert.match(html, /data-capital-board-period="3d"/);
  assert.match(html, /data-capital-stock-period="10d"/);
  assert.match(html, /function capitalFlowChartSvg\(rows, key = 'time'\)/);
  assert.match(html, /function openCapitalBoardHistory\(code\)/);
  assert.match(html, /function detectFundFlowAnomaly\(sym, quote, flow\)/);
  assert.match(html, /连续净流入/);
  assert.match(serverSource, /pathname === '\/api\/capital-flow\/rankings'/);
  assert.match(serverSource, /pathname === '\/api\/capital-flow\/market'/);
  assert.match(serverSource, /pathname === '\/api\/capital-flow\/history'/);
  assert.match(serverSource, /pathname === '\/api\/capital-flow\/intraday'/);
  assert.match(serverSource, /CAPITAL_FLOW_RATE_LIMIT_MAX/);
  assert.match(html, /function renderCapitalRanking\(scope, rows, container\)/);
  assert.match(html, /tbody\.appendChild\(rowNode\)/);
  assert.match(html, /loadCapitalFlow\(false, \{ background:true \}\)/);
  assert.doesNotMatch(html, /capitalFlowLoaded = false; loadCapitalFlow\(\)/);
});

test('derivatives page exposes CFFEX basis, US overnight futures, sessions and filtered news', () => {
  assert.match(html, /data-page="derivatives"[^>]*onclick="switchAppPage\('derivatives'\)"/);
  assert.match(html, /id="page-derivatives"/);
  assert.match(html, /id="cffex-quotes"/);
  assert.match(html, /id="us-futures-quotes"/);
  assert.match(html, /id="futures-news"/);
  assert.match(html, /id="us-night-news"/);
  assert.match(html, /function newYorkSessionInfo\(now = new Date\(\)\)/);
  assert.match(html, /基差 = 期货 − 现货指数/);
  assert.match(serverSource, /pathname === '\/api\/derivatives\/overview'/);
  assert.match(serverSource, /const CFFEX_NODES = \{ IF:'qz_qh', IH:'szgz_qh', IC:'zzgz_qh', IM:'im_qh' \}/);
  assert.match(serverSource, /DERIVATIVES_RATE_LIMIT_MAX/);
});

test('global index cards open a quote detail with market-wide data for mainland benchmarks', () => {
  assert.match(html, /function openMarketIndex\(code\)/);
  assert.match(html, /function isGlobalIndexSymbol\(symbol\)/);
  assert.match(html, /function isMainlandMarketIndex\(symbol\)/);
  assert.match(html, /data-tab="market"[^>]*>市场总览</);
  assert.match(html, /\/api\/market-overview\?code=/);
  assert.match(html, /上涨家数/);
  assert.match(html, /涨停家数/);
  assert.match(html, /沪深主力资金/);
  assert.match(html, /class="market-card \$\{trend\}" data-code="\$\{code\}" onclick="openMarketIndex\('\$\{code\}'\)"/);
  assert.doesNotMatch(html, /market-card-open/);
  assert.match(html, /全球指数 ·/);
  assert.match(html, /isIndex \? 'kline' : 'minute'/);
  assert.match(html, /指数行情可查看分时与日 K 线/);
  assert.match(html, /日内振幅/);
  assert.match(html, /行情时间/);
  assert.match(html, /symbol:'r_hkHSI'/);
  assert.match(html, /symbol:'usIXIC'/);
});

test('A-share detail exposes realtime order-book signals and refresh polling', () => {
  assert.match(html, /data-tab="orderBook"[^>]*>盘口信号<\/div>/);
  assert.match(html, /id="orderbook-panel"/);
  assert.match(html, /fetch\(`\/api\/order-book\?symbol=/);
  assert.match(html, /setInterval\(\(\) => \{ if \(!document\.hidden && currentTab === 'orderBook'\)/);
  assert.match(html, /五档挂单/);
});

test('stock minute chart labels each market lunch break without separating the curve', () => {
  assert.match(html, /function findMinuteSessionBreak\(data\)/);
  assert.match(html, /function minuteTimeToMinutes\(value\)/);
  assert.match(html, /const isMiddayBreak = closeMinutes >= 10 \* 60 \+ 30/);
  assert.match(html, /function drawMinuteSessionBreak\(ctx, sessionBreak/);
  assert.match(html, /const label = `\$\{sessionBreak\.closeTime\} \/ \$\{sessionBreak\.openTime\}`/);
  assert.match(html, /const sessionX = sessionBreak/);
  assert.doesNotMatch(html, /const sessionGap = sessionBreak/);
});

test('chart crosshair snaps its vertical value to the selected horizontal data node', () => {
  const start = html.indexOf('function drawCrosshair');
  const end = html.indexOf('function chartNumber', start);
  assert.ok(start >= 0 && end > start);
  const crosshairSource = html.slice(start, end);
  assert.match(crosshairSource, /const value = chartState\.type === 'minute' \? point\.price : chartState\.type === 'fundFlow' \? point\.mainNet : point\.close/);
  assert.match(crosshairSource, /const x = layout\.xFor\(index\), y = layout\.py\(value\)/);
  assert.match(crosshairSource, /const yLabel = chartState\.type === 'fundFlow' \? fundAxisAmount\(value\) : value\.toFixed\(2\)/);
  assert.doesNotMatch(crosshairSource, /pointerY|valueForY/);
});

test('chart hover shows selected node details beside the pointer and in the chart header', () => {
  assert.match(html, /id="chart-hover-tooltip" role="tooltip"/);
  assert.match(html, /function chartTooltipDetail\(index\)/);
  assert.match(html, /function showChartHoverTooltip\(event, index\)/);
  assert.match(html, /const localX = event\.clientX - panelRect\.left/);
  assert.match(html, /showChartHoverTooltip\(event, chartState\.hoverIndex\)/);
  const start = html.indexOf('function updateChartHover');
  const end = html.indexOf('const chartPointers', start);
  assert.ok(start >= 0 && end > start);
  const hoverSource = html.slice(start, end);
  assert.match(hoverSource, /updateChartInfo\(chartState\.hoverIndex\)/);
  assert.match(hoverSource, /updateChartInfo\(chartState\.data\.length - 1\)/);
});

test('K line volume pane includes five and ten period volume moving averages', () => {
  assert.match(html, /fullVolumeMa5: \[\], fullVolumeMa10: \[\]/);
  assert.match(html, /movingAverage\(chartState\.fullData, 5, 'volume'\)/);
  assert.match(html, /movingAverage\(chartState\.fullData, 10, 'volume'\)/);
  assert.match(html, /drawAverageLine\(ctx, chartState\.volumeMa5, xFor, vy, '#f0883e'\)/);
  assert.match(html, /drawAverageLine\(ctx, chartState\.volumeMa10, xFor, vy, '#56d364'\)/);
  assert.match(html, /'VOL MA5'/);
  assert.match(html, /'VOL MA10'/);
  assert.match(html, /const H = 340;/);
  assert.match(html, /const volumeLegendH = 16;/);
  assert.match(html, /const volumeBarsTop = volTop \+ volumeLegendH;/);
});

test('K line supports selectable 5/10/20/60/120/250 day moving averages', () => {
  assert.match(html, /id="ma-indicator-bar" aria-label="日线均线"/);
  [5, 10, 20, 60, 120, 250].forEach(period => {
    assert.match(html, new RegExp(`data-ma-period="${period}"`));
    assert.match(html, new RegExp(`toggleKlineMa\\(${period}, this.checked\\)`));
    assert.match(html, new RegExp(`fullMa${period}`));
    assert.match(html, new RegExp(`movingAverage\\(chartState\\.fullData, ${period}\\)`));
  });
  assert.match(html, /DEFAULT_KLINE_MA_VISIBILITY = \{ 5:true, 10:true, 20:true, 60:false, 120:false, 250:false \}/);
  assert.match(html, /visibleMaPeriods = KLINE_MA_PERIODS\.filter\(period => chartState\.maVisibility\[period\]\)/);
  assert.match(html, /ma-indicator-bar'\)\.classList\.toggle\('visible', currentTab === 'kline'\)/);
});

test('A-share detail exposes resilient, lazily loaded F10 profile, financials, events and linked news', () => {
  assert.match(html, /data-tab="information"[^>]*>简况 \/ F10</);
  assert.match(html, /id="stock-information-panel"/);
  assert.match(html, /data-stock-info-section="overview"/);
  assert.match(html, /data-stock-info-section="financials"/);
  assert.match(html, /data-stock-info-section="events"/);
  assert.match(html, /data-stock-info-section="news"/);
  assert.match(html, /\/api\/stock-information\?symbol=/);
  assert.match(html, /&section=\$\{encodeURIComponent\(stockInformationSection\)\}/);
  assert.match(html, /function switchStockInformationSection\(section\)/);
  assert.match(html, /function renderStockProfile\(profile\)/);
  assert.match(html, /function renderBusinessAnalysis\(rows\)/);
  assert.match(html, /function renderHolderNumber\(holder\)/);
  assert.match(html, /function earningsForecastComparison\(row, forecast\)/);
  assert.match(html, /业绩预告对比/);
  assert.match(html, /holder\.holderChangeRatio\) > 0 \? 'up' : Number\(holder\.holderChangeRatio\) < 0 \? 'down'/);
  assert.match(html, /股本与股东/);
  assert.match(html, /经营分析/);
  assert.match(html, /分红、回购与资本运作/);
  assert.match(html, /机构观点与评级/);
  assert.match(html, /公司简况/);
  assert.match(html, /本站不复制新闻正文/);
  assert.match(html, /巨潮资讯/);
  assert.match(html, /function trustedStockInfoUrl\(value\)/);
  assert.match(serverSource, /pathname === '\/api\/stock-information'/);
  assert.match(serverSource, /allowStockInformationRequest\(req, res\)/);
  assert.match(serverSource, /requestedSection = String\(urlObj\.searchParams\.get\('section'\)/);
  assert.match(serverSource, /overview:\[/);
  assert.match(serverSource, /financials:\[\['financials'/);
  assert.match(serverSource, /\['earningsForecasts', '业绩预告', loadStockEarningsForecasts\]/);
  assert.match(serverSource, /events:\[\['announcements'/);
  assert.match(serverSource, /news:\[\['news'/);
  assert.match(serverSource, /Promise\.allSettled\(requested\.map/);
  assert.match(serverSource, /目前资讯财报仅支持沪深 A 股/);
  assert.match(serverSource, /\['profile', '公司简况', loadStockProfile\]/);
});

test('Hong Kong and US watchlist symbols generate intraday K lines from minute data', () => {
  assert.match(html, /function supportsMinuteKline\(sym\)/);
  assert.match(html, /aggregateMinuteKlineRows\(stockData\.data\?\.data \|\| \[\], date, period\)/);
  assert.match(html, /基于当日分时行情生成，暂不提供跨日分钟历史/);
  assert.match(html, /t\.dataset\.tab === 'minuteK' && !supportsMinuteKline\(sym\)/);

  const start = html.indexOf('function parseMinuteRows');
  const end = html.indexOf('function parseKlineRows', start);
  assert.ok(start >= 0 && end > start);
  const context = {};
  vm.createContext(context);
  vm.runInContext(`${html.slice(start, end)}\nthis.aggregateMinuteKlineRowsForTest = aggregateMinuteKlineRows;`, context);
  const bars = JSON.parse(JSON.stringify(context.aggregateMinuteKlineRowsForTest([
    '0930 100 10 1000', '0931 102 30 3000', '0934 101 50 5000', '0935 103 80 8000',
  ], '20260819', 'm5')));
  assert.deepEqual(bars, [
    ['202608190930', 100, 101, 102, 100, 50],
    ['202608190935', 103, 103, 103, 103, 30],
  ]);
});

test('historical minute K lines can be opened from daily candles and stepped by trading date', () => {
  assert.match(html, /id="minute-k-history-controls"/);
  assert.match(html, /onclick="stepMinuteKHistory\(-1\)"/);
  assert.match(html, /onclick="stepMinuteKHistory\(1\)"/);
  assert.match(html, /onchange="selectMinuteKHistoryDate\(this.value\)"/);
  assert.match(html, /function openMinuteKAtDate\(date\)/);
  assert.match(html, /openMinuteKAtDate\(chartState\.data\[chartState\.hoverIndex\]\?\.date\)/);
  assert.match(html, /fetch\(`/);
  assert.match(html, /api\/minute-kline\?sym=\$\{modalSym\}&period=\$\{period\}\$\{dateQuery\}/);
  assert.match(html, /function stepMinuteKHistory\(offset\)/);
  assert.match(html, /minuteKTradingDates\(\)/);
  assert.match(html, /rememberMinuteKAvailableDates\(d\.availableDates\)/);
  assert.match(html, /minuteKAvailableDates/);
  assert.match(html, /minuteKCoverageNote\(\)/);
  assert.match(html, /minuteCoverageMessage/);
  assert.match(serverSource, /pathname === '\/api\/minute-kline'/);
  assert.match(serverSource, /proxyHistoricalMinuteKline\(sym, period, date, res\)/);
  assert.match(serverSource, /proxyLatestMinuteKline\(sym, period, res\)/);
  assert.match(serverSource, /api\/qt\/stock\/kline\/get/);
  assert.match(serverSource, /const targetDate = date\.replaceAll/);
  assert.match(serverSource, /beg:windowStart\.toISOString/);
  assert.match(serverSource, /stamp\.startsWith\(targetDate\)/);
  assert.match(serverSource, /availableDates/);
  assert.match(serverSource, /minuteKlineAvailableDates/);
});

test('fund center exposes rankings, search, curves, holdings and public information drill-down', () => {
  assert.match(html, /data-market-hub-page="funds"[^>]*onclick="switchAppPage\('funds'\)"/);
  assert.match(html, /id="page-funds"/);
  assert.match(html, /id="fund-search-input"[^>]*placeholder="搜索基金名称、代码或拼音"/);
  assert.match(html, /data-fund-type="stock"/);
  assert.match(html, /id="fund-rank-period"[^>]*onchange="setFundRankPeriod\(this\.value\)"/);
  assert.match(html, /<option value="daily" selected>今日<\/option>/);
  assert.match(html, /<option value="week">近一周<\/option>/);
  assert.match(html, /<option value="month">近一月<\/option>/);
  assert.match(html, /<option value="year">近一年<\/option>/);
  assert.match(html, /data-fund-type="mixed"/);
  assert.match(html, /data-fund-type="bond"/);
  assert.match(html, /data-fund-type="index"/);
  assert.doesNotMatch(html, /data-fund-type="watchlist"/);
  assert.doesNotMatch(html, /id="fund-watchlist-btn"/);
  assert.match(html, /id="fund-market-watchlist-btn"[^>]*onclick="openFundMarketWatchlist\(\)"/);
  assert.match(html, /function openEtfFundMarket\(\)/);
  assert.match(html, /id="modal-fund-link"[^>]*onclick="openEtfFundMarket\(\)"/);
  assert.match(html, /function openFundExchangeQuote\(\)/);
  assert.match(html, /查看交易所行情/);
  assert.doesNotMatch(html, /function toggleFundWatchlist\(\)/);
  assert.match(html, /function fundQuoteFromDetail\(detail, symbol = fundMarketSymbol\(detail\)\)/);
  assert.match(html, /openWatchlistAddDialog\(symbol\)/);
  assert.match(html, /function prepareFundChart\(\)/);
  assert.match(html, /前十大重仓个股/);
  assert.match(html, /现任基金经理/);
  assert.match(html, /基金资讯与公告/);
  assert.match(html, /function safeFundInfoUrl\(value\)/);
  assert.match(html, /lastFundQuoteData\[symbol\] = lastQuoteData\[symbol\]/);
  assert.match(serverSource, /pathname === '\/api\/funds'/);
  assert.match(serverSource, /pathname === '\/api\/fund-search'/);
  assert.match(serverSource, /pathname === '\/api\/fund-detail'/);
  assert.match(serverSource, /pathname === '\/api\/fund-quotes'/);
  assert.match(serverSource, /FUND_RATE_LIMIT_MAX = 90/);
  assert.match(serverSource, /const FUND_RANK_PERIODS = \{/);
  assert.match(serverSource, /daily:\{ label:'今日', upstream:'rzf' \}/);
});

test('listed ETFs from the fund center map into realtime watchlist symbols', () => {
  const start = html.indexOf('function listedEtfSymbol');
  const end = html.indexOf('function fundMarketSymbol', start);
  assert.ok(start >= 0 && end > start);
  const context = {};
  vm.createContext(context);
  vm.runInContext(`${html.slice(start, end)}\nthis.listedEtfSymbolForTest = listedEtfSymbol;`, context);
  assert.equal(context.listedEtfSymbolForTest('513300', '纳斯达克ETF华夏'), 'sh513300');
  assert.equal(context.listedEtfSymbolForTest('159941', '纳指ETF广发'), 'sz159941');
  assert.equal(context.listedEtfSymbolForTest('501018', '南方原油LOF'), '');
  assert.equal(context.listedEtfSymbolForTest('000001', 'ETF联接基金'), '');
  assert.equal(context.listedEtfSymbolForTest('513300', '普通指数基金'), '');
});

test('legacy fund watchlist entries migrate into unified market symbols', () => {
  const start = html.indexOf('function legacyFundMarketSymbols');
  const end = html.indexOf('let _stored = null', start);
  assert.ok(start >= 0 && end > start);
  const context = {};
  vm.createContext(context);
  vm.runInContext(`${html.slice(start, end)}\nthis.legacyFundMarketSymbolsForTest = legacyFundMarketSymbols;`, context);
  const symbols = context.legacyFundMarketSymbolsForTest([
    { code:'513300', name:'纳斯达克ETF华夏' },
    { code:'513300', name:'纳斯达克ETF华夏' },
    { code:'159941', name:'纳指ETF广发' },
    { code:'not-a-fund', name:'无效项' },
    '000001',
  ]);
  assert.deepEqual(JSON.parse(JSON.stringify(symbols)), ['sh513300', 'sz159941', 'fund000001']);
});

test('ordinary funds use unified fund symbols and disclosure-based quotes', () => {
  assert.match(html, /return listedEtfSymbol\(detail\?\.code, description\) \|\| \(\/\^\\d\{6\}\$\//);
  assert.match(html, /function isFundWatchSymbol\(sym\)/);
  assert.match(html, /fetchFundWatchlistQuotes\(watchlist, forceFunds\)/);
  assert.match(html, /普通基金不适用盘中个股指标/);
});

test('add to watchlist dialog adds a stock to the chosen group and dedupes', () => {
  const start = html.indexOf('function addSymbolToGroup');
  const end = html.indexOf('function updateModalWatchlistButton', start);
  assert.ok(start >= 0 && end > start);
  const context = {};
  vm.createContext(context);
  vm.runInContext(`${html.slice(start, end)}\nthis.addSymbolToGroupForTest = addSymbolToGroup;`, context);
  const groups = [
    { id:'a', name:'默认分组', stocks:['sh600519'] },
    { id:'b', name:'长期持有', stocks:[] },
  ];
  assert.equal(context.addSymbolToGroupForTest(groups, 'b', 'sz000001'), true);
  assert.deepEqual(groups[1].stocks, ['sz000001']);
  assert.equal(context.addSymbolToGroupForTest(groups, 'a', 'sh600519'), false);
  assert.equal(context.addSymbolToGroupForTest(groups, 'missing', 'sh600519'), false);
  assert.equal(context.addSymbolToGroupForTest(groups, 'a', ''), false);
});

test('watchlist dialog syncs multi-select group membership and can remove from all groups', () => {
  assert.match(html, /type="checkbox" name="watchlist-add-group"/);
  assert.match(html, /id="watchlist-remove-all-btn"/);
  assert.match(html, /function confirmRemoveFromAllWatchlist\(\)/);
  assert.match(html, /function syncSymbolGroups\(groups, activeGroupId, sym, checkedGroupIds\)/);

  const start = html.indexOf('function addSymbolToGroup');
  const end = html.indexOf('function openWatchlistAddDialog', start);
  assert.ok(start >= 0 && end > start);
  const context = {};
  vm.createContext(context);
  vm.runInContext(`${html.slice(start, end)}\nthis.addSymbolToGroupForTest = addSymbolToGroup; this.syncSymbolGroupsForTest = syncSymbolGroups;`, context);
  const groups = [
    { id:'a', name:'默认分组', stocks:['sh600519', 'sz000001'] },
    { id:'b', name:'长期持有', stocks:['sz000001', 'hk00700'] },
  ];
  const activeStocks = groups[0].stocks;
  assert.equal(context.syncSymbolGroupsForTest(groups, 'a', 'sz000001', ['b']), true);
  assert.deepEqual(groups[0].stocks, ['sh600519']);
  assert.deepEqual(groups[1].stocks, ['sz000001', 'hk00700']);
  assert.equal(groups[0].stocks, activeStocks);
  assert.equal(context.syncSymbolGroupsForTest(groups, 'a', 'sz000001', ['a', 'b']), true);
  assert.deepEqual(groups[0].stocks, ['sh600519', 'sz000001']);
  assert.equal(context.syncSymbolGroupsForTest(groups, 'a', 'sh600519', ['a']), false);
  assert.equal(context.syncSymbolGroupsForTest(groups, 'a', 'hk00700', ['a']), true);
  assert.deepEqual(groups[1].stocks, ['sz000001']);
});

test('group manager can reorder groups and keeps boundary moves unchanged', () => {
  assert.match(html, /title="上移分组"/);
  assert.match(html, /title="下移分组"/);
  assert.match(html, /function reorderGroup\(groups, id, offset\)/);

  const start = html.indexOf('function reorderGroup');
  const end = html.indexOf('function createGroup', start);
  assert.ok(start >= 0 && end > start);
  const context = {};
  vm.createContext(context);
  vm.runInContext(`${html.slice(start, end)}\nthis.reorderGroupForTest = reorderGroup;`, context);
  const groups = [
    { id:'a', name:'默认分组', stocks:[] },
    { id:'b', name:'长期持有', stocks:[] },
    { id:'c', name:'观察', stocks:[] },
  ];
  assert.equal(context.reorderGroupForTest(groups, 'b', -1), true);
  assert.deepEqual(groups.map(group => group.id), ['b', 'a', 'c']);
  assert.equal(context.reorderGroupForTest(groups, 'c', 1), false);
  assert.equal(context.reorderGroupForTest(groups, 'missing', -1), false);
  assert.deepEqual(groups.map(group => group.id), ['b', 'a', 'c']);
});

test('transfer dialog can remove a stock from all groups', () => {
  assert.match(html, /<option value="remove">从所有分组移除<\/option>/);
  assert.match(html, /function updateTransferMode\(\)/);
  assert.match(html, /function removeSymbolFromAllGroups\(groups, symbols\)/);
  assert.match(html, /onclick="openBatchTransfer\('remove'\)"/);

  const start = html.indexOf('function removeSymbolFromAllGroups');
  const end = html.indexOf('function openTransferDialog', start);
  assert.ok(start >= 0 && end > start);
  const context = {};
  vm.createContext(context);
  vm.runInContext(`${html.slice(start, end)}\nthis.removeSymbolFromAllGroupsForTest = removeSymbolFromAllGroups;`, context);
  const groups = [
    { id:'a', name:'默认分组', stocks:['sh600519', 'sz000001'] },
    { id:'b', name:'长期持有', stocks:['sz000001', 'hk00700'] },
  ];
  context.removeSymbolFromAllGroupsForTest(groups, ['sz000001']);
  assert.deepEqual(groups[0].stocks, ['sh600519']);
  assert.deepEqual(groups[1].stocks, ['hk00700']);
});

test('watchlist rows use an explicit drag handle and support keyboard reordering', () => {
  assert.match(html, /可长按行情行后拖动，或直接拖住代码左侧把手/);
  assert.match(html, /class="drag-handle" type="button" title="拖动排序；也可用上下方向键调整"/);
  assert.match(html, /function moveWatchlistSymbol\(items, sym, offset\)/);
  assert.match(html, /tbody\.addEventListener\('keydown'/);
  assert.match(html, /autoScrollDuringRowSort/);
  assert.match(html, /press\.timer = setTimeout\(\(\) => beginRowSort\(press\), 320\)/);
  assert.match(html, /if \(sortPress \|\| sortDrag\) return;/);

  const start = html.indexOf('function moveWatchlistSymbol');
  const end = html.indexOf('function moveStockByOffset', start);
  assert.ok(start >= 0 && end > start);
  const context = {};
  vm.createContext(context);
  vm.runInContext(`${html.slice(start, end)}\nthis.moveWatchlistSymbolForTest = moveWatchlistSymbol;`, context);
  const items = ['sh600519', 'sz000001', 'hk00700'];
  assert.equal(context.moveWatchlistSymbolForTest(items, 'sz000001', -1), true);
  assert.deepEqual(items, ['sz000001', 'sh600519', 'hk00700']);
  assert.equal(context.moveWatchlistSymbolForTest(items, 'hk00700', 1), false);
  assert.equal(context.moveWatchlistSymbolForTest(items, 'missing', -1), false);
});

test('watchlist tool requests picture-in-picture directly from the click gesture and reports failures', () => {
  assert.match(html, /market-tool-label">画中画盯盘/);
  assert.match(html, /id="movable-float-btn"[^>]*onclick="openMovableFloatWindow\(\)"/);
  assert.match(html, /function pictureInPictureSupported\(\)/);
  assert.match(html, /function pictureInPictureApi\(video = stockPictureInPictureMedia\?\.video\)/);
  assert.match(html, /HTMLVideoElement\.prototype\.requestPictureInPicture/);
  assert.match(html, /HTMLVideoElement\.prototype\.webkitSetPresentationMode/);
  assert.match(html, /webkitSupportsPresentationMode\('picture-in-picture'\)/);
  assert.match(html, /function pictureInPictureApi[\s\S]*webkitSetPresentationMode[\s\S]*document\.pictureInPictureEnabled/);
  assert.match(html, /canvas\.captureStream\(5\)/);
  assert.match(html, /media\.video\.controls = true;/);
  assert.match(html, /media\.video\.srcObject = media\.stream;/);
  assert.match(html, /media\.video\.controls = false;/);
  assert.match(html, /const STOCK_PIP_CANVAS_WIDTH = 800/);
  assert.match(html, /const STOCK_PIP_CANVAS_HEIGHT = 500/);
  assert.match(html, /const STOCK_PIP_MAX_ROWS = 7/);
  assert.match(html, /700 15px ui-monospace/);
  assert.match(html, /requestPictureInPicture\(\)/);
  assert.match(html, /leavepictureinpicture/);
  assert.match(html, /function closeStockPictureInPicture\(/);
  assert.match(html, /function prepareStockPictureInPictureMedia\(\)/);
  assert.match(html, /function retryStockPictureInPictureMedia\(\)/);
  assert.match(html, /Safari 画中画正在重新准备，请稍候后再点一次/);
  assert.match(html, /prepareStockPictureInPictureMedia\(\)\.catch/);
  assert.match(html, /left:0;top:0;width:2px;height:2px;opacity:0\.01/);
  assert.match(html, /function openStandardFloatWindow\(\)/);
  assert.match(html, /function pictureInPictureStartMessage\(error\)/);
  assert.match(html, /画中画被浏览器拒绝；请关闭其他画中画窗口后重试/);
  assert.match(html, /自选盯盘 ·/);
  const pipStart = html.indexOf('async function openFloatWindow');
  const pipEnd = html.indexOf('// ============================================================\n// Notes Module', pipStart);
  assert.ok(pipStart >= 0 && pipEnd > pipStart);
  const pipStartSource = html.slice(pipStart, pipEnd);
  assert.match(pipStartSource, /state\.pipWindow = await state\.video\.requestPictureInPicture\(\)/);
  assert.match(pipStartSource, /state\.video\.webkitSetPresentationMode\('picture-in-picture'\)/);
  assert.match(pipStartSource, /STOCK_PIP_WEBKIT_NO_WINDOW/);
  assert.match(pipStartSource, /Safari 画中画未能启动，已重新准备；请稍候再点一次/);
  assert.match(pipStartSource, /retryStockPictureInPictureMedia\(\)\.catch/);
  assert.doesNotMatch(pipStartSource, /await state\.video\.play\(\)/);
  assert.doesNotMatch(pipStartSource, /openStandardFloatWindow\(\)/);
  assert.match(html, /popup=yes,width=620,height=560/);
  assert.match(html, /event\.data\?\.type === 'stock-float-open'/);
  assert.match(html, /\^\(\?:sh\|sz\|hk\|us\)\[a-zA-Z0-9\._-\]\+\$/);
  assert.match(floatHtml, /自选盯盘/);
  assert.match(floatHtml, /id="summary-up"/);
  assert.match(floatHtml, /id="summary-leader"/);
  assert.match(floatHtml, /data-sort="order"/);
  assert.match(floatHtml, /data-sort="pct"/);
  assert.match(floatHtml, /id="refresh-interval"/);
  assert.match(floatHtml, /function openStock\(symbol\)/);
  assert.match(floatHtml, /function returnToMainWindow\(\)/);
  assert.match(floatHtml, /window\.close\(\)/);
  assert.match(floatHtml, /stock-float-open/);
  assert.match(floatHtml, /quoteRefreshQueued/);
  assert.match(floatHtml, /document\.addEventListener\('visibilitychange'/);

  const start = floatHtml.indexOf('function sortFloatRows');
  const end = floatHtml.indexOf('function renderSummary', start);
  assert.ok(start >= 0 && end > start);
  const context = { sortMode:'pct' };
  vm.createContext(context);
  vm.runInContext(`${floatHtml.slice(start, end)}\nthis.sortFloatRowsForTest = sortFloatRows;`, context);
  const sorted = JSON.parse(JSON.stringify(context.sortFloatRowsForTest([
    { symbol:'sh600519', quote:{ pct:-1.2 } },
    { symbol:'usAAPL', quote:{ pct:1.8 } },
    { symbol:'sz000001', quote:null },
  ])));
  assert.deepEqual(sorted.map(item => item.symbol), ['usAAPL', 'sh600519', 'sz000001']);
});

test('web page opens the desktop client only on user action and exposes a safe download guide', () => {
  assert.match(html, /id="desktop-open-btn"[^>]*onclick="openDesktopClient\(\)"/);
  assert.match(html, /id="desktop-download-btn"[^>]*href="https:\/\/github\.com\/Sherlock-4869\/stock-desktop\/releases\/latest"/);
  assert.match(html, /id="desktop-launch-guide"/);
  assert.match(html, /https:\/\/github\.com\/Sherlock-4869\/stock-desktop\/releases\/latest/);
  const start = html.indexOf('function openDesktopClient');
  const end = html.indexOf('function applyListColorPreference', start);
  assert.ok(start >= 0 && end > start);
  const guide = { classList:{ add() {} }, querySelector:() => ({ href:'' }) };
  const context = {
    activeGroupId:'g_default',
    DESKTOP_DOWNLOAD_URL:'https://github.com/Sherlock-4869/stock-desktop/releases/latest',
    document:{ getElementById:id => id === 'desktop-launch-guide' ? guide : null },
    window:{ location:{ href:'' } },
    showToast() {},
    encodeURIComponent,
  };
  vm.createContext(context);
  vm.runInContext(html.slice(start, end), context);
  context.openDesktopClient();
  assert.equal(context.window.location.href, 'stockwatch://watch?group=g_default');
  context.openDesktopClient('sh600519');
  assert.equal(context.window.location.href, 'stockwatch://stock?symbol=sh600519');
});

test('IPO calendar labels each stock board', () => {
  assert.match(html, /class="ipo-board">\$\{escapeHtml\(ipoBoard\(item\)\)\}/);
  const start = html.indexOf('function ipoBoard');
  const end = html.indexOf('async function fetchIpos', start);
  assert.ok(start >= 0 && end > start);
  const context = {};
  vm.createContext(context);
  vm.runInContext(`${html.slice(start, end)}\nthis.ipoBoardForTest = ipoBoard;`, context);
  assert.equal(context.ipoBoardForTest({ code:'301001' }), '创业板');
  assert.equal(context.ipoBoardForTest({ code:'301001', board:'非科创板' }), '创业板');
  assert.equal(context.ipoBoardForTest({ code:'001001', board:'非科创板' }), '深市主板');
  assert.equal(context.ipoBoardForTest({ code:'688001' }), '科创板');
  assert.equal(context.ipoBoardForTest({ code:'603001' }), '沪市主板');
  assert.equal(context.ipoBoardForTest({ code:'001001' }), '深市主板');
  assert.equal(context.ipoBoardForTest({ board:'上海证券交易所主板' }), '沪市主板');
});

test('IPO calendar separates stock and convertible-bond records into tabs', () => {
  assert.match(html, /role="tablist" aria-label="打新类型"/);
  assert.match(html, /data-ipo-type="stock"/);
  assert.match(html, /data-ipo-type="bond"/);
  assert.match(html, /function setIpoType\(type\)/);
  assert.match(html, /function filterIpoRows\(rows, type, filter\)/);

  const start = html.indexOf('function filterIpoRows');
  const end = html.indexOf('function renderIpoTypeTabs', start);
  assert.ok(start >= 0 && end > start);
  const context = { ipoStatus:item => item.status };
  vm.createContext(context);
  vm.runInContext(`${html.slice(start, end)}\nthis.filterIpoRowsForTest = filterIpoRows;`, context);
  const rows = [
    { type:'stock', applyDate:'2026-08-21', status:{ key:'upcoming' } },
    { type:'bond', applyDate:'2026-08-22', status:{ key:'upcoming' } },
    { type:'stock', applyDate:'2026-08-20', status:{ key:'today' } },
  ];
  assert.equal(context.filterIpoRowsForTest(rows, 'stock', 'all').length, 2);
  assert.equal(context.filterIpoRowsForTest(rows, 'bond', 'all').length, 1);
  assert.equal(context.filterIpoRowsForTest(rows, 'stock', 'today').length, 1);
});

test('IPO calendar expands a sanitized offering detail card using public fields', () => {
  assert.match(html, /class="ipo-row-summary" type="button" onclick="toggleIpoDetails/);
  assert.match(html, /function toggleIpoDetails\(detailId, control\)/);
  assert.match(html, /class="ipo-details" id="\$\{detailId\}" hidden/);
  assert.match(html, /\.ipo-details\[hidden\]\{display:none!important\}/);
  assert.match(html, /body\.sidebar-collapsed \.sidebar-group-toggle\{[^}]*border:1px solid #30363d/);
  assert.match(serverSource, /const columns = 'ALL';/);
  assert.match(serverSource, /recommendOrg:row\.RECOMMEND_ORG/);
  assert.match(serverSource, /mainBusiness:row\.MAIN_BUSINESS/);

  const start = html.indexOf('function ipoPresent');
  const end = html.indexOf('async function fetchIpos', start);
  assert.ok(start >= 0 && end > start);
  const context = {
    escapeHtml(value) {
      return String(value).replace(/[&<>"']/g, character => ({
        '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
      })[character]);
    },
    dateKey(value) { return String(value).slice(0, 10); },
  };
  vm.createContext(context);
  vm.runInContext(`${html.slice(start, end)}\nthis.ipoDetailsMarkupForTest = ipoDetailsMarkup;`, context);
  const detail = context.ipoDetailsMarkupForTest({
    price: 12.34, issuePe: 20, industryPe: 25, issueShares: 3000,
    onlineIssueShares: 1000000, upperLimit: 20000, requiredMarketCap: 15,
    recommendOrg: '测试保荐机构', mainBusiness: '<img src=x onerror=alert(1)>',
  });
  assert.match(detail, /发行与申购/);
  assert.match(detail, /测试保荐机构/);
  assert.match(detail, /&lt;img src=x onerror=alert\(1\)&gt;/);
  assert.doesNotMatch(detail, /<img/);
});

test('administrator UI keeps system tools in the sidebar and provides role plus AI access management', () => {
  assert.match(html, /id="page-admin-sites"/);
  assert.match(html, /id="page-admin-reference"/);
  assert.match(html, /id="page-admin-users"/);
  assert.match(html, /id="admin-users-list"/);
  assert.match(html, /data-page="admin-users" onclick="switchAppPage\('admin-users'\)"/);
  assert.match(html, /\/api\/admin\/ai\/users/);
  assert.match(html, /function setAdminAiUserPermission\(user, canUse, button\)/);
  assert.match(html, /\/api\/admin\/users\/\$\{encodeURIComponent\(user\.id\)\}\/admin/);
  assert.match(html, /function setAdminUserRole\(user, isAdmin, button\)/);
  assert.match(html, /roleToggle\.textContent = isCurrentUser \? '当前账号' : \(user\.isAdmin \? '撤销管理员' : '授予管理员'\)/);
  assert.match(html, /id="admin-navigation" hidden/);
  assert.match(html, /data-page="admin-sites" onclick="switchAppPage\('admin-sites'\)"/);
  assert.match(html, /data-page="admin-reference" onclick="switchAppPage\('admin-reference'\)"/);
  assert.match(html, /apiRequest\('\/api\/admin\/sites'/);
  assert.match(html, /async function saveAdminSite\(event\)/);
  assert.match(html, /async function deleteAdminSite\(siteId\)/);
  assert.match(html, /id="admin-site-admin-only"[^>]*type="checkbox"/);
  assert.match(html, /isAdminOnly:document\.getElementById\('admin-site-admin-only'\)\.checked/);
  assert.match(html, /site\.isAdminOnly === true/);
  assert.match(html, /visibility\.textContent = '仅管理员可见'/);
  assert.match(html, /page === 'admin-users' \|\| page === 'admin-sites' \|\| page === 'admin-reference' \|\| page === 'admin-ai'/);
  assert.match(html, /if \(user\.isAdmin\).*管理员默认可用/s);
  const accountRenderStart = html.indexOf('function renderAccountArea');
  const accountRenderEnd = html.indexOf('function positionAccountMenu', accountRenderStart);
  assert.ok(accountRenderStart >= 0 && accountRenderEnd > accountRenderStart);
  const accountRender = html.slice(accountRenderStart, accountRenderEnd);
  assert.doesNotMatch(accountRender, /openAdmin(UserManagement|AiManagement|SiteManagement)|openUserAiModels/);
  assert.doesNotMatch(html, /name="isAdmin"|grantAdmin\(/);
});

test('AI stock research UI keeps entry permission-gated and renders chat content as text', () => {
  assert.match(html, /id="ai-entry-btn"[^>]*data-page="ai"[^>]*hidden/);
  assert.match(html, /id="user-ai-models-entry"[^>]*data-page="user-ai-models"/);
  assert.match(html, /id="user-ai-models-entry"[^>]*title="AI模型"/);
  assert.match(html, /id="page-ai"/);
  assert.match(html, /id="page-admin-ai"/);
  assert.match(html, /id="page-user-ai-models"/);
  assert.match(html, /id="ai-model-picker"[^>]*aria-label="本次问股模型"/);
  assert.match(html, /id="ai-model-select"[^>]*onchange="setAiModelSelection\(this\.value\)"/);
  assert.match(html, /id="ai-model-empty"[^>]*>当前没有配置可用模型/);
  assert.doesNotMatch(html, /id="ai-model-catalog-load"|id="ai-provider-model-select"/);
  assert.match(html, /select\.disabled = models\.length < 2 \|\| aiRequestInFlight/);
  assert.match(html, /\.ai-chat-pane\{overflow:hidden\}/);
  assert.match(html, /\.ai-messages\{overflow-y:scroll/);
  assert.match(html, /\.ai-workspace\{height:min\(780px,calc\(100vh - 130px\)\);max-height:none/);
  assert.match(html, /\/api\/ai\/access/);
  assert.match(html, /\/api\/ai\/user-models/);
  assert.match(html, /\/api\/ai\/model-catalog/);
  assert.match(html, /\/api\/ai\/conversations/);
  assert.match(html, /\/api\/admin\/ai\/models/);
  assert.match(html, /\/api\/admin\/ai\/usage/);
  assert.match(html, /\/api\/admin\/ai\/users/);
  assert.match(html, /modelId:selectedAiModelId \|\| undefined, stockContext:stockContextForAi\(\)/);
  assert.match(html, /function createAiMessageElement\(message\)[\s\S]*?content\.textContent = message\.content/);
  assert.match(html, /if \(page === 'ai' && !hasAiMenuAccess\(\)\)/);
  assert.match(html, /if \(page === 'user-ai-models' && !hasAiMenuAccess\(\)\)/);
  assert.doesNotMatch(html, /id="admin-ai-public"|<h3>页面权限<\/h3>/);
  assert.match(html, /function hasAiMenuAccess\(\)/);
  assert.match(html, /function syncRestrictedNavigation\(\)/);
  assert.match(html, /sidebar-group-ai'\)\?\.toggleAttribute\('hidden', !aiVisible\)/);
  assert.match(html, /admin-navigation'\)\?\.toggleAttribute\('hidden', !adminVisible\)/);
  assert.match(html, /\.sidebar-group\[hidden\]\{display:none!important\}/);
  assert.match(html, /if \(page === 'admin-users'\) loadAdminAiUsers\(true\)/);
  assert.match(html, /function testAiModelConnection\(scope\)/);
  assert.match(html, /if \(!aiAccess\.canUse\) \{[\s\S]*?配置模型后即可创建问股会话/);
  assert.match(html, /ai-entry-btn'\)\?\.toggleAttribute\('hidden', !aiVisible\)/);
  assert.match(html, /function setAdminAiModelActive\(id, isActive, button\)/);
  assert.match(html, /function setUserAiModelActive\(id, isActive, button\)/);
  assert.match(html, /toggle\.textContent = model\.isActive \? '停用' : '启用'/);
  assert.match(html, /id="user-ai-model-test"[^>]*onclick="testAiModelConnection\('user'\)"/);
  assert.match(html, /id="admin-ai-model-test"[^>]*onclick="testAiModelConnection\('admin'\)"/);
});

test('fund flow chart uses only an explicitly marked same-source cache fallback', () => {
  assert.match(html, /主力资金数据暂时拿不到，请稍后重试/);
  assert.match(html, /d\.meta\?\.stale/);
  assert.match(html, /d\.meta\?\.realtime/);
  assert.match(html, /当前仅显示/);
  assert.match(html, /今日实时资金/);
  assert.match(html, /历史曲线暂时获取不到，当前仅显示今日实时资金/);
  assert.match(html, /retry\.textContent = '重新获取历史'/);
  assert.match(html, /retry\.textContent = '刷新历史'/);
  assert.match(html, /loadChart\('fundFlow', \{ forceFundFlowRefresh:true \}\)/);
  assert.match(html, /&refresh=1/);
  assert.doesNotMatch(html, /新浪财经备用历史数据/);
});

test('ETF search and charts are supported without exposing stock-only metrics or money flow', () => {
  assert.match(html, /搜索 A 股、ETF、港股、美股名称或代码/);
  assert.match(html, /function isEtfSymbol\(sym, quote = null\)/);
  assert.match(html, /securityType:fields\.includes\('ETF'\) \? 'ETF' : 'STOCK'/);
  assert.match(html, /tag-etf/);
  assert.match(html, /ETF 不适用该公司指标/);
  assert.match(html, /t\.dataset\.tab === 'fundFlow' && \(isEtf \|\| isIndex\)/);
  assert.match(html, /ETF 支持实时行情、分时和 K 线；不提供个股板块和主力资金/);
  assert.match(serverSource, /parseTencentSecuritySearch\(text\)/);
  assert.match(serverSource, /sh5\\d\{5\}\|sz15\\d\{4\}/);
  assert.match(serverSource, /function isAStockSymbol\(symbol\)/);
  assert.match(serverSource, /主力资金目前仅支持普通 A 股/);
});

test('Shanghai and Shenzhen ETF symbols are excluded from stock-only behavior', () => {
  const start = html.indexOf('function isEtfSymbol');
  const end = html.indexOf('function isAStockSymbol', start);
  assert.ok(start >= 0 && end > start);
  const context = {};
  vm.createContext(context);
  vm.runInContext(`${html.slice(start, end)}\nthis.isEtfSymbolForTest = isEtfSymbol;`, context);
  assert.equal(context.isEtfSymbolForTest('sh513300'), true);
  assert.equal(context.isEtfSymbolForTest('sz159941'), true);
  assert.equal(context.isEtfSymbolForTest('sh600519'), false);
});

test('five-day main flow is shown only in the fund flow panel, not list metrics', () => {
  assert.match(html, /\['近五日累计', fmtMetricMoney\(latest\.mainFiveDay\)/);
  assert.doesNotMatch(html, /main_five_day|metric-main-five-day|value="main_five_day"/);
  assert.doesNotMatch(serverSource, /includeFiveDay|fiveDay/);
});

test('chat UI loads persisted history upward while bounding rendered content', () => {
  assert.match(html, /const CHAT_MAX_RENDERED_MESSAGES = 500;/);
  assert.match(html, /const CHAT_MAX_RENDERED_IMAGES = 50;/);
  assert.match(html, /const CHAT_INITIAL_HISTORY_PAGE_SIZE = 20;/);
  assert.match(html, /const CHAT_HISTORY_PAGE_SIZE = 50;/);
  assert.match(html, /id="chat-history-loader"[^>]*onclick="loadMoreChatHistory\(\)"/);
  assert.match(html, /getElementById\('chat-messages'\)\.addEventListener\('scroll'/);
  assert.match(html, /scrollTop <= 72\) loadMoreChatHistory\(\)/);
  assert.match(html, /function clearChatSessionView\(\)[\s\S]*?messages\.replaceChildren\(\)/);
  assert.match(html, /while \(container\.childElementCount > CHAT_MAX_RENDERED_MESSAGES\)/);
  assert.match(html, /while \(container\.querySelectorAll\('\.chat-msg-image'\)\.length > CHAT_MAX_RENDERED_IMAGES\)/);
  assert.match(html, /oldestImage\.replaceWith\(placeholder\)/);

  const sessionStart = html.indexOf('async function loadChatSession');
  const sessionEnd = html.indexOf('function updateChatOnline', sessionStart);
  assert.ok(sessionStart >= 0 && sessionEnd > sessionStart);
  const historyFunctions = html.slice(sessionStart, sessionEnd);
  assert.match(historyFunctions, /\/api\/chat\/history\?limit=\$\{CHAT_INITIAL_HISTORY_PAGE_SIZE\}/);
  assert.match(historyFunctions, /chatState\.historySince = data\.historySince \|\| null/);
  assert.match(html, /展开更早聊天记录/);
  assert.match(historyFunctions, /appendChatMessage\(message, false\)/);
  assert.match(historyFunctions, /async function loadMoreChatHistory\(\)/);
  assert.match(historyFunctions, /before:chatState\.historyCursor/);
  assert.match(historyFunctions, /appendChatMessage\(message, false, true\)/);
  assert.match(historyFunctions, /container\.scrollTop = previousTop \+ Math\.max/);
});

test('theme picker supports bright and dark skins while retaining system preference', () => {
  assert.match(html, /const THEME_PREFERENCES = \['light','paper','dark','ocean','forest','violet','system'\]/);
  assert.match(html, /data-theme-skin/);
  assert.match(html, /<option value="paper">暖纸<\/option>/);
  assert.match(html, /<option value="ocean">深海<\/option>/);
  assert.match(html, /<option value="forest">松林<\/option>/);
  assert.match(html, /<option value="violet">暮紫<\/option>/);
  assert.match(html, /Complete the bright surface treatment for chat, account, AI, and administration pages/);
});

test('minimized chat icon supports bounded pointer dragging without accidental restore', () => {
  assert.match(html, /<button class="chat-minimized" id="chat-minimized"[^>]*aria-label="打开聊天室，可拖动位置"/);
  assert.match(html, /\.chat-minimized\{[^}]*touch-action:none/);
  assert.match(html, /initChatMinimizedDrag\(\);/);
  assert.match(html, /addEventListener\('pointerdown'/);
  assert.match(html, /addEventListener\('pointermove'/);
  assert.match(html, /Math\.hypot\(dx, dy\) < 4/);
  assert.match(html, /if \(ignoreNextClick\)[\s\S]*?event\.preventDefault\(\)/);

  const start = html.indexOf('function clampChatMinimizedPosition');
  const end = html.indexOf('function keepChatMinimizedInViewport', start);
  assert.ok(start >= 0 && end > start);
  const context = {};
  vm.createContext(context);
  vm.runInContext(html.slice(start, end), context);
  assert.deepEqual(JSON.parse(JSON.stringify(context.clampChatMinimizedPosition(-10, -20, 52, 52, 320, 480))), { left:0, top:0 });
  assert.deepEqual(JSON.parse(JSON.stringify(context.clampChatMinimizedPosition(400, 500, 52, 52, 320, 480))), { left:268, top:428 });
  assert.deepEqual(JSON.parse(JSON.stringify(context.clampChatMinimizedPosition(10, 10, 52, 52, 20, 20))), { left:0, top:0 });
});

test('restored chat window opens beside the dragged minimized icon', () => {
  assert.match(html, /function restoreChatRoom\(\)[\s\S]*?float\.classList\.add\('open'\);\s*positionChatFloatNearMinimizedIcon\(\);\s*icon\.classList\.remove\('visible'\)/);
  const start = html.indexOf('function calculateChatFloatPosition');
  const end = html.indexOf('function positionChatFloatNearMinimizedIcon', start);
  assert.ok(start >= 0 && end > start);
  const context = {};
  vm.createContext(context);
  vm.runInContext(html.slice(start, end), context);

  const rightIcon = { left:740, right:792, top:700, height:52 };
  assert.deepEqual(JSON.parse(JSON.stringify(context.calculateChatFloatPosition(rightIcon, 380, 520, 800, 800))), {
    left:350, top:232, side:'left',
  });
  const leftIcon = { left:8, right:60, top:200, height:52 };
  assert.deepEqual(JSON.parse(JSON.stringify(context.calculateChatFloatPosition(leftIcon, 380, 520, 800, 800))), {
    left:70, top:8, side:'right',
  });
});

test('minimizing a dragged chat places its icon beside the expanded window', () => {
  assert.match(html, /if \(chatState\.floatMoved\) positionChatMinimizedNearFloat\(\)/);
  assert.match(html, /Math\.hypot\(dx, dy\) >= 4\) chatState\.floatMoved = true/);
  const start = html.indexOf('function clampChatMinimizedPosition');
  const end = html.indexOf('function keepChatMinimizedInViewport', start);
  assert.ok(start >= 0 && end > start);
  const context = {};
  vm.createContext(context);
  vm.runInContext(html.slice(start, end), context);

  const expanded = { left:200, right:580, top:180, bottom:700 };
  const iconPosition = JSON.parse(JSON.stringify(context.calculateChatMinimizedPositionFromFloat(expanded, 52, 52, 800, 800)));
  assert.deepEqual(iconPosition, { left:590, top:648, side:'right' });
  const restored = JSON.parse(JSON.stringify(context.calculateChatFloatPosition(
    { left:iconPosition.left, right:iconPosition.left + 52, top:iconPosition.top, height:52 },
    380, 520, 800, 800
  )));
  assert.deepEqual(restored, { left:200, top:180, side:'left' });
});

test('chat UI exposes emoji and validated image controls', () => {
  assert.match(html, /id="chat-emoji-btn"/);
  assert.match(html, /id="chat-emoji-panel"/);
  const emojiSource = html.match(/const CHAT_EMOJIS = \[([\s\S]*?)\];/);
  assert.ok(emojiSource, 'chat emoji list should be present');
  const emojiValues = (emojiSource[1].match(/'[^']+'/g) || []).map(value => value.slice(1, -1));
  assert.ok(emojiValues.length >= 190, 'chat should retain common emoji and a broad face selection');
  assert.equal(new Set(emojiValues).size, emojiValues.length, 'chat emoji should not include duplicate variants');
  assert.ok(emojiValues.includes('🫠') && emojiValues.includes('😶‍🌫️') && emojiValues.includes('🫨'));
  assert.equal(emojiValues.some(emoji => Array.from(emoji).some(char => {
    const codePoint = char.codePointAt(0);
    return codePoint >= 0x1F1E6 && codePoint <= 0x1F1FF;
  })), false, 'chat emoji should exclude flags');
  assert.match(html, /chat-emoji-panel\{[^}]*grid-template-columns:repeat\(8,30px\)[^}]*column-gap:3px[^}]*row-gap:2px[^}]*width:298px[^}]*overflow-x:hidden[^}]*overflow-y:auto/);
  assert.match(html, /id="chat-image-btn"[\s\S]*?<svg class="chat-tool-icon"/);
  assert.match(html, /accept="image\/jpeg,image\/png,image\/gif,image\/webp"/);
  assert.match(html, /async function prepareChatImage\(file\)/);
  assert.match(html, /async function sendChatImage\(file\)/);
  assert.match(html, /addEventListener\('paste', handleChatPaste\)/);
  assert.match(html, /function handleChatPaste\(event\)/);
  assert.match(html, /clipboardData\?\.items/);

  const start = html.indexOf('function safeChatImageUrl');
  const end = html.indexOf('function toggleChatEmoji', start);
  assert.ok(start >= 0 && end > start);
  const context = {};
  vm.createContext(context);
  vm.runInContext(`const CHAT_MAX_IMAGE_BYTES = 768 * 1024;\n${html.slice(start, end)}`, context);
  const png = 'data:image/png;base64,iVBORw0KGgo=';
  assert.equal(context.safeChatImageUrl(png), png);
  assert.equal(context.safeChatImageUrl('data:image/svg+xml;base64,PHN2Zz4='), '');
  assert.equal(context.safeChatImageUrl('javascript:alert(1)'), '');
});

test('account settings provide a validated custom-avatar control', () => {
  assert.match(html, /id="profile-display-name" name="displayName"/);
  assert.match(html, /async function submitProfileChange\(event\)/);
  assert.match(html, /apiRequest\('\/api\/auth\/profile'/);
  assert.match(html, /id="account-avatar-input" type="file" accept="image\/jpeg,image\/png,image\/webp"/);
  assert.match(html, /async function prepareAccountAvatar\(file\)/);
  assert.match(html, /apiRequest\('\/api\/auth\/avatar'/);
  assert.match(html, /removeAccountAvatar\(\)/);
});

test('administrator chat UI can request the server-authorized online user list', () => {
  assert.match(html, /id="chat-online-users"/);
  assert.match(html, /async function loadChatOnlineUsers\(\)/);
  assert.match(html, /apiRequest\('\/api\/chat\/online-users'/);
  assert.match(html, /if \(!currentUser\?\.isAdmin\) return/);
});

test('fund flow failures expose an in-place retry action', () => {
  assert.match(html, /className = 'chart-retry-btn'/);
  assert.match(html, /retry\.addEventListener\('click', \(\) => loadChart\('fundFlow', \{ forceFundFlowRefresh:true \}\)\)/);
  assert.match(html, /主力资金数据暂时拿不到，请稍后重试/);
});

test('every InvestmentWorkbench method referenced by the UI is exported', () => {
  const workbenchScript = fs.readFileSync(path.join(__dirname, '..', 'public', 'workbench.js'), 'utf8');
  const exportMatch = workbenchScript.match(/window\.InvestmentWorkbench = \{([^}]*)\}/);
  assert.ok(exportMatch, 'workbench.js must export window.InvestmentWorkbench');
  const exported = new Set(exportMatch[1].split(',').map(entry => entry.trim().split(/\s*:/)[0]).filter(Boolean));
  const referenced = new Set();
  for (const source of [html, workbenchScript]) {
    for (const match of source.matchAll(/InvestmentWorkbench\??\.(\w+)/g)) referenced.add(match[1]);
  }
  assert.ok(referenced.has('closeAlertDialog'), 'alert dialog must reference its close handler');
  for (const name of referenced) assert.ok(exported.has(name), `InvestmentWorkbench.${name} is referenced but not exported`);
});

test('workbench alert and trade dialogs close with the Escape key', () => {
  const workbenchScript = fs.readFileSync(path.join(__dirname, '..', 'public', 'workbench.js'), 'utf8');
  assert.match(workbenchScript, /addEventListener\('keydown', event => \{ if \(event\.key !== 'Escape'\) return;[^\n]*closeAlertDialog\(\)[^\n]*closeTradeDialog\(\)/);
});

function technicalChartHarness(chartState) {
  const start = html.indexOf('function technicalLabel(indicator)');
  const end = html.indexOf('\nfunction renderChart() {', start);
  const emaStart = html.indexOf('function ema(values, period)');
  const emaEnd = html.indexOf('function drawFundFlow(', emaStart);
  assert.ok(start >= 0 && end > start && emaStart >= 0 && emaEnd > emaStart, 'technical chart functions must exist');
  const lines = [];
  const context = {
    chartState,
    lines,
    chartThemeColor:name => `theme-${name}`,
    drawGridLine() {},
    drawAverageLine(ctx, values, xFor, py, color) { lines.push({ values, color }); },
    findMinuteSessionBreak:() => null,
    formatTime:value => String(value),
    klineAxisLabel:value => String(value),
    chartVolume:value => String(Math.round(value)),
    movingAverage(data, period, field = 'close') {
      return data.map((_, i) => i < period - 1 ? null : data.slice(i - period + 1, i + 1).reduce((sum, row) => sum + Number(row[field]), 0) / period);
    },
  };
  vm.createContext(context);
  vm.runInContext(`${html.slice(emaStart, emaEnd)}\n${html.slice(start, end)}`, context);
  return context;
}

function recordingContext() {
  const rects = [];
  return {
    rects,
    fillStyle:'', strokeStyle:'', font:'', textAlign:'', lineWidth:1,
    fillRect(x, y, w, h) { rects.push({ x, y, w, h, fillStyle:this.fillStyle }); },
    fillText() {}, measureText:text => ({ width:String(text).length * 6 }),
    beginPath() {}, moveTo() {}, lineTo() {}, stroke() {}, rect() {}, clip() {}, save() {}, restore() {}, setLineDash() {}, arc() {}, fill() {},
  };
}

test('technical indicator MACD DEA warms up from valid DIF samples instead of zero', () => {
  const context = technicalChartHarness({});
  const data = Array.from({ length:45 }, (_, i) => ({ close:10 + i * .1, high:10 + i * .1, low:10 + i * .1, volume:1 }));
  const macd = context.calculateTechnicalSeries(data, 'macd');
  assert.equal(macd.dif.findIndex(value => value != null), 25);
  assert.equal(macd.dea.findIndex(value => value != null), 33);
  assert.ok(macd.dea[33] > 0, 'DEA must not be dragged toward zero by DIF warm-up nulls');
});

test('K-line indicator panel aligns bars with candle centres and keeps volume on a zero baseline', () => {
  const data = [10, 11, 10.5, 12].map((close, i) => ({ date:`2026-11-1${i}`, open:10, high:close + .5, low:9.5, close, volume:(i + 1) * 100 }));
  const chartState = {
    type:'kline', indicator:'volume', data, fullData:data, viewStart:0, prevClose:0,
    technicalSeries:{ volume:[100, 200, 300, 400], ma5:[null, null, null, null], ma10:[null, null, null, null] },
  };
  const context = technicalChartHarness(chartState);
  const ctx = recordingContext();
  const layout = context.drawTechnicalChart(ctx, 300, 148);
  const bars = ctx.rects.filter(rect => rect.fillStyle === '#f8514966' || rect.fillStyle === '#3fb95066');
  assert.equal(bars.length, 4);
  const step = (300 - 12 - 54) / 4;
  bars.forEach((bar, i) => {
    assert.ok(Math.abs(bar.x + bar.w / 2 - (54 + (i + .5) * step)) < 1e-6, `bar ${i} must sit on the candle centre`);
    assert.ok(Math.abs(bar.y + bar.h - layout.plotBottom) < 1e-6, `bar ${i} must start from the zero baseline`);
  });
  assert.ok(Math.abs(layout.xFor(2) - (54 + 2.5 * step)) < 1e-6);
  assert.deepEqual(context.lines.map(line => line.values), [chartState.technicalSeries.ma5, chartState.technicalSeries.ma10], 'raw volume must not be redrawn as a line');
});

test('minute indicator panel colours volume by minute price moves and labels times', () => {
  const data = [{ time:'0930', price:10 }, { time:'0931', price:9.9 }, { time:'0932', price:10.1 }];
  const chartState = {
    type:'minute', indicator:'volume', data, fullData:data, viewStart:0, prevClose:10.2,
    technicalSeries:{ volume:[500, 300, 400], ma5:[null, null, null], ma10:[null, null, null] },
  };
  const context = technicalChartHarness(chartState);
  const ctx = recordingContext();
  const layout = context.drawTechnicalChart(ctx, 300, 148);
  const bars = ctx.rects.filter(rect => rect.fillStyle === '#f8514966' || rect.fillStyle === '#3fb95066');
  assert.deepEqual(bars.map(bar => bar.fillStyle), ['#3fb95066', '#3fb95066', '#f8514966']);
  assert.equal(layout.xFor(0), 54);
  assert.equal(layout.xFor(2), 300 - 54);
  assert.equal(context.technicalAxisLabel(data[1]), '0931');
});

test('KDJ range keeps J values visible outside the 0-100 band', () => {
  const context = technicalChartHarness({});
  const range = context.technicalValueRange('kdj', { k:[60], d:[55], j:[130] }, []);
  assert.ok(range.min <= 0 && range.max >= 130);
  assert.deepEqual({ ...context.technicalValueRange('rsi', { rsi:[30, 70] }, []) }, { min:0, max:100 });
  assert.equal(context.technicalValueRange('volume', { volume:[100, 300] }, []).min, 0);
});

test('precious metals page is part of the market hub and uses guarded APIs', () => {
  assert.match(html, /data-market-hub-page="precious-metals"[^>]*onclick="switchAppPage\('precious-metals'\)"/);
  assert.match(html, /id="page-precious-metals"/);
  assert.match(html, /APP_PAGES\.push\([^)]*'precious-metals'/);
  assert.match(html, /if \(page === 'precious-metals'\) loadPreciousMetals\(\);/);
  assert.match(html, /if \(activeAppPage === 'precious-metals'\) loadPreciousMetals\(false, \{ background:true \}\);/);
  assert.match(html, /fetch\(`\/api\/precious-metals\$\{force \? '\?refresh=1' : ''\}`\)/);
  assert.match(html, /\/api\/precious-metals\/history\?id=\$\{encodeURIComponent\(id\)\}&range=\$\{encodeURIComponent\(range\)\}/);
  assert.match(serverSource, /pathname === '\/api\/precious-metals'\) \{\s*if \(!allowPreciousMetalRequest\(req, res\)\) return;/);
  assert.match(serverSource, /pathname === '\/api\/precious-metals\/history'\) \{\s*if \(!allowPreciousMetalRequest\(req, res\)\) return;/);
  const declarations = [...html.matchAll(/^function (\w+)\(/gm)].map(match => match[1]);
  const duplicates = declarations.filter((name, index) => declarations.indexOf(name) !== index);
  assert.deepEqual(duplicates.filter(name => /^(pm|preciousMetal|technical|renderPreciousMetal|loadPreciousMetal|selectPreciousMetal|switchPreciousMetal)/i.test(name)), []);
});

test('minute K-line preserves multi-day context across period switches and explicit date selection', () => {
  assert.match(html, /minuteKDateExplicit:\s*false/);
  assert.match(html, /const explicitDate = options\.date !== undefined \? !!options\.date : chartState\.minuteKDateExplicit;/);
  assert.match(html, /const seriesRows = requestedDate && explicitDate && Array\.isArray\(d\.contextRows\)/);
  assert.match(serverSource, /if \(rows\.length\) contextRows = tencentRows\.filter\(row => minuteKlineDateOf\(row\) <= targetDate\)\.slice\(-160\);/);
  assert.match(serverSource, /sendJson\(res, 200, \{ code:0, data:\{ \[sym\]:\{ \[period\]:rows\.slice\(-160\) \} \}, availableDates \}\);/);
});

test('technical indicator panel shows an explicit notice when bars are insufficient', () => {
  const data = Array.from({ length:8 }, (_, i) => ({ date:`2026-11-18 ${10 + i}:00`, open:10, high:10.5, low:9.5, close:10 + i * .1, volume:100 }));
  const chartState = {
    type:'minuteK', indicator:'macd', data, fullData:data, viewStart:0, prevClose:0,
    technicalSeries:{ dif:data.map(() => null), dea:data.map(() => null), hist:data.map(() => null) },
  };
  const context = technicalChartHarness(chartState);
  const texts = [];
  const ctx = {
    ...recordingContext(),
    fillText(text) { texts.push(String(text)); },
  };
  const layout = context.drawTechnicalChart(ctx, 300, 148);
  assert.ok(layout, 'layout should still be returned when indicator data is insufficient');
  assert.ok(texts.some(text => text.includes('不足以计算')), 'canvas should display an insufficient-data notice');
});

test('minute chart supports historical trading date selection for A-shares', () => {
  assert.match(html, /\['minute', 'minuteK'\]\.includes\(currentTab\) && isAStockSymbol\(modalSym\)/);
  assert.match(html, /if \(currentTab === 'minute' \|\| currentTab === 'minuteK'\) loadChart\(currentTab, \{ date: compact \}\);/);
  assert.match(html, /\/api\/minute-kline\?sym=\$\{modalSym\}&period=m1&date=\$\{isoTradeDate\(requestedDate\)\}/);

  const start = html.indexOf('function minutePrevCloseForDate(');
  const end = html.indexOf('\nasync function loadChart(', start);
  assert.ok(start >= 0 && end > start, 'minute history helpers must exist');
  const context = {
    chartState:{ dailyKData:[{ date:'2026-11-16', close:99.5 }, { date:'2026-11-17', close:101.2 }, { date:'2026-11-18', close:102.0 }] },
    compactTradeDate:value => String(value || '').replace(/\D/g, '').slice(0, 8),
  };
  vm.createContext(context);
  vm.runInContext(html.slice(start, end), context);
  assert.equal(context.minutePrevCloseForDate('20261118'), 101.2);
  assert.equal(context.minutePrevCloseForDate('20261117'), 99.5);
  assert.deepEqual(
    context.minuteRowsFromKline([['202611170931', 100, 100.5, 101, 99.8, 10], ['202611170932', 100.5, 101, 101.2, 100.4, 20]]),
    ['0931 100.5 10 100500', '0932 101 30 302500']
  );
});

test('minute chart period switches use direct minute K closes', () => {
  assert.match(html, /let currentMinutePeriod = 'm1';/);
  assert.match(html, /onclick="focusMinuteKDate\(\)"/);
  assert.match(html, /setChartViewport\(start, end, \{ allowShort:true \}\)/);
  assert.match(html, /document\.getElementById\('period-bar'\)\.classList\.toggle\('visible',[\s\S]*\['minute', 'minuteK'\]\.includes\(currentTab\)/);
  assert.match(html, /fetch\(`\/api\/minute-kline\?sym=\$\{modalSym\}&period=\$\{period\}`\)/);
  assert.match(html, /minuteRowsFromKline\(latestRows\)/);
  assert.match(html, /分时曲线取 \$\{period\.slice\(1\)\} 分钟 K 线收盘价/);
});

test('daily recap and smart money pages integrate cleanly into market hub with exported handlers', () => {
  const recapScript = fs.readFileSync(path.join(__dirname, '..', 'public', 'market-recap.js'), 'utf8');
  const smartMoneyScript = fs.readFileSync(path.join(__dirname, '..', 'public', 'smart-money.js'), 'utf8');
  assert.doesNotThrow(() => new Function(recapScript));
  assert.doesNotThrow(() => new Function(smartMoneyScript));

  assert.match(html, /data-market-hub-page="daily-recap"[^>]*onclick="switchAppPage\('daily-recap'\)"/);
  assert.match(html, /data-market-hub-page="smart-money"[^>]*onclick="switchAppPage\('smart-money'\)"/);
  assert.match(html, /id="page-daily-recap"/);
  assert.match(html, /id="page-smart-money"/);
  assert.match(html, /<script src="\/market-recap\.js"><\/script>/);
  assert.match(html, /<script src="\/smart-money\.js"><\/script>/);
  assert.match(html, /MARKET_HUB_PAGES\.add\('daily-recap'\)/);
  assert.match(html, /MARKET_HUB_PAGES\.add\('smart-money'\)/);
  assert.match(serverSource, /pathname === '\/api\/market-recap'\) \{\s*if \(!allowMarketRecapRequest\(req, res\)\) return;/);
  assert.match(serverSource, /pathname === '\/api\/smart-money\/lhb'\) \{\s*if \(!allowSmartMoneyRequest\(req, res\)\) return;/);
  assert.match(serverSource, /pathname === '\/api\/smart-money\/lhb-seats'\) \{\s*if \(!allowSmartMoneyRequest\(req, res\)\) return;/);
  assert.match(serverSource, /pathname === '\/api\/smart-money\/margin'\) \{\s*if \(!allowSmartMoneyRequest\(req, res\)\) return;/);
  assert.match(serverSource, /pathname === '\/api\/smart-money\/unlock'\) \{\s*if \(!allowSmartMoneyRequest\(req, res\)\) return;/);

  const checkExports = (globalName, scriptSource) => {
    const match = scriptSource.match(new RegExp(`window\\.${globalName} = \\{([^}]*)\\}`));
    assert.ok(match, `${globalName} must export its methods`);
    const exported = new Set(match[1].split(',').map(entry => entry.trim().split(/\s*:/)[0]).filter(Boolean));
    for (const source of [html, scriptSource]) {
      for (const ref of source.matchAll(new RegExp(`${globalName}\\??\\.(\\w+)`, 'g'))) {
        assert.ok(exported.has(ref[1]), `${globalName}.${ref[1]} is referenced but not exported`);
      }
    }
  };
  checkExports('MarketRecap', recapScript);
  checkExports('SmartMoney', smartMoneyScript);

  const polishCss = fs.readFileSync(path.join(__dirname, '..', 'public', 'theme-polish.css'), 'utf8');
  assert.match(html, /<link rel="stylesheet" href="\/theme-polish\.css">/);
  assert.match(polishCss, /font-variant-numeric:\s*tabular-nums/);
  assert.match(polishCss, /html\[data-theme="light"\]/);
  assert.match(polishCss, /html\[data-theme-skin="paper"\]/);
  assert.match(polishCss, /html\[data-theme-skin="ocean"\]/);
  assert.match(polishCss, /html\[data-theme-skin="forest"\]/);
  assert.match(polishCss, /html\[data-theme-skin="violet"\]/);
});

test('news calendar, portfolio tools, and admin-only WeChat/health consoles enforce permissions and export handlers', () => {
  const newsScript = fs.readFileSync(path.join(__dirname, '..', 'public', 'news-calendar.js'), 'utf8');
  const portfolioScript = fs.readFileSync(path.join(__dirname, '..', 'public', 'portfolio-tools.js'), 'utf8');
  const calcScript = fs.readFileSync(path.join(__dirname, '..', 'public', 'portfolio-calculators.js'), 'utf8');
  const adminConsoleScript = fs.readFileSync(path.join(__dirname, '..', 'public', 'admin-console.js'), 'utf8');

  for (const script of [newsScript, portfolioScript, calcScript, adminConsoleScript]) {
    assert.doesNotThrow(() => new Function(script));
  }

  // Public user pages
  assert.match(html, /data-page="news-calendar"[^>]*onclick="switchAppPage\('news-calendar'\)"/);
  assert.match(html, /data-page="portfolio-tools"[^>]*onclick="switchAppPage\('portfolio-tools'\)"/);
  assert.match(html, /id="page-news-calendar"/);
  assert.match(html, /id="page-portfolio-tools"/);

  // Admin-only pages strictly inside hidden #admin-navigation and guarded in both UI and server
  const adminNavStart = html.indexOf('id="admin-navigation" hidden');
  const adminNavEnd = html.indexOf('<div class="sidebar-footer">', adminNavStart);
  assert.ok(adminNavStart >= 0 && adminNavEnd > adminNavStart);
  const adminNav = html.slice(adminNavStart, adminNavEnd);
  assert.match(adminNav, /data-page="admin-wechat"/);
  assert.match(adminNav, /data-page="admin-health"/);
  assert.match(html, /id="page-admin-wechat"/);
  assert.match(html, /id="page-admin-health"/);
  assert.match(html, /page === 'admin-wechat' \|\| page === 'admin-health'/);
  const systemHealthSource = fs.readFileSync(path.join(__dirname, '..', 'system-health.js'), 'utf8');
  assert.match(serverSource, /createAdminConsoleHandlers\(\{/);
  assert.match(serverSource, /await handleAdminWechatRoute\(req, res, urlObj\)/);
  assert.match(serverSource, /await handleAdminSystemRoute\(req, res, urlObj\)/);
  assert.match(systemHealthSource, /async function handleAdminWechatRoute[\s\S]*?await accountService\.requireAdmin\(req\)/);
  assert.match(systemHealthSource, /async function handleAdminSystemRoute[\s\S]*?await accountService\.requireAdmin\(req\)/);
  assert.match(systemHealthSource, /async function handleAdminWechatRoute[\s\S]*?assertSameOrigin\(req\)/);
  assert.match(systemHealthSource, /async function handleAdminSystemRoute[\s\S]*?assertSameOrigin\(req\)/);
  assert.match(serverSource, /pathname === '\/api\/news-flash'/);
  assert.match(serverSource, /pathname === '\/api\/financial-calendar'/);

  const verifyGlobalExports = (globalName, scriptSource) => {
    const match = scriptSource.match(new RegExp(`window\\.${globalName} = \\{([\\s\\S]*?)\\};`));
    assert.ok(match, `${globalName} must export its methods`);
    const exported = new Set(match[1].split(',').map(entry => entry.trim().split(/\s*:/)[0]).filter(Boolean));
    for (const source of [html, scriptSource]) {
      for (const ref of source.matchAll(new RegExp(`${globalName}\\??\\.(\\w+)`, 'g'))) {
        assert.ok(exported.has(ref[1]), `${globalName}.${ref[1]} is referenced but not exported`);
      }
    }
  };

  verifyGlobalExports('NewsCalendar', newsScript);
  verifyGlobalExports('PortfolioTools', portfolioScript);
  verifyGlobalExports('AdminWechat', adminConsoleScript);
  verifyGlobalExports('AdminSystemHealth', adminConsoleScript);
});

test('stock detail chart rendering pipeline keeps all core drawing helpers and preserves existing quotes on preview', () => {
  const mainScript = html.slice(html.indexOf('<script>\nconst STORAGE_KEY') + '<script>'.length, html.lastIndexOf('</script>'));
  const requiredChartFunctions = [
    'prepareChartCanvas',
    'prepareIndicatorCanvas',
    'chartThemeColor',
    'drawGridLine',
    'drawMinuteSessionBreak',
    'drawMinuteChart',
    'drawAverageLine',
    'drawKlineChart',
    'drawFundFlow',
    'drawFundFlowChart',
    'fundAxisAmount',
    'renderFundFlowStats',
    'technicalLabel',
    'technicalXMapper',
    'technicalPointClose',
    'technicalAxisLabel',
    'technicalValueRange',
    'drawTechnicalChart',
    'renderChart',
  ];
  for (const fnName of requiredChartFunctions) {
    assert.match(mainScript, new RegExp(`function\\s+${fnName}\\s*\\(`), `Missing chart function ${fnName}`);
  }

  const polishCss = fs.readFileSync(path.join(__dirname, '..', 'public', 'theme-polish.css'), 'utf8');
  assert.match(polishCss, /\[hidden\]\s*\{\s*display:\s*none\s*!important;\s*\}/);
  assert.match(polishCss, /#stock-table:not\(\.market-colors-off\) tbody td\.up\s*\{[^}]*color:\s*var\(--ui-up\)\s*!important/);
  assert.match(polishCss, /#stock-table:not\(\.market-colors-off\) tbody td\.down\s*\{[^}]*color:\s*var\(--ui-down-bright\)\s*!important/);
  assert.match(polishCss, /html\[data-theme\] table \.up\s*\{[^}]*color:\s*var\(--ui-up\)\s*!important/);
  assert.match(polishCss, /html\[data-theme\] table \.down\s*\{[^}]*color:\s*var\(--ui-down-bright\)\s*!important/);

  // Verify openMarketStockPreview does not wipe existing cached quote fields
  const previewStart = mainScript.indexOf('function openMarketStockPreview');
  const previewEnd = mainScript.indexOf('function getTrackedStockInfo', previewStart);
  assert.ok(previewStart >= 0 && previewEnd > previewStart);
  const ctx = {
    lastQuoteData: {
      sz002463: { name: '沪电股份', price: 84.13, prevClose: 82.70, open: 90.66, chg: 1.43, pct: 1.73, high: 90.70, low: 83.80, volume: 1020500, amount: 891200 },
    },
    opened: null,
    openModal(sym) { ctx.opened = sym; },
  };
  vm.createContext(ctx);
  vm.runInContext(mainScript.slice(previewStart, previewEnd), ctx);
  ctx.openMarketStockPreview({ symbol: 'sz002463', name: '002463' });
  assert.equal(ctx.opened, 'sz002463');
  assert.equal(ctx.lastQuoteData.sz002463.name, '沪电股份');
  assert.equal(ctx.lastQuoteData.sz002463.prevClose, 82.70);
  assert.equal(ctx.lastQuoteData.sz002463.open, 90.66);
});

test('home watchlist shell removes redundant drag-hint bars and stock detail modal promotes quote strip and sub-chart controls', () => {
  const marketSection = html.slice(html.indexOf('<section class="app-page active" id="page-market">'), html.indexOf('<section class="app-page" id="page-ipo">'));
  assert.doesNotMatch(marketSection, /class="sort-note"/);
  assert.doesNotMatch(marketSection, /class="market-page-note"/);
  assert.match(marketSection, /class="watchlist-shell"/);
  assert.match(marketSection, /id="market-more-wrap"/);
  assert.match(marketSection, /class="group-refresh-controls"/);

  const modalMarkup = html.slice(html.indexOf('<div class="modal-mask" id="modal-mask"'), html.indexOf('<div class="modal-mask" id="board-kline-mask"'));
  assert.match(modalMarkup, /class="modal stock-detail-modal"/);
  assert.match(modalMarkup, /class="modal-top-deck"/);
  assert.match(modalMarkup, /class="modal-identity-group"/);
  assert.ok(modalMarkup.indexOf('class="modal-header-actions"') < modalMarkup.indexOf('id="stock-board-context"'), 'stock-board-context must span full width below header row 1');
  assert.ok(modalMarkup.indexOf('id="stats-grid"') < modalMarkup.indexOf('class="tab-bar"'), 'stats-grid must appear in top deck above tab-bar');
  assert.ok(modalMarkup.indexOf('id="technical-indicator-bar"') < modalMarkup.indexOf('id="indicator-canvas"'), 'technical-indicator-bar must appear directly above indicator-canvas');
  assert.doesNotMatch(modalMarkup, /滚轮缩放 · 拖动平移/);

  const polishCss = fs.readFileSync(path.join(__dirname, '..', 'public', 'theme-polish.css'), 'utf8');
  assert.match(polishCss, /html\[data-theme\]\s*\.stats-grid\[data-cols="8"\]\s*\{\s*grid-template-columns:\s*repeat\(8,\s*minmax\(0,\s*1fr\)\)/);
  assert.match(polishCss, /html\[data-theme\]\s*\.stats-grid\[data-cols="7"\]\s*\{\s*grid-template-columns:\s*repeat\(7,\s*minmax\(0,\s*1fr\)\)/);
  assert.match(polishCss, /\.modal-body-scroll\s*\{[\s\S]*?scrollbar-width:\s*none;/);

  const heightStart = html.indexOf('function elementVerticalFootprint(');
  const heightEnd = html.indexOf('function prepareChartCanvas()', heightStart);
  assert.ok(heightStart >= 0 && heightEnd > heightStart, 'adaptive chart height helpers must exist');
  const makeHeightCtx = (innerHeight, tab = 'minute') => {
    const fakePanel = {
      children: [
        { hidden: false, offsetHeight: 28 },
        { hidden: false, offsetHeight: 31 },
        { hidden: false, offsetHeight: 28 },
      ],
    };
    const ctx = {
      currentTab: tab,
      chartCanvas: { parentElement: fakePanel },
      indicatorCanvas: {},
      window: { innerWidth: 1280, innerHeight },
      document: {
        getElementById: () => ({ querySelector: () => ({ offsetHeight: 162 }) }),
      },
      getComputedStyle: el => el === fakePanel
        ? { paddingTop: '10px', paddingBottom: '12px', display: 'block', position: 'static', marginTop: '0px', marginBottom: '0px' }
        : { display: 'block', position: 'static', marginTop: '0px', marginBottom: '6px' },
    };
    vm.createContext(ctx);
    vm.runInContext(html.slice(heightStart, heightEnd), ctx);
    return ctx.resolveChartCanvasHeights(340, 148);
  };
  const compactLaptop = makeHeightCtx(760, 'minute');
  const modalMax760 = Math.floor(760 * 0.95) - 2;
  assert.ok(162 + 22 + (34 + 37 + 34) + compactLaptop.main + compactLaptop.sub <= modalMax760, 'chart and sub-chart must fit compact laptop modal height without overflow');
  assert.ok(compactLaptop.main >= 210 && compactLaptop.sub >= 106);
  const desktopTall = makeHeightCtx(1040, 'minute');
  assert.equal(desktopTall.main + desktopTall.sub, 340 + 148);

  const themeStart = html.indexOf('function chartThemeColor(name)');
  const themeEnd = html.indexOf('function drawGridLine(', themeStart);
  assert.ok(themeStart >= 0 && themeEnd > themeStart);
  for (const skin of ['light', 'paper', 'dark', 'ocean', 'forest', 'violet']) {
    const skinCtx = { document: { documentElement: { dataset: { theme: ['light', 'paper'].includes(skin) ? 'light' : 'dark', themeSkin: skin } } } };
    vm.createContext(skinCtx);
    vm.runInContext(html.slice(themeStart, themeEnd), skinCtx);
    assert.match(skinCtx.chartThemeColor('bg'), /^#[0-9a-f]{6}$/i);
    assert.match(skinCtx.chartThemeColor('grid'), /^#[0-9a-f]{6}$/i);
  }
});

test('minimalist obsidian and gallery palettes keep studio ambient gradients and typography synchronized across all pages', () => {
  const polishCss = fs.readFileSync(path.join(__dirname, '..', 'public', 'theme-polish.css'), 'utf8');
  assert.match(polishCss, /:root\s*\{[\s\S]*?--ui-bg:\s*#08090d;[\s\S]*?--ui-bg-ambient:\s*radial-gradient\([\s\S]*?linear-gradient\(180deg,\s*#0d1016/);
  assert.match(polishCss, /html\[data-theme="light"\]\s*\{[\s\S]*?--ui-bg:\s*#f4f6f9;[\s\S]*?--ui-bg-ambient:\s*radial-gradient\([\s\S]*?linear-gradient\(180deg,\s*#fafbfd/);
  assert.doesNotMatch(polishCss, /rgba\(139,\s*92,\s*246/);
  assert.match(polishCss, /#stock-table tbody td:nth-child\(n \+ 3\):not\(:last-child\)/);
  assert.match(polishCss, /body:not\(\.sidebar-collapsed\) \.sidebar-header\s*\{[\s\S]*?flex-direction:\s*row-reverse/);

  assert.match(html, /<meta name="theme-color" content="#08090d">/);
  assert.match(html, /THEME_META_COLORS\s*=\s*\{\s*light:'#f4f6f9',\s*paper:'#f4efe6',\s*dark:'#08090d',\s*ocean:'#060d14',\s*forest:'#070f0c',\s*violet:'#0b0911'\s*\}/);

  for (const page of ['float.html', 'note.html', 'reference.html', 'pip.html']) {
    const pageHtml = fs.readFileSync(path.join(__dirname, '..', 'public', page), 'utf8');
    assert.match(pageHtml, /<meta name="theme-color" content="#08090d">/, `${page} meta theme-color must match obsidian dark base`);
    assert.match(pageHtml, /dataset\.themeSkin\s*=/, `${page} must synchronize data-theme-skin`);
    assert.match(pageHtml, /#08090d/, `${page} must define obsidian dark background`);
    assert.match(pageHtml, /#f4f6f9/, `${page} must define gallery light background`);
  }
});

test('Apple HIG tokens meet 4.5:1 contrast across all 6 skins and honor system accessibility settings', () => {
  const polishCss = fs.readFileSync(path.join(__dirname, '..', 'public', 'theme-polish.css'), 'utf8');
  const workbenchScript = fs.readFileSync(path.join(__dirname, '..', 'public', 'workbench.js'), 'utf8');

  assert.match(polishCss, /prefers-reduced-transparency:\s*reduce/, 'must support Reduce Transparency');
  assert.match(polishCss, /prefers-contrast:\s*more/, 'must support Increase Contrast');
  assert.match(polishCss, /prefers-reduced-motion:\s*reduce/, 'must support Reduce Motion');
  assert.match(polishCss, /--ui-segment-track:/, 'must define tactile Apple segmented control tokens');
  assert.match(polishCss, /--ui-glass-bg:/, 'must define functional-layer Liquid Glass tokens');
  assert.match(polishCss, /--ui-accent-fill:/, 'must define contrast-safe prominent button fill token');
  assert.match(polishCss, /--ui-font-sans:\s*-apple-system,\s*BlinkMacSystemFont,\s*"SF Pro Text"/, 'must prioritize Apple system font stack');

  assert.match(html, /id="search-clear"[^>]*aria-label="清空搜索"/, 'icon-only search clear button must have accessible label');
  assert.match(workbenchScript, /aria-label="删除预警规则"/, 'workbench alert remove button must have accessible label');
  assert.match(workbenchScript, /aria-label="删除日程事件"/, 'workbench event remove button must have accessible label');

  const parseHex = hex => {
    const clean = hex.replace('#', '');
    return [0, 2, 4].map(i => parseInt(clean.slice(i, i + 2), 16));
  };
  const luminance = ([r, g, b]) => {
    const [lr, lg, lb] = [r, g, b].map(c => {
      const v = c / 255;
      return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
    });
    return 0.2126 * lr + 0.7152 * lg + 0.0722 * lb;
  };
  const contrastRatio = (fg, bg) => {
    const l1 = luminance(parseHex(fg));
    const l2 = luminance(parseHex(bg));
    return (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05);
  };

  const extractBlock = selector => {
    const start = polishCss.indexOf(`${selector} {`);
    assert.ok(start >= 0, `missing token block ${selector}`);
    const end = polishCss.indexOf('}', start);
    const vars = {};
    for (const m of polishCss.slice(start, end).matchAll(/(--[\w-]+):\s*(#[0-9a-fA-F]{6})\s*;/g)) {
      vars[m[1]] = m[2];
    }
    return vars;
  };

  const rootVars = extractBlock(':root');
  const lightBase = { ...rootVars, ...extractBlock('html[data-theme="light"]') };
  const skinBlocks = {
    dark: rootVars,
    light: lightBase,
    paper: { ...lightBase, ...extractBlock('html[data-theme-skin="paper"]') },
    ocean: { ...rootVars, ...extractBlock('html[data-theme-skin="ocean"]') },
    forest: { ...rootVars, ...extractBlock('html[data-theme-skin="forest"]') },
    violet: { ...rootVars, ...extractBlock('html[data-theme-skin="violet"]') },
  };

  for (const [skin, v] of Object.entries(skinBlocks)) {
    const pairs = [
      ['--ui-text on --ui-surface', v['--ui-text'], v['--ui-surface']],
      ['--ui-text-secondary on --ui-surface', v['--ui-text-secondary'], v['--ui-surface']],
      ['--ui-text on --ui-segment-selected', v['--ui-text'], v['--ui-segment-selected']],
      ['--ui-text-muted on --ui-bg', v['--ui-text-muted'], v['--ui-bg']],
      ['--ui-text-muted on --ui-surface', v['--ui-text-muted'], v['--ui-surface']],
      ['--ui-text-muted on --ui-surface-2', v['--ui-text-muted'], v['--ui-surface-2']],
      ['--ui-text-muted on --ui-surface-subtle', v['--ui-text-muted'], v['--ui-surface-subtle']],
      ['--ui-accent-bright on --ui-surface', v['--ui-accent-bright'], v['--ui-surface']],
      ['#ffffff on --ui-accent-fill', '#ffffff', v['--ui-accent-fill']],
      ['#ffffff on --ui-up-fill', '#ffffff', v['--ui-up-fill']],
      ['#ffffff on --ui-down-fill', '#ffffff', v['--ui-down-fill']],
      ['--ui-up on --ui-surface', v['--ui-up'], v['--ui-surface']],
      ['--ui-down-bright on --ui-surface', v['--ui-down-bright'], v['--ui-surface']],
    ];
    for (const [label, fg, bg] of pairs) {
      const ratio = contrastRatio(fg, bg);
      assert.ok(ratio >= 4.5, `${skin} ${label} (${fg} on ${bg}) contrast ${ratio.toFixed(2)}:1 is below 4.5:1`);
    }
  }
});
