import { buildNetwork } from './graph-data.js';
import {
  drawGlow,
  drawLabel,
  drawLine,
  fibonacciSphere,
} from './graph3d.js';

const COLORS = {
  new: '#a2c8d5',
  contacted: '#f7cc94',
  qualified: '#a9deb9',
  rejected: '#e48e86',
  sector: '#eac88e',
  city: '#ffad8d',
};

const HOME = { yaw: 0.42, pitch: -0.18, zoom: 1 };
const MONO = '"SFMono-Regular", "SF Mono", ui-monospace, Menlo, Consolas, monospace';
const TAU = Math.PI * 2;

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

const clamp = (value, min, max) => Math.min(max, Math.max(min, value));
const easeOut = (t) => 1 - (1 - t) ** 3;

export function createNetworkLens({ stage, webglCanvas }) {
  let nodes = [];
  let links = [];
  let projected = new Map();
  let info = { total: 0, shown: 0, leadCount: 0, truncated: false };
  let ticks = 0;
  let settling = false;
  let focus = null;
  let worldRadius = 240;
  let lastLeads = [];
  let active = false;
  let three = null;
  let threePending = false;

  function showRenderer(show) {
    if (webglCanvas) webglCanvas.hidden = !show;
    if (show) document.body.dataset.networkRenderer = 'three';
    else delete document.body.dataset.networkRenderer;
  }

  function setActive(value) {
    active = value;
    if (!active) {
      showRenderer(false);
      return;
    }
    if (!webglCanvas || three || threePending) return;
    threePending = true;
    import('./network-three.js').then(({ createThreeNetwork }) => {
      three = createThreeNetwork({ canvas: webglCanvas, reducedMotion: stage.isReducedMotion });
      three?.setGraph(nodes, links, { animate: active });
    }).catch((error) => {
      console.warn('[LeadForge] WebGL ağ sahnesi açılamadı.', error);
    });
  }

  function nodeRadius(node) {
    if (node.type === 'lead') return 3 + (clamp(node.score, 0, 100) / 100) * 3.7;
    return clamp(7 + Math.sqrt(Math.max(1, node.count)) * 1.1, 8, 18);
  }

  function nodeColor(node) {
    if (node.type === 'lead') return COLORS[node.status] || COLORS.new;
    return node.type === 'sector' ? COLORS.sector : COLORS.city;
  }

  function seedNode(node, index, total, rng) {
    const direction = fibonacciSphere(index, total);
    const radius = node.type === 'lead'
      ? 230 + rng() * 220
      : 560 + rng() * 90;
    return {
      ...node,
      x: direction.x * radius,
      y: direction.y * radius,
      z: direction.z * radius,
      vx: 0,
      vy: 0,
      vz: 0,
      born: 0,
    };
  }

  function resolveLinks() {
    const byId = new Map(nodes.map((node) => [node.id, node]));
    links = links
      .map((link) => ({
        ...link,
        sourceNode: byId.get(link.source),
        targetNode: byId.get(link.target),
      }))
      .filter((link) => link.sourceNode && link.targetNode);
  }

  function applyFocus(hubId) {
    if (!hubId) {
      focus = null;
      return;
    }
    const hub = nodes.find((node) => node.id === hubId);
    if (!hub) {
      focus = null;
      return;
    }
    const leadIds = new Set();
    const hubIds = new Set([hubId]);
    for (const link of links) {
      if (link.target === hubId) leadIds.add(link.source);
    }
    for (const link of links) {
      if (leadIds.has(link.source)) hubIds.add(link.target);
    }
    focus = { hubId, leadIds, hubIds };
  }

  function setData(leads, { animate = false } = {}) {
    lastLeads = Array.isArray(leads) ? leads : [];
    const previousFocus = focus?.hubId || null;
    const built = buildNetwork(lastLeads);
    const previous = new Map(nodes.map((node) => [node.id, node]));
    const rng = mulberry32(20261206);
    const now = performance.now();

    nodes = built.nodes.map((node, index) => {
      const old = previous.get(node.id);
      if (old) {
        return {
          ...node,
          x: old.x,
          y: old.y,
          z: old.z,
          vx: old.vx,
          vy: old.vy,
          vz: old.vz,
          born: old.born,
        };
      }
      const seeded = seedNode(node, index, built.nodes.length, rng);
      if (animate) seeded.born = now + Math.min(index * 5, 1200);
      return seeded;
    });

    links = built.links;
    resolveLinks();
    info = {
      total: built.total,
      shown: built.shown,
      leadCount: built.leadCount,
      truncated: built.truncated,
    };
    ticks = 0;
    settling = nodes.length > 1;
    if (nodes.length === 1) {
      const only = nodes[0];
      only.x = 0;
      only.y = 0;
      only.z = 0;
      worldRadius = 240;
    }
    projected = new Map();
    applyFocus(previousFocus);
    three?.setGraph(nodes, links, { animate: active && (animate || previous.size === 0) });
  }

  function recenter() {
    const n = nodes.length;
    if (!n) return;
    let cx = 0;
    let cy = 0;
    let cz = 0;
    for (const node of nodes) {
      cx += node.x;
      cy += node.y;
      cz += node.z;
    }
    cx /= n;
    cy /= n;
    cz /= n;
    let radius = 0;
    for (const node of nodes) {
      node.x -= cx;
      node.y -= cy;
      node.z -= cz;
      node.vx = 0;
      node.vy = 0;
      node.vz = 0;
      radius = Math.max(radius, Math.hypot(node.x, node.y, node.z));
    }
    worldRadius = Math.max(60, radius);
  }

  function simulate(count) {
    const n = nodes.length;
    if (n < 2) return;

    const compact = n > 60;
    const small = n <= 16;
    const repulsion = small ? 4200 : 2600;
    const spring = 0.0026;
    const springLength = small ? 238 : compact ? 132 : 174;
    const centerPull = small ? 0.00045 : 0.00065;
    const damping = 0.9;
    const maxSpeed = 7;
    const hubRepel = small ? 3.1 : 2.4;

    for (let step = 0; step < count; step += 1) {
      for (let i = 0; i < n; i += 1) {
        const a = nodes[i];
        for (let j = i + 1; j < n; j += 1) {
          const b = nodes[j];
          let dx = a.x - b.x;
          let dy = a.y - b.y;
          let dz = a.z - b.z;
          let d2 = dx * dx + dy * dy + dz * dz;
          if (d2 < 0.01) {
            dx = (i % 7) - 3;
            dy = (j % 5) - 2;
            dz = ((i + j) % 9) - 4;
            d2 = dx * dx + dy * dy + dz * dz || 1;
          }
          const dist = Math.sqrt(d2);
          const hubBoost = a.type !== 'lead' && b.type !== 'lead' ? hubRepel : 1;
          const collision = dist < 18 ? (18 - dist) * 0.09 : 0;
          const force = (repulsion / (d2 + 320)) * hubBoost + collision;
          const fx = (dx / dist) * force;
          const fy = (dy / dist) * force;
          const fz = (dz / dist) * force;
          a.vx += fx;
          a.vy += fy;
          a.vz += fz;
          b.vx -= fx;
          b.vy -= fy;
          b.vz -= fz;
        }
        a.vx -= a.x * centerPull;
        a.vy -= a.y * centerPull;
        a.vz -= a.z * centerPull;
      }

      for (const link of links) {
        const a = link.sourceNode;
        const b = link.targetNode;
        const dx = b.x - a.x;
        const dy = b.y - a.y;
        const dz = b.z - a.z;
        const dist = Math.sqrt(dx * dx + dy * dy + dz * dz) || 1;
        const force = (dist - springLength) * spring;
        const fx = (dx / dist) * force;
        const fy = (dy / dist) * force;
        const fz = (dz / dist) * force;
        a.vx += fx;
        a.vy += fy;
        a.vz += fz;
        b.vx -= fx;
        b.vy -= fy;
        b.vz -= fz;
      }

      for (const node of nodes) {
        node.vx *= damping;
        node.vy *= damping;
        node.vz *= damping;
        const speed = Math.sqrt(node.vx * node.vx + node.vy * node.vy + node.vz * node.vz);
        if (speed > maxSpeed) {
          const scale = maxSpeed / speed;
          node.vx *= scale;
          node.vy *= scale;
          node.vz *= scale;
        }
        node.x += node.vx;
        node.y += node.vy;
        node.z += node.vz;
        const radius = Math.sqrt(node.x * node.x + node.y * node.y + node.z * node.z);
        if (radius > 860) {
          const scale = 860 / radius;
          node.x *= scale;
          node.y *= scale;
          node.z *= scale;
        }
      }
    }
  }

  function render(frame) {
    const meshPoints = active && three?.draw(frame, focus);
    if (meshPoints) {
      if (webglCanvas.hidden) showRenderer(true);
      projected = meshPoints;
      return;
    }
    if (webglCanvas && !webglCanvas.hidden) showRenderer(false);
    const { ctx, width, height, project, camera, hovered, time } = frame;
    if (!nodes.length) return;

    if (settling) {
      const budget = nodes.length > 260 ? 4 : 6;
      simulate(budget);
      ticks += budget;
      if (ticks >= 210) {
        settling = false;
        recenter();
      }
    }

    const center = project(0, 0, 0);
    const sceneRadius = Math.max(570, worldRadius);
    const fit = Math.min(1, Math.min(width, height) * .47 / (sceneRadius * center.scale / camera.zoom));
    projected = new Map();
    for (const node of nodes) {
      const point = project(node.x, node.y, node.z);
      if (!point) continue;
      const x = center.x + (point.x - center.x) * fit;
      const y = center.y + (point.y - center.y) * fit;
      projected.set(node.id, { ...point, x, y, node, radius: nodeRadius(node) * clamp(camera.zoom, .65, 1.45) });
    }

    const hoveredId = hovered?.node?.id || null;
    const focusLeadIds = focus?.leadIds;
    const focusHubIds = focus?.hubIds;

    function alphaFor(node) {
      if (!focus) return 1;
      if (node.type === 'lead') return focusLeadIds.has(node.id) ? 1 : 0.16;
      return focusHubIds.has(node.id) ? 1 : 0.16;
    }

    // Links first, behind nodes.
    for (const link of links) {
      const a = projected.get(link.source);
      const b = projected.get(link.target);
      if (!a || !b) continue;
      const sourceAlpha = alphaFor(link.sourceNode);
      const targetAlpha = alphaFor(link.targetNode);
      const visible = Math.min(sourceAlpha, targetAlpha);
      if (visible < 0.12) continue;
      const depthAlpha = clamp(1.2 - (a.depth + b.depth) / 4200, 0.22, 1);
      const highlight = [hoveredId, focus?.hubId].some((id) => id && (link.source === id || link.target === id));
      const color = link.type === 'sector' ? COLORS.sector : COLORS.city;
      drawLine(
        ctx,
        a,
        b,
        color,
        (highlight ? .88 : .42) * depthAlpha * visible,
        highlight ? 1.35 : .82,
      );
    }

    const ordered = [...projected.values()].sort((a, b) => b.depth - a.depth);
    const labelQueue = [];

    for (const point of ordered) {
      const node = point.node;
      const alpha = alphaFor(node);
      if (alpha < 0.12) continue;

      const depthAlpha = clamp(1.28 - point.depth / 3600, 0.28, 1);
      let radius = point.radius;
      if (hoveredId === node.id) radius *= 1.45;

      if (node.born) {
        const age = time - node.born;
        if (age < 720) {
          const progress = clamp(age / 720, 0, 1);
          radius *= 0.2 + 0.8 * easeOut(progress);
        }
      }

      const color = nodeColor(node);
      const isHub = node.type !== 'lead';
      const selected = focus?.hubId === node.id;
      if (isHub && alpha > .5) drawGlow(ctx, color, point.x, point.y, radius * 3.6, selected ? .62 : .23);
      ctx.globalAlpha = alpha * (isHub ? 1 : .86);
      ctx.fillStyle = color;
      ctx.strokeStyle = color;
      ctx.beginPath();
      if (node.type === 'city') {
        ctx.moveTo(point.x, point.y - radius);
        ctx.lineTo(point.x + radius, point.y);
        ctx.lineTo(point.x, point.y + radius);
        ctx.lineTo(point.x - radius, point.y);
        ctx.closePath();
        ctx.lineWidth = 1.6;
        ctx.stroke();
        ctx.beginPath();
        ctx.arc(point.x, point.y, 2.7, 0, TAU);
        ctx.fill();
      } else {
        ctx.arc(point.x, point.y, radius, 0, TAU);
        if (isHub) {
          ctx.lineWidth = 1.5;
          ctx.stroke();
          ctx.beginPath();
          ctx.arc(point.x, point.y, radius * .42, 0, TAU);
        }
        ctx.fill();
      }
      ctx.globalAlpha = 1;

      if (hoveredId === node.id) {
        ctx.globalAlpha = 0.8 * depthAlpha;
        ctx.strokeStyle = '#ffffff';
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.arc(point.x, point.y, radius + 6, 0, Math.PI * 2);
        ctx.stroke();
        ctx.globalAlpha = 1;
      }

      const showLabel = hoveredId === node.id || selected
        || (alpha > .5 && (isHub || (width > 560 && node.score >= 92)));
      if (showLabel) {
        const isHovered = hoveredId === node.id;
        labelQueue.push({
          text: isHub ? `${node.label.length > 26 ? node.label.slice(0, 25) + '…' : node.label} · ${node.count}` : node.label.slice(0, 44),
          x: point.x,
          y: point.y - radius - 7,
          color: isHub ? color : '#e4f0ed',
          alpha: isHub ? .95 : .83,
          size: isHub ? 11 : 10,
          weight: isHub ? 600 : 500,
          priority: isHovered ? 0 : isHub ? 1 : node.score >= 92 ? 2 : 3,
        });
      }
    }

    // Label placement: hovered labels always win, then hubs, then high scores.
    // Skip any label whose box would collide with one already placed.
    labelQueue.sort((a, b) => a.priority - b.priority);
    const placed = [];
    for (const label of labelQueue) {
      ctx.font = `${label.weight} ${label.size}px ${MONO}`;
      const textWidth = ctx.measureText(label.text).width;
      const box = {
        x: label.x - textWidth / 2 - 4,
        y: label.y - label.size - 4,
        w: textWidth + 8,
        h: label.size + 8,
      };
      const outside = box.x < 5 || box.x + box.w > width - 5 || box.y < 12 || box.y + box.h > height - 9;
      if (outside) continue;
      const collides = placed.some((other) => (
        box.x < other.x + other.w
        && box.x + box.w > other.x
        && box.y < other.y + other.h
        && box.y + box.h > other.y
      ));
      if (collides && label.priority > 0) continue;
      drawLabel(ctx, label.text, label.x, label.y, {
        color: label.color,
        alpha: label.alpha,
        size: label.size,
        weight: label.weight,
      });
      placed.push(box);
    }
  }

  function hitTest(x, y) {
    let best = null;
    let bestDistance = Infinity;
    for (const point of projected.values()) {
      const node = point.node;
      if (focus) {
        const visible = node.type === 'lead'
          ? focus.leadIds.has(node.id)
          : focus.hubIds.has(node.id);
        if (!visible) continue;
      }
      const radius = point.radius;
      const distance = Math.hypot(x - point.x, y - point.y);
      if (distance <= Math.max(11, radius + 5) && distance < bestDistance) {
        bestDistance = distance;
        best = node;
      }
    }
    if (!best) return null;
    return { kind: best.type === 'lead' ? 'lead' : 'hub', node: best };
  }

  function setFocus(hubId) {
    applyFocus(hubId);
  }

  function clearFocus() {
    focus = null;
  }

  function getFocus() {
    return focus;
  }

  function getHubLeads(hubId) {
    if (!hubId) return [];
    const leadIds = new Set(
      links.filter((link) => link.target === hubId).map((link) => link.source),
    );
    return nodes.filter((node) => node.type === 'lead' && leadIds.has(node.id));
  }

  function resetLayout() {
    const rng = mulberry32(777);
    nodes = nodes.map((node, index) => ({
      ...seedNode(node, index, nodes.length, rng),
      born: performance.now() + index * 8,
    }));
    resolveLinks();
    ticks = 0;
    settling = true;
    focus = null;
    three?.setGraph(nodes, links, { animate: active });
  }

  function getNodeScreen(id) {
    const point = projected.get(id);
    return point ? { x: point.x, y: point.y, radius: point.radius } : null;
  }

  function getNodes() {
    return nodes;
  }

  return {
    home: HOME,
    render,
    hitTest,
    setData,
    setActive,
    setFocus,
    clearFocus,
    getFocus,
    getHubLeads,
    resetLayout,
    getNodeScreen,
    getNodes,
    getInfo: () => info,
    getLeads: () => lastLeads,
  };
}
