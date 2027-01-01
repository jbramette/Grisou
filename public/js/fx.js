// Décor (strates de roche), lampe frontale, poussière et éclats.
const calm = matchMedia('(prefers-reduced-motion: reduce)');
const canvas = document.getElementById('fx'), g = canvas.getContext('2d');
let parts = [], dust = [], W, H, raf = 0;

function resize() {
  W = canvas.width = innerWidth; H = canvas.height = innerHeight;
  dust = Array.from({ length: Math.min(46, W / 28) }, () => ({ x: Math.random() * W, y: Math.random() * H, r: .5 + Math.random() * 1.5, vx: (Math.random() - .5) * .16, vy: -.04 - Math.random() * .14, p: Math.random() * 6 }));
  strata();
}
/** Coupe géologique peinte une seule fois, puis utilisée en fond. */
function strata() {
  const c = document.createElement('canvas'), w = c.width = 1200, h = c.height = 800, k = c.getContext('2d');
  const bands = ['#2b3a3a', '#23302f', '#3a3227', '#1e2a2b', '#2f2a22', '#18211f', '#26221f', '#131a1a'];
  bands.forEach((col, i) => {
    k.fillStyle = col; k.beginPath(); k.moveTo(0, h);
    for (let x = 0; x <= w; x += 12) k.lineTo(x, i * 104 - 20 + Math.sin(x / 190 + i * 1.7) * 26 + Math.sin(x / 47 + i * 4) * 6 + Math.random() * 4);
    k.lineTo(w, h); k.fill();
  });
  for (let i = 0; i < 9000; i++) { k.fillStyle = Math.random() > .5 ? 'rgba(255,240,210,.045)' : 'rgba(0,0,0,.16)'; k.fillRect(Math.random() * w, Math.random() * h, 1 + Math.random() * 3, 1 + Math.random() * 2); }
  document.body.style.setProperty('--strata', `url(${c.toDataURL('image/jpeg', .8)})`);
}
function frame(t) {
  raf = 0;
  g.clearRect(0, 0, W, H);
  for (const d of dust) {
    d.x = (d.x + d.vx + W) % W; d.y = (d.y + d.vy + H) % H;
    g.globalAlpha = .12 + .12 * Math.sin(t / 1400 + d.p); g.fillStyle = '#ffe2ad'; g.beginPath(); g.arc(d.x, d.y, d.r, 0, 7); g.fill();
  }
  parts = parts.filter(p => (p.life -= p.fade) > 0);
  g.globalCompositeOperation = 'lighter';
  for (const p of parts) {
    p.x += p.vx; p.y += p.vy; p.vy += p.grav; p.vx *= .985;
    g.globalAlpha = Math.min(1, p.life * 1.4); g.fillStyle = p.color; g.save(); g.translate(p.x, p.y); g.rotate(p.life * p.spin); g.fillRect(-p.r, -p.r / 2, p.r * 2, p.r); g.restore();
  }
  g.globalCompositeOperation = 'source-over'; g.globalAlpha = 1;
  next();
}
const next = () => { if (!raf && !calm.matches && !document.hidden) raf = requestAnimationFrame(frame); };

export function burst(x, y, color, n = 26, power = 4) {
  if (calm.matches) return;
  for (let i = 0; i < n && parts.length < 600; i++) {
    const a = Math.random() * 7, v = Math.random() * power;
    parts.push({ x, y, vx: Math.cos(a) * v, vy: Math.sin(a) * v, r: 1 + Math.random() * 2.4, color, life: 1, fade: .014 + Math.random() * .024, grav: .05, spin: (Math.random() - .5) * 18 });
  }
}
export function jackpot(colors) { for (let i = 0; i < 9; i++) setTimeout(() => burst(W * (.15 + Math.random() * .7), H * (.15 + Math.random() * .4), colors[i % colors.length], 44, 8), i * 170); }
export function shake(el = document.getElementById('app'), strong) {
  if (calm.matches) return;
  const a = strong ? 9 : 3;
  el.animate([0, 1, 2, 3, 4, 5, 6].map(i => ({ transform: i === 6 ? 'none' : `translate(${(Math.random() - .5) * 2 * a}px, ${(Math.random() - .5) * 2 * a}px)` })), { duration: strong ? 650 : 260 });
}
addEventListener('resize', resize); document.addEventListener('visibilitychange', next); calm.addEventListener('change', () => { g.clearRect(0, 0, W, H); next(); });
addEventListener('pointermove', e => { document.body.style.setProperty('--lx', e.clientX + 'px'); document.body.style.setProperty('--ly', e.clientY + 'px'); }, { passive: true });
resize(); next();
