import { linearWorldPoints } from './linear.mjs';

const RADIUS = 8;
const CLEARANCE = RADIUS + 4;
const MAX_POINTS = 20_000;

// An expanded local bounding box is deliberately conservative for diamonds
// and ellipses: it is better to omit a bridge than paint over a node.
function obstacle({ x, y, width, height, angle = 0 }) {
  const cx = x + width / 2, cy = y + height / 2, c = Math.cos(angle), s = Math.sin(angle);
  return point => {
    const dx = point.x - cx, dy = point.y - cy;
    return Math.abs(c * dx + s * dy) <= width / 2 + CLEARANCE &&
      Math.abs(c * dy - s * dx) <= height / 2 + CLEARANCE;
  };
}

function edgePoints(element) {
  // Catmull-Rom controls are not a polyline. A frame may clip the crossing.
  if (element.frameId != null || (element.roundness && !element.elbowed && element.points.length > 2)) return [];
  const width = element.strokeWidth ?? 2;
  if (!Number.isFinite(width) || width <= 0 || width > RADIUS || element.strokeColor === 'transparent') return [];
  try {
    const points = linearWorldPoints(element);
    for (const [x, y] of points) if (!(Math.abs(x) <= 1e10 && Math.abs(y) <= 1e10)) return [];
    return points;
  } catch { return []; }
}

function segment(element, order, points, i) {
  let [x, y] = points[i - 1], [x2, y2] = points[i];
  const bend = element.elbowed && element.roundness ? 16 : 0;
  let start = CLEARANCE + (i > 1 ? bend : element.startArrowhead ? 24 : 0);
  let end = CLEARANCE + (i < points.length - 1 ? bend : element.endArrowhead ? 24 : 0);
  // Always sweep clockwise from left to right or from top to bottom.
  if (Math.abs(x2 - x) >= Math.abs(y2 - y) ? x2 < x : y2 < y) {
    [x, y, x2, y2] = [x2, y2, x, y];
    [start, end] = [end, start];
  }
  const length = Math.hypot(x2 - x, y2 - y);
  if (length <= start + end) return null;
  return {
    element, order, x, y, ux: (x2 - x) / length, uy: (y2 - y) / length, start, end: length - end,
    left: Math.min(x, x2), right: Math.max(x, x2), top: Math.min(y, y2), bottom: Math.max(y, y2),
  };
}

function crossing(a, b) {
  const sin = a.ux * b.uy - a.uy * b.ux;
  if (Math.abs(sin) < 0.5) return null;
  const dx = b.x - a.x, dy = b.y - a.y;
  const t = (dx * b.uy - dy * b.ux) / sin;
  const u = (dx * a.uy - dy * a.ux) / sin;
  if (!(t > a.start && t < a.end && u > b.start && u < b.end)) return null;
  return { x: a.x + t * a.ux, y: a.y + t * a.uy, over: a, under: b };
}

// Sweep along x, retaining original paint order. Always bound both the work
// on coincident segments and the number of overlays produced by a dense grid.
function crossings(segments) {
  const hits = [];
  let budget = 250_000;
  segments.sort((a, b) => a.left - b.left);
  for (let i = 0; i < segments.length; i++) {
    const a = segments[i];
    for (let j = i + 1; j < segments.length && segments[j].left < a.right; j++) {
      const b = segments[j];
      if (--budget < 0) return hits;
      if (a.element === b.element || b.top >= a.bottom || b.bottom <= a.top) continue;
      const hit = a.order > b.order ? crossing(a, b) : crossing(b, a);
      if (hit) hits.push(hit);
      if (hits.length === 512) return hits;
    }
  }
  return hits;
}

function bridge({ x, y, over, under }) {
  const point = ({ ux, uy }, r) => `${x + ux * r} ${y + uy * r}`;
  const start = `M ${point(over, -RADIUS)}`, end = point(over, RADIUS);
  return {
    over: over.element, under: under.element,
    gap: `${start} L ${end}`,
    arc: `${start} A ${RADIUS} ${RADIUS} 0 0 1 ${end}`,
    through: `M ${point(under, -10)} L ${point(under, 10)}`,
  };
}

/** World-space paint instructions only; never splice points into native lines. */
export function lineBridges(elements) {
  if (!Array.isArray(elements) || elements.length > 2000) return [];
  const scene = elements.filter(e => e && !e.isDeleted && (e.opacity ?? 100) > 0 &&
    [e.x, e.y, e.angle ?? 0].every(Number.isFinite));
  const obstacles = scene.filter(e => ['text', 'image', 'rectangle', 'ellipse', 'diamond', 'frame'].includes(e.type) &&
    e.width > 0 && e.height > 0).map(obstacle);
  const segments = [];
  let remaining = 2 * MAX_POINTS; // Enough for two full native routes, not 2000 of them.
  for (const [order, element] of scene.entries()) {
    if (element.type !== 'arrow' && element.type !== 'line') continue;
    if (!Array.isArray(element.points) || element.points.length > MAX_POINTS || element.points.length > remaining) continue;
    remaining -= element.points.length;
    const points = edgePoints(element);
    for (let i = 1; i < points.length; i++) {
      const part = segment(element, order, points, i);
      if (part) segments.push(part);
    }
  }
  const hits = crossings(segments).filter(hit => !obstacles.some(blocks => blocks(hit)));
  // Erasing one crossing would also erase its neighbor; keep both native.
  return hits.filter(a => !hits.some(b => a !== b && (a.x - b.x) ** 2 + (a.y - b.y) ** 2 < 20 ** 2)).map(bridge);
}
