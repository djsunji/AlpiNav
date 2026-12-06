/* Flugplätze in 3D: Pisten aus Kachelstücken zusammenfügen, Markierungen und Pistennummern. node tests/airports3d.test.js */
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
t('Markierungen: Mittellinie, zwei Schwellen, Nummern 14 und 32 aus den Flugplatzdaten, lesbar in Landerichtung', () => {
  const { aero } = polysAt(14);
  const rws = A.runways(aero.filter(p => /runway/.test(p.props.class)).map(p => ({ cls: p.props.class, ring: p.ring })));
  const mk = A.markings(rws, [LSZB.rwy]);
  assert.strictEqual(mk.lines.length, 1); assert.strictEqual(mk.bars.length, 2);
  assert.deepStrictEqual(mk.labels.map(l => [l.properties.t, Math.round(l.properties.rot)]), [['14', 138], ['32', 318]]);
  const p14 = mk.labels[0].geometry.coordinates, p32 = mk.labels[1].geometry.coordinates;
  assert.ok(p14[1] > p32[1] && p14[0] < p32[0], '14 liegt im Nordwesten, man landet nach Südosten');
  const odd = A.markings(rws, [{ id: '01/19', hdg: 10 }]).labels.map(l => l.properties.t);
  assert.deepStrictEqual(odd, ['14', '32'], 'passt die Richtung nicht, zählt die Geometrie');
});
t('Gebäude an Kachelgrenzen: auf die Kachel beschnitten, nicht doppelt', () => {
  const { bld } = polysAt(14);
  const area = ring => { let a = 0; for (let i = 1; i < ring.length; i++) a += ring[i - 1][0] * ring[i][1] - ring[i][0] * ring[i - 1][1]; return Math.abs(a / 2); };
  const total = bld.reduce((s, p) => s + area(p.ring), 0), want = Object.values(W.AIRPORT).filter(f => f.props.render_height).reduce((s, f) => s + area(f.coords), 0);
  assert.ok(Math.abs(total / want - 1) < 0.03, 'Fläche ' + total + ' statt ' + want);
});
console.log('\n' + n + ' Prüfungen bestanden' + (process.exitCode ? ', es gibt Fehler' : ''));
