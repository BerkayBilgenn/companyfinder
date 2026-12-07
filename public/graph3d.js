import { shortestYaw } from './atlas-view.js';

/* Minimal 3D stage: camera, perspective projection, pointer interaction,
   glow sprites and a parallax starfield. No dependencies, no WebGL. */

const CAMERA_DIST = 2100;
const FOCAL = 1500;
const MIN_ZOOM = 0.32;
const MAX_ZOOM = 3.2;
const MONO = '"SFMono-Regular", "SF Mono", ui-monospace, Menlo, Consolas, monospace';

const clamp = (value, min, max) => Math.min(max, Math.max(min, value));

function hexToRgba(hex, alpha) {
  const value = String(hex || '#ffffff').replace('#', '');
  const full = value.length === 3
    ? value.split('').map((char) => char + char).join('')
    : value.padEnd(6, '0').slice(0, 6);
  const r = parseInt(full.slice(0, 2), 16) || 0;
  const g = parseInt(full.slice(2, 4), 16) || 0;
  const b = parseInt(full.slice(4, 6), 16) || 0;
  return `rgba(${r}, ${g}, ${b}, ${alpha})`;
}

function mulberry32(seed) {
  let a = seed >>> 0;
  return () => {
    a += 0x6d2b79f5;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const spriteCache = new Map();

export function glowSprite(color) {
  const key = String(color || '#ffffff');
  if (spriteCache.has(key)) return spriteCache.get(key);
  const size = 96;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  const gradient = ctx.createRadialGradient(size / 2, size / 2, 0, size / 2, size / 2, size / 2);
  gradient.addColorStop(0, hexToRgba(key, 0.85));
  gradient.addColorStop(0.28, hexToRgba(key, 0.34));
  gradient.addColorStop(0.62, hexToRgba(key, 0.08));
  gradient.addColorStop(1, hexToRgba(key, 0));
  ctx.fillStyle = gradient;
  ctx.fillRect(0, 0, size, size);
  spriteCache.set(key, canvas);
  return canvas;
}

export function drawGlow(ctx, color, x, y, radius, alpha = 1) {
  const sprite = glowSprite(color);
  ctx.globalAlpha = clamp(alpha, 0, 1);
  ctx.drawImage(sprite, x - radius, y - radius, radius * 2, radius * 2);
  ctx.globalAlpha = 1;
}

export function drawCore(ctx, x, y, radius, color, alpha = 1) {
  ctx.globalAlpha = clamp(alpha, 0, 1);
  ctx.beginPath();
  ctx.arc(x, y, radius, 0, Math.PI * 2);
  ctx.fillStyle = color;
  ctx.fill();
  if (radius > 3) {
    ctx.beginPath();
    ctx.arc(x - radius * 0.24, y - radius * 0.28, radius * 0.34, 0, Math.PI * 2);
    ctx.fillStyle = 'rgba(255, 255, 255, 0.5)';
    ctx.fill();
  }
  ctx.globalAlpha = 1;
}

export function drawLine(ctx, from, to, color, alpha = 1, width = 1) {
  ctx.globalAlpha = clamp(alpha, 0, 1);
  ctx.strokeStyle = color;
  ctx.lineWidth = width;
  ctx.beginPath();
  ctx.moveTo(from.x, from.y);
  ctx.lineTo(to.x, to.y);
  ctx.stroke();
  ctx.globalAlpha = 1;
}

export function drawLabel(ctx, text, x, y, options = {}) {
  const {
    color = 'rgba(230, 239, 226, 0.9)',
    alpha = 1,
    size = 10,
    weight = 500,
    align = 'center',
    baseline = 'bottom',
    shadow = true,
  } = options;
  ctx.globalAlpha = clamp(alpha, 0, 1);
  ctx.font = `${weight} ${size}px ${MONO}`;
  ctx.textAlign = align;
  ctx.textBaseline = baseline;
  if (shadow) {
    ctx.shadowColor = 'rgba(0, 0, 0, 0.9)';
    ctx.shadowBlur = 5;
  }
  ctx.fillStyle = color;
  ctx.fillText(text, x, y);
  ctx.shadowBlur = 0;
  ctx.globalAlpha = 1;
}

export function drawStarfield(ctx, width, height, camera, time = 0) {
  const rand = mulberry32(90210);
  const count = Math.round(clamp((width * height) / 9000, 90, 220));
  for (let i = 0; i < count; i += 1) {
    const baseX = rand();
    const baseY = rand();
    const depth = 0.25 + rand() * 0.95;
    const size = 0.35 + rand() * 1.15;
    const phase = rand() * Math.PI * 2;
    const speed = 0.0007 + rand() * 0.0016;
    const x = ((baseX * width + camera.yaw * 46 * depth) % width + width) % width;
    const y = ((baseY * height + camera.pitch * 34 * depth) % height + height) % height;
    const twinkle = 0.35 + 0.65 * (0.5 + 0.5 * Math.sin(time * speed + phase));
    ctx.globalAlpha = (0.08 + depth * 0.22) * twinkle;
    ctx.fillStyle = i % 11 === 0 ? '#c6ff4a' : '#dbe8d6';
    ctx.beginPath();
    ctx.arc(x, y, size, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.globalAlpha = 1;
}

export function fibonacciSphere(index, total) {
  const offset = 2 / Math.max(1, total);
  const increment = Math.PI * (3 - Math.sqrt(5));
  const y = index * offset - 1 + offset / 2;
  const radius = Math.sqrt(Math.max(0, 1 - y * y));
  const phi = index * increment;
  return {
    x: Math.cos(phi) * radius,
    y,
    z: Math.sin(phi) * radius,
  };
}

export function createStage(canvas, options = {}) {
  const ctx = canvas.getContext('2d', { alpha: true });
  let width = 1;
  let height = 1;
  let dpr = 1;
  let fit = 1;
  let raf = 0;
  let running = false;
  let lastTime = 0;
  let renderer = null;
  let hitTest = null;
  let hovered = null;
  let pointer = null;
  let moved = false;
  let autoRotate = true;
  let autoRotateSpeed = 0.000045;
  let cameraAnim = null;
  let lastHoverCheck = 0;

  const pointers = new Map();
  const camera = { yaw: 0.55, pitch: -0.18, zoom: 1 };
  const home = { yaw: 0.55, pitch: -0.18, zoom: 1 };
  const reducedMotion = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;

  function resize() {
    const rect = canvas.getBoundingClientRect();
    width = Math.max(1, rect.width);
    height = Math.max(1, rect.height);
    dpr = Math.min(window.devicePixelRatio || 1, 2);
    fit = clamp(Math.min(width, height) / 400, 1, 2.6);
    canvas.width = Math.round(width * dpr);
    canvas.height = Math.round(height * dpr);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  }

  function project(x, y, z) {
    const cy = Math.cos(camera.yaw);
    const sy = Math.sin(camera.yaw);
    const rx = x * cy + z * sy;
    const rz1 = -x * sy + z * cy;
    const cp = Math.cos(camera.pitch);
    const sp = Math.sin(camera.pitch);
    const ry = y * cp - rz1 * sp;
    const rz = y * sp + rz1 * cp;
    const depth = CAMERA_DIST + rz;
    if (depth < 140) return null;
    const scale = (FOCAL / depth) * camera.zoom * fit;
    return {
      x: width / 2 + rx * scale,
      y: height / 2 + ry * scale,
      z: rz,
      depth,
      scale,
    };
  }

  function localPoint(event) {
    const rect = canvas.getBoundingClientRect();
    return { x: event.clientX - rect.left, y: event.clientY - rect.top };
  }

  function setHover(hit, event) {
    const next = hit || null;
    const changed = (hovered?.kind || null) !== (next?.kind || null)
      || (hovered?.node?.id || hovered?.city?.key || null) !== (next?.node?.id || next?.city?.key || null);
    hovered = next;
    if (changed) options.onHover?.(hovered, event);
    else if (event) options.onHoverMove?.(hovered, event);
    canvas.style.cursor = hovered ? 'pointer' : (pointer ? 'grabbing' : 'grab');
  }

  function tick(now) {
    const dt = lastTime ? Math.min(64, now - lastTime) : 16;
    lastTime = now;

    if (cameraAnim) {
      const t = clamp((now - cameraAnim.start) / cameraAnim.duration, 0, 1);
      const eased = t < 0.5 ? 4 * t * t * t : 1 - ((-2 * t + 2) ** 3) / 2;
      camera.yaw = cameraAnim.from.yaw + (cameraAnim.to.yaw - cameraAnim.from.yaw) * eased;
      camera.pitch = cameraAnim.from.pitch + (cameraAnim.to.pitch - cameraAnim.from.pitch) * eased;
      camera.zoom = cameraAnim.from.zoom + (cameraAnim.to.zoom - cameraAnim.from.zoom) * eased;
      if (t >= 1) cameraAnim = null;
    } else if (autoRotate && !pointer && !hovered) {
      camera.yaw += autoRotateSpeed * dt;
    }

    ctx.clearRect(0, 0, width, height);
    if (renderer) {
      renderer({
        ctx,
        width,
        height,
        project,
        camera,
        hovered,
        time: now,
        dt,
      });
    }
    raf = requestAnimationFrame(tick);
  }

  function start() {
    if (running) return;
    running = true;
    lastTime = 0;
    resize();
    raf = requestAnimationFrame(tick);
  }

  function stop() {
    running = false;
    cancelAnimationFrame(raf);
    raf = 0;
  }

  function setView(view, { animate = true } = {}) {
    const target = {
      yaw: shortestYaw(camera.yaw, view.yaw ?? camera.yaw),
      pitch: view.pitch ?? camera.pitch,
      zoom: clamp(view.zoom ?? camera.zoom, MIN_ZOOM, MAX_ZOOM),
    };
    if (!animate || reducedMotion) {
      Object.assign(camera, target);
      cameraAnim = null;
      return;
    }
    cameraAnim = {
      from: { ...camera },
      to: target,
      start: performance.now(),
      duration: 470,
    };
  }

  function setHome(view) {
    Object.assign(home, view);
  }

  function resetView({ animate = true } = {}) {
    setView(home, { animate });
  }

  function nudge(deltaYaw, deltaPitch) {
    cameraAnim = null;
    camera.yaw += deltaYaw;
    camera.pitch = clamp(camera.pitch + deltaPitch, -1.35, 1.35);
  }

  function zoomBy(factor) {
    cameraAnim = null;
    camera.zoom = clamp(camera.zoom * factor, MIN_ZOOM, MAX_ZOOM);
  }

  canvas.addEventListener('pointerdown', (event) => {
    if (event.pointerType === 'mouse' && event.button !== 0) return;
    cameraAnim = null;
    try { canvas.setPointerCapture(event.pointerId); } catch { /* ignore */ }
    pointers.set(event.pointerId, { x: event.clientX, y: event.clientY });
    if (pointers.size === 1) {
      pointer = { x: event.clientX, y: event.clientY };
      moved = false;
      canvas.style.cursor = 'grabbing';
      setHover(null);
    } else if (pointers.size === 2) {
      const [a, b] = [...pointers.values()];
      pointer = null;
      pointers.pinch = {
        dist: Math.hypot(a.x - b.x, a.y - b.y),
        zoom: camera.zoom,
      };
    }
    canvas.classList.add('is-pointer-focus');
    canvas.focus({ preventScroll: true });
  });

  canvas.addEventListener('pointermove', (event) => {
    const point = localPoint(event);
    if (pointers.has(event.pointerId)) {
      pointers.set(event.pointerId, { x: event.clientX, y: event.clientY });
    }

    if (pointers.size === 2 && pointers.pinch) {
      const [a, b] = [...pointers.values()];
      const dist = Math.hypot(a.x - b.x, a.y - b.y);
      if (pointers.pinch.dist > 0) {
        camera.zoom = clamp(pointers.pinch.zoom * (dist / pointers.pinch.dist), MIN_ZOOM, MAX_ZOOM);
      }
      return;
    }

    if (pointer) {
      const dx = event.clientX - pointer.x;
      const dy = event.clientY - pointer.y;
      if (Math.abs(dx) + Math.abs(dy) > 2) moved = true;
      camera.yaw += dx * 0.005;
      camera.pitch = clamp(camera.pitch + dy * 0.0042, -1.35, 1.35);
      pointer = { x: event.clientX, y: event.clientY };
      return;
    }

    // Throttle hit testing a little; canvas hover is cheap but not free.
    const now = performance.now();
    if (now - lastHoverCheck < 24) return;
    lastHoverCheck = now;
    const hit = hitTest ? hitTest(point.x, point.y) : null;
    setHover(hit, event);
  });

  function finishPointer(event, cancelled = false) {
    const point = localPoint(event);
    pointers.delete(event.pointerId);
    if (pointers.size < 2) pointers.pinch = null;

    if (!cancelled && pointers.size === 0 && pointer && !moved) {
      const hit = hitTest ? hitTest(point.x, point.y) : null;
      if (hit) options.onPick?.(hit);
      else options.onBackground?.();
    }
    if (pointers.size === 0) {
      pointer = null;
      canvas.style.cursor = hovered ? 'pointer' : 'grab';
    }
  }

  canvas.addEventListener('pointerup', (event) => finishPointer(event));
  canvas.addEventListener('pointercancel', (event) => finishPointer(event, true));
  canvas.addEventListener('pointerleave', () => {
    if (!pointer) setHover(null);
  });

  canvas.addEventListener('wheel', (event) => {
    event.preventDefault();
    zoomBy(Math.exp(-event.deltaY * 0.0011));
  }, { passive: false });

  canvas.addEventListener('dblclick', (event) => {
    event.preventDefault();
    resetView();
  });

  canvas.addEventListener('blur', () => canvas.classList.remove('is-pointer-focus'));
  canvas.addEventListener('keydown', (event) => {
    canvas.classList.remove('is-pointer-focus');
    const step = 0.09;
    if (event.key === 'ArrowLeft') { nudge(-step, 0); event.preventDefault(); }
    else if (event.key === 'ArrowRight') { nudge(step, 0); event.preventDefault(); }
    else if (event.key === 'ArrowUp') { nudge(0, -step); event.preventDefault(); }
    else if (event.key === 'ArrowDown') { nudge(0, step); event.preventDefault(); }
    else if (event.key === '+' || event.key === '=') { zoomBy(1.12); event.preventDefault(); }
    else if (event.key === '-' || event.key === '_') { zoomBy(0.89); event.preventDefault(); }
    else if (event.key === '0') { resetView(); event.preventDefault(); }
  });

  const observer = new ResizeObserver(() => {
    resize();
  });
  observer.observe(canvas);

  return {
    camera,
    get width() { return width; },
    get height() { return height; },
    get fit() { return fit; },
    get hovered() { return hovered; },
    project,
    start,
    stop,
    resize,
    setRenderer(fn) { renderer = fn; },
    setHitTest(fn) { hitTest = fn; },
    setView,
    setHome,
    resetView,
    setAutoRotate(value) { autoRotate = Boolean(value); },
    getAutoRotate() { return autoRotate; },
    setAutoRotateSpeed(value) { autoRotateSpeed = Number(value) || 0; },
    nudge,
    zoomBy,
    clearHover() { setHover(null); },
    isReducedMotion: reducedMotion,
  };
}
