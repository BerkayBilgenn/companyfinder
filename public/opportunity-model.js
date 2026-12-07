import { foldName } from './city-coords.js';

export const SIGNALS = [
  { id: 'form', stored: 'İletişim formu yok', label: 'İletişim formu bulunamadı', short: 'İletişim formu' },
  { id: 'mobile', stored: 'Mobil viewport yok', label: 'Mobil viewport etiketi yok', short: 'Mobil viewport' },
  { id: 'legacy', stored: 'Eski altyapı (jQuery)', label: 'Eski altyapı tespit edildi', short: 'Eski altyapı' },
  { id: 'social', stored: 'Sosyal hesap yok', label: 'Sosyal hesap bulunamadı', short: 'Sosyal hesap' },
];

const turkish = new Intl.Collator('tr-TR');
const known = SIGNALS.map((item) => ({ ...item, key: foldName(item.stored) }));

export function opportunitySectors(leads) {
  const sectors = new Map();
  for (const lead of leads) {
    if (lead.status === 'rejected' || !lead.sector?.trim()) continue;
    const name = lead.sector.trim();
    const key = foldName(name) || name;
    if (!sectors.has(key)) sectors.set(key, { key, label: name.charAt(0).toLocaleUpperCase('tr-TR') + name.slice(1) });
  }
  return [...sectors.values()].sort((a, b) => turkish.compare(a.label, b.label));
}

function hasContact(lead) {
  return Boolean(String(lead.email || '').trim() || String(lead.phone || '').trim());
}

export function opportunitySnapshot(leads, { sector = '', signal = '', contactOnly = false } = {}) {
  const scope = leads.filter((lead) => lead.status !== 'rejected' && (!sector || (foldName(lead.sector) || lead.sector?.trim()) === sector) && (!contactOnly || hasContact(lead)));
  const candidates = scope.flatMap((lead) => {
    const recorded = new Set((Array.isArray(lead.opportunities) ? lead.opportunities : []).map(foldName));
    const signs = known.filter((entry) => recorded.has(entry.key));
    if (!signs.length) return [];
    const reachable = hasContact(lead);
    return [{ ...lead, signs, reachable }];
  });

  const queue = candidates
    .filter((lead) => (!signal || lead.signs.some((entry) => entry.id === signal)))
    .sort((a, b) => Number(b.reachable) - Number(a.reachable)
      || (Number(b.score) || 0) - (Number(a.score) || 0)
      || turkish.compare(a.name || a.domain || '', b.name || b.domain || '')
      || String(a.id).localeCompare(String(b.id)));

  return {
    total: scope.length,
    opportunities: candidates.length,
    reachable: candidates.filter((lead) => lead.reachable).length,
    signals: SIGNALS.map((entry) => ({
      ...entry,
      count: candidates.filter((lead) => lead.signs.some(({ id }) => id === entry.id)).length,
    })),
    queue,
  };
}
