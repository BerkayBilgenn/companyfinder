#!/usr/bin/env bash
set -euo pipefail

cd "$(dirname "$0")/.."

echo ""
echo "  LeadForge kurulum"
echo "  -----------------"

if ! command -v node >/dev/null 2>&1; then
  echo "HATA: Node.js bulunamadı. Node.js 24 kur." >&2
  exit 1
fi

node -e '
try {
  require("node:sqlite");
} catch {
  console.error(`HATA: node:sqlite kullanılamıyor. Node.js 24 önerilir. Mevcut sürüm: ${process.versions.node}`);
  process.exit(1);
}
'

if [[ "$(uname -s)" == "Darwin" ]]; then
  if ! xcode-select -p >/dev/null 2>&1; then
    echo "HATA: Xcode Command Line Tools yok. Şunu çalıştır: xcode-select --install" >&2
    exit 1
  fi
  if [[ ! -d "/Applications/Google Chrome.app" && ! -d "/Applications/Chromium.app" ]]; then
    echo "UYARI: Chrome/Chromium bulunamadı. JS ağırlıklı siteler için Chrome önerilir." >&2
  fi
fi

if [[ ! -f .env ]]; then
  cp .env.example .env
  echo "  .env oluşturuldu"
fi

mkdir -p data

if ! command -v cargo >/dev/null 2>&1; then
  if [[ ! -x "$HOME/.cargo/bin/cargo" ]]; then
    echo "  Rust kuruluyor (tek seferlik)..."
    curl --proto '=https' --tlsv1.2 -sSf https://sh.rustup.rs | sh -s -- -y --profile minimal
  fi
  # shellcheck disable=SC1091
  source "$HOME/.cargo/env"
fi

if ! command -v firecrawl-local >/dev/null 2>&1 && [[ ! -x "$HOME/.cargo/bin/firecrawl-local" ]]; then
  echo "  Firecrawl Local derleniyor (birkaç dakika sürebilir)..."
  cargo install firecrawl-local --locked
fi

node scripts/init-db.js

VAULT_PATH="$(node --input-type=module -e "import { createConfig } from './src/config.js'; console.log(createConfig().vaultPath)")"

echo ""
echo "  Kurulum tamam."
echo "  Vault: ${VAULT_PATH:-seçilmedi (isteğe bağlı)}"
echo "  Başlatmak için: npm start"
echo "  Dashboard: http://127.0.0.1:4400"
echo ""
