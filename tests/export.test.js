import test from 'node:test';
import assert from 'node:assert/strict';
import { toCsv, toJson, exportFilename } from '../src/export.js';

const lead = {
  name: 'Kadıköy "Dent", Klinik',
  domain: 'kadikoydent.com',
  website: 'https://kadikoydent.com',
  email: 'info@kadikoydent.com',
  emails: ['info@kadikoydent.com', 'randevu@kadikoydent.com'],
  phone: '+90 532 123 45 67',
  phones: ['+90 532 123 45 67'],
  address: 'Bağdat Cad. No:123\nKadıköy',
  city: 'Kadıköy',
  sector: 'Diş',
  country: 'TR',
  status: 'new',
  score: 90,
  socials: { instagram: 'https://instagram.com/kadikoydent' },
  description: 'Aile diş kliniği',
  tags: ['sicak', 'randevu'],
  notes: 'İlk arama',
  firstSeenAt: '2026-12-06T00:00:00.000Z',
  lastSeenAt: '2026-12-06T01:00:00.000Z',
  sources: [{ query: 'diş kliniği', url: 'https://kadikoydent.com', at: '2026-12-06T00:00:00.000Z' }],
};

test('CSV escapes quotes, commas and newlines', () => {
  const csv = toCsv([lead]);
  const lines = csv.split('\r\n');
  assert.ok(lines[0].startsWith('İşletme,Domain,Website,E-posta'));
  assert.match(csv, /"Kadıköy ""Dent"", Klinik"/);
  assert.match(csv, /"Bağdat Cad\. No:123\nKadıköy"/);
  assert.match(csv, /info@kadikoydent\.com; randevu@kadikoydent\.com/);
  assert.ok(csv.endsWith('\r\n'));
});

test('JSON export is valid and complete', () => {
  const json = JSON.parse(toJson([lead]));
  assert.equal(json.length, 1);
  assert.equal(json[0].domain, 'kadikoydent.com');
  assert.deepEqual(json[0].tags, ['sicak', 'randevu']);
});

test('export filename contains date and extension', () => {
  assert.match(exportFilename('leadforge-leads', 'csv'), /^leadforge-leads-\d{4}-\d{2}-\d{2}\.csv$/);
});
