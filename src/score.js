export function scoreLead(lead) {
  const checks = [
    { key: 'email', label: 'E-posta', points: 30, ok: Boolean(lead.email) },
    { key: 'phone', label: 'Telefon', points: 20, ok: Boolean(lead.phone) },
    { key: 'address', label: 'Adres', points: 15, ok: Boolean(lead.address) },
    { key: 'social', label: 'Sosyal profil', points: 10, ok: Object.keys(lead.socials || {}).length > 0 },
    { key: 'contactForm', label: 'İletişim formu', points: 10, ok: Boolean(lead.tech?.hasContactForm) },
    { key: 'https', label: 'HTTPS', points: 5, ok: String(lead.website || '').startsWith('https://') },
    { key: 'description', label: 'Açıklama', points: 5, ok: Boolean(lead.description) },
    { key: 'multiChannel', label: 'Çoklu kanal', points: 5, ok: Boolean(lead.email && lead.phone) },
  ];

  const score = checks.reduce((total, check) => total + (check.ok ? check.points : 0), 0);
  const opportunities = [];
  if (!lead.email) opportunities.push('E-posta yok');
  if (!lead.phone) opportunities.push('Telefon yok');
  if (!lead.address) opportunities.push('Adres yok');
  if (!lead.tech?.hasContactForm) opportunities.push('İletişim formu yok');
  if (lead.tech?.hasViewport === false) opportunities.push('Mobil viewport yok');
  if (lead.tech?.cms === 'jQuery') opportunities.push('Eski altyapı (jQuery)');
  if (!Object.keys(lead.socials || {}).length) opportunities.push('Sosyal hesap yok');

  return {
    score,
    breakdown: checks.map((check) => ({
      key: check.key,
      label: check.label,
      points: check.points,
      earned: check.ok ? check.points : 0,
      ok: check.ok,
    })),
    opportunities,
  };
}
