import test from 'node:test';
import assert from 'node:assert/strict';
import { PORTS, shape, pieceSet, buildGrid, conflicts, parseLayout, trace, probe, randomLayout, sameMine, portLabel } from '../public/js/engine.js';

const all = pieceSet({ quartz: true, obsidienne: true });
const p = (id, x, y, rot = 0, flip = false) => ({ id, x, y, rot, flip });
const port = l => 'NESO'.indexOf(l[0]) * 9 + +l.slice(1) - 1;
const shot = (layout, l) => { const r = trace(buildGrid(layout), port(l)); return [r.out === null ? null : portLabel(r.out), r.mix]; };

test('un laser sans obstacle ressort en face, sans teinte', () => {
  assert.deepEqual(shot([], 'N4'), ['S4', '']);
  assert.deepEqual(shot([], 'O7'), ['E7', '']);
});
test('le losange dévie à 90° sur ses quatre pans', () => {
  const m = [p('lune', 3, 3)];
  assert.deepEqual(shot(m, 'N4'), ['O4', 'L']);
  assert.deepEqual(shot(m, 'N5'), ['E4', 'L']);
  assert.deepEqual(shot(m, 'S4'), ['O5', 'L']);
  assert.deepEqual(shot(m, 'E5'), ['S5', 'L']);
});
test('une face plane renvoie le laser à son point de départ', () => {
  assert.deepEqual(shot([p('rubis', 2, 4)], 'S3'), ['S3', 'R']);
  assert.deepEqual(shot([p('rubis', 2, 4)], 'N4'), ['N4', 'R']);
});
test('les teintes se mélangent', () => {
  // N3 touche le pan du rubis, part à l'ouest, rebondit sur la base de l'éclat et revient.
  assert.deepEqual(shot([p('rubis', 2, 4), p('eclat', 0, 4, 1)], 'N3')[1], 'RL');
});
test('le quartz dévie sans teinter et l\'obsidienne avale', () => {
  assert.deepEqual(shot([p('quartz', 3, 3)], 'N4'), ['O5', '']);
  assert.deepEqual(shot([p('obsidienne', 3, 3)], 'N4'), [null, '']);
});
test('quatre rotations et deux miroirs ramènent la même forme', () => {
  for (const id of all) assert.equal(shape(id, 0).cells.length, shape(id, 3, true).cells.length);
  assert.deepEqual(shape('saphir', 1).w, 2);
});
test('placements : superposition, face collée, sortie de grille, coin autorisé', () => {
  assert.equal(conflicts([p('rubis', 0, 0), p('lune', 1, 0)]).size, 2);
  assert.equal(conflicts([p('emeraude', 0, 0), p('rubis', 0, 2, 2)]).size, 2);
  assert.equal(conflicts([p('rubis', 7, 0)]).size, 1);
  assert.equal(conflicts([p('emeraude', 0, 0), p('eclat', 2, 2)]).size, 0);
});
test('parseLayout rejette les données douteuses', () => {
  const ok = randomLayout(all);
  assert.ok(parseLayout(ok, all));
  for (const bad of [null, [], ok.slice(1), [...ok.slice(1), ok[1]], ok.map(q => ({ ...q, x: 1.5 })), ok.map(q => ({ ...q, rot: 9 }))])
    assert.equal(parseLayout(bad, all), null);
});
test('500 mines au hasard : trajets finis et réversibles', () => {
  for (let i = 0; i < 500; i++) {
    const m = randomLayout(all), g = buildGrid(m);
    assert.equal(conflicts(m).size, 0);
    assert.ok(sameMine(m, [...m].reverse()));
    for (let q = 0; q < PORTS; q++) {
      const r = trace(g, q);
      if (r.out === null) continue;
      const back = trace(g, r.out);
      assert.equal(back.out, q); assert.equal(back.mix, r.mix);
    }
  }
});
test('sonde', () => {
  const g = buildGrid([p('rubis', 0, 0), p('quartz', 4, 4)]);
  assert.equal(probe(g, 1, 0), 'R'); assert.equal(probe(g, 5, 4), 'quartz'); assert.equal(probe(g, 8, 8), 'vide');
});
