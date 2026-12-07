import test from 'node:test';
import assert from 'node:assert/strict';
import { graphVolume, networkLayout } from '../public/network-layout.js';

const nodes = [
  { id: 'a', type: 'sector', count: 2 },
  { id: 'b', type: 'sector', count: 1 },
  { id: 'c', type: 'city', count: 3 },
  { id: 'first', type: 'lead' }, { id: 'second', type: 'lead' },
  { id: 'third', type: 'lead' }, { id: 'unassigned', type: 'lead' },
];
const links = [
  { source: 'first', target: 'a', type: 'sector' },
  { source: 'second', target: 'a', type: 'sector' },
  { source: 'third', target: 'b', type: 'sector' },
  { source: 'first', target: 'c', type: 'city' },
];

test('sector clusters are distinct, stable, and contain their own companies', () => {
  const layout = networkLayout(nodes, links);
  assert.deepEqual(layout, networkLayout([...nodes].reverse(), [...links].reverse()));
  const [ax, ay] = layout.points.get('a');
  const [bx, by] = layout.points.get('b');
  assert.ok(Math.hypot(ax - bx, ay - by) > 4);
  for (const id of ['first', 'second']) {
    const [x, y] = layout.points.get(id);
    assert.ok(Math.hypot(x - ax, y - ay) < Math.hypot(x - bx, y - by));
  }
  assert.ok(layout.points.get('c')[2] < layout.points.get('a')[2]);
  assert.ok(layout.points.get('unassigned').every(Number.isFinite));
});

test('empty and focused graph volumes remain finite and fit their actual points', () => {
  assert.deepEqual(graphVolume([]).center, [0, 0, 0]);
  const volume = graphVolume([[1, -1, 0], [3, 1, 2]]);
  assert.deepEqual(volume.center, [2, 0, 1]);
  assert.deepEqual(volume.extent, [1, 1, 1]);
});

test('portrait layout spends screen space vertically while keeping the same graph', () => {
  const landscape = networkLayout(nodes, links);
  const portrait = networkLayout(nodes, links, { portrait: true });
  assert.deepEqual([...portrait.points.keys()], [...landscape.points.keys()]);
  assert.ok(portrait.volume.extent[1] > portrait.volume.extent[0]);
  assert.ok(portrait.volume.extent[0] < landscape.volume.extent[0]);
  assert.ok(portrait.points.get('a')[1] > portrait.points.get('b')[1]);
});
