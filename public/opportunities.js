import { SIGNALS, opportunitySectors, opportunitySnapshot } from './opportunity-model.js';

const PAGE_SIZE = 12;
const FETCH_SIZE = 500;
const format = new Intl.NumberFormat('tr-TR').format;
const statusLabels = { new: 'Yeni', contacted: 'İletişimde', qualified: 'Nitelikli' };
const motion = matchMedia('(prefers-reduced-motion: reduce)');

export function createOpportunities({ root, api, icon, escape, onOpenLead }) {
  const find = (id) => root.querySelector(`#${id}`);
  const sector = find('opportunity-sector');
  const contact = find('opportunity-contact');
  const signals = find('opportunity-signals');
  const rows = find('opportunity-rows');
  const more = find('opportunity-more');
  const notice = find('opportunity-notice');
  const retry = find('opportunity-retry');
  let leads = [];
  let signal = '';
  let shown = PAGE_SIZE;
  let active = false;
  let initialized = false;
  let currentRequest;

  signals.innerHTML = SIGNALS.map((entry) => `
    <button class="opportunity-signal" type="button" data-opportunity-signal="${entry.id}" aria-pressed="false" disabled>
      <span>${entry.label}</span><span class="opportunity-signal-count" aria-hidden="true">–</span>
      <span class="opportunity-track" aria-hidden="true"><i></i></span>
    </button>`).join('');

  function marker(lead) {
    const company = lead.name || lead.domain || 'Adsız firma';
    return escape(Array.from(company.trim())[0]?.toLocaleUpperCase('tr-TR') ?? '•');
  }

  function contactText(lead) {
    if (lead.email && lead.phone) return 'E-posta ve telefon';
    if (lead.email) return 'E-posta var';
    if (lead.phone) return 'Telefon var';
    return 'İletişim bilgisi yok';
  }

  function row(lead) {
    const name = lead.name || lead.domain || 'Adsız firma';
    const signs = lead.signs.map((sign) => sign.label).join(', ');
    const score = Math.max(0, Math.min(100, Number(lead.score) || 0));
    return `<li><button type="button" class="opportunity-row" data-opportunity-lead="${escape(lead.id)}" aria-controls="inspector">
      <span class="opportunity-row-company"><span class="opportunity-mark" aria-hidden="true">${marker(lead)}</span>
        <span><strong>${escape(name)}</strong><small>${escape([lead.domain, lead.city].filter(Boolean).join(' · '))}</small></span>
      </span>
      <span class="opportunity-row-signals" title="${escape(signs)}">
        <span>${escape(lead.signs[0].short)}</span>${lead.signs.length > 1 ? `<small aria-label="${lead.signs.length - 1} ek sinyal">+${lead.signs.length - 1}</small>` : ''}
      </span>
      <span class="opportunity-row-contact" data-reachable="${lead.reachable}">${contactText(lead)}</span>
      <span class="opportunity-row-score" aria-label="Tarama skoru ${score}">${score}</span>
      ${icon('arrow')}
    </button></li>`;
  }

  function renderSpotlight(lead) {
    const spotlight = find('opportunity-spotlight');
    if (!lead) {
      spotlight.innerHTML = '<div class="opportunity-spotlight-empty"><h3>Eşleşen firma yok</h3><p>Başka bir sinyal veya sektör seç.</p></div>';
      return;
    }
    const score = Math.max(0, Math.min(100, Number(lead.score) || 0));
    const meta = [lead.sector, lead.city].filter(Boolean).join(' · ');
    spotlight.innerHTML = `
      <div class="opportunity-spotlight-identity">
        <span class="opportunity-mark" aria-hidden="true">${marker(lead)}</span>
        <div><h3>${escape(lead.name || lead.domain || 'Adsız firma')}</h3>
          ${lead.domain ? `<p>${escape(lead.domain)}</p>` : ''}
        </div>
      </div>
      ${meta ? `<p class="opportunity-spotlight-meta">${escape(meta)}</p>` : ''}
      <div class="opportunity-spotlight-signs">${lead.signs.map((sign) => `<span>${sign.label}</span>`).join('')}</div>
      <dl class="opportunity-facts">
        <div><dt>Tarama skoru</dt><dd>${score}<small> / 100</small></dd></div>
        <div><dt>İletişim</dt><dd>${contactText(lead)}</dd></div>
        <div><dt>Durum</dt><dd>${statusLabels[lead.status] || 'Yeni'}</dd></div>
      </dl>
      <button class="opportunity-open" type="button" data-opportunity-lead="${escape(lead.id)}" aria-controls="inspector">Firmayı incele ${icon('arrow')}</button>`;
  }

  function render({ animate = false } = {}) {
    const data = opportunitySnapshot(leads, { sector: sector.value, signal, contactOnly: contact.checked });
    find('opportunity-total').textContent = format(data.opportunities);
    find('opportunity-reachable').textContent = format(data.reachable);
    find('opportunity-sample').textContent = `${format(data.total)} firma taraması`;
    find('opportunity-queue-count').textContent = `${format(data.queue.length)} firma`;
    const selectedSignal = data.signals.find((entry) => entry.id === signal);
    find('opportunity-filter-note').textContent = selectedSignal?.label ?? 'Tüm sinyaller';
    find('opportunity-reset').hidden = !signal;
    for (const entry of data.signals) {
      const button = signals.querySelector(`[data-opportunity-signal="${entry.id}"]`);
      const selected = entry.id === signal;
      button.disabled = false;
      button.setAttribute('aria-pressed', String(selected));
      button.setAttribute('aria-label', `${entry.label}, ${format(entry.count)} firma`);
      button.querySelector('.opportunity-signal-count').textContent = format(entry.count);
      button.style.setProperty('--signal-scale', data.total ? entry.count / data.total : 0);
    }

    renderSpotlight(data.queue[0]);
    rows.hidden = !data.queue.length;
    find('opportunity-empty').hidden = Boolean(data.queue.length);
    find('opportunity-queue-head').hidden = !data.queue.length;
    rows.innerHTML = data.queue.slice(0, shown).map(row).join('');
    more.hidden = shown >= data.queue.length;
    if (animate && !motion.matches) {
      for (const element of [find('opportunity-spotlight'), ...[...rows.children].slice(0, 4)]) {
        element.animate([{ opacity: .64, transform: 'translateY(5px)' }, { opacity: 1, transform: 'translateY(0)' }], {
          duration: 240,
          easing: 'cubic-bezier(.22, 1, .36, 1)',
        });
      }
    }
  }

  function renderSectors() {
    const selection = sector.value;
    const options = opportunitySectors(leads);
    sector.replaceChildren(new Option('Tüm sektörler', ''), ...options.map((item) => new Option(item.label, item.key)));
    if (options.some((item) => item.key === selection)) sector.value = selection;
  }

  async function load() {
    if (!active) return;
    currentRequest?.abort();
    const request = new AbortController();
    currentRequest = request;
    root.setAttribute('aria-busy', 'true');
    retry.hidden = true;
    notice.hidden = initialized;
    if (!initialized) {
      notice.textContent = 'Firma kayıtları yükleniyor…';
      find('opportunity-spotlight').innerHTML = '<p>Firma kayıtları yükleniyor…</p>';
    }
    try {
      const items = new Map();
      let offset = 0;
      let total;
      do {
        const response = await api(`/api/leads?limit=${FETCH_SIZE}&offset=${offset}`, { signal: request.signal });
        if (currentRequest !== request) return;
        total = response.total;
        for (const lead of response.items) items.set(lead.id, lead);
        offset += response.items.length;
        if (!response.items.length) break;
      } while (offset < total);

      initialized = true;
      leads = [...items.values()];
      sector.disabled = false;
      contact.disabled = false;
      notice.hidden = true;
      renderSectors();
      render();
    } catch (error) {
      if (request.signal.aborted || currentRequest !== request) return;
      notice.hidden = false;
      notice.textContent = initialized
        ? 'Firma listesi yenilenemedi. Son yüklenen kayıtlar gösteriliyor.'
        : 'Firma kayıtları yüklenemedi.';
      if (!initialized) find('opportunity-spotlight').textContent = 'Firma verisi bekleniyor.';
      retry.hidden = false;
    } finally {
      if (currentRequest === request) {
        currentRequest = null;
        root.removeAttribute('aria-busy');
      }
    }
  }

  function filter() {
    shown = PAGE_SIZE;
    render({ animate: true });
  }

  signals.addEventListener('click', (event) => {
    const button = event.target.closest('[data-opportunity-signal]');
    if (!button) return;
    signal = signal === button.dataset.opportunitySignal ? '' : button.dataset.opportunitySignal;
    filter();
  });
  sector.addEventListener('change', filter);
  contact.addEventListener('change', filter);
  find('opportunity-reset').addEventListener('click', () => {
    const selected = signals.querySelector(`[data-opportunity-signal="${signal}"]`);
    signal = '';
    filter();
    selected?.focus();
  });
  more.addEventListener('click', () => {
    const firstNew = shown;
    shown += PAGE_SIZE;
    render();
    rows.children[firstNew]?.querySelector('button')?.focus();
  });
  retry.addEventListener('click', load);
  root.addEventListener('click', (event) => {
    const button = event.target.closest('[data-opportunity-lead]');
    if (button) onOpenLead(button.dataset.opportunityLead, button);
  });

  return {
    setActive(next) {
      if (active === next) return;
      active = next;
      if (active) load();
      else currentRequest?.abort();
    },
    refresh: load,
  };
}
