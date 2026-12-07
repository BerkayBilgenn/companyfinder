import { DIRECTORY_PAGE_SIZE, directoryUrl, pageSummary } from './directory-data.js';

const formatNumber = new Intl.NumberFormat('tr-TR').format;
const motion = matchMedia('(prefers-reduced-motion: reduce)');

export function createDirectory({ root, api, icon, escape, statuses, onOpenLead }) {
  const find = (id) => root.querySelector(`#${id}`);
  const filters = find('directory-filters');
  const search = find('directory-search');
  const rows = find('directory-rows');
  const table = find('directory-table');
  const results = find('directory-results');
  const feedback = find('directory-feedback');
  const retry = find('directory-retry');
  const paging = find('directory-paging');
  const previous = find('directory-previous');
  const next = find('directory-next');
  let offset = 0;
  let total = 0;
  let request;
  let timer;
  let selectedId;
  let cityNames = [];
  let sectorNames = [];

  function setOptions(id, names) {
    const select = find(id);
    const selected = select.value;
    const fallback = select.options[0];
    select.replaceChildren(fallback, ...names.map((name) => new Option(name, name)));
    if (names.includes(selected)) select.value = selected;
    return Boolean(selected && !names.includes(selected));
  }

  function showFacets(facets) {
    if (!facets) return;
    cityNames = facets.cities ?? [];
    sectorNames = facets.sectors ?? [];
    const resetCity = setOptions('directory-city', cityNames);
    const resetSector = setOptions('directory-sector', sectorNames);
    find('directory-cities').textContent = formatNumber(cityNames.length);
    find('directory-sectors').textContent = formatNumber(sectorNames.length);
    if (resetCity || resetSector) applyFilters();
  }

  function showStats(stats) {
    if (!stats) return;
    find('directory-total').textContent = formatNumber(stats.total ?? 0);
    find('directory-email').textContent = formatNumber(stats.withEmail ?? 0);
    const cities = (stats.topCities ?? []).filter((city) => city.count > 0);
    const largest = cities[0]?.count || 1;
    find('coverage-cities').innerHTML = cities.length
      ? cities.slice(0, 4).map((city, index) => `
        <button class="coverage-city" type="button" data-coverage-city="${escape(city.name)}" aria-pressed="${find('directory-city').value === city.name}" style="--index:${index};--share:${city.count / largest}">
          <span class="coverage-city-name">${escape(city.name)}</span>
          <span class="coverage-city-amount">${formatNumber(city.count)}</span>
          <span class="coverage-city-track" aria-hidden="true"><i></i></span>
        </button>`).join('')
      : '<p class="coverage-empty">Konum bilgisi olan firma bulunamadı.</p>';
    find('coverage').dataset.points = String(Math.min(cities.length, 4));
  }

  function syncSelection(id) {
    selectedId = id;
    for (const button of rows.querySelectorAll('[data-directory-lead]')) {
      const selected = button.dataset.directoryLead === id;
      button.setAttribute('aria-expanded', String(selected));
      button.closest('tr').classList.toggle('is-selected', selected);
    }
  }

  function row(lead) {
    const name = lead.name || lead.domain || 'Adsız firma';
    const selected = selectedId === lead.id;
    const mark = Array.from(String(name).trim())[0]?.toLocaleUpperCase('tr-TR') ?? '•';
    const status = Object.hasOwn(statuses, lead.status) ? lead.status : 'unknown';
    const contact = [lead.email && 'E-posta', lead.phone && 'Telefon'].filter(Boolean).join(' · ');
    const score = Math.max(0, Math.min(100, Number(lead.score) || 0));

    return `<tr${selected ? ' class="is-selected"' : ''}>
      <th scope="row"><button class="directory-company" type="button" data-directory-lead="${escape(lead.id)}"
          aria-expanded="${selected}" aria-controls="inspector">
        <span class="company-mark" aria-hidden="true">${escape(mark)}</span>
        <span class="company-name"><strong>${escape(name)}</strong><small>${escape(lead.domain || '')}</small><small class="company-mobile-city">${escape(lead.city || lead.sector || '')}</small></span>
      </button></th>
      <td class="directory-col-sector">${escape(lead.sector || '—')}</td>
      <td class="directory-col-city">${escape(lead.city || '—')}</td>
      <td class="directory-col-contact">${escape(contact || '—')}</td>
      <td class="directory-col-status"><span class="directory-status" data-status="${status}">${escape(statuses[status] || '—')}</span></td>
      <td class="directory-col-score"><span class="directory-score" aria-label="Skor ${score}">${score}</span></td>
      <td class="directory-col-arrow" aria-hidden="true">${icon('arrow')}</td>
    </tr>`;
  }

  function render(data, animate) {
    const items = data.items;
    total = data.total;
    const page = pageSummary(offset, items.length, total);
    results.textContent = `${formatNumber(total)} firma`;
    table.hidden = !items.length;
    paging.hidden = !items.length;
    feedback.hidden = Boolean(items.length);
    retry.hidden = true;
    if (!items.length) {
      const activeFilters = ['search', 'sector', 'city', 'status'].some((key) => filters.elements[key].value.trim());
      find('directory-feedback-title').textContent = activeFilters ? 'Eşleşen firma bulunamadı' : 'Henüz firma bulunamadı';
      find('directory-feedback-copy').textContent = activeFilters
        ? 'Aramayı kısalt veya filtreleri değiştir.'
        : 'İlk firmaları bulmak için yeni bir tarama başlat.';
      return;
    }
    rows.innerHTML = items.map(row).join('');
    find('directory-range').textContent = `${formatNumber(page.first)}–${formatNumber(page.last)} / ${formatNumber(total)}`;
    previous.disabled = !page.previous;
    next.disabled = !page.next;
    if (animate && !motion.matches) {
      [...rows.children].slice(0, 6).forEach((element, index) => {
        element.animate([{ opacity: 0.48, transform: 'translateY(7px)' }, { opacity: 1, transform: 'translateY(0)' }], {
          delay: index * 24, duration: 270, easing: 'cubic-bezier(.22, 1, .36, 1)',
        });
      });
    }
  }

  async function load({ animate = false, scrollToResults = false } = {}) {
    if (root.hidden) return;
    clearTimeout(timer);
    request?.abort();
    const pending = new AbortController();
    request = pending;
    root.setAttribute('aria-busy', 'true');

    try {
      const values = Object.fromEntries(new FormData(filters));
      const data = await api(directoryUrl({ ...values, offset }), { signal: pending.signal });
      if (pending.signal.aborted || request !== pending) return;
      if (offset && data.total <= offset) {
        offset = data.total ? Math.floor((data.total - 1) / DIRECTORY_PAGE_SIZE) * DIRECTORY_PAGE_SIZE : 0;
        return load({ animate, scrollToResults });
      }
      render(data, animate);
      if (scrollToResults) {
        const heading = find('directory-list-title');
        heading.focus({ preventScroll: true });
        heading.scrollIntoView({ block: 'start', behavior: motion.matches ? 'instant' : 'smooth' });
      }
    } catch (error) {
      if (pending.signal.aborted || request !== pending) return;
      table.hidden = true;
      paging.hidden = true;
      feedback.hidden = false;
      retry.hidden = false;
      results.textContent = '—';
      find('directory-feedback-title').textContent = 'Firmalar yüklenemedi';
      find('directory-feedback-copy').textContent = 'Bağlantıyı kontrol edip tekrar dene.';
    } finally {
      if (request === pending) {
        request = null;
        root.removeAttribute('aria-busy');
      }
    }
  }

  function applyFilters() {
    offset = 0;
    for (const button of root.querySelectorAll('[data-coverage-city]')) {
      button.setAttribute('aria-pressed', String(button.dataset.coverageCity === find('directory-city').value));
    }
    load({ animate: true });
  }

  filters.addEventListener('submit', (event) => {
    event.preventDefault();
    applyFilters();
  });
  filters.addEventListener('change', (event) => {
    if (event.target.matches('select')) applyFilters();
  });
  search.addEventListener('input', () => {
    request?.abort();
    clearTimeout(timer);
    timer = setTimeout(applyFilters, 180);
  });
  find('directory-clear').addEventListener('click', () => {
    filters.reset();
    applyFilters();
    search.focus();
  });
  retry.addEventListener('click', () => load({ animate: true }));
  previous.addEventListener('click', () => {
    offset = Math.max(0, offset - DIRECTORY_PAGE_SIZE);
    load({ animate: true, scrollToResults: true });
  });
  next.addEventListener('click', () => {
    if (offset + DIRECTORY_PAGE_SIZE >= total) return;
    offset += DIRECTORY_PAGE_SIZE;
    load({ animate: true, scrollToResults: true });
  });
  rows.addEventListener('click', (event) => {
    const button = event.target.closest('[data-directory-lead]')
      || event.target.closest('tr')?.querySelector('[data-directory-lead]');
    if (button) onOpenLead(button.dataset.directoryLead, button);
  });
  find('coverage-cities').addEventListener('click', (event) => {
    const button = event.target.closest('[data-coverage-city]');
    if (!button) return;
    const select = find('directory-city');
    const city = button.dataset.coverageCity;
    if (![...select.options].some((option) => option.value === city)) select.add(new Option(city, city));
    select.value = select.value === city ? '' : city;
    applyFilters();
    find('directory-list-title').scrollIntoView({ block: 'nearest', behavior: motion.matches ? 'instant' : 'smooth' });
  });

  return { load, showStats, showFacets, syncSelection };
}
