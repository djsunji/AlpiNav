/* Linien glätten: Bögen statt Knicke, keine Sackgassen, Anfang und Ende bleiben. node tests/smooth.test.js */
'use strict';
const assert = require('assert');
const L = require('../src/lib.js');
let n = 0;
const t = (name, fn) => { try { fn(); n++; console.log('ok      ' + name); } catch (e) { console.log('FEHLER  ' + name + '\n        ' + e.message); process.exitCode = 1; } };
const turns = pts => { let m = 0; for (let i = 1; i < pts.length - 1; i++) m = Math.max(m, Math.abs(L.angDiff(L.bearing(pts[i - 1], pts[i]), L.bearing(pts[i], pts[i + 1])))); return m; };
const off = (p, line) => L.nearestOnLine(L.lineOf(line), p).km;
const farthest = (pts, line) => Math.max(...pts.map(p => off(p, line)));
const KX = 111.32 * Math.cos(46.8 * Math.PI / 180), KY = 110.57;
const at = (x, y) => [8 + x / KX, 46.8 + y / KY];          // Ort in km östlich und nördlich eines Bezugspunkts

t('Ein rechter Winkel wird zum Bogen: kein Knick über 12 Grad, die Ecke um rund 280 m abgeschnitten, Anfang und Ende unverändert', () => {
  const src = [at(0, 0), at(6, 0), at(6, 6)], r = L.smoothLine(src);
  assert.deepStrictEqual(r.pts[0], [8, 46.8]);
  assert.deepStrictEqual(r.pts[r.pts.length - 1], src[2].map(v => Math.round(v * 1e5) / 1e5));
  assert.ok(turns(src) > 89 && turns(r.pts) < 12, 'grösster Knick ' + turns(r.pts));
  const corner = off(src[1], r.pts);
  assert.ok(corner > 0.2 && corner < 0.36, 'Abstand der Ecke ' + corner);
  assert.ok(farthest(r.pts, src) < 0.36, 'grösste Abweichung ' + farthest(r.pts, src));
  assert.ok(r.pts.length > 12 && r.pts.length < 60, 'Punkte ' + r.pts.length);
  assert.strictEqual(r.cut, 0);
});

t('Eine Gerade bleibt gerade, mit einem Punkt mindestens alle 800 m', () => {
  const src = [at(0, 0), at(3, 1), at(9, 3), at(12, 4)], r = L.smoothLine(src), line = L.lineOf(r.pts);
  assert.ok(farthest(r.pts, src) < 0.003, String(farthest(r.pts, src)));
  assert.ok(turns(r.pts) < 0.5);
  for (let i = 1; i < line.cum.length; i++) assert.ok(line.cum[i] - line.cum[i - 1] <= 0.81, 'Abstand ' + (line.cum[i] - line.cum[i - 1]));
  assert.ok(Math.abs(line.len - L.lineOf(src).len) < 0.01);
});

t('Kleine Zacken verschwinden: 60 m Ausschlag alle 200 m bleiben unter 10 m', () => {
  const src = []; for (let i = 0; i <= 60; i++) src.push(at(i * 0.2, i % 2 ? 0.06 : -0.06));
  const r = L.smoothLine(src), straight = [at(0, 0), at(12, 0)];
  const inner = r.pts.filter(p => { const d = L.hav(p, src[0]); return d > 1.5 && d < 10.5; });
  assert.ok(inner.length > 8 && farthest(inner, straight) < 0.01, 'Ausschlag ' + farthest(inner, straight));
  assert.ok(turns(r.pts.slice(3, -3)) < 6, 'Knick ' + turns(r.pts.slice(3, -3)));
});

t('Eine Sackgasse fällt weg: 3 km hin und denselben Weg zurück', () => {
  const src = [at(0, 0), at(5, 0), at(5, 3), at(5.02, 0), at(10, 0)], r = L.smoothLine(src);
  assert.ok(r.cut > 5 && r.cut < 6.2, 'entfernt ' + r.cut);
  assert.ok(Math.max(...r.pts.map(p => (p[1] - 46.8) * KY)) < 0.25, 'höchster Punkt ' + Math.max(...r.pts.map(p => (p[1] - 46.8) * KY)));
  assert.ok(turns(r.pts) < 15, 'Knick ' + turns(r.pts));
  assert.ok(Math.abs(L.lineOf(r.pts).len - 10) < 0.3, 'Länge ' + L.lineOf(r.pts).len);
  // ohne die Bereinigung bleibt sie stehen
  const keep = L.smoothLine(src, { spur: 0 });
  assert.strictEqual(keep.cut, 0);
  assert.ok(Math.max(...keep.pts.map(p => (p[1] - 46.8) * KY)) > 2.3);
});

t('Eine spitze Kehre wird gestutzt und gerundet, eine gewöhnliche Kurve bleibt', () => {
  const sharp = [at(0, 0), at(6, 0), at(0.3, 1.5)], r = L.smoothLine(sharp);          // Kehre um rund 165 Grad
  assert.ok(r.cut > 0.5, 'entfernt ' + r.cut);
  assert.ok(turns(sharp) > 160 && turns(r.pts) < 30, 'Knick ' + turns(r.pts));          // eine enge Wende bleibt eng, aber sie ist rund
  assert.ok(off(sharp[1], r.pts) > 0.8, 'Spitze noch da: ' + off(sharp[1], r.pts));
  const wide = [at(0, 0), at(6, 0), at(9, 5)], w = L.smoothLine(wide);                // Kurve um rund 60 Grad
  assert.strictEqual(w.cut, 0);
  assert.ok(turns(w.pts) < 12 && off(wide[1], w.pts) < 0.25, turns(w.pts) + ' ' + off(wide[1], w.pts));
});

t('Teilungspunkte: die Linie lässt sich an denselben Stellen wieder teilen', () => {
  const src = [at(0, 0), at(4, 0), at(4, 4), at(8, 4), at(8, 8)], r = L.smoothLine(src, { keep: [1, 3] });
  assert.strictEqual(r.at.length, 2);
  assert.ok(r.at[0] > 0 && r.at[1] > r.at[0] && r.at[1] < r.pts.length - 1, JSON.stringify(r.at));
  assert.ok(L.hav(r.pts[r.at[0]], src[1]) < 0.4 && L.hav(r.pts[r.at[1]], src[3]) < 0.4, L.hav(r.pts[r.at[0]], src[1]) + ' ' + L.hav(r.pts[r.at[1]], src[3]));
});

t('Jeder Punkt weiss, wo er auf der alten Linie lag', () => {
  const src = [at(0, 0), at(5, 0), at(5, 3), at(5.02, 0), at(10, 0)], r = L.smoothLine(src), len0 = L.lineOf(src).len;
  assert.strictEqual(r.along.length, r.pts.length);
  assert.strictEqual(r.along[0], 0);
  assert.ok(Math.abs(r.along[r.along.length - 1] - len0) < 0.02, r.along[r.along.length - 1] + ' von ' + len0);
  for (let i = 1; i < r.along.length; i++) assert.ok(r.along[i] > r.along[i - 1], 'steigt nicht bei ' + i);
  // vor der Sackgasse stimmen neue und alte Länge überein, danach fehlen die 6 km der Sackgasse
  const line = L.lineOf(r.pts), k = line.cum.findIndex(c => c > 3), m = line.cum.findIndex(c => c > 8);
  assert.ok(Math.abs(r.along[k] - line.cum[k]) < 0.1, r.along[k] + ' / ' + line.cum[k]);
  assert.ok(r.along[m] - line.cum[m] > 5.3 && r.along[m] - line.cum[m] < 6.5, String(r.along[m] - line.cum[m]));
});

t('Kurze und kaputte Linien kommen unverändert zurück', () => {
  assert.deepStrictEqual(L.smoothLine([]).pts, []);
  assert.deepStrictEqual(L.smoothLine(null).pts, []);
  assert.deepStrictEqual(L.smoothLine([[8, 46.8], [8.1, 46.9]]).pts, [[8, 46.8], [8.1, 46.9]]);
  assert.deepStrictEqual(L.smoothLine([[8, 46.8], [8.0005, 46.8], [8.001, 46.8]]).pts, [[8, 46.8], [8.0005, 46.8], [8.001, 46.8]]);
  const r = L.smoothLine([[8, 46.8], [NaN, 46.8], null, [8.1, 46.8], [8.1, 46.9]]);
  assert.ok(r.pts.length > 3 && r.pts.every(p => isFinite(p[0]) && isFinite(p[1])));
  assert.deepStrictEqual(L.smoothLine([[8, 46.8], [8.1, 46.9]], { keep: [1, 5] }).at, [1, 1]);
});

t('Nächster Punkt einer Linie: auch mitten in einem Teilstück', () => {
  const line = L.lineOf([at(0, 0), at(10, 0), at(10, 10)]), q = L.nearestOnLine(line, at(4, 1.5));
  assert.ok(Math.abs(q.km - 1.5) < 0.01 && Math.abs(q.at - 4) < 0.02 && q.i === 0, JSON.stringify(q));
  const e = L.nearestOnLine(line, at(12, 12));
  assert.ok(Math.abs(e.at - 20) < 0.05 && e.i === 1, JSON.stringify(e));
});

t('Die Routen der App: nach dem Glätten kein Knick über 20 Grad, höchstens 250 m neben der alten Linie, Enden unverändert', () => {
  global.window = {}; require('../src/data.js');
  const D = global.window.ALPINAV_DATA; let worstTurn = 0, worstOff = 0, cut = 0, len0 = 0, len1 = 0, pts = 0;
  D.routes.forEach(r => {
    const all = [], cuts = [];
    r.parts.forEach(p => { p.c.forEach((c, i) => { if (!(i === 0 && all.length)) all.push(c); }); cuts.push(all.length - 1); });
    const s = L.smoothLine(all, { keep: cuts.slice(0, -1) });
    assert.deepStrictEqual(s.pts[0], all[0], r.id + ' Anfang'); assert.deepStrictEqual(s.pts[s.pts.length - 1], all[all.length - 1], r.id + ' Ende');
    for (let i = 1; i < s.at.length; i++) assert.ok(s.at[i] >= s.at[i - 1], r.id + ' Teilung');
    worstTurn = Math.max(worstTurn, turns(s.pts)); worstOff = Math.max(worstOff, farthest(s.pts, all)); cut += s.cut; len0 += L.lineOf(all).len; len1 += L.lineOf(s.pts).len; pts += s.pts.length;
  });
  console.log('        ' + D.routes.length + ' Routen, ' + Math.round(len0) + ' km, geglättet ' + Math.round(len1) + ' km, ' + pts + ' Punkte, Sackgassen ' + cut.toFixed(1) + ' km, grösster Knick ' + worstTurn.toFixed(1) + '°, grösste Abweichung ' + Math.round(worstOff * 1000) + ' m');
  assert.ok(worstTurn < 20, 'Knick ' + worstTurn); assert.ok(worstOff < 0.25, 'Abweichung ' + worstOff);
  assert.ok(len1 / len0 > 0.96 && len1 < len0, len1 + ' / ' + len0);
  assert.ok(pts < 12000, 'Punkte ' + pts);
});

console.log('\n' + n + ' Prüfungen bestanden' + (process.exitCode ? ', es gibt Fehler' : ''));
