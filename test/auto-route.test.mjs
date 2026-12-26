import test from 'node:test';
import assert from 'node:assert/strict';
import { automatic, routeGesture } from '../src/auto-route.mjs';
import { bridgePaths } from '../src/bridge-paint.mjs';

const edge = { id: 'a', type: 'arrow', x: 0, y: 0, width: 300, height: 0, points: [[0, 0], [300, 0]], startBinding: { elementId: 'source' } };
const box = { id: 'box', type: 'rectangle', x: 130, y: -30, width: 40, height: 60 };

test('a distant gesture does not reorganize preexisting connectors, even when they overlap', () => {
  const before = [edge, { ...edge, id: 'untouched' }, box];
  const far = { ...box, id: 'far', x: 1000 };
  assert.equal(routeGesture(before, [...before, far]).size, 0);
  assert.equal(routeGesture([...before, far], [...before, { ...far, angle: 1 }]).size, 0);
  const moved = { ...edge, points: [[0, 0], [350, 0]] };
  assert.deepEqual([...routeGesture(before, [moved, before[1], box]).keys()], ['a']);
});

test('a nearby moving obstacle affects only untouched bends, including when it moves away', () => {
  const bend = automatic(routeGesture([edge], [edge, box]).get(edge.id), true);
  const far = { ...box, x: 2000 };
  assert.deepEqual(routeGesture([bend, box], [bend, far]).get(edge.id).points, edge.points);
  const manual = structuredClone(bend);
  manual.points[1][1] -= 30;
  assert.equal(routeGesture([bend, box], [manual, far]).size, 0);
});

test('parallel lanes leave enough room for a perpendicular line to bridge both', () => {
  const other = { ...edge, id: 'b' };
  const lane = routeGesture([edge], [edge, other]).get('b');
  const cross = { ...edge, id: 'cross', x: 150, y: -120, points: [[0, 0], [0, 240]], strokeColor: '#123456' };
  const paths = bridgePaths([edge, lane, cross], '#fafafa');
  assert.equal(paths.length, 8);
  assert.equal(paths[0].stroke, '#fafafa');
  assert.equal(paths[3].stroke, '#123456');
  assert.equal(paths[7].stroke, '#123456');
  assert.equal(paths[2].d, paths[3].d);
});
