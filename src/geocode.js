import { lookupCityCoord } from '../public/city-coords.js';

export const NOMINATIM_URL = 'https://nominatim.openstreetmap.org/search';
const DEFAULT_USER_AGENT = 'LeadForge/1.0 (local lead atlas; http://127.0.0.1:4400)';

function clean(value) {
  return String(value ?? '').trim();
}

export function buildQueries(lead = {}) {
  const name = clean(lead.name);
  const address = clean(lead.address);
  const city = clean(lead.city);
  const country = clean(lead.country);
  const queries = [];
  const push = (parts, kind) => {
    const query = parts.filter(Boolean).join(', ');
    if (!query) return;
    if (queries.some((entry) => entry.query === query)) return;
    queries.push({ query, kind });
  };

  if (name) push([name, address, city, country], 'full');
  if (address) push([address, city, country], 'address');
  if (city) push([city, country], 'city');
  return queries;
}

export class GeocodeService {
  constructor({
    db,
    fetchImpl = fetch,
    nominatimUrl = NOMINATIM_URL,
    userAgent = DEFAULT_USER_AGENT,
    intervalMs = 1100,
    pauseMs = 60_000,
    timeoutMs = 15_000,
    negativeTtlMs = 30 * 24 * 60 * 60 * 1000,
    log = () => {},
    sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
    now = () => Date.now(),
  } = {}) {
    if (!db) throw new Error('GeocodeService için db gerekli');
    this.db = db;
    this.fetchImpl = fetchImpl;
    this.nominatimUrl = nominatimUrl;
    this.userAgent = userAgent;
    this.intervalMs = intervalMs;
    this.pauseMs = pauseMs;
    this.timeoutMs = timeoutMs;
    this.negativeTtlMs = negativeTtlMs;
    this.log = log;
    this.sleep = sleep;
    this.now = now;
    this.queue = [];
    this.queued = new Set();
    this.running = false;
    this.stopped = true;
    this.pausedUntil = 0;
    this.lastRequestAt = 0;
    this.current = null;
    this.lastError = '';
    this.timer = null;
    this.stats = { processed: 0, ok: 0, city: 0, failed: 0, requests: 0, cacheHits: 0 };
  }

  start() {
    this.stopped = false;
    this.kick();
  }

  stop() {
    this.stopped = true;
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
  }

  schedule(ms) {
    if (this.stopped) return;
    if (this.timer) clearTimeout(this.timer);
    this.timer = setTimeout(() => {
      this.timer = null;
      this.kick();
    }, Math.max(0, ms));
    this.timer.unref?.();
  }

  enqueue(items) {
    const list = Array.isArray(items) ? items : [items];
    let added = 0;
    for (const item of list) {
      const lead = typeof item === 'string' ? this.db.getLead(item) : item;
      if (!lead?.id) continue;
      if (!clean(lead.city) && !clean(lead.address)) continue;
      if (this.queued.has(lead.id)) continue;
      this.queued.add(lead.id);
      this.queue.push(lead);
      added += 1;
    }
    if (added) this.kick();
    return added;
  }

  enqueuePending({ statuses = ['pending'], limit = 500 } = {}) {
    const leads = this.db.listLeadsForGeocode({ statuses, limit });
    return this.enqueue(leads);
  }

  kick() {
    if (this.stopped || this.running || !this.queue.length) return;
    this.running = true;
    this.loop()
      .catch((error) => {
        this.lastError = error.message;
        this.log(`[geocode] ${error.message}`);
        this.schedule(this.pauseMs);
      })
      .finally(() => {
        this.running = false;
        this.current = null;
        if (!this.stopped && this.queue.length && this.pausedUntil <= this.now()) this.kick();
      });
  }

  async loop() {
    while (!this.stopped && this.queue.length) {
      if (this.pausedUntil > this.now()) {
        this.schedule(this.pausedUntil - this.now());
        return;
      }
      const lead = this.queue.shift();
      this.queued.delete(lead.id);
      this.current = lead.id;
      try {
        await this.processLead(lead);
      } catch (error) {
        if (error.status === 403 || error.status === 429) {
          this.queue.unshift(lead);
          this.queued.add(lead.id);
          this.pausedUntil = this.now() + this.pauseMs;
          this.lastError = `Nominatim ${error.status}; konum çözümleme ${Math.round(this.pauseMs / 1000)} sn duraklatıldı`;
          this.log(`[geocode] ${this.lastError}`);
          this.schedule(this.pauseMs);
          return;
        }
        this.lastError = error.message;
        this.log(`[geocode] ${error.message}`);
      }
    }
  }

  isExpiredNegative(cached) {
    if (cached?.status !== 'failed') return false;
    const created = Date.parse(cached.createdAt || '');
    return !Number.isFinite(created) || this.now() - created > this.negativeTtlMs;
  }

  async waitForSlot() {
    const wait = this.lastRequestAt + this.intervalMs - this.now();
    if (wait > 0) await this.sleep(wait);
  }

  async request(query) {
    await this.waitForSlot();
    const url = new URL(this.nominatimUrl);
    url.searchParams.set('format', 'jsonv2');
    url.searchParams.set('limit', '1');
    url.searchParams.set('q', query);
    url.searchParams.set('addressdetails', '0');

    this.lastRequestAt = this.now();
    this.stats.requests += 1;
    let response;
    try {
      response = await this.fetchImpl(url.toString(), {
        headers: {
          'user-agent': this.userAgent,
          accept: 'application/json',
          'accept-language': 'tr,en',
        },
        signal: this.timeoutMs ? AbortSignal.timeout(this.timeoutMs) : undefined,
      });
    } catch (error) {
      const wrapped = new Error(`Nominatim erişilemedi: ${error.message}`);
      wrapped.status = 0;
      throw wrapped;
    }
    if (!response.ok) {
      const error = new Error(`Nominatim ${response.status}`);
      error.status = response.status;
      throw error;
    }
    const data = await response.json();
    if (!Array.isArray(data) || !data.length) return null;
    const first = data[0];
    const lat = Number(first?.lat);
    const lon = Number(first?.lon);
    if (!Number.isFinite(lat) || !Number.isFinite(lon)) return null;
    return {
      lat,
      lon,
      label: String(first.display_name || query).trim().slice(0, 500),
    };
  }

  apply(lead, { lat = null, lon = null, label = '' }, status) {
    this.db.setLeadGeocode(lead.id, { lat, lon, status, label });
    this.stats.processed += 1;
    if (status in this.stats) this.stats[status] += 1;
    return status;
  }

  async processLead(lead) {
    const queries = buildQueries(lead);
    for (const { query, kind } of queries) {
      const cached = this.db.getGeocodeCache(query);
      if (cached && !this.isExpiredNegative(cached)) {
        this.stats.cacheHits += 1;
        if (cached.status === 'ok' || cached.status === 'city') {
          return this.apply(lead, cached, kind === 'city' ? 'city' : 'ok');
        }
        continue;
      }
      const result = await this.request(query);
      if (result) {
        const status = kind === 'city' ? 'city' : 'ok';
        this.db.setGeocodeCache({ query, ...result, status });
        return this.apply(lead, result, status);
      }
      this.db.setGeocodeCache({ query, lat: 0, lon: 0, label: '', status: 'failed' });
    }

    const cityCoord = lookupCityCoord(lead.city);
    if (cityCoord) {
      return this.apply(lead, {
        lat: cityCoord[0],
        lon: cityCoord[1],
        label: clean(lead.city),
      }, 'city');
    }
    return this.apply(lead, { lat: null, lon: null, label: '' }, 'failed');
  }

  async retry({ statuses = ['failed', 'city'], limit = 500 } = {}) {
    return this.enqueuePending({ statuses, limit });
  }

  getStatus() {
    const counts = this.db.getGeocodeStats();
    return {
      ...counts,
      running: this.running,
      paused: this.pausedUntil > this.now(),
      pausedForMs: Math.max(0, this.pausedUntil - this.now()),
      queued: this.queue.length,
      current: this.current,
      lastError: this.lastError,
      requests: this.stats.requests,
      cacheHits: this.stats.cacheHits,
      processed: this.stats.processed,
      resolvedThisRun: {
        ok: this.stats.ok,
        city: this.stats.city,
        failed: this.stats.failed,
      },
    };
  }
}

export { DEFAULT_USER_AGENT };
