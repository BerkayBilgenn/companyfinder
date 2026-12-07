import fs from 'node:fs/promises';
import path from 'node:path';

const TURKISH_MAP = {
  ç: 'c', Ç: 'c', ğ: 'g', Ğ: 'g', ı: 'i', İ: 'i', ö: 'o', Ö: 'o',
  ş: 's', Ş: 's', ü: 'u', Ü: 'u',
};

export class VaultError extends Error {
  constructor(message) {
    super(message);
    this.name = 'VaultError';
  }
}

export function slugify(value) {
  const text = String(value || '')
    .replace(/[çÇğĞıİöÖşŞüÜ]/g, (char) => TURKISH_MAP[char] || char)
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 70);
  return text || 'lead';
}

function safeFilename(value) {
  return String(value || '')
    .replace(/[\\/:*?"<>|#^[\]]/g, '-')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 80) || 'Isimsiz';
}

function escapeWiki(value) {
  return String(value || '').replace(/\|/g, '-').replace(/\]\]/g, ']').replace(/\n/g, ' ').trim();
}

function yamlString(value) {
  return JSON.stringify(String(value ?? ''));
}

function yamlArray(key, values) {
  const list = (values || []).filter((value) => String(value || '').trim());
  if (!list.length) return `${key}: []`;
  return `${key}:\n${list.map((value) => `  - ${yamlString(value)}`).join('\n')}`;
}

function dateOnly(value) {
  return String(value || '').slice(0, 10) || '—';
}

function dateTime(value) {
  const text = String(value || '');
  return text ? text.slice(0, 16).replace('T', ' ') : '—';
}

export function leadNoteRelativePath(lead, vaultFolder = 'LeadForge') {
  return `${vaultFolder}/Leads/${slugify(lead.domain || lead.id)}.md`;
}

function hubRelativePath(kind, name, vaultFolder = 'LeadForge') {
  const folder = kind === 'sector' ? 'Sectors' : 'Cities';
  const prefix = kind === 'sector' ? 'Sektör' : 'Şehir';
  return `${vaultFolder}/${folder}/${prefix} - ${safeFilename(name)}.md`;
}

export function vaultName(config) {
  return path.basename(String(config.vaultPath || '').replace(/\/+$/, '')) || 'Obsidian';
}

export function obsidianUri(config, relativePath) {
  return `obsidian://open?vault=${encodeURIComponent(vaultName(config))}&file=${encodeURIComponent(relativePath)}`;
}

function socialLines(socials = {}) {
  const entries = Object.entries(socials).filter(([, value]) => value);
  if (!entries.length) return '- **Sosyal:** —';
  return `- **Sosyal:**\n${entries.map(([key, value]) => `  - ${key}: ${value}`).join('\n')}`;
}

function hubLinks(lead, vaultFolder) {
  const links = [];
  if (lead.sector) links.push(`[[${hubRelativePath('sector', lead.sector, vaultFolder).replace(/\.md$/, '')}|Sektör: ${lead.sector}]]`);
  if (lead.city) links.push(`[[${hubRelativePath('city', lead.city, vaultFolder).replace(/\.md$/, '')}|Şehir: ${lead.city}]]`);
  links.push(`[[${vaultFolder}/Index|LeadForge Index]]`);
  return links.map((link) => `- ${link}`).join('\n');
}

export function renderLeadNote(lead, config = {}) {
  const vaultFolder = config.vaultFolder || 'LeadForge';
  const tags = [
    'lead',
    slugify(lead.sector),
    slugify(lead.city),
    `status-${slugify(lead.status)}`,
  ].filter(Boolean);

  const emails = lead.emails?.length ? lead.emails : (lead.email ? [lead.email] : []);
  const phones = lead.phones?.length ? lead.phones : (lead.phone ? [lead.phone] : []);
  const sources = (lead.sources || []).map((source) => [
    `  - scan: ${yamlString(source.scanId || '')}`,
    `    query: ${yamlString(source.query || '')}`,
    `    url: ${yamlString(source.url || '')}`,
    `    at: ${yamlString(source.at || '')}`,
  ].join('\n')).join('\n');

  const scoreRows = (lead.scoreBreakdown || []).map((item) => (
    `| ${item.label} | ${item.earned ?? (item.ok ? item.points : 0)} / ${item.points} |`
  )).join('\n');

  const opportunityLines = (lead.opportunities || []).length
    ? lead.opportunities.map((item) => `- ${item}`).join('\n')
    : '- Fırsat bayrağı yok';

  const tech = lead.tech || {};
  const techLines = [
    `- **CMS / altyapı:** ${tech.cms || 'bilinmiyor'}`,
    `- **HTTPS:** ${tech.hasHttps ? 'evet' : 'hayır'}`,
    `- **Mobil viewport:** ${tech.hasViewport ? 'var' : 'yok'}`,
    `- **İletişim formu:** ${tech.hasContactForm ? 'var' : 'yok'}`,
  ].join('\n');

  const frontmatter = [
    '---',
    'type: lead',
    'generator: leadforge',
    `lead_id: ${yamlString(lead.id)}`,
    `business: ${yamlString(lead.name)}`,
    `domain: ${yamlString(lead.domain)}`,
    `sector: ${yamlString(lead.sector)}`,
    `city: ${yamlString(lead.city)}`,
    `country: ${yamlString(lead.country)}`,
    `website: ${yamlString(lead.website)}`,
    `email: ${yamlString(lead.email)}`,
    `phone: ${yamlString(lead.phone)}`,
    `address: ${yamlString(lead.address)}`,
    `status: ${yamlString(lead.status)}`,
    `score: ${Number(lead.score || 0)}`,
    yamlArray('aliases', [lead.name]),
    yamlArray('tags', tags),
    sources ? `sources:\n${sources}` : 'sources: []',
    `first_seen: ${yamlString(lead.firstSeenAt || '')}`,
    `last_seen: ${yamlString(lead.lastSeenAt || '')}`,
    '---',
  ].join('\n');

  const body = [
    `# ${lead.name || lead.domain}`,
    '',
    lead.description ? `> ${lead.description}` : '> Açıklama bulunamadı.',
    '',
    '## İletişim',
    `- **Web:** ${lead.website || '—'}`,
    `- **E-posta:** ${emails.length ? emails.join(', ') : '—'}`,
    `- **Telefon:** ${phones.length ? phones.join(' · ') : '—'}`,
    `- **Adres:** ${lead.address || '—'}`,
    socialLines(lead.socials),
    '',
    '## Skor',
    `**${Number(lead.score || 0)} / 100**`,
    '',
    '| Kriter | Puan |',
    '|---|---:|',
    scoreRows || '| — | — |',
    '',
    '## Fırsatlar',
    opportunityLines,
    '',
    '## Teknik',
    techLines,
    '',
    '## Notlar',
    lead.notes ? String(lead.notes) : '—',
    '',
    '## Kaynak',
    `- **Arama:** ${lead.sources?.[0]?.query || lead.sector || '—'}`,
    `- **İlk görülme:** ${dateTime(lead.firstSeenAt)}`,
    `- **Son görülme:** ${dateTime(lead.lastSeenAt)}`,
    '',
    '## İlgili',
    hubLinks(lead, vaultFolder),
    '',
    '<!-- leadforge:generated -->',
    '',
  ].join('\n');

  return `${frontmatter}\n${body}`;
}

export function renderHubNote({ kind, name, leads = [], config = {} }) {
  const vaultFolder = config.vaultFolder || 'LeadForge';
  const title = kind === 'sector' ? `Sektör: ${name}` : `Şehir: ${name}`;
  const rows = leads
    .slice()
    .sort((a, b) => b.score - a.score || String(a.name).localeCompare(String(b.name), 'tr'))
    .map((lead) => {
      const other = kind === 'sector' ? (lead.city || '—') : (lead.sector || '—');
      return `| [[${leadNoteRelativePath(lead, vaultFolder).replace(/\.md$/, '')}|${escapeWiki(lead.name || lead.domain)}]] | ${escapeWiki(other)} | ${lead.score} | ${lead.status} | ${lead.email || '—'} |`;
    })
    .join('\n');
  const withEmail = leads.filter((lead) => lead.email).length;
  const avgScore = leads.length
    ? Math.round(leads.reduce((sum, lead) => sum + Number(lead.score || 0), 0) / leads.length)
    : 0;

  return [
    '---',
    'type: hub',
    'generator: leadforge',
    `hub: ${kind}`,
    `name: ${yamlString(name)}`,
    `updated: ${yamlString(new Date().toISOString())}`,
    '---',
    `# ${title}`,
    '',
    `- **Lead sayısı:** ${leads.length}`,
    `- **E-postalı:** ${withEmail}`,
    `- **Ortalama skor:** ${avgScore}`,
    '',
    '| Lead | Diğer | Skor | Durum | E-posta |',
    '|---|---|---:|---|---|',
    rows || '| — | — | — | — | — |',
    '',
    `[[${vaultFolder}/Index|LeadForge Index]]`,
    '',
    '<!-- leadforge:generated -->',
    '',
  ].join('\n');
}

export function renderIndex({ stats, leads = [], sectors = [], cities = [], scans = [], config = {} }) {
  const vaultFolder = config.vaultFolder || 'LeadForge';
  const topLeads = leads
    .slice()
    .sort((a, b) => b.score - a.score || String(a.name).localeCompare(String(b.name), 'tr'))
    .slice(0, 20)
    .map((lead) => `| [[${leadNoteRelativePath(lead, vaultFolder).replace(/\.md$/, '')}|${escapeWiki(lead.name || lead.domain)}]] | ${escapeWiki(lead.sector || '—')} | ${escapeWiki(lead.city || '—')} | ${lead.score} | ${lead.status} | ${lead.email || '—'} |`)
    .join('\n');

  const sectorLines = sectors.map((sector) => (
    `- [[${hubRelativePath('sector', sector.name, vaultFolder).replace(/\.md$/, '')}|${escapeWiki(sector.name)}]] — ${sector.leads.length} lead`
  )).join('\n');
  const cityLines = cities.map((city) => (
    `- [[${hubRelativePath('city', city.name, vaultFolder).replace(/\.md$/, '')}|${escapeWiki(city.name)}]] — ${city.leads.length} lead`
  )).join('\n');
  const scanLines = scans.slice(0, 10).map((scan) => (
    `- ${dateTime(scan.createdAt)} — ${scan.mode === 'search' ? escapeWiki(scan.query || 'Arama') : 'URL listesi'} — ${scan.status} — ${scan.stats?.leads || 0} lead`
  )).join('\n');

  return [
    '---',
    'type: index',
    'generator: leadforge',
    `updated: ${yamlString(new Date().toISOString())}`,
    '---',
    '# LeadForge',
    '',
    `> Son güncelleme: ${dateTime(new Date().toISOString())}`,
    '',
    '## Özet',
    '',
    '| Metrik | Değer |',
    '|---|---:|',
    `| Toplam lead | ${stats.total} |`,
    `| E-postalı | ${stats.withEmail} |`,
    `| Telefonlu | ${stats.withPhone} |`,
    `| Adresli | ${stats.withAddress} |`,
    `| Bu hafta yeni | ${stats.newThisWeek} |`,
    `| Ortalama skor | ${stats.avgScore} |`,
    '',
    '## En iyi lead\'ler',
    '',
    '| Lead | Sektör | Şehir | Skor | Durum | E-posta |',
    '|---|---|---|---:|---|---|',
    topLeads || '| — | — | — | — | — | — |',
    '',
    '## Sektörler',
    '',
    sectorLines || '- Henüz sektör yok.',
    '',
    '## Şehirler',
    '',
    cityLines || '- Henüz şehir yok.',
    '',
    '## Son taramalar',
    '',
    scanLines || '- Henüz tarama yok.',
    '',
    '## Nasıl çalışır',
    '',
    'Bu klasör LeadForge tarafından otomatik üretilir. Notları Obsidian\'da düzenleyebilirsin; ancak uygulama bir sonraki senkronizasyonda bu dosyaları yeniden yazar. Kalıcı notlar için dashboard\'daki Notlar alanını kullan.',
    '',
    '<!-- leadforge:generated -->',
    '',
  ].join('\n');
}

export function renderCanvas({ leads = [], config = {} }) {
  const vaultFolder = config.vaultFolder || 'LeadForge';
  const columns = [
    { status: 'new', label: 'Yeni', color: '5' },
    { status: 'contacted', label: 'İletişime geçildi', color: '3' },
    { status: 'qualified', label: 'Nitelikli', color: '4' },
    { status: 'rejected', label: 'Elendi', color: '1' },
  ];
  const nodes = [];
  const edges = [];

  nodes.push({
    id: 'leadforge-title',
    type: 'text',
    text: `# LeadForge\nSon güncelleme: ${dateTime(new Date().toISOString())}`,
    x: 0,
    y: -150,
    width: 1260,
    height: 80,
  });

  columns.forEach((column, columnIndex) => {
    const items = leads
      .filter((lead) => lead.status === column.status)
      .sort((a, b) => b.score - a.score || String(a.name).localeCompare(String(b.name), 'tr'));
    const x = columnIndex * 330;
    nodes.push({
      id: `header-${column.status}`,
      type: 'text',
      text: `## ${column.label}\n${items.length} lead`,
      x,
      y: 0,
      width: 300,
      height: 70,
      color: column.color,
    });

    const visible = items.slice(0, 30);
    visible.forEach((lead, index) => {
      nodes.push({
        id: `lead-${lead.id}`,
        type: 'file',
        file: leadNoteRelativePath(lead, vaultFolder),
        x,
        y: 100 + index * 130,
        width: 300,
        height: 110,
        color: column.color,
      });
    });

    if (!visible.length) {
      nodes.push({
        id: `empty-${column.status}`,
        type: 'text',
        text: 'Lead yok',
        x,
        y: 100,
        width: 300,
        height: 60,
        color: '1',
      });
    } else if (items.length > visible.length) {
      nodes.push({
        id: `more-${column.status}`,
        type: 'text',
        text: `+${items.length - visible.length} lead daha — Index'te gör`,
        x,
        y: 100 + visible.length * 130,
        width: 300,
        height: 50,
      });
    }
  });

  return JSON.stringify({ nodes, edges }, null, 2);
}

async function writeAtomic(filePath, content) {
  await fs.mkdir(path.dirname(filePath), { recursive: true });
  const temp = `${filePath}.tmp-${process.pid}-${Date.now()}`;
  await fs.writeFile(temp, content, 'utf8');
  await fs.rename(temp, filePath);
}

function safeJoin(root, relative) {
  const full = path.resolve(root, relative);
  const prefix = path.resolve(root) + path.sep;
  if (full !== path.resolve(root) && !full.startsWith(prefix)) {
    throw new VaultError(`Güvensiz vault yolu: ${relative}`);
  }
  return full;
}

export async function resolveVaultRoot(config, db) {
  const configured = db?.getSetting?.('vault_path', config.vaultPath) || config.vaultPath;
  if (!configured || !String(configured).trim()) {
    throw new VaultError('Obsidian vault yolu ayarlanmamış');
  }
  const vaultRoot = path.resolve(String(configured));
  if (vaultRoot === path.resolve(config.root || '')) {
    throw new VaultError('Vault yolu proje klasörünü gösteriyor; Obsidian vault yolunu ayarla');
  }
  try {
    const stat = await fs.stat(vaultRoot);
    if (!stat.isDirectory()) throw new Error('not a directory');
  } catch {
    throw new VaultError(`Obsidian vault bulunamadı: ${vaultRoot}`);
  }
  return vaultRoot;
}

export async function syncAll({ config, db }) {
  const vaultRoot = await resolveVaultRoot(config, db);
  const vaultFolder = config.vaultFolder || 'LeadForge';
  const leads = db.listLeads({ limit: 100000, sort: 'score' }).items;
  const scans = db.listScans(20);
  const stats = db.getStats();

  const sectorMap = new Map();
  const cityMap = new Map();
  for (const lead of leads) {
    if (lead.sector) {
      if (!sectorMap.has(lead.sector)) sectorMap.set(lead.sector, []);
      sectorMap.get(lead.sector).push(lead);
    }
    if (lead.city) {
      if (!cityMap.has(lead.city)) cityMap.set(lead.city, []);
      cityMap.get(lead.city).push(lead);
    }
  }
  const sectors = [...sectorMap.entries()].map(([name, items]) => ({ name, leads: items }))
    .sort((a, b) => b.leads.length - a.leads.length || a.name.localeCompare(b.name, 'tr'));
  const cities = [...cityMap.entries()].map(([name, items]) => ({ name, leads: items }))
    .sort((a, b) => b.leads.length - a.leads.length || a.name.localeCompare(b.name, 'tr'));

  const files = [];

  for (const lead of leads) {
    const relative = leadNoteRelativePath(lead, vaultFolder);
    await writeAtomic(safeJoin(vaultRoot, relative), renderLeadNote(lead, config));
    if (lead.obsidianPath !== relative) db.setLeadObsidianPath(lead.id, relative);
    files.push(relative);
  }

  for (const sector of sectors) {
    const relative = hubRelativePath('sector', sector.name, vaultFolder);
    await writeAtomic(safeJoin(vaultRoot, relative), renderHubNote({ kind: 'sector', name: sector.name, leads: sector.leads, config }));
    files.push(relative);
  }

  for (const city of cities) {
    const relative = hubRelativePath('city', city.name, vaultFolder);
    await writeAtomic(safeJoin(vaultRoot, relative), renderHubNote({ kind: 'city', name: city.name, leads: city.leads, config }));
    files.push(relative);
  }

  const indexRelative = `${vaultFolder}/Index.md`;
  await writeAtomic(safeJoin(vaultRoot, indexRelative), renderIndex({ stats, leads, sectors, cities, scans, config }));
  files.push(indexRelative);

  const canvasRelative = `${vaultFolder}/LeadForge.canvas`;
  await writeAtomic(safeJoin(vaultRoot, canvasRelative), renderCanvas({ leads, config }));
  files.push(canvasRelative);

  const manifestRelative = `${vaultFolder}/.leadforge-manifest.json`;
  const manifestPath = safeJoin(vaultRoot, manifestRelative);
  let oldManifest = null;
  try {
    oldManifest = JSON.parse(await fs.readFile(manifestPath, 'utf8'));
  } catch {
    oldManifest = null;
  }
  if (oldManifest?.files?.length) {
    const current = new Set(files);
    for (const relative of oldManifest.files) {
      if (current.has(relative)) continue;
      if (!String(relative).startsWith(`${vaultFolder}/`)) continue;
      try {
        await fs.unlink(safeJoin(vaultRoot, relative));
      } catch {
        // Already gone.
      }
    }
  }
  await writeAtomic(manifestPath, JSON.stringify({
    generator: 'leadforge',
    generatedAt: new Date().toISOString(),
    vaultFolder,
    files,
  }, null, 2));

  return {
    vault: vaultRoot,
    folder: vaultFolder,
    files: files.length,
    leads: leads.length,
    sectors: sectors.length,
    cities: cities.length,
  };
}
