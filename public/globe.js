import { buildCityIndex } from './graph-data.js';
import { drawGlow, drawLine, drawLabel } from './graph3d.js';
import { LAND_POINTS, LAND_RINGS } from './atlas-land.js';
import { globeView } from './atlas-view.js';

const TAU = Math.PI * 2;
const RAD = Math.PI / 180;
const clamp = (value, min, max) => Math.min(max, Math.max(min, value));
const HOME = { yaw: -104 * RAD, pitch: 28 * RAD, zoom: 1 };

function vector(lon, lat, radius = 1) {
  const horizontal = Math.cos(lat * RAD) * radius;
  return [Math.cos(lon * RAD) * horizontal, Math.sin(lat * RAD) * radius, -Math.sin(lon * RAD) * horizontal];
}

const continents = LAND_RINGS.map((ring) => ring.map(([lon, lat]) => vector(lon, lat)));
const landDots = LAND_POINTS.map(([lon, lat]) => vector(lon, lat));
const grid = [];
for (let lat = -60; lat <= 60; lat += 30) {
  grid.push(Array.from({ length: 91 }, (_, step) => vector(step * 4 - 180, lat)));
}
for (let lon = -180; lon < 180; lon += 30) {
  grid.push(Array.from({ length: 46 }, (_, step) => vector(lon, step * 4 - 90)));
}

function projector({ yaw, pitch }, centerX, centerY, scale) {
  const cy = Math.cos(yaw);
  const sy = Math.sin(yaw);
  const cp = Math.cos(pitch);
  const sp = Math.sin(pitch);
  return ([x, y, z]) => {
    const rx = x * cy + z * sy;
    const rz = -x * sy + z * cy;
    return {
      x: centerX + rx * scale,
      y: centerY - (y * cp - rz * sp) * scale,
      z: y * sp + rz * cp,
    };
  };
}

function linework(ctx, paths, project, color, width) {
  ctx.beginPath();
  for (const path of paths) {
    let drawing = false;
    for (const vector of path) {
      const point = project(vector);
      if (point.z < 0) {
        drawing = false;
        continue;
      }
      if (drawing) ctx.lineTo(point.x, point.y);
      else ctx.moveTo(point.x, point.y);
      drawing = true;
    }
  }
  ctx.strokeStyle = color;
  ctx.lineWidth = width;
  ctx.stroke();
}

function drawGlobe(ctx, x, y, radius, project) {
  ctx.save();
  const face = ctx.createRadialGradient(x - radius * .34, y - radius * .48, radius * .04, x, y, radius * 1.14);
  face.addColorStop(0, '#294452');
  face.addColorStop(.53, '#1a303c');
  face.addColorStop(1, '#101c28');

  ctx.beginPath();
  ctx.arc(x, y, radius, 0, TAU);
  ctx.fillStyle = face;
  ctx.fill();
  ctx.clip();
  linework(ctx, grid, project, '#b1d5d426', .75);
  linework(ctx, continents, project, '#a4cdb35c', .7);

  ctx.beginPath();
  for (const vector of landDots) {
    const point = project(vector);
    if (point.z < .03) continue;
    const dot = clamp(radius / 180, .65, 2) * (.52 + point.z * .48);
    ctx.moveTo(point.x + dot, point.y);
    ctx.arc(point.x, point.y, dot, 0, TAU);
  }
  const ink = ctx.createLinearGradient(x, y - radius, x, y + radius);
  ink.addColorStop(0, '#c5dec4');
  ink.addColorStop(.55, '#82ae9c');
  ink.addColorStop(1, '#4b7e78');
  ctx.fillStyle = ink;
  ctx.globalAlpha = .82;
  ctx.fill();
  ctx.restore();

  ctx.beginPath();
  ctx.arc(x, y, radius, 0, TAU);
  ctx.strokeStyle = '#b7e1e275';
  ctx.lineWidth = 1;
  ctx.stroke();
  ctx.beginPath();
  ctx.arc(x, y, radius + 8, 0, TAU);
  ctx.strokeStyle = '#b7e1e220';
  ctx.stroke();
}

export function createGlobeLens({ stage }) {
  let cities = [];
  let pins = [];
  let projected = new Map();
  let focusKey = null;
  let home = HOME;
  const surface = document.createElement('canvas');
  const surfaceCtx = surface.getContext('2d');
  let surfaceKey;

  function setData(leads) {
    cities = buildCityIndex(leads);
    pins = cities.filter((city) => city.coord).map((city) => {
      const [lat, lon] = city.coord;
      return { city, base: vector(lon, lat), tip: vector(lon, lat, 1.045) };
    });
    home = pins.length ? { ...globeView([pins[0].city.coord[1] - 13, pins[0].city.coord[0] - 8]), zoom: 1 } : HOME;
    if (focusKey && !cities.some((city) => city.key === focusKey)) focusKey = null;
    projected = new Map();
  }

  function render({ ctx, width, height, camera, hovered }) {
    const x = width / 2;
    const y = height * .51;
    const radius = Math.min(width * .385, height * .37) * camera.zoom;
    if (radius < 2) return;
    const project = projector(camera, x, y, radius);
    const ratio = ctx.getTransform().a;
    const key = [width, height, ratio, camera.yaw.toFixed(4), camera.pitch.toFixed(4), camera.zoom.toFixed(4)].join(':');
    if (surfaceKey !== key) {
      surfaceKey = key;
      if (surface.width !== Math.round(width * ratio) || surface.height !== Math.round(height * ratio)) {
        surface.width = Math.round(width * ratio);
        surface.height = Math.round(height * ratio);
      }
      surfaceCtx.setTransform(ratio, 0, 0, ratio, 0, 0);
      surfaceCtx.clearRect(0, 0, width, height);
      drawGlobe(surfaceCtx, x, y, radius, project);
    }
    ctx.drawImage(surface, 0, 0, width, height);

    const groups = [];
    for (const pin of pins) {
      const tip = project(pin.tip);
      if (tip.z < .04) continue;
      const entry = { pin, x: tip.x, y: tip.y, z: tip.z };
      let group = groups.find((item) => Math.hypot(item.x - entry.x, item.y - entry.y) < 24);
      if (!group) {
        group = { x: entry.x, y: entry.y, items: [] };
        groups.push(group);
      }
      group.items.push(entry);
    }

    projected = new Map();
    const labels = [];
    groups.sort((a, b) => a.items[0].z - b.items[0].z);
    for (const group of groups) {
      group.items.sort((a, b) => b.pin.city.count - a.pin.city.count);
      group.items.forEach((entry, index) => {
        const { pin, z } = entry;
        const active = hovered?.city?.key === pin.city.key || focusKey === pin.city.key;
        const alpha = focusKey && focusKey !== pin.city.key ? .36 : 1;
        const point = { x: group.x + (index - (group.items.length - 1) / 2) * 25, y: group.y };
        const size = clamp(4 + Math.sqrt(pin.city.count) * .9, 5, 10);
        const color = active ? '#fff1cf' : '#ffac82';
        drawLine(ctx, project(pin.base), point, color, alpha * .55, 1);
        drawGlow(ctx, color, point.x, point.y, size * 3, alpha * .33);
        ctx.globalAlpha = alpha;
        ctx.fillStyle = color;
        ctx.beginPath();
        ctx.arc(point.x, point.y, size, 0, TAU);
        ctx.fill();
        ctx.strokeStyle = active ? '#fff1cf' : '#ffac8270';
        ctx.beginPath();
        ctx.arc(point.x, point.y, size + 4, 0, TAU);
        ctx.stroke();
        ctx.globalAlpha = 1;
        projected.set(pin.city.key, { ...point, z, city: pin.city, radius: size + 4 });

        if (active || (width >= 310 && (pins.length <= 4 || (width >= 470 && pin.city.count >= 3)))) {
          labels.push({ point, city: pin.city, size, active, below: index % 2 === 1 });
        }
      });
    }

    const placed = [];
    labels.sort((a, b) => Number(b.active) - Number(a.active) || b.city.count - a.city.count);
    for (const label of labels) {
      const text = `${label.city.city.charAt(0).toLocaleUpperCase('tr-TR')}${label.city.city.slice(1)} · ${label.city.count}`;
      const widthEstimate = Math.min(width - 20, text.length * 7 + 18);
      const lx = clamp(label.point.x, widthEstimate / 2 + 9, width - widthEstimate / 2 - 9);
      const ly = label.point.y + (label.below ? label.size + 24 : -label.size - 10);
      if (ly < 29 || ly > height - 15) continue;
      if (placed.some((other) => Math.abs(other.y - ly) < 19 && Math.abs(other.x - lx) < (other.width + widthEstimate) / 2)) continue;
      placed.push({ x: lx, y: ly, width: widthEstimate });
      drawLabel(ctx, text, lx, ly, { color: '#ffecd9', size: 11, weight: 650 });
    }
  }

  function hitTest(x, y) {
    let best = null;
    let distance = Infinity;
    for (const entry of projected.values()) {
      const next = Math.hypot(x - entry.x, y - entry.y);
      if (next <= Math.max(14, entry.radius + 5) && next < distance) {
        distance = next;
        best = entry.city;
      }
    }
    return best ? { kind: 'city', city: best } : null;
  }

  function aim(coordinate, { focus = null, zoom = stage.camera.zoom } = {}) {
    focusKey = focus;
    stage.setAutoRotate(false);
    stage.setView({ ...globeView(coordinate), zoom });
  }

  function focusCity(keyOrCity) {
    const key = typeof keyOrCity === 'string' ? keyOrCity : keyOrCity?.key;
    const city = cities.find((entry) => entry.key === key);
    if (!city?.coord) return false;
    aim([city.coord[1], city.coord[0]], { focus: city.key, zoom: Math.max(stage.camera.zoom, 1.05) });
    return true;
  }

  return {
    get home() { return home; },
    render,
    hitTest,
    setData,
    aim,
    focusCity,
    clearFocus() { focusKey = null; },
    resetView() { focusKey = null; stage.setView(home); },
    getCities: () => cities,
    getCity: (key) => cities.find((city) => city.key === key) || null,
    getFocus: () => focusKey,
    getPinScreen(key) {
      const entry = projected.get(key);
      return entry ? { x: entry.x, y: entry.y, radius: entry.radius } : null;
    },
  };
}
