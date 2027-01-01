// Dessin des gemmes et des teintes de laser (tout en SVG, aucun fichier image).
import { shape } from './engine.js';

const NS = 'http://www.w3.org/2000/svg';
export function svg(tag, attrs = {}, ...kids) {
  const e = document.createElementNS(NS, tag);
  for (const k in attrs) if (attrs[k] != null) e.setAttribute(k, attrs[k]);
  e.append(...kids);
  return e;
}

export const GEM_COLORS = {
  rubis: '#e8304a', emeraude: '#1fbf6b', saphir: '#2f6bff', lune: '#dfe3f2', eclat: '#c9cfe6', quartz: '#9fd8e0', obsidienne: '#191420',
};
const MIX = {
  '': ['#a7b0ad', 'sans teinte'], R: ['#ff3d55', 'rouge'], V: ['#2fe07c', 'vert'], B: ['#4b83ff', 'bleu'],
  RV: ['#ffd633', 'jaune'], RB: ['#ff58e0', 'magenta'], VB: ['#3ce6f5', 'cyan'], RVB: ['#ffffff', 'blanc'],
};
/** Couleur, nom et scintillement d'un mélange de lumières. */
export function mixInfo(mix) {
  const sparkle = mix.includes('L'), base = mix.replace('L', ''), [color, name] = MIX[base];
  return { color, sparkle, name: sparkle ? (base ? `${name} scintillant` : 'scintillant') : name };
}

const CORNERS = {
  '#': [[0, 0], [1, 0], [1, 1], [0, 1]], a: [[1, 0], [1, 1], [0, 1]], b: [[0, 0], [1, 1], [0, 1]],
  c: [[0, 0], [1, 0], [0, 1]], d: [[0, 0], [1, 0], [1, 1]],
};
/** Contour d'une gemme : union des cases, arêtes internes et points alignés retirés. */
export function outline(id, rot, flip) {
  const edges = new Map();
  for (const c of shape(id, rot, flip).cells) {
    const pts = CORNERS[c.t].map(([x, y]) => [x + c.x, y + c.y]);
    pts.forEach((p, i) => {
      const q = pts[(i + 1) % pts.length];
      if (!edges.delete(`${q}>${p}`)) edges.set(`${p}>${q}`, [p, q]);
    });
  }
  const next = new Map([...edges.values()].map(([p, q]) => [String(p), q]));
  const start = [...edges.values()][0][0], path = [];
  let cur = start;
  do { path.push(cur); cur = next.get(String(cur)); } while (String(cur) !== String(start) && path.length < 50);
  return path.filter((p, i) => {
    const a = path.at(i - 1), b = path[(i + 1) % path.length];
    return (p[0] - a[0]) * (b[1] - p[1]) !== (p[1] - a[1]) * (b[0] - p[0]);
  });
}

/** Groupe SVG d'une gemme taillée, à l'échelle `u` pixels par case. */
export function gemShape(id, rot, flip, u) {
  const pts = outline(id, rot, flip), n = pts.length, IN = .2;
  const norm = (p, q) => { const dx = q[0] - p[0], dy = q[1] - p[1], l = Math.hypot(dx, dy); return [dy / l, -dx / l]; };
  const normals = pts.map((p, i) => norm(p, pts[(i + 1) % n]));
  // Table intérieure : chaque arête décalée vers l'intérieur.
  const inner = pts.map((p, i) => {
    const a = normals.at(i - 1), b = normals[i], k = IN / (1 + a[0] * b[0] + a[1] * b[1]);
    return [p[0] - (a[0] + b[0]) * k, p[1] - (a[1] + b[1]) * k];
  });
  const str = l => l.map(([x, y]) => `${(x * u).toFixed(1)},${(y * u).toFixed(1)}`).join(' ');
  const g = svg('g', { class: `gem gem-${id}` });
  g.append(svg('polygon', { class: 'gem-body', points: str(pts), fill: GEM_COLORS[id] }));
  pts.forEach((p, i) => {
    const j = (i + 1) % n, lit = -(normals[i][0] * .5 + normals[i][1] * .86);
    g.append(svg('polygon', { points: str([p, pts[j], inner[j], inner[i]]), fill: lit > 0 ? '#fff' : '#000', opacity: (Math.abs(lit) * (id === 'obsidienne' && lit > 0 ? .28 : .42)).toFixed(2) }));
  });
  g.append(svg('polygon', { points: str(inner), fill: 'none', stroke: '#fff', 'stroke-opacity': .35, 'stroke-width': u / 50 }));
  g.append(svg('polygon', { class: 'gem-edge', points: str(pts) }));
  return g;
}

export function gemIcon(id, rot = 0, flip = false, u = 20) {
  const s = shape(id, rot, flip);
  const e = svg('svg', { viewBox: `-2 -2 ${s.w * u + 4} ${s.h * u + 4}`, width: s.w * u + 4, height: s.h * u + 4, 'aria-hidden': 'true' });
  e.append(gemShape(id, rot, flip, u));
  return e;
}
