import test from 'node:test';
import assert from 'node:assert/strict';
import {
  decodeHtmlEntities,
  sanitizeText,
  extractJsonLd,
  pickBusinessNode,
  extractEmails,
  extractPhones,
  extractSocials,
  extractAddress,
  detectTech,
  extractName,
  extractDescription,
  extractLanguage,
  parseFrontmatter,
  extractLead,
} from '../src/extract.js';

const HTML = `<!doctype html>
<html lang="tr">
<head>
  <title>Kadıköy Dent | Ağız ve Diş Sağlığı</title>
  <meta name="description" content="Kadıköy'de aile diş kliniği. Randevu için bize ulaşın.">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <link rel="stylesheet" href="/wp-content/themes/dent/style.css">
</head>
<body>
  <form><input type="email" name="email"><textarea name="message"></textarea></form>
  <script type="application/ld+json">
  {
    "@context": "https://schema.org",
    "@type": "Dentist",
    "name": "Kadıköy Dent",
    "telephone": "+90 532 123 45 67",
    "description": "Kadıköy'de aile diş kliniği.",
    "address": {
      "@type": "PostalAddress",
      "streetAddress": "Bağdat Cad. No:123",
      "addressLocality": "Kadıköy",
      "addressRegion": "İstanbul",
      "postalCode": "34710",
      "addressCountry": "TR"
    },
    "sameAs": ["https://www.instagram.com/kadikoydent/"]
  }
  </script>
</body>
</html>`;

const MARKDOWN = `# Kadıköy Dent

Kadıköy'de aile diş kliniği. Randevu için bize ulaşın.

Bağdat Cad. No:123, Kadıköy, İstanbul

E-posta: info@kadikoydent.com
Telefon: 0532 123 45 67

![logo](https://example.com/logo.png)
`;

const LINKS = [
  'mailto:info@kadikoydent.com',
  'mailto:noreply@example.com',
  'tel:+90 532 123 45 67',
  'https://www.instagram.com/kadikoydent/',
  'https://www.facebook.com/kadikoydent',
  'https://www.instagram.com/p/Cxyz123/',
  'https://twitter.com/intent/tweet?text=hello',
];

test('HTML entity decoding and sanitization', () => {
  assert.equal(decodeHtmlEntities('A &amp; B &quot;C&quot; &#39;D&#39;'), `A & B "C" 'D'`);
  assert.equal(sanitizeText('<p>Merhaba <strong>dünya</strong></p>'), 'Merhaba dünya');
  assert.equal(sanitizeText('![görsel](https://x.com/a.png) Metin'), 'Metin');
  assert.equal(sanitizeText('[bağlantı](https://x.com)'), 'bağlantı');
});

test('JSON-LD extraction handles graphs and broken blocks', () => {
  const html = `
    <script type="application/ld+json">
    {"@context":"https://schema.org","@graph":[
      {"@type":"WebSite","name":"Site"},
      {"@type":"Dentist","name":"Klinik"}
    ]}
    </script>
    <script type="application/ld+json">{broken json</script>
  `;
  const nodes = extractJsonLd(html);
  assert.equal(nodes.length, 2);
  const business = pickBusinessNode(nodes);
  assert.equal(business.name, 'Klinik');
});

test('email extraction filters noise and prioritizes business addresses', () => {
  const emails = extractEmails(
    'Bize yazın: info@kadikoydent.com veya destek@kadikoydent.com. Örnek: test@example.com',
    ['mailto:info@kadikoydent.com', 'mailto:noreply@kadikoydent.com', 'mailto:logo@2x.png'],
    'kadikoydent.com',
  );
  assert.ok(emails.includes('info@kadikoydent.com'));
  assert.ok(!emails.includes('test@example.com'));
  assert.ok(!emails.includes('noreply@kadikoydent.com'));
  assert.ok(!emails.some((email) => email.endsWith('.png')));
});

test('phone extraction normalizes Turkish numbers and prefers tel links', () => {
  const phones = extractPhones(
    'Telefon: 0532 123 45 67 — Fiyat 1.234 TL değil.',
    ['tel:+90 532 123 45 67', 'tel:0212 555 44 33'],
  );
  assert.equal(phones[0], '+90 532 123 45 67');
  assert.ok(phones.includes('+90 212 555 44 33'));
});

test('social extraction keeps profiles and skips share intents', () => {
  const socials = extractSocials(LINKS);
  assert.equal(socials.instagram, 'https://instagram.com/kadikoydent');
  assert.equal(socials.facebook, 'https://facebook.com/kadikoydent');
  assert.equal(socials.x, undefined);
});

test('address extraction prefers JSON-LD PostalAddress', () => {
  const nodes = extractJsonLd(HTML);
  const business = pickBusinessNode(nodes);
  const address = extractAddress(MARKDOWN, business);
  assert.match(address, /Bağdat Cad\./);
  assert.match(address, /Kadıköy/);
});

test('tech detection finds WordPress, viewport and contact form', () => {
  const tech = detectTech(HTML, 'https://kadikoydent.com');
  assert.equal(tech.cms, 'WordPress');
  assert.equal(tech.hasViewport, true);
  assert.equal(tech.hasContactForm, true);
  assert.equal(tech.hasHttps, true);
});

test('name, description and language extraction', () => {
  const nodes = extractJsonLd(HTML);
  const business = pickBusinessNode(nodes);
  const name = extractName(HTML, MARKDOWN, {}, business, 'kadikoydent.com');
  const description = extractDescription(HTML, MARKDOWN, {}, business);
  const language = extractLanguage(HTML, MARKDOWN, {});
  assert.equal(name, 'Kadıköy Dent');
  assert.match(description, /aile diş kliniği/i);
  assert.equal(language, 'tr');
});

test('markdown frontmatter is parsed for title and description', () => {
  const markdown = `---
title: "Anasayfa"
description: "Medicadent, Kadıköy ve Ataşehir'de implant ve diş estetiği."
---

# 0216 414 99 88
`;
  const frontmatter = parseFrontmatter(markdown);
  assert.equal(frontmatter.title, 'Anasayfa');
  assert.match(frontmatter.description, /Medicadent/);
  assert.equal(extractName('', markdown, {}, null, 'medicadent.com'), 'Medicadent');
  assert.match(extractDescription('', markdown, {}, null), /Medicadent/);
});

test('name extraction rejects phone numbers and generic page titles', () => {
  assert.equal(extractName('', '# 0216 414 99 88', {}, null, 'ornek-klinik.com'), 'Ornek Klinik');
  assert.equal(extractName('<title>İletişim</title>', '', {}, null, 'baska.com'), 'Baska');
  assert.equal(extractName('<title>Beyaz Işık Diş Poliklinikleri</title>', '', {}, null, 'beyazisik.com'), 'Beyaz Işık Diş Poliklinikleri');
});

test('extractLead assembles a complete lead from pages', () => {
  const lead = extractLead({
    pages: [{
      markdown: MARKDOWN,
      rawHtml: HTML,
      links: LINKS,
      metadata: { title: 'Kadıköy Dent' },
      url: 'https://kadikoydent.com',
    }],
    candidate: {
      domain: 'kadikoydent.com',
      origin: 'https://kadikoydent.com',
      url: 'https://kadikoydent.com',
    },
    query: 'diş kliniği',
    location: 'Kadıköy',
  });

  assert.equal(lead.name, 'Kadıköy Dent');
  assert.equal(lead.domain, 'kadikoydent.com');
  assert.equal(lead.sector, 'diş kliniği');
  assert.equal(lead.city, 'Kadıköy');
  assert.equal(lead.email, 'info@kadikoydent.com');
  assert.equal(lead.phone, '+90 532 123 45 67');
  assert.match(lead.address, /Bağdat Cad\./);
  assert.equal(lead.socials.instagram, 'https://instagram.com/kadikoydent');
  assert.equal(lead.language, 'tr');
  assert.equal(lead.tech.cms, 'WordPress');
  assert.match(lead.description, /aile diş kliniği/i);
});
