const EMAIL_RE = /[a-z0-9.!#$%&'*+/=?^_`{|}~-]+@[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)+/gi;
const PHONE_RE = /(\+?\d[ \t().-]{7,}\d)/g;

const BUSINESS_TYPE_RE = /localbusiness|organization|store|restaurant|medicalbusiness|dentist|beautysalon|healthandbeautybusiness|realestateagent|professionalservice|legalservice|financialservice|homeandconstructionbusiness|autodealer|hotel|lodgingbusiness|educationalorganization|veterinarycare|daycare/i;
const NON_BUSINESS_TYPE_RE = /website|breadcrumblist|person|postaladdress|geocoordinates|openinghoursspecification|searchaction|entrypoint|itemlist|listitem/i;

const BAD_EMAIL_DOMAINS = new Set([
  'example.com', 'domain.com', 'email.com', 'yourdomain.com', 'site.com', 'company.com',
  'test.com', 'localhost', 'sentry.io', 'sentry-next.wixpress.com', 'wixpress.com',
]);
const BAD_EMAIL_LOCALS = new Set([
  'noreply', 'no-reply', 'donotreply', 'do-not-reply', 'mailer-daemon', 'postmaster',
  'sentry', 'wordpress', 'admin',
]);
const PRIORITY_EMAIL_LOCALS = ['info', 'contact', 'hello', 'sales', 'destek', 'iletisim', 'randevu', 'appointment', 'office', 'team'];

const SOCIAL_HOSTS = {
  'instagram.com': 'instagram',
  'facebook.com': 'facebook',
  'fb.com': 'facebook',
  'linkedin.com': 'linkedin',
  'twitter.com': 'x',
  'x.com': 'x',
  'youtube.com': 'youtube',
  'youtu.be': 'youtube',
  'tiktok.com': 'tiktok',
  'pinterest.com': 'pinterest',
};

const SOCIAL_SKIP_PATHS = [
  /^\/share/i, /^\/sharer/i, /^\/intent/i, /^\/login/i, /^\/signup/i, /^\/help/i,
  /^\/policies/i, /^\/privacy/i, /^\/terms/i, /^\/hashtag/i, /^\/explore/i,
  /^\/search/i, /^\/accounts/i, /^\/embed/i, /^\/plugins/i, /^\/dialog/i,
  /^\/watch/i, /^\/playlist/i, /^\/results/i, /^\/p\//i, /^\/reel\//i,
  /^\/video\//i, /^\/sharing/i, /^\/shareArticle/i,
];

export function decodeHtmlEntities(value) {
  return String(value || '')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/&#(\d+);/g, (_, code) => {
      try { return String.fromCodePoint(Number(code)); } catch { return ''; }
    })
    .replace(/&#x([0-9a-f]+);/gi, (_, code) => {
      try { return String.fromCodePoint(parseInt(code, 16)); } catch { return ''; }
    });
}

export function sanitizeText(value) {
  let text = decodeHtmlEntities(value);
  text = text.replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, ' ');
  text = text.replace(/<style\b[^>]*>[\s\S]*?<\/style>/gi, ' ');
  text = text.replace(/<[^>]+>/g, ' ');
  text = text.replace(/!\[[^\]]*\]\([^)]*\)/g, ' ');
  text = text.replace(/\[([^\]]*)\]\([^)]*\)/g, '$1');
  text = text.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, ' ');
  return text.replace(/\s+/g, ' ').trim();
}

function getMetaTags(rawHtml) {
  const tags = String(rawHtml || '').match(/<meta\b[^>]*>/gi) || [];
  return tags.map((tag) => {
    const attrs = {};
    const re = /([a-zA-Z_:][-a-zA-Z0-9_:.]*)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+))/g;
    let match;
    while ((match = re.exec(tag))) {
      attrs[match[1].toLowerCase()] = decodeHtmlEntities(match[2] ?? match[3] ?? match[4] ?? '');
    }
    return attrs;
  });
}

function getMetaContent(rawHtml, keys) {
  const tags = getMetaTags(rawHtml);
  const wanted = keys.map((key) => key.toLowerCase());
  for (const key of wanted) {
    const found = tags.find((tag) => (tag.name || '').toLowerCase() === key || (tag.property || '').toLowerCase() === key);
    if (found?.content) return found.content;
  }
  return '';
}

function getTitleTag(rawHtml) {
  const match = String(rawHtml || '').match(/<title[^>]*>([\s\S]*?)<\/title>/i);
  return match ? sanitizeText(match[1]) : '';
}

function getHtmlLang(rawHtml) {
  const match = String(rawHtml || '').match(/<html\b[^>]*\blang\s*=\s*["']([^"']+)["']/i);
  return match ? match[1] : '';
}

function walkJsonLd(node, out) {
  if (!node) return;
  if (Array.isArray(node)) {
    for (const item of node) walkJsonLd(item, out);
    return;
  }
  if (typeof node !== 'object') return;
  if (node['@type']) out.push(node);
  if (node['@graph']) walkJsonLd(node['@graph'], out);
}

export function extractJsonLd(rawHtml) {
  const out = [];
  const re = /<script\b[^>]*type\s*=\s*["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi;
  let match;
  while ((match = re.exec(String(rawHtml || '')))) {
    let text = match[1].replace(/<!--|-->/g, '').trim();
    if (!text) continue;
    try {
      walkJsonLd(JSON.parse(text), out);
    } catch {
      // Broken JSON-LD is common; ignore this block.
    }
  }
  const seen = new Set();
  return out.filter((node) => {
    const key = JSON.stringify(node);
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

export function pickBusinessNode(nodes = []) {
  let best = null;
  let bestScore = 0;
  for (const node of nodes) {
    const types = Array.isArray(node['@type']) ? node['@type'] : [node['@type']];
    const typeText = types.filter(Boolean).join(' ');
    let score = 0;
    if (BUSINESS_TYPE_RE.test(typeText)) score += 4;
    if (NON_BUSINESS_TYPE_RE.test(typeText)) score -= 4;
    if (node.name) score += 2;
    if (node.telephone) score += 2;
    if (node.email) score += 1;
    if (node.address) score += 2;
    if (node.url) score += 1;
    if (node.sameAs) score += 1;
    if (score > bestScore) {
      best = node;
      bestScore = score;
    }
  }
  return best;
}

function emailScore(email, domain) {
  const [local, host] = email.split('@');
  let score = 0;
  if (PRIORITY_EMAIL_LOCALS.some((prefix) => local === prefix || local.startsWith(`${prefix}.`) || local.startsWith(`${prefix}-`))) score += 5;
  if (host === domain || host.endsWith(`.${domain}`) || domain.endsWith(`.${host}`)) score += 3;
  if (local.length <= 20) score += 1;
  return score;
}

function isBadEmail(email) {
  const lower = email.toLowerCase();
  const [local, host] = lower.split('@');
  if (!local || !host) return true;
  if (lower.length > 254 || lower.includes('..')) return true;
  if (BAD_EMAIL_DOMAINS.has(host)) return true;
  if (BAD_EMAIL_LOCALS.has(local)) return true;
  if (/\.(png|jpe?g|gif|webp|svg|css|js|woff2?|ttf|eot|ico|avif|mp4|pdf|webp)$/i.test(lower)) return true;
  if (/@(?:2x|3x)\./i.test(lower)) return true;
  return false;
}

export function extractEmails(text, links = [], domain = '') {
  const raw = new Set();
  for (const link of links || []) {
    if (typeof link !== 'string' || !/^mailto:/i.test(link)) continue;
    let email = link.replace(/^mailto:/i, '').split('?')[0].trim();
    try { email = decodeURIComponent(email); } catch { /* keep */ }
    if (email) raw.add(email);
  }

  const deobfuscated = String(text || '')
    .replace(/\s*[\[(]\s*at\s*[\])]\s*/gi, '@')
    .replace(/\s*[\[(]\s*dot\s*[\])]\s*/gi, '.');
  const matches = deobfuscated.match(EMAIL_RE) || [];
  for (const email of matches) raw.add(email);

  const cleaned = [...raw]
    .map((email) => email.trim().replace(/^[.,;:]+|[.,;:]+$/g, '').toLowerCase())
    .filter((email) => email.includes('@') && !isBadEmail(email));

  const unique = [...new Set(cleaned)];
  unique.sort((a, b) => emailScore(b, domain) - emailScore(a, domain) || a.length - b.length);
  return unique.slice(0, 5);
}

function normalizePhone(rawDigits) {
  let digits = String(rawDigits || '').replace(/\D/g, '');
  if (!digits) return null;
  if (digits.startsWith('00')) digits = digits.slice(2);
  if (digits.startsWith('90') && digits.length === 12) digits = digits.slice(2);
  if (digits.startsWith('0') && digits.length === 11) digits = digits.slice(1);
  if (digits.startsWith('444') && digits.length === 7) {
    return `444 ${digits.slice(3, 4)} ${digits.slice(4)}`;
  }
  if (digits.length === 10) {
    return `+90 ${digits.slice(0, 3)} ${digits.slice(3, 6)} ${digits.slice(6, 8)} ${digits.slice(8, 10)}`;
  }
  if (digits.length >= 11 && digits.length <= 15) return `+${digits}`;
  return null;
}

export function extractPhones(text, links = []) {
  const candidates = [];
  const add = (raw, score) => {
    const formatted = normalizePhone(raw);
    if (formatted) candidates.push({ formatted, score });
  };

  for (const link of links || []) {
    if (typeof link !== 'string' || !/^tel:/i.test(link)) continue;
    let value = link.replace(/^tel:/i, '').split('?')[0];
    try { value = decodeURIComponent(value); } catch { /* keep */ }
    add(value, 10);
  }

  const source = String(text || '');
  PHONE_RE.lastIndex = 0;
  let match;
  while ((match = PHONE_RE.exec(source))) {
    const raw = match[1];
    const digits = raw.replace(/\D/g, '');
    if (digits.length < 7 || digits.length > 15) continue;
    const context = source.slice(Math.max(0, match.index - 60), match.index + raw.length + 60);
    const negative = /(fiyat|₺|\btl\b|%|tarih|saat|sipariş|vergi|iban|\btc\b|kimlik|posta kodu|no[:\s])/i.test(context);
    const positive = /(tel|telefon|phone|gsm|mobil|whatsapp|\bara\b|call|iletişim|contact|randevu|appointment|faks|fax)/i.test(context);
    let score = 0;
    if (/^\+/.test(raw) || /^\(/.test(raw)) score += 4;
    if (/^0\d{3}/.test(raw.replace(/\s/g, '')) || /^90/.test(raw.replace(/\D/g, ''))) score += 3;
    if (positive) score += 5;
    if (negative) score -= 8;
    if (digits.length === 10) score += 2;
    if (score >= 5) add(raw, score);
  }

  const seen = new Set();
  return candidates
    .sort((a, b) => b.score - a.score)
    .filter((item) => {
      if (seen.has(item.formatted)) return false;
      seen.add(item.formatted);
      return true;
    })
    .slice(0, 5)
    .map((item) => item.formatted);
}

function normalizeSocialUrl(raw) {
  if (!raw) return null;
  let value = String(raw).trim();
  if (value.startsWith('//')) value = `https:${value}`;
  if (!/^https?:\/\//i.test(value)) return null;
  let url;
  try { url = new URL(value); } catch { return null; }
  const host = url.hostname.toLowerCase().replace(/^www\./, '');
  const platform = SOCIAL_HOSTS[host];
  if (!platform) return null;
  const pathname = url.pathname.replace(/\/+$/, '');
  if (!pathname || pathname === '/') return null;
  if (SOCIAL_SKIP_PATHS.some((re) => re.test(pathname))) return null;
  if (host === 'facebook.com' && pathname === '/profile.php') {
    const id = url.searchParams.get('id');
    if (id) return `https://facebook.com/profile.php?id=${id}`;
  }
  return `https://${host}${pathname}`;
}

export function extractSocials(links = [], text = '') {
  const socials = {};
  const add = (raw) => {
    const normalized = normalizeSocialUrl(raw);
    if (!normalized) return;
    let host;
    try { host = new URL(normalized).hostname.replace(/^www\./, ''); } catch { return; }
    const platform = SOCIAL_HOSTS[host];
    if (platform && !socials[platform]) socials[platform] = normalized;
  };
  for (const link of links || []) add(link);

  const urlRe = /https?:\/\/(?:www\.)?(?:instagram|facebook|linkedin|twitter|x|youtube|youtu|tiktok|pinterest)\.com\/[^\s)"'<>]+/gi;
  for (const match of String(text || '').match(urlRe) || []) add(match);
  return socials;
}

function addressFromJsonLd(node) {
  const address = node?.address;
  if (!address) return '';
  if (typeof address === 'string') return sanitizeText(address);
  const parts = [
    address.streetAddress,
    address.addressLocality,
    address.addressRegion,
    address.postalCode,
    typeof address.addressCountry === 'string' ? address.addressCountry : address.addressCountry?.name,
  ].filter(Boolean).map((part) => sanitizeText(part));
  return parts.join(', ');
}

function localityFromJsonLd(node) {
  const address = node?.address;
  if (!address || typeof address === 'string') return '';
  return sanitizeText(address.addressLocality || '');
}

function countryFromJsonLd(node) {
  const address = node?.address;
  if (!address || typeof address === 'string') return '';
  if (typeof address.addressCountry === 'string') return sanitizeText(address.addressCountry);
  return sanitizeText(address.addressCountry?.name || '');
}

export function extractAddress(text, businessNode = null) {
  const jsonLdAddress = addressFromJsonLd(businessNode);
  if (jsonLdAddress) return jsonLdAddress.slice(0, 240);

  const lines = String(text || '')
    .split(/\n+/)
    .map((line) => sanitizeText(line))
    .filter((line) => line.length >= 12 && line.length <= 240);
  const hints = [
    /mah\.?/i, /mahallesi/i, /cad\.?/i, /caddesi/i, /sok\.?/i, /sokak/i,
    /bulvar/i, /blv\.?/i, /no[:\s]/i, /apt\.?/i, /kat[:\s]/i, /daire/i,
    /posta kodu/i, /\b\d{5}\b/,
  ];
  const negative = [/gizlilik/i, /kvkk/i, /çerez/i, /copyright/i, /©/i, /telif/i, /harita/i, /yol tarifi/i];
  for (const line of lines) {
    const hits = hints.filter((re) => re.test(line)).length;
    if (hits >= 2 && !negative.some((re) => re.test(line))) return line.slice(0, 240);
  }
  return '';
}

export function detectTech(rawHtml, pageUrl = '') {
  const html = String(rawHtml || '');
  const lower = html.toLowerCase();
  let cms = 'custom';
  if (/cdn\.shopify|shopify\.com|shopify/.test(lower)) cms = 'Shopify';
  else if (/wp-content|wp-includes/.test(lower)) cms = 'WordPress';
  else if (/wixstatic|wix\.com/.test(lower)) cms = 'Wix';
  else if (/squarespace/.test(lower)) cms = 'Squarespace';
  else if (/webflow/.test(lower)) cms = 'Webflow';
  else if (/__next_data__/.test(lower)) cms = 'Next.js';
  else if (/data-reactroot|react/.test(lower)) cms = 'React';
  else if (/jquery/.test(lower)) cms = 'jQuery';
  else if (/bootstrap/.test(lower)) cms = 'Bootstrap';

  return {
    cms,
    hasViewport: /<meta\b[^>]*name\s*=\s*["']viewport["']/i.test(html),
    hasContactForm: /<form\b[\s\S]{0,4000}(type\s*=\s*["']email["']|name\s*=\s*["'][^"']*(email|mail|message|mesaj|contact|iletisim))/i.test(html)
      || (/<form\b/i.test(html) && /<textarea\b/i.test(html)),
    hasHttps: String(pageUrl || '').startsWith('https://'),
  };
}

function domainName(domain) {
  const base = String(domain || '').split('.')[0].replace(/[-_]+/g, ' ').trim();
  if (!base) return domain || '';
  return base.replace(/\b\w/g, (char) => char.toUpperCase());
}

function firstH1(markdown) {
  const match = String(markdown || '').match(/^#\s+(.+)$/m);
  return match ? match[1] : '';
}

export function parseFrontmatter(markdown) {
  const match = String(markdown || '').match(/^---\s*\r?\n([\s\S]*?)\r?\n---\s*(?:\r?\n|$)/);
  if (!match) return {};
  const out = {};
  for (const line of match[1].split(/\r?\n/)) {
    const item = line.match(/^([A-Za-z0-9_-]+):\s*(.*)$/);
    if (!item) continue;
    let value = item[2].trim();
    if (
      (value.startsWith('"') && value.endsWith('"')) ||
      (value.startsWith("'") && value.endsWith("'"))
    ) {
      value = value.slice(1, -1);
    }
    out[item[1].toLowerCase()] = value;
  }
  return out;
}

const GENERIC_NAMES = /^(ana sayfa|anasayfa|home|homepage|welcome|hoş geldiniz|hoşgeldiniz|iletişim|contact|contact us|bize ulaşın|hakkımızda|about|about us|menu|menü|blog|default|untitled|sayfa|page|gizlilik|privacy)$/;

function foldTurkish(value) {
  return String(value || '').toLocaleLowerCase('tr-TR').replace(/\s+/g, ' ').trim();
}

function isNoiseName(name) {
  const text = String(name || '').trim();
  if (text.length < 2) return true;
  if (/^[+\d\s().-]{7,}$/.test(text)) return true;
  if (/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(text)) return true;
  if (/^(https?:\/\/|www\.)/i.test(text)) return true;
  if (/^[a-z0-9-]+\.(?:com|net|org|tr|io|co|dev|app|de|uk|fr|nl|es|it)(?:\/|$)/i.test(text)) return true;
  return GENERIC_NAMES.test(foldTurkish(text));
}

export function extractName(rawHtml, markdown, metadata = {}, businessNode = null, domain = '') {
  const frontmatter = parseFrontmatter(markdown);
  const candidates = [
    businessNode?.name,
    getMetaContent(rawHtml, ['og:site_name', 'application-name', 'apple-mobile-web-app-title']),
    metadata?.title,
    getTitleTag(rawHtml),
    frontmatter.title,
    firstH1(markdown),
  ].map((value) => sanitizeText(value)).filter(Boolean);

  for (let name of candidates) {
    name = name.replace(/\s*[|•·]\s*/g, ' | ');
    const parts = name.split(/\s*[|–—]\s*|\s+-\s+/).map((part) => part.trim()).filter(Boolean);
    if (parts.length > 1) {
      const generic = /^(ana sayfa|anasayfa|home|welcome|hoş geldiniz|resmi site|official site|official website)$/;
      name = parts.find((part) => !generic.test(foldTurkish(part)) && part.length >= 2) || parts[0];
    }
    name = name
      .replace(/^(ana sayfa|anasayfa|home)\s*[-–—]\s*/i, '')
      .replace(/\s*[-–—]\s*(ana sayfa|anasayfa|home)$/i, '')
      .replace(/\s*(resmi web sitesi|resmi sitesi|official website|official site|web sitesi)$/i, '')
      .trim();
    if (!isNoiseName(name)) {
      return name.slice(0, 120);
    }
  }
  return domainName(domain);
}

export function extractDescription(rawHtml, markdown, metadata = {}, businessNode = null) {
  const frontmatter = parseFrontmatter(markdown);
  const direct = [
    getMetaContent(rawHtml, ['description', 'og:description', 'twitter:description']),
    businessNode?.description,
    metadata?.description,
    frontmatter.description,
  ].map((value) => sanitizeText(value)).find((value) => value.length >= 20);
  if (direct) return direct.slice(0, 240);

  const paragraphs = String(markdown || '').split(/\n{2,}/).map((part) => sanitizeText(part));
  for (const paragraph of paragraphs) {
    if (paragraph.length < 40 || paragraph.length > 320) continue;
    if (/^#|^\||^[-*]\s|^(çerez|cookie|gizlilik|kvkk)/i.test(paragraph)) continue;
    return paragraph.slice(0, 240);
  }
  return '';
}

export function extractLanguage(rawHtml, text = '', metadata = {}) {
  const raw = getHtmlLang(rawHtml) || metadata?.language || getMetaContent(rawHtml, ['content-language', 'language']);
  if (raw) {
    const code = String(raw).toLowerCase().split(/[-_]/)[0];
    if (code) return code;
  }
  return /[çğıöşü]/i.test(String(text || '')) ? 'tr' : '';
}

export function extractLead({ pages = [], candidate, query = '', location = '' }) {
  const home = pages[0] || {};
  const allText = pages.map((page) => page.markdown || '').join('\n\n');
  const allLinks = pages.flatMap((page) => page.links || []);
  const jsonLdNodes = pages.flatMap((page) => extractJsonLd(page.rawHtml));
  const business = pickBusinessNode(jsonLdNodes);
  const sameAs = Array.isArray(business?.sameAs)
    ? business.sameAs
    : (business?.sameAs ? [business.sameAs] : []);

  const jsonLdEmails = Array.isArray(business?.email)
    ? business.email
    : (business?.email ? [business.email] : []);
  const jsonLdPhones = Array.isArray(business?.telephone)
    ? business.telephone
    : (business?.telephone ? [business.telephone] : []);
  const contactLinks = [
    ...allLinks,
    ...jsonLdEmails.map((email) => `mailto:${String(email).replace(/^mailto:/i, '')}`),
    ...jsonLdPhones.map((phone) => `tel:${String(phone).replace(/^tel:/i, '')}`),
  ];

  const emails = extractEmails(allText, contactLinks, candidate?.domain || '');
  const phones = extractPhones(allText, contactLinks);
  const socials = extractSocials([...allLinks, ...sameAs], allText);
  const tech = detectTech(home.rawHtml, candidate?.url || '');
  const city = sanitizeText(location || localityFromJsonLd(business));
  const country = countryFromJsonLd(business);

  return {
    domain: candidate?.domain || '',
    name: extractName(home.rawHtml, home.markdown, home.metadata, business, candidate?.domain),
    sector: sanitizeText(query),
    city,
    country,
    website: candidate?.origin || '',
    email: emails[0] || '',
    emails,
    phone: phones[0] || '',
    phones,
    address: extractAddress(allText, business),
    socials,
    description: extractDescription(home.rawHtml, home.markdown, home.metadata, business),
    language: extractLanguage(home.rawHtml, allText, home.metadata),
    tech,
    sourceQuery: query,
  };
}
