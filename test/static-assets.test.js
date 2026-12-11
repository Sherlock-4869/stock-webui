'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');
const zlib = require('node:zlib');
const {
  acceptsGzip,
  createStaticFileServer,
  etagMatches,
} = require('../static-assets');

function mockResponse() {
  const res = {
    statusCode: 0,
    headers: {},
    body: Buffer.alloc(0),
    headersSent: false,
    writableEnded: false,
    writeHead(code, headers = {}) {
      this.statusCode = code;
      this.headers = { ...headers };
      this.headersSent = true;
    },
    end(chunk) {
      if (chunk != null) {
        this.body = Buffer.isBuffer(chunk) ? chunk : Buffer.from(String(chunk));
      }
      this.writableEnded = true;
    },
  };
  return res;
}

test('acceptsGzip respects q-values and wildcard quality', () => {
  assert.equal(acceptsGzip(''), false);
  assert.equal(acceptsGzip('deflate, br'), false);
  assert.equal(acceptsGzip('gzip, deflate, br'), true);
  assert.equal(acceptsGzip('br, gzip;q=0.8'), true);
  assert.equal(acceptsGzip('gzip;q=0'), false);
  assert.equal(acceptsGzip('br, *;q=0.5'), true);
  assert.equal(acceptsGzip('br, *;q=0'), false);
});

test('etagMatches supports weak tags, comma lists, and proxy -gzip suffixes', () => {
  const etag = 'W/"e1a7b-193b0001"';
  assert.equal(etagMatches(etag, etag), true);
  assert.equal(etagMatches('"e1a7b-193b0001"', etag), true);
  assert.equal(etagMatches('W/"other", W/"e1a7b-193b0001-gzip"', etag), true);
  assert.equal(etagMatches('*', etag), true);
  assert.equal(etagMatches('W/"different"', etag), false);
});

test('static file server compresses large text assets, serves 304 on matching ETag, and invalidates on file change', async t => {
  const tmpDir = await fs.promises.mkdtemp(path.join(os.tmpdir(), 'stock-static-test-'));
  t.after(() => fs.promises.rm(tmpDir, { recursive: true, force: true }));

  const htmlPath = path.join(tmpDir, 'index.html');
  const initialContent = '<!DOCTYPE html><html><body>' + '市场行情概览卡片 '.repeat(400) + '</body></html>';
  await fs.promises.writeFile(htmlPath, initialContent, 'utf8');

  const server = createStaticFileServer({
    mimeTypes: { '.html': 'text/html; charset=utf-8' },
    minCompressBytes: 512,
  });

  // 1. Gzipped response when client accepts gzip
  const resGzip = mockResponse();
  await server.serve(resGzip, htmlPath, {
    method: 'GET',
    headers: { 'accept-encoding': 'gzip, deflate, br' },
  });
  assert.equal(resGzip.statusCode, 200);
  assert.equal(resGzip.headers['Content-Encoding'], 'gzip');
  assert.equal(resGzip.headers['Vary'], 'Accept-Encoding');
  assert.ok(resGzip.headers['ETag']);
  assert.ok(resGzip.body.length < Buffer.byteLength(initialContent), 'gzipped payload must be smaller than raw');
  assert.equal(zlib.gunzipSync(resGzip.body).toString('utf8'), initialContent);

  // 2. 304 Not Modified when If-None-Match matches
  const res304 = mockResponse();
  await server.serve(res304, htmlPath, {
    method: 'GET',
    headers: {
      'accept-encoding': 'gzip',
      'if-none-match': resGzip.headers['ETag'],
    },
  });
  assert.equal(res304.statusCode, 304);
  assert.equal(res304.body.length, 0);
  assert.equal(res304.headers['Vary'], 'Accept-Encoding');

  // 3. Plain response when client does not accept gzip
  const resPlain = mockResponse();
  await server.serve(resPlain, htmlPath, {
    method: 'GET',
    headers: { 'accept-encoding': 'identity' },
  });
  assert.equal(resPlain.statusCode, 200);
  assert.equal(resPlain.headers['Content-Encoding'], undefined);
  assert.equal(resPlain.body.toString('utf8'), initialContent);

  // 4. HEAD request omits body while keeping headers
  const resHead = mockResponse();
  await server.serve(resHead, htmlPath, {
    method: 'HEAD',
    headers: { 'accept-encoding': 'gzip' },
  });
  assert.equal(resHead.statusCode, 200);
  assert.equal(resHead.body.length, 0);
  assert.equal(Number(resHead.headers['Content-Length']), resGzip.body.length);

  // 5. Updating the file on disk invalidates the old ETag and serves fresh content
  const updatedContent = initialContent + '<!-- updated -->';
  await fs.promises.writeFile(htmlPath, updatedContent, 'utf8');
  const futureTime = new Date(Date.now() + 2000);
  await fs.promises.utimes(htmlPath, futureTime, futureTime);

  const resUpdated = mockResponse();
  await server.serve(resUpdated, htmlPath, {
    method: 'GET',
    headers: {
      'accept-encoding': 'gzip',
      'if-none-match': resGzip.headers['ETag'],
    },
  });
  assert.equal(resUpdated.statusCode, 200);
  assert.notEqual(resUpdated.headers['ETag'], resGzip.headers['ETag']);
  assert.equal(zlib.gunzipSync(resUpdated.body).toString('utf8'), updatedContent);

  // 6. Missing file returns 404
  const res404 = mockResponse();
  await server.serve(res404, path.join(tmpDir, 'missing.html'), { method: 'GET', headers: {} });
  assert.equal(res404.statusCode, 404);
});
