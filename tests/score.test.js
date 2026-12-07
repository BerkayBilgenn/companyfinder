import test from 'node:test';
import assert from 'node:assert/strict';
import { scoreLead } from '../src/score.js';

test('complete lead scores 100', () => {
  const result = scoreLead({
    email: 'info@example.com',
    phone: '+90 532 123 45 67',
    address: 'Bağdat Cad. No:1, Kadıköy',
    socials: { instagram: 'https://instagram.com/example' },
    website: 'https://example.com',
    description: 'Örnek açıklama',
    tech: { hasContactForm: true, hasViewport: true, cms: 'WordPress' },
  });
  assert.equal(result.score, 100);
  assert.equal(result.breakdown.length, 8);
  assert.ok(result.breakdown.every((item) => item.ok));
  assert.deepEqual(result.opportunities, []);
});

test('empty lead scores 0 and lists opportunities', () => {
  const result = scoreLead({ website: 'http://example.com', tech: { hasViewport: false } });
  assert.equal(result.score, 0);
  assert.ok(result.opportunities.includes('E-posta yok'));
  assert.ok(result.opportunities.includes('Telefon yok'));
  assert.ok(result.opportunities.includes('Adres yok'));
  assert.ok(result.opportunities.includes('İletişim formu yok'));
  assert.ok(result.opportunities.includes('Mobil viewport yok'));
  assert.ok(result.opportunities.includes('Sosyal hesap yok'));
});

test('score breakdown is additive and transparent', () => {
  const result = scoreLead({
    email: 'info@example.com',
    phone: '+90 532 123 45 67',
    website: 'https://example.com',
    tech: { hasViewport: true, cms: 'jQuery' },
  });
  assert.equal(result.score, 60);
  assert.equal(result.breakdown.find((item) => item.key === 'email').earned, 30);
  assert.equal(result.breakdown.find((item) => item.key === 'multiChannel').earned, 5);
  assert.ok(result.opportunities.includes('Eski altyapı (jQuery)'));
});
