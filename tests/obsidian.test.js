import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { LeadStore } from '../src/db.js';
import {
  slugify,
  renderLeadNote,
  renderCanvas,
  renderIndex,
  syncAll,
} from '../src/obsidian.js';

const ROOT = path.resolve(import.meta.dirname, '..');

function sampleLead(overrides = {}) {
  const now = new Date().toISOString();
  return {
    id: 'ld_test',
    domain: 'kadikoydent.com',
    name: 'Kadıköy Dent',
    sector: 'Diş',
    city: 'Kadıköy',
    country: 'TR',
    website: 'https://kadikoydent.com',
    email: 'info@kadikoydent.com',
    emails: ['info@kadikoydent.com'],
    phone: '+90 532 123 45 67',
    phones: ['+90 532 123 45 67'],
    address: 'Bağdat Cad. No:123, Kadıköy',
    socials: { instagram: 'https://instagram.com/kadikoydent' },
    description: 'Kadıköy’de aile diş kliniği.',
    language: 'tr',
    score: 90,
    scoreBreakdown: [
      { key: 'email', label: 'E-posta', points: 30, earned: 30, ok: true },
      { key: 'phone', label: 'Telefon', points: 20, earned: 20, ok: true },
    ],
    opportunities: ['Adres yok'],
    tech: { cms: 'WordPress', hasHttps: true, hasViewport: true, hasContactForm: true },
    status: 'new',
    tags: ['sicak'],
    notes: 'İlk arama yapılacak.',
    sources: [{ scanId: 'sc_test', query: 'diş kliniği', url: 'https://kadikoydent.com', at: now }],
    firstSeenAt: now,
    lastSeenAt: now,
    createdAt: now,
    updatedAt: now,
    ...overrides,
  };
}

test('slugify converts Turkish characters safely', () => {
  assert.equal(slugify('Kadıköy Diş Kliniği'), 'kadikoy-dis-klinigi');
  assert.equal(slugify('Çağrı İletişim & Danışmanlık'), 'cagri-iletisim-danismanlik');
  assert.equal(slugify('***'), 'lead');
});

test('lead note contains frontmatter, contact data and hub links', () => {
  const note = renderLeadNote(sampleLead(), { vaultFolder: 'LeadForge' });
  assert.match(note, /^---\ntype: lead/);
  assert.match(note, /business: "Kadıköy Dent"/);
  assert.match(note, /email: "info@kadikoydent.com"/);
  assert.match(note, /\[\[LeadForge\/Sectors\/Sektör - Diş\|Sektör: Diş\]\]/);
  assert.match(note, /\[\[LeadForge\/Cities\/Şehir - Kadıköy\|Şehir: Kadıköy\]\]/);
  assert.match(note, /\[\[LeadForge\/Index\|LeadForge Index\]\]/);
  assert.match(note, /<!-- leadforge:generated -->/);
  assert.doesNotMatch(note, /<script/i);
});

test('canvas is valid JSON with one file node per lead', () => {
  const canvas = JSON.parse(renderCanvas({ leads: [sampleLead()], config: { vaultFolder: 'LeadForge' } }));
  assert.ok(Array.isArray(canvas.nodes));
  const fileNode = canvas.nodes.find((node) => node.type === 'file');
  assert.equal(fileNode.file, 'LeadForge/Leads/kadikoydent-com.md');
  assert.ok(canvas.nodes.some((node) => node.type === 'text' && node.text.includes('Yeni')));
});

test('index renders stats and links', () => {
  const index = renderIndex({
    stats: { total: 1, withEmail: 1, withPhone: 1, withAddress: 1, newThisWeek: 1, avgScore: 90 },
    leads: [sampleLead()],
    sectors: [{ name: 'Diş', leads: [sampleLead()] }],
    cities: [{ name: 'Kadıköy', leads: [sampleLead()] }],
    scans: [{ mode: 'search', query: 'diş kliniği', status: 'done', stats: { leads: 1 }, createdAt: new Date().toISOString() }],
    config: { vaultFolder: 'LeadForge' },
  });
  assert.match(index, /# LeadForge/);
  assert.match(index, /Toplam lead \| 1/);
  assert.match(index, /Sektörler/);
  assert.match(index, /\[\[LeadForge\/Sectors\/Sektör - Diş/);
});

test('syncAll writes notes, hubs, index, canvas and cleans removed leads', async () => {
  const tempRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'leadforge-obsidian-'));
  const vaultPath = path.join(tempRoot, 'Vault');
  await fs.mkdir(vaultPath, { recursive: true });
  const db = new LeadStore(path.join(tempRoot, 'test.db'));
  const config = { root: ROOT, vaultPath, vaultFolder: 'LeadForge' };

  try {
    const { lead } = db.upsertLead({
      ...sampleLead(),
      scoreBreakdown: undefined,
      opportunities: undefined,
    });

    const result = await syncAll({ config, db });
    assert.equal(result.leads, 1);
    assert.equal(result.sectors, 1);
    assert.equal(result.cities, 1);

    const notePath = path.join(vaultPath, 'LeadForge/Leads/kadikoydent-com.md');
    const note = await fs.readFile(notePath, 'utf8');
    assert.match(note, /Kadıköy Dent/);
    assert.match(note, /info@kadikoydent\.com/);

    await fs.access(path.join(vaultPath, 'LeadForge/Sectors/Sektör - Diş.md'));
    await fs.access(path.join(vaultPath, 'LeadForge/Cities/Şehir - Kadıköy.md'));
    await fs.access(path.join(vaultPath, 'LeadForge/Index.md'));
    await fs.access(path.join(vaultPath, 'LeadForge/LeadForge.canvas'));
    await fs.access(path.join(vaultPath, 'LeadForge/.leadforge-manifest.json'));

    const refreshed = db.getLead(lead.id);
    assert.equal(refreshed.obsidianPath, 'LeadForge/Leads/kadikoydent-com.md');

    db.deleteLead(lead.id);
    await syncAll({ config, db });

    await assert.rejects(fs.access(notePath));
    await assert.rejects(fs.access(path.join(vaultPath, 'LeadForge/Sectors/Sektör - Diş.md')));
    await fs.access(path.join(vaultPath, 'LeadForge/Index.md'));
  } finally {
    db.close();
    await fs.rm(tempRoot, { recursive: true, force: true });
  }
});
