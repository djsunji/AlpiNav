/* Eigene Position: NMEA-Sätze lesen und Werte ableiten. node tests/gps.test.js */
'use strict';
const assert = require('assert');
const G = require('../src/gps.js');
let n = 0;
const t = (name, fn) => { try { fn(); n++; console.log('ok      ' + name); } catch (e) { console.log('FEHLER  ' + name + '\n        ' + e.message); process.exitCode = 1; } };
const near = (a, b, tol, what) => assert.ok(Math.abs(a - b) <= tol, (what || 'Wert') + ': ' + a + ' statt ' + b + ' (±' + tol + ')');
/* Satz mit richtiger Prüfsumme bauen */
const nmea = body => { let s = 0; for (const c of body) s ^= c.charCodeAt(0); return '$' + body + '*' + s.toString(16).toUpperCase().padStart(2, '0'); };
const GGA = nmea('GPGGA,101530.00,4654.7200,N,00729.9400,E,1,09,0.9,1650.4,M,48.0,M,,');
const RMC = nmea('GPRMC,101530.00,A,4654.7200,N,00729.9400,E,98.5,245.0,061226,,,A');

t('Prüfsumme: richtig, falsch und ohne', () => {
  assert.ok(G.checksumOk(GGA));
  assert.ok(!G.checksumOk(GGA.replace('1650.4', '1651.4')), 'veränderter Satz fällt durch');
  assert.ok(G.checksumOk('$GPGGA,1,2,3'), 'ohne Prüfsumme gesendet gilt');
});

t('GGA: Position, Höhe über Meer, Satelliten', () => {
  const f = G.createNmea().sentence(GGA);
  near(f.lat, 46 + 54.72 / 60, 1e-9, 'Breite'); near(f.lon, 7 + 29.94 / 60, 1e-9, 'Länge');
  near(f.alt_m, 1650.4, 1e-9, 'Höhe'); assert.strictEqual(f.sats, 9); assert.strictEqual(f.msl, true);
  near(f.acc_m, 4.5, 1e-9, 'Genauigkeit aus HDOP');
});

t('RMC: Geschwindigkeit und Kurs über Grund kommen zur Position dazu', () => {
  const p = G.createNmea();
  p.sentence(GGA);
  const f = p.sentence(RMC);
  near(f.spd_ms, 98.5 * 0.514444, 1e-6, 'Geschwindigkeit'); near(f.trk_deg, 245, 1e-9, 'Kurs');
  near(f.alt_m, 1650.4, 1e-9, 'die Höhe aus GGA bleibt');
});

t('Süd und West sind negativ, andere Sprecher (GN, GL) werden gelesen', () => {
  const f = G.createNmea().sentence(nmea('GNGGA,1,3345.5000,S,07015.2500,W,1,7,1.2,520,M,20,M,,'));
  near(f.lat, -(33 + 45.5 / 60), 1e-9); near(f.lon, -(70 + 15.25 / 60), 1e-9);
});

t('Ohne Fix gibt es keine Position', () => {
  const p = G.createNmea();
  assert.deepStrictEqual(p.sentence(nmea('GPGGA,101530.00,,,,,0,00,99.9,,M,,M,,')), { valid: false });
  assert.deepStrictEqual(p.sentence(nmea('GPRMC,101530.00,V,,,,,,,061226,,,N')), { valid: false });
});

t('Datenstrom in Stücken: Zeilen werden zusammengesetzt, Müll wird übergangen', () => {
  const p = G.createNmea(), text = GGA + '\r\n' + RMC + '\r\n$GPGSV,3,1,11*4A\r\nUnsinn\r\n';
  let out = [];
  for (let i = 0; i < text.length; i += 7) out = out.concat(p.feed(text.slice(i, i + 7)));
  assert.strictEqual(out.length, 2, 'zwei Positionen');
  near(out[1].trk_deg, 245, 1e-9);
  assert.strictEqual(p.count(), 2, 'nur Sätze mit gültiger Prüfsumme zählen');
  assert.deepStrictEqual(p.feed('x'.repeat(500)), [], 'eine endlose Zeile läuft nicht voll');
});

t('Satz mit falscher Prüfsumme wird verworfen', () => {
  assert.strictEqual(G.createNmea().sentence(GGA.slice(0, -2) + '00'), null);
});

t('VTG und GSA ergänzen Kurs, Geschwindigkeit und Genauigkeit', () => {
  const p = G.createNmea();
  p.sentence(nmea('GPVTG,131.0,T,,M,45.0,N,83.3,K,A'));
  p.sentence(nmea('GPGSA,A,3,01,02,03,04,05,06,,,,,,,2.1,1.6,1.4'));
  const f = p.sentence(GGA);
  near(f.spd_ms, 45 * 0.514444, 1e-6); near(f.trk_deg, 131, 1e-9);
});

t('Geoidhöhe in der Schweiz: zwischen 46 und 54 m, in den Alpen grösser als im Norden', () => {
  assert.ok(G.geoidCH(47.7) < G.geoidCH(46.0));
  [45.8, 46.5, 47.0, 47.8].forEach(lat => assert.ok(G.geoidCH(lat) >= 46 && G.geoidCH(lat) <= 53.5));
});

t('Kurs und Geschwindigkeit aus zwei Positionen', () => {
  const a = { lon: 7.5, lat: 46.9, time: 1000 }, b = { lon: 7.5, lat: 46.9 + 0.001, time: 3000, acc_m: 5 };
  const d = G.derive(a, b);
  near(d.spd_ms, 111.2 / 2, 1.2, 'Geschwindigkeit'); near(d.trk_deg, 0, 0.5, 'Kurs nach Norden');
  assert.strictEqual(G.derive(a, { lon: 7.5, lat: 46.9, time: 1200 }), null, 'zu kurzer Abstand');
  assert.strictEqual(G.derive(a, { lon: 7.50001, lat: 46.9, time: 3000, acc_m: 30 }).trk_deg, null, 'im Stand gibt es keinen Kurs');
});

t('Anzeige: Höhe, Geschwindigkeit, Kurs', () => {
  assert.strictEqual(G.label({ alt_m: 1650.4, spd_ms: 98.5 * 0.514444, trk_deg: 245 }, 'ft'), '5’410 ft · 99 kt · 245°'.replace('99', String(Math.round(98.5))));
  assert.strictEqual(G.label({ alt_m: 1650.4, spd_ms: 0.3, trk_deg: 245 }, 'm'), '1’650 m · 1 kt');
  assert.strictEqual(G.label({ alt_m: null, spd_ms: null, trk_deg: null }, 'ft'), '');
});

console.log('\n' + n + ' Prüfungen bestanden' + (process.exitCode ? ', es gibt Fehler' : ''));
