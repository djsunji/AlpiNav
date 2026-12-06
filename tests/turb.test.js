/* Leeturbulenz und Rotoren: Wind der Bergstationen, Windfeld, Lee im Gelände, Bild und Befund. node tests/turb.test.js */
'use strict';
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const T = require('../src/turb.js');
const STATIONS = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'src', 'stations.js'), 'utf8').replace(/^[\s\S]*?=\s*/, '').replace(/;\s*$/, ''));
let n = 0;
const t = (name, fn) => { try { fn(); n++; console.log('ok      ' + name); } catch (e) { console.log('FEHLER  ' + name + '\n        ' + e.message); process.exitCode = 1; } };
const NOW = Date.UTC(2026, 11, 6, 14, 0);
const obsAll = (dir, kt, gust) => { const o = {}; STATIONS.forEach(s => { o[s[0]] = { id: s[0], time: NOW, wdir: dir, wkt: kt, gkt: gust }; }); return o; };

/* Gelände zum Prüfen: eine Ebene auf 500 m, darin ein Kamm von Süden nach Norden (2500 m, Flanken 4 km breit) bei 8.0° Ost,
 * und ein niedriger Hügel (620 m) bei 8.6° Ost. Raster von rund 500 m. */
const DX = 0.0066, DY = 0.0045, NX = 240, NY = 120, X0 = 7.3, Y0 = 46.6;
const terrain = () => {
  const z = new Float32Array(NX * NY), kx = 111.32 * Math.cos(46.87 * Math.PI / 180);
  for (let j = 0; j < NY; j++) for (let i = 0; i < NX; i++) {
    const lon = X0 + i * DX, dRidge = Math.abs(lon - 8.0) * kx, dHill = Math.abs(lon - 8.6) * kx;
    z[j * NX + i] = 500 + Math.max(0, 2000 * (1 - dRidge / 4)) + Math.max(0, 120 * (1 - dHill / 1.5));
  }
  return { x0: X0, y0: Y0, dx: DX, dy: DY, nx: NX, ny: NY, z };
};
const cell = (lon, lat) => Math.round((lat - Y0) / DY) * NX + Math.round((lon - X0) / DX);

t('Nur exponierte Stationen mit frischem Wind zählen', () => {
  const obs = obsAll(270, 30, 45);
  const w = T.winds(STATIONS, obs, NOW);
  assert.strictEqual(w.length, Object.keys(T.EXPOSED).length, 'alle exponierten Stationen stehen in der Stationsliste');
  assert.ok(w.every(x => T.EXPOSED[x.id]) && !w.some(x => x.id === 'SAM' || x.id === 'KLO'));
  const sae = w.find(x => x.id === 'SAE');
  assert.deepStrictEqual([sae.name, sae.alt, sae.dir, sae.kt, sae.gust], ['Säntis', 2513, 270, 30, 45]);
  obs.SAE.time = NOW - 2 * 3600000; obs.JUN.wkt = null; obs.PIL.wdir = null; obs.TIT = { time: NOW, wdir: null, wkt: 1.2, gkt: null };
  const w2 = T.winds(STATIONS, obs, NOW);
  assert.ok(!w2.some(x => x.id === 'SAE'), 'alter Wert'); assert.ok(!w2.some(x => x.id === 'JUN'), 'kein Wind gemessen'); assert.ok(!w2.some(x => x.id === 'PIL'), 'Wind ohne Richtung');
  assert.deepStrictEqual([w2.find(x => x.id === 'TIT').kt, w2.find(x => x.id === 'TIT').gust], [1.2, 1.2], 'Windstille ohne Richtung zählt');
  assert.deepStrictEqual(T.winds(STATIONS, {}, NOW), []); assert.deepStrictEqual(T.winds(null, null, NOW), []);
});

t('Windfeld: gleicher Wind überall bleibt gleich, nahe Stationen auf gleicher Höhe zählen mehr', () => {
  const f = T.windField(T.winds(STATIONS, obsAll(300, 28, 40), NOW));
  const a = f.at(8.2, 46.9, 2200);
  assert.ok(Math.abs(a.dir - 300) < 0.5 && Math.abs(a.kt - 28) < 0.1 && Math.abs(a.gust - 40) < 0.1, JSON.stringify(a));
  // Säntis stürmisch aus West, alle anderen schwach aus Süd
  const obs = obsAll(180, 6, 9); obs.SAE = { time: NOW, wdir: 270, wkt: 50, gkt: 70 };
  const g = T.windField(T.winds(STATIONS, obs, NOW));
  const near = g.at(9.34, 47.25, 2500), far = g.at(7.0, 46.2, 2500), below = g.at(9.34, 47.25, 900);
  assert.ok(near.kt > 30 && Math.abs(near.dir - 270) < 20, 'am Säntis: ' + JSON.stringify(near));
  assert.ok(far.kt < 9 && Math.abs(far.dir - 180) < 12, 'im Wallis: ' + JSON.stringify(far));
  assert.ok(below.kt < near.kt - 8, 'tief unter dem Gipfel zählt er weniger: ' + JSON.stringify(below));
  assert.strictEqual(T.windField([]).n, 0);
});

t('Westwind über einen Kamm: Turbulenz im Osten des Kamms, nicht im Westen, Rotoren am steilen Leehang', () => {
  const f = T.windField(T.winds(STATIONS, obsAll(270, 30, 44), NOW)), r = T.analyse(terrain(), f);
  const lee = cell(8.03, 46.87), luv = cell(7.97, 46.87), far = cell(8.14, 46.87), crest = cell(8.0, 46.87), plain = cell(7.5, 46.87);
  assert.strictEqual(r.level[lee], 2, 'gleich hinter dem Kamm: stark (33 kt mit Böen)');
  assert.strictEqual(r.level[luv], 0, 'auf der Luvseite nichts'); assert.strictEqual(r.level[crest], 0, 'auf dem Kamm nichts'); assert.strictEqual(r.level[plain], 0);
  assert.strictEqual(r.rotor[lee], 1, 'steiler Leehang: Rotor möglich');
  assert.strictEqual(r.level[far], 0, '10 km hinter dem Kamm ist die Suche zu Ende');
  assert.strictEqual(r.level[cell(8.09, 46.87)], 2, '7 km hinter dem Kamm im Tal: der Kamm steht noch über 9° hoch');
  assert.strictEqual(r.rotor[cell(8.09, 46.87)], 0, 'aber unter 17°: kein Rotor mehr');
  assert.strictEqual(r.rotor[cell(8.065, 46.87)], 1, '5 km hinter dem Kamm steht er über 17° hoch');
  // der kleine Hügel: 120 m hoch und flach, weder Lee noch Rotor
  assert.strictEqual(r.rotor[cell(8.605, 46.87)], 0); assert.strictEqual(r.level[cell(8.61, 46.87)], 0);
  assert.ok(r.count[2] > 1500 && r.count[1] === 0 && r.count[3] === 0, JSON.stringify(r.count));
  assert.ok(r.rotors > 800 && r.zones.length >= 5, r.rotors + ' / ' + r.zones.length);
  const zn = r.zones[0];
  assert.ok(zn.lon > 8.0 && zn.lon < 8.11 && zn.crest > 2300 && zn.crest <= 2500 && Math.abs(zn.dir - 270) < 2 && zn.kt === 30 && zn.gust === 44 && zn.level === 2 && zn.n >= 3, JSON.stringify(zn));
});

t('Dreht der Wind auf Ost, liegt das Lee im Westen', () => {
  const f = T.windField(T.winds(STATIONS, obsAll(90, 30, 44), NOW)), r = T.analyse(terrain(), f);
  assert.strictEqual(r.level[cell(7.97, 46.87)], 2); assert.strictEqual(r.level[cell(8.03, 46.87)], 0);
  const s = T.analyse(terrain(), T.windField(T.winds(STATIONS, obsAll(180, 30, 44), NOW)));
  assert.strictEqual(s.count[1] + s.count[2] + s.count[3], 0, 'Wind längs des Kamms: kein Lee');
});

t('Die Stufe folgt dem Wind auf Kammhöhe: schwach nichts, mässig, stark, sehr stark', () => {
  const lee = cell(8.03, 46.87), run = (kt, gust) => T.analyse(terrain(), T.windField(T.winds(STATIONS, obsAll(270, kt, gust), NOW)));
  assert.strictEqual(run(8, 12).level[lee], 0); assert.strictEqual(run(8, 12).rotors, 0);
  assert.strictEqual(run(17, 22).level[lee], 1); assert.strictEqual(run(17, 22).rotor[lee], 0, 'unter 22 kt kein Rotor');
  assert.strictEqual(run(12, 32).level[lee], 1, 'Böen zählen zu drei Vierteln: 24 kt');
  assert.strictEqual(run(30, 40).level[lee], 2);
  assert.strictEqual(run(42, 60).level[lee], 3); assert.strictEqual(run(42, 60).rotor[lee], 1);
  assert.deepStrictEqual([T.levelOf(14.9), T.levelOf(15), T.levelOf(25), T.levelOf(38)], [0, 1, 2, 3]);
});

t('Ohne Wind oder ohne Höhen bleibt alles leer', () => {
  const r = T.analyse(terrain(), T.windField([]));
  assert.strictEqual(r.count.join(), '0,0,0,0'); assert.deepStrictEqual(r.zones, []);
  const tr = terrain(); tr.z.fill(NaN);
  assert.strictEqual(T.analyse(tr, T.windField(T.winds(STATIONS, obsAll(270, 40, 60), NOW))).count.join(), '0,0,0,0');
});

t('Bild: Farbe der Stufe im Lee, durchsichtig sonst, Norden oben', () => {
  const tr = terrain();
  // nur in der Nordhälfte steht der Kamm
  for (let j = 0; j < NY / 2; j++) for (let i = 0; i < NX; i++) tr.z[j * NX + i] = 500;
  const r = T.analyse(tr, T.windField(T.winds(STATIONS, obsAll(270, 30, 44), NOW))), img = T.rgba(r);
  assert.strictEqual(img.width, NX); assert.strictEqual(img.height, NY); assert.ok(img.any);
  const px = (lon, lat) => { const i = Math.round((lon - X0) / DX), j = Math.round((lat - Y0) / DY), o = ((NY - 1 - j) * NX + i) * 4; return Array.from(img.data.slice(o, o + 4)); };
  const north = px(8.03, Y0 + DY * 90), south = px(8.03, Y0 + DY * 20), luv = px(7.97, Y0 + DY * 90);
  assert.deepStrictEqual(north.slice(0, 3), [255, 140, 26], 'orange für stark'); assert.strictEqual(north[3], 102, 'durchscheinend: 40 % Deckkraft');
  assert.deepStrictEqual(south, [0, 0, 0, 0]); assert.deepStrictEqual(luv, [0, 0, 0, 0]);
  assert.strictEqual(T.rgba(T.analyse(terrain(), T.windField([]))).any, false);
});

t('Befund: stärkste Station, Richtung in Worten, Stufe nach der Fläche im Lee', () => {
  const list = T.winds(STATIONS, Object.assign(obsAll(270, 30, 44), { SAE: { time: NOW, wdir: 315, wkt: 41, gkt: 63 } }), NOW);
  const r = T.analyse(terrain(), T.windField(T.winds(STATIONS, obsAll(270, 30, 44), NOW)));
  const s = T.summary(r, list);
  assert.strictEqual(s.level, 2); assert.strictEqual(s.top.id, 'SAE');
  assert.strictEqual(s.text, 'Starker Wind an den Kämmen, bis 41 kt aus Nordwest, Böen 63 kt (Säntis): im Lee starke Turbulenz, an steilen Leehängen Rotoren möglich.');
  const calm = T.winds(STATIONS, obsAll(200, 6, 8), NOW);
  assert.strictEqual(T.summary(T.analyse(terrain(), T.windField(calm)), calm).text, 'Wind an den Bergstationen bis 6 kt aus Süd (' + calm[0].name + '): im Lee ist kaum Turbulenz zu erwarten.');
  assert.strictEqual(T.summary(null, []).text, 'Von den Bergstationen liegen keine Windwerte vor.');
  assert.deepStrictEqual([0, 22, 23, 90, 180, 225, 270, 315, 359].map(T.compass), ['Nord', 'Nord', 'Nordost', 'Ost', 'Süd', 'Südwest', 'West', 'Nordwest', 'Nord']);
});

console.log('\n' + n + ' Prüfungen bestanden' + (process.exitCode ? ', es gibt Fehler' : ''));
