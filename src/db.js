import fs from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';

const LEAD_STATUSES = ['new', 'contacted', 'qualified', 'rejected'];
const SCAN_STATUSES = ['queued', 'running', 'done', 'failed', 'interrupted'];
const GEOCODE_STATUSES = ['none', 'pending', 'ok', 'city', 'failed'];

function directoryKey(value) {
  return String(value ?? '')
    .toLocaleLowerCase('tr-TR')
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .replace(/ı/g, 'i')
    .replace(/\s+/g, ' ')
    .trim();
}

const SCHEMA = `
PRAGMA journal_mode = WAL;
PRAGMA foreign_keys = ON;

CREATE TABLE IF NOT EXISTS leads (
  id TEXT PRIMARY KEY,
  domain TEXT NOT NULL UNIQUE,
  name TEXT,
  sector TEXT,
  city TEXT,
  country TEXT,
  website TEXT,
  email TEXT,
  emails_json TEXT NOT NULL DEFAULT '[]',
  phone TEXT,
  phones_json TEXT NOT NULL DEFAULT '[]',
  address TEXT,
  lat REAL,
  lon REAL,
  geocode_status TEXT NOT NULL DEFAULT 'none',
  geocoded_at TEXT,
  geocode_label TEXT,
  socials_json TEXT NOT NULL DEFAULT '{}',
  description TEXT,
  language TEXT,
  score INTEGER NOT NULL DEFAULT 0,
  score_breakdown_json TEXT NOT NULL DEFAULT '[]',
  opportunities_json TEXT NOT NULL DEFAULT '[]',
  tech_json TEXT NOT NULL DEFAULT '{}',
  status TEXT NOT NULL DEFAULT 'new',
  tags_json TEXT NOT NULL DEFAULT '[]',
  notes TEXT NOT NULL DEFAULT '',
  sources_json TEXT NOT NULL DEFAULT '[]',
  obsidian_path TEXT,
  first_seen_at TEXT NOT NULL,
  last_seen_at TEXT NOT NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_leads_score ON leads(score DESC);
CREATE INDEX IF NOT EXISTS idx_leads_status ON leads(status);
CREATE INDEX IF NOT EXISTS idx_leads_sector ON leads(sector);
CREATE INDEX IF NOT EXISTS idx_leads_city ON leads(city);
CREATE INDEX IF NOT EXISTS idx_leads_last_seen ON leads(last_seen_at DESC);

CREATE TABLE IF NOT EXISTS scans (
  id TEXT PRIMARY KEY,
  mode TEXT NOT NULL,
  query TEXT,
  location TEXT,
  urls_json TEXT NOT NULL DEFAULT '[]',
  limit_count INTEGER NOT NULL DEFAULT 10,
  max_pages INTEGER NOT NULL DEFAULT 2,
  skip_known INTEGER NOT NULL DEFAULT 1,
  skip_directories INTEGER NOT NULL DEFAULT 1,
  status TEXT NOT NULL DEFAULT 'queued',
  stats_json TEXT NOT NULL DEFAULT '{}',
  error TEXT,
  started_at TEXT,
  finished_at TEXT,
  created_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_scans_created ON scans(created_at DESC);

CREATE TABLE IF NOT EXISTS scan_leads (
  scan_id TEXT NOT NULL,
  lead_id TEXT NOT NULL,
  is_new INTEGER NOT NULL DEFAULT 0,
  source_url TEXT,
  created_at TEXT NOT NULL,
  PRIMARY KEY (scan_id, lead_id),
  FOREIGN KEY (scan_id) REFERENCES scans(id) ON DELETE CASCADE,
  FOREIGN KEY (lead_id) REFERENCES leads(id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS scan_logs (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  scan_id TEXT NOT NULL,
  level TEXT NOT NULL DEFAULT 'info',
  message TEXT NOT NULL,
  created_at TEXT NOT NULL,
  FOREIGN KEY (scan_id) REFERENCES scans(id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_scan_logs_scan ON scan_logs(scan_id, id);

CREATE TABLE IF NOT EXISTS settings (
  key TEXT PRIMARY KEY,
  value TEXT
);

CREATE TABLE IF NOT EXISTS geocode_cache (
  query TEXT PRIMARY KEY,
  lat REAL NOT NULL,
  lon REAL NOT NULL,
  label TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'ok',
  created_at TEXT NOT NULL
);
`;

const LEAD_COLUMNS = [
  ['lat', 'REAL'],
  ['lon', 'REAL'],
  ['geocode_status', "TEXT NOT NULL DEFAULT 'none'"],
  ['geocoded_at', 'TEXT'],
  ['geocode_label', 'TEXT'],
];

function migrate(db) {
  const columns = new Set(db.prepare('PRAGMA table_info(leads)').all().map((row) => row.name));
  for (const [name, type] of LEAD_COLUMNS) {
    if (!columns.has(name)) db.exec(`ALTER TABLE leads ADD COLUMN ${name} ${type}`);
  }
  // The index references a column that older databases do not have yet, so it
  // must be created after the ALTER TABLE statements above.
  db.exec('CREATE INDEX IF NOT EXISTS idx_leads_geocode ON leads(geocode_status)');
  // Older rows have no geocode status. Anything with a city or address can be
  // resolved in the background; rows without either are left alone.
  db.prepare(`
    UPDATE leads SET geocode_status = CASE
      WHEN (city IS NOT NULL AND city != '') OR (address IS NOT NULL AND address != '') THEN 'pending'
      ELSE 'none'
    END
    WHERE geocode_status IS NULL OR geocode_status = 'none'
  `).run();
}

function parseJson(value, fallback) {
  if (value === null || value === undefined || value === '') return fallback;
  try {
    return JSON.parse(value);
  } catch {
    return fallback;
  }
}

function uniqueStrings(values, limit = 10) {
  const out = [];
  for (const value of values || []) {
    const text = String(value || '').trim();
    if (!text) continue;
    if (!out.includes(text)) out.push(text);
    if (out.length >= limit) break;
  }
  return out;
}

function mergeSocials(existing, incoming) {
  return { ...(existing || {}), ...Object.fromEntries(Object.entries(incoming || {}).filter(([, value]) => value)) };
}

function mergeSources(existing, source) {
  if (!source) return existing || [];
  const key = `${source.scanId || ''}|${source.url || ''}|${source.query || ''}`;
  const filtered = (existing || []).filter((item) => {
    const itemKey = `${item.scanId || ''}|${item.url || ''}|${item.query || ''}`;
    return itemKey !== key;
  });
  return [source, ...filtered].slice(0, 30);
}

function finiteOrNull(value) {
  if (value === null || value === undefined || value === '') return null;
  const number = Number(value);
  return Number.isFinite(number) ? number : null;
}

function geocodeStatusFor(lead) {
  if (finiteOrNull(lead.lat) !== null && finiteOrNull(lead.lon) !== null) return 'ok';
  if (lead.geocodeStatus && GEOCODE_STATUSES.includes(lead.geocodeStatus)) return lead.geocodeStatus;
  return lead.city || lead.address ? 'pending' : 'none';
}

function rowToLead(row) {
  return {
    id: row.id,
    domain: row.domain,
    name: row.name || '',
    sector: row.sector || '',
    city: row.city || '',
    country: row.country || '',
    website: row.website || '',
    email: row.email || '',
    emails: parseJson(row.emails_json, []),
    phone: row.phone || '',
    phones: parseJson(row.phones_json, []),
    address: row.address || '',
    lat: finiteOrNull(row.lat),
    lon: finiteOrNull(row.lon),
    geocodeStatus: row.geocode_status || 'none',
    geocodedAt: row.geocoded_at || null,
    geocodeLabel: row.geocode_label || '',
    socials: parseJson(row.socials_json, {}),
    description: row.description || '',
    language: row.language || '',
    score: Number(row.score || 0),
    scoreBreakdown: parseJson(row.score_breakdown_json, []),
    opportunities: parseJson(row.opportunities_json, []),
    tech: parseJson(row.tech_json, {}),
    status: row.status || 'new',
    tags: parseJson(row.tags_json, []),
    notes: row.notes || '',
    sources: parseJson(row.sources_json, []),
    obsidianPath: row.obsidian_path || null,
    firstSeenAt: row.first_seen_at,
    lastSeenAt: row.last_seen_at,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function rowToScan(row) {
  return {
    id: row.id,
    mode: row.mode,
    query: row.query || '',
    location: row.location || '',
    urls: parseJson(row.urls_json, []),
    limit: Number(row.limit_count || 10),
    maxPages: Number(row.max_pages || 2),
    skipKnown: Boolean(row.skip_known),
    skipDirectories: Boolean(row.skip_directories),
    status: row.status,
    stats: parseJson(row.stats_json, {}),
    error: row.error || '',
    startedAt: row.started_at || null,
    finishedAt: row.finished_at || null,
    createdAt: row.created_at,
  };
}

export class LeadStore {
  constructor(dbPath) {
    fs.mkdirSync(path.dirname(dbPath), { recursive: true });
    this.db = new DatabaseSync(dbPath);
    this.db.function('directory_key', { deterministic: true }, directoryKey);
    this.db.exec(SCHEMA);
    migrate(this.db);
  }

  close() {
    this.db.close();
  }

  getLead(id) {
    const row = this.db.prepare('SELECT * FROM leads WHERE id = ?').get(id);
    return row ? rowToLead(row) : null;
  }

  getLeadByDomain(domain) {
    if (!domain) return null;
    const row = this.db.prepare('SELECT * FROM leads WHERE domain = ?').get(domain);
    return row ? rowToLead(row) : null;
  }

  listLeads(filters = {}) {
    const where = [];
    const params = [];
    const search = directoryKey(filters.search);
    if (search) {
      const columns = ['name', 'domain', 'email', 'phone', 'address', 'description', 'tags_json', 'notes', 'sector', 'city'];
      where.push(`(${columns.map((column) => `instr(directory_key(${column}), ?) > 0`).join(' OR ')})`);
      params.push(...columns.map(() => search));
    }
    if (filters.status) {
      where.push('status = ?');
      params.push(String(filters.status));
    }
    if (filters.sector) {
      where.push('sector = ?');
      params.push(String(filters.sector));
    }
    if (filters.city) {
      where.push('directory_key(city) = ?');
      params.push(directoryKey(filters.city));
    }
    if (filters.hasEmail) {
      where.push("email IS NOT NULL AND email != ''");
    }
    if (filters.hasPhone) {
      where.push("phone IS NOT NULL AND phone != ''");
    }

    const sortMap = {
      score: 'score DESC, name COLLATE NOCASE ASC',
      recent: 'last_seen_at DESC, score DESC',
      name: 'name COLLATE NOCASE ASC',
      created: 'created_at DESC',
    };
    const orderBy = sortMap[filters.sort] || sortMap.score;
    const limit = Math.min(Math.max(Number(filters.limit) || 50, 1), 100000);
    const offset = Math.max(Number(filters.offset) || 0, 0);
    const whereSql = where.length ? `WHERE ${where.join(' AND ')}` : '';

    const totalRow = this.db
      .prepare(`SELECT COUNT(*) AS count FROM leads ${whereSql}`)
      .get(...params);
    const rows = this.db
      .prepare(`SELECT * FROM leads ${whereSql} ORDER BY ${orderBy}, id ASC LIMIT ? OFFSET ?`)
      .all(...params, limit, offset);

    return {
      items: rows.map(rowToLead),
      total: Number(totalRow?.count || 0),
      limit,
      offset,
    };
  }

  upsertLead(lead, { scanId = null, sourceUrl = null } = {}) {
    const now = new Date().toISOString();
    const existing = this.getLeadByDomain(lead.domain);

    if (existing) {
      const nextCity = lead.city || existing.city;
      const nextAddress = lead.address || existing.address;
      const locationChanged = Boolean(
        (lead.city && lead.city !== existing.city) || (lead.address && lead.address !== existing.address),
      );
      const inputLat = finiteOrNull(lead.lat);
      const inputLon = finiteOrNull(lead.lon);
      const hasInputCoord = inputLat !== null && inputLon !== null;
      const merged = {
        name: lead.name || existing.name,
        sector: lead.sector || existing.sector,
        city: nextCity,
        country: lead.country || existing.country,
        website: lead.website || existing.website,
        email: lead.email || existing.email,
        emails: uniqueStrings([...(lead.emails || []), ...(existing.emails || [])], 10),
        phone: lead.phone || existing.phone,
        phones: uniqueStrings([...(lead.phones || []), ...(existing.phones || [])], 10),
        address: nextAddress,
        lat: hasInputCoord ? inputLat : locationChanged ? null : existing.lat,
        lon: hasInputCoord ? inputLon : locationChanged ? null : existing.lon,
        geocodeStatus: hasInputCoord
          ? 'ok'
          : locationChanged
            ? (nextCity || nextAddress ? 'pending' : 'none')
            : existing.geocodeStatus,
        geocodedAt: hasInputCoord ? now : locationChanged ? null : existing.geocodedAt,
        geocodeLabel: hasInputCoord
          ? String(lead.geocodeLabel || '').trim()
          : locationChanged ? '' : existing.geocodeLabel,
        socials: mergeSocials(existing.socials, lead.socials),
        description: lead.description || existing.description,
        language: lead.language || existing.language,
        score: Number(lead.score || 0),
        scoreBreakdown: lead.scoreBreakdown || [],
        opportunities: lead.opportunities || [],
        tech: { ...(existing.tech || {}), ...(lead.tech || {}) },
        tags: existing.tags,
        notes: existing.notes,
        sources: mergeSources(existing.sources, scanId ? {
          scanId,
          query: lead.sourceQuery || '',
          url: sourceUrl || lead.website || '',
          at: now,
        } : null),
        lastSeenAt: now,
        updatedAt: now,
      };

      this.db.prepare(`
        UPDATE leads SET
          name = ?, sector = ?, city = ?, country = ?, website = ?, email = ?, emails_json = ?,
          phone = ?, phones_json = ?, address = ?, lat = ?, lon = ?, geocode_status = ?,
          geocoded_at = ?, geocode_label = ?, socials_json = ?, description = ?, language = ?,
          score = ?, score_breakdown_json = ?, opportunities_json = ?, tech_json = ?,
          tags_json = ?, notes = ?, sources_json = ?, last_seen_at = ?, updated_at = ?
        WHERE id = ?
      `).run(
        merged.name,
        merged.sector,
        merged.city,
        merged.country,
        merged.website,
        merged.email,
        JSON.stringify(merged.emails),
        merged.phone,
        JSON.stringify(merged.phones),
        merged.address,
        merged.lat,
        merged.lon,
        merged.geocodeStatus,
        merged.geocodedAt,
        merged.geocodeLabel,
        JSON.stringify(merged.socials),
        merged.description,
        merged.language,
        merged.score,
        JSON.stringify(merged.scoreBreakdown),
        JSON.stringify(merged.opportunities),
        JSON.stringify(merged.tech),
        JSON.stringify(merged.tags),
        merged.notes,
        JSON.stringify(merged.sources),
        merged.lastSeenAt,
        merged.updatedAt,
        existing.id,
      );

      if (scanId) this.linkScan(scanId, existing.id, false, sourceUrl);
      return { lead: this.getLead(existing.id), isNew: false };
    }

    const id = `ld_${randomUUID()}`;
    const sources = scanId ? [{
      scanId,
      query: lead.sourceQuery || '',
      url: sourceUrl || lead.website || '',
      at: now,
    }] : [];
    const geocodeStatus = geocodeStatusFor(lead);
    const geocodedAt = geocodeStatus === 'ok' ? now : null;

    this.db.prepare(`
      INSERT INTO leads (
        id, domain, name, sector, city, country, website, email, emails_json,
        phone, phones_json, address, lat, lon, geocode_status, geocoded_at, geocode_label,
        socials_json, description, language, score,
        score_breakdown_json, opportunities_json, tech_json, status, tags_json,
        notes, sources_json, obsidian_path, first_seen_at, last_seen_at, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      id,
      lead.domain,
      lead.name || '',
      lead.sector || '',
      lead.city || '',
      lead.country || '',
      lead.website || '',
      lead.email || '',
      JSON.stringify(uniqueStrings(lead.emails, 10)),
      lead.phone || '',
      JSON.stringify(uniqueStrings(lead.phones, 10)),
      lead.address || '',
      finiteOrNull(lead.lat),
      finiteOrNull(lead.lon),
      geocodeStatus,
      geocodedAt,
      String(lead.geocodeLabel || '').trim(),
      JSON.stringify(lead.socials || {}),
      lead.description || '',
      lead.language || '',
      Number(lead.score || 0),
      JSON.stringify(lead.scoreBreakdown || []),
      JSON.stringify(lead.opportunities || []),
      JSON.stringify(lead.tech || {}),
      'new',
      '[]',
      '',
      JSON.stringify(sources),
      null,
      now,
      now,
      now,
      now,
    );

    if (scanId) this.linkScan(scanId, id, true, sourceUrl);
    return { lead: this.getLead(id), isNew: true };
  }

  updateLead(id, patch = {}) {
    const existing = this.getLead(id);
    if (!existing) return null;
    const allowed = ['status', 'notes', 'tags', 'name', 'sector', 'city', 'email', 'phone', 'address', 'website'];
    const sets = [];
    const params = [];
    let resetGeocode = false;
    for (const key of allowed) {
      if (!(key in patch)) continue;
      if (key === 'status' && !LEAD_STATUSES.includes(patch.status)) continue;
      if (key === 'tags') {
        sets.push('tags_json = ?');
        params.push(JSON.stringify(uniqueStrings(Array.isArray(patch.tags) ? patch.tags : [], 30)));
      } else if (key === 'notes') {
        sets.push('notes = ?');
        params.push(String(patch.notes || '').slice(0, 20000));
      } else if (key === 'email') {
        sets.push('email = ?');
        params.push(String(patch.email || '').trim());
      } else {
        if (key === 'city' || key === 'address') {
          const next = String(patch[key] || '').trim();
          if (next !== String(existing[key] || '')) resetGeocode = true;
        }
        sets.push(`${key} = ?`);
        params.push(String(patch[key] || '').trim());
      }
    }
    if (resetGeocode) {
      const nextCity = 'city' in patch ? String(patch.city || '').trim() : existing.city;
      const nextAddress = 'address' in patch ? String(patch.address || '').trim() : existing.address;
      sets.push('lat = NULL', 'lon = NULL', 'geocoded_at = NULL', 'geocode_label = NULL');
      sets.push('geocode_status = ?');
      params.push(nextCity || nextAddress ? 'pending' : 'none');
    }
    if (!sets.length) return existing;
    sets.push('updated_at = ?');
    params.push(new Date().toISOString());
    params.push(id);
    this.db.prepare(`UPDATE leads SET ${sets.join(', ')} WHERE id = ?`).run(...params);
    return this.getLead(id);
  }

  deleteLead(id) {
    const lead = this.getLead(id);
    if (!lead) return null;
    this.db.prepare('DELETE FROM scan_leads WHERE lead_id = ?').run(id);
    this.db.prepare('DELETE FROM leads WHERE id = ?').run(id);
    return lead;
  }

  setLeadObsidianPath(id, obsidianPath) {
    this.db.prepare('UPDATE leads SET obsidian_path = ?, updated_at = ? WHERE id = ?')
      .run(obsidianPath, new Date().toISOString(), id);
  }

  createScan(data = {}) {
    const id = `sc_${randomUUID()}`;
    const now = new Date().toISOString();
    const urls = Array.isArray(data.urls) ? data.urls : [];
    this.db.prepare(`
      INSERT INTO scans (
        id, mode, query, location, urls_json, limit_count, max_pages,
        skip_known, skip_directories, status, stats_json, error,
        started_at, finished_at, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'queued', '{}', NULL, NULL, NULL, ?)
    `).run(
      id,
      data.mode || 'search',
      data.query || '',
      data.location || '',
      JSON.stringify(urls),
      Number(data.limit || 10),
      Number(data.maxPages || 2),
      data.skipKnown === false ? 0 : 1,
      data.skipDirectories === false ? 0 : 1,
      now,
    );
    return this.getScan(id);
  }

  updateScan(id, patch = {}) {
    const sets = [];
    const params = [];
    if ('status' in patch && SCAN_STATUSES.includes(patch.status)) {
      sets.push('status = ?');
      params.push(patch.status);
    }
    if ('stats' in patch) {
      sets.push('stats_json = ?');
      params.push(JSON.stringify(patch.stats || {}));
    }
    if ('error' in patch) {
      sets.push('error = ?');
      params.push(patch.error ? String(patch.error).slice(0, 4000) : null);
    }
    if ('startedAt' in patch) {
      sets.push('started_at = ?');
      params.push(patch.startedAt || null);
    }
    if ('finishedAt' in patch) {
      sets.push('finished_at = ?');
      params.push(patch.finishedAt || null);
    }
    if (!sets.length) return this.getScan(id);
    params.push(id);
    this.db.prepare(`UPDATE scans SET ${sets.join(', ')} WHERE id = ?`).run(...params);
    return this.getScan(id);
  }

  getScan(id) {
    const row = this.db.prepare('SELECT * FROM scans WHERE id = ?').get(id);
    return row ? rowToScan(row) : null;
  }

  listScans(limit = 50) {
    const safeLimit = Math.min(Math.max(Number(limit) || 50, 1), 200);
    return this.db.prepare('SELECT * FROM scans ORDER BY created_at DESC LIMIT ?').all(safeLimit).map(rowToScan);
  }

  addLog(scanId, level, message) {
    const now = new Date().toISOString();
    const result = this.db.prepare(
      'INSERT INTO scan_logs (scan_id, level, message, created_at) VALUES (?, ?, ?, ?)',
    ).run(scanId, level, String(message).slice(0, 4000), now);
    return {
      id: Number(result.lastInsertRowid),
      scanId,
      level,
      message: String(message),
      createdAt: now,
    };
  }

  getScanLogs(scanId, limit = 500) {
    const safeLimit = Math.min(Math.max(Number(limit) || 500, 1), 2000);
    return this.db.prepare(`
      SELECT * FROM (
        SELECT * FROM scan_logs WHERE scan_id = ? ORDER BY id DESC LIMIT ?
      ) ORDER BY id ASC
    `).all(scanId, safeLimit).map((row) => ({
      id: row.id,
      scanId: row.scan_id,
      level: row.level,
      message: row.message,
      createdAt: row.created_at,
    }));
  }

  linkScan(scanId, leadId, isNew, sourceUrl) {
    if (!scanId || !leadId) return;
    this.db.prepare(`
      INSERT INTO scan_leads (scan_id, lead_id, is_new, source_url, created_at)
      VALUES (?, ?, ?, ?, ?)
      ON CONFLICT(scan_id, lead_id) DO UPDATE SET is_new = excluded.is_new
    `).run(scanId, leadId, isNew ? 1 : 0, sourceUrl || '', new Date().toISOString());
  }

  getStats() {
    const one = (sql, ...params) => this.db.prepare(sql).get(...params);
    const all = (sql, ...params) => this.db.prepare(sql).all(...params);
    const weekAgo = new Date(Date.now() - 7 * 24 * 60 * 60 * 1000).toISOString();

    const total = Number(one('SELECT COUNT(*) AS count FROM leads')?.count || 0);
    const withEmail = Number(one("SELECT COUNT(*) AS count FROM leads WHERE email IS NOT NULL AND email != ''")?.count || 0);
    const withPhone = Number(one("SELECT COUNT(*) AS count FROM leads WHERE phone IS NOT NULL AND phone != ''")?.count || 0);
    const withAddress = Number(one("SELECT COUNT(*) AS count FROM leads WHERE address IS NOT NULL AND address != ''")?.count || 0);
    const newThisWeek = Number(one('SELECT COUNT(*) AS count FROM leads WHERE first_seen_at >= ?', weekAgo)?.count || 0);
    const avgScore = Number(one('SELECT COALESCE(ROUND(AVG(score)), 0) AS avg FROM leads')?.avg || 0);

    const statusRows = all('SELECT status, COUNT(*) AS count FROM leads GROUP BY status');
    const byStatus = Object.fromEntries(LEAD_STATUSES.map((status) => [status, 0]));
    for (const row of statusRows) byStatus[row.status] = Number(row.count || 0);

    const topSectors = all(`
      SELECT sector AS name, COUNT(*) AS count FROM leads
      WHERE sector IS NOT NULL AND sector != ''
      GROUP BY sector ORDER BY count DESC, name COLLATE NOCASE ASC LIMIT 8
    `).map((row) => ({ name: row.name, count: Number(row.count) }));

    const topCities = all(`
      SELECT MAX(TRIM(city)) AS name, COUNT(*) AS count FROM leads
      WHERE city IS NOT NULL AND TRIM(city) != ''
      GROUP BY directory_key(city) ORDER BY count DESC, name COLLATE NOCASE ASC LIMIT 8
    `).map((row) => ({ name: row.name, count: Number(row.count) }));

    const scans = this.listScans(1);

    return {
      total,
      withEmail,
      withPhone,
      withAddress,
      newThisWeek,
      avgScore,
      byStatus,
      topSectors,
      topCities,
      geocode: this.getGeocodeStats(),
      lastScan: scans[0] || null,
    };
  }

  getFacets() {
    const sectors = this.db.prepare(`
      SELECT DISTINCT sector FROM leads
      WHERE sector IS NOT NULL AND sector != ''
      ORDER BY sector COLLATE NOCASE ASC
    `).all().map((row) => row.sector);
    const cities = this.db.prepare(`
      SELECT MAX(TRIM(city)) AS city FROM leads
      WHERE city IS NOT NULL AND TRIM(city) != ''
      GROUP BY directory_key(city)
      ORDER BY city COLLATE NOCASE ASC
    `).all().map((row) => row.city);
    return { sectors, cities };
  }

  listLeadsForGeocode({ statuses = ['pending'], limit = 500 } = {}) {
    const safeStatuses = [...new Set(statuses)].filter((status) => GEOCODE_STATUSES.includes(status));
    if (!safeStatuses.length) return [];
    const safeLimit = Math.min(Math.max(Number(limit) || 500, 1), 5000);
    const placeholders = safeStatuses.map(() => '?').join(', ');
    return this.db.prepare(`
      SELECT * FROM leads
      WHERE geocode_status IN (${placeholders})
        AND ((city IS NOT NULL AND city != '') OR (address IS NOT NULL AND address != ''))
      ORDER BY score DESC, created_at ASC
      LIMIT ?
    `).all(...safeStatuses, safeLimit).map(rowToLead);
  }

  setLeadGeocode(id, { lat = null, lon = null, status = 'failed', label = '' } = {}) {
    const safeStatus = GEOCODE_STATUSES.includes(status) ? status : 'failed';
    const now = new Date().toISOString();
    this.db.prepare(`
      UPDATE leads SET
        lat = ?, lon = ?, geocode_status = ?, geocoded_at = ?, geocode_label = ?, updated_at = ?
      WHERE id = ?
    `).run(
      finiteOrNull(lat),
      finiteOrNull(lon),
      safeStatus,
      now,
      String(label || '').trim().slice(0, 500),
      now,
      id,
    );
    return this.getLead(id);
  }

  getGeocodeCache(query) {
    const key = String(query || '').trim();
    if (!key) return null;
    const row = this.db.prepare('SELECT * FROM geocode_cache WHERE query = ?').get(key);
    if (!row) return null;
    return {
      query: row.query,
      lat: Number(row.lat),
      lon: Number(row.lon),
      label: row.label || '',
      status: row.status || 'ok',
      createdAt: row.created_at,
    };
  }

  setGeocodeCache({ query, lat, lon, label = '', status = 'ok' } = {}) {
    const key = String(query || '').trim();
    if (!key) return null;
    const safeLat = finiteOrNull(lat);
    const safeLon = finiteOrNull(lon);
    if (safeLat === null || safeLon === null) return null;
    const safeStatus = GEOCODE_STATUSES.includes(status) ? status : 'ok';
    const now = new Date().toISOString();
    this.db.prepare(`
      INSERT INTO geocode_cache (query, lat, lon, label, status, created_at)
      VALUES (?, ?, ?, ?, ?, ?)
      ON CONFLICT(query) DO UPDATE SET
        lat = excluded.lat, lon = excluded.lon, label = excluded.label,
        status = excluded.status, created_at = excluded.created_at
    `).run(key, safeLat, safeLon, String(label || '').trim().slice(0, 500), safeStatus, now);
    return this.getGeocodeCache(key);
  }

  getGeocodeStats() {
    const rows = this.db.prepare('SELECT geocode_status, COUNT(*) AS count FROM leads GROUP BY geocode_status').all();
    const byStatus = Object.fromEntries(GEOCODE_STATUSES.map((status) => [status, 0]));
    for (const row of rows) {
      if (row.geocode_status in byStatus) byStatus[row.geocode_status] = Number(row.count || 0);
    }
    const total = Object.values(byStatus).reduce((sum, count) => sum + count, 0);
    return {
      total,
      pending: byStatus.pending,
      ok: byStatus.ok,
      city: byStatus.city,
      failed: byStatus.failed,
      none: byStatus.none,
      byStatus,
    };
  }

  getSetting(key, fallback = null) {
    const row = this.db.prepare('SELECT value FROM settings WHERE key = ?').get(key);
    return row ? row.value : fallback;
  }

  setSetting(key, value) {
    this.db.prepare(`
      INSERT INTO settings (key, value) VALUES (?, ?)
      ON CONFLICT(key) DO UPDATE SET value = excluded.value
    `).run(key, value === null || value === undefined ? null : String(value));
  }

  markInterruptedScans() {
    const now = new Date().toISOString();
    this.db.prepare(`
      UPDATE scans SET status = 'interrupted', finished_at = ?, error = COALESCE(error, 'Sunucu yeniden başladı')
      WHERE status IN ('queued', 'running')
    `).run(now);
  }
}

export { LEAD_STATUSES, SCAN_STATUSES, GEOCODE_STATUSES };
