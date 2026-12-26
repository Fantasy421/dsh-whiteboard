import { affectedByNodes, routeLines } from './routing.mjs';

// Remember only the bends we generated. Moving a bound endpoint can change
// the line origin without moving its interior points in world coordinates.
const KEY = 'dshWhiteboardBends';
export function isAutomatic(edge) {
  const bends = edge.customData?.[KEY];
  return Array.isArray(bends) && bends.length === edge.points.length - 2 && bends.every((p, i) =>
    Array.isArray(p) && Math.abs(p[0] - edge.x - edge.points[i + 1][0]) < 1e-6 && Math.abs(p[1] - edge.y - edge.points[i + 1][1]) < 1e-6);
}

export function automatic(edge, enabled) {
  if (!enabled && !Object.hasOwn(edge.customData ?? {}, KEY)) return edge;
  const customData = { ...edge.customData };
  if (enabled) customData[KEY] = edge.points.slice(1, -1).map(([x, y]) => [edge.x + x, edge.y + y]);
  else delete customData[KEY];
  return { ...edge, customData };
}

// Native: run once after a completed gesture, never on undo, load or refresh.
// Host: only previously marked routes and newly requested bends are eligible.
export function routeGesture(before, elements, forceBend) {
  const previous = new Map(before.map(e => [e.id, e]));
  const moved = new Set(), regions = [];
  for (const e of elements) {
    if (!['rectangle', 'ellipse', 'diamond', 'image', 'text'].includes(e.type) || e.containerId) continue;
    const old = previous.get(e.id);
    if (old && ['x', 'y', 'width', 'height', 'angle', 'isDeleted'].every(k => old[k] === e[k])) continue;
    moved.add(e.id);
    if (old) regions.push(old);
    regions.push(e);
  }
  const affected = affectedByNodes(regions);
  const ids = new Set();
  for (const e of elements) {
    if (!['line', 'arrow'].includes(e.type) || e.isDeleted || e.locked || e.elbowed || e.angle || e.frameId || e.points.length < 2) continue;
    if (forceBend?.has(e.id)) { ids.add(e.id); continue; }
    if (!isAutomatic(e) && (forceBend || e.points.length !== 2)) continue;
    const old = previous.get(e.id);
    if (!old || old.x !== e.x || old.y !== e.y || old.points.length < 2 ||
        [0, -1].some(i => old.points.at(i).some((v, axis) => v !== e.points.at(i)[axis])) ||
        moved.has(e.startBinding?.elementId) || moved.has(e.endBinding?.elementId) || affected(e)) ids.add(e.id);
  }
  return routeLines(elements, ids, forceBend);
}
