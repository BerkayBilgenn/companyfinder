import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildNetwork,
  buildCityIndex,
  buildSearchIndex,
} from '../public/graph-data.js';
import { foldName, lookupCityCoord, CITY_COORDS } from '../public/city-coords.js';

function makeLead(overrides = {}) {
  return {
    id: 'lead-1',
    name: 'Örnek Diş Kliniği',
    domain: 'ornek.com',
    sector: 'Diş Kliniği',
    city: 'Kadıköy, İstanbul',
    score: 100,
    status: 'qualified',
    tags: ['sıcak'],
    email: 'merhaba@ornek.com',
    phone: '+90 216 000 00 00',
    ...overrides,
  };
}

const LEADS = [
  makeLead({ id: 'a', name: 'Kadıköy Diş', domain: 'a.com', score: 100 }),
  makeLead({ id: 'b', name: 'İstanbul Diş', domain: 'b.com', score: 40, city: 'İstanbul' }),
  makeLead({ id: 'c', name: 'Ankara Avukat', domain: 'c.com', score: 20, sector: 'Avukat', city: 'Ankara' }),
  makeLead({ id: 'd', name: 'Moda Diş', domain: 'd.com', score: 70 }),
  makeLead({ id: 'e', name: 'Etiketsiz', domain: 'e.com', score: 10, sector: '', city: '', tags: [] }),
];

test('buildNetwork sorts leads by score and caps the graph', () => {
  const network = buildNetwork(LEADS, { maxLeads: 3 });
  const leads = network.nodes.filter((node) => node.type === 'lead');

  assert.equal(network.total, 5);
  assert.equal(network.shown, 3);
  assert.equal(network.leadCount, 3);
  assert.equal(network.truncated, true);
  assert.deepEqual(leads.map((node) => node.id), ['lead:a', 'lead:d', 'lead:b']);
  assert.ok(leads.every((node) => node.type === 'lead' && node.lead));
});

test('buildNetwork dedupes sector and city hubs with counts and averages', () => {
  const network = buildNetwork(LEADS);
  const sectors = network.nodes.filter((node) => node.type === 'sector');
  const cities = network.nodes.filter((node) => node.type === 'city');

  assert.equal(sectors.length, 2);
  assert.equal(cities.length, 3);

  const dental = sectors.find((node) => node.id === 'sector:dis klinigi');
  assert.ok(dental);
  assert.equal(dental.label, 'Diş Kliniği');
  assert.equal(dental.count, 3);
  assert.equal(dental.avgScore, 70);

  const kadikoy = cities.find((node) => node.id === 'city:kadikoy istanbul');
  assert.ok(kadikoy);
  assert.equal(kadikoy.count, 2);
  assert.equal(kadikoy.avgScore, 85);
  assert.deepEqual(kadikoy.coord, [40.9903, 29.029]);
});

test('buildNetwork creates one link per sector and one per city', () => {
  const network = buildNetwork(LEADS);
  const sectorLinks = network.links.filter((link) => link.type === 'sector');
  const cityLinks = network.links.filter((link) => link.type === 'city');

  assert.equal(sectorLinks.length, 4);
  assert.equal(cityLinks.length, 4);

  const ids = new Set(network.nodes.map((node) => node.id));
  for (const link of network.links) {
    assert.ok(ids.has(link.source), `missing source ${link.source}`);
    assert.ok(ids.has(link.target), `missing target ${link.target}`);
  }
});

test('buildNetwork tolerates leads without sector or city', () => {
  const network = buildNetwork([makeLead({ id: 'solo', sector: '', city: '', score: 5 })]);
  assert.equal(network.nodes.filter((node) => node.type === 'lead').length, 1);
  assert.equal(network.links.length, 0);
  assert.equal(network.shown, 1);
  assert.equal(network.truncated, false);
});

test('buildCityIndex groups by folded name and keeps sorted leads', () => {
  const cities = buildCityIndex(LEADS);
  assert.equal(cities.length, 3);

  const kadikoy = cities.find((city) => city.key === 'kadikoy istanbul');
  assert.ok(kadikoy);
  assert.equal(kadikoy.city, 'Kadıköy, İstanbul');
  assert.equal(kadikoy.count, 2);
  assert.equal(kadikoy.avgScore, 85);
  assert.deepEqual(kadikoy.leads.map((lead) => lead.id), ['a', 'd']);
  assert.ok(kadikoy.coord);

  assert.equal(cities[0].key, 'kadikoy istanbul');
});

test('buildCityIndex skips empty cities and unknown coordinates stay null', () => {
  const cities = buildCityIndex([
    makeLead({ id: 'x', city: 'Bilinmeyen Köy', score: 30 }),
    makeLead({ id: 'y', city: '', score: 90 }),
  ]);
  assert.equal(cities.length, 1);
  assert.equal(cities[0].city, 'Bilinmeyen Köy');
  assert.equal(cities[0].coord, null);
  assert.equal(cities[0].count, 1);
});

test('buildSearchIndex indexes leads and hubs without duplicate ids', () => {
  const items = buildSearchIndex(LEADS);
  const ids = items.map((item) => item.id);

  assert.equal(items.length, 10); // 5 leads + 2 sectors + 3 cities
  assert.equal(new Set(ids).size, ids.length);
  assert.equal(items.filter((item) => item.kind === 'lead').length, 5);
  assert.equal(items.filter((item) => item.kind === 'sector').length, 2);
  assert.equal(items.filter((item) => item.kind === 'city').length, 3);

  const city = items.find((item) => item.id === 'city:kadikoy istanbul');
  assert.ok(city);
  assert.equal(city.hub.count, 2);
  assert.deepEqual(city.hub.coord, [40.9903, 29.029]);
});

test('buildSearchIndex haystack folds Turkish characters', () => {
  const items = buildSearchIndex(LEADS);
  const lead = items.find((item) => item.id === 'lead:a');
  assert.ok(lead);
  assert.ok(lead.haystack.includes('kadikoy'));
  assert.ok(lead.haystack.includes('dis'));
  assert.ok(lead.haystack.includes('sicak'));

  const sector = items.find((item) => item.id === 'sector:dis klinigi');
  assert.ok(sector);
  assert.equal(sector.haystack, 'dis klinigi');
});

test('foldName normalizes Turkish characters and punctuation', () => {
  assert.equal(foldName('Şişli'), 'sisli');
  assert.equal(foldName('Ağrı'), 'agri');
  assert.equal(foldName('Çankaya / Ankara'), 'cankaya ankara');
  assert.equal(foldName('  İstanbul  '), 'istanbul');
  assert.equal(foldName(''), '');
});

test('lookupCityCoord resolves provinces, districts, aliases and world cities', () => {
  assert.deepEqual(lookupCityCoord('İstanbul'), [41.0082, 28.9784]);
  assert.deepEqual(lookupCityCoord('Kadıköy, İstanbul'), [40.9903, 29.029]);
  assert.deepEqual(lookupCityCoord('Kadıköy / İstanbul'), [40.9903, 29.029]);
  assert.deepEqual(lookupCityCoord('Ankara'), [39.9334, 32.8597]);
  assert.deepEqual(lookupCityCoord('Urfa'), [37.1674, 38.7955]);
  assert.deepEqual(lookupCityCoord('Berlin'), [52.52, 13.405]);
  assert.deepEqual(lookupCityCoord('İzmir, Türkiye'), [38.4237, 27.1428]);
  assert.equal(lookupCityCoord('Bilinmeyen Köy'), null);
  assert.equal(lookupCityCoord(''), null);
});

test('city coordinate table covers all 81 Turkish provinces', () => {
  const provinces = [
    'Adana', 'Adıyaman', 'Afyonkarahisar', 'Ağrı', 'Aksaray', 'Amasya', 'Ankara',
    'Antalya', 'Ardahan', 'Artvin', 'Aydın', 'Balıkesir', 'Bartın', 'Batman',
    'Bayburt', 'Bilecik', 'Bingöl', 'Bitlis', 'Bolu', 'Burdur', 'Bursa',
    'Çanakkale', 'Çankırı', 'Çorum', 'Denizli', 'Diyarbakır', 'Düzce', 'Edirne',
    'Elazığ', 'Erzincan', 'Erzurum', 'Eskişehir', 'Gaziantep', 'Giresun',
    'Gümüşhane', 'Hakkâri', 'Hatay', 'Iğdır', 'Isparta', 'İstanbul', 'İzmir',
    'Kahramanmaraş', 'Karabük', 'Karaman', 'Kars', 'Kastamonu', 'Kayseri',
    'Kırıkkale', 'Kırklareli', 'Kırşehir', 'Kilis', 'Kocaeli', 'Konya',
    'Kütahya', 'Malatya', 'Manisa', 'Mardin', 'Mersin', 'Muğla', 'Muş',
    'Nevşehir', 'Niğde', 'Ordu', 'Osmaniye', 'Rize', 'Sakarya', 'Samsun',
    'Siirt', 'Sinop', 'Sivas', 'Şanlıurfa', 'Şırnak', 'Tekirdağ', 'Tokat',
    'Trabzon', 'Tunceli', 'Uşak', 'Van', 'Yalova', 'Yozgat', 'Zonguldak',
  ];

  assert.equal(provinces.length, 81);
  for (const province of provinces) {
    const coord = lookupCityCoord(province);
    assert.ok(coord, `missing coordinate for ${province}`);
    assert.equal(coord.length, 2);
    assert.ok(Number.isFinite(coord[0]) && Number.isFinite(coord[1]));
    assert.ok(CITY_COORDS.has(foldName(province)), `missing key for ${province}`);
  }
});
