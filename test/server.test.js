import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import WebSocket from 'ws';
import { randomLayout, pieceSet, trace, buildGrid } from '../public/js/engine.js';

let proc, url;
before(async () => {
  proc = spawn('node', ['server.js'], { env: { ...process.env, PORT: '0', GRACE_MS: '300' } });
  url = await new Promise(ok => proc.stdout.on('data', d => { const m = /http:\S+/.exec(d); if (m) ok(m[0]); }));
});
after(() => proc.kill());

async function client(name, extra = {}) {
  const ws = new WebSocket(url.replace('http', 'ws')), c = { raw: [], msgs: [], waiters: [] };
  ws.on('message', d => { c.raw.push(String(d)); const m = JSON.parse(d); c.msgs.push(m); if (m.t === 'room') c.room = m.room; c.waiters = c.waiters.filter(w => !w(m)); });
  c.ws = ws;
  c.send = (t, o = {}) => ws.send(JSON.stringify({ t, ...o }));
  c.until = f => new Promise((ok, ko) => {
    const timer = setTimeout(() => ko(new Error('délai dépassé')), 3000);
    c.waiters.push(m => f(m) && (clearTimeout(timer), ok(m), true));
  });
  c.do = (t, o, f) => { const p = c.until(f); c.send(t, o); return p; };
  await new Promise(ok => ws.on('open', ok));
  c.session = await c.do('hello', { name, ...extra }, m => m.t === 'session');
  return c;
}
const isRoom = m => m.t === 'room';

test('duel complet : mot de passe, secret des mines, dernier tour', async () => {
  const a = await client('Ada'), b = await client('Bo');
  await a.do('create', { name: 'Puits', password: 'secret', mode: 'duel', opts: { quartz: true, obsidienne: true } }, isRoom);
  const rid = a.room.id;
  assert.equal((await b.do('join', { id: rid }, m => m.t === 'needPassword')).wrong, undefined);
  assert.equal((await b.do('join', { id: rid, password: 'non' }, m => m.t === 'needPassword')).wrong, true);
  await b.do('join', { id: rid, password: 'secret' }, isRoom);
  assert.ok(![...a.raw, ...b.raw].some(r => r.includes('"pass"') || r.includes('secret')));

  await b.do('chat', { text: '<b>salut</b>' }, m => m.t === 'chat');
  await a.do('start', {}, m => m.room?.phase === 'placing');
  const ids = pieceSet(a.room.opts), la = randomLayout(ids), lb = randomLayout(ids);
  await a.do('ready', { layout: la.slice(1) }, m => m.t === 'error');
  const bKnows = b.until(m => m.room?.players.some(p => p.ready));
  a.send('ready', { layout: la }); await bKnows;
  const started = a.until(m => m.room?.phase === 'playing');
  b.send('ready', { layout: lb }); await started;

  const [first, second, lf, ls] = a.room.turn === a.session.pid ? [a, b, la, lb] : [b, a, lb, la];
  await second.do('fire', { port: 3 }, m => m.t === 'error');
  const inc = second.until(m => m.event?.kind === 'incoming');
  const shot = (await first.do('fire', { port: 3 }, m => m.event?.kind === 'mine')).event.entry;
  const truth = trace(buildGrid(ls), 3);
  assert.deepEqual([shot.out, shot.mix], [truth.out, truth.mix]);
  assert.equal('pts' in shot, false);
  await inc;
  await second.do('probe', { x: 2, y: 2 }, m => m.event?.kind === 'mine');
  await first.do('guess', { layout: ls }, m => m.event?.kind === 'mine');
  assert.equal(first.room.phase, 'playing'); assert.equal(first.room.lastRound, true);

  // Aucun message reçu jusqu'ici ne contient la mine adverse.
  for (const [c, secret] of [[first, ls], [second, lf]]) for (const m of c.msgs) {
    if (m.t !== 'room') continue;
    assert.equal(m.room.reveal, null);
    assert.ok(!JSON.stringify(m).includes(JSON.stringify(secret)));
  }
  await second.do('guess', { layout: lf }, m => m.room?.phase === 'over');
  assert.equal(second.room.result.winners.length, 2);
  assert.deepEqual(second.room.reveal, lf);
  first.ws.close(); second.ws.close();
});

test('ruée solo, reconnexion et refus d\'une position invalide', async () => {
  let c = await client('Cleo');
  await c.do('create', { mode: 'ruee' }, isRoom);
  await c.do('start', {}, m => m.room?.phase === 'playing');
  await c.do('fire', { port: 0 }, m => m.event?.kind === 'mine');
  c.ws.close();
  c = await client('Cleo', { token: c.session.token, resume: true });
  if (!c.room) await c.until(isRoom);
  assert.equal(c.room.log.length, 1);
  c.send('fire', { port: 999 }); c.send('fire', { port: '__proto__' }); c.send('__proto__'); c.send('constructor');
  await c.do('fire', { port: 1 }, m => m.event?.kind === 'mine');
  assert.equal(c.room.log.length, 2);
  assert.equal(c.room.reveal, null);
  c.ws.close();
});

test('forfait quand l\'adversaire ne revient pas', async () => {
  const a = await client('A'), b = await client('B');
  await a.do('create', { mode: 'duel' }, isRoom);
  await b.do('join', { id: a.room.id }, isRoom);
  await a.do('start', {}, m => m.room?.phase === 'placing');
  const ids = pieceSet(), go = a.until(m => m.room?.phase === 'playing');
  a.send('ready', { layout: randomLayout(ids) }); b.send('ready', { layout: randomLayout(ids) }); await go;
  const over = a.until(m => m.room?.phase === 'over');
  b.ws.close();
  assert.equal((await over).room.result.reason, 'forfait');
  a.ws.close();
});

test('pas de fuite de fichiers hors de public', async () => {
  for (const p of ['/..%2fserver.js', '/%2e%2e/package.json', '/../server.js']) assert.equal((await fetch(url + p)).status, 404);
});
