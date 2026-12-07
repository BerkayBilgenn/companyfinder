import { filterCityLeads } from './atlas-explorer.js';
import {
  buildLeadFeatures,
  filterLeadsBySector,
  cityView,
} from './map-layers.js';

let maplibrePromise = null;

function loadMaplibre() {
  if (!maplibrePromise) maplibrePromise = import('./vendor/maplibre/maplibre-gl.mjs');
  return maplibrePromise;
}

export function webgl2Available() {
  try {
    const canvas = document.createElement('canvas');
    return Boolean(canvas.getContext('webgl2'));
  } catch {
    return false;
  }
}

const EMPTY = { type: 'FeatureCollection', features: [] };
const STATUS_COLORS = ['match', ['get', 'status'],
  'qualified', '#a9deb9',
  'contacted', '#f7cc94',
  'rejected', '#e48e86',
  '#a2c8d5',
];

const CLUSTER_COLORS = ['step', ['get', 'point_count'], '#a2c8d5', 8, '#ecc993', 25, '#ffb18e'];
const MAP_PAINT = {
  background: { 'background-color': '#17242d' },
  water: { 'fill-color': '#142e3e' },
  landuse_residential: { 'fill-color': '#1d2c33' },
  landuse_park: { 'fill-color': '#213932' },
  landcover_wood: { 'fill-color': '#203730' },
  building: { 'fill-color': '#34464e', 'fill-outline-color': '#43575b' },
  highway_minor: { 'line-color': '#344652' },
  highway_major_inner: { 'line-color': '#455a66' },
  highway_motorway_inner: { 'line-color': '#536976' },
  place_suburb: { 'text-color': '#adb9b4', 'text-halo-color': '#13212b' },
  place_town: { 'text-color': '#d4dcd3', 'text-halo-color': '#13212b' },
  place_city: { 'text-color': '#edeadd', 'text-halo-color': '#13212b' },
  place_city_large: { 'text-color': '#edeadd', 'text-halo-color': '#13212b' },
  'atlas-buildings-3d': {
    'fill-extrusion-color': ['interpolate', ['linear'], ['coalesce', ['get', 'render_height'], 0], 0, '#384d56', 40, '#546a73', 120, '#76888b'],
  },
};

function cityMapStyle(_previous, style) {
  return {
    ...style,
    layers: style.layers.map((layer) => {
      const paint = MAP_PAINT[layer.id];
      if (!paint) return layer;
      const layout = { ...layer.layout };
      if (JSON.stringify(layout['icon-image'])?.includes('circle-11')) delete layout['icon-image'];
      return { ...layer, layout, paint: { ...layer.paint, ...paint } };
    }),
  };
}

function clusterHaloLayer() {
  return {
    id: 'leads-cluster-halo',
    type: 'circle',
    source: 'leads',
    filter: ['has', 'point_count'],
    paint: {
      'circle-color': CLUSTER_COLORS,
      'circle-radius': ['step', ['get', 'point_count'], 21, 8, 26, 25, 33],
      'circle-opacity': 0.16,
      'circle-blur': 0.45,
    },
  };
}

function clusterLayer() {
  return {
    id: 'leads-clusters',
    type: 'circle',
    source: 'leads',
    filter: ['has', 'point_count'],
    paint: {
      'circle-color': CLUSTER_COLORS,
      'circle-radius': ['step', ['get', 'point_count'], 13, 8, 17, 25, 21],
      'circle-opacity': 0.92,
      'circle-stroke-color': '#050908',
      'circle-stroke-width': 2,
    },
  };
}

function clusterCountLayer() {
  return {
    id: 'leads-cluster-count',
    type: 'symbol',
    source: 'leads',
    filter: ['has', 'point_count'],
    layout: {
      'text-field': ['get', 'point_count_abbreviated'],
      'text-font': ['Noto Sans Regular'],
      'text-size': 11,
      'text-allow-overlap': true,
    },
    paint: {
      'text-color': '#07100d',
    },
  };
}

function heatmapLayer() {
  return {
    id: 'leads-heat',
    type: 'heatmap',
    source: 'leads-heat',
    layout: { visibility: 'none' },
    paint: {
      'heatmap-weight': ['interpolate', ['linear'], ['get', 'score'], 0, 0.2, 100, 1],
      'heatmap-intensity': ['interpolate', ['linear'], ['zoom'], 10, 0.55, 16, 1.5],
      'heatmap-radius': ['interpolate', ['linear'], ['zoom'], 10, 18, 14, 32, 17, 54],
      'heatmap-opacity': 0.62,
      'heatmap-color': [
        'interpolate', ['linear'], ['heatmap-density'],
        0, 'rgba(6,42,48,0)',
        0.2, 'rgba(111,227,208,0.28)',
        0.45, 'rgba(198,255,74,0.48)',
        0.72, 'rgba(255,200,97,0.7)',
        1, 'rgba(255,107,94,0.86)',
      ],
    },
  };
}

function pendingLayer() {
  return {
    id: 'leads-pending',
    type: 'circle',
    source: 'leads',
    filter: ['all', ['!', ['has', 'point_count']], ['==', ['get', 'pending'], true]],
    paint: {
      'circle-radius': ['interpolate', ['linear'], ['get', 'score'], 0, 9, 100, 15],
      'circle-color': 'rgba(111,227,208,0.05)',
      'circle-stroke-color': 'rgba(111,227,208,0.7)',
      'circle-stroke-width': 1.4,
      'circle-stroke-opacity': 0.72,
    },
  };
}

function highScoreRingLayer() {
  return {
    id: 'leads-high-score',
    type: 'circle',
    source: 'leads',
    filter: ['all', ['!', ['has', 'point_count']], ['>=', ['get', 'score'], 70]],
    paint: {
      'circle-radius': ['interpolate', ['linear'], ['get', 'score'], 70, 11, 100, 15],
      'circle-color': 'rgba(198, 255, 74, 0.04)',
      'circle-stroke-color': 'rgba(198, 255, 74, 0.34)',
      'circle-stroke-width': 1.2,
    },
  };
}

function pointsLayer() {
  return {
    id: 'leads-points',
    type: 'circle',
    source: 'leads',
    filter: ['!', ['has', 'point_count']],
    paint: {
      'circle-color': STATUS_COLORS,
      'circle-radius': ['interpolate', ['linear'], ['get', 'score'], 0, 4, 100, 10],
      'circle-stroke-color': 'rgba(5,8,6,0.95)',
      'circle-stroke-width': 1.5,
      'circle-opacity': 0.96,
    },
  };
}

function selectedLayer() {
  return {
    id: 'leads-selected',
    type: 'circle',
    source: 'leads',
    filter: ['==', ['get', 'id'], ''],
    paint: {
      'circle-radius': 15,
      'circle-color': 'rgba(255,173,141,0.08)',
      'circle-stroke-color': '#ffad8d',
      'circle-stroke-width': 2,
      'circle-stroke-opacity': 0.9,
    },
  };
}

function labelsLayer() {
  return {
    id: 'leads-labels',
    type: 'symbol',
    source: 'leads',
    minzoom: 14,
    filter: ['!', ['has', 'point_count']],
    layout: {
      'text-field': ['get', 'name'],
      'text-font': ['Noto Sans Regular'],
      'text-size': 11,
      'text-offset': [0, 1.3],
      'text-anchor': 'top',
      'text-max-width': 12,
      'text-optional': true,
    },
    paint: {
      'text-color': '#dff7ec',
      'text-halo-color': '#050908',
      'text-halo-width': 1.2,
      'text-halo-blur': 0.5,
    },
  };
}

function hoverLabelLayer() {
  return {
    id: 'leads-hover-label',
    type: 'symbol',
    source: 'leads',
    maxzoom: 14,
    filter: ['==', ['get', 'id'], ''],
    layout: {
      'text-field': ['get', 'name'],
      'text-font': ['Noto Sans Regular'],
      'text-size': 12,
      'text-offset': [0, 1.5],
      'text-anchor': 'top',
      'text-max-width': 14,
      'text-allow-overlap': true,
    },
    paint: {
      'text-color': '#e8f3ed',
      'text-halo-color': '#050908',
      'text-halo-width': 1.4,
    },
  };
}

export async function createCityMap({
  container,
  onLeadClick = () => {},
  onTileError = () => {},
  onFatalError = () => {},
  onReady = () => {},
  onCamera = () => {},
}) {
  if (!webgl2Available()) {
    const error = new Error('WEBGL2');
    error.code = 'WEBGL2';
    throw error;
  }
  const maplibre = await loadMaplibre();
  const reducedMotion = window.matchMedia?.('(prefers-reduced-motion: reduce)')?.matches || false;
  const tooltip = document.querySelector('#map-tooltip');

  const map = new maplibre.Map({
    container,
    style: '/api/map/style',
    transformStyle: cityMapStyle,
    center: [35, 39],
    zoom: 5,
    pitch: 45,
    bearing: -15,
    maxPitch: 60,
    antialias: true,
    attributionControl: false,
    fadeDuration: 120,
  });

  map.addControl(new maplibre.ScaleControl({ unit: 'metric', maxWidth: 90 }), 'bottom-left');
  map.addControl(new maplibre.AttributionControl({
    compact: true,
    customAttribution: '© OpenStreetMap contributors · OpenFreeMap · © OpenMapTiles',
  }), 'bottom-right');

  const state = {
    city: null,
    leads: [],
    cityCoord: null,
    sector: '',
    heatmap: false,
    buildings: true,
    perspective: true,
    query: '',
    selectedId: null,
    loaded: false,
    pulseFrame: null,
    lastTileError: 0,
  };

  function featuresNow() {
    const filtered = filterCityLeads(filterLeadsBySector(state.leads, state.sector), state.query);
    return buildLeadFeatures(filtered, { cityCoord: state.cityCoord });
  }

  function applyData() {
    if (!state.loaded) return;
    const features = featuresNow();
    map.getSource('leads')?.setData(features);
    map.getSource('leads-heat')?.setData(features);
    applySelection();
  }

  function applySelection() {
    if (!state.loaded) return;
    const id = state.selectedId || '';
    map.setFilter('leads-selected', ['==', ['get', 'id'], id]);
    map.setFilter('leads-hover-label', ['==', ['get', 'id'], '']);
    if (id) startPulse();
    else stopPulse();
  }

  function applyVisibility() {
    if (!state.loaded) return;
    if (map.getLayer('leads-heat')) {
      map.setLayoutProperty('leads-heat', 'visibility', state.heatmap ? 'visible' : 'none');
    }
    if (map.getLayer('atlas-buildings-3d')) {
      map.setLayoutProperty('atlas-buildings-3d', 'visibility', state.buildings ? 'visible' : 'none');
    }
  }

  function startPulse() {
    stopPulse();
    if (!state.loaded || !state.selectedId) return;
    if (reducedMotion) {
      map.setPaintProperty('leads-selected', 'circle-radius', 16);
      map.setPaintProperty('leads-selected', 'circle-stroke-opacity', 0.8);
      return;
    }
    const started = performance.now();
    let last = 0;
    const tick = (now) => {
      if (now - last < 33) {
        state.pulseFrame = requestAnimationFrame(tick);
        return;
      }
      last = now;
      const phase = ((now - started) % 1600) / 1600;
      const wave = (Math.sin(phase * Math.PI * 2) + 1) / 2;
      map.setPaintProperty('leads-selected', 'circle-radius', 12 + wave * 7);
      map.setPaintProperty('leads-selected', 'circle-stroke-opacity', 0.45 + wave * 0.45);
      state.pulseFrame = requestAnimationFrame(tick);
    };
    state.pulseFrame = requestAnimationFrame(tick);
  }

  function stopPulse() {
    if (state.pulseFrame) cancelAnimationFrame(state.pulseFrame);
    state.pulseFrame = null;
  }

  function hideTooltip() {
    if (tooltip) tooltip.hidden = true;
  }

  function showTooltip(event, html) {
    if (!tooltip) return;
    tooltip.innerHTML = html;
    tooltip.hidden = false;
    const rect = tooltip.getBoundingClientRect();
    const width = container.clientWidth;
    const height = container.clientHeight;
    let x = event.point.x + 16;
    let y = event.point.y + 16;
    if (x + rect.width > width - 10) x = event.point.x - rect.width - 16;
    if (y + rect.height > height - 10) y = event.point.y - rect.height - 16;
    tooltip.style.left = `${Math.max(10, x)}px`;
    tooltip.style.top = `${Math.max(10, y)}px`;
  }

  function addLayers() {
    map.addSource('leads-heat', { type: 'geojson', data: EMPTY });
    map.addSource('leads', {
      type: 'geojson',
      data: EMPTY,
      cluster: true,
      clusterRadius: 48,
      clusterMaxZoom: 13,
    });

    map.addLayer(heatmapLayer());
    map.addLayer(clusterHaloLayer());
    map.addLayer(clusterLayer());
    map.addLayer(clusterCountLayer());
    map.addLayer(pendingLayer());
    map.addLayer(highScoreRingLayer());
    map.addLayer(pointsLayer());
    map.addLayer(selectedLayer());
    map.addLayer(labelsLayer());
    map.addLayer(hoverLabelLayer());
  }

  function flyToCity({ animate = true } = {}) {
    const view = cityView(state.leads, state.cityCoord);
    const target = {
      center: view.center,
      zoom: view.zoom,
      pitch: state.perspective ? 48 : 0,
      bearing: state.perspective ? -15 : 0,
    };
    if (!animate || reducedMotion) map.jumpTo(target);
    else {
      map.flyTo({
        ...target,
        duration: 980,
        curve: 1.35,
        speed: 1.15,
        easing: (t) => 1 - Math.pow(1 - t, 3),
      });
    }
  }

  function publishCamera() {
    if (!state.city) return;
    const bounds = map.getBounds();
    const center = map.getCenter();
    onCamera({
      center: [center.lng, center.lat],
      west: bounds.getWest(),
      east: bounds.getEast(),
      south: bounds.getSouth(),
      north: bounds.getNorth(),
    });
  }

  map.on('move', publishCamera);
  map.on('resize', publishCamera);
  map.on('load', () => {
    addLayers();
    state.loaded = true;
    applyData();
    applyVisibility();
    if (state.city) flyToCity({ animate: false });
    onReady();
  });

  map.on('error', (event) => {
    const status = event?.error?.status;
    const message = String(event?.error?.message || '');
    const isTileError = status === 503 || message.includes('tile cache miss') || message.includes('503');
    if (isTileError) {
      const now = Date.now();
      if (now - state.lastTileError > 8000) {
        state.lastTileError = now;
        onTileError();
      }
      return;
    }
    if (event?.error) onFatalError(event.error);
  });

  map.on('click', 'leads-clusters', async (event) => {
    const feature = event.features?.[0];
    if (!feature) return;
    const source = map.getSource('leads');
    try {
      const zoom = await source.getClusterExpansionZoom(feature.properties.cluster_id);
      map.easeTo({
        center: feature.geometry.coordinates,
        zoom: Math.min(Number(zoom) || 14, 16),
        duration: reducedMotion ? 0 : 480,
      });
    } catch {
      // cluster may disappear after a data refresh
    }
  });

  map.on('click', 'leads-points', (event) => {
    const feature = event.features?.[0];
    if (!feature) return;
    const id = feature.properties?.id;
    if (!id) return;
    state.selectedId = id;
    applySelection();
    onLeadClick(id);
  });

  map.on('mousemove', 'leads-points', (event) => {
    const feature = event.features?.[0];
    if (!feature) return;
    map.getCanvas().style.cursor = 'pointer';
    const props = feature.properties || {};
    const pending = props.pending ? '<span class="map-tt-pending">konum çözülüyor</span>' : '';
    showTooltip(event, `
      <div class="tt-title">${escapeHtml(props.name || 'Lead')}</div>
      <div class="tt-meta">${escapeHtml(props.sector || 'sektör yok')} · ${props.score}/100 · ${escapeHtml(props.city || '')}</div>
      ${pending}
      <div class="tt-hint">tıkla · detay</div>`);
    map.setFilter('leads-hover-label', ['==', ['get', 'id'], props.id || '']);
  });

  map.on('mousemove', 'leads-clusters', (event) => {
    const feature = event.features?.[0];
    if (!feature) return;
    map.getCanvas().style.cursor = 'pointer';
    const count = feature.properties?.point_count || 0;
    showTooltip(event, `
      <div class="tt-title">${count} lead</div>
      <div class="tt-hint">tıkla · yakınlaş</div>`);
  });

  map.on('mouseleave', 'leads-points', () => {
    map.getCanvas().style.cursor = '';
    hideTooltip();
    map.setFilter('leads-hover-label', ['==', ['get', 'id'], '']);
  });

  map.on('mouseleave', 'leads-clusters', () => {
    map.getCanvas().style.cursor = '';
    hideTooltip();
  });

  function show({ city, leads, cityCoord }) {
    state.city = city;
    state.leads = Array.isArray(leads) ? leads : [];
    state.cityCoord = cityCoord || null;
    state.sector = '';
    state.query = '';
    state.selectedId = null;
    hideTooltip();
    map.resize();
    requestAnimationFrame(() => map.resize());
    if (state.loaded) {
      applyData();
      flyToCity({ animate: false });
    }
  }

  function update({ city, leads, cityCoord }) {
    if (city) state.city = city;
    if (Array.isArray(leads)) state.leads = leads;
    if (cityCoord !== undefined) state.cityCoord = cityCoord;
    applyData();
  }

  function hide() {
    stopPulse();
    hideTooltip();
    map.stop();
  }

  function setSelected(id) {
    state.selectedId = id || null;
    applySelection();
  }

  function setSector(sector) {
    state.sector = sector || '';
    applyData();
  }

  function setQuery(query) {
    state.query = query || '';
    applyData();
  }

  function focusLead(id) {
    const feature = featuresNow().features.find((item) => item.id === id);
    if (!feature || !state.loaded) return;
    map.easeTo({
      center: feature.geometry.coordinates,
      zoom: Math.max(map.getZoom(), feature.properties.geocodeStatus === 'ok' ? 15.2 : 13.1),
      duration: reducedMotion ? 0 : 440,
    });
  }

  function setPerspective(on) {
    if (state.perspective === on) return;
    state.perspective = on;
    if (state.loaded && state.city) {
      map.easeTo({ pitch: on ? 48 : 0, bearing: on ? -15 : 0, duration: reducedMotion ? 0 : 380 });
    }
  }

  function zoomBy(step) {
    if (!state.loaded) return;
    map.easeTo({ zoom: map.getZoom() + step, duration: reducedMotion ? 0 : 230 });
  }

  function setHeatmap(on) {
    state.heatmap = Boolean(on);
    applyVisibility();
  }

  function setBuildings(on) {
    state.buildings = Boolean(on);
    applyVisibility();
  }

  function resize() {
    map.resize();
  }

  function destroy() {
    stopPulse();
    map.remove();
  }

  return {
    show,
    update,
    hide,
    setSelected,
    setSector,
    setQuery,
    setPerspective,
    focusLead,
    zoomBy,
    setHeatmap,
    setBuildings,
    resize,
    resetView: flyToCity,
    destroy,
    getMap: () => map,
    isLoaded: () => state.loaded,
  };
}

function escapeHtml(value) {
  return String(value ?? '').replace(/[&<>"']/g, (char) => ({
    '&': '&amp;',
    '<': '&lt;',
    '>': '&gt;',
    '"': '&quot;',
    "'": '&#39;',
  }[char]));
}
