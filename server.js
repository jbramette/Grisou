// Serveur de Grisou : seul détenteur des mines, il arbitre chaque laser.
// Règle d'or : rien ne part vers un client sans passer par viewFor().
import http from 'node:http';
import { readFile } from 'node:fs/promises';
import { randomBytes, randomInt, scrypt, timingSafeEqual } from 'node:crypto';
import { promisify } from 'node:util';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { WebSocketServer } from 'ws';
import { PORTS, SIZE, pieceSet, parseLayout, buildGrid, trace, probe, sameMine, randomLayout } from './public/js/engine.js';

const scryptAsync = promisify(scrypt);
const PUBLIC = path.join(path.dirname(fileURLToPath(import.meta.url)), 'public');
const MIME = { '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.woff2': 'font/woff2', '.svg': 'image/svg+xml', '.txt': 'text/plain; charset=utf-8' };
const GRACE_MS = Number(process.env.GRACE_MS ?? 120_000); // délai de reconnexion avant forfait
const MODES = { duel: { min: 2, max: 2 }, ruee: { min: 1, max: 6 } };

const server = http.createServer(async (req, res) => {
  const headers = {
    'Content-Security-Policy': "default-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; connect-src 'self' ws: wss:; frame-ancestors 'none'",
    'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'no-referrer', 'Cache-Control': 'no-cache',
  };
  try {
    let url = decodeURIComponent(new URL(req.url, 'http://x').pathname);
    if (url === '/') url = '/index.html';
    const file = path.normalize(path.join(PUBLIC, url));
    const type = MIME[path.extname(file)];
    if (!file.startsWith(PUBLIC + path.sep) || !type) throw 0;
    const body = await readFile(file);
    res.writeHead(200, { ...headers, 'Content-Type': type }).end(body);
  } catch { res.writeHead(404, headers).end('Introuvable'); }
});

const wss = new WebSocketServer({ server, maxPayload: 8 * 1024 });
const sessions = new Map(); // jeton -> session
const rooms = new Map();

const id = n => randomBytes(n).toString('base64url');
const text = (v, max) => typeof v === 'string' ? v.replace(/[\p{Cc}\u202a-\u202e\u2066-\u2069]/gu, ' ').trim().slice(0, max) : '';
const send = (s, msg) => { if (s?.ws?.readyState === 1) s.ws.send(JSON.stringify(msg)); };
const fail = (s, message) => send(s, { t: 'error', message });

// ---------- Vues ----------
const lobbyList = () => [...rooms.values()].map(r => ({
  id: r.id, name: r.name, mode: r.mode, locked: !!r.pass, opts: r.opts, phase: r.phase,
  count: r.players.length, max: MODES[r.mode].max,
}));

function broadcastLobby() {
  const msg = { t: 'lobby', rooms: lobbyList() };
  for (const s of sessions.values()) if (!s.room) send(s, msg);
}

/** Tout ce qu'un joueur a le droit de savoir. La mine visée n'apparaît qu'à la fin. */
function viewFor(r, me) {
  const over = r.phase === 'over', target = targetOf(r, me);
  return {
    id: r.id, game: r.game, name: r.name, mode: r.mode, opts: r.opts, phase: r.phase, locked: !!r.pass, max: MODES[r.mode].max, min: MODES[r.mode].min,
    host: r.players[0].s.pid, me: me.s.pid, turn: r.phase === 'playing' ? r.players[r.turn]?.s.pid : null,
    lastRound: r.lastRound, result: over ? r.result : null, chat: r.chat,
    players: r.players.map(p => ({
      pid: p.s.pid, name: p.s.name, online: !!p.s.ws, ready: p.ready, solved: p.solved,
      shots: p.log.filter(e => e.kind === 'shot').length, actions: p.log.length,
    })),
    layout: me.layout, log: me.log,
    incoming: r.mode === 'duel' && r.players.length === 2 ? other(r, me).log : [],
    reveal: over && target ? target : null,
  };
}
const other = (r, p) => r.players.find(q => q !== p);
const targetOf = (r, p) => r.mode === 'ruee' ? r.mine : (other(r, p)?.layout ?? r.forfeitMine);

function sync(r, event) { for (const p of r.players) send(p.s, { t: 'room', room: viewFor(r, p), event: event?.(p) ?? null }); }

function say(r, from, body) {
  const m = { from: from?.s.pid ?? null, name: from?.s.name ?? null, text: body, at: Date.now() };
  r.chat.push(m);
  if (r.chat.length > 100) r.chat.shift();
  for (const p of r.players) send(p.s, { t: 'chat', message: m });
}

// ---------- Déroulement ----------
function begin(r) {
  r.game++;
  for (const p of r.players) Object.assign(p, { layout: null, ready: false, solved: false, log: [] });
  Object.assign(r, { result: null, lastRound: false, forfeitMine: null, mine: null });
  if (r.mode === 'ruee') { r.mine = randomLayout(pieceSet(r.opts), n => randomInt(n)); play(r); } else r.phase = 'placing';
}
function play(r) {
  r.phase = 'playing';
  r.first = r.turn = randomInt(r.players.length);
}
function finish(r, reason) {
  const winners = r.players.filter(p => p.solved).map(p => p.s.pid);
  r.phase = 'over';
  r.result = { winners: reason === 'forfait' ? r.players.map(p => p.s.pid) : winners, reason };
}
/** Chacun joue autant de tours : on va au bout de la manche avant de conclure. */
function nextTurn(r) {
  if (r.players.some(p => p.solved)) r.lastRound = true;
  r.turn = (r.turn + 1) % r.players.length;
  if (r.turn === r.first && r.lastRound) finish(r, 'trouvée');
}

function removePlayer(r, p) {
  const i = r.players.indexOf(p);
  if (i < 0) return;
  r.players.splice(i, 1);
  p.s.room = null;
  if (!r.players.length) { rooms.delete(r.id); return broadcastLobby(); }
  if (r.phase === 'playing') {
    if (r.mode === 'duel') { r.forfeitMine = p.layout; finish(r, 'forfait'); }
    else {
      const n = r.players.length, wasLast = i === (r.first + n) % (n + 1);
      if (i < r.first) r.first--;
      r.first %= n;
      const wasTurn = i === r.turn;
      if (i < r.turn) r.turn--;
      r.turn %= n;
      if (wasTurn && wasLast && r.lastRound) finish(r, 'trouvée');
    }
  } else if (r.phase === 'placing') {
    r.phase = 'waiting';
    for (const q of r.players) Object.assign(q, { ready: false, layout: null });
  }
  say(r, null, `${p.s.name} a quitté la galerie.`);
  sync(r); broadcastLobby();
}

const playerOf = s => s.room?.players.find(p => p.s === s);
function enter(r, s) {
  r.players.push({ s, layout: null, ready: false, solved: false, log: [] });
  s.room = r;
  say(r, null, `${s.name} descend dans la galerie.`);
  sync(r); broadcastLobby();
}
const cleanOpts = o => ({ quartz: o?.quartz === true, obsidienne: o?.obsidienne === true });
/** Le joueur dont c'est le tour, ou rien. */
function active(s) {
  const r = s.room, p = playerOf(s);
  if (!r || r.phase !== 'playing') return null;
  if (r.players[r.turn] !== p) { fail(s, 'Ce n\'est pas votre tour.'); return null; }
  return { r, p };
}
function act(r, p, entry) {
  p.log.push({ n: p.log.length + 1, ...entry });
  const last = p.log.at(-1);
  nextTurn(r);
  sync(r, q => q === p ? { kind: 'mine', entry: last }
    : r.mode === 'duel' ? { kind: 'incoming', entry: last }
    : { kind: 'other', who: p.s.name, what: last.kind, ok: last.kind === 'guess' ? last.ok : undefined });
  if (r.phase === 'over') broadcastLobby();
}

const handlers = {
  name(s, m) { const n = text(m.name, 18); if (n && !s.room) { s.name = n; send(s, { t: 'you', name: n }); } },

  async create(s, m) {
    if (s.room || s.busy) return;
    if (rooms.size >= 500) return fail(s, 'Toutes les galeries sont occupées, réessayez plus tard.');
    const password = typeof m.password === 'string' ? m.password.slice(0, 64) : '';
    let pass = null;
    if (password) {
      s.busy = true;
      const salt = randomBytes(16);
      try { pass = { salt, hash: await scryptAsync(password, salt, 32) }; } finally { s.busy = false; }
      if (!s.ws) return;
    }
    const r = {
      id: id(6), name: text(m.name, 32) || `Galerie de ${s.name}`, mode: Object.hasOwn(MODES, m.mode) ? m.mode : 'duel', opts: cleanOpts(m.opts),
      pass, tries: [], players: [], phase: 'waiting', chat: [], game: 0, turn: 0, first: 0, lastRound: false, result: null, mine: null, forfeitMine: null,
    };
    rooms.set(r.id, r);
    enter(r, s);
  },

  async join(s, m) {
    if (s.room || s.busy) return;
    const r = rooms.get(m.id);
    if (!r) return fail(s, 'Cette galerie n\'existe plus.');
    if (r.pass) {
      if (typeof m.password !== 'string' || !m.password) return send(s, { t: 'needPassword', id: r.id, name: r.name });
      const now = Date.now();
      r.tries = r.tries.filter(t => now - t < 60_000);
      if (r.tries.length >= 10) return fail(s, 'Trop d\'essais sur cette galerie. Patientez une minute.');
      r.tries.push(now);
      s.busy = true;
      let hash;
      try { hash = await scryptAsync(m.password.slice(0, 64), r.pass.salt, 32); } finally { s.busy = false; }
      if (!timingSafeEqual(hash, r.pass.hash)) return send(s, { t: 'needPassword', id: r.id, name: r.name, wrong: true });
      r.tries.pop();
      if (!s.ws || s.room || !rooms.has(r.id)) return;
    }
    if (r.players.length >= MODES[r.mode].max) return fail(s, 'Cette galerie est complète.');
    if (r.phase !== 'waiting' && r.phase !== 'over') return fail(s, 'La partie a déjà commencé.');
    if (r.phase === 'over') r.phase = 'waiting';
    enter(r, s);
  },

  leave(s) { const r = s.room; if (r) { removePlayer(r, playerOf(s)); send(s, { t: 'left' }); send(s, { t: 'lobby', rooms: lobbyList() }); } },

  options(s, m) {
    const r = s.room;
    if (!r || r.phase !== 'waiting' || r.players[0].s !== s) return;
    r.opts = cleanOpts(m.opts);
    sync(r); broadcastLobby();
  },

  start(s) {
    const r = s.room;
    if (!r || r.phase !== 'waiting' || r.players[0].s !== s) return;
    if (r.players.length < MODES[r.mode].min) return fail(s, 'Il manque un adversaire.');
    begin(r); sync(r); broadcastLobby();
  },

  ready(s, m) {
    const r = s.room, p = playerOf(s);
    if (!r || r.phase !== 'placing' || p.ready) return;
    const layout = parseLayout(m.layout, pieceSet(r.opts));
    if (!layout) return fail(s, 'Cette mine n\'est pas valide.');
    p.layout = layout; p.ready = true;
    if (r.players.every(q => q.ready)) play(r);
    sync(r);
  },

  unready(s) { const r = s.room, p = playerOf(s); if (r?.phase === 'placing' && p.ready) { p.ready = false; sync(r); } },

  fire(s, m) {
    if (!Number.isInteger(m.port) || m.port < 0 || m.port >= PORTS) return;
    const a = active(s); if (!a) return;
    const res = trace(buildGrid(targetOf(a.r, a.p)), m.port);
    act(a.r, a.p, { kind: 'shot', in: res.in, out: res.out, mix: res.mix }); // jamais le trajet
  },

  probe(s, m) {
    if (![m.x, m.y].every(v => Number.isInteger(v) && v >= 0 && v < SIZE)) return;
    const a = active(s); if (!a) return;
    act(a.r, a.p, { kind: 'probe', x: m.x, y: m.y, found: probe(buildGrid(targetOf(a.r, a.p)), m.x, m.y) });
  },

  guess(s, m) {
    const a = active(s); if (!a) return;
    const layout = parseLayout(m.layout, pieceSet(a.r.opts));
    if (!layout) return fail(s, 'Placez toutes les gemmes sans conflit avant de proposer.');
    const ok = sameMine(layout, targetOf(a.r, a.p));
    a.p.solved = ok;
    act(a.r, a.p, { kind: 'guess', ok });
  },

  chat(s, m) { const body = text(m.text, 300); if (s.room && body) say(s.room, playerOf(s), body); },

  again(s) { const r = s.room; if (r?.phase === 'over') { r.phase = 'waiting'; sync(r); broadcastLobby(); } },
};

// ---------- Connexions ----------
function hello(ws, m) {
  let s = typeof m.token === 'string' ? sessions.get(m.token) : null;
  if (s?.ws && !m.resume) s = null; // jeton déjà utilisé par un autre onglet
  if (s) { clearTimeout(s.timer); if (s.ws) { const old = s.ws; s.ws = null; old.close(4001, 'remplacé'); } }
  else {
    s = { token: id(24), pid: id(6), name: 'Mineur ' + (randomInt(900) + 100), room: null };
    sessions.set(s.token, s);
  }
  s.ws = ws;
  const n = text(m.name, 18);
  if (n && !s.room) s.name = n;
  send(s, { t: 'session', token: s.token, pid: s.pid, name: s.name });
  if (s.room) sync(s.room); else send(s, { t: 'lobby', rooms: lobbyList() });
  return s;
}

wss.on('connection', ws => {
  let s = null, budget = 30, last = Date.now();
  ws.alive = true;
  ws.on('pong', () => { ws.alive = true; });
  ws.on('error', () => {});
  ws.on('message', async raw => {
    const now = Date.now();
    budget = Math.min(30, budget + (now - last) / 100); last = now; // 10 messages/s en régime continu
    if (--budget < 0) return ws.close(4008, 'trop de messages');
    let m;
    try { m = JSON.parse(raw); } catch { return; }
    if (!m || typeof m !== 'object') return;
    if (!s) { if (m.t === 'hello') s = hello(ws, m); return; }
    if (s.ws !== ws || !Object.hasOwn(handlers, m.t)) return;
    try { await handlers[m.t](s, m); } catch (e) { console.error(e); fail(s, 'Erreur du serveur.'); }
  });
  ws.on('close', () => {
    if (!s || s.ws !== ws) return;
    s.ws = null;
    if (s.room) sync(s.room);
    s.timer = setTimeout(() => {
      if (s.room) removePlayer(s.room, playerOf(s));
      sessions.delete(s.token);
    }, GRACE_MS);
    s.timer.unref();
  });
});

setInterval(() => {
  for (const ws of wss.clients) { if (!ws.alive) { ws.terminate(); continue; } ws.alive = false; ws.ping(); }
}, 25_000).unref();

const port = Number(process.env.PORT ?? 3000);
server.listen(port, () => console.log(`Grisou écoute sur http://localhost:${server.address().port}`));
