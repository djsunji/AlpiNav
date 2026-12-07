/* Hochnebel aus Messwerten: Zeichen der Stationen, Obergrenze, Bestätigung, Ausdehnung. node tests/fog.test.js */
'use strict';
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const F = require('../src/fog.js');
const STATIONS = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'src', 'stations.js'), 'utf8').replace(/^[\s\S]*?=\s*/, '').replace(/;\s*$/, ''));
let n = 0;
const t = (name, fn) => { try { fn(); n++; console.log('ok      ' + name); } catch (e) { console.log('FEHLER  ' + name + '\n        ' + e.message); process.exitCode = 1; } };

const NOON = Date.UTC(2026, 11, 6, 11, 20), AFTERNOON = Date.UTC(2026, 11, 6, 14, 7), NIGHT = Date.UTC(2026, 11, 6, 22, 0);
const UNDER = { t: 1, td: -0.5, rh: 90, sun: 0, rain: 0 }, ABOVE = { t: 6, td: -12, rh: 26, sun: 10, rain: 0 };
/* Messwerte für alle Stationen: rule(Station, Landesteil) liefert die Werte oder null (Station fehlt) */
const obsFor = (when, rule) => {
  const o = {};
  STATIONS.forEach(s => { const v = rule({ id: s[0], lon: s[2], lat: s[3], alt: s[4] }, F.regionOf(s[2], s[3])); if (v) o[s[0]] = Object.assign({ id: s[0], time: when }, v); });
  return o;
};
const seaOfFog = (when, top) => obsFor(when, (s, r) => r === 'nord' ? (s.alt < top ? UNDER : ABOVE) : ABOVE);
const ZRH = { id: 'LSZH', lon: 8.549, lat: 47.458, elev: 432 }, GVA = { id: 'LSGG', lon: 6.109, lat: 46.238, elev: 430 }, BRN = { id: 'LSZB', lon: 7.497, lat: 46.914, elev: 510 },
  SIR = { id: 'LSGS', lon: 7.327, lat: 46.219, elev: 482 }, LUG = { id: 'LSZA', lon: 8.910, lat: 46.004, elev: 279 }, SMV = { id: 'LSZS', lon: 9.884, lat: 46.534, elev: 1707 };
const ap = (a, ceil) => Object.assign({}, a, { ceil: ceil });

t('Landesteile: Alpennordseite, Alpensüdseite, Wallis und Graubünden', () => {
  const want = { KLO: 'nord', GVE: 'nord', BAS: 'nord', ALT: 'nord', GLA: 'nord', ELM: 'nord', INT: 'nord', ABO: 'nord', GRH: 'nord', ANT: 'nord', GUE: 'nord', RAG: 'nord', SRS: 'nord', AIG: 'nord', CDM: 'nord', DIA: 'nord',
    LUG: 'sued', OTL: 'sued', PIO: 'sued', ROE: 'sued', SBE: 'sued', ROB: 'sued', VIO: 'sued', COM: 'sued', GRO: 'sued',
    SIO: 'wallis', VIS: 'wallis', ULR: 'wallis', MVE: 'wallis', ZER: 'wallis', BLA: 'wallis', EGH: 'wallis', GSB: 'wallis', MOB: 'wallis', MAR: 'wallis', EVI: 'wallis',
    CHU: 'gr', DAV: 'gr', SAM: 'gr', SCU: 'gr', DIS: 'gr', VLS: 'gr', AND: 'gr', SIA: 'gr', ARO: 'gr' };
  const byId = {}; STATIONS.forEach(s => { byId[s[0]] = s; });
  Object.keys(want).forEach(id => { assert.ok(byId[id], id + ' fehlt in der Stationsliste'); assert.strictEqual(F.regionOf(byId[id][2], byId[id][3]), want[id], id); });
  assert.strictEqual(F.regionOf(7.37, 45.74), 'sued', 'Aosta liegt südlich des Hauptkamms');
});

t('Sonnenhöhe: Mittag und Nachmittag im Dezember, Mittag im Juni, Nacht', () => {
  const near = (v, w, d) => assert.ok(Math.abs(v - w) <= d, v + ' statt ' + w);
  near(F.sunElev(NOON, 8.55, 47.38), 20.1, 0.6);
  near(F.sunElev(AFTERNOON, 8.55, 47.38), 10.9, 0.7);
  near(F.sunElev(Date.UTC(2026, 5, 21, 11, 28), 8.55, 47.38), 66.0, 0.6);
  assert.ok(F.sunElev(NIGHT, 8.55, 47.38) < -30);
});

t('Feuchte unter null Grad zählt bezogen auf Eis', () => {
  assert.strictEqual(F.rhEff(80, 5), 80);
  assert.ok(Math.abs(F.rhEff(91, -10) - 100) < 0.6, String(F.rhEff(91, -10)));
  assert.ok(F.rhEff(60, -10) > 65 && F.rhEff(60, -10) < 67);
  assert.strictEqual(F.rhEff(null, 2), null);
});

t('Zeichen einer Station: Sonne heisst darüber, feucht ohne Sonne darunter, sonst unbekannt', () => {
  assert.deepStrictEqual(F.classify({ t: 5, td: -10, rh: 30, sun: 10 }, 20, null), { f: -1, w: 1, cloud: false });
  assert.deepStrictEqual(F.classify({ t: 1, td: 0, rh: 93, sun: 8 }, 20, null), { f: -1, w: 1, cloud: false }, 'Sonne schlägt Feuchte');
  assert.deepStrictEqual(F.classify(UNDER, 20, null), { f: 1, w: 1, cloud: false });
  assert.strictEqual(F.classify({ t: 1, td: 0.9, rh: 99, sun: 0 }, 20, null).cloud, true);
  assert.strictEqual(F.classify({ t: 4, td: -1, rh: 70, sun: 0 }, 20, null).w, 0.5, 'mässig feucht ohne Sonne: schwaches Zeichen');
  assert.strictEqual(F.classify({ t: 4, td: -4, rh: 55, sun: 0 }, 20, null), null, 'trocken, aber keine Sonne: unbekannt');
  assert.strictEqual(F.classify({ t: 4, td: -4, rh: 55, sun: 3 }, 20, null).f, -1);
  // tiefe Sonne und Nacht: das Modell entscheidet
  assert.strictEqual(F.classify(UNDER, 10, null).w, 0.5);
  assert.strictEqual(F.classify(UNDER, 10, 0.9).w, 1);
  assert.strictEqual(F.classify(UNDER, 10, 0.05), null, 'im Schatten eines Bergs, das Modell hat dort keine Wolken');
  assert.strictEqual(F.classify(UNDER, -30, 0.9).w, 1);
  assert.strictEqual(F.classify({ t: 3, td: -9, rh: 40, sun: 0 }, -30, null).f, -1, 'nachts trocken: darüber');
  assert.strictEqual(F.classify({ t: 3, td: 0, rh: 80, sun: 0 }, -30, 0.9), null, 'nachts nur mässig feucht: unbekannt');
  assert.strictEqual(F.classify({ t: null, td: null, rh: null, sun: null }, 20, null), null);
  assert.strictEqual(F.classify(null, 20, null), null);
});

t('Nebelmeer am Mittag: Obergrenze zwischen der höchsten Station darunter und der tiefsten darüber', () => {
  const r = F.analyse({ stations: STATIONS, obs: seaOfFog(NOON, 1100), now: NOON, airports: [ap(ZRH, 432 + 300), ap(GVA, 430 + 360), ap(BRN, 510 + 240)] });
  assert.ok(r.any, 'keine Decke gefunden');
  assert.deepStrictEqual(r.decks.map(d => d.id), ['nord']);
  const d = r.regions.nord;
  assert.strictEqual(d.lo, 1097, 'Bantiger liegt als höchste Station darunter'); assert.strictEqual(d.hi, 1145);
  assert.strictEqual(d.top, 1121);
  assert.strictEqual(d.confirm, 'metar'); assert.strictEqual(d.baseFrom, 'metar');
  assert.strictEqual(d.base, 750, 'Median der drei Flugplätze: 732, 750 und 790 m');
  assert.ok(d.under >= 40 && d.above >= 15, d.under + ' / ' + d.above);
  assert.strictEqual(r.regions.sued, null); assert.strictEqual(r.regions.wallis, null); assert.strictEqual(r.regions.gr, null);
  assert.ok(r.coverAt(8.55, 47.38) > 0.95, 'Zürich liegt unter der Decke');
  assert.ok(r.coverAt(7.46, 46.95) > 0.95, 'Bern auch');
  assert.strictEqual(r.coverAt(8.96, 46.0), 0, 'im Tessin gibt es keine Decke');
  assert.strictEqual(r.coverAt(7.33, 46.22), 0, 'im Wallis auch nicht');
  assert.strictEqual(r.topAt(8.55, 47.38), 1121); assert.strictEqual(r.topAt(8.96, 46.0), null);
  assert.strictEqual(F.describe(d), 'Alpennordseite: Obergrenze um 1100 m (3600 ft), Untergrenze um 750 m (2500 ft)');
});

t('Die Decke bedeckt nur einen Teil: im Westen frei, im Osten Nebel', () => {
  const obs = obsFor(NOON, (s, r) => r === 'nord' && s.alt < 900 && s.lon > 8.0 ? UNDER : ABOVE);
  const r = F.analyse({ stations: STATIONS, obs: obs, now: NOON, airports: [ap(ZRH, 700), ap(GVA, null), ap(BRN, null)] });
  assert.ok(r.regions.nord, 'keine Decke');
  assert.ok(r.regions.nord.top > 800 && r.regions.nord.top < 960, String(r.regions.nord.top));
  assert.ok(r.regions.nord.share < 0.7);
  assert.ok(r.coverAt(8.55, 47.38) > 0.9, 'Zürich darunter: ' + r.coverAt(8.55, 47.38));
  assert.ok(r.coverAt(6.14, 46.21) < 0.05, 'Genf frei: ' + r.coverAt(6.14, 46.21));
  assert.ok(r.coverAt(7.46, 46.95) < 0.3, 'Bern frei: ' + r.coverAt(7.46, 46.95));
});

t('Ein klarer Tag: keine Decke, auch wenn drei schattige Talstationen feucht und ohne Sonne sind', () => {
  const shade = { ELM: 1, GLA: 1, MER: 1 };
  const r = F.analyse({ stations: STATIONS, obs: obsFor(NOON, s => shade[s.id] ? UNDER : ABOVE), now: NOON, airports: [ap(ZRH, null), ap(GVA, null), ap(BRN, null)] });
  assert.strictEqual(r.any, false);
  assert.strictEqual(r.coverAt(9.07, 47.03), 0);
});

t('Ein trüber, feuchter Tag ohne tiefe Wolkendecke: die Flugplätze widersprechen, keine Decke', () => {
  const obs = obsFor(NOON, s => s.alt < 1300 ? { t: 3, td: 0.5, rh: 84, sun: 0, rain: 0 } : { t: 0, td: -9, rh: 50, sun: 4, rain: 0 });
  const airports = [ap(ZRH, 432 + 2600), ap(GVA, 430 + 2700), ap(BRN, null)];
  assert.strictEqual(F.analyse({ stations: STATIONS, obs: obs, now: NOON, airports: airports }).regions.nord, null);
  // ohne METAR und ohne Modell bleibt die Decke unbestätigt
  assert.strictEqual(F.analyse({ stations: STATIONS, obs: obs, now: NOON, airports: [] }).regions.nord, null);
  // mit Modell, das dort tiefe Wolken rechnet, gilt sie
  const r = F.analyse({ stations: STATIONS, obs: obs, now: NOON, airports: [], model: () => 0.8 });
  assert.ok(r.regions.nord); assert.strictEqual(r.regions.nord.confirm, 'modell'); assert.strictEqual(r.regions.nord.baseFrom, '');
  assert.ok(Math.abs(r.regions.nord.top - r.regions.nord.base - 300) < 1);
});

t('Es regnet unter der Decke: das ist kein Hochnebel', () => {
  const obs = obsFor(NOON, (s, r) => r === 'nord' ? (s.alt < 1100 ? Object.assign({}, UNDER, { rain: s.lon > 7.5 ? 0.4 : 0 }) : ABOVE) : ABOVE);
  assert.strictEqual(F.analyse({ stations: STATIONS, obs: obs, now: NOON, airports: [ap(ZRH, 700)] }).regions.nord, null);
});

t('Bewölkt bis in die Höhe: ohne Stationen über der Decke und über 2300 m gibt es kein Nebelmeer', () => {
  const all = F.analyse({ stations: STATIONS, obs: obsFor(NOON, () => UNDER), now: NOON, airports: [ap(ZRH, 700)] });
  assert.strictEqual(all.any, false);
  const high = F.analyse({ stations: STATIONS, obs: obsFor(NOON, s => s.alt < 2600 ? UNDER : ABOVE), now: NOON, airports: [ap(ZRH, 700), ap(SIR, 900), ap(LUG, 700), ap(SMV, 1900)] });
  assert.strictEqual(high.any, false);
});

t('Am späten Nachmittag und in der Nacht zählt eine feuchte Station nur mit dem Modell oder halb', () => {
  const obs = seaOfFog(AFTERNOON, 1100);
  const withModel = F.analyse({ stations: STATIONS, obs: obs, now: AFTERNOON, airports: [ap(ZRH, 750)], model: (lon, lat) => F.regionOf(lon, lat) === 'nord' ? 0.9 : 0 });
  assert.ok(withModel.regions.nord && Math.abs(withModel.regions.nord.top - 1121) < 1, 'mit Modell: ' + JSON.stringify(withModel.regions.nord));
  const without = F.analyse({ stations: STATIONS, obs: obs, now: AFTERNOON, airports: [ap(ZRH, 750)] });
  assert.ok(without.regions.nord, 'ohne Modell reichen viele halbe Zeichen und das METAR');
  const clearModel = F.analyse({ stations: STATIONS, obs: obs, now: AFTERNOON, airports: [ap(ZRH, null)], model: () => 0.02 });
  assert.strictEqual(clearModel.any, false, 'das Modell hat nirgends tiefe Wolken, das METAR auch nicht');
  const night = obsFor(NIGHT, (s, r) => r === 'nord' && s.alt < 1100 ? { t: -1, td: -1.6, rh: 95, sun: 0, rain: 0 } : { t: 2, td: -14, rh: 28, sun: 0, rain: 0 });
  const rn = F.analyse({ stations: STATIONS, obs: night, now: NIGHT, airports: [ap(ZRH, 700), ap(GVA, 760)], model: (lon, lat) => F.regionOf(lon, lat) === 'nord' ? 0.85 : 0 });
  assert.ok(rn.regions.nord && Math.abs(rn.regions.nord.top - 1121) < 1);
  assert.strictEqual(rn.regions.nord.base, 730);
});

t('Wallis und Graubünden: nur mit einem METAR, das die Decke sieht', () => {
  const obs = obsFor(NOON, (s, r) => (r === 'wallis' || r === 'gr') && s.alt < 1700 ? UNDER : ABOVE);
  const no = F.analyse({ stations: STATIONS, obs: obs, now: NOON, airports: [ap(SIR, null)], model: () => 0.9 });
  assert.strictEqual(no.regions.wallis, null); assert.strictEqual(no.regions.gr, null);
  const yes = F.analyse({ stations: STATIONS, obs: obs, now: NOON, airports: [ap(SIR, 900)], model: () => 0.9 });
  assert.ok(yes.regions.wallis, 'Sion meldet die Decke'); assert.strictEqual(yes.regions.gr, null, 'Samedan liegt über 1700 m und zählt hier nicht');
  assert.ok(yes.regions.wallis.top > 1640 && yes.regions.wallis.top < 1850, String(yes.regions.wallis.top));
});

t('Alte und fehlende Messwerte zählen nicht', () => {
  const old = seaOfFog(NOON - 3 * 3600000, 1100);
  assert.strictEqual(F.analyse({ stations: STATIONS, obs: old, now: NOON, airports: [ap(ZRH, 700)] }).n, 0);
  assert.strictEqual(F.analyse({ stations: STATIONS, obs: {}, now: NOON }).any, false);
  assert.strictEqual(F.analyse({}).any, false);
  assert.strictEqual(F.analyse({ stations: STATIONS, obs: obsFor(NOON, s => ({ t: null, td: null, rh: null, sun: null })), now: NOON }).n, 0);
});

t('Felder für die Zeichnung: Bedeckung im Mittelland, Höhen überall gefüllt, Rand offen', () => {
  const r = F.analyse({ stations: STATIONS, obs: seaOfFog(NOON, 1100), now: NOON, airports: [ap(ZRH, 750), ap(GVA, 790), ap(BRN, 732)] });
  const G = { x0: 5.7, x1: 10.7, nx: 61, y0: 45.7, y1: 47.9, ny: 41 }, f = F.field(r, G);
  const at = (lon, lat) => Math.round((lat - G.y0) / (G.y1 - G.y0) * (G.ny - 1)) * G.nx + Math.round((lon - G.x0) / (G.x1 - G.x0) * (G.nx - 1));
  assert.ok(f.any);
  assert.ok(f.cover[at(8.55, 47.38)] > 0.9, 'Zürich'); assert.ok(f.cover[at(7.45, 46.95)] > 0.9, 'Bern');
  assert.ok(f.cover[at(8.95, 46.0)] < 0.01, 'Lugano'); assert.ok(f.cover[at(7.33, 46.22)] < 0.05, 'Sion: ' + f.cover[at(7.33, 46.22)]);
  for (let k = 0; k < f.cover.length; k++) {
    assert.ok(f.top[k] > 900 && f.top[k] < 1200, 'Obergrenze ' + f.top[k]); assert.ok(f.base[k] <= f.top[k] - 79, 'Untergrenze ' + f.base[k]);
    const i = k % G.nx, j = (k - i) / G.nx;
    if (i === 0 || j === 0 || i === G.nx - 1 || j === G.ny - 1) assert.strictEqual(f.cover[k], 0);
  }
  const none = F.field(F.analyse({}), G);
  assert.strictEqual(none.any, false); assert.strictEqual(none.cover.length, G.nx * G.ny);
});

/* ---------- Wolken aus den METAR ---------- */
const met = (a, clouds, vv) => Object.assign({}, a, { clouds: clouds.map(([amt, base, type]) => ({ amt, base, type: type || '' })), vv: vv === undefined ? null : vv });
t('METAR: OVC006 in Sion wird eine geschlossene Decke 600 ft über dem Platz, 250 m dick', () => {
  const l = F.metarLayers(met(SIR, [['OVC', 600]]));
  assert.strictEqual(l.length, 1); assert.strictEqual(l[0].amt, 'OVC'); assert.strictEqual(l[0].cover, 1);
  assert.ok(Math.abs(l[0].base - (482 + 600 / 3.28084)) < 0.01, String(l[0].base)); assert.ok(Math.abs(l[0].top - l[0].base - 250) < 0.01);
});
t('METAR: die tiefste Schicht und die dichteste darüber, nur bis 5000 ft über dem Platz', () => {
  const l = F.metarLayers(met(ZRH, [['FEW', 600], ['SCT', 2000], ['BKN', 3500], ['OVC', 7000]]));
  assert.deepStrictEqual(l.map(x => x.amt), ['FEW', 'BKN']);
  assert.deepStrictEqual(F.metarLayers(met(ZRH, [['SCT', 5000]])).map(x => x.cover), [0.5], '5000 ft zählt noch');
  assert.deepStrictEqual(F.metarLayers(met(ZRH, [['BKN', 5100]])), [], 'darüber zeigt das Modell die Wolken');
  assert.deepStrictEqual(F.metarLayers(met(ZRH, [])), [], 'CAVOK, NSC, NCD: keine Schicht');
  const close = F.metarLayers(met(ZRH, [['BKN', 600], ['OVC', 800]]));
  assert.ok(close[0].top >= close[0].base + 60 && close[0].top <= close[1].base, 'die untere Schicht endet unter der oberen: ' + JSON.stringify(close));
  assert.deepStrictEqual(F.metarLayers(met(ZRH, [['FEW', 1500], ['SCT', 2500], ['SCT', 4000]])).map(x => x.amt + x.base.toFixed(0)), ['FEW889', 'SCT1194'], 'bei gleicher Dichte die tiefere');
});
t('METAR: Vertikalsicht VV002 ist Nebel vom Boden an', () => {
  const l = F.metarLayers(met(BRN, [], 200));
  assert.strictEqual(l.length, 1); assert.strictEqual(l[0].amt, 'VV'); assert.ok(l[0].base < BRN.elev && l[0].top > BRN.elev + 60 + 100, JSON.stringify(l));
});
t('METAR: die Decke liegt um den Flugplatz, voll bis 8 km, nichts mehr ab 22 km', () => {
  const list = F.metarClouds([met(SIR, [['OVC', 600]])]), kx = 111.32 * Math.cos(46.219 * Math.PI / 180);
  const at = km => F.metarAt(list, SIR.lon + km / kx, SIR.lat, 0);
  assert.ok(at(0).cover === 1 && at(7.9).cover === 1 && at(15).cover > 0.2 && at(15).cover < 0.8 && at(22.1).cover === 0, [0, 7.9, 15, 22.1].map(k => at(k).cover).join());
  assert.ok(Math.abs(at(15).base - 664.9) < 0.2, 'die Höhe bleibt die gemeldete');
  assert.strictEqual(F.metarAt(list, SIR.lon, SIR.lat, 1), null, 'keine zweite Schicht');
  assert.strictEqual(F.metarAt([], SIR.lon, SIR.lat, 0), null);
});
t('METAR: zwischen zwei Flugplätzen steigt die Decke sanft an, die Bedeckung ist die des stärkeren', () => {
  const a = met(Object.assign({}, ZRH, { lon: 8.0, lat: 47.0, elev: 400 }), [['BKN', 1000]]), b = met(Object.assign({}, ZRH, { lon: 8.2, lat: 47.0, elev: 400 }), [['OVC', 2000]]);
  const list = F.metarClouds([a, b]), mid = F.metarAt(list, 8.1, 47.0, 0), lo = 400 + 1000 / 3.28084, hi = 400 + 2000 / 3.28084;
  assert.ok(mid.base > lo + 50 && mid.base < hi - 50, String(mid.base)); assert.ok(mid.cover <= 1 && mid.cover > 0.8);
  assert.ok(F.metarAt(list, 8.0, 47.0, 0).base < lo + 30 && F.metarAt(list, 8.2, 47.0, 0).base > hi - 30);
});
t('METAR: liegt die Schicht im gezeichneten Hochnebel, fällt sie weg', () => {
  const obs = seaOfFog(NOON, 1100), aps = [ap(ZRH, 432 + 274), ap(BRN, 510 + 244), ap(GVA, 430 + 366)];
  const r = F.analyse({ stations: STATIONS, obs, now: NOON, airports: aps });
  assert.ok(r.any && r.regions.nord, 'Hochnebel im Norden');
  const inDeck = met(ZRH, [['BKN', 900]]), above = met(ZRH, [['BKN', 4500]]), sion = met(SIR, [['OVC', 600]]);
  const list = F.metarClouds([inDeck, sion], r);
  assert.deepStrictEqual(list.map(x => x.id), ['LSGS'], 'Zürich steckt im Nebelmeer, Sion nicht');
  assert.deepStrictEqual(F.metarClouds([above], r).map(x => x.layers.map(l => l.amt).join()), ['BKN'], 'eine Schicht über dem Nebel bleibt');
  assert.deepStrictEqual(F.metarClouds([inDeck], null).length, 1, 'ohne gezeichneten Hochnebel bleibt alles');
});
t('METAR: Feld für die Zeichnung, am Rand des Rasters ausgelaufen', () => {
  const G = { x0: 5.7, x1: 10.7, nx: 121, y0: 45.7, y1: 47.9, ny: 81 }, list = F.metarClouds([met(SIR, [['OVC', 600]]), met(ZRH, [['FEW', 1500], ['BKN', 3000]])]);
  const f = F.metarField(list, G), at = (lon, lat) => Math.round((lat - G.y0) / (G.y1 - G.y0) * (G.ny - 1)) * G.nx + Math.round((lon - G.x0) / (G.x1 - G.x0) * (G.nx - 1));
  assert.ok(f.any && f.bands[0].any && f.bands[1].any);
  const k = at(SIR.lon, SIR.lat);
  assert.ok(f.bands[0].cover[k] > 0.95 && Math.abs(f.bands[0].base[k] - 665) < 5 && f.bands[0].top[k] > f.bands[0].base[k] + 200, [f.bands[0].cover[k], f.bands[0].base[k]]);
  assert.ok(f.bands[1].cover[at(ZRH.lon, ZRH.lat)] > 0.75 && f.bands[1].cover[k] === 0, 'BKN030 nur bei Zürich');
  assert.ok(f.bands[0].cover[at(8.95, 46.0)] === 0, 'Lugano frei');
  for (let i = 0; i < G.nx; i++) assert.strictEqual(f.bands[0].cover[i], 0);
  const none = F.metarField([], G);
  assert.strictEqual(none.any, false); assert.strictEqual(none.bands.length, 2);
});

console.log('\n' + n + ' Prüfungen bestanden' + (process.exitCode ? ', es gibt Fehler' : ''));
