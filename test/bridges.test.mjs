import test from 'node:test';
import assert from 'node:assert/strict';
import { lineBridges } from '../src/bridges.mjs';

const horizontal = { type: 'line', id: 'h', x: 0, y: 40, points: [[0, 0], [160, 0]] };
const vertical = { type: 'arrow', id: 'v', x: 80, y: -60, points: [[0, 0], [0, 200]], endArrowhead: 'arrow' };
const numbers = d => d.match(/-?\d+(?:\.\d+)?(?:e[-+]?\d+)?/gi).map(Number);

test('one crossing yields an editable-scene-neutral bridge on the upper line', () => {
  const elements = Object.freeze([vertical, horizontal]);
  const before = structuredClone(elements);
  const bridges = lineBridges(elements);
  assert.equal(bridges.length, 1);
  const { over, under, gap, arc, through } = bridges[0];
  assert.equal(over, horizontal);
  assert.equal(under, vertical);
  assert.deepEqual(numbers(gap), [72, 40, 88, 40]);
  assert.match(arc, /A/);
  assert.deepEqual(numbers(arc), [72, 40, 8, 8, 0, 0, 1, 88, 40]);
  const [x, y, x2, y2] = numbers(through);
  assert.deepEqual([x, x2, y + y2], [80, 80, 80]);
  assert.ok(y < 36 && y2 > 44);
  assert.deepEqual(elements, before);
});

test('reversing endpoints never flips the hump; reordering lines changes which one jumps', () => {
  const reverse = edge => ({ ...edge, points: [...edge.points].reverse() });
  const paths = (...edges) => lineBridges(edges).map(({ gap, arc, through }) => [gap, arc, through]);
  assert.deepEqual(numbers(lineBridges([horizontal, vertical])[0].arc), [80, 32, 8, 8, 0, 0, 1, 80, 48]);
  for (const pair of [[horizontal, vertical], [vertical, horizontal], [vertical, { ...horizontal, angle: 0.6 }]]) {
    assert.deepEqual(paths(...pair.map(reverse)), paths(...pair));
  }
});

test('a rotated polyline can cross twice without bridging its own segments', () => {
  const route = { ...vertical, x: 0, y: -10, angle: Math.PI / 2, points: [[0, 0], [160, 0], [160, 100], [0, 100]] };
  const gaps = lineBridges([route, horizontal]).map(({ gap }) => numbers(gap).map(Math.round));
  assert.deepEqual(gaps.sort((a, b) => a[0] - b[0]), [[22, 40, 38, 40], [122, 40, 138, 40]]);
  const loop = { ...route, points: [[0, 0], [100, 100], [100, 0], [0, 100]] };
  assert.deepEqual(lineBridges([loop]), []);
});

test('bridges need a transverse crossing and room clear of endpoints, bends and arrowheads', () => {
  for (const other of [
    { ...vertical, y: 40 }, // T-junction
    { ...vertical, y: 45 }, // disjoint
    { ...vertical, x: 7 }, // near the end of the horizontal
    { ...vertical, y: 40, points: [[0, 0], [100, 0]] }, // collinear
    { ...vertical, x: 0, y: 30, points: [[0, 0], [160, 20]] }, // nearly parallel
    { ...vertical, points: [[0, 0], [0, 108], [80, 108]] }, // near a bend
    { ...vertical, y: 64, points: [[0, 0], [0, -160]], startArrowhead: 'dot' },
    { ...vertical, y: -136 }, // 24 units before arrow tip
  ]) {
    assert.deepEqual(lineBridges([other, horizontal]), []);
    assert.deepEqual(lineBridges([horizontal, other]), []);
  }
  assert.equal(lineBridges([horizontal, { ...vertical, y: -136, endArrowhead: null }]).length, 1);
});

test('native elbow routes bridge straight runs but not the rounded bend itself', () => {
  const elbow = { ...vertical, elbowed: true, roundness: { type: 2 }, points: [[0, 0], [0, 120], [80, 120]] };
  assert.deepEqual(lineBridges([horizontal, elbow]), []);
  assert.equal(lineBridges([{ ...horizontal, y: 0 }, elbow]).length, 1);
});

test('invisible, frame-clipped, curved and malformed geometry does not create phantom crossings', () => {
  assert.deepEqual(lineBridges(null), []);
  for (const fields of [
    { isDeleted: true }, { opacity: 0 }, { strokeWidth: 0 }, { strokeColor: 'transparent' },
    { frameId: 'frame' }, { points: [[0, 0], [0, 180], [60, 200]], roundness: { type: 2 } },
    { x: NaN }, { angle: NaN }, { points: null }, { points: [[0, 0], [0, 0]] },
    { points: [[0, 0], , [0, 200]] },
    { points: [[0, 0], [0, Infinity]] }, { points: [[0, 0], [0, 1e300]] },
  ]) assert.deepEqual(lineBridges([horizontal, { ...vertical, ...fields }]), []);
  const rounded = { ...vertical, roundness: { type: 2 } };
  assert.equal(lineBridges([null, {}, horizontal, { ...vertical, points: [] }, rounded]).length, 1);
});

test('the whole bridge footprint stays clear of labels, rotated nodes and images', () => {
  const label = { type: 'text', containerId: 'v', x: 72, y: 24, width: 16, height: 10 };
  const node = { type: 'rectangle', x: 30, y: 0, width: 100, height: 8 };
  for (const obstacle of [label, { ...node, angle: Math.PI / 2 }, { ...node, type: 'image', height: 80 }]) {
    assert.deepEqual(lineBridges([obstacle, vertical, horizontal]), []);
    assert.deepEqual(lineBridges([horizontal, vertical, obstacle]), []);
  }
  assert.equal(lineBridges([vertical, node, { ...label, isDeleted: true }, horizontal]).length, 1);
});

test('crowded crossings are not erased on top of one another; isolated crossings remain', () => {
  const near = { ...vertical, id: 'near', x: 86 };
  const far = { ...vertical, id: 'far', x: 136 };
  const bridges = lineBridges([vertical, near, far, horizontal]);
  assert.deepEqual(bridges.map(b => b.under.id), ['far']);
});

test('sparse scenes keep their crossings, but grids cannot flood the overlay', () => {
  const sparse = Array.from({ length: 1998 }, (_, i) => ({ ...vertical, id: `v${i}`, x: -100 - i * 50 }));
  assert.equal(lineBridges([...sparse, horizontal, vertical]).length, 1);
  const grid = Array.from({ length: 40 }, (_, i) => [
    { ...vertical, id: `v${i}`, x: 30 + i * 30, points: [[0, 0], [0, 1400]] },
    { ...horizontal, id: `h${i}`, y: 30 + i * 30, points: [[0, 0], [1400, 0]] },
  ]).flat();
  const bridges = lineBridges(grid);
  assert.ok(bridges.length > 0 && bridges.length <= 512);
});

test('a maximum-size native route is supported, oversized geometry is ignored', () => {
  const points = Array.from({ length: 20_000 }, (_, i) => [0, i ? 199 + i : 0]);
  assert.equal(lineBridges([horizontal, { ...vertical, points }]).length, 1);
  assert.equal(lineBridges([horizontal, { ...vertical, points: [...points, [0, 21000]] }]).length, 0);
  assert.deepEqual(lineBridges([...Array(1999).fill(null), horizontal, vertical]), []);
});
