'use strict';

const fs = require('fs');
const path = require('path');
const util = require('util');
const zlib = require('zlib');

const gzipAsync = util.promisify(zlib.gzip);

const COMPRESSIBLE_EXTENSIONS = new Set([
  '.html', '.js', '.css', '.json', '.svg', '.txt', '.md', '.xml',
]);

function normalizeWeakEtag(tag) {
  let normalized = String(tag || '').trim();
  if (!normalized) return '';
  if (normalized.startsWith('W/') || normalized.startsWith('w/')) {
    normalized = normalized.slice(2).trim();
  }
  // Intermediate proxies (e.g. Nginx/Apache) sometimes append -gzip/-br inside quotes.
  normalized = normalized.replace(/-(?:gzip|br|deflate)"$/, '"');
  return normalized;
}

function etagMatches(ifNoneMatchHeader, currentEtag) {
  const header = String(ifNoneMatchHeader || '').trim();
  if (!header || !currentEtag) return false;
  if (header === '*') return true;
  const target = normalizeWeakEtag(currentEtag);
  if (!target) return false;
  return header.split(',').some(candidate => normalizeWeakEtag(candidate) === target);
}

function acceptsGzip(acceptEncodingHeader) {
  const header = String(acceptEncodingHeader || '');
  if (!header) return false;
  let wildcardQuality = null;
  for (const part of header.split(',')) {
    const [rawName, ...params] = part.trim().split(';');
    const name = rawName.trim().toLowerCase();
    if (!name) continue;
    let quality = 1;
    for (const param of params) {
      const [k, v] = param.split('=').map(item => item.trim().toLowerCase());
      if (k === 'q') {
        const parsed = Number(v);
        if (Number.isFinite(parsed)) quality = parsed;
      }
    }
    if (name === 'gzip' || name === 'x-gzip') return quality > 0;
    if (name === '*') wildcardQuality = quality;
  }
  return wildcardQuality != null && wildcardQuality > 0;
}

function createStaticFileServer({
  mimeTypes = {},
  maxEntries = 64,
  minCompressBytes = 1024,
  maxCacheFileBytes = 4 * 1024 * 1024,
} = {}) {
  const cache = new Map();
  const inflight = new Map();

  function remember(key, entry) {
    if (entry.raw.length > maxCacheFileBytes) return;
    cache.delete(key);
    cache.set(key, entry);
    while (cache.size > maxEntries) {
      cache.delete(cache.keys().next().value);
    }
  }

  async function loadEntry(filePath, stats) {
    const size = stats.size;
    const mtimeMs = stats.mtimeMs;
    const cached = cache.get(filePath);
    if (cached && cached.size === size && cached.mtimeMs === mtimeMs) {
      cache.delete(filePath);
      cache.set(filePath, cached);
      return cached;
    }

    const inflightKey = `${filePath}:${size}:${mtimeMs}`;
    if (inflight.has(inflightKey)) return inflight.get(inflightKey);

    const loading = (async () => {
      const raw = await fs.promises.readFile(filePath);
      const ext = path.extname(filePath).toLowerCase();
      const contentType = mimeTypes[ext] || 'application/octet-stream';
      const compressible = COMPRESSIBLE_EXTENSIONS.has(ext) && raw.length >= minCompressBytes;
      let gzip = null;
      if (compressible) {
        const compressed = await gzipAsync(raw, { level: 6 });
        if (compressed.length < raw.length) gzip = compressed;
      }
      const etag = `W/"${raw.length.toString(16)}-${Math.trunc(mtimeMs).toString(16)}"`;
      const entry = {
        size: raw.length,
        mtimeMs,
        etag,
        contentType,
        compressible,
        raw,
        gzip,
      };
      remember(filePath, entry);
      return entry;
    })();

    inflight.set(inflightKey, loading);
    try {
      return await loading;
    } finally {
      inflight.delete(inflightKey);
    }
  }

  async function serve(res, filePath, req = null) {
    try {
      const stats = await fs.promises.stat(filePath);
      if (!stats.isFile()) {
        res.writeHead(404);
        res.end('Not Found');
        return;
      }
      const entry = await loadEntry(filePath, stats);
      const method = String(req?.method || 'GET').toUpperCase();
      const baseHeaders = {
        'Content-Type': entry.contentType,
        'Cache-Control': 'no-cache',
        'ETag': entry.etag,
      };
      if (entry.compressible) {
        baseHeaders['Vary'] = 'Accept-Encoding';
      }

      if ((method === 'GET' || method === 'HEAD') && etagMatches(req?.headers?.['if-none-match'], entry.etag)) {
        res.writeHead(304, baseHeaders);
        res.end();
        return;
      }

      const useGzip = Boolean(entry.gzip && acceptsGzip(req?.headers?.['accept-encoding']));
      const payload = useGzip ? entry.gzip : entry.raw;
      const headers = {
        ...baseHeaders,
        'Content-Length': String(payload.length),
      };
      if (useGzip) headers['Content-Encoding'] = 'gzip';

      res.writeHead(200, headers);
      if (method === 'HEAD') res.end();
      else res.end(payload);
    } catch (error) {
      if (res.headersSent) {
        if (!res.writableEnded) res.end();
        return;
      }
      if (error && (error.code === 'ENOENT' || error.code === 'ENOTDIR')) {
        res.writeHead(404);
        res.end('Not Found');
        return;
      }
      res.writeHead(500);
      res.end('Internal Server Error');
    }
  }

  function clear() {
    cache.clear();
  }

  return { serve, clear, size: () => cache.size };
}

module.exports = {
  acceptsGzip,
  createStaticFileServer,
  etagMatches,
  normalizeWeakEtag,
};
