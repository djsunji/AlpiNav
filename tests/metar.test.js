/* Leser für METAR und TAF sowie die Rechenhilfen: node tests/metar.test.js */
'use strict';
const assert = require('assert');
const M = require('../src/metar.js');
const A = require('../src/aero.js');
const REF = Date.UTC(2026, 11, 5, 20, 30);      // 5. Dezember 2026, 20:30 UTC
let n = 0;
const t = (name, fn) => { try { fn(); n++; console.log('ok      ' + name); } catch (e) { console.log('FEHLER  ' + name + '\n        ' + e.message); process.exitCode = 1; } };
const near = (a, b, tol, msg) => assert.ok(Math.abs(a - b) <= tol, (msg || '') + ' ' + a + ' statt ' + b);

t('METAR Zürich: Wind, Sicht, Wolken, Temperatur, QNH', () => {
  const m = M.parseMetar('LSZH 051950Z 24005KT 9999 FEW011 BKN030 05/04 Q1034 NOSIG=', REF);
  assert.strictEqual(m.icao, 'LSZH');
  assert.strictEqual(new Date(m.time).toISOString(), '2026-12-05T19:50:00.000Z');
  assert.deepStrictEqual([m.wind.dir, m.wind.spd, m.wind.gust], [240, 5, null]);
  assert.strictEqual(m.vis, 10000);
  assert.deepStrictEqual(m.clouds, [{ amt: 'FEW', base: 1100, type: '' }, { amt: 'BKN', base: 3000, type: '' }]);
  assert.strictEqual(m.ceiling, 3000);
  assert.deepStrictEqual([m.temp, m.dew, m.qnh], [5, 4, 1034]);
  assert.strictEqual(m.cat, 'O'); assert.strictEqual(m.fcat, 'MVFR');
  assert.strictEqual(m.trend[0].kind, 'NOSIG');
  assert.deepStrictEqual(m.unknown, []);
});
t('Kategorien nach den GAFOR-Schwellen', () => {
  assert.strictEqual(M.category(10000, null), 'O');
  assert.strictEqual(M.category(8000, 2000), 'O');
  assert.strictEqual(M.category(7000, 5000), 'D');
  assert.strictEqual(M.category(10000, 1900), 'D');
  assert.strictEqual(M.category(10000, 1400), 'M');
  assert.strictEqual(M.category(4000, 3000), 'M');
  assert.strictEqual(M.category(1900, 5000), 'X');
  assert.strictEqual(M.category(10000, 900), 'X');
  assert.strictEqual(M.category(null, 900), '');
});
t('Nebel, negative Temperaturen, Vertikalsicht', () => {
  const m = M.parseMetar('METAR LSZG 050620Z AUTO VRB01KT 0200 R24/0450N FZFG VV001 M02/M02 Q1031', REF);
  assert.strictEqual(m.auto, true); assert.strictEqual(m.wind.vrb, true);
  assert.strictEqual(m.vis, 200); assert.strictEqual(m.vv, 100); assert.strictEqual(m.ceiling, 100);
  assert.deepStrictEqual([m.temp, m.dew], [-2, -2]);
  assert.strictEqual(m.cat, 'X'); assert.strictEqual(m.fcat, 'LIFR');
  assert.strictEqual(m.rvr[0].rwy, '24');
  const rows = M.describe(m), text = rows.map(r => r.join(': ')).join('\n');
  assert.ok(/gefrierender Nebel/.test(text), text);
  assert.ok(/Vertikalsicht 100 ft/.test(text), text);
  assert.ok(/umlaufend mit 1 kt/.test(text), text);
});
t('CAVOK, Böen, drehender Wind', () => {
  const m = M.parseMetar('LSGS 051420Z 25018G32KT 220V290 CAVOK 14/M01 Q1012 NOSIG', REF);
  assert.strictEqual(m.cavok, true); assert.strictEqual(m.cat, 'O'); assert.strictEqual(m.fcat, 'VFR');
  assert.deepStrictEqual([m.wind.gust, m.wind.from, m.wind.to], [32, 220, 290]);
  const text = M.describe(m).map(r => r[1]).join('\n');
  assert.ok(/Böen 32 kt/.test(text) && /dreht zwischen 220° und 290°/.test(text) && /CAVOK/.test(text), text);
  assert.ok(/Spread 15/.test(text), text);
});
t('Wetter in Klartext', () => {
  assert.strictEqual(M.wxText('-RADZ'), 'Regen und Sprühregen (leicht)');
  assert.strictEqual(M.wxText('+TSRA'), 'Gewitter mit Regen (stark)');
  assert.strictEqual(M.wxText('SHSN'), 'Schneeschauer');
  assert.strictEqual(M.wxText('VCSH'), 'Schauer in der Umgebung');
  assert.strictEqual(M.wxText('BR'), 'feuchter Dunst');
  assert.strictEqual(M.wxText('RERA'), 'Regen in der letzten Stunde');
  assert.strictEqual(M.wxText('BCFG'), 'Nebelbänke');
  assert.strictEqual(M.wxText('-SHRASN'), 'Schneeregenschauer (leicht)');
  assert.strictEqual(M.wxText('LSZH'), null);
});
t('Trend mit Zeitangabe, Gewitterwolken, Windscherung', () => {
  const m = M.parseMetar('LSZA 051650Z 02012KT 4500 -TSRA SCT020CB BKN035 18/16 Q1009 WS R01 TEMPO FM1700 TL1800 2000 +TSRA BKN012CB', REF);
  assert.strictEqual(m.cat, 'M');
  assert.strictEqual(m.clouds[0].type, 'CB');
  assert.strictEqual(m.windshear, 'R01');
  assert.strictEqual(m.trend[0].kind, 'TEMPO'); assert.strictEqual(m.trend[0].fm, '17:00'); assert.strictEqual(m.trend[0].vis, 2000);
  const text = M.describe(m).map(r => r.join(': ')).join('\n');
  assert.ok(/zeitweise ab 17:00 bis 18:00 UTC: 2’000 m; Gewitter mit Regen \(stark\); 5–7 Achtel Gewitterwolken \(CB\) in 1’200 ft/.test(text), text);
});
t('Wind in m/s und Sicht in Meilen', () => {
  const m = M.parseMetar('UUEE 051900Z 18005MPS 9999 OVC011 M03/M05 Q1021', REF);
  assert.strictEqual(m.wind.spd, 10);
  const k = M.parseMetar('KJFK 051951Z 31012G20KT 1 1/2SM -SN BKN008 OVC015 M01/M03 A2992 RMK AO2', REF);
  near(k.vis, 2414, 2); assert.strictEqual(k.qnh, 1013); assert.strictEqual(k.cat, 'X'); assert.strictEqual(k.remarks, 'AO2');
});
t('unlesbarer Text gibt eine Fehlermeldung statt eines Absturzes', () => {
  assert.ok(M.parseMetar('das ist kein Wetter', REF).error);
  assert.ok(M.parseTaf('TAF', REF).error);
  assert.ok(M.parse('', REF).error);
});
t('TAF Zürich mit Änderungsgruppen', () => {
  const taf = M.parseTaf('TAF LSZH 051725Z 0518/0624 24005KT 9999 FEW012 BKN035 TX07/0613Z TN04/0606Z PROB30 TEMPO 0518/0606 4500 -RADZ BR BKN012 ' +
    'BECMG 0608/0611 25012KT TEMPO 0612/0618 26015G28KT 3000 SHRA BKN009 FM062000 VRB03KT CAVOK=', REF);
  assert.strictEqual(taf.icao, 'LSZH');
  assert.strictEqual(new Date(taf.from).toISOString(), '2026-12-05T18:00:00.000Z');
  assert.strictEqual(new Date(taf.to).toISOString(), '2026-12-07T00:00:00.000Z');
  assert.deepStrictEqual(taf.groups.map(g => g.kind), ['BASE', 'PROB', 'BECMG', 'TEMPO', 'FM']);
  assert.deepStrictEqual(taf.groups.map(g => g.cat), ['O', 'M', 'O', 'X', 'O']);
  assert.strictEqual(taf.groups[1].prob, 30); assert.strictEqual(taf.groups[1].tempo, true);
  assert.strictEqual(new Date(taf.groups[1].to).toISOString(), '2026-12-06T06:00:00.000Z');
  assert.strictEqual(taf.groups[2].full.wind.spd, 12); assert.strictEqual(taf.groups[2].full.ceiling, 3500);       // Übergang ändert nur den Wind
  assert.strictEqual(taf.groups[3].full.ceiling, 900);
  assert.strictEqual(new Date(taf.groups[4].from).toISOString(), '2026-12-06T20:00:00.000Z');
  assert.strictEqual(taf.tx.temp, 7); assert.strictEqual(taf.tn.temp, 4);
  assert.strictEqual(M.groupTitle(taf.groups[1]), 'Mit 30 % Wahrscheinlichkeit zeitweise');
  assert.ok(/4’500 m; Regen und Sprühregen \(leicht\), feuchter Dunst; 5–7 Achtel in 1’200 ft/.test(M.groupText(taf.groups[1])), M.groupText(taf.groups[1]));
  assert.strictEqual(M.tafWorst(taf, Date.UTC(2026, 11, 6, 12), Date.UTC(2026, 11, 6, 14)), 'X');
  assert.strictEqual(M.tafWorst(taf, Date.UTC(2026, 11, 6, 21), Date.UTC(2026, 11, 6, 23)), 'O');
  assert.deepStrictEqual(taf.unknown, []);
});
t('TAF über den Monatswechsel, annulliert, NSW', () => {
  const taf = M.parseTaf('TAF AMD LSGG 311130Z 3112/0118 04008KT 3000 BR OVC006 BECMG 3114/3116 6000 NSW BKN015', Date.UTC(2026, 11, 31, 12));
  assert.strictEqual(taf.amd, true);
  assert.strictEqual(new Date(taf.to).toISOString(), '2027-01-01T18:00:00.000Z');
  assert.deepStrictEqual(taf.groups.map(g => g.cat), ['X', 'D']);
  assert.deepStrictEqual(taf.groups[1].full.wx, []);
  assert.strictEqual(M.parseTaf('TAF LSZB 051125Z 0512/0521 CNL', REF).cnl, true);
});
t('mehrere Meldungen aus einem Text trennen', () => {
  const text = 'TAF LSZH 051725Z 0518/0624 24005KT 9999\n     FEW012 BKN035=\nLSZH 051920Z 24004KT 9999 FEW011 05/04 Q1034 NOSIG=\nLSZH 051950Z 24005KT 9999 FEW011 BKN030 05/04 Q1034 NOSIG=\nLSGG 051950Z 05006KT 6000 BR OVC009 04/03 Q1033=\n';
  const parts = M.split(text);
  assert.deepStrictEqual(parts.map(p => p.type + ' ' + p.icao), ['TAF LSZH', 'METAR LSZH', 'METAR LSZH', 'METAR LSGG']);
  assert.ok(/BKN035$/.test(parts[0].raw));
  assert.strictEqual(M.parse(parts[0].raw, REF).type, 'TAF');
});
t('Meldungen ohne Gleichheitszeichen: eine je Zeile, eingerückte Zeilen gehören dazu', () => {
  const parts = M.split('LSZH 051950Z 24005KT 9999 FEW011 BKN030 05/04 Q1034 NOSIG\nLSGG 051950Z 05006KT 6000 BR OVC009 04/03 Q1033\nTAF LSZB 051725Z 0518/0603 VRB03KT 6000\n  BKN010 TEMPO 0518/0603 3000 BR\nBECMG 0600/0602 2000');
  assert.deepStrictEqual(parts.map(p => p.type + ' ' + p.icao), ['METAR LSZH', 'METAR LSGG', 'TAF LSZB']);
  assert.ok(/BECMG 0600\/0602 2000$/.test(parts[2].raw));
});
t('Kurzform für die Liste', () => {
  assert.strictEqual(M.summary(M.parseMetar('LSGG 051950Z 05006KT 6000 BR OVC009 04/03 Q1033', REF)), '050° 6 kt · 6 km · BR · Basis 900 ft · 4°/3° · Q1033');
});

t('Sonnenzeiten in Zürich', () => {
  const s = A.sunTimes(Date.UTC(2026, 5, 21, 10), 47.37, 8.54);        // längster Tag: Aufgang 05:29, Untergang 21:26 MESZ
  near(s.rise, Date.UTC(2026, 5, 21, 3, 29), 3 * 60000, 'Aufgang'); near(s.set, Date.UTC(2026, 5, 21, 19, 26), 3 * 60000, 'Untergang');
  const w = A.sunTimes(Date.UTC(2026, 11, 21, 10), 47.37, 8.54);       // kürzester Tag: 08:10 bis 16:37 MEZ
  near(w.rise, Date.UTC(2026, 11, 21, 7, 10), 3 * 60000, 'Aufgang'); near(w.set, Date.UTC(2026, 11, 21, 15, 37), 3 * 60000, 'Untergang');
  assert.ok(w.dawn < w.rise && w.dusk > w.set && w.rise - w.dawn > 25 * 60000 && w.rise - w.dawn < 45 * 60000);
});
t('Missweisung in der Schweiz', () => {
  near(A.declination(8.2, 46.8, Date.UTC(2026, 11, 5)), 3.56, 0.06);
  near(A.declination(6.1, 46.2, Date.UTC(2027, 0, 1)), 3.07, 0.06);
  assert.ok(A.declination(10.4, 46.6, Date.UTC(2030, 0, 1)) > A.declination(10.4, 46.6, Date.UTC(2027, 0, 1)));
});
t('Dichtehöhe', () => {
  const s = A.densityAltitude(0, 1013.25, 15);
  near(s.pa, 0, 2); near(s.da, 0, 5);
  const hot = A.densityAltitude(5600, 1013, 25);       // Samedan an einem heissen Tag
  near(hot.pa, 5607, 15); near(hot.da, 8000, 60); near(hot.isaDev, 21.1, 0.3);        // genaue Rechnung, die Faustregel (120 ft je Grad) läge rund 130 ft höher
});
t('Seitenwind und Winddreieck', () => {
  const c = A.windComponents(280, 240, 12); near(c.head, 9.2, 0.1); near(c.cross, -7.7, 0.1);        // Wind von links
  const w = A.windTriangle(90, 100, 360, 20); near(w.wca, -11.5, 0.1); near(w.hdg, 78.5, 0.1); near(w.gs, 98, 0.2);
  const h = A.windTriangle(180, 100, 180, 30); near(h.gs, 70, 0.01); near(h.wca, 0, 0.01);
  assert.strictEqual(A.windTriangle(90, 40, 0, 60).ok, false);
  assert.strictEqual(A.levelFor(6500), 800); assert.strictEqual(A.levelFor(10000), 700); assert.strictEqual(A.levelFor(3000), 900);
});
console.log('\n' + n + ' Prüfungen bestanden' + (process.exitCode ? ', es gibt Fehler' : ''));
