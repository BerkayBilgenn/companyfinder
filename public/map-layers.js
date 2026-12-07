/* Pure GeoJSON builders for the city map.

   No DOM, no MapLibre. Pending leads are placed around the city centre with a
   deterministic offset so they never stack on one pixel and never jump between
   renders. Once a real coordinate arrives the lead moves to its exact spot. */

function hashString(value) {
  let hash = 2166136261;
  const text = String(value || '');
  for (let index = 0; index < text.length; index += 1) {
    hash ^= text.charCodeAt(index);
    hash = Math.imul(hash, 16777619);
  }
  return hash >>> 0;
}

function validCoord(lat, lon) {
  const y = Number(lat);
  const x = Number(lon);
  if (!Number.isFinite(y) || !Number.isFinite(x)) return null;
  if (Math.abs(y) > 85 || Math.abs(x) > 180) return null;
  if (y === 0 && x === 0) return null;
  return { lat: y, lon: x };
}

export function pendingCoord(lead, cityCoord) {
  const base = validCoord(cityCoord?.[0], cityCoord?.[1]);
  if (!base) return null;
  const first = hashString(lead.id || lead.domain || 'lead');
  const second = hashString(`${lead.id || lead.domain || 'lead'}:radius`);
  const angle = ((first % 3600) / 3600) * Math.PI * 2;
  const radius = 0.0025 + ((second % 1000) / 1000) * 0.012;
  const lat = base.lat + Math.cos(angle) * radius;
  const lon = base.lon + (Math.sin(angle) * radius) / Math.max(0.2, Math.cos((base.lat * Math.PI) / 180));
  return validCoord(lat, lon);
}

export function leadFeature(lead, { cityCoord = null } = {}) {
  if (!lead?.id) return null;
  let coord = validCoord(lead.lat, lead.lon);
  let pending = false;
  if (!coord && lead.geocodeStatus === 'pending') {
    coord = pendingCoord(lead, cityCoord);
    pending = Boolean(coord);
  }
  if (!coord) return null;
  return {
    type: 'Feature',
    id: lead.id,
    geometry: {
      type: 'Point',
      coordinates: [coord.lon, coord.lat],
    },
    properties: {
      id: lead.id,
      name: lead.name || lead.domain || 'Lead',
      domain: lead.domain || '',
      score: Math.min(100, Math.max(0, Number(lead.score) || 0)),
      status: lead.status || 'new',
      sector: lead.sector || '',
      city: lead.city || '',
      geocodeStatus: lead.geocodeStatus || 'none',
      geocodeLabel: lead.geocodeLabel || '',
      pending,
    },
  };
}

export function buildLeadFeatures(leads, { cityCoord = null } = {}) {
  const features = [];
  for (const lead of Array.isArray(leads) ? leads : []) {
    const feature = leadFeature(lead, { cityCoord });
    if (feature) features.push(feature);
  }
  return { type: 'FeatureCollection', features };
}

export function filterLeadsBySector(leads, sector) {
  const list = Array.isArray(leads) ? leads : [];
  if (!sector) return list;
  return list.filter((lead) => (lead.sector || '') === sector);
}

export function buildSectorCounts(leads) {
  const map = new Map();
  for (const lead of Array.isArray(leads) ? leads : []) {
    const sector = String(lead.sector || '').trim();
    if (!sector) continue;
    map.set(sector, (map.get(sector) || 0) + 1);
  }
  return [...map.entries()]
    .map(([sector, count]) => ({ sector, count }))
    .sort((a, b) => b.count - a.count || a.sector.localeCompare(b.sector, 'tr'));
}

export function countPending(leads) {
  return (Array.isArray(leads) ? leads : []).filter((lead) => lead.geocodeStatus === 'pending').length;
}

export function cityView(leads, cityCoord) {
  const base = validCoord(cityCoord?.[0], cityCoord?.[1]);
  if (base) {
    return { center: [base.lon, base.lat], zoom: 12.6, hasCoord: true };
  }
  const coords = [];
  for (const lead of Array.isArray(leads) ? leads : []) {
    const coord = validCoord(lead.lat, lead.lon);
    if (coord) coords.push(coord);
  }
  if (coords.length) {
    const lat = coords.reduce((sum, coord) => sum + coord.lat, 0) / coords.length;
    const lon = coords.reduce((sum, coord) => sum + coord.lon, 0) / coords.length;
    return { center: [lon, lat], zoom: 11.8, hasCoord: true };
  }
  // Türkiye centre as a last resort; the panel shows a warning.
  return { center: [35, 39], zoom: 5.2, hasCoord: false };
}
