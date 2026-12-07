/* Atlas style derivation.

   The OpenFreeMap `dark` style is a neutral grayscale basemap. This module
   rewrites it into the LeadForge palette, points every remote asset at the
   local proxy, and adds a 3D building layer. Pure functions only: no network,
   no filesystem, easy to unit test. */

const COLORS = {
  bg: '#060b09',
  water: '#062a30',
  waterLine: '#0a3a40',
  park: '#0a1a12',
  wood: '#0a1c13',
  residential: '#08110d',
  building: '#0f211a',
  buildingLine: '#1b342b',
  roadMinor: '#1b342b',
  roadMajor: '#2b5140',
  roadMotorway: '#3a6553',
  roadCasing: '#0b1511',
  rail: '#243a31',
  label: '#9fb09a',
  labelStrong: '#c9d8d0',
  labelMuted: '#7e9188',
  halo: '#050908',
  boundary: '#335c4a',
  teal: '#6fe3d0',
};

const LAYER_PATCHES = {
  background: { 'background-color': COLORS.bg },
  water: { 'fill-color': COLORS.water },
  waterway: { 'line-color': COLORS.waterLine },
  water_name: { 'text-color': COLORS.teal, 'text-halo-color': COLORS.water },
  landcover_ice_shelf: { 'fill-color': '#08120e' },
  landcover_glacier: { 'fill-color': '#0a1511' },
  landuse_residential: { 'fill-color': COLORS.residential, 'fill-opacity': 0.55 },
  landcover_wood: { 'fill-color': COLORS.wood, 'fill-opacity': 0.65, 'fill-pattern': null },
  landuse_park: { 'fill-color': COLORS.park },
  building: { 'fill-color': COLORS.building, 'fill-outline-color': COLORS.buildingLine },
  road_area_pier: { 'fill-color': COLORS.roadCasing },
  road_pier: { 'line-color': COLORS.roadMinor },
  highway_path: { 'line-color': COLORS.rail },
  highway_minor: { 'line-color': COLORS.roadMinor },
  highway_major_casing: { 'line-color': COLORS.roadCasing },
  highway_major_inner: { 'line-color': COLORS.roadMajor },
  highway_major_subtle: { 'line-color': COLORS.roadMinor },
  highway_motorway_casing: { 'line-color': COLORS.roadCasing },
  highway_motorway_inner: { 'line-color': COLORS.roadMotorway },
  highway_motorway_subtle: { 'line-color': COLORS.roadMinor },
  'aeroway-taxiway': { 'line-color': COLORS.roadMinor },
  'aeroway-runway-casing': { 'line-color': COLORS.roadCasing },
  'aeroway-runway': { 'line-color': COLORS.buildingLine },
  'aeroway-area': { 'fill-color': COLORS.residential },
  railway_transit: { 'line-color': COLORS.rail },
  railway_transit_dashline: { 'line-color': COLORS.bg },
  railway_minor: { 'line-color': COLORS.rail },
  railway_minor_dashline: { 'line-color': COLORS.bg },
  railway: { 'line-color': COLORS.rail },
  railway_dashline: { 'line-color': COLORS.bg },
  highway_name_other: { 'text-color': COLORS.labelMuted, 'text-halo-color': COLORS.halo },
  highway_name_motorway: { 'text-color': COLORS.label, 'text-halo-color': COLORS.halo },
  boundary_state: { 'line-color': COLORS.roadMajor },
  'boundary_country_z0-4': { 'line-color': COLORS.boundary },
  'boundary_country_z5-': { 'line-color': COLORS.boundary },
  place_other: { 'text-color': COLORS.labelMuted, 'text-halo-color': COLORS.halo },
  place_suburb: { 'text-color': COLORS.labelMuted, 'text-halo-color': COLORS.halo },
  place_village: { 'text-color': COLORS.label, 'text-halo-color': COLORS.halo },
  place_town: { 'text-color': COLORS.label, 'text-halo-color': COLORS.halo },
  place_city: { 'text-color': COLORS.labelStrong, 'text-halo-color': COLORS.halo },
  place_city_large: { 'text-color': COLORS.labelStrong, 'text-halo-color': COLORS.halo },
  place_state: { 'text-color': COLORS.labelMuted, 'text-halo-color': COLORS.halo },
  place_country_other: { 'text-color': COLORS.labelMuted, 'text-halo-color': COLORS.halo },
  place_country_minor: { 'text-color': COLORS.label, 'text-halo-color': COLORS.halo },
  place_country_major: { 'text-color': COLORS.labelStrong, 'text-halo-color': COLORS.halo },
};

function pickTileTemplate(tilejson) {
  const tiles = Array.isArray(tilejson?.tiles) ? tilejson.tiles : [];
  const template = tiles.find((value) => typeof value === 'string' && value.includes('{z}'));
  if (!template) throw new Error('TileJSON içinde geçerli tile şablonu yok');
  return template;
}

function patchLayer(layer, patch) {
  if (!layer || !patch) return;
  if (layer.type === 'background') {
    layer.paint = { ...(layer.paint || {}), ...patch };
    return;
  }
  layer.paint = { ...(layer.paint || {}) };
  for (const [key, value] of Object.entries(patch)) {
    if (value === null) delete layer.paint[key];
    else layer.paint[key] = value;
  }
}

function addBuildingExtrusion(layers) {
  if (layers.some((layer) => layer.id === 'atlas-buildings-3d')) return layers;
  const buildingIndex = layers.findIndex((layer) => layer.id === 'building');
  const insertion = buildingIndex === -1 ? layers.length : buildingIndex + 1;
  const layer = {
    id: 'atlas-buildings-3d',
    type: 'fill-extrusion',
    source: 'openmaptiles',
    'source-layer': 'building',
    minzoom: 15,
    paint: {
      'fill-extrusion-color': [
        'interpolate',
        ['linear'],
        ['coalesce', ['get', 'render_height'], 0],
        0, '#12261c',
        40, '#1a3328',
        120, '#244536',
      ],
      'fill-extrusion-height': ['coalesce', ['get', 'render_height'], ['get', 'height'], 0],
      'fill-extrusion-base': ['coalesce', ['get', 'render_min_height'], ['get', 'min_height'], 0],
      'fill-extrusion-opacity': ['interpolate', ['linear'], ['zoom'], 14.8, 0, 15.6, 0.88],
      'fill-extrusion-vertical-gradient': true,
    },
  };
  const next = [...layers];
  next.splice(insertion, 0, layer);
  return next;
}

export function rewriteStyle(baseStyle, tilejson, { origin = '' } = {}) {
  if (!baseStyle || baseStyle.version !== 8) throw new Error('Geçersiz MapLibre stili');
  if (!baseStyle.sources?.openmaptiles) throw new Error('Stilde openmaptiles kaynağı yok');
  const template = pickTileTemplate(tilejson);
  const style = structuredClone(baseStyle);
  const prefix = String(origin || '').replace(/\/+$/, '');

  style.name = 'LeadForge Atlas';
  style.id = 'leadforge-atlas';
  style.light = {
    anchor: 'viewport',
    color: '#dff7ec',
    intensity: 0.42,
    position: [1.3, 200, 38],
  };
  style.metadata = {
    ...(style.metadata || {}),
    'leadforge:upstream': template,
    'leadforge:generated': new Date().toISOString(),
  };

  style.sources.openmaptiles = {
    type: 'vector',
    tiles: [`${prefix}/api/map/tiles/{z}/{x}/{y}.pbf`],
    minzoom: Number.isFinite(tilejson?.minzoom) ? tilejson.minzoom : 0,
    maxzoom: Number.isFinite(tilejson?.maxzoom) ? tilejson.maxzoom : 14,
    attribution: '© OpenStreetMap contributors · OpenFreeMap · © OpenMapTiles',
  };

  const natural = style.sources.ne2_shaded;
  if (natural) {
    style.sources.ne2_shaded = {
      type: 'raster',
      tiles: [`${prefix}/api/map/natural/{z}/{x}/{y}.png`],
      tileSize: 256,
      maxzoom: 6,
      attribution: 'Natural Earth',
    };
  }

  style.glyphs = `${prefix}/api/map/glyphs/{fontstack}/{range}.pbf`;
  style.sprite = `${prefix}/api/map/sprites/ofm_f384/ofm`;

  for (const layer of style.layers) {
    patchLayer(layer, LAYER_PATCHES[layer.id]);
  }
  style.layers = addBuildingExtrusion(style.layers);

  return style;
}

/* MapLibre requires an absolute sprite URL even when tiles and glyphs may be
   relative. The cached style stays portable (relative paths); the server
   absolutizes a clone per request using the current origin. */
export function withOrigin(style, origin) {
  const prefix = String(origin || '').replace(/\/+$/, '');
  if (!prefix) return style;
  const next = structuredClone(style);
  for (const source of Object.values(next.sources || {})) {
    if (Array.isArray(source.tiles)) {
      source.tiles = source.tiles.map((url) => (
        typeof url === 'string' && url.startsWith('/') ? `${prefix}${url}` : url
      ));
    }
  }
  if (typeof next.glyphs === 'string' && next.glyphs.startsWith('/')) {
    next.glyphs = `${prefix}${next.glyphs}`;
  }
  if (typeof next.sprite === 'string' && next.sprite.startsWith('/')) {
    next.sprite = `${prefix}${next.sprite}`;
  }
  return next;
}

export { COLORS as ATLAS_COLORS, pickTileTemplate };
