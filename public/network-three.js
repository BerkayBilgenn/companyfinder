import * as THREE from './vendor/three/three.module.min.js';
import { graphVolume, networkLayout } from './network-layout.js';

const COLORS = {
  new: '#a5edf1',
  contacted: '#efc485',
  qualified: '#a8e8c3',
  rejected: '#e8a5a5',
  sector: '#ffd38d',
  city: '#ffab9a',
};
const CAMERA_FOV = 37;
const CURVE_STEPS = 10;
const ORIGIN_YAW = .42;
const ORIGIN_PITCH = -.18;
const TAU = 2 * Math.PI;
const ease = (value) => 1 - (1 - value) ** 3;
const clamp = (value, min, max) => Math.min(max, Math.max(min, value));

function nodeColor(node) {
  return node.type === 'lead' ? COLORS[node.status] || COLORS.new : COLORS[node.type];
}

function nodeSize(node) {
  if (node.type === 'lead') return .055 + clamp(Number(node.score) || 0, 0, 100) * .00062;
  return node.type === 'city' ? .155 + Math.min(.12, Math.sqrt(node.count) * .016) : .17 + Math.min(.15, Math.sqrt(node.count) * .024);
}

function glowTexture() {
  const image = document.createElement('canvas');
  image.width = image.height = 96;
  const ctx = image.getContext('2d');
  const gradient = ctx.createRadialGradient(48, 48, 0, 48, 48, 48);
  gradient.addColorStop(0, 'rgba(255,255,255,0.94)');
  gradient.addColorStop(.2, 'rgba(255,255,255,0.48)');
  gradient.addColorStop(.49, 'rgba(255,255,255,0.11)');
  gradient.addColorStop(1, 'rgba(255,255,255,0)');
  ctx.fillStyle = gradient;
  ctx.fillRect(0, 0, 96, 96);
  return new THREE.CanvasTexture(image);
}

function ellipse(radius, ratio) {
  return new THREE.BufferGeometry().setFromPoints(Array.from({ length: 100 }, (_, index) => {
    const angle = index * TAU / 100;
    return new THREE.Vector3(Math.cos(angle) * radius, Math.sin(angle) * radius * ratio, 0);
  }));
}

function cameraFit({ extent }, aspect) {
  const tangent = Math.tan(THREE.MathUtils.degToRad(CAMERA_FOV / 2));
  const width = (extent[0] + .42) / (.87 * tangent * aspect);
  const height = (extent[1] + .4) / (.73 * tangent);
  return Math.max(5.3, width, height) + Math.min(2, extent[2]) + .45;
}

function focusVolume(layout, focus) {
  if (!focus) return layout.volume;
  const points = [...focus.leadIds, focus.hubId].map((id) => layout.points.get(id)).filter(Boolean);
  return points.length ? graphVolume(points) : layout.volume;
}

function shorten(ctx, string, limit) {
  if (ctx.measureText(string).width <= limit) return string;
  const words = String(string).split(/\s+/);
  while (words.length > 1 && ctx.measureText(words.join(' ') + '…').width > limit) words.pop();
  let value = words.join(' ');
  while (value.length > 1 && ctx.measureText(value + '…').width > limit) value = value.slice(0, -1);
  return value + '…';
}

function labelLines(ctx, text, limit, multiline) {
  if (!multiline || ctx.measureText(text).width <= limit) return [shorten(ctx, text, limit)];
  const words = text.split(/\s+/);
  const lines = [words.shift()];
  for (const word of words) {
    if (lines.length === 1 && ctx.measureText(lines[0] + ' ' + word).width <= limit) lines[0] += ' ' + word;
    else if (lines.length === 1) lines.push(word);
    else lines[1] += ' ' + word;
  }
  return lines.map((line) => shorten(ctx, line, limit));
}

function labels(ctx, projected, { width, height, hovered, focus }) {
  const candidates = [];
  for (const point of projected.values()) {
    if (!point.visible) continue;
    const { node } = point;
    const hover = hovered === node.id;
    const selected = focus?.hubId === node.id;
    if (node.type === 'lead' && !hover && (width < 670 || node.score < 96 || focus)) continue;
    candidates.push({ ...point, priority: hover ? 0 : selected ? 1 : node.type === 'sector' ? 2 : node.type === 'city' ? 3 : 4 });
  }
  candidates.sort((a, b) => a.priority - b.priority || (b.node.count ?? b.node.score) - (a.node.count ?? a.node.score));

  const placed = [];
  for (const point of candidates) {
    if (placed.length >= (width < 540 ? 4 : 9)) break;
    const { node } = point;
    const lead = node.type === 'lead';
    const full = String(node.label || node.id);
    ctx.font = `${lead ? 570 : 650} ${width < 500 ? 11 : 12}px system-ui, sans-serif`;
    const suffix = lead ? '' : String(node.count);
    const suffixWidth = suffix ? ctx.measureText(suffix).width + 12 : 0;
    const limit = width < 520 ? 123 : 191;
    const lines = labelLines(ctx, full.charAt(0).toLocaleUpperCase('tr-TR') + full.slice(1), limit - suffixWidth, node.type === 'sector');
    const size = Math.ceil(Math.max(...lines.map((line) => ctx.measureText(line).width))) + suffixWidth + 18;
    const block = 10 + lines.length * 13;
    const x = clamp(point.x - size / 2, 12, width - size - 12);
    const offset = point.radius + 7;
    const positions = [point.y - offset - block, point.y + offset];
    const y = positions.find((y) => y > 78 && y + block < height - 42
      && !placed.some((box) => x < box.x + box.size + 4 && x + size > box.x - 4 && y < box.y + box.block + 4 && y + block > box.y));
    if (y === undefined) continue;
    const color = nodeColor(node);
    ctx.beginPath();
    ctx.roundRect(x, y, size, block, 5);
    ctx.fillStyle = lead ? '#162a34e9' : '#18262ff2';
    ctx.fill();
    ctx.lineWidth = 1;
    ctx.strokeStyle = point.priority <= 1 ? color : '#71929a62';
    ctx.stroke();
    ctx.fillStyle = lead ? '#d9eef0' : color;
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    lines.forEach((line, index) => ctx.fillText(line, x + 9, y + 11.5 + index * 13));
    if (suffix) {
      ctx.beginPath();
      ctx.moveTo(x + size - suffixWidth - 3, y + 5);
      ctx.lineTo(x + size - suffixWidth - 3, y + block - 5);
      ctx.strokeStyle = '#71929a62';
      ctx.stroke();
      ctx.textAlign = 'right';
      ctx.fillText(suffix, x + size - 7, y + block / 2);
    }
    placed.push({ x, y, size, block });
  }
}

export function createThreeNetwork({ canvas, reducedMotion }) {
  const context = canvas.getContext('webgl2', { alpha: true, antialias: true, powerPreference: 'high-performance' });
  if (!context) return null;

  const renderer = new THREE.WebGLRenderer({ canvas, context, alpha: true, antialias: true });
  renderer.setClearColor(0x000000, 0);
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(CAMERA_FOV, 1, .1, 130);
  const graph = new THREE.Group();
  scene.add(graph);
  scene.add(new THREE.HemisphereLight('#e1f4ff', '#524234', 2));
  const key = new THREE.DirectionalLight('#eaf7ff', 2.6);
  key.position.set(-4, 5, 7);
  scene.add(key);
  const rim = new THREE.DirectionalLight('#ffb27f', 2.1);
  rim.position.set(6, -2, -2);
  scene.add(rim);

  const geometry = {
    lead: new THREE.SphereGeometry(1, 13, 9),
    sector: new THREE.IcosahedronGeometry(1, 0),
    city: new THREE.OctahedronGeometry(1),
  };
  const edgesGeometry = {
    sector: new THREE.EdgesGeometry(geometry.sector),
    city: new THREE.EdgesGeometry(geometry.city),
  };
  const glow = glowTexture();
  const materials = new Map();
  const ringGeometry = ellipse(1, .84);
  const resources = [];
  const drawable = new Map();
  let layout;
  let edges = [];
  let linkMesh;
  let currentFocus;
  let currentHover;
  let focusBounds;
  let oldSize = '';
  let lastView = '';
  let transition;
  let previousMove;
  let frameCache = new Map();
  let introStart;
  let sceneNodes = [];
  let sceneLinks = [];
  let portrait = false;
  canvas.addEventListener('webglcontextrestored', () => { lastView = ''; });

  const changeSize = (width, height) => {
    const ratio = Math.min(devicePixelRatio || 1, width < 550 ? 1.55 : 1.8);
    const size = `${width}:${height}:${ratio}`;
    if (oldSize === size) return;
    oldSize = size;
    renderer.setPixelRatio(ratio);
    renderer.setSize(width, height, false);
    camera.aspect = width / height;
    camera.updateProjectionMatrix();
  };

  function material(node, muted) {
    const color = nodeColor(node);
    const id = `${node.type}:${color}:${muted}`;
    if (!materials.has(id)) {
      materials.set(id, new THREE.MeshStandardMaterial({
        color: muted ? '#586771' : color,
        emissive: muted ? '#13222b' : color,
        emissiveIntensity: muted ? .08 : node.type === 'lead' ? .21 : .27,
        metalness: node.type === 'lead' ? .12 : .24,
        roughness: node.type === 'lead' ? .3 : .42,
        transparent: muted,
        opacity: muted ? .36 : 1,
        depthWrite: !muted,
      }));
    }
    return materials.get(id);
  }

  function allocate(resource) {
    resources.push(resource);
    return resource;
  }

  function addNode(node, coordinates) {
    const marker = new THREE.Group();
    marker.position.set(...coordinates);
    const radius = nodeSize(node);
    const object = new THREE.Mesh(geometry[node.type], material(node, false));
    object.scale.setScalar(radius);
    marker.add(object);
    let frame;
    let halo;
    if (node.type !== 'lead') {
      frame = new THREE.LineSegments(edgesGeometry[node.type], allocate(new THREE.LineBasicMaterial({
        color: nodeColor(node), transparent: true, opacity: .7,
      })));
      frame.scale.setScalar(radius * 1.48);
      marker.add(frame);
      halo = new THREE.Sprite(allocate(new THREE.SpriteMaterial({
        map: glow, color: nodeColor(node), transparent: true, opacity: .46,
        depthWrite: false, blending: THREE.AdditiveBlending,
      })));
      halo.scale.setScalar(radius * 7.3);
      marker.add(halo);
    }
    graph.add(marker);
    drawable.set(node.id, { node, marker, object, radius, frame, halo });
  }

  function addOrbit(group) {
    const tint = COLORS.sector;
    for (const [size, opacity, slope] of [[1.055, .33, .13], [1.18, .17, -.25]]) {
      const orbit = new THREE.LineLoop(ringGeometry, allocate(new THREE.LineBasicMaterial({
        color: tint, transparent: true, opacity, depthWrite: false,
      })));
      orbit.position.set(group.location[0], group.location[1], group.location[2] - .07);
      orbit.rotation.set(slope, slope * .8, .07);
      orbit.scale.setScalar(group.spread * size);
      orbit.userData.sector = group.id;
      orbit.userData.neutralOpacity = opacity;
      graph.add(orbit);
    }
  }

  function addLinks(links) {
    edges = links.filter((link) => layout.points.has(link.source) && layout.points.has(link.target));
    const position = new Float32Array(edges.length * CURVE_STEPS * 6);
    const color = new Float32Array(position.length);
    const geometry = allocate(new THREE.BufferGeometry());
    edges.forEach((edge, index) => {
      const start = new THREE.Vector3(...layout.points.get(edge.source));
      const end = new THREE.Vector3(...layout.points.get(edge.target));
      const middle = start.clone().lerp(end, .5);
      middle.z += edge.type === 'city' ? -.7 : -.28;
      middle.y += edge.type === 'city' ? -.32 : .06;
      const curve = new THREE.QuadraticBezierCurve3(start, middle, end).getPoints(CURVE_STEPS);
      for (let step = 0; step < CURVE_STEPS; step += 1) {
        const offset = (index * CURVE_STEPS + step) * 6;
        curve[step].toArray(position, offset);
        curve[step + 1].toArray(position, offset + 3);
      }
    });
    geometry.setAttribute('position', new THREE.BufferAttribute(position, 3));
    geometry.setAttribute('color', new THREE.BufferAttribute(color, 3));
    linkMesh = new THREE.LineSegments(geometry, allocate(new THREE.LineBasicMaterial({
      vertexColors: true, transparent: true, opacity: .73, depthWrite: false, blending: THREE.AdditiveBlending,
    })));
    graph.add(linkMesh);
  }

  function paintEdges(focus, hovered, phase) {
    const buffer = linkMesh.geometry.attributes.color;
    const color = new THREE.Color();
    for (const [index, edge] of edges.entries()) {
      const hoveredEdge = edge.source === hovered || edge.target === hovered;
      const focused = focus?.hubId === edge.target;
      const related = focus?.leadIds.has(edge.source);
      const intensity = hoveredEdge || focused ? 1.18 : focus ? related ? .17 : .025 : edge.type === 'city' ? .14 : .53;
      color.set(edge.type === 'city' ? COLORS.city : COLORS.sector);
      for (let step = 0; step < CURVE_STEPS; step += 1) {
        const travel = hoveredEdge || focused
          ? 1 + .75 * Math.max(0, Math.cos((step / CURVE_STEPS - phase) * TAU)) ** 6
          : 1 - step / CURVE_STEPS * .45;
        const value = intensity * travel;
        const offset = (index * CURVE_STEPS + step) * 2;
        buffer.setXYZ(offset, color.r * value, color.g * value, color.b * value);
        buffer.setXYZ(offset + 1, color.r * value, color.g * value, color.b * value);
      }
    }
    buffer.needsUpdate = true;
  }

  function buildGraph(animate) {
    graph.clear();
    drawable.clear();
    for (const resource of resources) resource.dispose();
    resources.length = 0;
    layout = networkLayout(sceneNodes, sceneLinks, { portrait });
    for (const node of sceneNodes) addNode(node, layout.points.get(node.id));
    for (const group of layout.groups) addOrbit(group);
    addLinks(sceneLinks);
    focusBounds = layout.volume;
    currentFocus = undefined;
    currentHover = undefined;
    previousMove = null;
    lastView = '';
    introStart = animate && !reducedMotion ? performance.now() : undefined;
  }

  function setGraph(nodes, links, { animate = false } = {}) {
    sceneNodes = nodes;
    sceneLinks = links;
    buildGraph(animate);
  }

  function visible(node, focus) {
    return !focus || (node.type === 'lead' ? focus.leadIds.has(node.id) : focus.hubIds.has(node.id));
  }

  function decorate(focus, hovered) {
    for (const entry of drawable.values()) {
      const on = visible(entry.node, focus);
      const spotlight = entry.node.id === hovered || entry.node.id === focus?.hubId;
      entry.object.material = material(entry.node, !on);
      entry.object.scale.setScalar(entry.radius * (spotlight ? 1.19 : 1));
      if (entry.frame) entry.frame.material.opacity = !on ? .09 : spotlight ? 1 : .55;
      if (entry.halo) entry.halo.material.opacity = !on ? .07 : spotlight ? .86 : .38;
    }
    for (const element of graph.children) {
      if (!element.userData.sector) continue;
      element.material.opacity = !focus ? element.userData.neutralOpacity
        : focus.hubId === element.userData.sector ? .52 : focus.hubIds.has(element.userData.sector) ? .18 : .045;
    }
  }

  function draw(frame, focus) {
    if (!layout || !frame.width || !frame.height || context.isContextLost()) return null;
    const { width, height, camera: control, ctx, time } = frame;
    const hovered = frame.hovered?.node?.id;
    const nextPortrait = width < 560 && width < height * .87;
    if (nextPortrait !== portrait) {
      portrait = nextPortrait;
      buildGraph(introStart !== undefined && time - introStart < 720);
    }
    changeSize(width, height);
    const selectionChanged = focus !== currentFocus;
    if (selectionChanged || hovered !== currentHover) {
      currentFocus = focus;
      currentHover = hovered;
      focusBounds = focusVolume(layout, focus);
      if (selectionChanged) transition = previousMove && { from: previousMove, start: time };
      decorate(focus, hovered);
      lastView = '';
    }

    const fullDistance = cameraFit(layout.volume, camera.aspect);
    const focusDistance = focus ? Math.min(fullDistance, Math.max(fullDistance * .61, cameraFit(focusBounds, camera.aspect) * 1.08)) : fullDistance;
    const move = { center: new THREE.Vector3(...focusBounds.center), distance: focusDistance };
    if (transition && !reducedMotion) {
      const progress = clamp((time - transition.start) / 480, 0, 1);
      move.center.lerpVectors(transition.from.center, move.center, ease(progress));
      move.distance = THREE.MathUtils.lerp(transition.from.distance, move.distance, ease(progress));
      if (progress === 1) transition = null;
    } else {
      transition = null;
    }
    previousMove = move;
    const progress = introStart === undefined ? 1 : clamp((time - introStart) / 720, 0, 1);
    const view = [oldSize, control.yaw, control.pitch, control.zoom, move.distance, progress].join(':');
    const pulse = !reducedMotion && Boolean(hovered || focus);
    if (view !== lastView || pulse || transition) {
      lastView = view;
      const entry = (1 - ease(progress)) * .24;
      graph.rotation.set((control.pitch - ORIGIN_PITCH) * .85 + .04 + entry, (control.yaw - ORIGIN_YAW) * .88 - .16 - entry, -.045, 'YXZ');
      graph.updateMatrixWorld(true);
      const target = move.center.clone().applyQuaternion(graph.quaternion);
      camera.position.set(target.x, target.y, target.z + move.distance / (control.zoom * (1 - entry * .28)));
      camera.lookAt(target);
      camera.updateMatrixWorld(true);
      paintEdges(focus, hovered, pulse ? time / 1850 % 1 : .2);
      renderer.render(scene, camera);

      const results = new Map();
      const world = new THREE.Vector3();
      const screen = new THREE.Vector3();
      for (const { marker, node, radius } of drawable.values()) {
        world.setFromMatrixPosition(marker.matrixWorld);
        screen.copy(world).project(camera);
        const depth = camera.position.z - world.z;
        if (screen.z < -1 || screen.z > 1 || depth <= .05) continue;
        const span = radius * height / (2 * depth * Math.tan(THREE.MathUtils.degToRad(CAMERA_FOV / 2)));
        results.set(node.id, {
          node, x: (screen.x + 1) * width / 2, y: (1 - screen.y) * height / 2,
          radius: Math.max(span, 3), depth, visible: visible(node, focus),
        });
      }
      frameCache = results;
    }
    labels(ctx, frameCache, { width, height, hovered, focus });
    return frameCache;
  }

  return { setGraph, draw };
}
