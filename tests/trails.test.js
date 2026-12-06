/* Wandern und Klettern: Antwort von Overpass in Klettersteige verwandeln, Längen und Ausdehnung von Routen. node tests/trails.test.js */
'use strict';
const assert = require('assert');
const T = require('../src/trails.js');
const H = { ferrataElements: null, wanderland: null };
// die Beispieldaten stehen im gemeinsamen Teststart; er lädt Playwright, das es für diese Prüfung nicht braucht
try { Object.assign(H, require('./harness.js')); } catch (e) { /* ohne Playwright: die Prüfungen unten mit eigenen Daten laufen trotzdem */ }
let n = 0;
const t = (name, fn) => { try { fn(); n++; console.log('ok      ' + name); } catch (e) { console.log('FEHLER  ' + name + '\n        ' + e.message); process.exitCode = 1; } };
const g = pts => pts.map(p => ({ lon: p[0], lat: p[1] }));
const way = (id, tags, pts) => ({ type: 'way', id, tags: Object.assign({ highway: 'via_ferrata' }, tags), geometry: g(pts) });

t('Die Abfrage holt alle Klettersteige der Schweiz mit ihrem Verlauf', () => {
  assert.ok(/area\(3600051701\)/.test(T.QUERY), T.QUERY);
  assert.ok(/way\["highway"="via_ferrata"\]\(area\.ch\)/.test(T.QUERY) && /out tags geom/.test(T.QUERY), T.QUERY);
});

t('Schwierigkeit: Hüsler-Skala als K1 bis K6, Bereiche, Buchstaben; Unbrauchbares fällt weg', () => {
  assert.strictEqual(T.scaleOf({ via_ferrata_scale: '4' }), 'K4');
  assert.strictEqual(T.scaleOf({ via_ferrata_scale: 3 }), 'K3');
  assert.strictEqual(T.scaleOf({ via_ferrata_scale: '0' }), 'leicht');
  assert.strictEqual(T.scaleOf({ via_ferrata_scale: '3 - 4' }), 'K3-4');
  assert.strictEqual(T.scaleOf({ via_ferrata_scale: '2/3' }), 'K2/3');
  assert.strictEqual(T.scaleOf({ via_ferrata_scale: 'c/d' }), 'C/D');
  assert.strictEqual(T.scaleOf({ via_ferrata_scale: 'sehr schwierig und lang' }), '');
  assert.strictEqual(T.scaleOf({}), '');
  assert.strictEqual(T.scaleOf({ via_ferrata_scale: null }), '');
});

t('Längen: ein Bogengrad nach Norden sind rund 111 km, ein Weg aus zwei Stücken zählt zusammen', () => {
  assert.ok(Math.abs(T.lengthKm([[8, 46], [8, 47]]) - 111.2) < 0.3, String(T.lengthKm([[8, 46], [8, 47]])));
  assert.strictEqual(T.lengthKm([[8, 46]]), 0);
  const multi = { type: 'MultiLineString', coordinates: [[[8, 46], [8, 46.5]], [[8, 46.5], [8, 47]]] };
  assert.ok(Math.abs(T.lineLength(multi) - T.lengthKm([[8, 46], [8, 47]])) < 0.01);
  assert.ok(Math.abs(T.lineLength({ type: 'LineString', coordinates: [[8, 46], [8, 47]] }) - 111.2) < 0.3);
  assert.strictEqual(T.lineLength({ type: 'Point', coordinates: [8, 46] }), 0);
  assert.strictEqual(T.lineLength(null), 0);
});

t('Ausdehnung einer Route: kleinstes Rechteck um alle Stücke, ohne Linie keines', () => {
  assert.deepStrictEqual(T.bboxOf({ type: 'MultiLineString', coordinates: [[[9.5, 47.05], [8.6, 46.88]], [[8.6, 46.88], [7.2, 46.4]]] }), [7.2, 46.4, 9.5, 47.05]);
  assert.deepStrictEqual(T.bboxOf({ type: 'LineString', coordinates: [[8.59, 46.69], [8.57, 46.56]] }), [8.57, 46.56, 8.59, 46.69]);
  assert.strictEqual(T.bboxOf({ type: 'MultiLineString', coordinates: [] }), null);
  assert.strictEqual(T.bboxOf({ type: 'Point', coordinates: [8, 46] }), null);
  assert.strictEqual(T.bboxOf(undefined), null);
});

t('Klettersteige: Wege gleichen Namens in der Nähe gehören zusammen, der schwierigste Abschnitt zählt', () => {
  const list = T.normalize([
    way(1, { name: 'Klettersteig Testwand', via_ferrata_scale: '3' }, [[8.45, 46.785], [8.452, 46.787]]),
    way(2, { name: 'Klettersteig  Testwand', via_ferrata_scale: '5' }, [[8.452, 46.787], [8.454, 46.7895], [8.457, 46.792]]),
    way(3, { name: 'Klettersteig Testwand' }, [[9.45, 46.785], [9.452, 46.787]])          // gleicher Name, 76 km weiter östlich: ein anderer Steig
  ]);
  assert.strictEqual(list.length, 2);
  const a = list[0], b = list[1];
  assert.strictEqual(a.id, 'vf1'); assert.strictEqual(a.osm, 1); assert.strictEqual(a.name, 'Klettersteig Testwand');
  assert.strictEqual(a.scale, 'K5'); assert.strictEqual(a.parts.length, 2);
  assert.ok(Math.abs(a.km - (T.lengthKm([[8.45, 46.785], [8.452, 46.787]]) + T.lengthKm([[8.452, 46.787], [8.454, 46.7895], [8.457, 46.792]]))) < 0.011, String(a.km));
  // die Beschriftung sitzt auf dem längsten Abschnitt, auf halber Länge
  assert.ok(a.lon > 8.452 && a.lon < 8.457 && a.lat > 46.787 && a.lat < 46.792, a.lon + ' ' + a.lat);
  assert.strictEqual(b.id, 'vf3'); assert.strictEqual(b.parts.length, 1); assert.strictEqual(b.scale, '');
});

t('Klettersteige: Wege ohne Namen bleiben einzeln; Punkte, andere Wege und kaputte Angaben fallen weg', () => {
  const list = T.normalize([
    way(10, {}, [[7.9, 46.6], [7.902, 46.601]]),
    way(11, {}, [[7.902, 46.601], [7.904, 46.602]]),
    way(12, { name: 'Nur ein Punkt' }, [[8.0, 46.5]]),
    way(13, { name: 'Mit Lücke' }, [[8.0, 46.5], [NaN, 46.5], [8.002, 46.501]]),
    { type: 'node', id: 14, lat: 46.5, lon: 8.1, tags: { highway: 'via_ferrata', name: 'Kein Weg' } },
    { type: 'way', id: 15, tags: { highway: 'path', name: 'Wanderweg' }, geometry: g([[8.0, 46.5], [8.01, 46.5]]) },
    { type: 'way', id: 16, tags: { highway: 'via_ferrata', name: 'Ohne Verlauf' } },
    null
  ]);
  assert.deepStrictEqual(list.map(f => f.id), ['vf10', 'vf11', 'vf13']);
  assert.strictEqual(list[0].name, ''); assert.strictEqual(list[2].parts[0].length, 2);
  assert.deepStrictEqual(T.normalize(null), []); assert.deepStrictEqual(T.normalize([]), []);
});

t('Namen werden gekürzt und geglättet, Koordinaten auf fünf Stellen gerundet', () => {
  const f = T.normalize([way(20, { name: '  Via   ferrata ' + 'x'.repeat(200) }, [[7.00301234, 46.36601234], [7.00501234, 46.36801234]])])[0];
  assert.strictEqual(f.name.length, 80); assert.ok(/^Via ferrata x+$/.test(f.name), f.name);
  assert.deepStrictEqual(f.parts[0], [[7.00301, 46.36601], [7.00501, 46.36801]]);
  assert.strictEqual(String(f.lon).length <= 8 && String(f.lat).length <= 8, true);
});

if (H.ferrataElements) t('Beispieldaten der Browser-Prüfung: drei Klettersteige, zwei davon mit Namen', () => {
  const list = T.normalize(H.ferrataElements());
  assert.deepStrictEqual(list.map(f => [f.id, f.name, f.scale, f.parts.length]), [['vf201', 'Klettersteig Fürenwand', 'K4', 2], ['vf203', 'Via ferrata de la Tour d’Aï', 'K3', 1], ['vf204', '', '', 1]]);
  assert.ok(list[0].km > 0.75 && list[0].km < 0.95, String(list[0].km));
});

console.log('\n' + n + ' Prüfungen bestanden' + (process.exitCode ? ', es gibt Fehler' : ''));
