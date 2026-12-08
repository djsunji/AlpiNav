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

/* ---------- Fenster eines angetippten Wegs: Rechnen und Lesen der Antworten ---------- */
const LINE = [[8.0, 46.5], [8.01, 46.5], [8.01, 46.51]];          // rund 766 m nach Osten, dann 1112 m nach Norden

t('Abstand eines Punktes von einer Linie in Metern: auf der Linie null, daneben und hinter dem Ende', () => {
  assert.ok(T.distToLine([8.005, 46.5], LINE) < 0.5);
  const side = T.distToLine([8.005, 46.501], LINE);
  assert.ok(Math.abs(side - 110.5) < 1.5, String(side));
  const past = T.distToLine([8.01, 46.512], LINE);
  assert.ok(Math.abs(past - 221) < 3, String(past));
  assert.ok(Math.abs(T.distToLine([8.0, 46.501], [[8.0, 46.5]]) - 111.2) < 1);
  assert.strictEqual(T.distToLine([8, 46], []), Infinity);
});

t('Ausdünnen behält Anfang und Ende, Kürzen nimmt an beiden Enden gleich viel weg', () => {
  const many = []; for (let i = 0; i <= 100; i++) many.push([8 + i * 1e-4, 46.5]);
  const few = T.thin(many, 11);
  assert.strictEqual(few.length, 11); assert.deepStrictEqual(few[0], many[0]); assert.deepStrictEqual(few[10], many[100]);
  assert.deepStrictEqual(T.thin(LINE, 10), LINE); assert.notStrictEqual(T.thin(LINE, 10), LINE);
  const len = T.lengthKm(LINE), cut = T.trimLine(LINE, 0.1);
  assert.ok(Math.abs(T.lengthKm(cut) - (len - 0.2)) < 0.002, T.lengthKm(cut) + ' statt ' + (len - 0.2));
  assert.ok(Math.abs(T.distToLine(cut[0], LINE)) < 0.5 && Math.abs(T.distToLine(cut[cut.length - 1], LINE)) < 0.5);
  assert.ok(cut.some(p => p[0] === 8.01 && p[1] === 46.5), 'der Knick bleibt');
  const tiny = T.trimLine([[8.0, 46.5], [8.001, 46.5]], 0.04);          // 77 m lang: kürzer als das Dreifache des Schnitts
  assert.strictEqual(tiny.length, 2); assert.deepStrictEqual(tiny[0], tiny[1]); assert.ok(Math.abs(tiny[0][0] - 8.0005) < 1e-6);
});

t('Ein Stück einer Linie zwischen zwei Entfernungen; gleiche Entfernungen geben den Ort an dieser Stelle', () => {
  const part = T.sliceLine(LINE, 0.5, 1.0);
  assert.ok(Math.abs(T.lengthKm(part) - 0.5) < 0.002, String(T.lengthKm(part)));
  assert.ok(Math.abs(part[0][0] - (8 + 0.01 * 0.5 / 0.7655)) < 2e-5 && part[0][1] === 46.5, JSON.stringify(part[0]));
  const at = T.sliceLine(LINE, 1.0, 1.0);
  assert.ok(at.length >= 1 && at[0][0] === 8.01 && Math.abs(at[0][1] - (46.5 + (1.0 - 0.7655) / 111.19)) < 3e-5, JSON.stringify(at));
});

t('Saison nach der Höhe des höchsten Punkts: im Tal das ganze Jahr, auf 2200 m von Ende Juni bis Anfang Oktober', () => {
  const dez = new Date(2026, 11, 7), aug = new Date(2026, 7, 15), jun10 = new Date(2026, 5, 10), jun25 = new Date(2026, 5, 25);
  let s = T.season(620, dez);
  assert.ok(s.always && s.open && /ganze Jahr/.test(s.text) && s.month === 'Dezember', JSON.stringify(s));
  s = T.season(2168, dez);
  assert.ok(!s.always && !s.open && /Ende Juni bis Anfang Oktober/.test(s.text), JSON.stringify(s));
  assert.ok(T.season(2168, aug).open && T.season(2168, aug).month === 'August');
  assert.ok(!T.season(2168, jun10).open && T.season(2168, jun25).open, 'Ende Juni beginnt die Zeit');
  assert.ok(T.season(1400, new Date(2026, 3, 20)).open && !T.season(1400, new Date(2026, 10, 25)).open);
  assert.ok(T.season(1800, new Date(2026, 9, 20)).open && /Ende Mai bis Ende Oktober/.test(T.season(1800, aug).text));
  assert.ok(/Juli bis September/.test(T.season(2700, aug).text) && T.season(2700, aug).open && !T.season(2700, new Date(2026, 9, 5)).open);
  s = T.season(3300, aug);
  assert.ok(!s.open && !s.always && /hochalpin/.test(s.text), JSON.stringify(s));
  assert.strictEqual(T.season(null, aug), null); assert.strictEqual(T.season(NaN, aug), null);
});

t('Schneehöhe als Text, gerundet wie man sie sagt', () => {
  assert.strictEqual(T.snowText(0), 'kein Schnee'); assert.strictEqual(T.snowText(0.012), 'kein Schnee');
  assert.strictEqual(T.snowText(0.06), 'rund 6 cm Schnee'); assert.strictEqual(T.snowText(0.42), 'rund 40 cm Schnee');
  assert.strictEqual(T.snowText(1.87), 'rund 190 cm Schnee');
  assert.strictEqual(T.snowText(null), ''); assert.strictEqual(T.snowText(-1), ''); assert.strictEqual(T.snowText(NaN), '');
});

t('Jede Kategorie hat ihre Anforderungen', () => {
  assert.deepStrictEqual(Object.keys(T.DEMANDS).sort(), T.KINDS.map(k => k.id).sort());
  assert.ok(/Trittsicherheit/.test(T.DEMANDS.mountain_hiking) && /Kletterstellen/.test(T.DEMANDS.alpine_hiking) && /Keine besonderen/.test(T.DEMANDS.hiking));
});

t('Wanderland Schweiz: Routen ohne Doppelte, nach Nummer geordnet; Unbrauchbares fällt weg', () => {
  const r = T.routesOf([
    { featureId: '38.15', attributes: { chmobil_title: 'ViaBerna  (Schynige Platte - Grindelwald, First)', chmobil_route_number: 38 } },
    { featureId: '1.01', attributes: { chmobil_title: 'Via Alpina', chmobil_route_number: 1 } },
    { featureId: '38.15', attributes: { chmobil_title: 'ViaBerna (Schynige Platte - Grindelwald, First)', chmobil_route_number: 38 } },
    { id: 777, attributes: { label: 'Lokale Runde' } },
    { featureId: '5', attributes: {} }, { attributes: { chmobil_title: 'Ohne Kennung' } }, {}
  ]);
  assert.deepStrictEqual(r, [{ id: '1.01', title: 'Via Alpina', nr: '1' }, { id: '38.15', title: 'ViaBerna (Schynige Platte - Grindelwald, First)', nr: '38' }, { id: '777', title: 'Lokale Runde', nr: '' }]);
  assert.deepStrictEqual(T.routesOf(null), []); assert.deepStrictEqual(T.routesOf([]), []);
});

t('Sperrungen und Umleitungen: Sperrungen zuerst, Text ohne HTML, nur https-Verweise, Doppelte fallen weg', () => {
  const res = [
    { attributes: { sperrungen_type_de: 'Umleitung', title_de: 'Umleitung über die Alp', duration_de: 'bis auf Weiteres', reason_de: 'Felssturz', abstract_de: 'Die Umleitung ist signalisiert.', content_provider_de: 'Berner Wanderwege', url1_link_de: 'javascript:alert(1)' } },
    { attributes: { sperrungen_type_de: 'Sperrung', title_de: 'First – Grat: im Winter gesperrt', duration_de: '01.11.2026 – 31.05.2027', reason_de: 'Lawinengefahr',
      abstract_de: '<p>Der Alpinwanderweg ist im Winter <b>gesperrt</b>.&nbsp;Bitte die Signalisation beachten.</p>', content_provider_de: 'Berner Wanderwege', url1_link_de: 'https://example.org/sperrung' } },
    { attributes: { sperrungen_type_de: 'Sperrung', title_de: 'First – Grat: im Winter gesperrt', duration_de: '01.11.2026 – 31.05.2027' } },
    { attributes: { title_de: 'Nur ein Titel', url1_link_de: 'http://example.org/unsicher' } },
    { attributes: {} }, {}
  ];
  const c = T.closuresOf(res);
  assert.deepStrictEqual(c.map(x => [x.type, x.closed, x.title]), [['Sperrung', true, 'First – Grat: im Winter gesperrt'], ['Umleitung', false, 'Umleitung über die Alp'], ['Meldung', false, 'Nur ein Titel']]);
  assert.strictEqual(c[0].text, 'Der Alpinwanderweg ist im Winter gesperrt. Bitte die Signalisation beachten.');
  assert.strictEqual(c[0].url, 'https://example.org/sperrung'); assert.strictEqual(c[1].url, ''); assert.strictEqual(c[2].url, '');
  assert.deepStrictEqual([c[0].when, c[0].reason, c[0].by], ['01.11.2026 – 31.05.2027', 'Lawinengefahr', 'Berner Wanderwege']);
  const long = T.closuresOf([{ attributes: { sperrungen_type_de: 'Sperrung', abstract_de: 'Wort '.repeat(200) } }])[0];
  assert.ok(long.text.length <= 260 && / …$/.test(long.text), long.text.length + ' ' + long.text.slice(-12));
  assert.deepStrictEqual(T.closuresOf(null), []);
});

t('OpenStreetMap am Weg: Name des längsten Wegs, Schwierigkeit, Sicherungen, Gefahren, Routen; wer nur kreuzt, zählt nicht', () => {
  const pts = [[8.0580, 46.6390], [8.0570, 46.6460], [8.0555, 46.6530], [8.0545, 46.6590]], geo = l => l.map(p => ({ lat: p[1], lon: p[0] }));
  const f = T.osmFacts([
    { type: 'way', id: 1, tags: { highway: 'path', name: 'Firstweg', sac_scale: 'demanding_mountain_hiking', trail_visibility: 'intermediate', assisted_trail: 'yes', hazard: 'falling_rocks;unbekannt' }, geometry: geo(pts.slice(0, 3)) },
    { type: 'way', id: 2, tags: { highway: 'path', name: 'Kurzes Stück', sac_scale: 'mountain_hiking', ladder: 'yes', ford: 'yes' }, geometry: geo(pts.slice(2)) },
    { type: 'way', id: 3, tags: { highway: 'track', name: 'Alpstrasse', sac_scale: 'difficult_alpine_hiking', hazard: 'avalanche', foot: 'no' }, geometry: geo([[8.0500, 46.6460], [8.0570, 46.6460], [8.0640, 46.6460]]) },
    { type: 'way', id: 4, tags: { highway: 'path', name: 'Ohne Verlauf' } },
    { type: 'relation', id: 5, tags: { route: 'hiking', name: 'Bärentrek', network: 'rwn', ref: 'BT' } },
    { type: 'relation', id: 6, tags: { route: 'hiking', name: 'Bärentrek', network: 'rwn' } },
    { type: 'relation', id: 7, tags: { route: 'foot', from: 'Bort', to: 'First' } },
    { type: 'relation', id: 8, tags: { route: 'bicycle', name: 'Velotour' } },
    { type: 'node', id: 9, tags: { name: 'Punkt' } }, null
  ], pts);
  assert.strictEqual(f.name, 'Firstweg');
  assert.deepStrictEqual(f.sac, [2, 3]); assert.strictEqual(f.sacText, 'T2 bis T3');
  assert.deepStrictEqual(f.marks, ['Sicherungen (Ketten, Tritte)', 'Leiter', 'Furt (Bach ohne Brücke)', 'Wegspur stellenweise undeutlich']);
  assert.deepStrictEqual(f.hazards, ['Steinschlag']);
  assert.strictEqual(f.closed, ''); assert.strictEqual(f.seasonal, '');
  assert.deepStrictEqual(f.routes, [{ name: 'Bärentrek', ref: 'BT', net: 'regional' }, { name: 'Bort – First', ref: '', net: '' }]);
  const one = T.osmFacts([{ type: 'way', id: 1, tags: { highway: 'path', sac_scale: 'alpine_hiking', trail_visibility: 'bad', seasonal: 'summer' }, geometry: geo(pts) }], pts);
  assert.deepStrictEqual([one.name, one.sacText, one.seasonal, one.marks.join()], ['', 'T4, Alpinwandern', 'nur im Sommer', 'Wegspur schlecht sichtbar']);
  const cond = T.osmFacts([{ type: 'way', id: 1, tags: { highway: 'path', 'foot:conditional': 'no @ (Nov 1-May 31)', access: 'no' }, geometry: geo(pts) }], pts);
  assert.deepStrictEqual([cond.seasonal, cond.closed], ['gesperrt Nov 1-May 31', 'für Fussgänger gesperrt']);
  const none = T.osmFacts([], pts);
  assert.deepStrictEqual(none, { name: '', sac: null, sacText: '', marks: [], hazards: [], seasonal: '', closed: '', routes: [], posts: [] });
  assert.deepStrictEqual(T.osmFacts(null, pts).routes, []);
});

t('Fotos aus Wikimedia Commons: nur JPEG mit Aufnahmeort nahe am Weg, die nächsten zuerst, Urheber ohne HTML', () => {
  const pts = [[8.0580, 46.6390], [8.0570, 46.6460], [8.0555, 46.6530]];
  const page = (title, lon, lat, mime, by, extra) => ({ title: 'File:' + title, coordinates: lon === null ? undefined : [{ lat, lon }],
    imageinfo: [Object.assign({ thumburl: 'https://upload.wikimedia.org/wikipedia/commons/thumb/a/ab/x.jpg/330px-x.jpg', thumbwidth: 330, thumbheight: 220,
      descriptionurl: 'https://commons.wikimedia.org/wiki/File:x.jpg', mime, extmetadata: { Artist: { value: by }, LicenseShortName: { value: 'CC BY-SA 4.0' } } }, extra || {})] });
  const list = T.photosOf({
    a: page('Bort_Blick_zum_Eiger.jpg', 8.0590, 46.6460, 'image/jpeg', 'B. Beispiel'),
    b: page('Weg zur First.JPG', 8.0559, 46.6530, 'image/jpeg', '<a href="//commons.wikimedia.org/wiki/User:Muster">A. Muster</a>'),
    c: page('Weit weg.jpg', 8.0660, 46.6460, 'image/jpeg', 'C'),
    d: page('Karte.png', 8.0570, 46.6460, 'image/png', 'D'),
    e: page('Ohne Ort.jpg', null, null, 'image/jpeg', 'E'),
    f: page('Fremder Server.jpg', 8.0570, 46.6460, 'image/jpeg', 'F', { thumburl: 'https://example.org/bild.jpg' }),
    g: page('Schmal.jpg', 8.0570, 46.6460, 'image/jpeg', 'G', { thumbwidth: 100, thumbheight: 330 }),
    h: { title: 'File:Leer.jpg' }
  }, pts, 250, 4);
  assert.deepStrictEqual(list.map(p => [p.title, p.by, p.license]), [['Weg zur First', 'A. Muster', 'CC BY-SA 4.0'], ['Bort Blick zum Eiger', 'B. Beispiel', 'CC BY-SA 4.0']]);
  assert.ok(list[0].m < 40 && list[1].m > 120 && list[1].m < 190, list.map(p => p.m).join());
  assert.ok(list.every(p => /^https:\/\/upload\.wikimedia\.org\//.test(p.thumb) && /^https:\/\/commons\.wikimedia\.org\//.test(p.page)));
  assert.deepStrictEqual(T.photosOf(null, pts, 250, 4), []); assert.deepStrictEqual(T.photosOf({}, pts, 250, 4), []);
  const many = {}; for (let i = 0; i < 9; i++) many['p' + i] = page('Bild ' + i + '.jpg', 8.0570 + i * 1e-4, 46.6460, 'image/jpeg', 'X');
  assert.strictEqual(T.photosOf(many, pts, 250, 4).length, 4); assert.strictEqual(T.photosOf(many, pts, 250).length, 4);
});

if (H.trailOsm) t('Beispieldaten der Browser-Prüfung: Firstweg mit Sicherungen und Steinschlag, zwei Fotos, eine Sperrung vor der Umleitung', () => {
  const VTW = require('./vtworld.js'), P = VTW.P, B = [P.j1, P.b1, P.b2, P.first], D = [P.first, P.d1, P.grat];
  const b = T.osmFacts(H.trailOsm(46.65), B);
  assert.deepStrictEqual([b.name, b.sacText, b.marks.join('|'), b.hazards.join('|'), b.routes.map(r => r.name + ':' + r.net).join('|')],
    ['Firstweg', 'T3, anspruchsvolles Bergwandern', 'Sicherungen (Ketten, Tritte)|Leiter|Wegspur stellenweise undeutlich', 'Steinschlag', 'Bärentrek:regional|Via Alpina:international']);
  const d = T.osmFacts(H.trailOsm(46.667), D);
  assert.deepStrictEqual([d.name, d.sacText, d.seasonal, d.marks.join('|')], ['', 'T4, Alpinwandern', 'nur im Sommer', 'Wegspur schlecht sichtbar']);
  const ph = T.photosOf(H.commonsPages(46.65).query.pages, B, 250, 4);
  assert.deepStrictEqual(ph.map(p => [p.title, p.by, p.license]), [['Weg zur First', 'A. Muster', 'CC BY-SA 4.0'], ['Bort Blick zum Eiger', 'B. Beispiel', 'CC BY 2.0']]);
  assert.deepStrictEqual(T.routesOf(H.trailRoutes()).map(r => r.nr + ' ' + r.title), ['1 Via Alpina', '38 ViaBerna (Schynige Platte - Grindelwald, First)']);
  const c = T.closuresOf(H.trailClosures());
  assert.deepStrictEqual(c.map(x => [x.type, x.closed, x.url]), [['Sperrung', true, 'https://example.org/sperrung-first-grat'], ['Umleitung', false, '']]);
  assert.strictEqual(c[0].text, 'Der Alpinwanderweg ist im Winter gesperrt. Bitte die Signalisation vor Ort beachten.');
});

t('Wegweiser aus OpenStreetMap geben einem Abschnitt ohne Namen seinen Verlauf: an beiden Enden, nicht zu weit weg, nicht derselbe', () => {
  const pts = [[8.0545, 46.6590], [8.0560, 46.6640], [8.0590, 46.6700]];
  const els = [
    { type: 'node', id: 1, lat: 46.6592, lon: 8.0547, tags: { tourism: 'information', information: 'guidepost', name: 'First' } },
    { type: 'node', id: 2, lat: 46.6592, lon: 8.0548, tags: { tourism: 'information', information: 'guidepost', name: 'First' } },          // doppelt erfasst
    { type: 'node', id: 3, lat: 46.6701, lon: 8.0593, tags: { tourism: 'information', information: 'guidepost', name: '  Gratsattel ' } },
    { type: 'node', id: 4, lat: 46.6650, lon: 8.0700, tags: { tourism: 'information', information: 'guidepost', name: 'Weit weg' } },
    { type: 'node', id: 5, lat: 46.6600, lon: 8.0550, tags: { tourism: 'information', information: 'board', name: 'Tafel' } },          // kein Wegweiser
    { type: 'node', id: 6, lat: 46.6600, lon: 8.0550, tags: { information: 'guidepost' } }          // ohne Namen
  ];
  const o = T.osmFacts(els, pts);
  assert.deepStrictEqual(o.posts.map(p => p.name), ['First', 'Gratsattel', 'Weit weg']);
  assert.deepStrictEqual(T.signEnds(o.posts, pts), ['First', 'Gratsattel']);
  assert.deepStrictEqual(T.signEnds(o.posts, pts.slice().reverse()), ['Gratsattel', 'First']);
  assert.strictEqual(T.signEnds(o.posts.filter(p => p.name !== 'Gratsattel'), pts), null);          // nur an einem Ende
  assert.strictEqual(T.signEnds([{ name: 'First', lon: 8.0545, lat: 46.6590 }, { name: 'First', lon: 8.0590, lat: 46.6700 }], pts), null);          // derselbe Name
  assert.strictEqual(T.signEnds([], pts), null);
});

console.log('\n' + n + ' Prüfungen bestanden' + (process.exitCode ? ', es gibt Fehler' : ''));
