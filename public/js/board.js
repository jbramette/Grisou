// Plateau interactif : édition des gemmes, annotations, ports et lasers.
import { SIZE, PORTS, PIECES, shape, conflicts, buildGrid, trace, sameShot, portInfo, portLabel, cellLabel } from './engine.js';
import { svg, gemShape, mixInfo, GEM_COLORS } from './gems.js';

const U = 60, M = 50, W = SIZE * U, FULL = W + 2 * M;
// Transformations d'une pose, telles qu'on les voit à l'écran.
const TURN = {
  right: p => ({ ...p, rot: (p.rot + 1) % 4 }),
  left: p => ({ ...p, rot: (p.rot + 3) % 4 }),
  flipH: p => ({ ...p, flip: !p.flip, rot: (4 - p.rot) % 4 }),
  flipV: p => ({ ...p, flip: !p.flip, rot: (6 - p.rot) % 4 }),
};
const SHIFT_ARROWS = { arrowright: 'right', arrowleft: 'left', arrowup: 'flipV', arrowdown: 'flipH' };
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));

export class Board {
  /**
   * opts : editable, ids (gemmes permises), tray (élément), marks (annotations),
   * onChange, onPort(port), onSelect, onSound(nom), canFire(), onProbe(x, y)
   */
  constructor(opts = {}) {
    Object.assign(this, { layout: [], marks: new Map(), shots: [], history: [], selected: null, probing: false, focus: null, showAll: false, hoverPort: null, truth: null }, { opts });
    this.el = svg('svg', { class: 'board', viewBox: `0 0 ${FULL} ${FULL}`, role: 'group', 'aria-label': opts.label ?? 'Plateau' });
    const L = this.layers = {};
    this.el.append(svg('rect', { class: 'frame', x: 4, y: 4, width: FULL - 8, height: FULL - 8, rx: 10 }));
    const inner = svg('g', { transform: `translate(${M} ${M})` });
    for (const k of ['cells', 'marks', 'snap', 'gems', 'rays', 'flash']) inner.append(L[k] = svg('g', { class: `l-${k}` }));
    this.el.append(inner, L.ports = svg('g', { class: 'l-ports' }));
    L.cells.append(svg('rect', { class: 'pit', width: W, height: W }));
    for (let y = 0; y < SIZE; y++) for (let x = 0; x < SIZE; x++)
      L.cells.append(svg('rect', { class: 'cell', x: x * U + 1, y: y * U + 1, width: U - 2, height: U - 2, rx: 3, 'data-x': x, 'data-y': y }));
    this.#ports();
    this.el.addEventListener('pointerdown', e => this.#down(e));
    this.el.addEventListener('contextmenu', e => { e.preventDefault(); const id = e.target.closest?.('[data-gem]')?.dataset.gem; if (id && opts.editable) { this.selected = id; this.flip(); } });
    this.render();
  }

  // ---------- Ports ----------
  #ports() {
    this.ports = [];
    for (let p = 0; p < PORTS; p++) {
      const { side, x, y } = portInfo(p), cx = M + (x + .5) * U, cy = M + (y + .5) * U;
      const px = side === 1 ? FULL - 25 : side === 3 ? 25 : cx, py = side === 0 ? 25 : side === 2 ? FULL - 25 : cy;
      const g = svg('g', { class: 'port', transform: `translate(${px} ${py})`, 'data-port': p, role: 'button', 'aria-label': `Port ${portLabel(p)}` });
      g.append(svg('rect', { class: 'hit', x: -29, y: -24, width: 58, height: 48 }), svg('rect', { class: 'lamp', x: -20, y: -16, width: 40, height: 32, rx: 6 }), svg('text', { y: 6 }));
      g.lastChild.textContent = portLabel(p);
      g.addEventListener('pointerenter', e => { if (e.pointerType !== 'touch') this.#hover(p); });
      g.addEventListener('pointerleave', () => this.#hover(null));
      g.addEventListener('click', e => this.#portClick(p, e));
      g.addEventListener('keydown', e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); this.opts.onPort?.(p); } });
      g.addEventListener('focus', () => this.#hover(p));
      g.addEventListener('blur', () => this.#hover(null));
      this.ports.push(g); this.layers.ports.append(g);
    }
  }
  #portClick(p, e) {
    if (!this.opts.onPort) return;
    // Au doigt : un premier appui montre la visée, le second tire.
    if (e.pointerType === 'touch' && !this.shotAt(p) && this.armed !== p) { this.armed = p; this.hoverPort = p; this.render(); return; }
    this.armed = null; this.hoverPort = null;
    this.opts.onPort(p);
  }
  #hover(p) { if (this.hoverPort !== p) { this.hoverPort = p; this.#drawRays(); this.#drawPorts(); } }
  shotAt(p) { return this.shots.find(s => s.in === p || s.out === p); }

  // ---------- Pointeur ----------
  #point(e) {
    // Le SVG est centré dans son cadre : seule sa matrice donne la vraie position.
    const m = this.el.getScreenCTM();
    return { x: ((e.clientX - m.e) / m.a - M) / U, y: ((e.clientY - m.f) / m.d - M) / U, px: m.a * U };
  }
  #down(e) {
    if (e.button !== 0) return;
    const gem = e.target.closest?.('[data-gem]');
    if (gem && this.opts.editable && !this.probing) return this.grab(gem.dataset.gem, e);
    if (e.target.closest?.('.port')) return;
    const { x, y } = this.#point(e), cx = Math.floor(x), cy = Math.floor(y);
    if (cx < 0 || cy < 0 || cx >= SIZE || cy >= SIZE) return;
    if (this.probing) { this.opts.onProbe?.(cx, cy); return; }
    if (!this.opts.editable) return;
    // Gemme choisie dans le plateau de réserve : on la pose ici.
    if (this.selected && !this.piece(this.selected)) { this.#place(this.selected, cx, cy); return; }
    if (this.selected) { this.selected = null; this.render(); }
    if (this.opts.marks) this.#paint(e, cx, cy);
  }
  #paint(e, cx, cy) {
    e.preventDefault();
    const k0 = cy * SIZE + cx, value = !this.marks.has(k0);
    const set = (x, y) => {
      if (x < 0 || y < 0 || x >= SIZE || y >= SIZE) return;
      if (value) this.marks.set(y * SIZE + x, true); else this.marks.delete(y * SIZE + x);
    };
    this.#save(); set(cx, cy); this.#changed('mark');
    const move = ev => { const p = this.#point(ev); set(Math.floor(p.x), Math.floor(p.y)); this.#drawMarks(); };
    const up = () => { removeEventListener('pointermove', move); removeEventListener('pointerup', up); removeEventListener('pointercancel', up); this.opts.onChange?.(); };
    addEventListener('pointermove', move); addEventListener('pointerup', up); addEventListener('pointercancel', up);
  }

  /** Saisit une gemme, depuis la grille ou la réserve. Un simple appui la tourne ou la sélectionne. */
  grab(id, e) {
    e.preventDefault();
    this.drag?.cancel();
    const placed = this.piece(id), at = this.#point(e), start = [e.clientX, e.clientY], touch = e.pointerType === 'touch';
    let rot = placed?.rot ?? this.trayPose(id).rot, flip = placed?.flip ?? this.trayPose(id).flip;
    let s = shape(id, rot, flip), moving = false, ghost = null, last = e;
    let gx = placed ? at.x - placed.x : s.w / 2, gy = placed ? at.y - placed.y : s.h / 2;
    const spot = ev => {
      const p = this.#point(ev), ly = touch ? 1.3 : 0;
      const x = p.x - gx, y = p.y - gy - ly;
      const inside = x + s.w / 2 > -.5 && y + s.h / 2 > -.5 && x + s.w / 2 < SIZE + .5 && y + s.h / 2 < SIZE + .5;
      return inside ? { id, rot, flip, x: clamp(Math.round(x), 0, SIZE - s.w), y: clamp(Math.round(y), 0, SIZE - s.h) } : null;
    };
    const draw = () => {
      const { px } = this.#point(last);
      ghost.replaceChildren(svg('svg', { width: s.w * px, height: s.h * px, overflow: 'visible' }, gemShape(id, rot, flip, px)));
      ghost.style.transform = `translate(${last.clientX - gx * px}px, ${last.clientY - (gy + (touch ? 1.3 : 0)) * px}px)`;
      this.#drawSnap(spot(last));
    };
    const turn = how => {
      ({ rot, flip } = TURN[how]({ rot, flip }));
      s = shape(id, rot, flip); gx = s.w / 2; gy = s.h / 2;
      this.opts.onSound?.('turn'); if (moving) draw();
    };
    const move = ev => {
      last = ev;
      if (!moving) {
        if (Math.hypot(ev.clientX - start[0], ev.clientY - start[1]) < 6) return;
        moving = true; this.selected = id; this.dragging = id;
        ghost = document.createElement('div'); ghost.className = 'drag-gem'; document.body.append(ghost);
        document.body.classList.add('is-dragging'); this.opts.onSound?.('pick'); this.render();
      }
      draw();
    };
    const end = drop => {
      for (const [n, f] of evs) removeEventListener(n, f, true);
      ghost?.remove(); document.body.classList.remove('is-dragging');
      this.drag = null; this.dragging = null; this.#drawSnap(null);
      if (!drop) return this.render();
      if (!moving) {
        if (placed) { this.selected = id; this.rotate(); } else { this.selected = this.selected === id ? null : id; this.render(); this.opts.onSound?.('pick'); }
        return;
      }
      const p = spot(last);
      this.#save();
      this.layout = this.layout.filter(q => q.id !== id);
      this.pose[id] = { rot, flip };
      if (p) this.layout.push(p); else this.selected = null;
      this.#changed(p ? 'place' : 'remove');
    };
    const evs = [
      ['pointermove', move], ['pointerup', () => end(true)], ['pointercancel', () => end(false)],
      ['wheel', ev => { if (moving) { ev.preventDefault(); const n = Date.now(); if (n - (this.wheelAt ?? 0) > 120) { this.wheelAt = n; turn('right'); } } }],
      ['contextmenu', ev => { ev.preventDefault(); if (moving) turn('flipH'); }],
      ['keydown', ev => {
        const k = ev.key.toLowerCase();
        const how = ev.shiftKey && SHIFT_ARROWS[k] || { r: 'right', f: 'flipH' }[k];
        if (!moving || !(how || k === 'escape')) return;
        ev.preventDefault(); ev.stopPropagation();
        if (k === 'escape') end(false); else turn(how);
      }],
    ];
    for (const [n, f] of evs) addEventListener(n, f, { capture: true, passive: false });
    this.drag = { cancel: () => end(false) };
  }

  // ---------- Édition ----------
  pose = {};
  trayPose(id) { return this.pose[id] ?? { rot: 0, flip: false }; }
  piece(id) { return this.layout.find(p => p.id === id); }
  #save() {
    this.history.push({ layout: this.layout.map(p => ({ ...p })), marks: new Map(this.marks) });
    if (this.history.length > 80) this.history.shift();
  }
  #changed(sound) { this.render(); if (sound) this.opts.onSound?.(sound); this.opts.onChange?.(); }
  #place(id, cx, cy) {
    const { rot, flip } = this.trayPose(id), s = shape(id, rot, flip);
    this.#save();
    this.layout.push({ id, rot, flip, x: clamp(cx - Math.floor((s.w - 1) / 2), 0, SIZE - s.w), y: clamp(cy - Math.floor((s.h - 1) / 2), 0, SIZE - s.h) });
    this.#changed('place');
  }
  #pose(fn) {
    const id = this.selected;
    if (!id) return;
    const p = this.piece(id);
    if (!p) { this.pose[id] = fn({ ...this.trayPose(id) }); this.render(); this.opts.onSound?.('turn'); return; }
    this.#save();
    const a = shape(id, p.rot, p.flip), q = fn({ ...p }), b = shape(id, q.rot, q.flip);
    // Décalage symétrique : quatre rotations ramènent exactement au départ.
    const d = Math.trunc((a.w - b.w) / 2);
    q.x = clamp(q.x + d, 0, SIZE - b.w); q.y = clamp(q.y - d, 0, SIZE - b.h);
    this.pose[id] = { rot: q.rot, flip: q.flip };
    this.layout = this.layout.map(o => o.id === id ? q : o);
    this.#changed('turn');
  }
  rotate(how = 'right') { this.#pose(TURN[how]); }
  flip(how = 'flipH') { this.#pose(TURN[how]); }
  /** Passe à la gemme suivante ou précédente, posée ou non. */
  cycle(step) {
    const ids = this.opts.ids, i = ids.indexOf(this.selected);
    this.selected = ids[i < 0 ? (step > 0 ? 0 : ids.length - 1) : (i + step + ids.length) % ids.length];
    this.render(); this.opts.onSound?.('pick');
  }
  remove() {
    if (!this.piece(this.selected)) return;
    this.#save(); this.layout = this.layout.filter(p => p.id !== this.selected); this.selected = null; this.#changed('remove');
  }
  nudge(dx, dy) {
    const p = this.piece(this.selected);
    if (!p) { if (this.selected) this.#place(this.selected, SIZE >> 1, SIZE >> 1); return; }
    const s = shape(p.id, p.rot, p.flip);
    this.#save();
    this.layout = this.layout.map(o => o === p ? { ...p, x: clamp(p.x + dx, 0, SIZE - s.w), y: clamp(p.y + dy, 0, SIZE - s.h) } : o);
    this.#changed('turn');
  }
  undo() { const h = this.history.pop(); if (h) { this.layout = h.layout; this.marks = h.marks; this.#changed('turn'); } }
  setLayout(layout, sound) { this.#save(); this.layout = layout.map(p => ({ ...p })); this.selected = null; this.#changed(sound); }
  clear() { this.#save(); this.layout = []; this.marks.clear(); this.selected = null; this.#changed('remove'); }
  key(e) {
    if (!this.opts.editable || this.drag) return false;
    const k = e.key.toLowerCase(), arrows = { arrowup: [0, -1], arrowdown: [0, 1], arrowleft: [-1, 0], arrowright: [1, 0] };
    if ((e.ctrlKey || e.metaKey) && k === 'z') this.undo();
    else if (e.ctrlKey || e.metaKey || e.altKey) return false;
    else if (k === 'tab') {
      if (this.tabFree) return false; // après Échap, Tab parcourt de nouveau la page
      document.activeElement?.blur(); this.cycle(e.shiftKey ? -1 : 1);
    }
    else if (e.shiftKey && SHIFT_ARROWS[k] && this.selected) this.#pose(TURN[SHIFT_ARROWS[k]]);
    else if (k === 'r') this.rotate();
    else if (k === 'f') this.flip();
    else if (k === 'delete' || k === 'backspace') this.remove();
    else if (k === 'escape') { this.tabFree = true; this.selected = null; this.probing = false; this.render(); this.opts.onChange?.(); }
    else if (!e.shiftKey && arrows[k] && this.selected) this.nudge(...arrows[k]);
    else return false;
    e.preventDefault();
    return true;
  }
  /** Gemmes restant à poser, et gemmes en conflit. */
  status() { return { missing: (this.opts.ids ?? []).filter(id => !this.piece(id)), bad: conflicts(this.layout) }; }
  /** Le tir est-il compatible avec la grille dessinée ? */
  agrees(shot) { return sameShot(trace(buildGrid(this.truth ?? this.layout), shot.in), shot); }

  // ---------- Dessin ----------
  render() {
    if (this.selected) this.tabFree = false;
    const bad = conflicts(this.truth ?? this.layout);
    this.el.classList.toggle('probing', this.probing);
    this.el.classList.toggle('editable', !!this.opts.editable);
    this.layers.gems.replaceChildren(...(this.truth ?? this.layout).map(p => {
      const g = gemShape(p.id, p.rot, p.flip, U);
      g.setAttribute('transform', `translate(${p.x * U} ${p.y * U})`);
      g.dataset.gem = p.id;
      g.classList.toggle('bad', bad.has(p.id)); g.classList.toggle('selected', this.selected === p.id); g.classList.toggle('lifted', this.dragging === p.id);
      g.append(svg('title', {}, `${PIECES[p.id].name}, ${PIECES[p.id].hint}`));
      return g;
    }));
    this.#drawMarks(); this.#drawRays(); this.#drawPorts(); this.opts.onRender?.();
  }
  #drawMarks() {
    const out = [];
    for (const k of this.marks.keys()) {
      const x = (k % SIZE + .5) * U, y = (Math.floor(k / SIZE) + .5) * U;
      out.push(svg('path', { class: 'mark', d: `M${x - 8} ${y - 8}l16 16m0 -16l-16 16` }));
    }
    for (const q of this.probes ?? []) {
      const x = q.x * U, y = q.y * U, col = { R: GEM_COLORS.rubis, V: GEM_COLORS.emeraude, B: GEM_COLORS.saphir, L: GEM_COLORS.lune }[q.found] ?? GEM_COLORS[q.found];
      out.push(svg('rect', { class: 'probe', x: x + 5, y: y + 5, width: U - 10, height: U - 10, rx: 4, style: col ? `stroke:${q.found === 'obsidienne' ? '#8d7aa8' : col};fill:${col};fill-opacity:.35` : '' }));
      if (!col) out.push(svg('path', { class: 'mark sure', d: `M${x + 20} ${y + 20}l20 20m0 -20l-20 20` }));
    }
    this.layers.marks.replaceChildren(...out);
  }
  #drawSnap(p) {
    this.layers.snap.replaceChildren();
    if (!p) return;
    const bad = conflicts([...this.layout.filter(q => q.id !== p.id), p]).has(p.id);
    const g = gemShape(p.id, p.rot, p.flip, U);
    g.setAttribute('transform', `translate(${p.x * U} ${p.y * U})`); g.classList.add('snap', bad ? 'no' : 'yes');
    this.layers.snap.append(g);
  }
  #drawPorts() {
    this.ports.forEach((g, p) => {
      const s = this.shotAt(p), info = s && mixInfo(s.mix), swallowed = s && s.out === null;
      g.classList.toggle('used', !!s); g.classList.toggle('swallowed', !!swallowed);
      g.classList.toggle('on', !!s && (this.focus === s.n || this.hoverShot === s.n || this.shotAt(this.hoverPort ?? -1) === s));
      g.classList.toggle('armed', this.armed === p); g.classList.toggle('sparkle', !!info?.sparkle);
      g.style.setProperty('--c', swallowed ? '#8d7aa8' : info?.color ?? '');
      g.toggleAttribute('data-live', !!this.opts.onPort);
      if (this.opts.onPort) g.setAttribute('tabindex', 0);
    });
  }
  static pathOf(pts) { return pts.map(([x, y], i) => `${i ? 'L' : 'M'}${(x * U).toFixed(1)} ${(y * U).toFixed(1)}`).join(''); }
  #ray(pts, color, sparkle, cls) {
    const d = Board.pathOf(pts), g = svg('g', { class: `ray ${cls}`, style: `--c:${color}` });
    for (const k of ['halo', 'beam', 'core']) g.append(svg('path', { class: k, d, pathLength: 1 }));
    if (sparkle) g.append(svg('path', { class: 'glint', d }));
    return g;
  }
  #drawRays() {
    const out = [], grid = buildGrid(this.truth ?? this.layout), hover = this.hoverPort !== null ? this.shotAt(this.hoverPort) : null;
    for (const s of this.shots) {
      const { color, sparkle } = mixInfo(s.mix), c = s.out === null ? '#8d7aa8' : color;
      const strong = s.n === this.focus || s.n === this.hoverShot || s === hover;
      // Amorces : ce que l'on sait vraiment, à l'entrée et à la sortie.
      for (const p of new Set([s.in, s.out])) if (p !== null) {
        const { x, y, dir } = portInfo(p), dx = [0, 1, 0, -1][dir], dy = [-1, 0, 1, 0][dir], ax = (x + .5 - dx / 2) * U, ay = (y + .5 - dy / 2) * U;
        for (let i = 0; i < 3; i++) out.push(svg('line', { class: 'stub', x1: ax + dx * i * 9, y1: ay + dy * i * 9, x2: ax + dx * (i * 9 + 8), y2: ay + dy * (i * 9 + 8), stroke: c, opacity: (strong ? 1 : .8) - i * .25 }));
      }
      if (!strong && !this.showAll) continue;
      const r = trace(grid, s.in), ok = sameShot(r, s);
      out.push(this.#ray(r.pts, ok ? c : '#ff7a4d', ok && sparkle, `${ok ? 'ok' : 'ko'} ${strong ? 'strong' : 'faint'} ${this.fresh === s.n ? 'fresh' : ''}`));
      if (!ok && strong) { const [x, y] = r.pts.at(-1); out.push(svg('path', { class: 'miss', d: `M${x * U - 9} ${y * U - 9}l18 18m0 -18l-18 18` })); }
    }
    if (this.hoverPort !== null && !hover && this.opts.onPort) {
      const r = trace(grid, this.hoverPort);
      out.push(this.#ray(r.pts, '#ffcf70', false, 'aim'));
    }
    this.layers.rays.replaceChildren(...out);
  }
  setShots(log) {
    this.shots = log.filter(e => e.kind === 'shot'); this.probes = log.filter(e => e.kind === 'probe');
    this.render();
  }
  /** Anime le dernier laser tiré. */
  fire(shot) {
    this.focus = this.fresh = shot.n; this.render();
    clearTimeout(this.freshTimer);
    this.freshTimer = setTimeout(() => { this.fresh = null; this.#drawRays(); }, 1300);
  }
  portCenter(p) { const r = this.ports[p].getBoundingClientRect(); return [r.left + r.width / 2, r.top + r.height / 2]; }
  cellCenter(x, y) { const m = this.el.getScreenCTM(); return [m.e + (M + (x + .5) * U) * m.a, m.f + (M + (y + .5) * U) * m.d]; }
}
export { cellLabel };
