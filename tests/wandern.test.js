/* Wandern: Vektorkacheln lesen, Netz der Wanderwege, Abschnitte, kürzester Weg, Höhenmeter und Wanderzeit. node tests/wandern.test.js */
'use strict';
const assert = require('assert');
const T = require('../src/trails.js');
const M = require('./mvt.js');
const W = require('./vtworld.js');
let n = 0;
const t = (name, fn) => { try { fn(); n++; console.log('ok      ' + name); } catch (e) { console.log('FEHLER  ' + name + '\n        ' + e.message); process.exitCode = 1; } };
const near = (a, b, tol, msg) => assert.ok(Math.abs(a - b) <= tol, (msg || '') + ' ' + a + ' statt ' + b);
const km = c => T.lengthKm(c);
const P = W.P, TR = W.TRAILS;

function netAt(z, box) {
  const w = W.world(), pieces = [];
  for (const [zz, x, y] of T.tilesFor(box || [8.02, 46.62, 8.085, 46.672], z)) {
    const b = M.tileFromWorld(w, zz, x, y); if (!b) continue;
    pieces.push(...T.tileLines(T.decodeMvt(new Uint8Array(b), ['transportation']).transportation, zz, x, y));
  }
  return { g: T.graph(pieces), pieces };
}

t('Kachel lesen: Ebenen, Merkmale (Text, ganze und gebrochene Zahlen, wahr/falsch) und Linien kommen so zurück, wie sie geschrieben wurden', () => {
  const buf = M.encodeTile([{ name: 'transportation', features: [
    { id: 7, type: 2, props: { class: 'path', sac_scale: 'mountain_hiking', layer: -2, h: 12.5, ramp: true }, geom: [[[10, 20], [300, 400], [290, 4100]], [[-30, 5], [5, -30]]] },
    { id: 8, type: 2, props: { class: 'minor' }, geom: [[[0, 0], [4096, 4096]]] }
  ] }, { name: 'poi', features: [{ type: 1, props: { name: 'Hütte' }, geom: [[[100, 100]]] }] }]);
  const all = T.decodeMvt(new Uint8Array(buf));
  assert.deepStrictEqual(Object.keys(all).sort(), ['poi', 'transportation']);
  const tr = all.transportation;
  assert.strictEqual(tr.extent, 4096);
  assert.deepStrictEqual(tr.features[0].props, { class: 'path', sac_scale: 'mountain_hiking', layer: -2, h: 12.5, ramp: true });
  assert.deepStrictEqual(T.geomLines(tr, tr.features[0]), [[[10, 20], [300, 400], [290, 4100]], [[-30, 5], [5, -30]]]);
  assert.strictEqual(all.poi.features[0].props.name, 'Hütte');
  assert.deepStrictEqual(Object.keys(T.decodeMvt(new Uint8Array(buf), ['poi'])), ['poi'], 'nur die gewünschte Ebene');
});

t('Linien einer Kachel: nur Wanderwege, an den Rändern der Kachel beschnitten', () => {
  const [z, x, y] = T.tilesFor([P.j1[0], P.j1[1], P.j1[0], P.j1[1]], 14)[0];
  const d = T.decodeMvt(new Uint8Array(M.tileFromWorld(W.world(), z, x, y)), ['transportation']);
  const lines = T.tileLines(d.transportation, z, x, y), n2 = Math.pow(2, z);
  assert.ok(lines.length >= 3 && lines.every(l => ['hiking', 'mountain_hiking', 'alpine_hiking'].includes(l.kind)), JSON.stringify(lines.map(l => l.kind)));
  const w = (x / n2) * 360 - 180, e = ((x + 1) / n2) * 360 - 180;
  lines.forEach(l => l.coords.forEach(c => assert.ok(c[0] >= w - 1e-9 && c[0] <= e + 1e-9, 'Punkt ausserhalb der Kachel: ' + c)));
});

t('Netz aus 16 Kacheln: sechs Enden, vier Verzweigungen, eine Kreuzung; das Ende von F mitten auf A ist angeschlossen', () => {
  const { g } = netAt(14), deg = {};
  g.adj.forEach(a => { deg[a.length] = (deg[a.length] || 0) + 1; });
  assert.strictEqual(deg[1], 6, JSON.stringify(deg)); assert.strictEqual(deg[3], 4, JSON.stringify(deg)); assert.strictEqual(deg[4], 1, JSON.stringify(deg));
  assert.ok(!deg[0] && !deg[5], JSON.stringify(deg));
});

t('Abschnitt: von Verzweigung zu Verzweigung, über Kachelgrenzen hinweg, mit Kategorie', () => {
  const { g } = netAt(14);
  const b = T.section(g, T.nearest(g, P.b1[0], P.b1[1], 30));
  assert.strictEqual(b.kind, 'mountain_hiking'); near(b.km, km(TR.B.coords), 0.003, 'B ganz');
  const a = T.section(g, T.nearest(g, P.a1[0] - 0.002, P.a1[1] - 0.0013, 60));
  assert.strictEqual(a.kind, 'hiking'); near(a.km, km([P.grindelwald, P.a1, P.fEnd]), 0.003, 'A bis zum Abzweig von F');
  const c = T.section(g, T.nearest(g, P.j2[0] + 0.003, P.j2[1] + 0.002, 60));
  near(c.km, km([P.j2, P.waldspitz]), 0.003, 'C von J2 bis Waldspitz');
  const d = T.section(g, T.nearest(g, P.d1[0], P.d1[1], 30));
  assert.strictEqual(d.kind, 'alpine_hiking'); near(d.km, km(TR.D.coords), 0.003, 'D bis zum Grat');
  assert.ok(d.at > 0.3 && d.at < d.km, 'Lage des Treffers im Abschnitt: ' + d.at);
});

t('Ein anderer Weg derselben Kategorie, der weitergeht, verlängert den Abschnitt nicht über eine Verzweigung', () => {
  const { g } = netAt(14);
  const e = T.section(g, T.nearest(g, P.e1[0], P.e1[1], 30));
  near(e.km, km(TR.E.coords), 0.003, 'E von J2 bis First');
});

const ALL = { kinds: ['hiking', 'mountain_hiking', 'alpine_hiking'] };
const mix = (a, b, f) => [a[0] + (b[0] - a[0]) * f, a[1] + (b[1] - a[1]) * f];

t('Der ganze Weg: an Verzweigungen geradeaus weiter, solange die Kategorie bleibt; von beiden Enden aus derselbe', () => {
  [14, 13, 12].forEach(z => {
    const { g } = netAt(z), at = p => T.nearest(g, p[0], p[1], 40, ALL);
    const a = T.trail(g, at(mix(P.grindelwald, P.a1, 0.5)), ALL), c = T.trail(g, at(mix(P.j2, P.waldspitz, 0.5)), ALL);
    assert.strictEqual(a.kind, 'hiking');
    near(a.km, km(TR.A.coords) + km(TR.C.coords), 0.006, 'z' + z + ' A über Bort und den Waldspitz-Abzweig bis Waldspitz');
    near(c.km, a.km, 0.001, 'z' + z + ' von Waldspitz aus derselbe Weg');
    const ends = [a.pts[0], a.pts[a.pts.length - 1]].map(p => Math.min(km([p, P.grindelwald]), km([p, P.waldspitz])));
    assert.ok(ends.every(d => d < 0.01), 'z' + z + ' Enden in Grindelwald und Waldspitz: ' + ends);
    assert.ok(!a.cut && T.openEnds(g, a, z, ALL).length === 0, 'z' + z + ' ganz, ohne offene Enden');
    near(a.parts.reduce((s, p) => s + p.km, 0), a.km, 0.001, 'z' + z + ' Stücke');
  });
});

t('Wo ein anderer Weg gerade durchläuft oder die Kategorie wechselt, endet der Weg', () => {
  [14, 13].forEach(z => {
    const { g } = netAt(z), tr = p => T.trail(g, T.nearest(g, p[0], p[1], 40, ALL), ALL);
    near(tr(mix(P.b1, P.b2, 0.5)).km, km(TR.B.coords), 0.003, 'z' + z + ' B: rot zwischen Gelb und Blau');
    near(tr(mix(P.d1, P.grat, 0.5)).km, km(TR.D.coords), 0.003, 'z' + z + ' D: blau bis zum Grat');
    near(tr(P.e1).km, km(TR.E.coords), 0.003, 'z' + z + ' E: an J2 läuft C gerade durch, an der First beginnen Rot und Blau');
    near(tr(mix(P.f0, P.fEnd, 0.4)).km, km(TR.F.coords), 0.003, 'z' + z + ' F: mündet in A, das dort gerade durchläuft');
    near(tr(mix(P.g0, P.c1, 0.5)).km, km(TR.G.coords), 0.003, 'z' + z + ' G: kreuzt C und geht selbst geradeaus weiter');
  });
});

t('Ein Rundweg endet, wo er sich schliesst; ein zu langer Weg wird gekürzt und so markiert', () => {
  const o = [8.1, 46.7], d = 0.004, ring = [o, [o[0] + d, o[1]], [o[0] + d, o[1] + d], [o[0], o[1] + 1.5 * d]];
  const g = T.graph([{ coords: [ring[0], ring[1], ring[2]], kind: 'hiking' }, { coords: [ring[2], ring[3], ring[0]], kind: 'hiking' }]);
  const r = T.trail(g, T.nearest(g, ring[1][0], ring[1][1] + 0.001, 30));
  near(r.km, km(ring.concat([ring[0]])), 0.001, 'einmal rundherum');
  assert.ok(!r.cut, 'nicht gekürzt');
  const { g: g2 } = netAt(14), s = T.trail(g2, T.nearest(g2, ...mix(P.grindelwald, P.a1, 0.5), 40, ALL), Object.assign({ maxKm: 2 }, ALL));
  assert.ok(s.cut && s.km <= 2 + 1e-9 && s.km > 1, JSON.stringify({ km: s.km, cut: s.cut }));
});

t('Offene Enden: hört der Weg an einer Kachelgrenze auf, hinter der die Kachel fehlt, nennt openEnds die Kacheln dort', () => {
  const z = 14, box = [P.j1[0] - 0.0005, P.j1[1] - 0.0005, P.j1[0] + 0.0005, P.j1[1] + 0.0005], loaded = {};
  T.tilesFor(box, z).forEach(x => { loaded[x[1] + '/' + x[2]] = true; });
  const part = netAt(z, box), s = T.trail(part.g, T.nearest(part.g, ...mix(P.j1, P.a2, 0.05), 40, ALL), ALL);
  const open = T.openEnds(part.g, s, z, ALL), miss = open.filter(x => !loaded[x[0] + '/' + x[1]]);
  assert.ok(s.km < km(TR.A.coords) + km(TR.C.coords) - 1 && miss.length >= 2, JSON.stringify({ km: s.km, open, loaded }));
  const full = netAt(z), f = T.trail(full.g, T.nearest(full.g, ...mix(P.j1, P.a2, 0.05), 40, ALL), ALL);
  near(f.km, km(TR.A.coords) + km(TR.C.coords), 0.006, 'mit allen Kacheln der ganze Weg');
  assert.strictEqual(T.openEnds(full.g, f, z, ALL).length, 0);
});

t('Kürzester Weg: über die Kategorien, die erlaubt sind; Teile nach Kategorie', () => {
  [14, 13, 12].forEach(z => {
    const { g } = netAt(z);
    const all = { kinds: ['hiking', 'mountain_hiking', 'alpine_hiking'] }, yellow = { kinds: ['hiking'] };
    const A = T.nearest(g, P.grindelwald[0], P.grindelwald[1], 30, all), B = T.nearest(g, P.first[0], P.first[1], 30, { kinds: ['hiking', 'mountain_hiking'] });
    const r = T.route(g, A, B, all);
    near(r.km, km(TR.A.coords) + km(TR.B.coords), 0.006, 'z' + z + ' über B');
    assert.deepStrictEqual(r.parts.map(p => p.kind), ['hiking', 'mountain_hiking'], 'z' + z);
    const A2 = T.nearest(g, P.grindelwald[0], P.grindelwald[1], 30, yellow), B2 = T.nearest(g, P.first[0], P.first[1], 30, yellow);
    const r2 = T.route(g, A2, B2, yellow);
    near(r2.km, km(TR.A.coords) + km([P.j1, P.c1, P.j2]) + km(TR.E.coords), 0.006, 'z' + z + ' nur gelb, über C und E');
    assert.strictEqual(T.route(g, A2, T.nearest(g, P.grat[0], P.grat[1], 30, { kinds: ['alpine_hiking'] }), yellow), null, 'zum Grat nur über blau');
  });
});

t('Kürzester Weg auf derselben Kante und in Gegenrichtung', () => {
  const { g } = netAt(14);
  const A = T.nearest(g, P.b1[0], P.b1[1], 30), B = T.nearest(g, P.b2[0], P.b2[1], 30);
  const r = T.route(g, A, B), back = T.route(g, B, A);
  near(r.km, km([P.b1, P.b2]), 0.003); near(back.km, r.km, 1e-6);
  assert.deepStrictEqual(back.pts[0], r.pts[r.pts.length - 1]);
});

t('Punkte alle 20 m, Höhenmeter mit Schwelle, Wanderzeit nach DIN 33466', () => {
  const s = T.resample([[8, 46.6], [8.01, 46.6]], 0.02);
  near(s.km, 0.764, 0.002); assert.strictEqual(s.pts.length, s.dist.length); assert.ok(s.pts.length === 40, String(s.pts.length));
  const dist = [], elev = [];
  for (let i = 0; i <= 50; i++) { dist.push(i * 0.02); elev.push(1000 + i * 6 + (i % 2 ? 1 : -1)); }          // 300 m auf 1 km, mit Rauschen
  const m = T.measure(dist, elev);
  near(m.up, 300, 8, 'Aufstieg'); assert.ok(m.down <= 3, 'Abstieg ' + m.down);
  near(m.hours, 1 + 0.25 / 2, 0.04, 'Zeit');          // 1 h für 300 m bergauf, 15 min für 1 km halb dazu
  assert.strictEqual(T.hoursText(m.hours), '1 h 10 min');
  near(m.back, 0.6 + 0.25 / 2 + 0, 0.05, 'Gegenrichtung: 300 m bergab = 36 min, dazu 7,5 min');
  const r = T.reverseMeasure(m);
  assert.strictEqual(r.up, m.down); assert.strictEqual(r.start, m.end); assert.strictEqual(r.profile.elev[0], m.profile.elev[m.profile.elev.length - 1]);
  assert.strictEqual(T.walkHours(10, 0, 0), 2.5);
  assert.strictEqual(T.hoursText(0.75), '45 min'); assert.strictEqual(T.hoursText(2.25), '2 h 15 min'); assert.strictEqual(T.hoursText(0.01), '5 min'); assert.strictEqual(T.hoursText(3), '3 h');
  const flat = T.climb([1000, 1001, 1000, 1002, 1000, 1001], 3);
  assert.deepStrictEqual(flat, { up: 0, down: 0 });
});

t('Lücken im Gelände werden überbrückt, ganz ohne Gelände gibt es keine Höhenmeter', () => {
  const m = T.measure([0, 0.02, 0.04, 0.06], [1000, null, null, 1030]);
  assert.strictEqual(m.up, 30); assert.ok(m.complete === 0.5);
  const none = T.measure([0, 0.5, 1], [null, null, null]);
  assert.strictEqual(none.up, null); assert.strictEqual(none.hours, 0.25);
});

console.log('\n' + n + ' Prüfungen bestanden' + (process.exitCode ? ', es gibt Fehler' : ''));
