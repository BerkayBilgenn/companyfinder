import assert from 'node:assert/strict';
import test from 'node:test';
import { opportunitySnapshot, opportunitySectors } from '../public/opportunity-model.js';

const leads = [
  { id: 'a', name: 'A', sector: 'Diş kliniği', status: 'new', score: 51, email: 'a@example.test', opportunities: ['İletişim formu yok', 'Mobil viewport yok'] },
  { id: 'b', name: 'B', sector: 'dis klinigi', status: 'new', score: 99, opportunities: ['Mobil viewport yok', 'Mobil viewport yok'] },
  { id: 'c', name: 'C', sector: 'Diş kliniği', status: 'rejected', score: 95, email: 'c@example.test', opportunities: ['İletişim formu yok'] },
  { id: 'd', name: 'D', sector: 'Spor salonu', status: 'contacted', score: 85, phone: '1234', opportunities: ['Sosyal hesap yok'] },
  { id: 'e', name: 'E', sector: 'Spor salonu', score: 89, email: 'e@example.test', opportunities: ['Adres yok'] },
];

test('opportunity signals count firms once and exclude rejected firms and missing address alone', () => {
  const data = opportunitySnapshot(leads);
  assert.equal(data.opportunities, 3);
  assert.equal(data.reachable, 2);
  assert.deepEqual(data.signals.map(({ id, count }) => [id, count]), [['form', 1], ['mobile', 2], ['legacy', 0], ['social', 1]]);
  assert.deepEqual(data.queue.map((lead) => lead.id), ['d', 'a', 'b']);
});

test('sector spelling variants merge and signal selection leaves comparison totals stable', () => {
  assert.deepEqual(opportunitySectors(leads).map(({ key }) => key), ['dis klinigi', 'spor salonu']);
  const data = opportunitySnapshot(leads, { sector: 'dis klinigi', signal: 'mobile', contactOnly: true });
  assert.deepEqual(data.queue.map((lead) => lead.id), ['a']);
  assert.equal(data.signals.find((signal) => signal.id === 'form').count, 1);
  assert.equal(data.signals.find((signal) => signal.id === 'mobile').count, 1);
});
