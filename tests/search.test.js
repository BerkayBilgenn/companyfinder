import test from 'node:test';
import assert from 'node:assert/strict';
import {
  normalizeUrl,
  isDirectoryOrSocial,
  parseDuckDuckGoLinks,
  discover,
} from '../src/search.js';
import { selectPages } from '../src/scan.js';

test('normalizeUrl adds protocol, strips tracking and fragments', () => {
  const result = normalizeUrl('HTTPS://WWW.Example.com/path/?utm_source=newsletter&a=1#section');
  assert.equal(result.domain, 'example.com');
  assert.equal(result.origin, 'https://www.example.com');
  assert.match(result.url, /a=1/);
  assert.doesNotMatch(result.url, /utm_source/);
  assert.doesNotMatch(result.url, /#section/);
});

test('normalizeUrl rejects non-http and malformed input', () => {
  assert.equal(normalizeUrl('mailto:info@example.com'), null);
  assert.equal(normalizeUrl('javascript:alert(1)'), null);
  assert.equal(normalizeUrl('localhost'), null);
  assert.equal(normalizeUrl(''), null);
});

test('normalizeUrl handles bare domains', () => {
  const result = normalizeUrl('kadikoydent.com');
  assert.equal(result.url, 'https://kadikoydent.com');
  assert.equal(result.domain, 'kadikoydent.com');
});

test('directory and social domains are skipped', () => {
  assert.equal(isDirectoryOrSocial('instagram.com'), true);
  assert.equal(isDirectoryOrSocial('www.facebook.com'), true);
  assert.equal(isDirectoryOrSocial('sub.yelp.com'), true);
  assert.equal(isDirectoryOrSocial('kadikoydent.com'), false);
});

test('DuckDuckGo parser unwraps redirect links and markdown', () => {
  const links = [
    'https://duckduckgo.com/l/?uddg=https%3A%2F%2Fwww.kadikoydent.com%2Fcontact&rut=abc',
    'https://example.org/direkt',
  ];
  const markdown = '[Başka Klinik](https://baskaklinik.com/)';
  const results = parseDuckDuckGoLinks(links, markdown, 10);
  const urls = results.map((item) => item.url);
  assert.ok(urls.includes('https://www.kadikoydent.com/contact'));
  assert.ok(urls.includes('https://example.org/direkt'));
  assert.ok(urls.includes('https://baskaklinik.com'));
});

test('selectPages prioritizes contact pages and respects limit', () => {
  const candidate = {
    url: 'https://example.com',
    origin: 'https://example.com',
    domain: 'example.com',
  };
  const pages = selectPages(candidate, [
    'https://example.com/blog/yazi',
    'https://example.com/hakkimizda',
    'https://example.com/iletisim',
    'https://baska-site.com/contact',
    'https://example.com/contact.pdf',
  ], 2);
  assert.equal(pages[0], 'https://example.com');
  assert.equal(pages.length, 3);
  assert.ok(pages.includes('https://example.com/iletisim'));
  assert.ok(pages.includes('https://example.com/hakkimizda'));
  assert.ok(!pages.some((url) => url.includes('/blog/')));
  assert.ok(!pages.some((url) => url.includes('baska-site')));
  assert.ok(!pages.some((url) => url.endsWith('.pdf')));
});

test('discover deduplicates domains and skips social results in URL mode', async () => {
  const candidates = await discover({
    client: {},
    mode: 'urls',
    urls: [
      'https://www.example.com',
      'https://example.com/hakkimizda',
      'https://instagram.com/ornek',
      'https://baska.com/iletisim',
    ],
    limit: 10,
  });
  assert.equal(candidates.length, 2);
  assert.deepEqual(candidates.map((item) => item.domain).sort(), ['baska.com', 'example.com']);
  assert.equal(candidates.find((item) => item.domain === 'example.com').url, 'https://www.example.com');
});
