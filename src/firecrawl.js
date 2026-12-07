export class FirecrawlError extends Error {
  constructor(message, { status = 0, body = null, url = '' } = {}) {
    super(message);
    this.name = 'FirecrawlError';
    this.status = status;
    this.body = body;
    this.url = url;
  }
}

function normalizeLinks(value) {
  if (!value) return [];
  if (typeof value === 'string') return [value];
  if (!Array.isArray(value)) {
    if (Array.isArray(value.links)) return normalizeLinks(value.links);
    return [];
  }
  const out = [];
  for (const item of value) {
    const url = typeof item === 'string' ? item : (item?.url || item?.href || item?.link || '');
    if (typeof url === 'string' && /^(https?:\/\/|mailto:|tel:)/i.test(url)) out.push(url);
  }
  return [...new Set(out)];
}

export function normalizeScrapeResponse(json) {
  const data = json?.data && !Array.isArray(json.data) ? json.data : json;
  const metadata = data?.metadata || json?.metadata || {};
  const rawHtml = data?.rawHtml || data?.raw_html || data?.html || '';
  return {
    markdown: data?.markdown || '',
    rawHtml,
    links: normalizeLinks(data?.links || metadata?.links || []),
    metadata,
    warning: data?.warning || json?.warning || '',
  };
}

export function normalizeMapResponse(json) {
  const value = json?.links || json?.data?.links || json?.data || [];
  return normalizeLinks(value);
}

export function normalizeSearchResponse(json) {
  const data = json?.data || json;
  let items = [];
  if (Array.isArray(data)) items = data;
  else if (Array.isArray(data?.web)) items = data.web;
  else if (Array.isArray(data?.results)) items = data.results;
  else if (Array.isArray(json?.web)) items = json.web;
  else if (Array.isArray(json?.results)) items = json.results;

  return items
    .map((item) => ({
      url: item?.url || item?.link || '',
      title: item?.title || '',
      description: item?.description || item?.snippet || '',
    }))
    .filter((item) => /^https?:\/\//i.test(item.url));
}

export class FirecrawlClient {
  constructor(config) {
    this.baseUrl = String(config.firecrawlUrl || 'http://127.0.0.1:3002').replace(/\/+$/, '');
    this.timeoutMs = Number(config.requestTimeoutMs || 45000);
  }

  async request(pathname, body, { method = 'POST', timeoutMs } = {}) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs || this.timeoutMs);
    const url = `${this.baseUrl}${pathname}`;
    try {
      const response = await fetch(url, {
        method,
        headers: {
          'content-type': 'application/json',
          accept: 'application/json',
        },
        body: body === undefined ? undefined : JSON.stringify(body),
        signal: controller.signal,
      });
      const text = await response.text();
      let json = null;
      try {
        json = text ? JSON.parse(text) : {};
      } catch {
        json = { raw: text };
      }
      if (!response.ok) {
        const detail = json?.error || json?.message || text.slice(0, 300) || response.statusText;
        throw new FirecrawlError(`Firecrawl ${response.status}: ${detail}`, {
          status: response.status,
          body: json,
          url,
        });
      }
      if (json?.success === false) {
        const detail = json?.error || json?.message || 'Firecrawl isteği başarısız';
        throw new FirecrawlError(String(detail), { status: response.status, body: json, url });
      }
      return json;
    } catch (error) {
      if (error?.name === 'AbortError') {
        throw new FirecrawlError(`Firecrawl zaman aşımı (${Math.round((timeoutMs || this.timeoutMs) / 1000)} sn)`, {
          status: 0,
          url,
        });
      }
      if (error instanceof FirecrawlError) throw error;
      throw new FirecrawlError(`Firecrawl bağlantı hatası: ${error.message}`, { status: 0, url });
    } finally {
      clearTimeout(timer);
    }
  }

  async health() {
    try {
      const response = await fetch(`${this.baseUrl}/health`, {
        signal: AbortSignal.timeout(2500),
      });
      if (!response.ok) {
        return { ok: false, url: this.baseUrl, error: `HTTP ${response.status}` };
      }
      let detail = null;
      try {
        detail = await response.json();
      } catch {
        detail = null;
      }
      return { ok: true, url: this.baseUrl, detail };
    } catch (error) {
      return { ok: false, url: this.baseUrl, error: error.message };
    }
  }

  async scrape(url, { formats = ['markdown', 'links', 'rawHtml'], onlyMainContent = false, timeout = 30000 } = {}) {
    const json = await this.request('/v2/scrape', {
      url,
      formats,
      onlyMainContent,
      timeout,
    });
    return { ...normalizeScrapeResponse(json), url };
  }

  async map(url, { limit = 80, search = undefined, includeSubdomains = false } = {}) {
    const body = { url, limit, includeSubdomains };
    if (search) body.search = search;
    const json = await this.request('/v2/map', body);
    return normalizeMapResponse(json);
  }

  async search(query, { limit = 10 } = {}) {
    const json = await this.request('/v2/search', { query, limit });
    return normalizeSearchResponse(json);
  }
}

export async function withRetry(fn, { retries = 1, baseDelayMs = 800, onRetry } = {}) {
  let attempt = 0;
  let lastError;
  while (attempt <= retries) {
    try {
      return await fn(attempt);
    } catch (error) {
      lastError = error;
      const status = Number(error?.status || 0);
      const retryable =
        status === 429 ||
        status >= 500 ||
        status === 0 ||
        error?.name === 'AbortError';
      if (!retryable || attempt === retries) throw error;
      const delay = baseDelayMs * 2 ** attempt;
      if (onRetry) onRetry({ attempt: attempt + 1, delay, error });
      await new Promise((resolve) => setTimeout(resolve, delay));
      attempt += 1;
    }
  }
  throw lastError;
}
