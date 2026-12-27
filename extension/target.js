// The OnTask target. As the logo it's two rings and a gap; in a session each
// ring is a focus block, filled from the outside in.

const NS = 'http://www.w3.org/2000/svg';

function ring(r, width, color, part = 1) {
  const c = document.createElementNS(NS, 'circle');
  const set = (o) => Object.entries(o).forEach(([k, v]) => c.setAttribute(k, v));
  set({ cx: 50, cy: 50, r, fill: 'none', 'stroke-width': width });
  c.style.stroke = color;
  if (part < 1) {
    const around = 2 * Math.PI * r;
    set({ 'stroke-dasharray': `${around * part} ${around}`, transform: 'rotate(-90 50 50)' });
  }
  return c;
}

function svg(children) {
  const node = document.createElementNS(NS, 'svg');
  node.setAttribute('viewBox', '0 0 100 100');
  node.setAttribute('aria-hidden', 'true');
  node.append(...children);
  return node;
}

export const logo = () => svg([ring(41, 14, 'var(--accent)'), ring(17, 12, 'var(--accent)')]);

// `done` whole rings, then `progress` (0 to 1) of the next one,
// which can be another colour for a break.
export function target({ rings, done, progress, color = 'var(--accent)' }) {
  const step = 44 / rings;
  const width = step * 0.62;
  const nodes = [];
  for (let i = 0; i < rings; i++) {
    const r = 49 - width / 2 - i * step;
    nodes.push(ring(r, width, 'var(--track)'));
    const part = i < done ? 1 : i === done ? Math.max(0, Math.min(1, progress)) : 0;
    if (part > 0) nodes.push(ring(r, width, i < done ? 'var(--accent)' : color, part));
  }
  return svg(nodes);
}
