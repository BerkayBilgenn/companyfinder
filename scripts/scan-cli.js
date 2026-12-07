import { createConfig } from '../src/config.js';
import { LeadStore } from '../src/db.js';
import { FirecrawlClient } from '../src/firecrawl.js';
import { runScan, subscribeScan } from '../src/scan.js';

function parseArgs(argv) {
  const out = {};
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (!arg.startsWith('--')) continue;
    const key = arg.slice(2);
    if (key === 'help') { out.help = true; continue; }
    if (key === 'no-skip-known') { out.skipKnown = false; continue; }
    const value = argv[i + 1];
    if (value === undefined || value.startsWith('--')) continue;
    out[key] = value;
    i += 1;
  }
  return out;
}

const args = parseArgs(process.argv.slice(2));
if (args.help) {
  console.log(`
LeadForge CLI

  npm run scan -- --query "diş kliniği" --location "Kadıköy" --limit 5
  npm run scan -- --urls "https://example.com,https://example.org"

Seçenekler:
  --query        Arama sorgusu
  --location     Şehir / bölge
  --urls         Virgülle ayrılmış URL listesi
  --limit        Sonuç limiti (varsayılan 10)
  --max-pages    Site başına ek sayfa (varsayılan 2)
  --no-skip-known  Bilinen domainleri de güncelle
`);
  process.exit(0);
}

const config = createConfig();
const db = new LeadStore(config.dbPath);
const client = new FirecrawlClient(config);
const mode = args.urls ? 'urls' : 'search';
const query = String(args.query || '').trim();
const location = String(args.location || '').trim();
const urls = String(args.urls || '').split(/[\n,]+/).map((item) => item.trim()).filter(Boolean);

if (mode === 'search' && !query) {
  console.error('HATA: --query veya --urls gerekli. Yardım için: npm run scan -- --help');
  db.close();
  process.exit(1);
}

const scan = db.createScan({
  mode,
  query,
  location,
  urls,
  limit: Math.max(1, Math.min(Number(args.limit) || 10, 50)),
  maxPages: Math.max(0, Math.min(Number(args['max-pages']) || 2, 5)),
  skipKnown: args.skipKnown !== false,
  skipDirectories: true,
});

console.log(`Tarama: ${scan.id} (${mode})`);
const unsubscribe = subscribeScan(scan.id, (event) => {
  if (event.type === 'log') {
    console.log(`[${event.log.level}] ${event.log.message}`);
  } else if (event.type === 'progress') {
    const stats = event.stats;
    process.stdout.write(`\r  ilerleme: ${stats.processed}/${stats.discovered} · lead ${stats.leads} · hata ${stats.failed}   `);
  } else if (event.type === 'done') {
    process.stdout.write('\n');
  }
});

try {
  await runScan({ config, db, client, scanId: scan.id });
} finally {
  unsubscribe();
}

const finalScan = db.getScan(scan.id);
console.log('');
console.log(`Durum: ${finalScan.status}`);
console.log(`İstatistik: ${JSON.stringify(finalScan.stats)}`);
if (finalScan.error) console.log(`Hata: ${finalScan.error}`);
db.close();
process.exitCode = finalScan.status === 'done' ? 0 : 1;
