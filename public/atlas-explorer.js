import { foldName } from './city-coords.js';

export function displayPlace(name) {
  const value = String(name || '');
  return value.charAt(0).toLocaleUpperCase('tr-TR') + value.slice(1);
}

export function filterCityLeads(leads, query) {
  const key = foldName(query);
  return key ? leads.filter((lead) => [lead.name, lead.domain].some((label) => foldName(label).includes(key))) : leads;
}

export function createAtlasExplorer({ root, icon, escape, onCity, onHub, onLead }) {
  const search = root.querySelector('#atlas-index-search');
  const list = root.querySelector('#atlas-index-content');
  const summary = root.querySelector('#atlas-index-summary');
  const title = root.querySelector('#atlas-index-title');
  const legend = root.querySelector('#atlas-index-legend');
  const label = root.querySelector('#atlas-search-label');
  let mode;
  let cities = [];
  let nodes = [];

  function row({ type, id, name, detail, count }) {
    const symbol = { location: 'pin', sector: 'layers', city: 'pin', lead: 'activity' }[type];
    return `<button type="button" class="atlas-index-row" data-atlas-group="${type}" data-atlas-id="${escape(id)}">
      <span class="atlas-index-icon" data-type="${type}" aria-hidden="true">${icon(symbol)}</span>
      <span class="atlas-index-text"><strong>${escape(name)}</strong>${detail ? `<small>${escape(detail)}</small>` : ''}</span>
      ${count === undefined ? '' : `<span class="atlas-index-count">${count}</span>`}
      ${icon('arrow')}
    </button>`;
  }

  function section(heading, contents) {
    return contents.length ? `<section class="atlas-index-group"><h3>${heading}</h3>${contents.join('')}</section>` : '';
  }

  function render() {
    const query = foldName(search.value);
    const matches = (...values) => !query || values.some((value) => foldName(value).includes(query));

    if (mode === 'map') {
      const results = cities.filter((city) => matches(city.city, ...city.leads.flatMap((lead) => [lead.name, lead.domain])));
      list.innerHTML = section('Şehirler', results.map((city) => row({
        type: 'location', id: city.key, name: displayPlace(city.city), detail: city.coord ? '' : 'Merkez koordinatı yok', count: city.count,
      }))) || '<p class="atlas-index-empty">Eşleşen şehir yok.</p>';
      return;
    }

    const hubs = nodes.filter((node) => node.type !== 'lead' && matches(node.label));
    const firms = nodes.filter((node) => node.type === 'lead' && matches(node.label, node.lead.domain, node.lead.sector, node.lead.city));
    const groups = ['sector', 'city'].map((type) => section(
      type === 'sector' ? 'Sektörler' : 'Şehirler',
      hubs.filter((node) => node.type === type).sort((a, b) => b.count - a.count).map((node) => row({
        type, id: node.id, name: displayPlace(node.label), count: node.count,
      })),
    ));
    groups.push(section(query ? 'Eşleşen firmalar' : 'Yüksek skorlu firmalar', firms.slice(0, query ? 100 : 6).map((node) => row({
      type: 'lead', id: node.lead.id, name: node.label, detail: node.lead.domain, count: node.score,
    }))));
    list.innerHTML = groups.join('') || '<p class="atlas-index-empty">Eşleşen küme veya firma yok.</p>';
  }

  search.addEventListener('input', render);
  list.addEventListener('click', (event) => {
    const button = event.target.closest('[data-atlas-group]');
    if (!button) return;
    const { atlasGroup, atlasId } = button.dataset;
    if (atlasGroup === 'location') onCity(atlasId, button);
    else if (atlasGroup === 'lead') onLead(atlasId, button);
    else onHub(atlasId);
  });

  return {
    show(next, data) {
      const changed = mode !== next;
      mode = next;
      cities = data.cities;
      nodes = data.nodes;
      if (changed) search.value = '';
      const isMap = mode === 'map';
      title.textContent = isMap ? 'Konumlar' : 'Bağlantılar';
      label.textContent = isMap ? 'Şehir veya firma ara' : 'Küme veya firma ara';
      search.placeholder = label.textContent;
      summary.textContent = isMap
        ? `${cities.length} şehir · ${cities.reduce((count, city) => count + city.count, 0)} firma`
        : `${nodes.filter((node) => node.type !== 'lead').length} küme · ${nodes.filter((node) => node.type === 'lead').length} firma`;
      legend.innerHTML = isMap
        ? '<span><i data-tone="location"></i>Firma konumu</span>'
        : '<span><i data-tone="lead"></i>Firma</span><span><i data-tone="sector"></i>Sektör</span><span><i data-tone="city"></i>Şehir</span>';
      render();
    },
  };
}
