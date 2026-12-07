import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildLeadFeatures,
  buildSectorCounts,
  cityView,
  countPending,
  filterLeadsBySector,
  leadFeature,
  pendingCoord,
} from '../public/map-layers.js';

const CITY = [41.0082, 28.9784];

function makeLead(overrides = {}) {
  return {
    id: 'ld_1',
    domain: 'ornek.com',
    name: 'Örnek Klinik',
    sector: 'Diş Kliniği',
    city: 'İstanbul',
    status: 'new',
    score: 42,
    lat: null,
    lon: null,
    geocodeStatus: 'pending',
    geocodeLabel: '',
    ...overrides,
  };
}

test('leadFeature uses real coordinates when they exist', () => {
  const feature = leadFeature(makeLead({ lat: 41.01, lon: 29.02, geocodeStatus: 'ok' }));
  assert.deepEqual(feature.geometry.coordinates, [29.02, 41.01]);
  assert.equal(feature.properties.pending, false);
  assert.equal(feature.properties.geocodeStatus, 'ok');
  assert.equal(feature.properties.score, 42);
});

test('pending leads get a deterministic offset around the city centre', () => {
  const lead = makeLead();
  const first = pendingCoord(lead, CITY);
  const second = pendingCoord(lead, CITY);
  assert.deepEqual(first, second);
  assert.ok(Math.abs(first.lat - CITY[0]) < 0.02);
  assert.ok(Math.abs(first.lon - CITY[1]) < 0.02);

  const other = pendingCoord(makeLead({ id: 'ld_2' }), CITY);
  assert.notDeepEqual(first, other);

  const feature = leadFeature(lead, { cityCoord: CITY });
  assert.equal(feature.properties.pending, true);
  assert.deepEqual(feature.geometry.coordinates, [first.lon, first.lat]);
});

test('pending leads without a city centre are skipped', () => {
  assert.equal(pendingCoord(makeLead(), null), null);
  assert.equal(leadFeature(makeLead(), { cityCoord: null }), null);
  assert.equal(leadFeature(makeLead({ lat: 0, lon: 0, geocodeStatus: 'ok' })), null);
});

test('buildLeadFeatures drops invalid coordinates', () => {
  const collection = buildLeadFeatures([
    makeLead({ id: 'a', lat: 41.01, lon: 29.02, geocodeStatus: 'ok' }),
    makeLead({ id: 'b', lat: 999, lon: 29.02, geocodeStatus: 'ok' }),
    makeLead({ id: 'c', geocodeStatus: 'pending' }),
  ], { cityCoord: CITY });

  assert.equal(collection.type, 'FeatureCollection');
  assert.deepEqual(collection.features.map((feature) => feature.properties.id), ['a', 'c']);
});

test('score and status are normalised for the map', () => {
  const feature = leadFeature(makeLead({ score: 140, status: '', lat: 41.01, lon: 29.02 }));
  assert.equal(feature.properties.score, 100);
  assert.equal(feature.properties.status, 'new');

  const negative = leadFeature(makeLead({ score: -20, lat: 41.01, lon: 29.02 }));
  assert.equal(negative.properties.score, 0);
});

test('filterLeadsBySector keeps the list when no sector is active', () => {
  const leads = [
    makeLead({ id: 'a', sector: 'Diş Kliniği' }),
    makeLead({ id: 'b', sector: 'Avukat' }),
    makeLead({ id: 'c', sector: '' }),
  ];
  assert.equal(filterLeadsBySector(leads, ''), leads);
  assert.deepEqual(filterLeadsBySector(leads, 'Avukat').map((lead) => lead.id), ['b']);
  assert.deepEqual(filterLeadsBySector(leads, 'Yok').map((lead) => lead.id), []);
});

test('buildSectorCounts sorts by count and ignores blank sectors', () => {
  const counts = buildSectorCounts([
    makeLead({ sector: 'Diş Kliniği' }),
    makeLead({ sector: 'Avukat' }),
    makeLead({ sector: 'Diş Kliniği' }),
    makeLead({ sector: '' }),
  ]);
  assert.deepEqual(counts, [
    { sector: 'Diş Kliniği', count: 2 },
    { sector: 'Avukat', count: 1 },
  ]);
});

test('countPending only counts leads waiting for geocoding', () => {
  assert.equal(countPending([
    makeLead({ geocodeStatus: 'pending' }),
    makeLead({ geocodeStatus: 'ok' }),
    makeLead({ geocodeStatus: 'pending' }),
  ]), 2);
  assert.equal(countPending(null), 0);
});

test('cityView prefers the city centre, then lead coordinates, then Türkiye', () => {
  const centred = cityView([], CITY);
  assert.deepEqual(centred.center, [CITY[1], CITY[0]]);
  assert.equal(centred.zoom, 12.6);
  assert.equal(centred.hasCoord, true);

  const fromLeads = cityView([
    makeLead({ lat: 40.0, lon: 29.0 }),
    makeLead({ lat: 42.0, lon: 31.0 }),
  ], null);
  assert.deepEqual(fromLeads.center, [30, 41]);
  assert.equal(fromLeads.zoom, 11.8);
  assert.equal(fromLeads.hasCoord, true);

  const fallback = cityView([makeLead()], null);
  assert.deepEqual(fallback.center, [35, 39]);
  assert.equal(fallback.zoom, 5.2);
  assert.equal(fallback.hasCoord, false);
});
