import http from 'node:http';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createConfig, ensureDataDir } from './config.js';
import { LeadStore, LEAD_STATUSES } from './db.js';
import { FirecrawlClient } from './firecrawl.js';
import { runScan, subscribeScan, getActiveScanId } from './scan.js';
import { syncAll, obsidianUri, vaultName } from './obsidian.js';
import { toCsv, toJson, exportFilename } from './export.js';
import { TileService } from './tiles.js';
import { GeocodeService } from './geocode.js';
import { withOrigin } from './map-style.js';

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.ico': 'image/x-icon',
  '.woff2': 'font/woff2',
  '.map': 'application/json; charset=utf-8',
};

class HttpError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

function securityHeaders() {
  return {
    'x-content-type-options': 'nosniff',
    'referrer-policy': 'no-referrer',
    'x-frame-options': 'DENY',
  };
}

function sendJson(res, status, data) {
  const body = JSON.stringify(data);
  res.writeHead(status, {
    ...securityHeaders(),
    'content-type': 'application/json; charset=utf-8',
    'cache-control': 'no-store',
  });
  res.end(body);
}

function sendText(res, status, text, contentType = 'text/plain; charset=utf-8') {
  res.writeHead(status, {
    ...securityHeaders(),
    'content-type': contentType,
    'cache-control': 'no-store',
  });
  res.end(text);
}

function sendBinary(res, status, data, contentType, cacheControl = 'public, max-age=31536000, immutable') {
  res.writeHead(status, {
    ...securityHeaders(),
    'content-type': contentType,
    'content-length': data.length,
    'cache-control': cacheControl,
  });
  res.end(data);
}

async function readJson(req, limit = 1_000_000) {
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > limit) throw new HttpError(413, 'İstek gövdesi çok büyük');
    chunks.push(chunk);
  }
  if (!chunks.length) return {};
  try {
    return JSON.parse(Buffer.concat(chunks).toString('utf8'));
  } catch {
    throw new HttpError(400, 'Geçersiz JSON gövdesi');
  }
}

function clamp(value, min, max, fallback) {
  const number = Number(value);
  if (!Number.isFinite(number)) return fallback;
  return Math.min(Math.max(number, min), max);
}

function parseBool(value, fallback = false) {
  if (value === undefined || value === null) return fallback;
  return value === true || value === '1' || value === 'true' || value === 'on';
}

function serializeLead(lead, config) {
  return {
    ...lead,
    obsidianUri: lead.obsidianPath ? obsidianUri(config, lead.obsidianPath) : null,
    vaultName: vaultName(config),
  };
}

async function serveStatic(req, res, config, pathname) {
  if (req.method !== 'GET' && req.method !== 'HEAD') {
    sendText(res, 405, 'Method not allowed');
    return;
  }
  let relative;
  try {
    relative = decodeURIComponent(pathname);
  } catch {
    sendText(res, 400, 'Bad request');
    return;
  }
  if (relative === '/' || relative === '') relative = '/index.html';
  const filePath = path.normalize(path.join(config.publicDir, relative));
  const prefix = path.resolve(config.publicDir) + path.sep;
  if (!filePath.startsWith(prefix)) {
    sendText(res, 403, 'Forbidden');
    return;
  }
  let data;
  try {
    data = await fs.readFile(filePath);
  } catch {
    sendText(res, 404, 'Bulunamadı');
    return;
  }
  const headers = {
    ...securityHeaders(),
    'content-type': MIME[path.extname(filePath).toLowerCase()] || 'application/octet-stream',
    'cache-control': 'no-cache',
    'content-security-policy': "default-src 'self'; img-src 'self' data: blob:; style-src 'self' 'unsafe-inline'; script-src 'self'; connect-src 'self'; font-src 'self'; worker-src 'self' blob:; child-src 'self' blob:; base-uri 'none'; form-action 'self'",
  };
  res.writeHead(200, headers);
  if (req.method === 'HEAD') res.end();
  else res.end(data);
}

async function handleApi(req, res, url, { config, db, client, tiles, geocode }) {
  const pathname = url.pathname;

  if (req.method === 'GET' && pathname === '/api/health') {
    const firecrawl = await client.health();
    let vault = { ok: false, path: config.vaultPath, error: '' };
    if (config.vaultPath) {
      try {
        const stat = await fs.stat(config.vaultPath);
        vault.ok = stat.isDirectory();
        if (!vault.ok) vault.error = 'Bir klasör değil';
      } catch (error) {
        vault.error = error.message;
      }
    } else {
      vault.error = 'Obsidian klasörü seçilmedi.';
    }
    sendJson(res, 200, {
      ok: true,
      version: '1.0.0',
      firecrawl,
      vault,
      activeScanId: getActiveScanId(),
      now: new Date().toISOString(),
    });
    return;
  }

  if (req.method === 'GET' && pathname === '/api/stats') {
    sendJson(res, 200, db.getStats());
    return;
  }

  if (req.method === 'GET' && pathname === '/api/facets') {
    sendJson(res, 200, db.getFacets());
    return;
  }

  if (req.method === 'GET' && pathname === '/api/map/style') {
    if (!tiles) throw new HttpError(503, 'Harita servisi hazır değil');
    const host = String(req.headers.host || '').trim();
    const origin = /^[a-z0-9.\-:[\]]+$/i.test(host) ? `http://${host}` : `http://${config.host}:${config.port}`;
    sendJson(res, 200, withOrigin(await tiles.getStyle(), origin));
    return;
  }

  if (req.method === 'GET' && pathname === '/api/map/status') {
    if (!tiles) throw new HttpError(503, 'Harita servisi hazır değil');
    sendJson(res, 200, await tiles.getStatus());
    return;
  }

  const mapTileMatch = pathname.match(/^\/api\/map\/tiles\/([^/]+)\/([^/]+)\/([^/]+)\.pbf$/);
  if (req.method === 'GET' && mapTileMatch) {
    if (!tiles) throw new HttpError(503, 'Harita servisi hazır değil');
    let coords;
    try {
      coords = mapTileMatch.slice(1).map((part) => decodeURIComponent(part));
    } catch {
      throw new HttpError(400, 'Geçersiz tile isteği');
    }
    const asset = await tiles.getTile(coords[0], coords[1], coords[2]);
    sendBinary(res, 200, asset.data, asset.contentType);
    return;
  }

  const mapGlyphMatch = pathname.match(/^\/api\/map\/glyphs\/([^/]+)\/([^/]+)\.pbf$/);
  if (req.method === 'GET' && mapGlyphMatch) {
    if (!tiles) throw new HttpError(503, 'Harita servisi hazır değil');
    let fontstack;
    let range;
    try {
      [fontstack, range] = mapGlyphMatch.slice(1).map((part) => decodeURIComponent(part));
    } catch {
      throw new HttpError(400, 'Geçersiz glyph isteği');
    }
    const asset = await tiles.getGlyph(fontstack, range);
    sendBinary(res, 200, asset.data, asset.contentType);
    return;
  }

  const mapSpriteMatch = pathname.match(/^\/api\/map\/sprites\/(.+)$/);
  if (req.method === 'GET' && mapSpriteMatch) {
    if (!tiles) throw new HttpError(503, 'Harita servisi hazır değil');
    let rest;
    try {
      rest = decodeURIComponent(mapSpriteMatch[1]);
    } catch {
      throw new HttpError(400, 'Geçersiz sprite isteği');
    }
    const asset = await tiles.getSprite(rest);
    sendBinary(res, 200, asset.data, asset.contentType);
    return;
  }

  const mapNaturalMatch = pathname.match(/^\/api\/map\/natural\/([^/]+)\/([^/]+)\/([^/]+)\.png$/);
  if (req.method === 'GET' && mapNaturalMatch) {
    if (!tiles) throw new HttpError(503, 'Harita servisi hazır değil');
    let coords;
    try {
      coords = mapNaturalMatch.slice(1).map((part) => decodeURIComponent(part));
    } catch {
      throw new HttpError(400, 'Geçersiz natural tile isteği');
    }
    const asset = await tiles.getNatural(coords[0], coords[1], coords[2]);
    sendBinary(res, 200, asset.data, asset.contentType);
    return;
  }

  if (req.method === 'GET' && pathname === '/api/geocode/status') {
    if (!geocode) throw new HttpError(503, 'Geocoding servisi hazır değil');
    sendJson(res, 200, geocode.getStatus());
    return;
  }

  if (req.method === 'POST' && pathname === '/api/geocode') {
    if (!geocode) throw new HttpError(503, 'Geocoding servisi hazır değil');
    const body = await readJson(req);
    const queued = body.retry === true
      ? await geocode.retry({ limit: clamp(body.limit, 1, 5000, 500) })
      : await geocode.enqueuePending({ limit: clamp(body.limit, 1, 5000, 500) });
    sendJson(res, 200, { ok: true, queued, status: geocode.getStatus() });
    return;
  }

  if (req.method === 'GET' && pathname === '/api/leads') {
    const filters = {
      search: url.searchParams.get('search') || '',
      status: url.searchParams.get('status') || '',
      sector: url.searchParams.get('sector') || '',
      city: url.searchParams.get('city') || '',
      hasEmail: parseBool(url.searchParams.get('hasEmail')),
      hasPhone: parseBool(url.searchParams.get('hasPhone')),
      sort: url.searchParams.get('sort') || 'score',
      limit: clamp(url.searchParams.get('limit'), 1, 500, 50),
      offset: clamp(url.searchParams.get('offset'), 0, 1_000_000, 0),
    };
    const result = db.listLeads(filters);
    sendJson(res, 200, {
      ...result,
      items: result.items.map((lead) => serializeLead(lead, config)),
    });
    return;
  }

  const leadMatch = pathname.match(/^\/api\/leads\/([^/]+)$/);
  if (leadMatch) {
    const id = decodeURIComponent(leadMatch[1]);
    if (req.method === 'GET') {
      const lead = db.getLead(id);
      if (!lead) throw new HttpError(404, 'Lead bulunamadı');
      sendJson(res, 200, serializeLead(lead, config));
      return;
    }
    if (req.method === 'PATCH') {
      const body = await readJson(req);
      if (body.status !== undefined && !LEAD_STATUSES.includes(body.status)) {
        throw new HttpError(400, 'Geçersiz durum');
      }
      if (body.notes !== undefined && typeof body.notes !== 'string') {
        throw new HttpError(400, 'Notlar metin olmalı');
      }
      if (body.tags !== undefined) {
        if (!Array.isArray(body.tags)) throw new HttpError(400, 'Etiketler dizi olmalı');
        body.tags = body.tags.map((tag) => String(tag).trim()).filter(Boolean).slice(0, 30);
      }
      const lead = db.updateLead(id, body);
      if (!lead) throw new HttpError(404, 'Lead bulunamadı');
      if (geocode && lead.geocodeStatus === 'pending') geocode.enqueue(lead);
      let sync = null;
      let syncError = '';
      try {
        sync = await syncAll({ config, db });
      } catch (error) {
        syncError = error.message;
      }
      sendJson(res, 200, { lead: serializeLead(lead, config), sync, syncError });
      return;
    }
    if (req.method === 'DELETE') {
      const lead = db.deleteLead(id);
      if (!lead) throw new HttpError(404, 'Lead bulunamadı');
      let sync = null;
      let syncError = '';
      try {
        sync = await syncAll({ config, db });
      } catch (error) {
        syncError = error.message;
      }
      sendJson(res, 200, { ok: true, lead, sync, syncError });
      return;
    }
    throw new HttpError(405, 'Method not allowed');
  }

  if (req.method === 'GET' && pathname === '/api/scans') {
    sendJson(res, 200, { items: db.listScans(50) });
    return;
  }

  if (req.method === 'POST' && pathname === '/api/scans') {
    if (getActiveScanId()) throw new HttpError(409, 'Zaten aktif bir tarama var');
    const body = await readJson(req);
    const mode = body.mode === 'urls' ? 'urls' : 'search';
    const query = String(body.query || '').trim().slice(0, 200);
    const location = String(body.location || '').trim().slice(0, 100);
    const urls = (Array.isArray(body.urls) ? body.urls : String(body.urls || '').split(/[\n,]+/))
      .map((item) => String(item).trim())
      .filter(Boolean)
      .slice(0, 50);
    if (mode === 'search' && !query) throw new HttpError(400, 'Arama sorgusu gerekli');
    if (mode === 'urls' && !urls.length) throw new HttpError(400, 'En az bir URL gerekli');

    const scan = db.createScan({
      mode,
      query,
      location,
      urls,
      limit: clamp(body.limit, 1, config.maxLimit, config.defaultLimit),
      maxPages: clamp(body.maxPages, 0, config.maxMaxPages, config.defaultMaxPages),
      skipKnown: body.skipKnown !== false,
      skipDirectories: body.skipDirectories !== false,
    });

    setImmediate(() => {
      runScan({ config, db, client, scanId: scan.id })
        .then(() => {
          if (geocode) geocode.enqueuePending();
        })
        .catch((error) => {
          try {
            db.updateScan(scan.id, {
              status: 'failed',
              error: error.message,
              finishedAt: new Date().toISOString(),
            });
            db.addLog(scan.id, 'error', `Tarama başlatılamadı: ${error.message}`);
          } catch {
            // ignore
          }
        });
    });

    sendJson(res, 201, { scan });
    return;
  }

  const scanEventsMatch = pathname.match(/^\/api\/scans\/([^/]+)\/events$/);
  if (scanEventsMatch && req.method === 'GET') {
    const scanId = decodeURIComponent(scanEventsMatch[1]);
    const scan = db.getScan(scanId);
    if (!scan) throw new HttpError(404, 'Tarama bulunamadı');

    res.writeHead(200, {
      ...securityHeaders(),
      'content-type': 'text/event-stream; charset=utf-8',
      'cache-control': 'no-cache, no-transform',
      connection: 'keep-alive',
      'x-accel-buffering': 'no',
    });
    res.write('retry: 3000\n\n');

    const writeEvent = (type, data) => {
      res.write(`event: ${type}\ndata: ${JSON.stringify(data)}\n\n`);
    };

    const logs = db.getScanLogs(scanId, 500);
    writeEvent('snapshot', { scan, logs });

    let closed = false;
    let heartbeat = null;
    let unsubscribe = null;
    const cleanup = () => {
      if (closed) return;
      closed = true;
      if (heartbeat) clearInterval(heartbeat);
      if (unsubscribe) unsubscribe();
      try { res.end(); } catch { /* ignore */ }
    };

    if (scan.status === 'done' || scan.status === 'failed' || scan.status === 'interrupted') {
      writeEvent(scan.status === 'failed' ? 'failed' : 'done', { stats: scan.stats, error: scan.error });
      cleanup();
      return;
    }

    unsubscribe = subscribeScan(scanId, (event) => {
      if (closed) return;
      writeEvent(event.type, event);
      if (event.type === 'done' || event.type === 'failed') cleanup();
    });
    heartbeat = setInterval(() => {
      if (closed) return;
      res.write(': ping\n\n');
    }, 15000);
    req.on('close', cleanup);
    return;
  }

  const scanMatch = pathname.match(/^\/api\/scans\/([^/]+)$/);
  if (scanMatch && req.method === 'GET') {
    const scanId = decodeURIComponent(scanMatch[1]);
    const scan = db.getScan(scanId);
    if (!scan) throw new HttpError(404, 'Tarama bulunamadı');
    sendJson(res, 200, { scan, logs: db.getScanLogs(scanId, 500) });
    return;
  }

  if (req.method === 'GET' && pathname === '/api/export.csv') {
    const leads = db.listLeads({ limit: 100000, sort: 'score' }).items;
    const body = toCsv(leads);
    res.writeHead(200, {
      ...securityHeaders(),
      'content-type': 'text/csv; charset=utf-8',
      'content-disposition': `attachment; filename="${exportFilename('leadforge-leads', 'csv')}"`,
      'cache-control': 'no-store',
    });
    res.end(body);
    return;
  }

  if (req.method === 'GET' && pathname === '/api/export.json') {
    const leads = db.listLeads({ limit: 100000, sort: 'score' }).items;
    const body = toJson(leads);
    res.writeHead(200, {
      ...securityHeaders(),
      'content-type': 'application/json; charset=utf-8',
      'content-disposition': `attachment; filename="${exportFilename('leadforge-leads', 'json')}"`,
      'cache-control': 'no-store',
    });
    res.end(body);
    return;
  }

  if (req.method === 'GET' && pathname === '/api/settings') {
    sendJson(res, 200, {
      vaultPath: config.vaultPath,
      vaultName: vaultName(config),
      firecrawlUrl: config.firecrawlUrl,
      defaults: {
        limit: config.defaultLimit,
        maxPages: config.defaultMaxPages,
      },
    });
    return;
  }

  if (req.method === 'PATCH' && pathname === '/api/settings') {
    const body = await readJson(req);
    if (typeof body.vaultPath !== 'string' || !body.vaultPath.trim()) {
      throw new HttpError(400, 'Vault yolu gerekli');
    }
    const nextPath = path.resolve(body.vaultPath.trim());
    let stat;
    try {
      stat = await fs.stat(nextPath);
    } catch {
      throw new HttpError(400, `Klasör bulunamadı: ${nextPath}`);
    }
    if (!stat.isDirectory()) throw new HttpError(400, 'Vault yolu bir klasör olmalı');
    db.setSetting('vault_path', nextPath);
    config.vaultPath = nextPath;
    sendJson(res, 200, { ok: true, vaultPath: nextPath, vaultName: vaultName(config) });
    return;
  }

  if (req.method === 'POST' && pathname === '/api/sync') {
    try {
      const result = await syncAll({ config, db });
      sendJson(res, 200, { ok: true, ...result });
    } catch (error) {
      throw new HttpError(400, error.message);
    }
    return;
  }

  throw new HttpError(404, 'API endpoint bulunamadı');
}

export function createServer({ config, db, client, tiles, geocode }) {
  return http.createServer(async (req, res) => {
    let url;
    try {
      url = new URL(req.url, 'http://localhost');
    } catch {
      sendText(res, 400, 'Bad request');
      return;
    }

    try {
      if (url.pathname.startsWith('/api/')) {
        await handleApi(req, res, url, { config, db, client, tiles, geocode });
        return;
      }
      await serveStatic(req, res, config, url.pathname);
    } catch (error) {
      if (res.headersSent) {
        try { res.end(); } catch { /* ignore */ }
        return;
      }
      const status = error instanceof HttpError ? error.status : 500;
      if (status >= 500) console.error('[leadforge]', error);
      sendJson(res, status, { error: error.message || 'Sunucu hatası' });
    }
  });
}

async function main() {
  const config = createConfig();
  await ensureDataDir(config);
  const db = new LeadStore(config.dbPath);
  const savedVault = db.getSetting('vault_path');
  if (savedVault) config.vaultPath = savedVault;
  db.markInterruptedScans();
  const client = new FirecrawlClient(config);
  const tiles = new TileService({
    cacheDir: path.join(config.dataDir, 'tiles'),
    log: (message) => console.log(message),
  });
  await tiles.init();
  const geocode = new GeocodeService({ db, log: (message) => console.log(message) });
  geocode.enqueuePending();
  geocode.start();
  const server = createServer({ config, db, client, tiles, geocode });

  server.listen(config.port, config.host, async () => {
    console.log('');
    console.log('  LEADFORGE  ·  local lead engine');
    console.log('  ----------------------------------------');
    console.log(`  Dashboard : http://${config.host}:${config.port}`);
    console.log(`  Firecrawl : ${config.firecrawlUrl}`);
    console.log(`  Vault     : ${config.vaultPath}`);
    console.log('');
    const health = await client.health();
    if (health.ok) console.log('  Firecrawl Local: bağlı');
    else console.log(`  Firecrawl Local: KAPALI (${health.error})`);
    console.log('');
    console.log('  Kapatmak için Ctrl+C');
    console.log('');
  });

  const shutdown = () => {
    geocode.stop();
    server.close(() => {
      try { db.close(); } catch { /* ignore */ }
      process.exit(0);
    });
    setTimeout(() => process.exit(0), 3000).unref();
  };
  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  main().catch((error) => {
    console.error('[leadforge] başlatılamadı:', error);
    process.exit(1);
  });
}
