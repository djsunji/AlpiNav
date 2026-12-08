/* Flugplätze in 3D: Pisten aus Kachelstücken zusammenfügen, Markierungen, Pistennummern und Namen, dazu die Rollwege und Gebäudenamen
 * aus OpenStreetMap. node tests/airports3d.test.js */
'use strict';
const assert = require('assert');
const T = require('../src/trails.js');
const A = require('../src/airports3d.js');
const M = require('./mvt.js');
const W = require('./vtworld.js');
let n = 0;
const t = (name, fn) => { try { fn(); n++; console.log('ok      ' + name); } catch (e) { console.log('FEHLER  ' + name + '\n        ' + e.message); process.exitCode = 1; } };
const LSZB = { icao: 'LSZB', lon: 7.4994, lat: 46.9141, rwy: { id: '14/32', len_m: 1730, hdg: 138 } };
function polysAt(z) {
  const w = W.world(), box = [LSZB.lon - 0.02, LSZB.lat - 0.014, LSZB.lon + 0.02, LSZB.lat + 0.014], aero = [], bld = [];
  for (const [zz, x, y] of T.tilesFor(box, z)) {
    const b = M.tileFromWorld(w, zz, x, y); if (!b) continue;
    const d = T.decodeMvt(new Uint8Array(b), ['aeroway', 'building']);
    aero.push(...A.tilePolys(d.aeroway, zz, x, y)); bld.push(...A.tilePolys(d.building, zz, x, y));
  }
  return { aero, bld };
}
t('Pistennummern aus der Richtung (Missweisung 3° Ost)', () => {
  assert.deepStrictEqual([138, 318, 2, 183, 95].map(A.designator), ['14', '32', '36', '18', '09']);
});
t('Pisten aus Kachelstücken: Hartbelag 1730 m und Graspiste 650 m, Richtung 138°', () => {
  [14, 13].forEach(z => {
    const { aero } = polysAt(z);
    assert.ok(aero.length >= 4, 'Stücke: ' + aero.length);
    const rws = A.runways(aero.filter(p => /runway/.test(p.props.class)).map(p => ({ cls: p.props.class, ring: p.ring })));
    assert.deepStrictEqual(rws.map(r => r.cls), ['runway', 'runway_grass'], 'z' + z);
    assert.ok(Math.abs(rws[0].len - 1730) < 25 && Math.abs(rws[0].width - 40) < 8 && Math.abs(rws[0].bearing - 138) < 1, JSON.stringify(rws[0]));
    assert.ok(Math.abs(rws[1].len - 650) < 25, JSON.stringify(rws[1]));
  });
});
const rwsAt = z => { const { aero } = polysAt(z); return { aero, rws: A.runways(aero.filter(p => /runway/.test(p.props.class)).map(p => ({ cls: p.props.class, ring: p.ring }))) }; };
const kinds = mk => mk.bars.reduce((o, f) => { o[f.properties.kind] = (o[f.properties.kind] || 0) + 1; return o; }, {});
t('Markierungen: Mittellinie, Schwellenstreifen nach der Breite, Aufsetzpunkte, Nummern 14 und 32 lesbar in Landerichtung', () => {
  const { rws } = rwsAt(14);
  const mk = A.markings(rws, [LSZB.rwy]);
  assert.strictEqual(mk.lines.length, 1);
  assert.deepStrictEqual([18, 23, 30, 45, 60, 40].map(A.stripeCount), [4, 6, 8, 12, 16, 12]);
  assert.deepStrictEqual(kinds(mk), { threshold: 24, aim: 4 }, '40 m breit: 12 Streifen je Schwelle, dazu zwei Aufsetzpunkte je Richtung');
  assert.deepStrictEqual(mk.labels.map(l => [l.properties.t, Math.round(l.properties.rot)]), [['14', 138], ['32', 318]]);
  const p14 = mk.labels[0].geometry.coordinates, p32 = mk.labels[1].geometry.coordinates;
  assert.ok(p14[1] > p32[1] && p14[0] < p32[0], '14 liegt im Nordwesten, man landet nach Südosten');
  const odd = A.markings(rws, [{ id: '01/19', hdg: 10 }]).labels.map(l => l.properties.t);
  assert.deepStrictEqual(odd, ['14', '32'], 'passt die Richtung nicht, zählt die Geometrie');
  // alle Markierungen liegen auf der Piste: kein Streifen ragt über den Rand
  const hard = W.AIRPORT.runway.coords;
  mk.bars.forEach(f => f.geometry.coordinates[0].forEach(c => assert.ok(A.inRing(c, hard), 'Markierung ausserhalb der Piste: ' + JSON.stringify(c))));
  // Streifen stehen längs der Piste: 30 m lang, schmal
  const P = c => [c[0] * 111320 * Math.cos(46.914 * Math.PI / 180), c[1] * 110574], dist = (a, b) => Math.hypot(P(a)[0] - P(b)[0], P(a)[1] - P(b)[1]);
  const st = mk.bars.find(f => f.properties.kind === 'threshold').geometry.coordinates[0];
  assert.ok(Math.abs(dist(st[0], st[1]) - 30) < 0.5 && dist(st[1], st[2]) < 2.5, [dist(st[0], st[1]), dist(st[1], st[2])].join(' x '));
});
t('Pistennummern aus OpenStreetMap: jede Piste mit ihrer Lage, die Graspiste daneben mit eigenen Nummern; gemalt so gross, wie die Piste breit ist', () => {
  const { aero, rws } = rwsAt(14);
  const g = W.AIRPORT.grass.coords, r = W.AIRPORT.runway.coords, mid = (p, q) => [(p[0] + q[0]) / 2, (p[1] + q[1]) / 2];
  const way = (id, tags, pts) => ({ type: 'way', id, tags, geometry: pts.map(c => ({ lon: c[0], lat: c[1] })) });
  const o = A.osmDetail([
    way(1, { aeroway: 'runway', ref: '14/32', surface: 'asphalt', length: '1730' }, [mid(r[0], r[1]), mid(r[2], r[3])]),
    way(2, { aeroway: 'runway', ref: '14r - 32l', surface: 'grass' }, [mid(g[2], g[3]), mid(g[0], g[1])]),          // andersherum gezeichnet
    way(3, { aeroway: 'runway', ref: 'H1' }, [[7.50, 46.91], [7.501, 46.911]]),          // Helikopterfeld: keine Pistennummern
    way(4, { aeroway: 'runway', ref: '09/27' }, [[7.50, 46.91]])          // ohne Verlauf
  ]);
  assert.deepStrictEqual(o.rwys.map(x => x.id + ':' + x.len + ':' + x.surface), ['14/32:1730:Asphalt', '14R/32L:0:Gras']);
  const known = o.rwys.map(A.osmRunway);
  assert.ok(known.every(k => Math.abs(k.hdg - 138) < 3), 'Richtung der ersten Nummer, gleich wie die Linie gezeichnet ist: ' + known.map(k => k.hdg));
  const mk = A.markings(rws, [{ id: '14/32', len_m: 1730, hdg: 138, surface: 'Asphalt' }].concat(known), aero.map(p => p.ring));
  assert.deepStrictEqual(mk.names.map(n => n.properties.t), ['Piste 14/32 · 1’730 m · Asphalt', 'Graspiste 14R/32L · ca. 650 m'], 'Länge und Belag der Hauptpiste aus den Flugplatzdaten');
  assert.deepStrictEqual(mk.labels.map(l => l.properties.t), ['14', '32']);
  // eine Piste aus OpenStreetMap, die weit weg liegt, gibt keine Nummern
  const far = A.osmRunway({ id: '15/33', len: 0, surface: '', pts: [[7.60, 46.95], [7.61, 46.94]] });
  assert.deepStrictEqual(A.markings(rws, [far]).labels.map(l => l.properties.t), ['14', '32']);
  assert.ok(A.lineGap(rws[0].center, known[0].pts) < 5 && A.lineGap(rws[1].center, known[0].pts) > 45);
  // Grösse der Nummern: nach der Breite der Piste (40 m), nie über den Rand
  assert.ok(mk.labels.every(l => Math.abs(l.properties.k - 40 / 45) < 0.05), JSON.stringify(mk.labels.map(l => l.properties.k)));
});
t('Schmale oder kurze Piste: ein Balken je Schwelle, keine Aufsetzpunkte', () => {
  const ring = (cx, cy, w, len) => { const kx = 111320 * Math.cos(cy * Math.PI / 180), ky = 110574, a = len / 2 / kx, b = w / 2 / ky; return [[cx - a, cy - b], [cx + a, cy - b], [cx + a, cy + b], [cx - a, cy + b], [cx - a, cy - b]]; };
  const rws = A.runways([{ cls: 'runway', ring: ring(8.2, 46.8, 12, 600) }]);
  assert.strictEqual(rws.length, 1);
  assert.deepStrictEqual(kinds(A.markings(rws, [])), { threshold: 2 });
  const short = A.runways([{ cls: 'runway', ring: ring(8.2, 46.8, 30, 700) }]);
  assert.deepStrictEqual(kinds(A.markings(short, [])), { threshold: 16 }, '30 m breit: 8 Streifen je Schwelle, unter 800 m keine Aufsetzpunkte');
});
t('Name der Piste: Nummern, Länge und Belag aus den Flugplatzdaten; die Graspiste daneben trägt die Nummern, aber ihre eigene Länge', () => {
  const { aero, rws } = rwsAt(14);
  const known = { id: '14/32', len_m: 1730, hdg: 140, surface: 'Asphalt' };
  const mk = A.markings(rws, [known], aero.map(p => p.ring));
  assert.deepStrictEqual(mk.names.map(n => n.properties.t), ['Piste 14/32 · 1’730 m · Asphalt', 'Graspiste 14/32 · ca. 650 m']);
  assert.deepStrictEqual(A.markings(rws, []).names.map(n => n.properties.t), ['Piste 14/32 · ca. 1’730 m', 'Graspiste 14/32 · ca. 650 m'], 'ohne Flugplatzdaten: gemessen und so gesagt');
  assert.deepStrictEqual(A.markings(rws, [{ id: '14/32', len_m: 650, hdg: 138, surface: 'Gras' }]).names.map(n => n.properties.t), ['Piste 14/32 · ca. 1’730 m', 'Graspiste 14/32 · 650 m'], 'bekannte Graspiste');
  assert.strictEqual(A.markings(rws, [{ id: '18/36', len_m: 1730, hdg: 2 }]).names[0].properties.t, 'Piste 14/32 · ca. 1’730 m');
  // der Name liegt am Rand der Piste, nicht darauf, und liest sich entlang der Piste
  const n0 = mk.names[0], hard = W.AIRPORT.runway.coords;
  assert.ok(!A.inRing(n0.geometry.coordinates, hard), 'Name auf der Piste');
  assert.ok(Math.abs(n0.properties.rot - 48) < 1.5 && n0.properties.right === 1, JSON.stringify(n0.properties));
  // liegt auf der ersten Seite etwas anderes, kommt der Name auf die andere
  const P = c => [c[0] * 111320 * Math.cos(46.914 * Math.PI / 180), c[1] * 110574], c0 = n0.geometry.coordinates, m = 0.004;
  const block = [[c0[0] - m, c0[1] - m], [c0[0] + m, c0[1] - m], [c0[0] + m, c0[1] + m], [c0[0] - m, c0[1] + m], [c0[0] - m, c0[1] - m]];
  const sw = (a, b) => (P(a)[0] - P(b)[0]) * -0.743 + (P(a)[1] - P(b)[1]) * -0.669;          // Abstand nach Südwesten
  const half = A.markings([rws[0]], [known], [block.map(c => [c[0] - 0.0030, c[1] - 0.0027])]).names[0];
  assert.ok(sw(c0, W.AIRPORT.runway.coords.reduce((a, c) => [a[0] + c[0] / 5, a[1] + c[1] / 5], [0, 0])) > 0, 'ohne Hindernis im Südwesten');
  assert.strictEqual(half.properties.right, 0, 'mit einem Vorfeld im Südwesten liegt der Name im Nordosten');
});
t('Der Name steht nie auf dem Kopf: aus der Gegenrichtung gesehen wird er gewendet und bleibt auf seiner Seite', () => {
  assert.deepStrictEqual(A.upright(48, 1, 0), { rot: 48, anchor: 'top', flip: false });
  assert.deepStrictEqual(A.upright(48, 1, 180), { rot: 228, anchor: 'bottom', flip: true });
  assert.deepStrictEqual(A.upright(48, 0, 0), { rot: 48, anchor: 'bottom', flip: false });
  assert.deepStrictEqual(A.upright(48, 0, -170), { rot: 228, anchor: 'top', flip: true });
  assert.strictEqual(A.upright(-80, 1, 30).flip, true); assert.strictEqual(A.upright(-80, 1, -30).flip, false);
  for (let b = -180; b <= 180; b += 7) { const u = A.upright(48, 1, b), d = Math.abs((((u.rot - b) % 360) + 540) % 360 - 180); assert.ok(d <= 90, 'Blick ' + b + ': ' + d); }
});
t('Punkt in einer Fläche, Fläche in m² und ein Punkt sicher in einer gebogenen Fläche', () => {
  const sq = [[0, 0], [2, 0], [2, 2], [0, 2], [0, 0]];
  assert.ok(A.inRing([1, 1], sq) && !A.inRing([3, 1], sq) && !A.inRing([1, -0.1], sq));
  const k = 1 / 110574, r = [[8, 46], [8 + 100 * k, 46], [8 + 100 * k, 46 + 50 * k], [8, 46 + 50 * k], [8, 46]];
  assert.ok(Math.abs(A.ringArea(r) / (100 * 111320 * Math.cos(46 * Math.PI / 180) * k * 50) - 1) < 0.01, A.ringArea(r));
  const bend = [[0, 0], [10, 0], [10, 1], [1, 1], [1, 10], [0, 10], [0, 0]];          // ein Winkel: der Schwerpunkt der Ecken liegt daneben
  const p = A.pointOn(bend);
  assert.ok(p && A.inRing(p, bend), JSON.stringify(p));
  assert.strictEqual(A.pointOn([[0, 0], [1, 1], [0, 0]]), null);
});
const way = (id, tags, pts) => ({ type: 'way', id, tags, geometry: pts.map(c => ({ lon: c[0], lat: c[1] })) });
t('OpenStreetMap: Rollwege mit Namen und Mittellinie, Schilder in Abständen', () => {
  const k = 1 / 76000;          // rund 1 m nach Osten
  const els = [
    way(1, { aeroway: 'taxiway', ref: 'a' }, [[7.5, 46.9], [7.5 + 500 * k, 46.9]]),
    way(2, { aeroway: 'taxiway', ref: 'A' }, [[7.5 + 500 * k, 46.9], [7.5 + 560 * k, 46.9]]),          // Fortsetzung: kein zweites Schild gleich daneben
    way(3, { aeroway: 'taxiway', ref: 'B 1' }, [[7.5, 46.905], [7.5 + 80 * k, 46.905]]),
    way(4, { aeroway: 'taxiway', ref: 'Rollweg Nord (alt)' }, [[7.5, 46.91], [7.5 + 80 * k, 46.91]]),
    way(5, { aeroway: 'taxilane', ref: 'L' }, [[7.5, 46.915], [7.5 + 80 * k, 46.915]]),
    way(6, { aeroway: 'taxiway' }, [[7.5, 46.92], [7.5, 46.92]]),          // kein Verlauf
    way(1, { aeroway: 'taxiway', ref: 'A' }, [[7.5, 46.9], [7.5 + 500 * k, 46.9]]),          // doppelt geliefert
    way(7, { aeroway: 'taxiway', ref: 'C' }, [[7.52, 46.9], [7.52 + 1800 * k, 46.9]])
  ];
  const o = A.osmDetail(els);
  assert.deepStrictEqual(o.taxi.map(w => w.ref + ':' + w.lane + ':' + w.pts.length), ['A:0:2', 'A:0:2', 'B1:0:2', ':0:2', ':1:2', 'C:0:2']);
  assert.deepStrictEqual(o.signs.map(s => s.ref).sort(), ['A', 'B1', 'C', 'C', 'C', 'C'], JSON.stringify(o.signs));
  const a = o.signs.find(s => s.ref === 'A');
  assert.ok(Math.abs(a.lon - (7.5 + 250 * k)) < 2e-5 && a.lat === 46.9, 'Schild in der Mitte des längeren Stücks: ' + JSON.stringify(a));
  assert.deepStrictEqual(A.osmDetail(null), { taxi: [], signs: [], names: [], rwys: [] });
  assert.deepStrictEqual(A.osmDetail([{ type: 'way', id: 9 }, null, { type: 'node', id: 3, tags: { aeroway: 'windsock' }, lon: 7, lat: 46 }]), { taxi: [], signs: [], names: [], rwys: [] });
});
t('OpenStreetMap: Namen von Tower, Terminal, Hangars und Vorfeldern, das Wichtigste zuerst, nichts doppelt', () => {
  const els = [
    { type: 'way', id: 10, tags: { aeroway: 'hangar', building: 'hangar' }, center: { lon: 7.501, lat: 46.911 } },
    { type: 'way', id: 11, tags: { building: 'hangar', name: '  Hangar   7 ' }, center: { lon: 7.502, lat: 46.911 } },
    { type: 'way', id: 12, tags: { aeroway: 'hangar', ref: '3b' }, center: { lon: 7.503, lat: 46.911 } },
    { type: 'relation', id: 13, tags: { aeroway: 'terminal', name: 'Terminal' }, center: { lon: 7.508, lat: 46.912 } },
    { type: 'node', id: 14, tags: { aeroway: 'terminal', name: 'Terminal' }, lon: 7.5081, lat: 46.9121 },          // derselbe Bau als Punkt
    { type: 'node', id: 15, tags: { man_made: 'tower', service: 'aircraft_control' }, lon: 7.5092, lat: 46.9133 },
    { type: 'way', id: 16, tags: { aeroway: 'apron', name: 'Vorfeld Süd' }, center: { lon: 7.506, lat: 46.9128 } },
    { type: 'way', id: 17, tags: { aeroway: 'apron' }, center: { lon: 7.507, lat: 46.9128 } },          // ohne Namen: nichts zu sagen
    { type: 'way', id: 18, tags: { aeroway: 'control_tower', name: 'Ein sehr langer Name für einen Kontrollturm am Flugplatz' }, center: { lon: 7.52, lat: 46.92 } },
    { type: 'way', id: 19, tags: { aeroway: 'hangar' } },          // ohne Ort
    { type: 'way', id: 10, tags: { aeroway: 'hangar', building: 'hangar' }, center: { lon: 7.501, lat: 46.911 } }
  ];
  const o = A.osmDetail(els);
  assert.deepStrictEqual(o.names.map(n => n.kind + ':' + n.name + ':' + n.own), ['tower:Ein sehr langer Name für…:1', 'tower:Tower:0', 'terminal:Terminal:1', 'hangar:Hangar 7:1', 'hangar:Hangar 3B:1', 'hangar:Hangar:0', 'apron:Vorfeld Süd:1']);
  assert.ok(o.names.every(n => isFinite(n.lon) && isFinite(n.lat)));
});
t('Abfrage bei OpenStreetMap: Umkreis um den Flugplatz; Linienzüge für den Speicher verlustarm verpackt', () => {
  const q = A.osmQuery(46.91274, 7.49882, 1624.4);
  assert.ok(/^\[out:json\]\[timeout:25\];/.test(q) && (q.match(/\(around:1624,46\.91274,7\.49882\)/g) || []).length === 5 && /taxiway\|taxilane/.test(q) && /way\["aeroway"="runway"\]/.test(q) && /out tags geom/.test(q) && /out tags center/.test(q), q);
  const pts = [[7.50401, 46.91502], [7.50533, 46.91411], [7.49988, 46.91977]];
  assert.deepStrictEqual(A.unpack(A.pack(pts)), pts);
  assert.ok(JSON.stringify(A.pack(pts)).length < JSON.stringify(pts).length);
});
t('Gebäude an Kachelgrenzen: auf die Kachel beschnitten, nicht doppelt', () => {
  const { bld } = polysAt(14);
  const area = ring => { let a = 0; for (let i = 1; i < ring.length; i++) a += ring[i - 1][0] * ring[i][1] - ring[i][0] * ring[i - 1][1]; return Math.abs(a / 2); };
  const total = bld.reduce((s, p) => s + area(p.ring), 0), want = Object.values(W.AIRPORT).filter(f => f.props.render_height).reduce((s, f) => s + area(f.coords), 0);
  assert.ok(Math.abs(total / want - 1) < 0.03, 'Fläche ' + total + ' statt ' + want);
});
console.log('\n' + n + ' Prüfungen bestanden' + (process.exitCode ? ', es gibt Fehler' : ''));
