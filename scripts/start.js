import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createConfig } from '../src/config.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

function findFirecrawl() {
  const candidates = [
    process.env.FIRECRAWL_LOCAL_BIN,
    path.join(os.homedir(), '.cargo', 'bin', 'firecrawl-local'),
    '/opt/homebrew/bin/firecrawl-local',
    '/usr/local/bin/firecrawl-local',
  ].filter(Boolean);
  for (const candidate of candidates) {
    try {
      fs.accessSync(candidate, fs.constants.X_OK);
      return candidate;
    } catch {
      // next
    }
  }
  return null;
}

async function health(url) {
  try {
    const response = await fetch(`${url.replace(/\/+$/, '')}/health`, {
      signal: AbortSignal.timeout(1800),
    });
    return response.ok;
  } catch {
    return false;
  }
}

async function waitForHealth(url, timeoutMs = 30000) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    if (await health(url)) return true;
    await new Promise((resolve) => setTimeout(resolve, 500));
  }
  return false;
}

function prefixStream(stream, label) {
  let buffer = '';
  stream.on('data', (chunk) => {
    buffer += chunk.toString();
    const lines = buffer.split(/\r?\n/);
    buffer = lines.pop() || '';
    for (const line of lines) {
      if (line.trim()) console.log(`[${label}] ${line}`);
    }
  });
  stream.on('end', () => {
    if (buffer.trim()) console.log(`[${label}] ${buffer}`);
  });
}

async function main() {
  const config = createConfig();
  let firecrawlChild = null;

  const isUp = await health(config.firecrawlUrl);
  if (!isUp) {
    const binary = findFirecrawl();
    if (!binary) {
      console.log('');
      console.log('  UYARI: firecrawl-local bulunamadı.');
      console.log('  Kurulum için: bash scripts/setup.sh');
      console.log('  Dashboard yine de açılıyor; tarama yapılamaz.');
      console.log('');
    } else {
      let port = '3002';
      try { port = new URL(config.firecrawlUrl).port || '3002'; } catch { /* default */ }
      console.log(`  Firecrawl Local başlatılıyor (:${port})...`);
      firecrawlChild = spawn(binary, ['serve', '--port', port], {
        cwd: ROOT,
        stdio: ['ignore', 'pipe', 'pipe'],
      });
      prefixStream(firecrawlChild.stdout, 'firecrawl');
      prefixStream(firecrawlChild.stderr, 'firecrawl');
      firecrawlChild.on('error', (error) => {
        console.error(`  Firecrawl başlatılamadı: ${error.message}`);
      });
      firecrawlChild.on('exit', (code) => {
        if (code !== 0 && code !== null) console.error(`  Firecrawl kapandı (kod ${code})`);
        firecrawlChild = null;
      });
      const ready = await waitForHealth(config.firecrawlUrl);
      if (!ready) {
        console.log('  UYARI: Firecrawl 30 sn içinde hazır olmadı. Dashboard açılıyor.');
      } else {
        console.log('  Firecrawl Local hazır.');
      }
    }
  } else {
    console.log('  Firecrawl Local zaten çalışıyor.');
  }

  const server = spawn(process.execPath, [path.join(ROOT, 'src', 'server.js')], {
    cwd: ROOT,
    stdio: 'inherit',
    env: process.env,
  });

  const shutdown = (signal = 'SIGINT') => {
    if (firecrawlChild) {
      try { firecrawlChild.kill(signal); } catch { /* ignore */ }
    }
    try { server.kill(signal); } catch { /* ignore */ }
  };

  process.on('SIGINT', () => shutdown('SIGINT'));
  process.on('SIGTERM', () => shutdown('SIGTERM'));

  server.on('exit', (code) => {
    if (firecrawlChild) {
      try { firecrawlChild.kill('SIGTERM'); } catch { /* ignore */ }
    }
    process.exit(code ?? 0);
  });
}

main().catch((error) => {
  console.error('[leadforge] başlatılamadı:', error);
  process.exit(1);
});
