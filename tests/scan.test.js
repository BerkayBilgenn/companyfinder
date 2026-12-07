import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import { LeadStore } from '../src/db.js';
import { FirecrawlClient } from '../src/firecrawl.js';
import { runScan } from '../src/scan.js';

const ROOT = path.resolve(import.meta.dirname, '..');

function jsonResponse(res, data, status = 200) {
  res.writeHead(status, { 'content-type': 'application/json' });
  res.end(JSON.stringify(data));
}

async function readBody(req) {
  const chunks = [];
  for await (const chunk of req) chunks.push(chunk);
  if (!chunks.length) return {};
  try {
    return JSON.parse(Buffer.concat(chunks).toString('utf8'));
  } catch {
    return {};
  }
}

async function createMockFirecrawl() {
  const requests = [];
  const server = http.createServer(async (req, res) => {
    const body = await readBody(req);
    requests.push({ path: req.url, body });

    if (req.url === '/health') {
      jsonResponse(res, { ok: true, version: 'mock' });
      return;
    }

    if (req.url === '/v2/map') {
      const base = body.url;
      jsonResponse(res, {
        success: true,
        links: [
          `${base}/contact`,
          `${base}/blog`,
          `${base}/hakkimizda`,
        ],
      });
      return;
    }

    if (req.url === '/v2/scrape') {
      const target = String(body.url || '');
      if (target.endsWith('/contact')) {
        jsonResponse(res, {
          success: true,
          data: {
            markdown: 'Bize ulaşın. Randevu için arayın.',
            rawHtml: '<html lang="tr"><head><meta name="viewport" content="width=device-width"></head><body><form><input type="email" name="email"></form></body></html>',
            links: [
              'mailto:info@mockklinik.com',
              'tel:+90 532 123 45 67',
              'https://instagram.com/mockklinik',
            ],
            metadata: { statusCode: 200, title: 'İletişim' },
          },
        });
        return;
      }
      jsonResponse(res, {
        success: true,
        data: {
          markdown: '# Mock Klinik\n\nBağdat Cad. No: 12, Kadıköy, İstanbul\n\nAile diş kliniği.',
          rawHtml: `<html lang="tr"><head>
            <title>Mock Klinik | Diş</title>
            <meta name="description" content="Kadıköy'de aile diş kliniği.">
            <meta name="viewport" content="width=device-width">
            <link rel="stylesheet" href="/wp-content/theme.css">
          </head><body>
            <form><input type="email" name="email"><textarea name="message"></textarea></form>
            <script type="application/ld+json">${JSON.stringify({
              '@context': 'https://schema.org',
              '@type': 'Dentist',
              name: 'Mock Klinik',
              telephone: '+90 532 123 45 67',
              address: {
                '@type': 'PostalAddress',
                streetAddress: 'Bağdat Cad. No: 12',
                addressLocality: 'Kadıköy',
                addressRegion: 'İstanbul',
                postalCode: '34710',
                addressCountry: 'TR',
              },
            })}</script>
          </body></html>`,
          links: ['mailto:info@mockklinik.com', 'tel:+90 532 123 45 67'],
          metadata: { statusCode: 200, title: 'Mock Klinik' },
        },
      });
      return;
    }

    jsonResponse(res, { success: false, error: 'not found' }, 404);
  });

  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const port = server.address().port;
  return {
    server,
    port,
    requests,
    close: () => new Promise((resolve) => server.close(resolve)),
  };
}

test('end-to-end scan with mock Firecrawl writes lead, obsidian files and dedupes', async () => {
  const tempRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'leadforge-scan-'));
  const vaultPath = path.join(tempRoot, 'Vault');
  await fs.mkdir(vaultPath, { recursive: true });
  const db = new LeadStore(path.join(tempRoot, 'scan.db'));
  const mock = await createMockFirecrawl();
  const origin = `http://127.0.0.1:${mock.port}`;
  const config = {
    root: ROOT,
    vaultPath,
    vaultFolder: 'LeadForge',
    firecrawlUrl: origin,
    requestTimeoutMs: 8000,
    concurrency: 2,
    pageDelayMs: 0,
  };
  const client = new FirecrawlClient(config);

  try {
    const scan = db.createScan({
      mode: 'urls',
      query: 'diş kliniği',
      location: 'Kadıköy',
      urls: [origin],
      limit: 5,
      maxPages: 1,
      skipKnown: true,
      skipDirectories: true,
    });

    await runScan({ config, db, client, scanId: scan.id });

    const finished = db.getScan(scan.id);
    assert.equal(finished.status, 'done', finished.error || '');
    assert.equal(finished.stats.discovered, 1);
    assert.equal(finished.stats.leads, 1);
    assert.equal(finished.stats.new, 1);
    assert.equal(finished.stats.failed, 0);

    const list = db.listLeads({ limit: 10 });
    assert.equal(list.total, 1);
    const lead = list.items[0];
    assert.equal(lead.domain, '127.0.0.1');
    assert.equal(lead.name, 'Mock Klinik');
    assert.equal(lead.email, 'info@mockklinik.com');
    assert.equal(lead.phone, '+90 532 123 45 67');
    assert.equal(lead.city, 'Kadıköy');
    assert.equal(lead.sector, 'diş kliniği');
    assert.equal(lead.socials.instagram, 'https://instagram.com/mockklinik');
    assert.ok(lead.score >= 90, `score ${lead.score}`);
    assert.equal(lead.scoreBreakdown.length, 8);
    assert.equal(lead.scoreBreakdown.find((item) => item.key === 'email').earned, 30);
    assert.ok(Array.isArray(lead.opportunities));
    assert.ok(lead.obsidianPath);

    await fs.access(path.join(vaultPath, lead.obsidianPath));
    await fs.access(path.join(vaultPath, 'LeadForge/Index.md'));
    await fs.access(path.join(vaultPath, 'LeadForge/LeadForge.canvas'));

    const logs = db.getScanLogs(scan.id, 200);
    assert.ok(logs.length > 0);
    assert.ok(logs.some((log) => log.message.includes('Mock Klinik')));

    db.updateLead(lead.id, { notes: 'Telefonla aranacak', status: 'contacted' });

    const secondScan = db.createScan({
      mode: 'urls',
      query: 'diş kliniği',
      location: 'Kadıköy',
      urls: [origin],
      limit: 5,
      maxPages: 1,
      skipKnown: true,
      skipDirectories: true,
    });
    await runScan({ config, db, client, scanId: secondScan.id });

    const secondFinished = db.getScan(secondScan.id);
    assert.equal(secondFinished.status, 'done');
    assert.equal(secondFinished.stats.skipped, 1);
    assert.equal(secondFinished.stats.leads, 0);

    const preserved = db.getLead(lead.id);
    assert.equal(preserved.notes, 'Telefonla aranacak');
    assert.equal(preserved.status, 'contacted');
    assert.equal(db.listLeads({ limit: 10 }).total, 1);
  } finally {
    db.close();
    await mock.close();
    await fs.rm(tempRoot, { recursive: true, force: true });
  }
});
