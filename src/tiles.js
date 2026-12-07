import fsp from 'node:fs/promises';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { rewriteStyle, pickTileTemplate } from './map-style.js';

export const UPSTREAM = {
  style: 'https://tiles.openfreemap.org/styles/dark',
  tilejson: 'https://tiles.openfreemap.org/planet',
  glyphs: 'https://tiles.openfreemap.org/fonts',
  sprites: 'https://tiles.openfreemap.org/sprites',
  natural: 'https://tiles.openfreemap.org/natural_earth/ne2sr',
};

const DEFAULT_USER_AGENT = 'LeadForge/1.0 (local lead atlas)';
const DEFAULT_MAX_BYTES = 1024 * 1024 * 1024;
const STYLE_MAX_AGE_MS = 24 * 60 * 60 * 1000;

export function parseTileCoords(z, x, y) {
  const zi = Number(z);
  const xi = Number(x);
  const yi = Number(y);
  if (![zi, xi, yi].every(Number.isInteger)) return null;
  if (zi < 0 || zi > 22) return null;
  const span = 2 ** zi;
  if (xi < 0 || yi < 0 || xi >= span || yi >= span) return null;
  return { z: zi, x: xi, y: yi };
}

export function safeFontstack(value) {
  let text;
  try {
    text = decodeURIComponent(String(value || ''));
  } catch {
    return null;
  }
  if (!text || text.length > 120) return null;
  if (text.includes('..') || text.includes('/') || text.includes('\\')) return null;
  if (!/^[A-Za-z0-9 _.,+-]+$/.test(text)) return null;
  return text;
}

export function safeGlyphRange(value) {
  const text = String(value || '');
  const match = text.match(/^(\d{1,5})-(\d{1,5})$/);
  if (!match) return null;
  const start = Number(match[1]);
  const end = Number(match[2]);
  if (start < 0 || end < start || end > 65535) return null;
  return `${start}-${end}`;
}

export function safeSpritePath(value) {
  let text;
  try {
    text = decodeURIComponent(String(value || ''));
  } catch {
    return null;
  }
  if (!text || text.length > 160) return null;
  if (text.includes('..') || text.includes('\\') || text.startsWith('/')) return null;
  if (!/^[A-Za-z0-9_@./-]+\.(json|png)$/.test(text)) return null;
  return text;
}

export function cacheFilePath(cacheDir, kind, parts = []) {
  const root = path.resolve(cacheDir);
  const segments = [String(kind), ...parts.map((part) => String(part))];
  for (const segment of segments) {
    if (!segment || segment === '.' || segment === '..') throw new Error('Geçersiz cache yolu');
    if (segment.includes('/') || segment.includes('\\')) throw new Error('Geçersiz cache yolu');
  }
  const file = path.resolve(root, ...segments);
  if (!file.startsWith(root + path.sep)) throw new Error('Cache yolu dışarı taşıyor');
  return file;
}

async function readFileOrNull(file) {
  try {
    return await fsp.readFile(file);
  } catch (error) {
    if (error.code === 'ENOENT') return null;
    throw error;
  }
}

async function readJson(file) {
  const data = await readFileOrNull(file);
  if (!data) return null;
  try {
    return JSON.parse(data.toString('utf8'));
  } catch {
    return null;
  }
}

async function writeFileAtomic(file, data) {
  await fsp.mkdir(path.dirname(file), { recursive: true });
  const temp = `${file}.${process.pid}.${randomUUID()}.tmp`;
  await fsp.writeFile(temp, data);
  await fsp.rename(temp, file);
}

async function touch(file) {
  const now = new Date();
  try {
    await fsp.utimes(file, now, now);
  } catch {
    // A failed touch only weakens LRU accuracy; never fail a cache hit.
  }
}

async function walkFiles(dir, out = []) {
  let entries;
  try {
    entries = await fsp.readdir(dir, { withFileTypes: true });
  } catch (error) {
    if (error.code === 'ENOENT') return out;
    throw error;
  }
  for (const entry of entries) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      await walkFiles(full, out);
    } else if (entry.isFile()) {
      try {
        const stat = await fsp.stat(full);
        out.push({ file: full, size: stat.size, mtimeMs: stat.mtimeMs });
      } catch {
        // A file removed while scanning is not an error.
      }
    }
  }
  return out;
}

export async function directoryStats(cacheDir) {
  const files = await walkFiles(cacheDir);
  return {
    files: files.length,
    bytes: files.reduce((sum, entry) => sum + entry.size, 0),
  };
}

export async function pruneCache(cacheDir, maxBytes = DEFAULT_MAX_BYTES) {
  const files = await walkFiles(cacheDir);
  let total = files.reduce((sum, entry) => sum + entry.size, 0);
  if (total <= maxBytes) return { removed: 0, freed: 0, total, files: files.length };

  const protectedNames = new Set(['style.json', 'tilejson.json']);
  const candidates = files
    .filter((entry) => !protectedNames.has(path.basename(entry.file)))
    .sort((a, b) => a.mtimeMs - b.mtimeMs);

  let removed = 0;
  let freed = 0;
  for (const entry of candidates) {
    if (total <= maxBytes) break;
    try {
      await fsp.unlink(entry.file);
      total -= entry.size;
      freed += entry.size;
      removed += 1;
    } catch {
      // Another request may have removed it first.
    }
  }
  return { removed, freed, total, files: files.length - removed };
}

async function fetchUpstream(url, {
  fetchImpl = fetch,
  userAgent = DEFAULT_USER_AGENT,
  timeoutMs = 15000,
  retries = 1,
} = {}) {
  let lastError = null;
  for (let attempt = 0; attempt <= retries; attempt += 1) {
    try {
      const response = await fetchImpl(url, {
        headers: {
          'user-agent': userAgent,
          accept: '*/*',
        },
        signal: timeoutMs ? AbortSignal.timeout(timeoutMs) : undefined,
      });
      if (!response.ok) {
        const error = new Error(`OpenFreeMap ${response.status}`);
        error.status = response.status;
        if (response.status >= 500 && attempt < retries) {
          lastError = error;
          continue;
        }
        throw error;
      }
      return response;
    } catch (error) {
      lastError = error;
      const retryable = !error.status || error.status >= 500;
      if (!retryable || attempt >= retries) break;
    }
  }
  throw lastError || new Error('OpenFreeMap isteği başarısız');
}

function tileUrl(template, { z, x, y }) {
  return template
    .replace(/\{z\}/g, String(z))
    .replace(/\{x\}/g, String(x))
    .replace(/\{y\}/g, String(y));
}

export class TileService {
  constructor({
    cacheDir,
    maxBytes = DEFAULT_MAX_BYTES,
    fetchImpl = fetch,
    userAgent = DEFAULT_USER_AGENT,
    upstream = UPSTREAM,
    log = () => {},
    now = () => Date.now(),
    autoRefresh = true,
    styleMaxAgeMs = STYLE_MAX_AGE_MS,
  } = {}) {
    if (!cacheDir) throw new Error('TileService için cacheDir gerekli');
    this.cacheDir = path.resolve(cacheDir);
    this.maxBytes = Number(maxBytes) || DEFAULT_MAX_BYTES;
    this.fetchImpl = fetchImpl;
    this.userAgent = userAgent;
    this.upstream = { ...UPSTREAM, ...upstream };
    this.log = log;
    this.now = now;
    this.autoRefresh = autoRefresh;
    this.styleMaxAgeMs = styleMaxAgeMs;
    this.styleCache = null;
    this.tileTemplate = null;
    this.stylePromise = null;
    this.refreshPromise = null;
    this.inflight = new Map();
    this.lastPrune = 0;
    this.stats = { hits: 0, misses: 0, errors: 0 };
    this.stylePath = path.join(this.cacheDir, 'style.json');
    this.tilejsonPath = path.join(this.cacheDir, 'tilejson.json');
  }

  async init() {
    await fsp.mkdir(this.cacheDir, { recursive: true });
    await this.prune();
    await this.loadMetadata();
    if (this.autoRefresh && this.styleCache) {
      let stale = true;
      try {
        const stat = await fsp.stat(this.stylePath);
        stale = this.now() - stat.mtimeMs > this.styleMaxAgeMs;
      } catch {
        stale = true;
      }
      if (stale) {
        this.refreshStyle().catch((error) => {
          this.log(`[tiles] stil yenilenemedi: ${error.message}`);
        });
      }
    }
    return this;
  }

  async loadMetadata() {
    const [style, tilejson] = await Promise.all([
      readJson(this.stylePath),
      readJson(this.tilejsonPath),
    ]);
    if (style && style.version === 8) this.styleCache = style;
    if (tilejson?.tiles) {
      try {
        this.tileTemplate = pickTileTemplate(tilejson);
      } catch {
        this.tileTemplate = null;
      }
    }
  }

  async fetchJson(url) {
    const response = await fetchUpstream(url, {
      fetchImpl: this.fetchImpl,
      userAgent: this.userAgent,
    });
    return response.json();
  }

  async refreshStyle() {
    if (this.refreshPromise) return this.refreshPromise;
    this.refreshPromise = (async () => {
      const base = await this.fetchJson(this.upstream.style);
      let tilejson = null;
      try {
        tilejson = await this.fetchJson(this.upstream.tilejson);
      } catch (error) {
        tilejson = await readJson(this.tilejsonPath);
        if (!tilejson) throw error;
        this.log('[tiles] TileJSON canlı alınamadı; cache kullanılıyor');
      }
      const template = pickTileTemplate(tilejson);
      const style = rewriteStyle(base, tilejson);
      this.tileTemplate = template;
      this.styleCache = style;
      await Promise.all([
        writeFileAtomic(this.stylePath, Buffer.from(JSON.stringify(style))),
        writeFileAtomic(this.tilejsonPath, Buffer.from(JSON.stringify({ ...tilejson, tiles: [template] }))),
      ]);
      return style;
    })().finally(() => {
      this.refreshPromise = null;
    });
    return this.refreshPromise;
  }

  async getStyle() {
    if (this.styleCache) return this.styleCache;
    if (!this.stylePromise) {
      this.stylePromise = this.refreshStyle().finally(() => {
        this.stylePromise = null;
      });
    }
    return this.stylePromise;
  }

  async ensureTileTemplate() {
    if (this.tileTemplate) return this.tileTemplate;
    const cached = await readJson(this.tilejsonPath);
    if (cached?.tiles) {
      this.tileTemplate = pickTileTemplate(cached);
      return this.tileTemplate;
    }
    const tilejson = await this.fetchJson(this.upstream.tilejson);
    this.tileTemplate = pickTileTemplate(tilejson);
    await writeFileAtomic(this.tilejsonPath, Buffer.from(JSON.stringify(tilejson)));
    return this.tileTemplate;
  }

  async prune() {
    const result = await pruneCache(this.cacheDir, this.maxBytes);
    this.lastPrune = this.now();
    if (result.removed) this.log(`[tiles] ${result.removed} dosya silindi (${Math.round(result.freed / 1024)} KB)`);
    return result;
  }

  maybePrune() {
    if (this.now() - this.lastPrune < 60_000) return;
    this.lastPrune = this.now();
    this.prune().catch((error) => this.log(`[tiles] prune hatası: ${error.message}`));
  }

  async getAsset({ kind, parts, upstreamUrl, contentType }) {
    const file = cacheFilePath(this.cacheDir, kind, parts);
    const cached = await readFileOrNull(file);
    if (cached) {
      this.stats.hits += 1;
      touch(file);
      return { data: cached, contentType, cache: 'hit' };
    }

    const running = this.inflight.get(file);
    if (running) return running;

    const promise = this.fetchAndStore({ file, upstreamUrl, contentType })
      .finally(() => this.inflight.delete(file));
    this.inflight.set(file, promise);
    return promise;
  }

  async fetchAndStore({ file, upstreamUrl, contentType }) {
    this.stats.misses += 1;
    try {
      const response = await fetchUpstream(upstreamUrl, {
        fetchImpl: this.fetchImpl,
        userAgent: this.userAgent,
      });
      const data = Buffer.from(await response.arrayBuffer());
      await writeFileAtomic(file, data);
      this.maybePrune();
      return { data, contentType, cache: 'miss' };
    } catch (error) {
      this.stats.errors += 1;
      const status = error.status === 404 ? 404 : 503;
      const wrapped = new Error(status === 404 ? 'Harita varlığı bulunamadı' : 'tile cache miss');
      wrapped.status = status;
      wrapped.cause = error;
      throw wrapped;
    }
  }

  async getTile(z, x, y) {
    const coords = parseTileCoords(z, x, y);
    if (!coords) {
      const error = new Error('Geçersiz tile koordinatı');
      error.status = 400;
      throw error;
    }
    let template;
    try {
      template = await this.ensureTileTemplate();
    } catch (cause) {
      const error = new Error('tile cache miss');
      error.status = 503;
      error.cause = cause;
      throw error;
    }
    return this.getAsset({
      kind: 'vector',
      parts: [coords.z, coords.x, `${coords.y}.pbf`],
      upstreamUrl: tileUrl(template, coords),
      contentType: 'application/x-protobuf',
    });
  }

  async getGlyph(fontstack, range) {
    const font = safeFontstack(fontstack);
    const safeRange = safeGlyphRange(range);
    if (!font || !safeRange) {
      const error = new Error('Geçersiz glyph isteği');
      error.status = 400;
      throw error;
    }
    return this.getAsset({
      kind: 'glyphs',
      parts: [font, `${safeRange}.pbf`],
      upstreamUrl: `${this.upstream.glyphs}/${encodeURIComponent(font)}/${safeRange}.pbf`,
      contentType: 'application/x-protobuf',
    });
  }

  async getSprite(rest) {
    const safe = safeSpritePath(rest);
    if (!safe) {
      const error = new Error('Geçersiz sprite isteği');
      error.status = 400;
      throw error;
    }
    return this.getAsset({
      kind: 'sprites',
      parts: safe.split('/'),
      upstreamUrl: `${this.upstream.sprites}/${safe}`,
      contentType: safe.endsWith('.json') ? 'application/json; charset=utf-8' : 'image/png',
    });
  }

  async getNatural(z, x, y) {
    const coords = parseTileCoords(z, x, y);
    if (!coords) {
      const error = new Error('Geçersiz natural tile koordinatı');
      error.status = 400;
      throw error;
    }
    return this.getAsset({
      kind: 'natural',
      parts: [coords.z, coords.x, `${coords.y}.png`],
      upstreamUrl: `${this.upstream.natural}/${coords.z}/${coords.x}/${coords.y}.png`,
      contentType: 'image/png',
    });
  }

  async getStatus() {
    const stats = await directoryStats(this.cacheDir);
    return {
      cacheBytes: stats.bytes,
      cacheFiles: stats.files,
      maxBytes: this.maxBytes,
      hits: this.stats.hits,
      misses: this.stats.misses,
      errors: this.stats.errors,
      styleCached: Boolean(this.styleCache),
      tileTemplateCached: Boolean(this.tileTemplate),
    };
  }
}

export { DEFAULT_MAX_BYTES, DEFAULT_USER_AGENT };
