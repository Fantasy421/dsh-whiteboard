import { lineBridges } from './bridges.mjs';

// Use the same four strokes on the live overlay and on flattened exports.
// Only plain colors can pass through to SVG, including during native paste.
const color = (value, fallback) => /^(?:#[\da-f]{3,8}|[a-z]+|(?:rgb|rgba|hsl|hsla)\([\d\s.,%+\-]+\))$/i.test(value ?? '') ? value : fallback;
export function bridgePaths(elements, background) {
  const paper = color(background, '#ffffff');
  return lineBridges(elements).flatMap(({ over, under, arc, gap, through }) => {
    const ink = (d, e) => ({ d, stroke: color(e.strokeColor, '#1e1e1e'), strokeWidth: e.strokeWidth ?? 2, opacity: (e.opacity ?? 100) / 100 });
    const width = over.strokeWidth ?? 2;
    return [
      { d: gap, stroke: paper, strokeWidth: width + ((over.roughness ?? 1) > 1 ? 6 : 4), opacity: 1 },
      ink(through, under),
      { d: arc, stroke: paper, strokeWidth: width + 4, opacity: 1 },
      ink(arc, over),
    ];
  });
}

export function appendBridges(svg, paths, x, y) {
  const create = name => svg.ownerDocument.createElementNS('http://www.w3.org/2000/svg', name);
  const group = create('g');
  group.setAttribute('transform', `translate(${x} ${y})`);
  group.setAttribute('fill', 'none');
  for (const path of paths) {
    const item = create('path');
    item.setAttribute('d', path.d);
    item.setAttribute('stroke', path.stroke);
    item.setAttribute('stroke-width', String(path.strokeWidth));
    item.setAttribute('opacity', String(path.opacity));
    group.appendChild(item);
  }
  svg.appendChild(group);
}

export function paintBridges(context, paths, x, y, dark) {
  context.save();
  context.setTransform(1, 0, 0, 1, x, y);
  context.filter = dark ? 'invert(93%) hue-rotate(180deg)' : 'none';
  context.lineCap = 'butt';
  context.setLineDash([]);
  for (const { d, stroke, strokeWidth, opacity } of paths) {
    context.strokeStyle = stroke;
    context.lineWidth = strokeWidth;
    context.globalAlpha = opacity;
    context.stroke(new Path2D(d));
  }
  context.restore();
}
