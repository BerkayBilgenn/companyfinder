const SKIP_DOMAINS = new Set([
  // social
  'facebook.com', 'fb.com', 'instagram.com', 'linkedin.com', 'twitter.com', 'x.com',
  'youtube.com', 'youtu.be', 'tiktok.com', 'pinterest.com', 'snapchat.com',
  'reddit.com', 'quora.com', 'medium.com', 'tumblr.com', 'threads.net',
  'wa.me', 'api.whatsapp.com', 't.me', 'telegram.me', 'linktr.ee', 'beacons.ai', 'bio.link',
  // search engines
  'google.com', 'google.com.tr', 'bing.com', 'duckduckgo.com', 'yandex.com',
  'yandex.com.tr', 'search.yahoo.com', 'yahoo.com',
  // directories / marketplaces / review
  'yelp.com', 'yelp.com.tr', 'tripadvisor.com', 'tripadvisor.com.tr', 'foursquare.com',
  'yellowpages.com', 'yellowpages.ca', 'pagesjaunes.fr', 'gelbeseiten.de',
  'cylex.com.tr', 'cylex.de', 'cylex.us.com', 'hotfrog.com', 'hotfrog.com.tr',
  'brownbook.net', 'manta.com', 'chamberofcommerce.com', 'bark.com', 'thumbtack.com',
  'armut.com', 'bulurum.com', 'firmasec.com', 'hangikredi.com',
  'sahibinden.com', 'hepsiburada.com', 'trendyol.com', 'n11.com', 'gittigidiyor.com',
  'amazon.com', 'amazon.com.tr', 'etsy.com', 'ebay.com', 'alibaba.com',
  'booking.com', 'airbnb.com', 'opentable.com', 'zomato.com', 'yemeksepeti.com',
  'getir.com', 'migros.com.tr', 'a101.com.tr', 'bim.com.tr', 'sokmarket.com.tr',
  'carrefour.com.tr', 'wikipedia.org', 'wikidata.org',
  'indeed.com', 'glassdoor.com', 'kariyer.net', 'secretcv.com', 'eleman.net',
  'trustpilot.com', 'mapquest.com', 'bbb.org', 'crunchbase.com', 'producthunt.com',
  'calendly.com', 'cal.com',
]);

const TRACKING_PARAMS = /^(utm_|fbclid$|gclid$|yclid$|mc_cid$|mc_eid$|ref$|ref_src$|source$|igshid$|si$|_ga$)/i;

export function normalizeUrl(input) {
  if (input === null || input === undefined) return null;
  let text = String(input).trim();
  if (!text) return null;
  text = text.replace(/^<|>$/g, '').replace(/[),.;]+$/g, '');
  if (/^(mailto|tel|javascript|data):/i.test(text)) return null;
  if (text.startsWith('//')) text = `https:${text}`;
  if (!/^https?:\/\//i.test(text)) text = `https://${text}`;

  let url;
  try {
    url = new URL(text);
  } catch {
    return null;
  }
  if (!['http:', 'https:'].includes(url.protocol)) return null;
  if (!url.hostname || !url.hostname.includes('.')) return null;

  url.hash = '';
  const params = new URLSearchParams(url.search);
  for (const key of [...params.keys()]) {
    if (TRACKING_PARAMS.test(key)) params.delete(key);
  }
  url.search = params.toString();

  const domain = url.hostname.toLowerCase().replace(/^www\./, '');
  const cleanUrl = url.toString().replace(/\/$/, '');
  return {
    url: cleanUrl || url.origin,
    origin: url.origin,
    domain,
    path: url.pathname,
    protocol: url.protocol,
  };
}

export function isDirectoryOrSocial(domain) {
  const clean = String(domain || '').toLowerCase().replace(/^www\./, '');
  if (!clean) return true;
  for (const skip of SKIP_DOMAINS) {
    if (clean === skip || clean.endsWith(`.${skip}`)) return true;
  }
  return false;
}

export function parseDuckDuckGoLinks(links = [], markdown = '', limit = 10) {
  const found = [];
  const add = (raw, title = '') => {
    if (!raw) return;
    let value = String(raw).trim();
    if (!value) return;
    if (value.startsWith('//')) value = `https:${value}`;
    try {
      const parsed = new URL(value, 'https://duckduckgo.com');
      if (/(^|\.)duckduckgo\.com$/i.test(parsed.hostname)) {
        const target = parsed.searchParams.get('uddg');
        if (target) {
          try {
            value = decodeURIComponent(target);
          } catch {
            value = target;
          }
        } else {
          return;
        }
      }
    } catch {
      return;
    }
    const normalized = normalizeUrl(value);
    if (normalized) found.push({ url: normalized.url, title: title || normalized.domain });
  };

  for (const link of links || []) add(link);

  const markdownLink = /\[([^\]]{1,200})\]\((https?:\/\/[^)\s]+)\)/g;
  let match;
  while ((match = markdownLink.exec(String(markdown || '')))) {
    add(match[2], match[1]);
  }

  const seen = new Set();
  return found
    .filter((item) => {
      if (seen.has(item.url)) return false;
      seen.add(item.url);
      return true;
    })
    .slice(0, Math.max(1, Number(limit) || 10));
}

async function duckDuckGoSearch(client, query, limit, log) {
  const searchUrl = `https://html.duckduckgo.com/html/?q=${encodeURIComponent(query)}`;
  log?.('info', 'DuckDuckGo fallback deneniyor...');
  const page = await client.scrape(searchUrl, {
    formats: ['links', 'markdown'],
    onlyMainContent: false,
    timeout: 30000,
  });
  const results = parseDuckDuckGoLinks(page.links, page.markdown, limit * 3);
  if (!results.length) {
    throw new Error('DuckDuckGo fallback sonuç döndürmedi');
  }
  log?.('info', `DuckDuckGo fallback: ${results.length} sonuç`);
  return results;
}

export async function discover({
  client,
  mode = 'search',
  query = '',
  location = '',
  urls = [],
  limit = 10,
  skipDirectories = true,
  log = () => {},
}) {
  const max = Math.max(1, Math.min(Number(limit) || 10, 50));
  let raw = [];

  if (mode === 'urls') {
    const list = Array.isArray(urls) ? urls : String(urls || '').split(/[\n,]+/);
    raw = list
      .map((item) => ({ url: String(item).trim(), title: '', description: '' }))
      .filter((item) => item.url);
    log('info', `${raw.length} URL verildi`);
  } else {
    const fullQuery = [query, location].filter(Boolean).join(' ').trim();
    if (!fullQuery) throw new Error('Arama sorgusu boş olamaz');
    try {
      log('info', `Arama: ${fullQuery}`);
      raw = await client.search(fullQuery, { limit: max });
      log('info', `Firecrawl search: ${raw.length} sonuç`);
    } catch (error) {
      log('warn', `Firecrawl search başarısız: ${error.message}`);
      raw = await duckDuckGoSearch(client, fullQuery, max, log);
    }
  }

  const candidates = [];
  const seenDomains = new Set();
  for (const item of raw) {
    const normalized = normalizeUrl(item.url);
    if (!normalized) continue;
    if (skipDirectories && isDirectoryOrSocial(normalized.domain)) continue;
    if (seenDomains.has(normalized.domain)) continue;
    seenDomains.add(normalized.domain);
    candidates.push({
      url: mode === 'search' ? normalized.origin : normalized.url,
      origin: normalized.origin,
      domain: normalized.domain,
      title: item.title || '',
      description: item.description || '',
      source: mode,
    });
    if (candidates.length >= max) break;
  }

  if (!candidates.length) {
    throw new Error('Kullanılabilir lead adayı bulunamadı (sonuçlar filtrelenmiş olabilir)');
  }
  log('info', `${candidates.length} benzersiz aday hazır`);
  return candidates;
}
