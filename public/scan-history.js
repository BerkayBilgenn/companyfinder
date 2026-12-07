const labels = {
  queued: 'Sırada',
  running: 'Çalışıyor',
  done: 'Tamamlandı',
  failed: 'Başarısız',
  interrupted: 'Kesildi',
};
const group = { queued: 'active', running: 'active', done: 'done', failed: 'attention', interrupted: 'attention' };
const format = new Intl.NumberFormat('tr-TR').format;

export function createScanHistory({ root, api, escape, icon, scanTitle, formatDate, formatDuration, renderLogs, loadScans, onLiveScan }) {
  const find = (id) => root.querySelector(`#${id}`);
  const list = find('history-list');
  const detail = find('history-detail');
  const notice = find('history-notice');
  const filter = find('history-filter');
  const refresh = find('history-refresh');
  let scans = [];
  let selected;
  let request;
  let refreshing;

  function status(scan) {
    return `<span class="management-status" data-state="${group[scan.status] || 'unknown'}">${escape(labels[scan.status] || scan.status || 'Bilinmiyor')}</span>`;
  }

  function matching() {
    return filter.value ? scans.filter((scan) => group[scan.status] === filter.value) : scans;
  }

  function updateSelection() {
    for (const button of list.querySelectorAll('[data-history-scan]')) {
      button.setAttribute('aria-pressed', String(button.dataset.historyScan === selected));
    }
  }

  function drawList(matches) {
    list.innerHTML = matches.map((scan) => `
      <li><button class="history-row" type="button" data-history-scan="${escape(scan.id)}" aria-pressed="${scan.id === selected}" aria-controls="history-inspection">
        <span class="history-row-main"><strong>${escape(scanTitle(scan))}</strong><small>${escape(formatDate(scan.createdAt))}</small></span>
        ${status(scan)}
      </button></li>`).join('');
  }

  function drawDetail(scan, body) {
    const date = formatDate(scan.createdAt);
    const elapsed = formatDuration(scan);
    detail.innerHTML = `
      <header class="history-detail-head">
        <div><h3 id="history-detail-title" tabindex="-1" aria-level="2">${escape(scanTitle(scan))}</h3><p>${escape([date, elapsed].filter(Boolean).join(' · '))}</p></div>
        ${status(scan)}
      </header>${body}`;
  }

  async function inspect(scan, { reveal = false } = {}) {
    request?.abort();
    const current = new AbortController();
    request = current;
    selected = scan.id;
    updateSelection();
    drawDetail(scan, '<p class="history-placeholder" role="status">Tarama ayrıntıları yükleniyor…</p>');
    if (reveal && matchMedia('(max-width: 760px)').matches) {
      const heading = find('history-detail-title');
      heading?.focus({ preventScroll: true });
      find('history-inspection')?.scrollIntoView({ block: 'start' });
    }
    try {
      const { scan: full, logs = [] } = await api(`/api/scans/${encodeURIComponent(scan.id)}`, { signal: current.signal });
      if (request !== current || root.hidden) return;
      const stats = full.stats || {};
      const focused = document.activeElement === find('history-detail-title');
      const measures = [['Bulunan firma', stats.leads], ['Yeni', stats.new], ['Güncellenen', stats.updated], ['Hata', stats.failed]];
      drawDetail(full, `
        <dl class="history-results">${measures.map(([label, value]) => `<div><dt>${label}</dt><dd>${format(Number(value) || 0)}</dd></div>`).join('')}</dl>
        ${full.error ? `<p class="history-error">${escape(full.error)}</p>` : ''}
        ${group[full.status] === 'active' ? `<button class="management-button management-primary history-live" type="button" data-live-scan="${escape(full.id)}">${icon('activity')} Canlı izle</button>` : ''}
        <div class="history-log">
          <div class="history-log-heading"><h4>İşlem günlüğü</h4><span>${format(logs.length)} satır</span></div>
          <div class="log-terminal" tabindex="0" aria-label="Tarama işlem günlüğü">${logs.length ? renderLogs(logs) : '<p class="history-no-logs">Bu tarama için günlük kaydı yok.</p>'}</div>
        </div>`);
      if (focused) find('history-detail-title').focus({ preventScroll: true });
    } catch (error) {
      if (!current.signal.aborted && request === current && !root.hidden) {
        drawDetail(scan, `<p class="history-error" role="status">${escape(error.message)}</p><button type="button" class="management-button history-retry" data-history-retry>Tekrar dene</button>`);
      }
    } finally {
      if (request === current) request = null;
    }
  }

  function show(items) {
    scans = items;
    if (root.hidden) return;
    filter.disabled = !scans.length;
    find('history-count').textContent = format(scans.length);
    find('history-done-count').textContent = format(scans.filter((scan) => scan.status === 'done').length);
    const matches = matching();
    const pick = matches.find((scan) => scan.id === selected) || matches[0];
    if (!pick) {
      request?.abort();
      selected = undefined;
      notice.hidden = true;
      drawList([]);
      detail.innerHTML = `<h3 id="history-detail-title" class="sr-only">Tarama ayrıntıları</h3>
        <p class="history-placeholder">${scans.length ? 'Bu durumla eşleşen tarama bulunamadı.' : 'Henüz tarama yok.'}</p>`;
      return;
    }
    notice.hidden = true;
    selected = pick.id;
    drawList(matches);
    inspect(pick);
  }

  async function load() {
    if (refreshing) return refreshing;
    refresh.disabled = true;
    notice.hidden = false;
    notice.textContent = 'Tarama kayıtları yükleniyor…';
    refreshing = (async () => {
      try {
        show(await loadScans());
      } catch {
        notice.hidden = false;
        notice.textContent = 'Tarama kayıtları yüklenemedi. Yenile ile tekrar dene.';
        if (!scans.length) detail.innerHTML = '<h3 id="history-detail-title" class="sr-only">Tarama ayrıntıları</h3><p class="history-placeholder">Tarama ayrıntıları yüklenemedi.</p>';
      } finally {
        refresh.disabled = false;
        refreshing = null;
      }
    })();
    return refreshing;
  }

  list.addEventListener('click', (event) => {
    const id = event.target.closest('[data-history-scan]')?.dataset.historyScan;
    const scan = scans.find((item) => item.id === id);
    if (scan) inspect(scan, { reveal: true });
  });
  detail.addEventListener('click', (event) => {
    const live = event.target.closest('[data-live-scan]');
    if (live) onLiveScan(live.dataset.liveScan);
    if (event.target.closest('[data-history-retry]')) {
      const scan = scans.find((item) => item.id === selected);
      if (scan) inspect(scan);
    }
  });
  filter.addEventListener('change', () => show(scans));
  refresh.addEventListener('click', load);

  return { load, show, cancel: () => request?.abort() };
}
