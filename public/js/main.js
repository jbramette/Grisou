import { PIECES, pieceSet, portLabel, randomLayout, buildGrid, trace } from './engine.js';
import { Board } from './board.js';
import { gemIcon, mixInfo, GEM_COLORS } from './gems.js';
import * as audio from './audio.js';
import { burst, jackpot, shake } from './fx.js';

const { play } = audio;
const app = document.getElementById('app'), toasts = document.getElementById('toasts');
const S = { me: null, rooms: [], room: null, ui: null, online: false };

// ---------- Outils ----------
function h(tag, props = {}, ...kids) {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) {
    if (v == null || v === false) continue;
    if (k.startsWith('on')) e.addEventListener(k.slice(2), v);
    else if (k === 'class') e.className = v;
    else if (k === 'style') e.style.cssText = v;
    else if (k in e && typeof v !== 'string') e[k] = v;
    else e.setAttribute(k, v === true ? '' : v);
  }
  e.append(...kids.flat().filter(k => k != null && k !== false));
  return e;
}
function toast(text, kind = '') {
  const t = h('div', { class: `toast ${kind}` }, text);
  toasts.append(t); while (toasts.children.length > 3) toasts.firstChild.remove();
  setTimeout(() => t.remove(), 4200);
}
const plural = (n, s) => `${n} ${s}${n > 1 ? 's' : ''}`;

// ---------- Réseau ----------
let ws, retry = 0;
const send = (t, o = {}) => { if (ws?.readyState === 1) ws.send(JSON.stringify({ t, ...o })); else toast('Connexion perdue, un instant…', 'bad'); };
function connect() {
  ws = new WebSocket(location.origin.replace(/^http/, 'ws'));
  ws.onopen = () => {
    retry = 0; S.online = true; document.body.classList.remove('offline');
    const mine = sessionStorage.getItem('grisou.jeton');
    ws.send(JSON.stringify({ t: 'hello', token: mine ?? localStorage.getItem('grisou.jeton'), resume: !!mine, name: localStorage.getItem('grisou.nom') ?? '' }));
  };
  ws.onmessage = e => { const m = JSON.parse(e.data); receive[m.t]?.(m); };
  ws.onclose = e => {
    S.online = false; document.body.classList.add('offline');
    if (e.code === 4001) return toast('Grisou est ouvert dans un autre onglet. Rechargez pour reprendre ici.', 'bad');
    setTimeout(connect, Math.min(8000, 500 * 2 ** retry++));
  };
}
const receive = {
  session(m) {
    S.me = m; sessionStorage.setItem('grisou.jeton', m.token); localStorage.setItem('grisou.jeton', m.token);
    S.room = null;
  },
  you(m) { S.me.name = m.name; },
  lobby(m) {
    S.rooms = m.rooms;
    if (S.ui?.kind !== 'home') {
      if (S.room) history.replaceState(null, '', location.pathname); // on vient de partir : ne pas suivre son lien
      S.room = null; home();
    } else S.ui.update();
    followLink(); // l'accueil peut déjà être affiché quand la connexion s'établit
  },
  left() { S.room = null; history.replaceState(null, '', location.pathname); },
  room(m) { const before = S.room; S.room = m.room; showRoom(before, m.event); },
  chat(m) { S.room?.chat.push(m.message); chat.add(m.message); if (m.message.from && m.message.from !== S.me.pid) { play('chat'); chat.unread(); } },
  error(m) { toast(m.message, 'bad'); play('error'); },
  needPassword(m) { askPassword(m); },
};
const linkId = () => /^#\/r\/([\w-]+)$/.exec(location.hash)?.[1];
function followLink() { const id = linkId(); if (id) { history.replaceState(null, '', location.pathname); send('join', { id }); } }
addEventListener('hashchange', () => {
  if (!S.room) { if (S.me) followLink(); return; }
  if (linkId() && linkId() !== S.room.id) toast('Quittez d\'abord cette galerie pour rejoindre l\'autre.', 'bad');
  history.replaceState(null, '', `#/r/${S.room.id}`);
});

function askPassword(m) {
  document.querySelector('dialog.ask')?.remove();
  const input = h('input', { type: 'password', id: 'mdp', maxlength: '64', autocomplete: 'off', required: true });
  const d = h('dialog', { class: 'plate ask', onclose: () => d.remove() },
    h('form', { onsubmit: e => { e.preventDefault(); send('join', { id: m.id, password: input.value }); d.close(); } },
      h('h2', {}, m.name), h('label', { for: 'mdp' }, m.wrong ? 'Mot de passe incorrect, réessayez' : 'Mot de passe de la galerie'), input,
      h('div', { class: 'row end' }, h('button', { type: 'button', class: 'btn', onclick: () => d.close() }, 'Annuler'), h('button', { class: 'btn primary' }, 'Entrer'))));
  document.body.append(d); d.showModal(); if (m.wrong) { shake(d); play('error'); }
}

// ---------- Éléments communs ----------
function soundButtons() {
  const a = h('button', { class: 'btn small', onclick: () => { audio.toggleSound(); draw(); } });
  const b = h('button', { class: 'btn small', onclick: () => { audio.toggleAmbience(); draw(); } });
  const draw = () => {
    a.textContent = audio.sound.on ? 'Son : oui' : 'Son : non'; a.setAttribute('aria-pressed', audio.sound.on);
    b.textContent = audio.sound.amb ? 'Ambiance : oui' : 'Ambiance : non'; b.setAttribute('aria-pressed', audio.sound.amb);
  };
  draw();
  return [a, b, h('button', { class: 'btn small', onclick: help }, 'Règles')];
}
function swatch(shot) {
  if (shot.out === null) return h('span', { class: 'swatch swallowed' }, 'avalé');
  const i = mixInfo(shot.mix);
  return h('span', { class: `swatch ${i.sparkle ? 'sparkle' : ''}`, style: `--c:${i.color}` }, i.name);
}
const MIXES = ['R', 'V', 'B', 'RV', 'RB', 'VB', 'RVB', ''];
function legend() {
  const dot = { R: GEM_COLORS.rubis, V: GEM_COLORS.emeraude, B: GEM_COLORS.saphir };
  return h('div', { class: 'legend' }, MIXES.map(m => h('div', {}, h('span', { class: 'dots' }, m ? [...m].map(l => h('i', { style: `background:${dot[l]}` })) : '–'), swatch({ out: 0, mix: m }))),
    h('div', { class: 'wide' }, h('span', { class: 'dots' }, h('i', { style: `background:${GEM_COLORS.lune}` })), h('span', { class: 'swatch sparkle', style: '--c:#dfe3f2' }, '+ scintillement')));
}
function help() {
  const d = h('dialog', { class: 'plate help', onclose: () => d.remove(), onclick: e => { if (e.target === d) d.close(); } },
    h('h2', {}, 'Comment jouer'),
    h('p', {}, 'Une mine cache des gemmes. Retrouvez la place et l\'orientation exactes de chacune avant les autres.'),
    h('ol', {},
      h('li', {}, 'À votre tour, tirez un laser depuis un port du bord. Un pan en biais le dévie à angle droit, une face plate le renvoie d\'où il vient.'),
      h('li', {}, 'On vous montre où il ressort et de quelle couleur. Chaque gemme touchée ajoute sa teinte une fois.'),
      h('li', {}, 'Vous pouvez aussi sonder une case pour savoir ce qu\'elle contient. Cela coûte un tour.'),
      h('li', {}, 'Posez vos hypothèses sur le plan. Le laser s\'y dessine : plein s\'il concorde avec le résultat, orange pointillé s\'il le contredit.'),
      h('li', {}, 'Proposez votre plan quand il est complet. Une erreur coûte un tour. Si le premier joueur trouve, la manche se termine pour que chacun ait joué autant.')),
    h('p', {}, 'Au clavier : Tab change de gemme, les flèches la déplacent, Maj + gauche ou droite la tourne, Maj + haut ou bas la retourne. Échap la désélectionne et rend Tab à la page.'),
    h('p', {}, 'Deux gemmes peuvent se toucher par un coin, jamais par une face.'),
    h('div', { class: 'gems' }, Object.keys(PIECES).map(id => h('div', {}, gemIcon(id, 0, false, 18), h('b', {}, PIECES[id].name), h('span', {}, PIECES[id].hint)))),
    h('h3', {}, 'Mélanges'), legend(),
    h('div', { class: 'row end' }, h('button', { class: 'btn primary', onclick: () => d.close() }, 'Compris')));
  document.body.append(d); d.showModal();
}

const chat = (() => {
  const list = h('div', { class: 'chat-list', role: 'log', 'aria-label': 'Messages' });
  const input = h('input', { type: 'text', maxlength: '300', placeholder: 'Écrire un message', 'aria-label': 'Message', autocomplete: 'off' });
  const el = h('section', { class: 'plate chat', 'data-pane': 'chat' }, h('h2', {}, 'Discussion'), list,
    h('form', { onsubmit: e => { e.preventDefault(); if (input.value.trim()) send('chat', { text: input.value }); input.value = ''; } }, input, h('button', { class: 'btn' }, 'Envoyer')));
  const add = m => {
    const low = list.scrollHeight - list.scrollTop - list.clientHeight < 60;
    list.append(m.from ? h('p', { class: m.from === S.me.pid ? 'me' : '' }, h('b', {}, m.name), m.text) : h('p', { class: 'sys' }, m.text));
    if (low) list.scrollTop = list.scrollHeight;
  };
  return { el, add, fill(ms) { list.replaceChildren(); ms.forEach(add); requestAnimationFrame(() => { list.scrollTop = list.scrollHeight; }); },
    unread() { const t = document.querySelector('.tabs [data-tab=chat]'); if (t && !t.classList.contains('on')) t.classList.add('new'); } };
})();

const optBoxes = (opts, disabled, change) => ['quartz', 'obsidienne'].map(id => h('label', { class: 'opt' },
  h('input', { type: 'checkbox', checked: opts[id], disabled, onchange: e => { opts[id] = e.target.checked; play('click'); change?.(opts); } }),
  gemIcon(id, 0, false, 15), h('span', {}, h('b', {}, PIECES[id].name), PIECES[id].hint)));

// ---------- Accueil ----------
function home() {
  document.title = 'Grisou';
  const name = h('input', { id: 'nom', type: 'text', maxlength: '18', value: S.me?.name ?? '', autocomplete: 'nickname', onchange: () => { const n = name.value.trim(); if (n) { localStorage.setItem('grisou.nom', n); send('name', { name: n }); } } });
  const opts = { quartz: false, obsidienne: false }; let mode = 'duel';
  const rname = h('input', { id: 'salle', type: 'text', maxlength: '32', placeholder: 'Galerie nord', autocomplete: 'off' });
  const pass = h('input', { id: 'pass', type: 'password', maxlength: '64', placeholder: 'Laisser vide pour une galerie ouverte', autocomplete: 'new-password' });
  const radio = (v, t, d) => h('label', { class: 'opt' }, h('input', { type: 'radio', name: 'mode', checked: v === mode, onchange: () => { mode = v; play('click'); } }), h('span', {}, h('b', {}, t), d));
  const list = h('div', { class: 'rooms' });
  app.replaceChildren(h('main', { class: 'home' },
    h('header', { class: 'hero' }, h('h1', {}, 'GRISOU'), h('p', {}, 'Cachez vos gemmes. Tirez des lasers. Percez la mine d\'en face.'), h('div', { class: 'row' }, soundButtons())),
    h('form', { class: 'plate create', onsubmit: e => { e.preventDefault(); name.dispatchEvent(new Event('change')); send('create', { name: rname.value, password: pass.value, mode, opts }); } },
      h('label', { for: 'nom' }, 'Votre nom'), name,
      h('h2', {}, 'Ouvrir une galerie'),
      h('label', { for: 'salle' }, 'Nom de la galerie'), rname, h('label', { for: 'pass' }, 'Mot de passe'), pass,
      h('fieldset', {}, h('legend', {}, 'Mode'), radio('duel', 'Duel', 'à deux, chacun cache sa mine'), radio('ruee', 'Ruée', 'de 1 à 6, tous sur la même mine tirée au sort')),
      h('fieldset', {}, h('legend', {}, 'Gemmes spéciales'), optBoxes(opts)),
      h('button', { class: 'btn primary big' }, 'Ouvrir la galerie')),
    h('section', { class: 'plate' }, h('h2', {}, 'Galeries ouvertes'), list)));
  S.ui = { kind: 'home', update() {
    if (!name.value && S.me) name.value = S.me.name;
    const rooms = [...S.rooms].sort((a, b) => (b.phase === 'waiting') - (a.phase === 'waiting'));
    list.replaceChildren(...rooms.length ? rooms.map(r => {
      const open = ['waiting', 'over'].includes(r.phase) && r.count < r.max;
      return h('div', { class: 'room' }, h('div', {}, h('b', {}, r.name), h('span', {}, [r.mode === 'duel' ? 'Duel' : 'Ruée', `${r.count}/${r.max}`, r.locked && 'mot de passe', r.opts.quartz && 'quartz', r.opts.obsidienne && 'obsidienne'].filter(Boolean).join(' · '))),
        h('button', { class: 'btn', disabled: !open, onclick: () => send('join', { id: r.id }) }, open ? 'Rejoindre' : r.count >= r.max ? 'Complète' : 'En cours'));
    }) : [h('p', { class: 'empty' }, 'Aucune galerie pour l\'instant. Ouvrez la vôtre et envoyez le lien à vos amis.')]);
  } };
  S.ui.update();
}

// ---------- Dans une galerie ----------
function showRoom(before, event) {
  const r = S.room, key = `${r.id}/${r.game}/${r.phase === 'over' ? 'playing' : r.phase}`;
  history.replaceState(null, '', `#/r/${r.id}`);
  if (before?.id !== r.id || !chat.el.isConnected) chat.fill(r.chat);
  if (S.ui?.key !== key) { S.ui = { waiting, placing, playing: hunt, over: hunt }[r.phase](); S.ui.key = key; }
  S.ui.update(before, event);
}
function shell(cls, ...panes) {
  const players = h('div', { class: 'players' }), r = S.room;
  const leave = h('button', { class: 'btn small', onclick: () => {
    if (S.room.phase === 'playing' && !leave.dataset.sure) { leave.dataset.sure = 1; leave.textContent = 'Abandonner ?'; setTimeout(() => { delete leave.dataset.sure; leave.textContent = 'Quitter'; }, 3000); } else send('leave');
  } }, 'Quitter');
  app.replaceChildren(h('header', { class: 'bar' }, h('strong', { class: 'logo' }, 'GRISOU'), h('span', { class: 'rname' }, r.name), players, h('div', { class: 'row' }, soundButtons(), leave)), h('main', { class: `stage ${cls}` }, ...panes));
  return () => players.replaceChildren(...S.room.players.map(p => h('span', { class: `player ${S.room.turn === p.pid ? 'turn' : ''} ${p.online ? '' : 'off'}` },
    h('i'), p.name + (p.pid === S.room.me ? ' (vous)' : ''), h('small', {}, !p.online ? 'déconnecté' : p.solved ? 'a trouvé' : S.room.phase === 'playing' || S.room.phase === 'over' ? plural(p.actions, 'tour') : S.room.phase === 'placing' ? (p.ready ? 'prêt' : 'prépare sa mine') : ''))));
}

function waiting() {
  const info = h('div', { class: 'wait' }), link = h('input', { type: 'text', readonly: true, value: `${location.origin}${location.pathname}#/r/${S.room.id}`, 'aria-label': 'Lien d\'invitation', onfocus: e => e.target.select() });
  const copy = h('button', { class: 'btn', onclick: async () => {
    try { await navigator.clipboard.writeText(link.value); } catch { link.select(); document.execCommand('copy'); }
    copy.textContent = 'Copié'; setTimeout(() => { copy.textContent = 'Copier'; }, 1500);
  } }, 'Copier');
  const top = shell('waiting', h('section', { class: 'plate' }, h('h2', {}, 'Salle des lampes'), h('p', {}, S.room.locked ? 'Envoyez ce lien à vos amis, avec le mot de passe.' : 'Envoyez ce lien à vos amis.'), h('div', { class: 'row' }, link, copy),
    ['localhost', '127.0.0.1', '[::1]'].includes(location.hostname) && h('p', { class: 'note bad' }, 'Ce lien ne marche que sur cet ordinateur. Pour inviter quelqu\'un, ouvrez Grisou avec l\'adresse réseau de la machine ou son adresse en ligne.'), info), chat.el);
  return { update() {
    top();
    const r = S.room, host = r.host === r.me, enough = r.players.length >= r.min;
    info.replaceChildren(h('ul', { class: 'crew' }, r.players.map(p => h('li', {}, p.name, p.pid === r.host && h('small', {}, 'hôte'))), r.players.length < r.max && h('li', { class: 'empty' }, r.mode === 'duel' ? 'En attente d\'un adversaire' : 'Place libre')),
      h('fieldset', {}, h('legend', {}, 'Gemmes spéciales'), optBoxes({ ...r.opts }, !host, opts => send('options', { opts }))),
      host ? h('button', { class: 'btn primary big', disabled: !enough, onclick: () => send('start') }, enough ? 'Commencer' : 'Il manque un adversaire') : h('p', {}, 'L\'hôte lance la partie.'));
  } };
}

/** Ligne du journal pour un laser. `ok` : accord avec le plan, ou `null` si la question ne se pose pas. */
function shotRow(e, b, refresh, ok = null) {
  const hover = v => { b.hoverShot = v ? e.n : null; b.render(); };
  return h('button', { class: `shot ${b.focus === e.n ? 'on' : ''}`, 'aria-pressed': b.focus === e.n, onpointerenter: ev => { if (ev.pointerType !== 'touch') hover(true); }, onpointerleave: () => hover(false), onclick: () => { b.focus = b.focus === e.n ? null : e.n; b.render(); refresh(); } },
    h('small', {}, e.n), h('b', {}, portLabel(e.in)), h('span', { class: 'arrow' }, e.out === e.in ? '↩' : '→'), h('b', {}, e.out === null ? '–' : portLabel(e.out)), swatch(e),
    ok !== null && h('span', { class: `fit ${ok ? 'yes' : 'no'}`, title: ok ? 'Concorde avec votre plan' : 'Contredit votre plan' }, ok ? '✓' : '✗'));
}
/** Étincelles à l'entrée puis à la sortie d'un laser. */
function glow(b, shot) {
  const c = shot.out === null ? '#8d7aa8' : mixInfo(shot.mix).color;
  burst(...b.portCenter(shot.in), '#ffcf70', 16, 3);
  if (shot.out !== null) setTimeout(() => { if (b.el.isConnected) burst(...b.portCenter(shot.out), c, shot.mix.includes('L') ? 46 : 28, 5); }, 420);
}

/** Réserve de gemmes et boutons d'édition pour un plateau. */
function editor(board, ids, extra = []) {
  const tray = h('div', { class: 'tray' }), tool = (t, k, f, c = '') => h('button', { class: `btn small ${c}`, title: k && `Touche ${k}`, onclick: f }, t, k && h('kbd', {}, k));
  const rot = tool('Pivoter', '⇧ ← →', () => board.rotate()), flip = tool('Retourner', '⇧ ↑ ↓', () => board.flip()), del = tool('Retirer', 'Suppr', () => board.remove()), undo = tool('Annuler', 'Ctrl Z', () => board.undo());
  const clear = tool('Vider', '', () => board.clear());
  board.opts.onRender = () => {
    const sel = board.selected, placed = sel && board.piece(sel);
    rot.disabled = flip.disabled = !sel; del.disabled = !placed; undo.disabled = !board.history.length;
    if (board.dragging && tray.childElementCount) { tray.querySelector(`[data-id=${board.dragging}]`)?.classList.add('gone'); return; }
    tray.replaceChildren(...ids.map(id => {
      const on = board.piece(id), pose = on ?? board.trayPose(id);
      return h('button', { class: `slot ${on ? 'gone' : ''} ${sel === id ? 'on' : ''}`, 'data-id': id, title: PIECES[id].hint, 'aria-label': `${PIECES[id].name}, ${on ? 'posée' : 'à poser'}`,
        onpointerdown: e => { if (e.button === 0) { if (on) { board.selected = id; board.render(); } else board.grab(id, e); } },
        onkeydown: e => { if (e.key === 'Enter') { e.preventDefault(); board.selected = id; board.render(); } } },
        gemIcon(id, pose.rot, pose.flip, 19), h('span', {}, PIECES[id].name));
    }));
  };
  board.render();
  return { tray, tools: h('div', { class: 'tools' }, h('span', { class: 'keys' }, h('kbd', {}, 'Tab'), ' choisir', h('kbd', {}, '← ↑ ↓ →'), ' déplacer'), rot, flip, del, undo, clear, extra) };
}

function placing() {
  const r = S.room, ids = pieceSet(r.opts), store = `grisou.mine/${r.id}/${r.game}`;
  const board = new Board({ editable: true, ids, label: 'Votre mine', onSound: play, onChange: () => { sessionStorage.setItem(store, JSON.stringify(board.layout)); retrace(); refresh(); },
    onPort(p) {
      const s = board.shotAt(p);
      if (s) { board.focus = board.focus === s.n ? null : s.n; board.render(); return refresh(); }
      tests.push({ n: (tests.at(-1)?.n ?? 0) + 1, port: p });
      retrace();
      const shot = board.shots.at(-1);
      board.fire(shot); play('laser', shot); glow(board, shot); refresh();
    } });
  // Tirs d'essai : calculés ici sur sa propre mine, jamais envoyés, et rejoués dès qu'une gemme bouge.
  let tests = [];
  const retrace = () => {
    const grid = buildGrid(board.layout);
    board.setShots(tests.map(t => { const { in: from, out, mix } = trace(grid, t.port); return { kind: 'shot', n: t.n, in: from, out, mix }; }));
  };
  const trials = h('div', { class: 'log' }), wipe = h('button', { class: 'btn small', onclick: () => { tests = []; board.focus = board.hoverShot = null; retrace(); refresh(); play('remove'); } }, 'Effacer');
  const all = h('label', { class: 'check' }, h('input', { type: 'checkbox', onchange: e => { board.showAll = e.target.checked; board.render(); } }), 'Tracer tous les lasers');
  const saved = r.layout ?? JSON.parse(sessionStorage.getItem(store) ?? 'null');
  if (saved) board.layout = saved; // sans setLayout : onChange a besoin des éléments créés plus bas
  const rand = h('button', { class: 'btn small', onclick: () => board.setLayout(randomLayout(ids), 'place') }, 'Au hasard');
  const ed = editor(board, ids, [rand]), note = h('p', { class: 'note' }), go = h('button', { class: 'btn primary big', onclick: () => { if (ready()) send('unready'); else send('ready', { layout: board.layout }); } });
  const ready = () => S.room.players.find(p => p.pid === S.room.me).ready;
  const refresh = () => {
    const { missing, bad } = board.status(), ok = !missing.length && !bad.size, on = ready();
    board.opts.editable = !on; board.el.classList.toggle('editable', !on); ed.tray.inert = ed.tools.inert = on;
    go.disabled = !ok && !on; go.textContent = on ? 'Modifier ma mine' : 'Ma mine est prête';
    note.textContent = on ? 'Mine scellée. Votre adversaire termine la sienne.' : bad.size ? 'Les gemmes en orange se chevauchent ou se touchent par une face.' : missing.length ? `Encore ${plural(missing.length, 'gemme')} à cacher. Glissez-les sur la grille, cliquez pour les pivoter.` : 'Tout est en place. Seul le serveur verra cette grille.';
    note.classList.toggle('bad', bad.size > 0);
    wipe.disabled = !tests.length;
    trials.replaceChildren(...board.shots.length ? [...board.shots].reverse().map(e => shotRow(e, board, refresh)) : [h('p', { class: 'empty' }, 'Cliquez un port autour de la grille pour voir comment un laser traverse votre mine. Votre adversaire n\'en saura rien.')]);
  };
  const top = shell('placing', h('section', { class: 'plate side' }, h('h2', {}, 'Cachez vos gemmes'), note, ed.tray, go), h('section', { class: 'table' }, board.el, ed.tools),
    h('div', { class: 'right' }, h('section', { class: 'plate logs' }, h('div', { class: 'row between' }, h('h2', {}, 'Tirs d\'essai'), wipe), all, trials), chat.el));
  return { board, update() { top(); refresh(); } };
}

function hunt() {
  const r0 = S.room, duel = r0.mode === 'duel', ids = pieceSet(r0.opts), store = `grisou.plan/${r0.id}/${r0.game}`;
  const myTurn = () => S.room.phase === 'playing' && S.room.turn === S.room.me;
  const save = () => sessionStorage.setItem(store, JSON.stringify({ layout: board.layout, marks: [...board.marks.keys()] }));
  const board = new Board({
    editable: true, ids, marks: true, label: 'Plan de la mine à percer', onSound: play, onChange: () => { save(); refresh(); },
    onPort(p) {
      const s = board.shotAt(p);
      if (s) { board.focus = board.focus === s.n ? null : s.n; board.render(); refresh(); return; }
      if (S.room.phase === 'over') return;
      if (!myTurn()) { toast('Patience, ce n\'est pas votre tour.'); return; }
      send('fire', { port: p });
    },
    onProbe(x, y) { if (!myTurn()) return toast('Patience, ce n\'est pas votre tour.'); board.probing = false; board.render(); send('probe', { x, y }); },
  });
  const saved = JSON.parse(sessionStorage.getItem(store) ?? 'null');
  if (saved) { board.layout = saved.layout; board.marks = new Map(saved.marks.map(k => [k, true])); }
  const mine = duel ? new Board({ label: 'Votre mine', onPort: p => { const s = mine.shotAt(p); if (s) { mine.focus = s.n; mine.render(); refresh(); } } }) : null;

  const ed = editor(board, ids), banner = h('div', { class: 'banner', role: 'status' });
  const probeBtn = h('button', { class: 'btn', onclick: () => { board.probing = !board.probing; board.render(); refresh(); play('click'); } });
  const guess = h('button', { class: 'btn primary', onclick: () => {
    const wrong = S.room.log.filter(e => e.kind === 'shot' && !board.agrees(e)).length;
    if (wrong && !guess.dataset.sure) { guess.dataset.sure = 1; refresh(); setTimeout(() => { delete guess.dataset.sure; refresh(); }, 3500); return; }
    delete guess.dataset.sure; send('guess', { layout: board.layout });
  } });
  const all = h('label', { class: 'check' }, h('input', { type: 'checkbox', onchange: e => { board.showAll = e.target.checked; board.render(); } }), 'Tracer tous les lasers');
  const again = h('button', { class: 'btn primary', onclick: () => send('again') }, 'Nouvelle partie');
  const view = h('button', { class: 'btn', onclick: () => { board.truth = board.truth ? null : S.room.reveal; board.render(); refresh(); } });
  const actions = h('div', { class: 'row actions' });
  const log = h('div', { class: 'log' }), inlog = h('div', { class: 'log' }), count = h('span', { class: 'count' });

  const entry = (e, b, mineSide) => {
    if (e.kind === 'guess') return h('div', { class: `shot flat ${e.ok ? 'good' : 'wrong'}` }, h('small', {}, e.n), e.ok ? 'Plan exact' : 'Plan faux');
    if (e.kind === 'probe') return h('div', { class: 'shot flat' }, h('small', {}, e.n), `Case ${e.x + 1}, ${e.y + 1}`, h('span', { class: 'swatch', style: `--c:${e.found === 'vide' ? '#a7b0ad' : e.found === 'obsidienne' ? '#8d7aa8' : e.found === 'quartz' ? GEM_COLORS.quartz : e.found === 'L' ? GEM_COLORS.lune : mixInfo(e.found).color}` }, { vide: 'vide', R: 'rubis', V: 'émeraude', B: 'saphir', L: 'pierre de lune' }[e.found] ?? e.found));
    return shotRow(e, b, refresh, mineSide ? null : b.agrees(e));
  };
  const refresh = () => {
    const r = S.room, { missing, bad } = board.status(), over = r.phase === 'over', shots = r.log.filter(e => e.kind === 'shot'), fit = shots.filter(e => board.agrees(e)).length;
    const turnName = r.players.find(p => p.pid === r.turn)?.name;
    banner.className = `banner ${over ? 'over' : myTurn() ? 'mine' : ''}`;
    if (over) {
      const won = r.result.winners.includes(r.me), draw = r.result.winners.length > 1;
      banner.replaceChildren(h('b', {}, r.result.reason === 'forfait' ? 'Victoire par abandon' : won ? (draw ? 'Égalité, filon partagé' : 'Filon percé, victoire !') : 'La galerie s\'effondre, défaite'), h('span', {}, board.truth ? 'Voici la vraie mine et le trajet de vos lasers.' : 'Voici votre plan.'));
      view.textContent = board.truth ? 'Revoir mon plan' : 'Voir la vraie mine';
      actions.replaceChildren(...r.reveal ? [view, again] : [again]);
    } else {
      banner.replaceChildren(h('b', {}, myTurn() ? (r.lastRound ? 'Dernière chance !' : 'À vous') : `Au tour de ${turnName}`), h('span', {}, board.probing ? 'Choisissez la case à sonder.' : myTurn() ? (r.lastRound ? 'Un plan exact vient d\'être trouvé. Proposez le vôtre.' : 'Cliquez un port pour tirer, sondez une case ou proposez votre plan.') : 'Profitez-en pour affiner votre plan.'));
      probeBtn.textContent = board.probing ? 'Annuler la sonde' : 'Sonder une case'; probeBtn.disabled = !myTurn(); probeBtn.classList.toggle('on', board.probing);
      guess.disabled = !myTurn() || missing.length > 0 || bad.size > 0;
      guess.textContent = guess.dataset.sure ? 'Des tirs le contredisent. Proposer ?' : missing.length ? `Proposer (${plural(missing.length, 'gemme')} à poser)` : bad.size ? 'Proposer (gemmes en conflit)' : 'Proposer ce plan';
      if (guess.parentNode !== actions) actions.replaceChildren(probeBtn, guess);
    }
    ed.tray.inert = ed.tools.inert = over; board.opts.editable = !over;
    count.textContent = shots.length ? `${fit}/${shots.length} concordent` : '';
    log.replaceChildren(...r.log.length ? [...r.log].reverse().map(e => entry(e, board)) : [h('p', { class: 'empty' }, 'Vos lasers s\'inscriront ici, avec leur entrée, leur sortie et leur couleur.')]);
    if (mine) inlog.replaceChildren(...r.incoming.length ? [...r.incoming].reverse().map(e => entry(e, mine, true)) : [h('p', { class: 'empty' }, 'Votre mine est encore intacte.')]);
  };

  const left = duel ? h('section', { class: 'plate mine', 'data-pane': 'mine' }, h('h2', {}, 'Votre mine'), mine.el, h('h3', {}, 'Tirs adverses'), inlog)
    : h('section', { class: 'plate mine', 'data-pane': 'mine' }, h('h2', {}, 'Mélanges'), legend());
  const main = h('section', { class: 'table', 'data-pane': 'plan' }, banner, board.el, ed.tray, ed.tools, actions);
  const logs = h('section', { class: 'plate logs', 'data-pane': 'log' }, h('div', { class: 'row between' }, h('h2', {}, 'Vos lasers'), count), all, log, duel && h('details', {}, h('summary', {}, 'Mélanges de couleurs'), legend()));
  const tabs = h('nav', { class: 'tabs' }, [['plan', 'Plan'], ['log', 'Lasers'], ['mine', duel ? 'Ma mine' : 'Mélanges'], ['chat', 'Discussion']].map(([k, t]) => h('button', { 'data-tab': k, class: k === 'plan' ? 'on' : '', onclick: e => {
    stage.dataset.tab = k; for (const b of tabs.children) b.classList.toggle('on', b === e.target); e.target.classList.remove('new');
  } }, t)));
  const top = shell('hunt', left, main, h('div', { class: 'right' }, logs, chat.el), tabs), stage = app.querySelector('.stage');
  stage.dataset.tab = 'plan';

  return { board, update(before, ev) {
    const r = S.room, sameGame = before?.game === r.game && before.id === r.id;
    top();
    if (r.phase === 'over' && before?.phase !== 'over') { board.truth = r.reveal; board.probing = false; board.selected = null; board.opts.editable = false; }
    board.setShots(r.log);
    if (mine) { mine.layout = r.layout ?? []; mine.setShots(r.incoming); }
    if (ev?.kind === 'mine') {
      const e = ev.entry;
      if (e.kind === 'shot') { board.fire(e); play('laser', e); glow(board, e); shake(board.el); }
      if (e.kind === 'probe') { play('probe'); burst(...board.cellCenter(e.x, e.y), '#ffcf70', 30, 3); }
      if (e.kind === 'guess' && !e.ok) { play('wrong'); shake(app, true); toast('Ce plan n\'est pas le bon. Les déductions continuent.', 'bad'); }
      if (e.kind === 'guess' && e.ok && r.phase !== 'over') { play('win'); toast('Plan exact ! La manche se termine.', 'good'); }
    } else if (ev?.kind === 'incoming') {
      const e = ev.entry;
      if (e.kind === 'shot') { mine.fire(e); play('laser', e); glow(mine, e); }
      if (e.kind === 'probe') { play('alarm'); burst(...mine.cellCenter(e.x, e.y), '#ffcf70', 20, 3); toast('Une case de votre mine vient d\'être sondée.'); }
      if (e.kind === 'guess' && !e.ok) toast('Votre adversaire a proposé un plan faux.', 'good');
    } else if (ev?.kind === 'other') toast(`${ev.who} ${ev.what === 'shot' ? 'tire un laser' : ev.what === 'probe' ? 'sonde une case' : ev.ok ? 'a trouvé la mine !' : 'propose un plan faux'}.`);
    if (r.phase === 'over' && sameGame && before.phase !== 'over') {
      const won = r.result.winners.includes(r.me);
      setTimeout(() => { if (won) { play('win'); jackpot(Object.values(GEM_COLORS).slice(0, 5)); } else { play('lose'); shake(app, true); } }, ev?.entry?.kind === 'shot' ? 1100 : 200);
    } else if (myTurn() && before?.turn !== r.turn) setTimeout(() => play('yourTurn'), ev ? 1100 : 100);
    document.title = myTurn() ? '● À vous, Grisou' : 'Grisou';
    refresh();
  } };
}

// ---------- Démarrage ----------
addEventListener('keydown', e => {
  if (e.target.closest?.('input:not([type=checkbox]), textarea, dialog')) return;
  S.ui?.board?.key(e);
});
for (const t of ['pointerdown', 'keydown']) addEventListener(t, audio.unlock, { once: true, capture: true });
home(); connect();
