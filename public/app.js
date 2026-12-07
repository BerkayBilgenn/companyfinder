import { createStage } from './graph3d.js';
import { createScanHistory } from './scan-history.js';
import { createOpportunities } from './opportunities.js';
import { createDirectory } from './directory.js';
import { createNetworkLens } from './network.js';
import { createGlobeLens } from './globe.js';
import { createAtlasExplorer, displayPlace, filterCityLeads } from './atlas-explorer.js';
import { createAtlasOverview } from './atlas-overview.js';
import { buildCityIndex, buildSearchIndex } from './graph-data.js';
import { foldName } from './city-coords.js';
import { createCityMap, webgl2Available } from './map.js';
import { buildLeadFeatures, buildSectorCounts, countPending, filterLeadsBySector } from './map-layers.js';

/* ============================================================
   LeadForge Atlas controller
   Firma rehberi, 3B ağ ve şehir haritası.
   ============================================================ */

const STATUS_LABELS = {
  new: 'Yeni',
  contacted: 'İletişimde',
  qualified: 'Nitelikli',
  rejected: 'Elenen',
};

const SCAN_LABELS = {
  queued: 'sırada',
  running: 'taranıyor',
  done: 'bitti',
  failed: 'hata',
  interrupted: 'kesildi',
};

const KIND_LABELS = { lead: 'lead', sector: 'sektör', city: 'şehir' };
const SCAN_FORM_KEY = 'leadforge.atlas.scan';
const TERMINAL_SCAN = new Set(['done', 'failed', 'interrupted']);

const CITY_STATUS_LABELS = {
  none: 'konum yok',
  pending: 'çözülüyor',
  ok: 'hassas',
  city: 'şehir merkezi',
  failed: 'bulunamadı',
};

const state = {
  leads: [],
  loaded: false,
  view: 'directory',
  lens: null,
  lensReady: false,
  health: null,
  stats: null,
  facets: null,
  settings: null,
  scans: [],
  searchIndex: [],
  results: [],
  resultIndex: 0,
  inspectorLeadId: null,
  inspectorLead: null,
  inspectorTrigger: null,
  hubId: null,
  scan: null,
  scanLogs: [],
  scanSource: null,
  activeScanId: null,
  scanExpanded: true,
  scanMode: 'search',
  mapCity: null,
  cityMap: null,
  cityMapPromise: null,
  citySector: '',
  cityHeatmap: false,
  cityBuildings: true,
  cityPerspective: true,
  cityQuery: '',
  geocode: null,
  geocodeTimer: null,
  mapStatus: null,
};

const $ = (selector, root = document) => root.querySelector(selector);
const $$ = (selector, root = document) => [...root.querySelectorAll(selector)];

const esc = (value) => String(value ?? '').replace(/[&<>"']/g, (char) => ({
  '&': '&amp;',
  '<': '&lt;',
  '>': '&gt;',
  '"': '&quot;',
  "'": '&#39;',
}[char]));

const icon = (name) => `<svg aria-hidden="true"><use href="#i-${name}"></use></svg>`;

function safeUrl(value) {
  let text = String(value || '').trim();
  if (!text) return '';
  if (!/^[a-z][a-z0-9+.-]*:/i.test(text)) text = `https://${text.replace(/^\/+/, '')}`;
  try {
    const url = new URL(text);
    if (url.protocol === 'http:' || url.protocol === 'https:') return url.href;
  } catch {
    // invalid URL
  }
  return '';
}

const clamp = (value, min, max) => Math.min(max, Math.max(min, value));

/* ---------- formatting ---------- */

const dateFormat = new Intl.DateTimeFormat('tr-TR', {
  day: '2-digit',
  month: 'short',
  hour: '2-digit',
  minute: '2-digit',
});

const timeFormat = new Intl.DateTimeFormat('tr-TR', {
  hour: '2-digit',
  minute: '2-digit',
  second: '2-digit',
});

function formatDate(value) {
  if (!value) return '—';
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? '—' : dateFormat.format(date);
}

function formatTime(value) {
  if (!value) return '—';
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? '—' : timeFormat.format(date);
}

function formatDuration(scan) {
  if (!scan?.startedAt) return '';
  const start = new Date(scan.startedAt).getTime();
  const end = scan.finishedAt ? new Date(scan.finishedAt).getTime() : Date.now();
  const seconds = Math.max(0, Math.round((end - start) / 1000));
  if (seconds < 60) return `${seconds} sn`;
  return `${Math.floor(seconds / 60)} dk ${seconds % 60} sn`;
}

function formatBytes(bytes) {
  const value = Number(bytes) || 0;
  if (value < 1024) return `${value} B`;
  if (value < 1024 * 1024) return `${Math.round(value / 1024)} KB`;
  if (value < 1024 * 1024 * 1024) return `${(value / (1024 * 1024)).toFixed(1)} MB`;
  return `${(value / (1024 * 1024 * 1024)).toFixed(2)} GB`;
}

function scoreTier(score) {
  if (score >= 65) return 'high';
  if (score >= 35) return 'mid';
  return 'low';
}

/* ---------- api ---------- */

async function api(path, { method = 'GET', body, signal } = {}) {
  const response = await fetch(path, {
    method,
    signal,
    headers: body ? { 'content-type': 'application/json' } : undefined,
    body: body ? JSON.stringify(body) : undefined,
  });
  const text = await response.text();
  let data = null;
  try {
    data = text ? JSON.parse(text) : null;
  } catch {
    data = { error: text || `HTTP ${response.status}` };
  }
  if (!response.ok) {
    const error = new Error(data?.error || `HTTP ${response.status}`);
    error.status = response.status;
    throw error;
  }
  return data;
}

/* ---------- stage + lenses ---------- */

const directory = createDirectory({
  root: $('#directory'),
  api,
  icon,
  escape: esc,
  statuses: STATUS_LABELS,
  onOpenLead: (id, trigger) => openLead(id, { trigger }),
});

const opportunities = createOpportunities({
  root: $('#opportunity-page'),
  api,
  icon,
  escape: esc,
  onOpenLead: (id, trigger) => openLead(id, { trigger }),
});

const scanHistory = createScanHistory({
  root: $('#history-panel'),
  api,
  escape: esc,
  icon,
  scanTitle,
  formatDate,
  formatDuration,
  renderLogs,
  loadScans,
  onLiveScan: openScan,
});

const canvas = $('#stage');
const stage = createStage(canvas, {
  onHover: (hit, event) => showTooltip(hit, event),
  onHoverMove: (hit, event) => positionTooltip(event),
  onPick: (hit) => handlePick(hit),
  onBackground: () => hideTooltip(),
});

const network = createNetworkLens({ stage, webglCanvas: $('#network-webgl') });
const globe = createGlobeLens({ stage });
const atlasOverview = createAtlasOverview({
  canvas: $('#atlas-mini'),
  preview: $('#atlas-city-preview'),
  onAim: (coordinate) => {
    globe.aim(coordinate);
    syncAtlasSpin();
  },
});
const atlasExplorer = createAtlasExplorer({
  root: $('#atlas-index'),
  icon,
  escape: esc,
  onCity: (key) => enterCity(key),
  onHub: openHubById,
  onLead: (id, trigger) => openLead(id, { trigger }),
});

function toggleAtlasPanel(open) {
  document.body.classList.toggle('atlas-panel-open', open);
  $('#atlas-panel-toggle').setAttribute('aria-expanded', String(open));
}

function syncAtlasSpin() {
  $('#atlas-spin').setAttribute('aria-pressed', String(stage.getAutoRotate()));
}

function isAtlasView(view = state.view) {
  return view === 'map' || view === 'network';
}

function syncAtlasPanel() {
  const showingHub = !$('#hub-panel').hidden;
  $('#atlas-index').hidden = !isAtlasView() || Boolean(state.mapCity) || showingHub;
  const panel = state.mapCity ? 'city-panel' : showingHub ? 'hub-panel' : 'atlas-index';
  $('#atlas-panel-toggle').setAttribute('aria-controls', panel);
  $('#atlas-panel-toggle-label').textContent = state.mapCity ? 'Firmalar' : state.view === 'map' ? 'Konumlar' : 'Bağlantılar';
}

function syncAtlasScene() {
  const city = state.mapCity ? globe.getCity(state.mapCity) : null;
  const showingMap = state.view === 'map';
  const onAtlas = isAtlasView();
  $('#atlas-scene').hidden = !onAtlas;
  $('#atlas-overview').hidden = !showingMap;
  const mini = $('#atlas-mini');
  mini.tabIndex = city ? -1 : 0;
  mini.setAttribute('aria-label', city
    ? 'Şehirdeki firma konumları ve kameranın kapsadığı alan.'
    : 'Mini harita. Tıklayarak veya ok tuşlarıyla küreyi yönlendir.');
  $('#atlas-overview-credit').textContent = city ? 'Firma konumları' : 'Natural Earth';
  $('#atlas-scene-back').hidden = !city;
  $('#opportunity-atlas-back').hidden = state.view !== 'network';
  $('#atlas-scene-title').textContent = city ? displayPlace(city.city) : showingMap ? 'Dünya haritası' : 'Firma ağı';
  $('#atlas-scene-caption').hidden = Boolean(city);
  $('#atlas-scene-caption').textContent = showingMap ? 'Bir şehir seç ve firmalarını haritada incele.' : 'Bir sektörü veya şehri seçerek bağlantılarına odaklan.';
  $('#atlas-spin').hidden = Boolean(city);
  $('#atlas-perspective').hidden = !city;
  $('#atlas-perspective').setAttribute('aria-pressed', String(state.cityPerspective));
  $('#atlas-perspective').textContent = state.cityPerspective ? '3B' : '2B';
  $('#hud-hint').textContent = city ? 'Sürükle: kaydır · Sağ tuşla sürükle: eğ' : 'Sürükle: döndür · Kaydır: yakınlaştır';
  if (onAtlas && !city) {
    atlasExplorer.show(state.view, { cities: globe.getCities(), nodes: network.getNodes() });
    if (showingMap) atlasOverview.setWorld(globe.getCities());
  }
  syncAtlasSpin();
  syncAtlasPanel();
}

/* ---------- tooltip ---------- */

function showTooltip(hit, event) {
  const tooltip = $('#tooltip');
  if (!hit) {
    tooltip.hidden = true;
    return;
  }

  let html = '';
  if (hit.kind === 'lead') {
    const lead = hit.node.lead;
    html = `
      <div class="tt-title">${esc(lead.name || lead.domain)}</div>
      <div class="tt-meta">${esc(lead.domain)} · ${lead.score}/100 · ${esc(STATUS_LABELS[lead.status] || lead.status)}</div>
      <div class="tt-hint">tıkla · detay</div>`;
  } else if (hit.kind === 'hub') {
    html = `
      <div class="tt-title">${esc(hit.node.label)}</div>
      <div class="tt-meta">${hit.node.count} lead · ort. ${hit.node.avgScore}/100</div>
      <div class="tt-hint">tıkla · odağa al</div>`;
  } else if (hit.kind === 'city') {
    html = `
      <div class="tt-title">${esc(hit.city.city)}</div>
      <div class="tt-meta">${hit.city.count} lead · ort. ${hit.city.avgScore}/100</div>
      <div class="tt-hint">tıkla · şehir</div>`;
  }

  if (!html) {
    tooltip.hidden = true;
    return;
  }
  tooltip.innerHTML = html;
  tooltip.hidden = false;
  positionTooltip(event);
}

function positionTooltip(event) {
  const tooltip = $('#tooltip');
  if (!event || tooltip.hidden) return;
  const offset = 14;
  const rect = tooltip.getBoundingClientRect();
  let x = event.clientX + offset;
  let y = event.clientY + offset;
  if (x + rect.width > window.innerWidth - 8) x = event.clientX - rect.width - offset;
  if (y + rect.height > window.innerHeight - 8) y = event.clientY - rect.height - offset;
  tooltip.style.left = `${Math.max(8, x)}px`;
  tooltip.style.top = `${Math.max(8, y)}px`;
}

function hideTooltip() {
  const tooltip = $('#tooltip');
  if (tooltip) tooltip.hidden = true;
}

/* ---------- lens switching ---------- */

let managementReturn = '#/leads';

function lensHash() {
  if (state.view === 'directory') return '#/leads';
  if (state.view === 'opportunities') return '#/network';
  if (state.view === 'history' || state.view === 'settings') return managementReturn;
  return state.lens === 'map' ? '#/map' : '#/network/3d';
}

function syncStage() {
  if (document.hidden || state.mapCity || !isAtlasView()) stage.stop();
  else stage.start();
}

function setWorkspaceView(view) {
  const inDirectory = view === 'directory';
  const inOpportunities = view === 'opportunities';
  const onAtlas = isAtlasView(view);
  if (state.view === 'history' && view !== 'history') scanHistory.cancel();
  if (state.view !== view) toggleAtlasPanel(false);
  state.view = view;
  document.body.dataset.workspace = view;
  network.setActive(view === 'network');
  $('#directory').hidden = !inDirectory;
  $('#opportunity-page').hidden = !inOpportunities;
  $('#history-panel').hidden = view !== 'history';
  $('#settings-panel').hidden = view !== 'settings';
  opportunities.setActive(inOpportunities);
  canvas.hidden = !onAtlas || Boolean(state.mapCity);
  $('.vignette').hidden = true;
  $('#atlas-tools').hidden = !onAtlas;
  if (onAtlas) canvas.setAttribute('aria-label', view === 'map' ? '3B dünya haritası' : '3B firma ağı');
  $('#hud-stats').hidden = !onAtlas;
  $('#workspace-view-name').textContent = {
    directory: 'Firmalar', opportunities: 'Fırsatlar', network: '3B Ağ', map: 'Harita',
    history: 'Geçmiş', settings: 'Ayarlar',
  }[view];
  for (const item of ['history', 'settings']) {
    const control = $(`#${item}-open`);
    const selected = view === item;
    control.classList.toggle('is-active', selected);
    if (selected) control.setAttribute('aria-current', 'page');
    else control.removeAttribute('aria-current');
  }

  const link = $('#directory-nav');
  link.classList.toggle('is-active', inDirectory);
  if (inDirectory) link.setAttribute('aria-current', 'page');
  else link.removeAttribute('aria-current');

  const opportunityLink = $('#opportunity-nav');
  opportunityLink.classList.toggle('is-active', inOpportunities || view === 'network');
  if (inOpportunities) opportunityLink.setAttribute('aria-current', 'page');
  else if (view === 'network') opportunityLink.setAttribute('aria-current', 'location');
  else opportunityLink.removeAttribute('aria-current');

  for (const button of $$('.dock-btn')) {
    const active = button.dataset.lens === view;
    button.classList.toggle('is-active', active);
    button.setAttribute('aria-pressed', String(active));
  }
  syncAtlasScene();
  syncStage();
}

function activeLens() {
  return state.lens === 'map' ? globe : network;
}

function setLens(lens, { animate = true } = {}) {
  const next = lens === 'map' ? 'map' : 'network';
  const changed = state.lens !== next || state.view !== next;
  state.lens = next;

  const lensObject = activeLens();
  stage.setRenderer((frame) => {
    lensObject.render(frame);
    if (next === 'map') atlasOverview.setCamera(frame.camera);
  });
  stage.setHitTest(lensObject.hitTest);
  stage.setHome(lensObject.home);

  if (changed || !state.lensReady) {
    network.clearFocus();
    globe.clearFocus();
    stage.setAutoRotate(false);
    stage.setView(lensObject.home, { animate });
    state.lensReady = true;
    hideTooltip();
    $('#hub-panel').hidden = true;
    state.hubId = null;
  }

  setWorkspaceView(next);
}

function navigate(hash) {
  if (location.hash === hash) {
    applyRoute();
    return;
  }
  location.hash = hash;
}

function applyRoute() {
  const hash = location.hash || '#/leads';

  if (hash === '#/scans') {
    openHistory();
    return;
  }
  if (hash === '#/settings') {
    openSettings();
    return;
  }
  if (hash === '#/leads' || hash === '#/overview') {
    closeSheets();
    closeSearch();
    exitCity();
    setWorkspaceView('directory');
    directory.load({ animate: true });
    return;
  }
  if (hash === '#/network' || hash === '#/opportunities') {
    closeSheets();
    closeSearch();
    exitCity();
    setWorkspaceView('opportunities');
    return;
  }
  if (hash.startsWith('#/map/')) {
    closeSheets();
    closeSearch();
    let key = '';
    try {
      key = decodeURIComponent(hash.slice(6));
    } catch {
      key = '';
    }
    if (key) {
      enterCity(key, { push: false });
      return;
    }
  }
  if (hash === '#/map') {
    closeSheets();
    closeSearch();
    exitCity();
    setLens('map');
    return;
  }

  closeSheets();
  closeSearch();
  exitCity();
  setLens('network');
}

/* ---------- graph data ---------- */

function refreshGraph({ animate = true } = {}) {
  network.setData(state.leads, { animate });
  const hadCities = globe.getCities().length > 0;
  globe.setData(state.leads);
  if (!hadCities && state.view === 'map' && !state.mapCity && globe.getCities().length) {
    globe.resetView();
  }
  syncAtlasScene();
  state.searchIndex = buildSearchIndex(state.leads);
  updateHud();
  updateEmpty();
  updateCityFromLeads();
  if (!initializing) {
    directory.load();
    opportunities.refresh();
  }
}

async function loadLeads({ initial = false } = {}) {
  try {
    const data = await api('/api/leads?limit=500');
    state.leads = Array.isArray(data.items) ? data.items : [];
    state.loaded = true;
    refreshGraph({ animate: !initial });
    // The globe's home view follows the densest city, which is only known once
    // the first payload arrives. Without this, a direct #/map load keeps the
    // pre-data camera and can open on an empty hemisphere.
    if (initial && state.lens === 'map' && !state.mapCity) {
      stage.setView(globe.home, { animate: false });
    }
    refreshInspectorLocation();
  } catch (error) {
    state.loaded = true;
    toast(`Lead'ler yüklenemedi: ${error.message}`, 'err');
    updateEmpty();
  }
}

async function loadStats() {
  try {
    state.stats = await api('/api/stats');
    directory.showStats(state.stats);
    updateHud();
  } catch {
    // stats are decorative; the graph still works without them
  }
}

async function loadFacets() {
  try {
    state.facets = await api('/api/facets');
    directory.showFacets(state.facets);
    updateHud();
  } catch {
    // ignore
  }
}

function updateHud() {
  const stats = $('#hud-stats');
  if (!stats) return;
  if (!state.loaded) {
    stats.textContent = '—';
    return;
  }
  const total = state.stats?.total ?? state.leads.length;
  const sectors = state.facets?.sectors?.length
    ?? new Set(state.leads.map((lead) => lead.sector).filter(Boolean)).size;
  const cities = state.facets?.cities?.length
    ?? new Set(state.leads.map((lead) => lead.city).filter(Boolean)).size;
  const info = network.getInfo();
  const shown = info.truncated ? ` · ilk ${info.shown}` : '';
  stats.textContent = `${total} lead · ${sectors} sektör · ${cities} şehir${shown}`;
  stats.title = info.truncated
    ? `Toplam ${info.total} lead; grafikte en yüksek skorlu ${info.shown} tanesi gösteriliyor.`
    : 'Grafikteki tüm lead\'ler gösteriliyor.';
}

function updateEmpty() {
  const empty = $('#empty-state');
  if (!empty) return;
  empty.hidden = !(state.loaded && state.leads.length === 0);
}

/* ---------- selection ---------- */

function handlePick(hit) {
  hideTooltip();
  if (!hit) return;
  if (hit.kind === 'lead') openLead(hit.node.lead.id);
  else if (hit.kind === 'hub') openHubNode(hit.node);
  else if (hit.kind === 'city') openCityHub(hit.city);
}

function openHubNode(node) {
  if (!node) return;
  const leadNodes = network.getHubLeads(node.id);
  const leads = leadNodes.map((item) => item.lead);
  renderHubPanel({
    kind: node.type,
    label: node.label,
    leads,
    meta: `${leads.length} firma · ortalama skor ${node.avgScore}/100`,
  });
  network.setFocus(node.id);
  stage.setAutoRotate(false);
  syncAtlasSpin();
  toggleAtlasPanel(true);
}

function openHubById(id) {
  const node = network.getNodes().find((item) => item.id === id);
  if (!node) {
    toast('Hub bulunamadı.', 'warn');
    return;
  }
  if (state.view !== 'network' || state.mapCity) {
    exitCity();
    history.pushState(null, '', '#/network/3d');
    setLens('network');
  }
  openHubNode(node);
}

function openCityHub(city) {
  if (!city) return;
  enterCity(city.key);
}

function renderHubPanel({ kind, label, leads, meta }) {
  $('#hub-kind').textContent = kind === 'sector' ? 'Sektör kümesi' : 'Şehir kümesi';
  $('#hub-title').textContent = displayPlace(label);
  $('#hub-meta').textContent = meta;
  $('#hub-list').innerHTML = leads.length
    ? leads
      .slice()
      .sort((a, b) => (Number(b.score) || 0) - (Number(a.score) || 0))
      .map((lead) => {
        const score = Number(lead.score) || 0;
        return `
          <button class="hub-lead" type="button" data-lead-id="${esc(lead.id)}" data-tier="${scoreTier(score)}">
            <span class="hub-score">${score}</span>
            <span class="hub-lead-main">
              <strong>${esc(lead.name || lead.domain)}</strong>
              <small>${esc(lead.domain)}${lead.city ? ` · ${esc(lead.city)}` : ''}</small>
            </span>
            <span class="status-dot ${esc(lead.status || 'new')}" title="${esc(STATUS_LABELS[lead.status] || lead.status || '')}"></span>
          </button>`;
      })
      .join('')
    : '<p class="empty-line">Bu hub\'a bağlı lead yok.</p>';
  openSheet('hub-panel');
  state.hubId = kind === 'sector' ? `sector:${foldName(label)}` : `city:${foldName(label)}`;
}

function clearHubFocus() {
  network.clearFocus();
  globe.clearFocus();
  stage.setAutoRotate(false);
  state.hubId = null;
  $('#hub-panel').hidden = true;
  syncAtlasPanel();
  syncAtlasSpin();
}

/* ---------- city map ---------- */

let cityLoadTimer = null;
let cityBannerTimer = null;

function cityByKey(key) {
  const folded = String(key || '').trim();
  if (!folded) return null;
  return buildCityIndex(state.leads).find((city) => city.key === folded) || null;
}

function cityHash(key) {
  return key ? `#/map/${encodeURIComponent(key)}` : '#/map';
}

function currentCity() {
  return state.mapCity ? cityByKey(state.mapCity) : null;
}

function showCityOverlay() {
  const map = $('#city-map');
  const panel = $('#city-panel');
  if (map) map.hidden = false;
  if (panel) panel.hidden = false;
  const error = $('#city-map-error');
  if (error) error.hidden = true;
  const banner = $('#city-map-banner');
  if (banner) banner.hidden = true;
}

function setCityStatus(mode, message = '') {
  const loading = $('#city-map-loading');
  const error = $('#city-map-error');
  if (!loading || !error) return;
  loading.hidden = mode !== 'loading';
  error.hidden = mode !== 'error';
  $('#atlas-city-preview').hidden = mode === 'ready';
  document.body.classList.toggle('atlas-map-ready', mode === 'ready');
  if (mode !== 'ready') atlasOverview.redraw();
  if (cityLoadTimer) {
    clearTimeout(cityLoadTimer);
    cityLoadTimer = null;
  }
  if (mode === 'error') {
    const webgl = message === 'WEBGL2';
    $('#city-map-error-title').textContent = webgl ? 'WebGL2 gerekli' : 'Harita açılamadı';
    $('#city-map-error-text').textContent = webgl
      ? 'Tarayıcı 3B katmanı desteklemiyor. Firma konumları önizlemede kullanılabilir.'
      : 'Sokak katmanı yüklenemedi. Yerel firma konumları gösteriliyor.';
  }
}

function showCityBanner(message) {
  const banner = $('#city-map-banner');
  if (!banner) return;
  banner.textContent = message;
  banner.hidden = false;
  if (cityBannerTimer) clearTimeout(cityBannerTimer);
  cityBannerTimer = setTimeout(() => {
    banner.hidden = true;
    cityBannerTimer = null;
  }, 7000);
}

function ensureCityMap() {
  if (state.cityMap) return Promise.resolve(state.cityMap);
  if (state.cityMapPromise) return state.cityMapPromise;
  const container = $('#city-map-canvas');
  if (!container) return Promise.reject(new Error('Harita kapsayıcısı yok'));
  if (!webgl2Available()) {
    const error = new Error('WEBGL2');
    error.code = 'WEBGL2';
    return Promise.reject(error);
  }

  state.cityMapPromise = createCityMap({
    container,
    onLeadClick: (id) => openLead(id),
    onCamera: (view) => {
      if (state.mapCity) atlasOverview.setMapView(view);
    },
    onTileError: () => showCityBanner('Çevrimdışı: önbellekteki harita karoları gösteriliyor.'),
    onFatalError: (error) => {
      if (!state.mapCity) return;
      setCityStatus('error', error?.code === 'WEBGL2' ? 'WEBGL2' : (error?.message || 'Harita yüklenemedi.'));
    },
    onReady: () => {
      if (!state.mapCity) return;
      setCityStatus('ready');
      state.cityMap?.resize();
    },
  })
    .then((controller) => {
      state.cityMap = controller;
      return controller;
    })
    .finally(() => {
      state.cityMapPromise = null;
    });

  return state.cityMapPromise;
}

function stopGeocodePolling() {
  if (state.geocodeTimer) clearInterval(state.geocodeTimer);
  state.geocodeTimer = null;
}

function startGeocodePolling() {
  stopGeocodePolling();
  const tick = async () => {
    if (!state.mapCity || document.hidden) return;
    const before = state.geocode?.pending;
    const status = await loadGeocodeStatus();
    if (!status || !state.mapCity) return;
    if (typeof before === 'number' && status.pending < before) {
      await loadLeads({ initial: false });
      refreshInspectorLocation();
    }
  };
  state.geocodeTimer = setInterval(tick, 5000);
  tick();
}

async function loadGeocodeStatus() {
  try {
    state.geocode = await api('/api/geocode/status');
  } catch {
    return null;
  }
  renderCityGeocodeLine();
  renderGeocodeSettings();
  return state.geocode;
}

function renderCityGeocodeLine() {
  const city = currentCity();
  const text = $('#city-geocode-text');
  const button = $('#city-geocode-run');
  if (!city || !text) return;
  const pending = countPending(city.leads);
  const failed = city.leads.filter((lead) => lead.geocodeStatus === 'failed').length;
  const geocode = state.geocode;
  let label = 'konumlar hazır';
  let tone = 'ok';
  if (geocode?.paused) {
    label = `Nominatim bekliyor · ${pending} konum sırada`;
    tone = 'warn';
  } else if (pending) {
    label = `${pending} lead konumu çözülüyor…`;
    tone = 'run';
  } else if (failed) {
    label = `${failed} lead konumu bulunamadı`;
    tone = 'err';
  }
  text.textContent = label;
  const box = $('#city-geocode');
  if (box) box.dataset.tone = tone;
  if (button) button.hidden = !(pending || failed);
}

async function loadMapStatus() {
  try {
    state.mapStatus = await api('/api/map/status');
  } catch {
    state.mapStatus = null;
  }
  const cell = $('#settings-map-cache');
  if (!cell) return;
  cell.textContent = state.mapStatus
    ? `${formatBytes(state.mapStatus.cacheBytes)} · ${state.mapStatus.cacheFiles} dosya`
    : '—';
  cell.title = state.mapStatus
    ? `${state.mapStatus.hits} cache isabeti · ${state.mapStatus.misses} istek · ${state.mapStatus.errors} hata`
    : '';
}

function renderGeocodeSettings() {
  const badge = $('#settings-geocode-badge');
  if (!badge) return;
  const status = state.geocode;
  const cell = $('#settings-geocode-status');
  const chips = $('#settings-geocode-chips');
  if (!status) {
    badge.textContent = '—';
    badge.className = 'badge';
    if (cell) cell.textContent = '—';
    if (chips) chips.innerHTML = '';
    return;
  }
  const active = status.running || status.queued > 0 || status.pending > 0;
  badge.textContent = status.paused ? 'duraklatıldı' : active ? 'çalışıyor' : 'hazır';
  badge.className = `badge ${status.paused || active ? 'run' : 'ok'}`;
  if (cell) {
    if (status.paused) cell.textContent = `Nominatim bekliyor · ${Math.ceil((status.pausedForMs || 0) / 1000)} sn`;
    else if (status.queued) cell.textContent = `${status.queued} sırada`;
    else if (status.pending) cell.textContent = `${status.pending} bekliyor`;
    else if (status.lastError) cell.textContent = status.lastError;
    else cell.textContent = 'boşta';
  }
  if (chips) {
    const parts = [
      ['hassas', status.ok, 'lime'],
      ['şehir', status.city, ''],
      ['bekleyen', status.pending, 'amber'],
      ['başarısız', status.failed, 'red'],
    ];
    chips.innerHTML = parts
      .map(([label, value, tone]) => `<span class="chip ${tone}">${label} <b>${Number(value) || 0}</b></span>`)
      .join('');
  }
}

async function runGeocode({ retry = false } = {}) {
  const buttons = ['#settings-geocode-run', '#settings-geocode-retry', '#city-geocode-run']
    .map((selector) => $(selector))
    .filter(Boolean);
  for (const button of buttons) button.disabled = true;
  try {
    const result = await api('/api/geocode', { method: 'POST', body: { retry, limit: 500 } });
    state.geocode = result.status || state.geocode;
    toast(
      result.queued ? `${result.queued} lead konum kuyruğuna alındı.` : 'Konum kuyruğunda bekleyen lead yok.',
      result.queued ? 'ok' : 'info',
    );
    renderCityGeocodeLine();
    renderGeocodeSettings();
  } catch (error) {
    toast(error.message, 'err');
  } finally {
    for (const button of buttons) button.disabled = false;
  }
}

function renderCityPanel() {
  const city = currentCity();
  if (!city) return;

  const sectors = buildSectorCounts(city.leads);
  if (state.citySector && !sectors.some((entry) => entry.sector === state.citySector)) {
    state.citySector = '';
    state.cityMap?.setSector('');
  }
  const filtered = filterCityLeads(filterLeadsBySector(city.leads, state.citySector), state.cityQuery);
  atlasOverview.setCity(city.coord, buildLeadFeatures(filtered, { cityCoord: city.coord }).features, state.inspectorLeadId);
  const title = $('#city-title');
  if (title) title.textContent = displayPlace(city.city);
  const meta = $('#city-meta');
  if (meta) {
    meta.textContent = `${city.count} firma · Ortalama skor ${city.avgScore}/100`;
  }

  const sectorsBox = $('#city-sectors');
  const options = [new Option('Tüm sektörler', ''), ...sectors.map(({ sector, count }) => new Option(`${sector} · ${count}`, sector))];
  sectorsBox.replaceChildren(...options);
  sectorsBox.value = state.citySector;
  sectorsBox.disabled = sectors.length === 0;

  const list = $('#city-list');
  if (list) {
    list.innerHTML = filtered.length
      ? filtered.map((lead) => {
        const score = Number(lead.score) || 0;
        const selected = state.inspectorLeadId === lead.id ? ' selected' : '';
        const location = lead.geocodeStatus === 'pending'
          ? ' · konum çözülüyor'
          : lead.geocodeStatus === 'failed'
            ? ' · konum yok'
            : '';
        return `
          <button class="hub-lead city-lead${selected}" type="button" data-city-lead="${esc(lead.id)}" data-tier="${scoreTier(score)}">
            <span class="hub-score">${score}</span>
            <span class="hub-lead-main">
              <strong>${esc(lead.name || lead.domain)}</strong>
              <small>${esc(lead.domain)}${location}</small>
            </span>
            <span class="status-dot ${esc(lead.status || 'new')}" title="${esc(STATUS_LABELS[lead.status] || lead.status || '')}"></span>
          </button>`;
      }).join('')
      : '<p class="atlas-index-empty">Eşleşen firma yok.</p>';
  }

  const note = $('#city-foot-note');
  if (note) note.textContent = `${filtered.length} / ${city.count} firma`;
  const heatmap = $('#city-heatmap');
  if (heatmap) heatmap.checked = state.cityHeatmap;
  const buildings = $('#city-buildings');
  if (buildings) buildings.checked = state.cityBuildings;
  renderCityGeocodeLine();
}

function updateCityFromLeads() {
  if (!state.mapCity) return;
  const city = currentCity();
  if (!city) {
    exitCity();
    return;
  }
  state.cityMap?.update({ city: city.city, leads: city.leads, cityCoord: city.coord });
  renderCityPanel();
}

function refreshInspectorLocation() {
  const id = state.inspectorLeadId;
  if (!id) return;
  const lead = state.leads.find((item) => item.id === id);
  const cell = $('#ins-location');
  if (!lead || !cell) return;
  const hasCoord = lead.lat !== null && lead.lat !== undefined && lead.lon !== null && lead.lon !== undefined;
  cell.textContent = hasCoord
    ? `${Number(lead.lat).toFixed(4)}, ${Number(lead.lon).toFixed(4)}`
    : CITY_STATUS_LABELS[lead.geocodeStatus] || lead.geocodeStatus || '—';
  cell.title = lead.geocodeLabel || '';
}

async function enterCity(key, { push = true, force = false } = {}) {
  const city = cityByKey(key);
  if (!city) {
    toast('Şehir bulunamadı.', 'warn');
    if (location.hash.startsWith('#/map/')) history.replaceState(null, '', '#/map');
    return;
  }
  if (state.mapCity === city.key && !force) {
    renderCityPanel();
    return;
  }

  const changed = state.mapCity !== city.key;
  state.mapCity = city.key;
  if (changed) {
    state.citySector = '';
    state.cityQuery = '';
    $('#city-filter').value = '';
    atlasOverview.setMapView(null);
    toggleAtlasPanel(false);
  }
  document.body.classList.add('city-mode');
  showCityOverlay();
  setLens('map');
  stage.stop();

  if (push) {
    const hash = cityHash(city.key);
    if (location.hash !== hash) history.pushState(null, '', hash);
  }

  renderCityPanel();
  setCityStatus('loading');
  startGeocodePolling();

  if (cityLoadTimer) clearTimeout(cityLoadTimer);
  cityLoadTimer = setTimeout(() => {
    if (state.mapCity === city.key && !state.cityMap?.isLoaded()) {
      setCityStatus('error', 'Harita zaman aşımına uğradı. Bağlantıyı ve yerel önbelleği kontrol et.');
    }
  }, 22000);

  try {
    const controller = await ensureCityMap();
    if (state.mapCity !== city.key) return;
    controller.setHeatmap(state.cityHeatmap);
    controller.setBuildings(state.cityBuildings);
    controller.setPerspective(state.cityPerspective);
    controller.show({ city: city.city, leads: city.leads, cityCoord: city.coord });
    controller.setSector(state.citySector);
    controller.setQuery(state.cityQuery);
    controller.resize();
    requestAnimationFrame(() => controller.resize());
    if (controller.isLoaded()) setCityStatus('ready');
    loadGeocodeStatus();
    loadMapStatus();
  } catch (error) {
    if (state.mapCity !== city.key) return;
    setCityStatus('error', error.code === 'WEBGL2' ? 'WEBGL2' : error.message);
  }
}

function exitCity() {
  const was = Boolean(state.mapCity);
  state.mapCity = null;
  state.citySector = '';
  stopGeocodePolling();
  if (cityLoadTimer) {
    clearTimeout(cityLoadTimer);
    cityLoadTimer = null;
  }
  document.body.classList.remove('city-mode', 'atlas-map-ready');
  for (const id of ['city-map', 'city-panel', 'city-map-error', 'city-map-loading', 'city-map-banner', 'map-tooltip']) {
    const element = document.getElementById(id);
    if (element) element.hidden = true;
  }
  state.cityMap?.hide();
  if (was && location.hash.startsWith('#/map/')) {
    history.replaceState(null, '', '#/map');
  }
  if (was) {
    toggleAtlasPanel(false);
    setWorkspaceView('map');
  }
}

async function retryCityMap() {
  const key = state.mapCity;
  if (!key) return;
  setCityStatus('loading');
  try {
    state.cityMap?.destroy();
  } catch {
    // the map may already be torn down
  }
  state.cityMap = null;
  state.cityMapPromise = null;
  await enterCity(key, { push: false, force: true });
}

/* ---------- inspector ---------- */

let inspectorRequest = 0;

async function openLead(id, { refresh = false, trigger } = {}) {
  const request = ++inspectorRequest;
  let lead = state.leads.find((item) => item.id === id);
  if (!lead || refresh) {
    try {
      lead = await api(`/api/leads/${encodeURIComponent(id)}`);
    } catch (error) {
      if (request === inspectorRequest) toast(error.message, 'err');
      return;
    }
  }
  if (request !== inspectorRequest) return;
  state.inspectorLeadId = lead.id;
  if (!refresh) state.inspectorTrigger = trigger || null;
  directory.syncSelection(lead.id);
  renderInspector(lead);
  state.cityMap?.setSelected(lead.id);
  if (state.mapCity) renderCityPanel();
  const inspector = $('#inspector');
  inspector.hidden = false;
  inspector.setAttribute('aria-hidden', 'false');
  document.body.classList.add('inspector-open');
  if (trigger) $('#inspector-close')?.focus({ preventScroll: true });
  if (window.innerWidth < 900 && state.view === 'directory') closeSheets();
}

function closeInspector() {
  inspectorRequest += 1;
  const trigger = state.inspectorTrigger;
  state.inspectorLeadId = null;
  state.inspectorLead = null;
  state.inspectorTrigger = null;
  directory.syncSelection(null);
  state.cityMap?.setSelected(null);
  const inspector = $('#inspector');
  inspector.hidden = true;
  inspector.setAttribute('aria-hidden', 'true');
  inspector.innerHTML = '';
  document.body.classList.remove('inspector-open');
  if (state.mapCity) renderCityPanel();
  if (trigger && state.view === 'directory') {
    const replacement = $$('[data-directory-lead]').find((button) => button.dataset.directoryLead === trigger.dataset.directoryLead);
    (replacement || $('#directory-search')).focus({ preventScroll: true });
  } else if (trigger && state.view === 'opportunities') {
    const replacement = $$('[data-opportunity-lead]').find((button) => button.dataset.opportunityLead === trigger.dataset.opportunityLead);
    (trigger.isConnected ? trigger : replacement || $('#opportunity-sector')).focus({ preventScroll: true });
  } else if (trigger && isAtlasView()) {
    const cityLead = trigger.dataset.cityLead;
    const replacement = cityLead && $$('[data-city-lead]').find((button) => button.dataset.cityLead === cityLead);
    const target = trigger.isConnected ? trigger : replacement;
    if (target?.getClientRects().length) target.focus({ preventScroll: true });
    else if ($('#atlas-panel-toggle').getClientRects().length) $('#atlas-panel-toggle').focus();
  }
}

function renderInspector(lead) {
  state.inspectorLead = lead;
  const score = Number(lead.score) || 0;
  const website = safeUrl(lead.website) || safeUrl(lead.domain);
  const statusOptions = Object.entries(STATUS_LABELS)
    .map(([value, label]) => `<option value="${value}" ${lead.status === value ? 'selected' : ''}>${label}</option>`)
    .join('');

  const contactRows = [];
  if (lead.email) {
    contactRows.push(`<div class="contact-row"><span class="k">e-posta</span><a class="v" href="mailto:${esc(lead.email)}">${esc(lead.email)}</a></div>`);
  }
  if (lead.phone) {
    contactRows.push(`<div class="contact-row"><span class="k">telefon</span><a class="v" href="tel:${esc(lead.phone.replace(/\s+/g, ''))}">${esc(lead.phone)}</a></div>`);
  }
  if (website) {
    contactRows.push(`<div class="contact-row"><span class="k">site</span><a class="v" href="${esc(website)}" target="_blank" rel="noreferrer">${esc(lead.domain || website)}</a></div>`);
  }
  if (lead.address) {
    contactRows.push(`<div class="contact-row"><span class="k">adres</span><span class="v">${esc(lead.address)}</span></div>`);
  }
  if (!contactRows.length) {
    contactRows.push('<div class="contact-row"><span class="k">—</span><span class="v">İletişim bilgisi yok</span></div>');
  }

  const tags = (lead.tags || []).map((tag) => `<span class="tag">${esc(tag)}</span>`).join('')
    || '<span class="tag-empty">etiket yok</span>';

  const breakdown = (lead.scoreBreakdown || []).map((item) => {
    const points = Number(item.points) || 0;
    const earned = Number(item.earned) || 0;
    const pct = points ? Math.round((earned / points) * 100) : 0;
    return `
      <div class="bar-row" data-ok="${earned > 0}">
        <span class="bar-label">${esc(item.label)}</span>
        <span class="bar-points">${earned}/${points}</span>
        <span class="bar-track"><i style="--w:${pct}%"></i></span>
      </div>`;
  }).join('') || '<p class="empty-line">Skor kırılımı yok.</p>';

  const opportunities = (lead.opportunities || []).map((item) => `<div class="opp">${esc(item)}</div>`).join('')
    || '<p class="empty-line">Eksik yok.</p>';

  const sources = (lead.sources || [])
    .map((source) => safeUrl(source.url))
    .filter(Boolean)
    .slice(0, 4)
    .map((url) => `<a class="source-link" href="${esc(url)}" target="_blank" rel="noreferrer">${esc(url)}</a>`)
    .join('');

  const obsidian = /^obsidian:\/\//i.test(String(lead.obsidianUri || ''))
    ? `<a class="btn btn-ghost btn-sm" href="${esc(lead.obsidianUri)}">${icon('external')}Obsidian</a>`
    : '';

  const hasCoord = lead.lat !== null && lead.lat !== undefined && lead.lon !== null && lead.lon !== undefined;
  const locationValue = hasCoord
    ? `${Number(lead.lat).toFixed(4)}, ${Number(lead.lon).toFixed(4)}`
    : CITY_STATUS_LABELS[lead.geocodeStatus] || lead.geocodeStatus || '—';
  const cityButton = lead.city
    ? `<button class="btn btn-ghost btn-sm inspector-map-btn" type="button" data-inspector-map="${esc(foldName(lead.city))}">${icon('pin')}Şehir haritasında aç</button>`
    : '';

  $('#inspector').innerHTML = `
    <div class="inspector-head">
      <div class="inspector-title">
        <span class="eyebrow">LEAD</span>
        <h2>${esc(lead.name || lead.domain)}</h2>
        ${website ? `<a class="inspector-domain" href="${esc(website)}" target="_blank" rel="noreferrer">${esc(lead.domain || website)}${icon('external')}</a>` : ''}
      </div>
      <button class="icon-btn" id="inspector-close" type="button" aria-label="Detayı kapat">${icon('x')}</button>
    </div>

    <div class="inspector-score">
      <div class="score-dial" style="--p:${clamp(score, 0, 100)}%">
        <strong>${score}</strong><small>/100</small>
      </div>
      <div class="score-side">
        <select class="status-select" id="lead-status" aria-label="Lead durumu">${statusOptions}</select>
        <span class="score-note">${esc(lead.sector || 'sektör yok')}${lead.city ? ` · ${esc(lead.city)}` : ''}</span>
      </div>
    </div>

    <div class="inspector-body">
      <section class="ins-section">
        <h3>İletişim</h3>
        ${contactRows.join('')}
      </section>

      <section class="ins-section">
        <h3>Etiketler</h3>
        <div class="tag-row">${tags}</div>
        <label class="field">
          <span>virgülle ayır</span>
          <input id="lead-tags" type="text" value="${esc((lead.tags || []).join(', '))}" placeholder="sıcak, istanbul, yüksek skor">
        </label>
      </section>

      <section class="ins-section">
        <h3>Notlar</h3>
        <label class="field">
          <span>özel not</span>
          <textarea id="lead-notes" rows="4" placeholder="Görüşme notu, teklif detayı…">${esc(lead.notes || '')}</textarea>
        </label>
      </section>

      <section class="ins-section">
        <h3>Fırsatlar</h3>
        ${opportunities}
      </section>

      <section class="ins-section">
        <h3>Skor kırılımı</h3>
        ${breakdown}
      </section>

      <section class="ins-section">
        <h3>Kayıt</h3>
        <div class="ins-meta">
          <div class="kv"><span>Konum</span><span id="ins-location" title="${esc(lead.geocodeLabel || '')}">${esc(locationValue)}</span></div>
          <div class="kv"><span>İlk görülme</span><span>${formatDate(lead.firstSeenAt)}</span></div>
          <div class="kv"><span>Son görülme</span><span>${formatDate(lead.lastSeenAt)}</span></div>
          <div class="kv"><span>Kaynak</span><span>${(lead.sources || []).length} tarama</span></div>
          <div class="kv"><span>Dil</span><span>${esc(lead.language || '—')}</span></div>
        </div>
        ${cityButton}
        ${sources ? `<div style="margin-top:8px">${sources}</div>` : ''}
      </section>
    </div>

    <div class="inspector-foot">
      <button class="btn btn-danger btn-sm" id="lead-delete" type="button">${icon('trash')}Sil</button>
      <div class="inspector-actions">
        ${obsidian}
        <button class="btn btn-primary btn-sm" id="lead-save" type="button">${icon('save')}Kaydet</button>
      </div>
    </div>`;
}

async function saveInspectorLead() {
  const id = state.inspectorLeadId;
  if (!id) return;
  const button = $('#lead-save');
  const original = button?.innerHTML;
  if (button) {
    button.disabled = true;
    button.innerHTML = `${icon('sync')}Kaydediliyor…`;
  }

  try {
    const result = await api(`/api/leads/${encodeURIComponent(id)}`, {
      method: 'PATCH',
      body: {
        status: $('#lead-status').value,
        notes: $('#lead-notes').value,
        tags: $('#lead-tags').value.split(',').map((tag) => tag.trim()).filter(Boolean).slice(0, 30),
      },
    });
    const updated = result.lead;
    state.leads = state.leads.map((lead) => (lead.id === updated.id ? updated : lead));
    refreshGraph();
    if (state.inspectorLeadId === id) renderInspector(updated);
    toast('Lead güncellendi.', 'ok');
    if (result.syncError) toast(`Obsidian: ${result.syncError}`, 'warn');
  } catch (error) {
    toast(error.message, 'err');
  } finally {
    const current = $('#lead-save');
    if (current) {
      current.disabled = false;
      current.innerHTML = original || `${icon('save')}Kaydet`;
    }
  }
}

async function deleteInspectorLead() {
  const lead = state.inspectorLead;
  if (!lead) return;
  if (!window.confirm(`"${lead.name || lead.domain}" silinsin mi? Bu işlem Obsidian notunu da kaldırır.`)) return;

  try {
    await api(`/api/leads/${encodeURIComponent(lead.id)}`, { method: 'DELETE' });
    state.leads = state.leads.filter((item) => item.id !== lead.id);
    if (state.inspectorLeadId === lead.id) closeInspector();
    refreshGraph();
    loadStats();
    loadFacets();
    toast('Lead silindi.', 'ok');
  } catch (error) {
    toast(error.message, 'err');
  }
}

/* ---------- sheets ---------- */

function closeSheets() {
  if (!$('#hub-panel').hidden) network.clearFocus();
  $('#hub-panel').hidden = true;
  state.hubId = null;
  syncAtlasPanel();
}

function openSheet(id) {
  closeSheets();
  const panel = document.getElementById(id);
  if (panel) panel.hidden = false;
  syncAtlasPanel();
}

function openManagement(view) {
  if (state.view !== 'history' && state.view !== 'settings') {
    managementReturn = state.mapCity ? cityHash(state.mapCity) : lensHash();
  }
  closeSearch();
  closeSheets();
  exitCity();
  setWorkspaceView(view);
}

function exitManagement() {
  history.replaceState(null, '', managementReturn);
  applyRoute();
}

/* ---------- search palette ---------- */

function openSearch() {
  closeSheets();
  const panel = $('#search-panel');
  panel.hidden = false;
  const input = $('#search-input');
  input.value = '';
  state.resultIndex = 0;
  renderSearchResults();
  setTimeout(() => input.focus({ preventScroll: true }), 30);
}

function closeSearch() {
  const panel = $('#search-panel');
  if (panel.hidden) return;
  panel.hidden = true;
}

function defaultSearchItems() {
  const hubs = state.searchIndex.filter((item) => item.kind !== 'lead').slice(0, 5);
  const leads = state.searchIndex.filter((item) => item.kind === 'lead').slice(0, 5);
  return [...hubs, ...leads];
}

function filterSearch(query) {
  const folded = foldName(query);
  if (!folded) return defaultSearchItems();
  const tokens = folded.split(' ').filter(Boolean);
  const results = [];
  for (const item of state.searchIndex) {
    let matches = true;
    for (const token of tokens) {
      if (!item.haystack.includes(token)) {
        matches = false;
        break;
      }
    }
    if (matches) results.push(item);
    if (results.length >= 12) break;
  }
  return results;
}

function renderSearchResults() {
  const input = $('#search-input');
  const items = filterSearch(input.value);
  state.results = items;
  if (state.resultIndex >= items.length) state.resultIndex = 0;

  const results = $('#search-results');
  if (!items.length) {
    results.innerHTML = '<div class="palette-empty">Sonuç yok. Farklı bir kelime dene.</div>';
  } else {
    results.innerHTML = items.map((item, index) => {
      const score = item.kind === 'lead' ? (Number(item.lead.score) || 0) : '';
      return `
        <button class="result-item ${index === state.resultIndex ? 'selected' : ''}" type="button" data-index="${index}">
          <span class="result-kind ${esc(item.kind)}">${KIND_LABELS[item.kind] || esc(item.kind)}</span>
          <span class="result-main">
            <strong>${esc(item.label)}</strong>
            <small>${esc(item.meta)}</small>
          </span>
          <span class="result-score">${score}</span>
        </button>`;
    }).join('');
  }

  $('#search-count').textContent = items.length ? `${items.length} sonuç` : '0 sonuç';
}

function highlightResults() {
  const items = $$('.result-item', $('#search-results'));
  for (const item of items) {
    const selected = Number(item.dataset.index) === state.resultIndex;
    item.classList.toggle('selected', selected);
    if (selected) item.scrollIntoView({ block: 'nearest' });
  }
}

function chooseResult(item) {
  if (!item) return;
  closeSearch();

  if (item.kind === 'lead') {
    openLead(item.lead.id);
    return;
  }

  if (item.kind === 'sector') {
    openHubById(item.id);
    return;
  }

  if (item.kind === 'city') {
    const key = item.id.startsWith('city:') ? item.id.slice(5) : foldName(item.label);
    const city = cityByKey(key);
    if (city) {
      enterCity(key);
    } else {
      openHubById(item.id);
    }
  }
}

/* ---------- scan modal ---------- */

function openScanModal() {
  closeSheets();
  closeSearch();
  restoreScanForm();
  setScanMode(state.scanMode);
  $('#scan-modal').hidden = false;
  $('#overlay').hidden = false;
  setTimeout(() => $('#scan-query').focus({ preventScroll: true }), 30);
}

function closeScanModal() {
  $('#scan-modal').hidden = true;
  $('#overlay').hidden = true;
}

function setScanMode(mode) {
  state.scanMode = mode === 'urls' ? 'urls' : 'search';
  for (const button of $$('.seg')) {
    const active = button.dataset.mode === state.scanMode;
    button.classList.toggle('active', active);
    button.setAttribute('aria-selected', String(active));
  }
  $('#search-fields').hidden = state.scanMode !== 'search';
  $('#urls-field').hidden = state.scanMode !== 'urls';
}

function rememberScanForm(payload) {
  try {
    localStorage.setItem(SCAN_FORM_KEY, JSON.stringify(payload));
  } catch {
    // private mode / disabled storage is fine
  }
}

function restoreScanForm() {
  let saved = null;
  try {
    saved = JSON.parse(localStorage.getItem(SCAN_FORM_KEY) || 'null');
  } catch {
    saved = null;
  }
  if (!saved) return;
  state.scanMode = saved.mode === 'urls' ? 'urls' : 'search';
  if (saved.query) $('#scan-query').value = saved.query;
  if (saved.location) $('#scan-location').value = saved.location;
  if (Array.isArray(saved.urls) && saved.urls.length) $('#scan-urls').value = saved.urls.join('\n');
  if (saved.limit) $('#scan-limit').value = saved.limit;
  if (saved.maxPages !== undefined) $('#scan-max-pages').value = saved.maxPages;
  if (saved.skipKnown !== undefined) $('#scan-skip-known').checked = Boolean(saved.skipKnown);
  if (saved.skipDirectories !== undefined) $('#scan-skip-directories').checked = Boolean(saved.skipDirectories);
}

async function submitScan(event) {
  event.preventDefault();
  const mode = state.scanMode;
  const query = $('#scan-query').value.trim();
  const location = $('#scan-location').value.trim();
  const urls = $('#scan-urls').value
    .split(/[\n,]+/)
    .map((url) => url.trim())
    .filter(Boolean)
    .slice(0, 50);

  if (mode === 'search' && !query) {
    toast('Arama sorgusu gerekli.', 'warn');
    $('#scan-query').focus();
    return;
  }
  if (mode === 'urls' && !urls.length) {
    toast('En az bir URL gir.', 'warn');
    $('#scan-urls').focus();
    return;
  }

  const payload = {
    mode,
    query,
    location,
    urls,
    limit: Number($('#scan-limit').value) || 10,
    maxPages: Number($('#scan-max-pages').value) || 0,
    skipKnown: $('#scan-skip-known').checked,
    skipDirectories: $('#scan-skip-directories').checked,
  };

  const button = $('#scan-submit');
  const original = button.innerHTML;
  button.disabled = true;
  button.innerHTML = `${icon('sync')}Başlatılıyor…`;

  try {
    const data = await api('/api/scans', { method: 'POST', body: payload });
    rememberScanForm(payload);
    closeScanModal();
    state.scanExpanded = true;
      await openScan(data.scan.id);
    toast('Tarama başladı.', 'ok');
  } catch (error) {
    if (error.status === 409) {
      toast('Zaten aktif bir tarama var; canlı akışa bağlanıyorum.', 'warn');
      closeScanModal();
      const health = await loadHealth();
      if (health?.activeScanId) await openScan(health.activeScanId);
    } else {
      toast(error.message, 'err');
    }
  } finally {
    button.disabled = false;
    button.innerHTML = original;
  }
}

/* ---------- scan HUD + SSE ---------- */

function scanTitle(scan) {
  if (!scan) return '—';
  if (scan.query) return scan.location ? `${scan.query} · ${scan.location}` : scan.query;
  if (Array.isArray(scan.urls) && scan.urls.length) return `${scan.urls.length} URL taraması`;
  return 'Tarama';
}

function scanChips(stats = {}) {
  const parts = [
    ['keşif', stats.discovered, ''],
    ['işlenen', stats.processed, ''],
    ['lead', stats.leads, 'lime'],
    ['yeni', stats.new, 'lime'],
    ['güncel', stats.updated, ''],
    ['hata', stats.failed, Number(stats.failed) ? 'red' : ''],
    ['atlanan', stats.skipped, ''],
  ].filter(([, value]) => Number(value) > 0);

  if (!parts.length) return '<span class="chip">henüz veri yok</span>';
  return parts
    .map(([label, value, tone]) => `<span class="chip ${tone}">${label} <b>${Number(value)}</b></span>`)
    .join('');
}

function renderLogs(logs = []) {
  if (!logs.length) return '<div class="log-line"><span class="lm">henüz log yok</span></div>';
  return logs.map((log) => `
    <div class="log-line ${esc(log.level)}">
      <span class="lt">${formatTime(log.createdAt)}</span>
      <span class="ll">${esc(log.level)}</span>
      <span class="lm">${esc(log.message)}</span>
    </div>`).join('');
}

function renderScanLogs() {
  const terminal = $('#scan-hud-log');
  if (!terminal) return;
  const atBottom = terminal.scrollHeight - terminal.scrollTop - terminal.clientHeight < 40;
  terminal.innerHTML = renderLogs(state.scanLogs.slice(-200));
  if (atBottom) terminal.scrollTop = terminal.scrollHeight;
}

function renderScanHud() {
  const hud = $('#scan-hud');
  if (!state.scan) {
    hud.hidden = true;
    return;
  }

  hud.hidden = false;
  hud.classList.toggle('collapsed', !state.scanExpanded);

  const scan = state.scan;
  const stats = scan.stats || {};
  $('#scan-hud-title').textContent = scanTitle(scan);

  const badge = $('#scan-hud-status');
  badge.textContent = SCAN_LABELS[scan.status] || scan.status || 'hazır';
  badge.className = `badge ${
    scan.status === 'done' ? 'ok' : scan.status === 'failed' || scan.status === 'interrupted' ? 'err' : 'run'
  }`;

  const bar = $('#scan-hud-bar');
  const total = Number(stats.discovered) || 0;
  const processed = Number(stats.processed) || 0;
  const running = scan.status === 'queued' || scan.status === 'running';
  const pct = scan.status === 'done'
    ? 100
    : total > 0
      ? clamp((processed / total) * 100, 2, 100)
      : 0;
  bar.style.width = `${pct}%`;
  bar.classList.toggle('indeterminate', running && total === 0);

  $('#scan-hud-stats').innerHTML = scanChips(stats);
  renderScanLogs();
}

function detachScan() {
  if (state.scanSource) {
    state.scanSource.close();
    state.scanSource = null;
  }
  state.activeScanId = null;
}

async function openScan(scanId) {
  detachScan();
  let detail;
  try {
    detail = await api(`/api/scans/${encodeURIComponent(scanId)}`);
  } catch (error) {
    toast(error.message, 'err');
    return;
  }

  state.scan = detail.scan;
  state.scanLogs = detail.logs || [];
  state.activeScanId = scanId;
  renderScanHud();

  if (!TERMINAL_SCAN.has(detail.scan.status)) {
    attachScanStream(scanId);
  }
}

function attachScanStream(scanId) {
  if (state.scanSource) state.scanSource.close();
  const source = new EventSource(`/api/scans/${encodeURIComponent(scanId)}/events`);
  state.scanSource = source;

  source.addEventListener('snapshot', (event) => {
    const data = JSON.parse(event.data);
    state.scan = data.scan;
    state.scanLogs = data.logs || [];
    state.activeScanId = scanId;
    renderScanHud();
  });

  source.addEventListener('status', (event) => {
    const data = JSON.parse(event.data);
    if (state.scan) state.scan = { ...state.scan, status: data.status, stats: data.stats || state.scan.stats };
    renderScanHud();
  });

  source.addEventListener('log', (event) => {
    const data = JSON.parse(event.data);
    if (!data.log) return;
    state.scanLogs.push(data.log);
    if (state.scanLogs.length > 600) state.scanLogs.splice(0, state.scanLogs.length - 600);
    renderScanLogs();
  });

  source.addEventListener('progress', (event) => {
    const data = JSON.parse(event.data);
    if (state.scan) {
      state.scan = { ...state.scan, status: data.status || state.scan.status, stats: data.stats || state.scan.stats };
    }
    renderScanHud();
  });

  source.addEventListener('obsidian', (event) => {
    const data = JSON.parse(event.data);
    if (data.sync) toast(`Obsidian: ${data.sync.files} dosya · ${data.sync.leads} lead`, 'ok');
  });

  source.addEventListener('done', async (event) => {
    const data = JSON.parse(event.data);
    if (state.scan) {
      state.scan = { ...state.scan, status: 'done', stats: data.stats || state.scan.stats };
    }
    renderScanHud();
    source.close();
    state.scanSource = null;
    state.activeScanId = null;
    await refreshAfterScan();
    toast('Tarama tamamlandı.', 'ok');
  });

  source.addEventListener('failed', async (event) => {
    const data = JSON.parse(event.data);
    if (state.scan) {
      state.scan = { ...state.scan, status: 'failed', stats: data.stats || state.scan.stats, error: data.error };
    }
    renderScanHud();
    source.close();
    state.scanSource = null;
    state.activeScanId = null;
    await loadScans();
    if (!$('#history-panel').hidden) renderHistory();
    toast(data.error ? `Tarama başarısız: ${data.error}` : 'Tarama başarısız.', 'err');
  });

  source.onerror = () => {
    if (source.readyState === EventSource.CLOSED) {
      state.scanSource = null;
    }
  };
}

async function refreshAfterScan() {
  await Promise.allSettled([loadLeads(), loadStats(), loadFacets(), loadScans()]);
  if (!$('#history-panel').hidden) renderHistory();
  if (state.inspectorLeadId) {
    const id = state.inspectorLeadId;
    const lead = state.leads.find((item) => item.id === id);
    if (lead) renderInspector(lead);
    else closeInspector();
  }
}

/* ---------- history ---------- */

async function loadScans() {
  const data = await api('/api/scans');
  state.scans = Array.isArray(data.items) ? data.items : [];
  return state.scans;
}

function openHistory() {
  openManagement('history');
  scanHistory.load();
}

function renderHistory() {
  scanHistory.show(state.scans);
}

/* ---------- health + settings ---------- */

async function loadHealth({ quiet = true } = {}) {
  try {
    state.health = await api('/api/health');
  } catch (error) {
    state.health = null;
    if (!quiet) toast(`Sağlık kontrolü: ${error.message}`, 'err');
  }
  renderHealth();
  return state.health;
}

function renderHealth() {
  const health = state.health;
  const firecrawl = health?.firecrawl;

  const pill = $('#health-pill');
  const label = $('#health-label');
  if (pill && label) {
    pill.classList.remove('ok', 'bad');
    if (!firecrawl) {
      pill.classList.add('bad');
      label.textContent = 'bağlantı yok';
    } else if (firecrawl.ok) {
      pill.classList.add('ok');
      label.textContent = 'firecrawl bağlı';
    } else {
      pill.classList.add('bad');
      label.textContent = 'firecrawl kapalı';
    }
  }

  const badge = $('#settings-firecrawl-badge');
  if (badge) {
    badge.textContent = !firecrawl ? 'bilinmiyor' : firecrawl.ok ? 'bağlı' : 'kapalı';
    badge.className = `badge ${!firecrawl ? '' : firecrawl.ok ? 'ok' : 'err'}`;
  }

  const url = $('#settings-firecrawl-url');
  if (url) url.textContent = firecrawl?.url || state.settings?.firecrawlUrl || '—';

  const status = $('#settings-firecrawl-status');
  if (status) {
    if (!firecrawl) status.textContent = 'yanıt yok';
    else if (firecrawl.ok) status.textContent = 'çalışıyor';
    else status.textContent = firecrawl.error || 'kapalı';
  }
}

async function loadSettings() {
  state.settings = await api('/api/settings');
  const vault = $('#settings-vault');
  if (vault && document.activeElement !== vault) vault.value = state.settings.vaultPath || '';
  renderHealth();
}

function openSettings() {
  openManagement('settings');
  loadSettings().catch((error) => toast(error.message, 'err'));
  loadHealth();
  loadGeocodeStatus();
  loadMapStatus();
}

async function saveSettings(event) {
  event.preventDefault();
  const value = $('#settings-vault').value.trim();
  if (!value) {
    toast('Vault yolu gerekli.', 'warn');
    return;
  }

  const button = event.target.querySelector('button[type="submit"]');
  if (button) button.disabled = true;
  try {
    const result = await api('/api/settings', { method: 'PATCH', body: { vaultPath: value } });
    state.settings = { ...(state.settings || {}), vaultPath: result.vaultPath, vaultName: result.vaultName };
    toast('Vault yolu kaydedildi.', 'ok');
    await loadHealth();
  } catch (error) {
    toast(error.message, 'err');
  } finally {
    if (button) button.disabled = false;
  }
}

async function syncVault() {
  const button = $('#settings-sync');
  const original = button?.innerHTML;
  if (button) {
    button.disabled = true;
    button.innerHTML = `${icon('sync')}Senkronize…`;
  }
  try {
    const result = await api('/api/sync', { method: 'POST' });
    toast(`Obsidian: ${result.leads} lead · ${result.files} dosya`, 'ok');
  } catch (error) {
    toast(error.message, 'err');
  } finally {
    if (button) {
      button.disabled = false;
      button.innerHTML = original || `${icon('sync')}Senkronize et`;
    }
  }
}

/* ---------- toast ---------- */

function toast(message, tone = 'info') {
  const root = $('#toast-root');
  if (!root) return;
  const element = document.createElement('div');
  element.className = `toast ${tone}`;
  element.textContent = message;
  root.append(element);
  while (root.children.length > 4) root.firstElementChild.remove();
  setTimeout(() => {
    element.classList.add('leaving');
    setTimeout(() => element.remove(), 260);
  }, 4200);
}

/* ---------- wiring ---------- */

function wire() {
  $('#workspace-skip').addEventListener('click', () => {
    const target = $('main:not([hidden]):not(#atlas-scene)')
      || (state.mapCity ? $('#city-back') : canvas);
    target.focus();
  });
  $('#scan-open')?.addEventListener('click', openScanModal);
  $('#empty-scan')?.addEventListener('click', openScanModal);
  $('#scan-modal-close')?.addEventListener('click', closeScanModal);
  $('#overlay')?.addEventListener('click', closeScanModal);
  $('#scan-form')?.addEventListener('submit', submitScan);

  for (const button of $$('.seg')) {
    button.addEventListener('click', () => setScanMode(button.dataset.mode));
  }

  $('#search-open')?.addEventListener('click', openSearch);

  for (const button of $$('.dock-btn')) {
    button.addEventListener('click', () => navigate(button.dataset.lens === 'map' ? '#/map' : '#/network/3d'));
  }

  $('#atlas-panel-toggle').addEventListener('click', () => {
    toggleAtlasPanel(!document.body.classList.contains('atlas-panel-open'));
  });
  $('#atlas-spin').addEventListener('click', () => {
    stage.setAutoRotate(!stage.getAutoRotate());
    syncAtlasSpin();
  });
  if (stage.isReducedMotion) $('#atlas-spin').disabled = true;
  $('#atlas-zoom-in').addEventListener('click', () => {
    if (state.mapCity) state.cityMap?.zoomBy(1);
    else stage.zoomBy(1.17);
  });
  $('#atlas-zoom-out').addEventListener('click', () => {
    if (state.mapCity) state.cityMap?.zoomBy(-1);
    else stage.zoomBy(1 / 1.17);
  });
  $('#atlas-perspective').addEventListener('click', () => {
    state.cityPerspective = !state.cityPerspective;
    state.cityMap?.setPerspective(state.cityPerspective);
    syncAtlasScene();
  });
  $('#reset-view').addEventListener('click', () => {
    if (state.mapCity) {
      state.cityMap?.resetView();
      return;
    }
    clearHubFocus();
    if (state.lens === 'map') globe.resetView();
    else stage.resetView();
    hideTooltip();
  });

  $('#atlas-scene-back').addEventListener('click', () => {
    exitCity();
    const toggle = $('#atlas-panel-toggle');
    (toggle.getClientRects().length ? toggle : $('#atlas-index-search')).focus();
  });
  $('#city-back')?.addEventListener('click', exitCity);
  $('#city-sectors').addEventListener('change', (event) => {
    state.citySector = event.target.value;
    state.cityMap?.setSector(state.citySector);
    renderCityPanel();
  });
  $('#city-filter').addEventListener('input', (event) => {
    state.cityQuery = event.target.value;
    state.cityMap?.setQuery(state.cityQuery);
    renderCityPanel();
  });
  $('#city-list').addEventListener('click', (event) => {
    const button = event.target.closest('[data-city-lead]');
    if (!button) return;
    state.cityMap?.focusLead(button.dataset.cityLead);
    openLead(button.dataset.cityLead, { trigger: button });
  });
  $('#city-heatmap')?.addEventListener('change', (event) => {
    state.cityHeatmap = event.target.checked;
    state.cityMap?.setHeatmap(state.cityHeatmap);
  });
  $('#city-buildings')?.addEventListener('change', (event) => {
    state.cityBuildings = event.target.checked;
    state.cityMap?.setBuildings(state.cityBuildings);
  });
  $('#city-geocode-run')?.addEventListener('click', () => runGeocode());
  $('#city-map-retry')?.addEventListener('click', retryCityMap);
  $('#settings-geocode-run')?.addEventListener('click', () => runGeocode());
  $('#settings-geocode-retry')?.addEventListener('click', () => runGeocode({ retry: true }));

  $('#hub-close')?.addEventListener('click', clearHubFocus);
  $('#hub-clear')?.addEventListener('click', clearHubFocus);
  $('#hub-list')?.addEventListener('click', (event) => {
    const button = event.target.closest('[data-lead-id]');
    if (button) openLead(button.dataset.leadId);
  });

  $('#inspector')?.addEventListener('click', (event) => {
    const mapButton = event.target.closest('[data-inspector-map]');
    if (mapButton) {
      enterCity(mapButton.dataset.inspectorMap);
      return;
    }
    if (event.target.closest('#inspector-close')) closeInspector();
    else if (event.target.closest('#lead-save')) saveInspectorLead();
    else if (event.target.closest('#lead-delete')) deleteInspectorLead();
  });

  $('#search-input')?.addEventListener('input', () => {
    state.resultIndex = 0;
    renderSearchResults();
  });

  $('#search-input')?.addEventListener('keydown', (event) => {
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault();
      if (!state.results.length) return;
      const delta = event.key === 'ArrowDown' ? 1 : -1;
      state.resultIndex = (state.resultIndex + delta + state.results.length) % state.results.length;
      highlightResults();
    } else if (event.key === 'Enter') {
      event.preventDefault();
      chooseResult(state.results[state.resultIndex]);
    }
  });

  $('#search-results')?.addEventListener('click', (event) => {
    const button = event.target.closest('[data-index]');
    if (!button) return;
    chooseResult(state.results[Number(button.dataset.index)]);
  });

  $('#settings-form')?.addEventListener('submit', saveSettings);
  $('#settings-sync')?.addEventListener('click', syncVault);

  $('#health-pill')?.addEventListener('click', () => navigate('#/settings'));
  $('#health-refresh')?.addEventListener('click', async () => {
    const health = await loadHealth({ quiet: false });
    toast(health?.firecrawl?.ok ? 'Firecrawl bağlı.' : 'Firecrawl kapalı.', health?.firecrawl?.ok ? 'ok' : 'warn');
  });

  $('#scan-hud-toggle')?.addEventListener('click', () => {
    state.scanExpanded = !state.scanExpanded;
    renderScanHud();
  });

  $('#scan-hud-close')?.addEventListener('click', () => {
    $('#scan-hud').hidden = true;
    detachScan();
  });

  window.addEventListener('hashchange', applyRoute);

  window.addEventListener('keydown', (event) => {
    const target = event.target;
    const typing = target instanceof HTMLElement
      && (target.matches('input, textarea, select') || target.isContentEditable);

    if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'k') {
      event.preventDefault();
      if ($('#search-panel').hidden) openSearch();
      else closeSearch();
      return;
    }

    if (event.key === '/' && !typing && $('#search-panel').hidden) {
      event.preventDefault();
      openSearch();
      return;
    }

    if (event.key === 'Escape') {
      if (!$('#search-panel').hidden) { closeSearch(); return; }
      if (!$('#scan-modal').hidden) { closeScanModal(); return; }
      if (!$('#inspector').hidden) { closeInspector(); return; }
      if (document.body.classList.contains('atlas-panel-open') && $('#atlas-panel-toggle').getClientRects().length) {
        toggleAtlasPanel(false);
        $('#atlas-panel-toggle').focus();
        return;
      }
      if (state.mapCity) { exitCity(); return; }
      if (!$('#hub-panel').hidden) { clearHubFocus(); return; }
      if (!typing && (state.view === 'history' || state.view === 'settings')) exitManagement();
    }
  });

  document.addEventListener('pointerdown', (event) => {
    const palette = $('#search-panel');
    if (palette.hidden) return;
    if (palette.contains(event.target)) return;
    if (event.target.closest('#search-open')) return;
    closeSearch();
  }, true);

  document.addEventListener('visibilitychange', syncStage);

  window.addEventListener('beforeunload', detachScan);
}

/* ---------- boot ---------- */

let initializing = true;

async function boot() {
  wire();
  if (!location.hash) history.replaceState(null, '', '#/leads');
  const cityLink = location.hash.startsWith('#/map/');
  if (cityLink) setLens('map', { animate: false });
  else applyRoute();

  await Promise.allSettled([
    loadLeads({ initial: true }),
    loadHealth(),
    loadStats(),
    loadFacets(),
    loadSettings(),
  ]);

  initializing = false;
  updateHud();
  updateEmpty();
  if (location.hash.startsWith('#/map/')) applyRoute();

  setInterval(() => {
    if (!document.hidden) loadHealth();
  }, 30000);
}

window.__leadforge = {
  state,
  stage,
  network,
  globe,
  setLens,
  openLead,
  openHub: openHubById,
  openCity: (key) => enterCity(key),
  exitCity,
  enterCity,
  cityMap: () => state.cityMap,
  geocode: () => state.geocode,
  refreshGeocode: loadGeocodeStatus,
  mapStatus: () => state.mapStatus,
  openScan,
  refresh: () => loadLeads(),
  toast,
  getNodeScreen: (id) => network.getNodeScreen(id),
  getPinScreen: (key) => globe.getPinScreen(key),
};

boot().catch((error) => {
  console.error('[leadforge]', error);
  toast(`Arayüz başlatılamadı: ${error.message}`, 'err');
});
