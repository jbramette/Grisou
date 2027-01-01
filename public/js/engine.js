// Moteur de Grisou, partagé par le serveur (arbitre) et le client (hypothèses).
// Cases : '#' pleine ; demi-cases triangulaires nommées d'après l'angle plein :
// 'a' bas-droite ◢, 'b' bas-gauche ◣, 'c' haut-gauche ◤, 'd' haut-droite ◥.

export const SIZE = 9;
export const PORTS = SIZE * 4;
const SIDES = ['N', 'E', 'S', 'O'];

export const PIECES = {
  rubis:     { name: 'Rubis',     light: 'R', hint: 'teinte le laser en rouge', rows: ['a##b'] },
  emeraude:  { name: 'Émeraude',  light: 'V', hint: 'teinte le laser en vert', rows: ['ab', '##'] },
  saphir:    { name: 'Saphir',    light: 'B', hint: 'teinte le laser en bleu', rows: ['.a#', '#c.'] },
  lune:      { name: 'Pierre de lune', light: 'L', hint: 'fait scintiller le laser', rows: ['ab', 'dc'] },
  eclat:     { name: 'Éclat de lune',  light: 'L', hint: 'fait scintiller le laser', rows: ['ab'] },
  quartz:    { name: 'Quartz',    light: '',  hint: 'transparent : dévie sans teinter', rows: ['.a', 'a#'] },
  obsidienne:{ name: 'Obsidienne', light: '', hint: 'noire : avale le laser', absorbs: true, rows: ['a#b'] },
};
export const BASE_PIECES = ['rubis', 'emeraude', 'saphir', 'lune', 'eclat'];

export function pieceSet(opts = {}) {
  const ids = [...BASE_PIECES];
  if (opts.quartz) ids.push('quartz');
  if (opts.obsidienne) ids.push('obsidienne');
  return ids;
}

const ROT = { '#': '#', a: 'b', b: 'c', c: 'd', d: 'a' };
const FLIP = { '#': '#', a: 'b', b: 'a', c: 'd', d: 'c' };
// Faces pleines de chaque type, indices N=0 E=1 S=2 O=3.
export const FACES = { '#': [0, 1, 2, 3], a: [1, 2], b: [2, 3], c: [0, 3], d: [0, 1] };

const shapeCache = new Map();
export function shape(id, rot = 0, flip = false) {
  const key = `${id}${rot}${flip ? 1 : 0}`;
  let s = shapeCache.get(key);
  if (s) return s;
  const rows = PIECES[id].rows;
  let w = rows[0].length, h = rows.length, cells = [];
  rows.forEach((r, y) => [...r].forEach((t, x) => { if (t !== '.') cells.push({ x, y, t }); }));
  if (flip) cells = cells.map(c => ({ x: w - 1 - c.x, y: c.y, t: FLIP[c.t] }));
  for (let i = 0; i < rot; i++) {
    const H = h;
    cells = cells.map(c => ({ x: H - 1 - c.y, y: c.x, t: ROT[c.t] }));
    [w, h] = [h, w];
  }
  s = { w, h, cells };
  shapeCache.set(key, s);
  return s;
}

/** Grille 9×9 (tableau plat) de `null` ou `{t, id}`. Les débordements sont ignorés. */
export function buildGrid(layout) {
  const grid = Array(SIZE * SIZE).fill(null);
  for (const p of layout) for (const c of shape(p.id, p.rot, p.flip).cells) {
    const x = p.x + c.x, y = p.y + c.y;
    if (x >= 0 && y >= 0 && x < SIZE && y < SIZE && !grid[y * SIZE + x]) grid[y * SIZE + x] = { t: c.t, id: p.id };
  }
  return grid;
}

const DX = [0, 1, 0, -1], DY = [-1, 0, 1, 0]; // N E S O

/** Identifiants des gemmes mal placées : hors grille, superposées ou collées par une face. */
export function conflicts(layout) {
  const bad = new Set(), at = new Map();
  for (const p of layout) for (const c of shape(p.id, p.rot, p.flip).cells) {
    const x = p.x + c.x, y = p.y + c.y, k = y * SIZE + x;
    if (x < 0 || y < 0 || x >= SIZE || y >= SIZE) { bad.add(p.id); continue; }
    const o = at.get(k);
    if (o) { bad.add(p.id); bad.add(o.id); } else at.set(k, { id: p.id, t: c.t, x, y });
  }
  for (const c of at.values()) for (const f of FACES[c.t]) {
    const x = c.x + DX[f], y = c.y + DY[f];
    if (x < 0 || y < 0 || x >= SIZE || y >= SIZE) continue;
    const o = at.get(y * SIZE + x);
    if (o && o.id !== c.id && FACES[o.t].includes((f + 2) % 4)) { bad.add(c.id); bad.add(o.id); }
  }
  return bad;
}

/** Nettoie une grille reçue ; renvoie `null` si elle n'est pas complète et valide. */
export function parseLayout(raw, ids) {
  if (!Array.isArray(raw) || raw.length !== ids.length) return null;
  const seen = new Set(), out = [];
  for (const p of raw) {
    if (!p || typeof p.id !== 'string' || !ids.includes(p.id) || seen.has(p.id)) return null;
    if (![p.x, p.y, p.rot].every(Number.isInteger) || p.rot < 0 || p.rot > 3) return null;
    seen.add(p.id);
    out.push({ id: p.id, x: p.x, y: p.y, rot: p.rot, flip: p.flip === true });
  }
  return conflicts(out).size ? null : out;
}

export const portLabel = p => SIDES[Math.floor(p / SIZE)] + (p % SIZE + 1);
export const cellLabel = (x, y) => `colonne ${x + 1}, ligne ${y + 1}`;

export function portInfo(p) {
  const side = Math.floor(p / SIZE), i = p % SIZE, n = SIZE - 1;
  return [
    { side, x: i, y: 0, dir: 2 }, { side, x: n, y: i, dir: 3 },
    { side, x: i, y: n, dir: 0 }, { side, x: 0, y: i, dir: 1 },
  ][side];
}

const SLASH = [1, 0, 3, 2], BACK = [3, 2, 1, 0]; // direction après un miroir / ou \

/**
 * Trace un laser. `out` vaut `null` s'il est avalé, `mix` liste les lumières
 * traversées dans l'ordre R V B L, `pts` est le trajet en unités de case.
 */
export function trace(grid, port) {
  let { x, y, dir } = portInfo(port);
  const lights = new Set(), pts = [];
  const face = (cx, cy, f) => [cx + .5 + DX[f] / 2, cy + .5 + DY[f] / 2];
  pts.push(face(x, y, (dir + 2) % 4));
  for (let guard = 0; guard < 1000; guard++) {
    const c = grid[y * SIZE + x];
    if (c) {
      const piece = PIECES[c.id], from = (dir + 2) % 4, flat = FACES[c.t].includes(from);
      pts.push(flat ? face(x, y, from) : [x + .5, y + .5]);
      if (piece.absorbs) return { in: port, out: null, mix: '', pts };
      if (piece.light) lights.add(piece.light);
      dir = flat ? from : (c.t === 'a' || c.t === 'c' ? SLASH : BACK)[dir];
    }
    const nx = x + DX[dir], ny = y + DY[dir];
    if (nx < 0 || ny < 0 || nx >= SIZE || ny >= SIZE) {
      pts.push(face(x, y, dir));
      return { in: port, out: dir * SIZE + (dir % 2 ? y : x), mix: [...'RVBL'].filter(l => lights.has(l)).join(''), pts };
    }
    x = nx; y = ny;
  }
  throw new Error('trajet sans fin');
}

/** Contenu d'une case : 'vide', une lumière 'R' 'V' 'B' 'L', 'quartz' ou 'obsidienne'. */
export function probe(grid, x, y) {
  const c = grid[y * SIZE + x];
  return c ? PIECES[c.id].light || c.id : 'vide';
}

export const sameShot = (a, b) => a.out === b.out && a.mix === b.mix;

const key = grid => grid.map(c => c ? c.t + (PIECES[c.id].light || c.id) : '.').join('|');
export const sameMine = (a, b) => key(buildGrid(a)) === key(buildGrid(b));

/** Mine valide au hasard. `rnd(n)` renvoie un entier de [0, n[. */
export function randomLayout(ids, rnd = n => Math.floor(Math.random() * n)) {
  for (;;) {
    const out = [];
    for (const id of ids) {
      for (let k = 0; k < 80; k++) {
        const rot = rnd(4), flip = rnd(2) === 1, s = shape(id, rot, flip);
        const p = { id, rot, flip, x: rnd(SIZE - s.w + 1), y: rnd(SIZE - s.h + 1) };
        if (!conflicts([...out, p]).size) { out.push(p); break; }
      }
    }
    if (out.length === ids.length) return out;
  }
}
