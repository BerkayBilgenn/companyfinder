import test from 'node:test';
import assert from 'node:assert/strict';
import { GeocodeService, buildQueries } from '../src/geocode.js';

function makeDb(leads = []) {
  const cache = new Map();
  const updates = [];
  const rows = leads.map((lead) => ({ ...lead }));

  return {
    rows,
    cache,
    updates,
    getLead(id) {
      return rows.find((lead) => lead.id === id) || null;
    },
    listLeadsForGeocode({ statuses = ['pending'], limit = 500 } = {}) {
      return rows
        .filter((lead) => statuses.includes(lead.geocodeStatus || 'pending'))
        .slice(0, limit);
    },
    getGeocodeCache(query) {
      return cache.get(query) || null;
    },
    setGeocodeCache(entry) {
      cache.set(entry.query, { ...entry, createdAt: new Date().toISOString() });
      return cache.get(entry.query);
    },
    setLeadGeocode(id, entry) {
      updates.push({ id, ...entry });
      const lead = rows.find((row) => row.id === id);
      if (lead) {
        lead.lat = entry.lat;
        lead.lon = entry.lon;
        lead.geocodeStatus = entry.status;
        lead.geocodeLabel = entry.label;
      }
      return lead;
    },
    getGeocodeStats() {
      return { total: rows.length, pending: 0, ok: 0, city: 0, failed: 0, none: 0, byStatus: {} };
    },
  };
}

function result(lat = '40.99', lon = '29.02', label = 'Moda, Kadıköy') {
  return [{ lat, lon, display_name: label }];
}

test('buildQueries narrows from full address to city and dedupes', () => {
  const full = buildQueries({
    name: 'Klinik A',
    address: 'Moda Cad. 1',
    city: 'Kadıköy',
    country: 'Türkiye',
  });
  assert.deepEqual(full, [
    { query: 'Klinik A, Moda Cad. 1, Kadıköy, Türkiye', kind: 'full' },
    { query: 'Moda Cad. 1, Kadıköy, Türkiye', kind: 'address' },
    { query: 'Kadıköy, Türkiye', kind: 'city' },
  ]);

  const withoutName = buildQueries({ address: 'Moda Cad. 1', city: 'Kadıköy', country: 'Türkiye' });
  assert.deepEqual(withoutName, [
    { query: 'Moda Cad. 1, Kadıköy, Türkiye', kind: 'address' },
    { query: 'Kadıköy, Türkiye', kind: 'city' },
  ]);

  assert.deepEqual(buildQueries({ city: 'Kadıköy' }), [{ query: 'Kadıköy', kind: 'city' }]);
  assert.deepEqual(buildQueries({}), []);
});

test('processLead resolves the first query and caches the result', async () => {
  const db = makeDb();
  const calls = [];
  const service = new GeocodeService({
    db,
    intervalMs: 0,
    sleep: async () => {},
    fetchImpl: async (url) => {
      calls.push(String(url));
      return { ok: true, json: async () => result() };
    },
  });

  const lead = { id: 'ld1', name: 'Klinik A', address: 'Moda Cad. 1', city: 'Kadıköy', country: 'Türkiye' };
  const status = await service.processLead(lead);
  assert.equal(status, 'ok');
  assert.equal(calls.length, 1);
  assert.equal(db.updates[0].lat, 40.99);
  assert.equal(db.updates[0].lon, 29.02);
  assert.equal(db.updates[0].status, 'ok');
  assert.equal(db.cache.size, 1);

  const cachedStatus = await service.processLead({ ...lead, id: 'ld2' });
  assert.equal(cachedStatus, 'ok');
  assert.equal(calls.length, 1);
  assert.equal(service.getStatus().cacheHits, 1);
});

test('processLead falls through to the city query', async () => {
  const db = makeDb();
  const calls = [];
  const service = new GeocodeService({
    db,
    intervalMs: 0,
    sleep: async () => {},
    fetchImpl: async (url) => {
      calls.push(String(url));
      const query = new URL(String(url)).searchParams.get('q');
      return { ok: true, json: async () => (query.startsWith('Moda') ? [] : result('41.01', '29.03', 'Kadıköy')) };
    },
  });

  const status = await service.processLead({ id: 'ld1', address: 'Moda Cad. 1', city: 'Kadıköy', country: 'Türkiye' });
  assert.equal(status, 'city');
  assert.equal(calls.length, 2);
  assert.equal(db.updates[0].status, 'city');
  assert.equal(db.updates[0].lat, 41.01);
});

test('processLead falls back to the offline city centre when Nominatim is empty', async () => {
  const db = makeDb();
  const service = new GeocodeService({
    db,
    intervalMs: 0,
    sleep: async () => {},
    fetchImpl: async () => ({ ok: true, json: async () => [] }),
  });

  const status = await service.processLead({ id: 'ld1', city: 'Kadıköy', country: 'Türkiye' });
  assert.equal(status, 'city');
  assert.equal(db.updates[0].status, 'city');
  assert.equal(db.updates[0].label, 'Kadıköy');
  assert.ok(Math.abs(db.updates[0].lat - 40.9903) < 0.001);
});

test('processLead marks unknown places as failed', async () => {
  const db = makeDb();
  const service = new GeocodeService({
    db,
    intervalMs: 0,
    sleep: async () => {},
    fetchImpl: async () => ({ ok: true, json: async () => [] }),
  });

  const status = await service.processLead({ id: 'ld1', city: 'Bilinmeyen Yer', country: 'Türkiye' });
  assert.equal(status, 'failed');
  assert.equal(db.updates[0].status, 'failed');
  assert.equal(db.updates[0].lat, null);
});

test('negative cache entries expire after the TTL', () => {
  const service = new GeocodeService({
    db: makeDb(),
    now: () => Date.parse('2026-12-06T12:00:00.000Z'),
  });

  const fresh = { status: 'failed', createdAt: '2026-12-01T12:00:00.000Z' };
  const stale = { status: 'failed', createdAt: '2026-10-01T12:00:00.000Z' };
  assert.equal(service.isExpiredNegative(fresh), false);
  assert.equal(service.isExpiredNegative(stale), true);
  assert.equal(service.isExpiredNegative({ status: 'ok', createdAt: '2026-10-01T12:00:00.000Z' }), false);
});

test('a 429 response pauses the queue and keeps the lead', async () => {
  const db = makeDb();
  const service = new GeocodeService({
    db,
    intervalMs: 0,
    pauseMs: 60_000,
    sleep: async () => {},
    now: () => 1_000_000,
    fetchImpl: async () => ({ ok: false, status: 429 }),
  });
  service.stopped = false;
  service.schedule = () => {};
  const lead = { id: 'ld1', city: 'Kadıköy', country: 'Türkiye' };
  service.queue = [lead];
  service.queued.add(lead.id);

  await service.loop();

  const status = service.getStatus();
  assert.equal(status.paused, true);
  assert.equal(status.pausedForMs, 60_000);
  assert.equal(service.queue.length, 1);
  assert.equal(service.queue[0].id, 'ld1');
  assert.match(status.lastError, /429/);
});

test('waitForSlot enforces the Nominatim rate limit', async () => {
  const waits = [];
  const service = new GeocodeService({
    db: makeDb(),
    intervalMs: 1100,
    now: () => 10_000,
    sleep: async (ms) => waits.push(ms),
  });
  service.lastRequestAt = 10_000;

  await service.waitForSlot();
  assert.deepEqual(waits, [1100]);
});

test('enqueuePending only queues leads with a place to resolve', () => {
  const db = makeDb([
    { id: 'a', city: 'Kadıköy', geocodeStatus: 'pending' },
    { id: 'b', city: '', address: '', geocodeStatus: 'pending' },
    { id: 'c', city: 'Ankara', geocodeStatus: 'pending' },
  ]);
  const service = new GeocodeService({ db, intervalMs: 0, sleep: async () => {} });

  const added = service.enqueuePending();
  assert.equal(added, 2);
  assert.deepEqual(service.queue.map((lead) => lead.id), ['a', 'c']);
  assert.equal(service.enqueuePending(), 0);
});
