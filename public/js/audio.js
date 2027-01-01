// Tous les sons sont synthétisés : aucun fichier, aucune musique existante.
const store = JSON.parse(localStorage.getItem('grisou.son') ?? '{"on":true,"amb":true}');
let ctx, master, wet, amb, timers = [];
const rnd = (a, b) => a + Math.random() * (b - a);
export const sound = store;
const save = () => localStorage.setItem('grisou.son', JSON.stringify(store));

/** À appeler depuis un geste : les navigateurs bloquent le son avant. */
export function unlock() {
  if (!ctx) {
    ctx = new AudioContext();
    master = ctx.createGain(); master.gain.value = store.on ? .7 : 0; master.connect(ctx.destination);
    const len = ctx.sampleRate * 2.6, ir = ctx.createBuffer(2, len, ctx.sampleRate);
    for (let c = 0; c < 2; c++) { const d = ir.getChannelData(c); for (let i = 0; i < len; i++) d[i] = (Math.random() * 2 - 1) * (1 - i / len) ** 3.2; }
    const conv = ctx.createConvolver(); conv.buffer = ir; wet = ctx.createGain(); wet.gain.value = .5; wet.connect(conv).connect(master);
    if (store.amb) startAmbience();
  }
  if (ctx.state === 'suspended') ctx.resume();
}
export function toggleSound() { store.on = !store.on; save(); unlock(); master.gain.setTargetAtTime(store.on ? .7 : 0, ctx.currentTime, .05); }
export function toggleAmbience() { store.amb = !store.amb; save(); unlock(); if (store.amb) startAmbience(); else stopAmbience(); }

function tone(f, { at = 0, dur = .2, type = 'sine', vol = .2, to, attack = .005, reverb = .4, out = master } = {}) {
  const t = ctx.currentTime + at, o = ctx.createOscillator(), g = ctx.createGain();
  o.type = type; o.frequency.setValueAtTime(f, t); if (to) o.frequency.exponentialRampToValueAtTime(to, t + dur);
  g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(vol, t + attack); g.gain.exponentialRampToValueAtTime(.0001, t + dur);
  o.connect(g).connect(out);
  if (reverb) { const s = ctx.createGain(); s.gain.value = reverb; g.connect(s).connect(wet); }
  o.start(t); o.stop(t + dur + .05);
}
let noiseBuf;
function noise({ at = 0, dur = .2, vol = .2, freq = 1000, q = 1, to, type = 'bandpass', reverb = .4 } = {}) {
  noiseBuf ??= (() => { const b = ctx.createBuffer(1, ctx.sampleRate * 2, ctx.sampleRate), d = b.getChannelData(0); for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1; return b; })();
  const t = ctx.currentTime + at, s = ctx.createBufferSource(), f = ctx.createBiquadFilter(), g = ctx.createGain();
  s.buffer = noiseBuf; s.loop = true; f.type = type; f.frequency.setValueAtTime(freq, t); f.Q.value = q; if (to) f.frequency.exponentialRampToValueAtTime(to, t + dur);
  g.gain.setValueAtTime(vol, t); g.gain.exponentialRampToValueAtTime(.0001, t + dur);
  s.connect(f).connect(g).connect(master);
  if (reverb) { const w = ctx.createGain(); w.gain.value = reverb; g.connect(w).connect(wet); }
  s.start(t, Math.random()); s.stop(t + dur + .05);
}

const NOTE = { R: 220, V: 277.2, B: 329.6, L: 880 };
const SFX = {
  pick: () => tone(520, { dur: .07, vol: .08, type: 'triangle' }),
  place: () => { noise({ dur: .09, freq: 700, vol: .35 }); tone(150, { to: 70, dur: .12, vol: .3 }); tone(1900, { dur: .25, vol: .03 }); },
  turn: () => { noise({ dur: .05, freq: 2200, vol: .15, q: 3 }); tone(700, { to: 900, dur: .06, vol: .05 }); },
  remove: () => noise({ dur: .22, freq: 900, to: 200, vol: .22 }),
  mark: () => noise({ dur: .06, freq: 3200, vol: .12, q: 2 }),
  error: () => { tone(140, { dur: .16, type: 'square', vol: .07 }); tone(104, { at: .1, dur: .2, type: 'square', vol: .07 }); },
  click: () => noise({ dur: .03, freq: 1600, vol: .12 }),
  laser: (shot = {}) => {
    tone(90, { to: 1400, dur: .22, type: 'sawtooth', vol: .07 }); noise({ dur: .3, freq: 500, to: 5000, vol: .13 });
    if (shot.out === null) { tone(400, { at: .35, to: 35, dur: .9, type: 'sawtooth', vol: .12 }); noise({ at: .45, dur: .8, freq: 300, to: 60, vol: .3 }); return; }
    const l = [...(shot.mix ?? '')];
    if (!l.length) tone(440, { at: .4, dur: .5, vol: .08, type: 'triangle' });
    l.forEach((c, i) => c === 'L' ? [0, 1, 2, 3].forEach(k => tone(NOTE.L * [1, 1.5, 2, 2.5][k], { at: .5 + k * .07, dur: .5, vol: .05, reverb: 1 })) : tone(NOTE[c] * 2, { at: .4 + i * .09, dur: .8, vol: .12, type: 'triangle', reverb: .9 }));
  },
  probe: () => { tone(820, { dur: .6, vol: .12, reverb: 1 }); tone(820, { at: .35, dur: .5, vol: .04, reverb: 1 }); },
  alarm: () => { tone(160, { dur: .5, type: 'triangle', vol: .12 }); noise({ dur: .5, freq: 160, vol: .25 }); },
  yourTurn: () => { tone(587, { dur: .9, vol: .13, reverb: .9 }); tone(880, { at: .14, dur: 1, vol: .1, reverb: .9 }); },
  chat: () => { tone(990, { dur: .09, vol: .07 }); tone(1320, { at: .07, dur: .12, vol: .06 }); },
  wrong: () => { noise({ dur: 1.1, freq: 400, to: 80, vol: .5 }); tone(80, { to: 38, dur: .9, vol: .3 }); },
  win: () => [0, 4, 7, 12, 16, 19].forEach((n, i) => tone(293.7 * 2 ** (n / 12), { at: i * .11, dur: 1.5, vol: .13, type: 'triangle', reverb: 1 })),
  lose: () => { [0, -3, -7, -12].forEach((n, i) => tone(220 * 2 ** (n / 12), { at: i * .24, dur: 1.1, vol: .13, type: 'triangle', reverb: 1 })); noise({ dur: 2.4, freq: 250, to: 50, vol: .5 }); },
};
export function play(name, arg) { if (ctx && store.on) SFX[name]?.(arg); }

// ---------- Ambiance : souffle de galerie, gouttes, pioches lointaines, notes éparses ----------
function startAmbience() {
  if (amb) return;
  amb = ctx.createGain(); amb.gain.value = 0; amb.gain.linearRampToValueAtTime(1, ctx.currentTime + 4); amb.connect(master);
  const nodes = [55, 55.4, 82.5].map((f, i) => { const o = ctx.createOscillator(), g = ctx.createGain(); o.frequency.value = f; g.gain.value = [.07, .07, .025][i]; o.connect(g).connect(amb); o.start(); return o; });
  const lfo = ctx.createOscillator(), lg = ctx.createGain(); lfo.frequency.value = .06; lg.gain.value = .25; lfo.connect(lg).connect(amb.gain); lfo.start();
  amb.stop = () => [...nodes, lfo].forEach(n => n.stop());
  const loop = (fn, a, b) => { const go = () => { if (store.on && !document.hidden) fn(); timers[i] = setTimeout(go, rnd(a, b)); }; const i = timers.push(setTimeout(go, rnd(a, b))) - 1; };
  loop(() => { const f = rnd(900, 1900); tone(f, { to: f * 1.5, dur: .09, vol: rnd(.02, .05), reverb: 1 }); }, 1800, 6500);
  loop(() => { const n = 2 + Math.floor(rnd(0, 3)); for (let i = 0; i < n; i++) { noise({ at: i * .62, dur: .05, freq: 2600, q: 8, vol: .07, reverb: 1 }); tone(1250, { at: i * .62, dur: .12, vol: .008, reverb: 1 }); } }, 11000, 26000);
  loop(() => { const s = [0, 2, 3, 7, 10]; for (let i = 0; i < 3; i++) tone(146.8 * 2 ** (s[Math.floor(rnd(0, 5))] / 12 + Math.floor(rnd(0, 2))), { at: i * rnd(.5, .9), dur: 3, attack: .04, vol: .035, type: 'triangle', reverb: 1 }); }, 5000, 11000);
}
function stopAmbience() {
  timers.forEach(clearTimeout); timers = [];
  const a = amb; amb = null; if (!a) return;
  a.gain.cancelScheduledValues(ctx.currentTime); a.gain.setTargetAtTime(0, ctx.currentTime, .3); setTimeout(() => { a.stop(); a.disconnect(); }, 1500);
}
