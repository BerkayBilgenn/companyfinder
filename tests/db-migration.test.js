import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { LeadStore } from '../src/db.js';

function tempDb() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lf-migrate-'));
  return { dir, file: path.join(dir, 'leadforge.db') };
}

const OLD_SCHEMA = `
CREATE TABLE leads (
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
`;

function insertOldLead(db, overrides = {}) {
  const now = new Date().toISOString();
  const lead = {
    id: 'ld_old',
    domain: 'old.example',
    city: 'Kadıköy',
    address: '',
    ...overrides,
  };
  db.prepare(`
    INSERT INTO leads (id, domain, name, sector, city, address, first_seen_at, last_seen_at, created_at, updated_at)
    VALUES (?, ?, 'Eski Lead', '', ?, ?, ?, ?, ?, ?)
  `).run(lead.id, lead.domain, lead.city, lead.address, now, now, now, now);
}

test('LeadStore migrates an old leads table without geocode columns', () => {
  const { dir, file } = tempDb();
  const old = new DatabaseSync(file);
  old.exec(OLD_SCHEMA);
  insertOldLead(old);
  insertOldLead(old, { id: 'ld_bare', domain: 'bare.example', city: '' });
  old.close();

  const store = new LeadStore(file);
  const columns = store.db.prepare('PRAGMA table_info(leads)').all().map((row) => row.name);
  for (const name of ['lat', 'lon', 'geocode_status', 'geocoded_at', 'geocode_label']) {
    assert.ok(columns.includes(name), `missing column ${name}`);
  }
  assert.ok(store.db.prepare("SELECT name FROM sqlite_master WHERE type='index' AND name='idx_leads_geocode'").get());
  assert.ok(store.db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name='geocode_cache'").get());

  assert.equal(store.getLead('ld_old').geocodeStatus, 'pending');
  assert.equal(store.getLead('ld_bare').geocodeStatus, 'none');
  assert.equal(store.getLead('ld_old').lat, null);

  store.close();
  fs.rmSync(dir, { recursive: true, force: true });
});

test('LeadStore keeps an existing geocode status when reopening', () => {
  const { dir, file } = tempDb();
  const first = new LeadStore(file);
  const { lead } = first.upsertLead({ domain: 'fresh.example', name: 'Yeni', city: 'Ankara', score: 10 });
  assert.equal(lead.geocodeStatus, 'pending');
  first.setLeadGeocode(lead.id, { lat: 39.93, lon: 32.86, status: 'ok', label: 'Ankara' });
  first.close();

  const second = new LeadStore(file);
  const reloaded = second.getLead(lead.id);
  assert.equal(reloaded.geocodeStatus, 'ok');
  assert.equal(reloaded.lat, 39.93);
  assert.equal(reloaded.lon, 32.86);
  second.close();

  fs.rmSync(dir, { recursive: true, force: true });
});
