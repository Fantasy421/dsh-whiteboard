import test from 'node:test';
import assert from 'node:assert/strict';
import { linearWorldPoints } from '../src/linear.mjs';
import { routeLines } from '../src/routing.mjs';

const line = (id, extra = {}) => ({
  id, type: 'line', x: -100, y: 0, width: 200, height: 0, points: [[0, 0], [200, 0]], ...extra,
});
const node = (id, extra = {}) => ({ id, type: 'rectangle', x: -30, y: -20, width: 60, height: 40, ...extra });
const route = elements => routeLines(elements, new Set(elements.map(el => el.id).reverse()));
const rerun = (elements, changes) => route(elements.map(el => changes.get(el.id) ?? el));

// Check the entire path, not just its waypoints, against the node interior.
function assertClear(edge, box) {
  const points = linearWorldPoints(edge);
  for (let i = 1; i < points.length; i++) {
    const [x, y] = points[i - 1], [u, v] = points[i];
    const samples = Math.ceil(Math.hypot(u - x, v - y));
    for (let k = 0; k <= samples; k++) {
      const px = x + (u - x) * k / samples, py = y + (v - y) * k / samples;
      assert.ok(px <= box.x || px >= box.x + box.width || py <= box.y || py >= box.y + box.height,
        `${edge.id} enters ${box.id} at ${px},${py}`);
    }
  }
}

test('route through a node becomes a detached editable path with unchanged endpoints and metadata', () => {
  const edge = line('edge', {
    type: 'arrow', x: 90, y: -10, points: [[10, 10], [-190, 10]], roundness: { type: 2 },
    version: 5, updated: 12, customData: { foo: 1 }, lastCommittedPoint: [-190, 10],
    startBinding: { elementId: 'start', gap: 8 }, boundElements: [{ type: 'text', id: 'label' }],
  });
  const blocker = node('blocker'), elements = [edge, blocker, node('start', { x: 108 })];
  const before = structuredClone(elements), changes = route(elements), next = changes.get('edge');
  assert.deepEqual([...changes.keys()], ['edge']);
  assertClear(next, blocker);
  assert.deepEqual([next.points[0], next.points.at(-1)], edge.points);
  assert.equal(next.points.length > 2, true);
  assert.equal(next.roundness, null);
  assert.equal(next.lastCommittedPoint, null);
  for (const [key, axis] of [['width', 0], ['height', 1]]) {
    const coords = next.points.map(p => p[axis]);
    assert.equal(next[key], Math.max(...coords) - Math.min(...coords));
  }
  for (const key of ['version', 'updated', 'x', 'y', 'customData', 'startBinding', 'boundElements']) assert.deepEqual(next[key], edge[key]);
  assert.equal(rerun(elements, changes).size, 0);
  next.startBinding.gap = 20; next.customData.foo++; next.points[0][0]++;
  assert.deepEqual(elements, before);
});

test('independent text is an obstacle; labels, frames, backgrounds, deleted elements and tangencies are not', () => {
  const edge = line('edge'), text = node('text', { type: 'text' });
  const scene = [edge, node('label', { type: 'text', containerId: edge.id }), node('frame', { type: 'frame' }),
    node('background', { x: -400, y: -400, width: 800, height: 800 }), node('deleted', { isDeleted: true }),
    node('touch', { y: 0 })];
  assert.equal(route(scene).size, 0);
  const next = route([...scene, text]).get(edge.id);
  assert.ok(next);
  assertClear(next, text);
});

test('node collisions use shape interiors and rotation, not just the unrotated box', () => {
  const nearCorner = line('corner', { x: -40, y: -1, points: [[0, 0], [30, -30]] });
  for (const type of ['ellipse', 'diamond']) {
    const shape = node('shape', { type });
    assert.equal(route([nearCorner, shape]).size, 0);
    assertClear(route([line('edge'), shape]).get('edge'), shape);
  }
  const turned = node('turned', { x: -60, y: 15, width: 120, height: 10, angle: Math.PI / 2 });
  const box = node('actual', { x: -5, y: -40, width: 10, height: 120 });
  assertClear(route([line('edge'), turned]).get('edge'), box);
  assert.equal(route([line('edge'), { ...box, angle: Math.PI / 2 }]).size, 0);
});

test('collinear, reverse and partially overlapping edges take distinct lanes in scene order', () => {
  const scene = [line('first'), line('second'), line('reverse', { type: 'arrow', x: 100, points: [[0, 0], [-200, 0]] }),
    line('partial', { x: 0 }), line('last')];
  const changes = route(scene);
  assert.deepEqual([...changes.keys()], ['second', 'reverse', 'partial', 'last']);
  const lanes = new Set();
  for (const next of changes.values()) {
    const points = linearWorldPoints(next);
    assert.notEqual(points[1][1], 0);
    assert.notEqual(points.at(-2)[1], 0);
    lanes.add(points[1][1]);
  }
  assert.equal(lanes.size, changes.size);
  assert.equal(rerun(scene, changes).size, 0);
});

test('subpixel origins do not split reversed 45-degree lines into different channels', () => {
  const x = 0.01, y = 852.3, d = 260.6;
  const scene = [line('a', { x, y, points: [[0, 0], [d, d]] }),
    line('b', { x: x + d, y: y + d, points: [[0, 0], [-d, -d]] })];
  assert.deepEqual([...route(scene).keys()], ['b']);
});

test('fixed paths reserve their actual segments even after selected edges in scene order', () => {
  const edge = line('edge', { x: 0, points: [[0, 0], [100, 100]] });
  const manual = line('manual', { x: 50, y: 50, points: [[0, 0], [100, 100], [150, -30]] });
  const selected = new Set(['edge']);
  const changes = routeLines([edge, manual], selected);
  assert.deepEqual([...changes.keys()], ['edge']);
  assert.equal(routeLines([changes.get('edge'), manual], selected).size, 0);
  for (const fixed of [{ ...manual, isDeleted: true }, { ...manual, roundness: { type: 2 } },
    { ...manual, locked: true }, { ...manual, elbowed: true }, { ...manual, angle: Math.PI / 2 }]) {
    assert.equal(route([fixed, node('blocker')]).size, 0);
  }
  for (const other of [line('cross', { x: 100, points: [[0, 0], [-100, 100]] }),
    line('tip', { x: 100, y: 100, points: [[0, 0], [100, 100]] }), { ...edge, id: 'deleted', isDeleted: true }]) {
    assert.equal(route([edge, other]).size, 0);
  }
});

test('requested polylines keep a free bend but detour around an occupied or blocked leg, never flattening', () => {
  const edge = line('edge', { points: [[0, 0], [0, 60], [200, 60], [200, 0]], height: 60 });
  const ids = new Set([edge.id]);
  assert.equal(routeLines([edge], ids, ids).size, 0);
  assert.equal(routeLines([node('center'), edge], ids, ids).size, 0);
  assert.deepEqual(routeLines([edge], ids).get(edge.id).points, [[0, 0], [200, 0]]);
  const blocker = node('blocker', { y: 45 });
  for (const conflict of [blocker, line('manual', { y: 60 })]) {
    const next = routeLines([edge, conflict], ids, ids).get(edge.id);
    assert.ok(next.points.length > 2 && next.height > 0);
    assertClear(next, blocker);
    assert.equal(routeLines([next, conflict], ids, ids).size, 0);
  }
  assert.ok(routeLines([line('edge')], ids, ids).get(edge.id).height > 0);
});

test('short gaps allow multiple detours without cutting back through a bound node', () => {
  const from = node('source', { x: -135, y: -48 }), to = node('target', { x: 65, y: -48 });
  const wide = node('wide', { x: -98, width: 196 });
  const arrows = ['a', 'b', 'c'].map(id => line(id, { type: 'arrow',
    startBinding: { elementId: 'source', gap: 8 }, endBinding: { elementId: 'target', gap: 8 } }));
  const scene = [from, to, wide, ...arrows], changes = route(scene);
  assert.equal(changes.size, arrows.length);
  for (const edge of changes.values()) for (const box of [from, to, wide]) assertClear(edge, box);
  assert.equal(new Set([...changes.values()].map(edge => edge.height)).size, arrows.length);
  assert.equal(rerun(scene, changes).size, 0);
  const closed = node('closed', { x: -135, y: 8 });
  assert.equal(route([...scene, closed]).size, 0);
});

test('unroutable endpoints are not moved, collapsed or mistaken for a background', () => {
  const loop = line('loop', { points: [[0, 0], [80, 20], [0, 0]] });
  assert.equal(route([loop]).size, 0);
  const inside = line('inside', { type: 'arrow', startBinding: { elementId: 'parent' } });
  const parent = node('parent', { x: -120, width: 240 });
  assert.equal(route([parent, inside, node('blocker')]).size, 0);
  const transient = line('drawing', { points: [[0, 0]] });
  assert.equal(routeLines([line('edge'), transient], new Set(['edge'])).size, 0);
});

test('long manual paths reserve their last segment; uncommittably large drafts skip routing', () => {
  const manual = line('manual', { x: 0, points: Array.from({ length: 20000 }, (_, x) => [x, 0]) });
  const selected = [line('overlap', { x: 19998 }), ...Array.from({ length: 1998 }, (_, i) => line(`free${i}`, { x: 20200 + i * 201 }))];
  const ids = new Set(selected.map(el => el.id));
  const changes = routeLines([manual, ...selected], ids);
  assert.deepEqual([...changes.keys()], ['overlap']);
  const oversized = Array.from({ length: 11 }, (_, i) => ({ ...manual, id: `huge${i}` }));
  assert.equal(routeLines([...oversized, selected[0]], ids).size, 0);
});
