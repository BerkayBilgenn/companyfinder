import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

export const ROOT = path.resolve(__dirname, '..');

function loadDotEnv() {
  const envPath = path.join(ROOT, '.env');
  if (!fs.existsSync(envPath)) return;
  const text = fs.readFileSync(envPath, 'utf8');
  for (const rawLine of text.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#')) continue;
    const eq = line.indexOf('=');
    if (eq === -1) continue;
    const key = line.slice(0, eq).trim();
    let value = line.slice(eq + 1).trim();
    if (!key) continue;
    if (
      (value.startsWith('"') && value.endsWith('"')) ||
      (value.startsWith("'") && value.endsWith("'"))
    ) {
      value = value.slice(1, -1);
    }
    if (process.env[key] === undefined) process.env[key] = value;
  }
}

export function detectObsidianVault() {
  const candidates = [
    path.join(os.homedir(), 'Library', 'Application Support', 'obsidian', 'obsidian.json'),
    path.join(os.homedir(), '.config', 'obsidian', 'obsidian.json'),
  ];
  for (const file of candidates) {
    try {
      const data = JSON.parse(fs.readFileSync(file, 'utf8'));
      const vaults = Object.values(data.vaults || {});
      const open = vaults.find((vault) => vault && vault.open && vault.path);
      const chosen = open || vaults.find((vault) => vault && vault.path);
      if (chosen?.path) return chosen.path;
    } catch {
      // try next location
    }
  }
  return '';
}

export function createConfig(overrides = {}) {
  loadDotEnv();

  const dataDir = overrides.dataDir || process.env.LEADFORGE_DATA_DIR || path.join(ROOT, 'data');
  const vaultPath =
    overrides.vaultPath ||
    process.env.LEADFORGE_VAULT ||
    detectObsidianVault();

  return {
    root: ROOT,
    publicDir: path.join(ROOT, 'public'),
    dataDir,
    dbPath: overrides.dbPath || process.env.LEADFORGE_DB || path.join(dataDir, 'leadforge.db'),
    host: overrides.host || '127.0.0.1',
    port: Number(overrides.port || process.env.LEADFORGE_PORT || 4400),
    firecrawlUrl: (overrides.firecrawlUrl || process.env.FIRECRAWL_URL || 'http://127.0.0.1:3002').replace(/\/+$/, ''),
    vaultPath,
    vaultFolder: overrides.vaultFolder || 'LeadForge',
    requestTimeoutMs: Number(overrides.requestTimeoutMs || 45000),
    concurrency: Number(overrides.concurrency || 2),
    defaultLimit: Number(overrides.defaultLimit || 10),
    maxLimit: Number(overrides.maxLimit || 50),
    defaultMaxPages: Number(overrides.defaultMaxPages || 2),
    maxMaxPages: Number(overrides.maxMaxPages || 5),
    pageDelayMs: Number(overrides.pageDelayMs || 500),
    userAgent: 'LeadForge/1.0 (local lead research)',
  };
}

export async function ensureDataDir(config) {
  await fs.promises.mkdir(config.dataDir, { recursive: true });
}
