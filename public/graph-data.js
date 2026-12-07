import { foldName, lookupCityCoord } from './city-coords.js';

/* Pure graph builders. No DOM, no canvas — safe to unit test in Node. */

export function buildNetwork(leads, { maxLeads = 400 } = {}) {
  const list = [...(Array.isArray(leads) ? leads : [])].sort(
    (a, b) => (Number(b.score) || 0) - (Number(a.score) || 0),
  );
  const shown = list.slice(0, maxLeads);
  const nodes = [];
  const links = [];
  const hubs = new Map();

  const hub = (type, label) => {
    const key = `${type}:${foldName(label)}`;
    let node = hubs.get(key);
    if (!node) {
      node = {
        id: key,
        type,
        label: String(label).trim(),
        count: 0,
        scoreSum: 0,
        avgScore: 0,
        coord: type === 'city' ? lookupCityCoord(label) : null,
      };
      hubs.set(key, node);
      nodes.push(node);
    }
    return node;
  };

  for (const lead of shown) {
    const leadNode = {
      id: `lead:${lead.id}`,
      type: 'lead',
      label: lead.name || lead.domain || 'Lead',
      lead,
      score: Number(lead.score) || 0,
      status: lead.status || 'new',
      sector: lead.sector || '',
      city: lead.city || '',
    };
    nodes.push(leadNode);

    if (lead.sector) {
      const sector = hub('sector', lead.sector);
      sector.count += 1;
      sector.scoreSum += leadNode.score;
      links.push({ source: leadNode.id, target: sector.id, type: 'sector' });
    }
    if (lead.city) {
      const city = hub('city', lead.city);
      city.count += 1;
      city.scoreSum += leadNode.score;
      links.push({ source: leadNode.id, target: city.id, type: 'city' });
    }
  }

  for (const node of nodes) {
    if (node.type !== 'lead') {
      node.avgScore = node.count ? Math.round(node.scoreSum / node.count) : 0;
      delete node.scoreSum;
    }
  }

  return {
    nodes,
    links,
    total: list.length,
    shown: shown.length,
    leadCount: shown.length,
    truncated: list.length > shown.length,
  };
}

export function buildCityIndex(leads) {
  const map = new Map();

  for (const lead of Array.isArray(leads) ? leads : []) {
    const city = String(lead.city || '').trim();
    if (!city) continue;
    const key = foldName(city);
    let entry = map.get(key);
    if (!entry) {
      entry = {
        key,
        city,
        count: 0,
        scoreSum: 0,
        avgScore: 0,
        leads: [],
        coord: lookupCityCoord(city),
      };
      map.set(key, entry);
    }
    entry.count += 1;
    entry.scoreSum += Number(lead.score) || 0;
    entry.leads.push(lead);
  }

  return [...map.values()]
    .map((entry) => ({
      ...entry,
      avgScore: entry.count ? Math.round(entry.scoreSum / entry.count) : 0,
      scoreSum: undefined,
      leads: entry.leads.sort((a, b) => (Number(b.score) || 0) - (Number(a.score) || 0)),
    }))
    .sort((a, b) => b.count - a.count || a.city.localeCompare(b.city, 'tr'));
}

export function buildSearchIndex(leads) {
  const network = buildNetwork(leads, { maxLeads: 5000 });
  const items = [];

  for (const node of network.nodes) {
    if (node.type === 'lead') {
      items.push({
        kind: 'lead',
        id: node.id,
        label: node.label,
        meta: [node.lead.domain, node.score ? `${node.score}/100` : ''].filter(Boolean).join(' · '),
        haystack: foldName([
          node.label,
          node.lead.domain,
          node.lead.email,
          node.lead.phone,
          node.lead.sector,
          node.lead.city,
          ...(node.lead.tags || []),
        ].join(' ')),
        lead: node.lead,
      });
    } else {
      items.push({
        kind: node.type,
        id: node.id,
        label: node.label,
        meta: `${node.count} lead · ort. ${node.avgScore}`,
        haystack: foldName(node.label),
        hub: node,
      });
    }
  }

  return items;
}
