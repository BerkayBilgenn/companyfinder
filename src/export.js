const CSV_COLUMNS = [
  ['name', 'İşletme'],
  ['domain', 'Domain'],
  ['website', 'Website'],
  ['email', 'E-posta'],
  ['emails', 'Tüm e-postalar'],
  ['phone', 'Telefon'],
  ['phones', 'Tüm telefonlar'],
  ['address', 'Adres'],
  ['city', 'Şehir'],
  ['sector', 'Sektör'],
  ['country', 'Ülke'],
  ['status', 'Durum'],
  ['score', 'Skor'],
  ['instagram', 'Instagram'],
  ['facebook', 'Facebook'],
  ['linkedin', 'LinkedIn'],
  ['x', 'X'],
  ['youtube', 'YouTube'],
  ['tiktok', 'TikTok'],
  ['description', 'Açıklama'],
  ['tags', 'Etiketler'],
  ['notes', 'Notlar'],
  ['first_seen_at', 'İlk görülme'],
  ['last_seen_at', 'Son görülme'],
  ['sources', 'Kaynaklar'],
];

function csvCell(value) {
  const text = Array.isArray(value) ? value.join('; ') : String(value ?? '');
  if (/[",\r\n]/.test(text)) {
    return `"${text.replace(/"/g, '""')}"`;
  }
  return text;
}

function leadValue(lead, key) {
  if (key === 'instagram' || key === 'facebook' || key === 'linkedin' || key === 'x' || key === 'youtube' || key === 'tiktok') {
    return lead.socials?.[key] || '';
  }
  if (key === 'sources') {
    return (lead.sources || []).map((source) => [source.query, source.url, source.at].filter(Boolean).join(' ')).join(' | ');
  }
  if (key === 'tags') return lead.tags || [];
  if (key === 'emails') return lead.emails || [];
  if (key === 'phones') return lead.phones || [];
  return lead[key] ?? '';
}

export function toCsv(leads = []) {
  const header = CSV_COLUMNS.map(([, label]) => csvCell(label)).join(',');
  const rows = leads.map((lead) => (
    CSV_COLUMNS.map(([key]) => csvCell(leadValue(lead, key))).join(',')
  ));
  return `${header}\r\n${rows.join('\r\n')}\r\n`;
}

export function toJson(leads = []) {
  return `${JSON.stringify(leads, null, 2)}\n`;
}

export function exportFilename(prefix, extension) {
  const date = new Date().toISOString().slice(0, 10);
  return `${prefix}-${date}.${extension}`;
}
