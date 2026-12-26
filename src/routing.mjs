import { linearWorldPoints } from './linear.mjs';

const LANE = 24; // Enough room for two adjacent crossings (20px clearance).
const LANE_COUNT = 8;
const EPS = 1e-6;
// Valid scenes have < 500000 JSON values, including 3 per point. Protect
// pointer-up handling from drafts which are too large to be committed.
const POINT_BUDGET = 200000;

// A supporting line and an interval on its dominant axis. Quantize just the
// lookup key to absorb floating-point drift on diagonal/reversed segments.
function segment(a, b) {
  const axis = Math.abs(b[0] - a[0]) + EPS >= Math.abs(b[1] - a[1]) ? 0 : 1;
  const lo = Math.min(a[axis], b[axis]), hi = Math.max(a[axis], b[axis]);
  if (hi - lo < EPS) return;
  const slope = (b[1 - axis] - a[1 - axis]) / (b[axis] - a[axis]);
  const offset = a[1 - axis] - slope * a[axis];
  return { key: `${axis}:${Math.round(slope * 1e8)}:${Math.round(offset * 1e4)}`, lo, hi };
}

function reserve(occupied, points) {
  for (let i = 1; i < points.length; i++) {
    const span = segment(points[i - 1], points[i]);
    if (!span) continue;
    if (!occupied.has(span.key)) occupied.set(span.key, { spans: [], indexed: 0 });
    occupied.get(span.key).spans.push(span);
  }
}

function overlaps(occupied, a, b) {
  const span = segment(a, b);
  const channel = span && occupied.get(span.key);
  if (!channel) return false;
  // Long collinear paths: sort by start and store prefix maxima of the ends.
  // Search that prefix in log time; batch new reservations in a short tail.
  const { spans } = channel;
  if (spans.length - channel.indexed > 64) {
    spans.sort((a, b) => a.lo - b.lo);
    for (let i = 1; i < spans.length; i++) spans[i].hi = Math.max(spans[i].hi, spans[i - 1].hi);
    channel.indexed = spans.length;
  }
  for (let i = channel.indexed; i < spans.length; i++) {
    if (span.lo + EPS < spans[i].hi && spans[i].lo + EPS < span.hi) return true;
  }
  let lo = 0, hi = channel.indexed;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (spans[mid].lo + EPS < span.hi) lo = mid + 1;
    else hi = mid;
  }
  return lo > 0 && spans[lo - 1].hi > span.lo + EPS;
}

function obstacle({ id, type, x, y, width, height, angle = 0 }) {
  const rx = width / 2, ry = height / 2, c = Math.cos(angle), s = Math.sin(angle);
  const hx = Math.abs(c) * rx + Math.abs(s) * ry, hy = Math.abs(s) * rx + Math.abs(c) * ry;
  return { id, type, x: x + rx, y: y + ry, rx, ry, c, s, hx, hy };
}

// Test the open interior: tangencies aren't collisions. Work in the node's
// local coordinates, normalized to a unit square, diamond or circle.
function intersects(a, b, box) {
  const { x, y, hx, hy, rx, ry, c, s, type } = box;
  if (Math.max(a[0], b[0]) <= x - hx || Math.min(a[0], b[0]) >= x + hx ||
      Math.max(a[1], b[1]) <= y - hy || Math.min(a[1], b[1]) >= y + hy) return false;
  let u = ((a[0] - x) * c + (a[1] - y) * s) / rx, v = ((a[1] - y) * c - (a[0] - x) * s) / ry;
  let du = ((b[0] - a[0]) * c + (b[1] - a[1]) * s) / rx, dv = ((b[1] - a[1]) * c - (b[0] - a[0]) * s) / ry;
  if (type === 'ellipse') {
    const t = Math.max(0, Math.min(1, -(u * du + v * dv) / (du * du + dv * dv) || 0));
    return (u + t * du) ** 2 + (v + t * dv) ** 2 < 1;
  }
  if (type === 'diamond') { [u, v] = [u + v, u - v]; [du, dv] = [du + dv, du - dv]; }
  // Separating axes of a square and a segment: x, y and segment normal.
  return Math.abs(2 * u + du) < 2 + Math.abs(du) && Math.abs(2 * v + dv) < 2 + Math.abs(dv)
    && ((!du && !dv) || Math.abs(u * dv - v * du) < Math.abs(du) + Math.abs(dv));
}

// Only reconsider an existing route if a changed obstacle touches either its
// current path or the direct chord that can become free when a node moves.
export function affectedByNodes(nodes) {
  const boxes = nodes.filter(n => !n.isDeleted && n.width > 0 && n.height > 0).map(obstacle);
  return edge => {
    if (!boxes.length) return false;
    const path = linearWorldPoints(edge);
    return boxes.some(box => intersects(path[0], path.at(-1), box) ||
      path.some((p, i) => i > 0 && intersects(path[i - 1], p, box)));
  };
}

function clear(path, boxes, occupied) {
  for (let i = 1; i < path.length; i++) {
    const a = path[i - 1], b = path[i];
    if (overlaps(occupied, a, b) || boxes.some(box => intersects(a, b, box))) return false;
  }
  return true;
}

function findRoute(edge, world, nodes, occupied, forceBend) {
  const a = world[0], b = world.at(-1);
  const dx = b[0] - a[0], dy = b[1] - a[1], length = Math.hypot(dx, dy);
  if (!length) return;
  const boxes = [], blockers = [];
  for (const box of nodes) {
    if (intersects(a, b, box)) {
      const start = intersects(a, a, box), end = intersects(b, b, box);
      // Only a non-bound enclosure can be a backdrop. If an endpoint is
      // trapped inside a node we cannot fix it without moving the endpoint.
      if (start && end && box.id !== edge.startBinding?.elementId && box.id !== edge.endBinding?.elementId) continue;
      if (start || end) return;
      blockers.push(box);
    }
    boxes.push(box);
  }
  if (forceBend && world.length > 2 && clear(world, boxes, occupied)) return;
  if (!forceBend && !blockers.length && !overlaps(occupied, a, b)) return [a, b];
  const ux = dx / length, uy = dy / length;
  // Project each blocker onto the normal to the original line. The two
  // outermost projections give a lane on either side, even for diagonals.
  let left = 0, right = 0, run = Math.min(length / 4, 40);
  for (const { x, y, hx, hy } of blockers) {
    const offset = ux * (y - a[1]) - uy * (x - a[0]);
    const extent = Math.abs(ux) * hy + Math.abs(uy) * hx;
    left = Math.min(left, offset - extent); right = Math.max(right, offset + extent);
    // Turn before the near face when there's little room beside an endpoint.
    const along = ux * (x - a[0]) + uy * (y - a[1]);
    const gap = Math.min(along, length - along) - Math.abs(ux) * hx - Math.abs(uy) * hy;
    run = Math.min(run, Math.max(0.1, gap * 0.8));
  }
  const lanes = [];
  for (let i = 1; i <= LANE_COUNT; i++) lanes.push(left - i * LANE, right + i * LANE);
  for (const lane of lanes.sort((x, y) => Math.abs(x) - Math.abs(y))) {
    const p = [a[0] + ux * run - uy * lane, a[1] + uy * run + ux * lane];
    const q = [b[0] - ux * run - uy * lane, b[1] - uy * run + ux * lane];
    const path = [a, p, q, b];
    if (clear(path, boxes, occupied)) return path;
  }
}

function replacement(edge, path) {
  const points = [edge.points[0], ...path.slice(1, -1).map(([x, y]) => [x - edge.x, y - edge.y]), edge.points.at(-1)];
  if (points.length === edge.points.length && points.every(([x, y], i) => x === edge.points[i][0] && y === edge.points[i][1])) return;
  const xs = points.map(p => p[0]), ys = points.map(p => p[1]);
  const width = Math.max(...xs) - Math.min(...xs), height = Math.max(...ys) - Math.min(...ys);
  if (width > 1e9 || height > 1e9) return;
  return structuredClone({ ...edge, points, width, height, roundness: null, lastCommittedPoint: null });
}

/**
 * Return only changed native line/arrow copies, without version or label edits.
 * ids authorizes two-point lines and previously auto-routed polylines;
 * forceBend preserves explicit polyline requests made without manual waypoints.
 */
export function routeLines(elements, ids, forceBend = new Set()) {
  const changes = new Map(), boxes = [], occupied = new Map(), candidates = [], fixed = [];
  if (!ids.size) return changes;
  let budget = POINT_BUDGET;
  for (const el of elements) {
    if (el.isDeleted) continue;
    if (el.type === 'line' || el.type === 'arrow') {
      budget -= el.points.length;
      if (budget < 0) return changes;
      // A curve's control polygon isn't its visible path.
      if (el.points.length < 2 || (el.points.length > 2 && el.roundness && !el.elbowed)) continue;
      if (ids.has(el.id) && !el.locked && !el.elbowed && !el.angle) candidates.push(el);
      else fixed.push(el);
    } else if (['rectangle', 'ellipse', 'diamond', 'image', 'text'].includes(el.type) && !el.containerId && el.width > 0 && el.height > 0) {
      boxes.push(obstacle(el));
    }
  }
  if (!candidates.length) return changes;
  for (const edge of fixed) reserve(occupied, linearWorldPoints(edge));
  for (const edge of candidates) {
    const world = linearWorldPoints(edge);
    const path = findRoute(edge, world, boxes, occupied, forceBend.has(edge.id));
    const next = path && replacement(edge, path);
    if (next) changes.set(edge.id, next);
    reserve(occupied, next ? linearWorldPoints(next) : world);
  }
  return changes;
}
