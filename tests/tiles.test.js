import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {
  TileService,
  UPSTREAM,
  cacheFilePath,
  directoryStats,
  parseTileCoords,
  pruneCache,
  safeFontstack,
  safeGlyphRange,
  safeSpritePath,
} from '../src/tiles.js';
import { ATLAS_COLORS, pickTileTemplate, rewriteStyle, withOrigin } from '../src/map-style.js';

const BASE_STYLE = {
  version: 8,
  name: 'OpenFreeMap Dark',
  sources: {
    openmaptiles: { type: 'vector', url: 'https://example.test/tiles.json' },
    ne2_shaded: { type: 'raster', tiles: ['https://example.test/natural/{z}/{x}/{y}.png'] },
  },
  glyphs: 'https://example.test/fonts/{fontstack}/{range}.pbf',
  sprite: 'https://example.test/sprite',
  layers: [
    { id: 'background', type: 'background', paint: { 'background-color': 'rgb(12,12,12)' } },
    { id: 'water', type: 'fill', source: 'openmaptiles', 'source-layer': 'water', paint: { 'fill-color': 'rgb(27,27,29)' } },
    { id: 'building', type: 'fill', source: 'openmaptiles', 'source-layer': 'building', paint: { 'fill-color': 'rgb(10,10,10)' } },
    { id: 'place_city', type: 'symbol', source: 'openmaptiles', 'source-layer': 'place', paint: { 'text-color': '#fff' } },
  ],
};

const TILEJSON = {
  tilejson: '3.0.0',
  minzoom: 0,
  maxzoom: 14,
  tiles: ['https://tiles.example.test/planet/20260101_000000_pt/{z}/{x}/{y}.pbf'],
};

function tempDir(prefix = 'lf-tiles-') {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

function jsonResponse(value) {
  return new Response(JSON.stringify(value), {
    status: 200,
    headers: { 'content-type': 'application/json' },
  });
}

function makeFetch(calls, { tileBody = new Uint8Array([1, 2, 3]) } = {}) {
  return async (url) => {
    const text = String(url);
    calls.push(text);
    if (text === UPSTREAM.style) return jsonResponse(BASE_STYLE);
    if (text === UPSTREAM.tilejson) return jsonResponse(TILEJSON);
    if (text.includes('/planet/')) return new Response(tileBody, { status: 200 });
    if (text.includes('/fonts/')) return new Response(new Uint8Array([4, 5]), { status: 200 });
    if (text.includes('/sprites/')) return new Response(new Uint8Array([6]), { status: 200 });
    if (text.includes('/natural_earth/')) return new Response(new Uint8Array([7]), { status: 200 });
    return new Response('not found', { status: 404 });
  };
}

test('rewriteStyle points every asset at the local proxy', () => {
  const style = rewriteStyle(BASE_STYLE, TILEJSON, { origin: 'http://127.0.0.1:4400/' });

  assert.equal(style.name, 'LeadForge Atlas');
  assert.deepEqual(style.sources.openmaptiles.tiles, [
    'http://127.0.0.1:4400/api/map/tiles/{z}/{x}/{y}.pbf',
  ]);
  assert.equal(style.sources.openmaptiles.maxzoom, 14);
  assert.deepEqual(style.sources.ne2_shaded.tiles, [
    'http://127.0.0.1:4400/api/map/natural/{z}/{x}/{y}.png',
  ]);
  assert.equal(style.glyphs, 'http://127.0.0.1:4400/api/map/glyphs/{fontstack}/{range}.pbf');
  assert.equal(style.sprite, 'http://127.0.0.1:4400/api/map/sprites/ofm_f384/ofm');
});

test('rewriteStyle applies the Atlas palette and adds 3D buildings', () => {
  const style = rewriteStyle(BASE_STYLE, TILEJSON);
  const background = style.layers.find((layer) => layer.id === 'background');
  const water = style.layers.find((layer) => layer.id === 'water');
  const building = style.layers.find((layer) => layer.id === 'building');
  const extrusion = style.layers.find((layer) => layer.id === 'atlas-buildings-3d');

  assert.equal(background.paint['background-color'], ATLAS_COLORS.bg);
  assert.equal(water.paint['fill-color'], ATLAS_COLORS.water);
  assert.equal(building.paint['fill-color'], ATLAS_COLORS.building);
  assert.ok(extrusion);
  assert.equal(extrusion.type, 'fill-extrusion');
  assert.equal(extrusion.minzoom, 15);
  assert.equal(style.layers[style.layers.indexOf(building) + 1].id, 'atlas-buildings-3d');
});

test('withOrigin absolutizes a cached style without mutating it', () => {
  const cached = rewriteStyle(BASE_STYLE, TILEJSON);
  assert.equal(cached.sprite, '/api/map/sprites/ofm_f384/ofm');

  const served = withOrigin(cached, 'http://127.0.0.1:4400/');
  assert.equal(served.sprite, 'http://127.0.0.1:4400/api/map/sprites/ofm_f384/ofm');
  assert.equal(served.glyphs, 'http://127.0.0.1:4400/api/map/glyphs/{fontstack}/{range}.pbf');
  assert.deepEqual(served.sources.openmaptiles.tiles, [
    'http://127.0.0.1:4400/api/map/tiles/{z}/{x}/{y}.pbf',
  ]);
  assert.deepEqual(served.sources.ne2_shaded.tiles, [
    'http://127.0.0.1:4400/api/map/natural/{z}/{x}/{y}.png',
  ]);

  // The cached copy must stay portable for the next origin/port.
  assert.equal(cached.sprite, '/api/map/sprites/ofm_f384/ofm');
  assert.deepEqual(cached.sources.openmaptiles.tiles, ['/api/map/tiles/{z}/{x}/{y}.pbf']);

  assert.equal(withOrigin(cached, ''), cached);
});

test('rewriteStyle rejects invalid styles and tile templates', () => {
  assert.throws(() => rewriteStyle({ version: 7 }, TILEJSON), /Geçersiz MapLibre stili/);
  assert.throws(() => rewriteStyle({ version: 8, sources: {} }, TILEJSON), /openmaptiles/);
  assert.throws(() => pickTileTemplate({ tiles: [] }), /tile şablonu/);
  assert.throws(() => pickTileTemplate({ tiles: ['https://example.test/no-placeholder'] }), /tile şablonu/);
});

test('tile coordinate and path guards reject traversal and out-of-range input', () => {
  assert.deepEqual(parseTileCoords(2, 3, 1), { z: 2, x: 3, y: 1 });
  assert.equal(parseTileCoords(-1, 0, 0), null);
  assert.equal(parseTileCoords(2, 4, 0), null);
  assert.equal(parseTileCoords(2, 0, 4), null);
  assert.equal(parseTileCoords(1.5, 0, 0), null);

  assert.equal(safeFontstack('Noto Sans Regular'), 'Noto Sans Regular');
  assert.equal(safeFontstack('../secrets'), null);
  assert.equal(safeFontstack('bad/font'), null);
  assert.equal(safeGlyphRange('0-255'), '0-255');
  assert.equal(safeGlyphRange('0-999999'), null);
  assert.equal(safeGlyphRange('256-0'), null);
  assert.equal(safeSpritePath('ofm_f384/ofm.json'), 'ofm_f384/ofm.json');
  assert.equal(safeSpritePath('../ofm.json'), null);
  assert.equal(safeSpritePath('/etc/passwd'), null);

  const dir = tempDir();
  assert.throws(() => cacheFilePath(dir, 'vector', ['..', 'x']), /Geçersiz cache yolu/);
  assert.throws(() => cacheFilePath(dir, 'vector', ['a/b']), /Geçersiz cache yolu/);
  fs.rmSync(dir, { recursive: true, force: true });
});

test('TileService fetches once, then serves tiles from the disk cache', async () => {
  const dir = tempDir();
  const calls = [];
  const service = new TileService({
    cacheDir: dir,
    fetchImpl: makeFetch(calls),
    autoRefresh: false,
  });
  await service.init();

  const style = await service.getStyle();
  assert.equal(style.layers.some((layer) => layer.id === 'atlas-buildings-3d'), true);

  const first = await service.getTile(2, 3, 1);
  assert.equal(first.cache, 'miss');
  assert.equal(first.contentType, 'application/x-protobuf');
  assert.deepEqual([...first.data], [1, 2, 3]);

  const tileCalls = calls.filter((url) => url.includes('/planet/')).length;
  const second = await service.getTile(2, 3, 1);
  assert.equal(second.cache, 'hit');
  assert.equal(calls.filter((url) => url.includes('/planet/')).length, tileCalls);

  const glyph = await service.getGlyph('Noto Sans Regular', '0-255');
  assert.equal(glyph.contentType, 'application/x-protobuf');
  assert.deepEqual([...glyph.data], [4, 5]);

  const sprite = await service.getSprite('ofm_f384/ofm.json');
  assert.equal(sprite.contentType, 'application/json; charset=utf-8');

  const natural = await service.getNatural(2, 2, 1);
  assert.equal(natural.contentType, 'image/png');

  const status = await service.getStatus();
  assert.equal(status.hits, 1);
  assert.equal(status.misses, 4);
  assert.equal(status.styleCached, true);
  assert.equal(status.tileTemplateCached, true);
  assert.ok(status.cacheFiles >= 6);

  fs.rmSync(dir, { recursive: true, force: true });
});

test('TileService reports 503 when the cache is cold and upstream is offline', async () => {
  const dir = tempDir();
  const service = new TileService({
    cacheDir: dir,
    fetchImpl: async () => {
      throw new Error('offline');
    },
    autoRefresh: false,
  });
  await service.init();

  await assert.rejects(() => service.getTile(2, 3, 1), (error) => error.status === 503);
  await assert.rejects(() => service.getStyle(), /offline|OpenFreeMap/);
  fs.rmSync(dir, { recursive: true, force: true });
});

test('TileService uses a cached style when the live refresh fails', async () => {
  const dir = tempDir();
  const calls = [];
  const online = new TileService({
    cacheDir: dir,
    fetchImpl: makeFetch(calls),
    autoRefresh: false,
  });
  await online.init();
  await online.getStyle();

  const offline = new TileService({
    cacheDir: dir,
    fetchImpl: async () => {
      throw new Error('offline');
    },
    autoRefresh: false,
  });
  await offline.init();
  const style = await offline.getStyle();
  assert.equal(style.name, 'LeadForge Atlas');
  assert.equal(style.sources.openmaptiles.tiles[0], '/api/map/tiles/{z}/{x}/{y}.pbf');

  fs.rmSync(dir, { recursive: true, force: true });
});

test('pruneCache removes least-recently-used tiles but keeps metadata', async () => {
  const dir = tempDir();
  const oldFile = path.join(dir, 'vector', 'old.pbf');
  const freshFile = path.join(dir, 'vector', 'fresh.pbf');
  const styleFile = path.join(dir, 'style.json');
  await fsp.mkdir(path.dirname(oldFile), { recursive: true });
  await fsp.writeFile(oldFile, Buffer.alloc(100));
  await fsp.writeFile(freshFile, Buffer.alloc(100));
  await fsp.writeFile(styleFile, Buffer.alloc(100));

  const old = new Date(Date.now() - 60_000);
  await fsp.utimes(oldFile, old, old);
  await fsp.utimes(styleFile, old, old);

  const result = await pruneCache(dir, 120);
  assert.equal(result.removed, 2);
  assert.equal(fs.existsSync(oldFile), false);
  assert.equal(fs.existsSync(freshFile), false);
  assert.equal(fs.existsSync(styleFile), true);

  const stats = await directoryStats(dir);
  assert.equal(stats.files, 1);
  assert.equal(stats.bytes, 100);

  fs.rmSync(dir, { recursive: true, force: true });
});
