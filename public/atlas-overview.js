import { LAND_RINGS } from './atlas-land.js';
import { cameraCoordinate, cityExtent, insetCoordinate, insetPosition, localPosition } from './atlas-view.js';

const TAU = Math.PI * 2;

function dot(ctx, x, y, radius, color) {
  ctx.fillStyle = color;
  ctx.beginPath();
  ctx.arc(x, y, radius, 0, TAU);
  ctx.fill();
}

function grid(ctx, width, height) {
  ctx.beginPath();
  for (let index = 1; index < 6; index += 1) {
    const x = width * index / 6;
    ctx.moveTo(x, 0);
    ctx.lineTo(x, height);
  }
  for (let index = 1; index < 4; index += 1) {
    const y = height * index / 4;
    ctx.moveTo(0, y);
    ctx.lineTo(width, y);
  }
  ctx.strokeStyle = '#d5e7dd20';
  ctx.stroke();
}

let landPath;
function paintLand(ctx, width, height) {
  if (!landPath) {
    landPath = new Path2D();
    for (const ring of LAND_RINGS) {
      ring.forEach((coordinate, index) => {
        const [x, y] = insetPosition(coordinate, 1, 1);
        if (index) landPath.lineTo(x, y);
        else landPath.moveTo(x, y);
      });
      landPath.closePath();
    }
  }
  ctx.save();
  ctx.scale(width, height);
  ctx.fillStyle = '#688f90';
  ctx.fill(landPath);
  ctx.restore();
}

function paintWorld(ctx, width, height, cities, camera) {
  paintLand(ctx, width, height);
  for (const city of cities) {
    if (!city.coord) continue;
    const [x, y] = insetPosition([city.coord[1], city.coord[0]], width, height);
    dot(ctx, x, y, 2.4, '#ffb08d');
  }
  const [x, y] = insetPosition(cameraCoordinate(camera), width, height);
  const spanX = width * .16 / Math.max(1, camera.zoom);
  const spanY = height * .24 / Math.max(1, camera.zoom);
  ctx.strokeStyle = '#f3f2d7';
  ctx.setLineDash([3, 2]);
  for (const offset of [-width, 0, width]) {
    ctx.strokeRect(x + offset - spanX, y - spanY, spanX * 2, spanY * 2);
  }
  ctx.setLineDash([]);
  dot(ctx, x, y, 2, '#fff4d4');
}

function cityBoundsFrame(ctx, view, extent, width, height) {
  if (!view) return;
  const [x, y] = localPosition(view.center, extent, width, height);
  const [left, top] = localPosition([view.west, view.north], extent, width, height);
  const [right, bottom] = localPosition([view.east, view.south], extent, width, height);
  const boxWidth = Math.min(width * .98, Math.max(5, right - left));
  const boxHeight = Math.min(height * .98, Math.max(5, bottom - top));
  ctx.strokeStyle = '#f3f2d7';
  ctx.setLineDash([3, 2]);
  ctx.strokeRect(x - boxWidth / 2, y - boxHeight / 2, boxWidth, boxHeight);
  ctx.setLineDash([]);
  dot(ctx, x, y, 2, '#fff4d4');
}

export function createAtlasOverview({ canvas, preview, onAim }) {
  let mode = 'world';
  let cities = [];
  let camera = { yaw: 0, pitch: 0, zoom: 1 };
  let points = [];
  let extent;
  let view;
  let selected = null;
  let raf = 0;
  const compact = canvas.getContext('2d');
  const large = preview.getContext('2d');

  function prepare(target, ctx) {
    const width = target.clientWidth;
    const height = target.clientHeight;
    if (!width || !height) return null;
    const ratio = Math.min(devicePixelRatio || 1, 2);
    if (target.width !== Math.round(width * ratio) || target.height !== Math.round(height * ratio)) {
      target.width = Math.round(width * ratio);
      target.height = Math.round(height * ratio);
    }
    ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
    ctx.clearRect(0, 0, width, height);
    grid(ctx, width, height);
    return [width, height];
  }

  function paintCity(ctx, width, height, isPreview = false) {
    if (!extent) return;
    for (const point of points) {
      const [x, y] = localPosition(point.coord, extent, width, height);
      const active = point.id === selected;
      dot(ctx, x, y, active ? (isPreview ? 8 : 4) : (isPreview ? 3.5 : 2),
        active ? '#fff2d5' : point.approximate ? '#8ac0b0' : '#ffad8d');
    }
    if (!isPreview) cityBoundsFrame(ctx, view, extent, width, height);
  }

  function paint() {
    raf = 0;
    const size = prepare(canvas, compact);
    if (size) {
      if (mode === 'city') paintCity(compact, ...size);
      else paintWorld(compact, ...size, cities, camera);
    }
    if (mode === 'city' && !preview.hidden) {
      const largeSize = prepare(preview, large);
      if (largeSize) paintCity(large, ...largeSize, true);
    }
  }

  function redraw() {
    if (!raf) raf = requestAnimationFrame(paint);
  }

  const observer = new ResizeObserver(redraw);
  observer.observe(canvas);
  observer.observe(preview);

  canvas.addEventListener('click', (event) => {
    if (mode !== 'world') return;
    const box = canvas.getBoundingClientRect();
    onAim(insetCoordinate([event.clientX - box.left, event.clientY - box.top], box.width, box.height));
  });

  canvas.addEventListener('keydown', (event) => {
    if (mode !== 'world') return;
    const delta = { ArrowLeft: [-15, 0], ArrowRight: [15, 0], ArrowUp: [0, 10], ArrowDown: [0, -10] }[event.key];
    if (!delta) return;
    event.preventDefault();
    const [lon, lat] = cameraCoordinate(camera);
    onAim([lon + delta[0], lat + delta[1]]);
  });

  return {
    setWorld(items) { cities = items; mode = 'world'; redraw(); },
    setCamera(next) {
      if (mode !== 'world') return;
      if (Math.abs(camera.yaw - next.yaw) + Math.abs(camera.pitch - next.pitch) + Math.abs(camera.zoom - next.zoom) < .004) return;
      camera = { ...next };
      redraw();
    },
    setCity(center, features, selectedId) {
      mode = 'city';
      points = features.map((item) => ({ id: item.id, coord: item.geometry.coordinates, approximate: item.properties.geocodeStatus !== 'ok' }));
      const anchor = center ? [center[1], center[0]] : points[0]?.coord;
      extent = anchor ? cityExtent(anchor, points.map((point) => point.coord)) : null;
      selected = selectedId;
      redraw();
    },
    setMapView(next) { view = next; redraw(); },
    redraw,
  };
}
