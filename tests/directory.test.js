import assert from 'node:assert/strict';
import test from 'node:test';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { LeadStore } from '../src/db.js';
import { directoryUrl, pageSummary } from '../public/directory-data.js';

test('directory sends combined search, filter and sort parameters to the paginated leads endpoint', () => {
  const path = directoryUrl({
    search: '  İstanbul diş & implant  ',
    status: 'new',
    city: 'İstanbul',
    sector: 'Diş kliniği',
    sort: 'recent',
    offset: 24,
  });
  const url = new URL(path, 'http://localhost');
  assert.equal(url.pathname, '/api/leads');
  assert.deepEqual(Object.fromEntries(url.searchParams), {
    limit: '24', offset: '24', sort: 'recent',
    search: 'İstanbul diş & implant', status: 'new', city: 'İstanbul', sector: 'Diş kliniği',
  });
});

test('directory distinguishes empty, partial and complete pages', () => {
  assert.deepEqual(pageSummary(0, 0, 0), { first: 0, last: 0, previous: false, next: false });
  assert.deepEqual(pageSummary(0, 24, 501), { first: 1, last: 24, previous: false, next: true });
  assert.deepEqual(pageSummary(24, 15, 39), { first: 25, last: 39, previous: true, next: false });
});

test('directory filters city spelling variants together and searches without Turkish diacritics', () => {
  const folder = mkdtempSync(join(tmpdir(), 'leadforge-directory-'));
  const store = new LeadStore(join(folder, 'leads.db'));
  try {
    store.upsertLead({ domain: 'clinic.example', name: 'Diş Kliniği', city: 'İstanbul' });
    store.upsertLead({ domain: 'gym.example', name: 'Spor Salonu', city: 'istanbul' });
    store.upsertLead({ domain: 'other.example', name: 'Diğer Firma', city: 'Kadıköy' });

    assert.equal(store.listLeads({ city: 'İstanbul' }).total, 2);
    assert.equal(store.listLeads({ search: 'dis klinigi', city: 'istanbul' }).items[0]?.domain, 'clinic.example');
    assert.equal(store.listLeads({ search: 'gym.example' }).total, 1);
    assert.deepEqual(store.getFacets().cities.toSorted(), ['Kadıköy', 'İstanbul'].toSorted());
    assert.deepEqual(store.getStats().topCities, [{ name: 'İstanbul', count: 2 }, { name: 'Kadıköy', count: 1 }]);
  } finally {
    store.close();
    rmSync(folder, { recursive: true, force: true });
  }
});
