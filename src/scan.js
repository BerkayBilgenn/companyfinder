import { EventEmitter } from 'node:events';
import { discover, normalizeUrl } from './search.js';
import { extractLead } from './extract.js';
import { scoreLead } from './score.js';
import { syncAll } from './obsidian.js';
import { withRetry } from './firecrawl.js';

export const scanBus = new EventEmitter();
scanBus.setMaxListeners(100);

let activeScanId = null;

export function getActiveScanId() {
  return activeScanId;
}

export function subscribeScan(scanId, listener) {
  scanBus.on(scanId, listener);
  return () => scanBus.off(scanId, listener);
}

function delay(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function pool(items, concurrency, worker) {
  let index = 0;
  const size = Math.max(1, Math.min(Number(concurrency) || 2, items.length || 1));
  const workers = Array.from({ length: size }, async () => {
    while (true) {
      const current = index;
      index += 1;
      if (current >= items.length) return;
      await worker(items[current], current);
    }
  });
  await Promise.all(workers);
}

function makeLog(db, scanId) {
  return (level, message) => {
    const log = db.addLog(scanId, level, message);
    scanBus.emit(scanId, { type: 'log', log });
    return log;
  };
}

function emitProgress(db, scanId, stats, status = 'running') {
  db.updateScan(scanId, { stats });
  scanBus.emit(scanId, { type: 'progress', stats, status });
}

const CONTACT_RE = /(contact|contact-us|iletisim|iletişim|bize-ulasin|bize ulaşın|about|hakkimizda|hakkımızda|team|ekip|impressum|kontakt|contacto|nosotros|quienes-somos|support|destek|reach|get-in-touch|appointment|randevu)/i;
const NEGATIVE_RE = /(privacy|gizlilik|kvkk|cookie|çerez|terms|kosullar|login|giris|cart|sepet|checkout|blog|news|haber|kariyer|career|sss|faq)/i;
const FILE_RE = /\.(pdf|jpe?g|png|gif|webp|svg|zip|rar|docx?|xlsx?|pptx?|mp4|mp3|css|js)$/i;

function pathPriority(pathname) {
  const path = String(pathname || '').toLowerCase();
  if (/(contact|iletisim|iletişim|contact-us|bize-ulasin|bize ulaşın)/.test(path)) return 0;
  if (/(about|hakkimizda|hakkımızda|quienes|nosotros)/.test(path)) return 1;
  if (/(team|ekip)/.test(path)) return 2;
  if (/(support|destek|randevu|appointment|reach|get-in-touch)/.test(path)) return 3;
  return 4;
}

export function selectPages(candidate, mapLinks = [], maxPages = 2) {
  const pages = [candidate.url];
  const seen = new Set();
  const homepage = normalizeUrl(candidate.url);
  if (homepage) seen.add(homepage.url);

  const candidates = [];
  for (const link of mapLinks || []) {
    const normalized = normalizeUrl(link);
    if (!normalized || normalized.domain !== candidate.domain) continue;
    if (normalized.url === homepage?.url) continue;
    if (FILE_RE.test(normalized.path)) continue;
    if (NEGATIVE_RE.test(normalized.path)) continue;
    if (!CONTACT_RE.test(normalized.path)) continue;
    if (seen.has(normalized.url)) continue;
    seen.add(normalized.url);
    candidates.push({ url: normalized.url, priority: pathPriority(normalized.path) });
  }
  candidates.sort((a, b) => a.priority - b.priority || a.url.length - b.url.length);

  const limit = Math.max(0, Math.min(Number(maxPages) || 0, 5));
  for (const item of candidates.slice(0, limit)) pages.push(item.url);

  if (!candidates.length && limit > 0) {
    const guesses = ['/contact', '/iletisim', '/contact-us', '/hakkimizda'];
    for (const suffix of guesses.slice(0, limit)) {
      const normalized = normalizeUrl(`${candidate.origin}${suffix}`);
      if (normalized && !seen.has(normalized.url)) {
        seen.add(normalized.url);
        pages.push(normalized.url);
      }
    }
  }

  return pages;
}

async function scrapeCandidate({ client, candidate, scan, log }) {
  let mapLinks = [];
  try {
    mapLinks = await withRetry(
      () => client.map(candidate.origin, { limit: 80 }),
      { retries: 0 },
    );
  } catch (error) {
    log('warn', `${candidate.domain}: site haritası alınamadı (${error.message})`);
  }

  const pagesToScrape = selectPages(candidate, mapLinks, scan.maxPages);
  const pages = [];
  for (const url of pagesToScrape) {
    try {
      const page = await withRetry(
        () => client.scrape(url, {
          formats: ['markdown', 'links', 'rawHtml'],
          onlyMainContent: false,
          timeout: 30000,
        }),
        { retries: 1 },
      );
      const status = Number(page.metadata?.statusCode || 0);
      if (status >= 400) {
        log('warn', `${candidate.domain}: ${url} HTTP ${status}`);
        continue;
      }
      if (!page.markdown && !page.rawHtml && !page.links?.length) {
        log('warn', `${candidate.domain}: ${url} boş içerik`);
        continue;
      }
      pages.push({ ...page, url });
      if (pages.length >= 1 + Number(scan.maxPages || 0)) break;
    } catch (error) {
      log('warn', `${candidate.domain}: ${url} alınamadı (${error.message})`);
    }
  }
  if (!pages.length) throw new Error('Hiçbir sayfa alınamadı');
  return pages;
}

export async function runScan({ config, db, client, scanId }) {
  if (activeScanId && activeScanId !== scanId) {
    throw new Error('Zaten aktif bir tarama var');
  }
  const scan = db.getScan(scanId);
  if (!scan) throw new Error('Tarama bulunamadı');

  activeScanId = scanId;
  const log = makeLog(db, scanId);
  const stats = {
    discovered: 0,
    processed: 0,
    scraped: 0,
    leads: 0,
    new: 0,
    updated: 0,
    failed: 0,
    skipped: 0,
  };

  try {
    db.updateScan(scanId, {
      status: 'running',
      startedAt: new Date().toISOString(),
      stats,
      error: null,
    });
    scanBus.emit(scanId, { type: 'status', status: 'running', stats });
    log('info', 'Tarama başladı');

    const candidates = await discover({
      client,
      mode: scan.mode,
      query: scan.query,
      location: scan.location,
      urls: scan.urls,
      limit: scan.limit,
      skipDirectories: scan.skipDirectories,
      log,
    });
    stats.discovered = candidates.length;
    emitProgress(db, scanId, stats);
    log('info', `${candidates.length} aday taranacak (eşzamanlılık: ${config.concurrency || 2})`);

    await pool(candidates, config.concurrency || 2, async (candidate) => {
      const known = db.getLeadByDomain(candidate.domain);
      if (known && scan.skipKnown) {
        stats.skipped += 1;
        stats.processed += 1;
        log('info', `↷ ${candidate.domain} zaten kayıtlı, atlandı`);
        emitProgress(db, scanId, stats);
        return;
      }

      try {
        const pages = await scrapeCandidate({ client, candidate, scan, log });
        const lead = extractLead({
          pages,
          candidate,
          query: scan.query,
          location: scan.location,
        });
        const scored = scoreLead(lead);
        const { isNew } = db.upsertLead(
          {
            ...lead,
            score: scored.score,
            scoreBreakdown: scored.breakdown,
            opportunities: scored.opportunities,
          },
          { scanId, sourceUrl: candidate.url },
        );

        stats.leads += 1;
        stats.scraped += 1;
        stats.processed += 1;
        if (isNew) stats.new += 1;
        else stats.updated += 1;
        log('success', `✓ ${lead.name || candidate.domain} — ${lead.email || 'e-posta yok'}${lead.phone ? ` · ${lead.phone}` : ''}`);
      } catch (error) {
        stats.failed += 1;
        stats.scraped += 1;
        stats.processed += 1;
        log('error', `✗ ${candidate.domain}: ${error.message}`);
      }

      emitProgress(db, scanId, stats);
      await delay(400 + Math.random() * 400);
    });

    db.updateScan(scanId, {
      status: 'done',
      finishedAt: new Date().toISOString(),
      stats,
    });
    log('success', `Tarama tamamlandı: ${stats.leads} lead (${stats.new} yeni, ${stats.updated} güncel), ${stats.failed} hata, ${stats.skipped} atlandı`);
    scanBus.emit(scanId, { type: 'progress', stats, status: 'done' });

    try {
      const sync = await syncAll({ config, db });
      log('success', `Obsidian: ${sync.files} dosya → ${sync.vault}`);
      scanBus.emit(scanId, { type: 'obsidian', sync });
    } catch (error) {
      log('warn', `Obsidian senkronizasyonu atlandı: ${error.message}`);
    }

    scanBus.emit(scanId, { type: 'done', stats });
  } catch (error) {
    db.updateScan(scanId, {
      status: 'failed',
      error: error.message,
      finishedAt: new Date().toISOString(),
      stats,
    });
    log('error', `Tarama başarısız: ${error.message}`);
    scanBus.emit(scanId, { type: 'failed', error: error.message, stats });
  } finally {
    activeScanId = null;
  }
}
