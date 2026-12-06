/* Höhenverlauf der geplanten Route: node tests/vpath.test.js */
'use strict';
const assert = require('assert');
const V = require('../src/vpath.js');
let n = 0;
const t = (name, fn) => { try { fn(); n++; console.log('ok      ' + name); } catch (e) { console.log('FEHLER  ' + name + '\n        ' + e.message); process.exitCode = 1; } };
const FT = 0.3048;
const near = (a, b, tol, what) => assert.ok(Math.abs(a - b) <= tol, (what || 'Wert') + ': ' + a + ' statt ' + b + ' (±' + tol + ')');
/* 500 ft/min bei 100 kt sind 300 ft je Seemeile, also rund 49,4 m je km */
const G = V.gradient(500, 100);
const slopes = p => { const s = []; for (let i = 1; i < p.x.length; i++) s.push((p.alt[i] - p.alt[i - 1]) / (p.x[i] - p.x[i - 1])); return s; };

t('Steigung aus Rate und Geschwindigkeit', () => {
  near(G, 500 * FT / (100 * 1.852 / 60), 1e-9);
  near(G * 1.852 / FT, 300, 1e-6, 'ft je NM');
  assert.ok(V.gradient(500, 50) > G * 1.99, 'langsamer über Grund heisst steiler');
});

t('Eine Höhe, Start und Ziel in der Luft: die Bahn ist waagrecht', () => {
  const p = V.build({ legs: [{ km: 40, alt_m: 2000, gs_kt: 100 }, { km: 30, alt_m: 2000, gs_kt: 100 }], climb_fpm: 500, descent_fpm: 500, start_m: null, end_m: null });
  near(p.len, 70, 1e-9);
  assert.ok(p.alt.every(a => Math.abs(a - 2000) < 1e-6));
  assert.deepStrictEqual(p.pts.map(q => [Math.round(q.km), Math.round(q.alt_m)]), [[0, 2000], [40, 2000], [70, 2000]]);
  assert.strictEqual(p.toc, null); assert.strictEqual(p.tod, null);
  near(p.at(55), 2000, 1e-6);
});

t('Höhenstufe nach oben: gestiegen wird vor dem Wegpunkt', () => {
  const p = V.build({ legs: [{ km: 40, alt_m: 1500, gs_kt: 100 }, { km: 40, alt_m: 2500, gs_kt: 100 }], climb_fpm: 500, descent_fpm: 500, start_m: null, end_m: null });
  near(p.at(40), 2500, 0.01, 'am Wegpunkt');
  near(p.at(41), 2500, 0.01, 'danach');
  const begin = 40 - 1000 / G;
  near(p.at(begin - 1), 1500, 0.01, 'vor dem Steigflug');
  near(p.at((begin + 40) / 2), 2000, 3, 'Mitte des Steigflugs');
  assert.ok(slopes(p).every(s => s >= -1e-6 && s <= G + 1e-6), 'nirgends steiler als die Steigrate');
  assert.strictEqual(p.legs[1].reached_km, 40);
  near(p.legs[0].max_m, 2500, 0.01);
});

t('Höhenstufe nach unten: gesunken wird erst nach dem Wegpunkt', () => {
  const p = V.build({ legs: [{ km: 40, alt_m: 2500, gs_kt: 100 }, { km: 40, alt_m: 1500, gs_kt: 100 }], climb_fpm: 500, descent_fpm: 700, start_m: null, end_m: null });
  const gd = V.gradient(700, 100);
  near(p.at(39.9), 2500, 0.01); near(p.at(40), 2500, 0.01);
  near(p.at(40 + 500 / gd), 2000, 3, 'halb unten');
  near(p.at(40 + 1000 / gd + 0.5), 1500, 0.01, 'unten');
  assert.ok(slopes(p).every(s => s <= 1e-6 && s >= -gd - 1e-6));
});

t('Kurzer hoher Abschnitt: davor steigen, danach sinken', () => {
  const p = V.build({ legs: [{ km: 60, alt_m: 1500, gs_kt: 100 }, { km: 5, alt_m: 2400, gs_kt: 100 }, { km: 60, alt_m: 1500, gs_kt: 100 }], climb_fpm: 500, descent_fpm: 500 });
  near(p.at(60), 2400, 0.01); near(p.at(62.5), 2400, 0.01); near(p.at(65), 2400, 0.01);
  near(p.at(60 - 900 / G - 0.5), 1500, 0.01); near(p.at(65 + 900 / G + 0.5), 1500, 0.01);
  // Knickpunkte: Start, Beginn Steigflug, zwei Wegpunkte, Ende Sinkflug, Ziel
  assert.strictEqual(p.pts.length, 6);
  near(p.pts[1].km, 60 - 900 / G, 0.06, 'Beginn des Steigflugs');
  near(p.pts[4].km, 65 + 900 / G, 0.06, 'Ende des Sinkflugs');
});

t('Start und Ziel auf Flugplätzen: Steigflug, Reiseflug, Sinkflug', () => {
  const p = V.build({ legs: [{ km: 100, alt_m: 2000, gs_kt: 100 }], climb_fpm: 500, descent_fpm: 500, start_m: 500, end_m: 400 });
  near(p.alt[0], 500, 1e-9); near(p.alt[p.alt.length - 1], 400, 1e-6);
  near(p.toc.km, 1500 / G, 0.06, 'Ende des Steigflugs'); near(p.toc.alt_m, 2000, 0.5);
  near(p.tod.km, 100 - 1600 / G, 0.06, 'Beginn des Sinkflugs'); near(p.tod.alt_m, 2000, 0.5);
  near(p.at(50), 2000, 1e-6);
  near(p.at(10), 500 + 10 * G, 0.01, 'im Steigflug');
  assert.strictEqual(p.surplus_m, 0);
  assert.deepStrictEqual(p.pts.map(q => Math.round(q.alt_m)), [500, 2000, 2000, 400]);
});

t('Zu kurze Strecke für die Reiseflughöhe: so hoch wie möglich, dann wieder hinunter', () => {
  const p = V.build({ legs: [{ km: 20, alt_m: 3000, gs_kt: 100 }], climb_fpm: 500, descent_fpm: 500, start_m: 500, end_m: 500 });
  near(Math.max.apply(null, p.alt), 500 + 10 * G, 3, 'Scheitel in der Mitte');
  near(p.toc.km, 10, 0.06, 'höchster Punkt'); near(p.tod.km, 10, 0.06, 'von dort geht es hinunter');
  near(p.alt[p.alt.length - 1], 500, 1e-6);
  assert.ok(p.toc && p.toc.open, 'die Reiseflughöhe wird nicht erreicht');
  assert.strictEqual(p.legs[0].reached_km, null);
});

t('Sinkflug zum Ziel beginnt früh genug, auch vor dem letzten Wegpunkt', () => {
  const p = V.build({ legs: [{ km: 80, alt_m: 2500, gs_kt: 100 }, { km: 10, alt_m: 2500, gs_kt: 100 }], climb_fpm: 500, descent_fpm: 500, start_m: null, end_m: 500 });
  near(p.tod.km, 90 - 2000 / G, 0.06);
  assert.ok(p.tod.km < 80, 'der Sinkflug beginnt vor dem letzten Wegpunkt');
  near(p.alt[p.alt.length - 1], 500, 1e-6); assert.strictEqual(p.surplus_m, 0);
});

t('Ausdrücklich gesetzte Höhe hält den Sinkflug zurück: Resthöhe über dem Ziel', () => {
  const p = V.build({ legs: [{ km: 80, alt_m: 2500, gs_kt: 100, set: true }, { km: 10, alt_m: 2500, gs_kt: 100 }], climb_fpm: 500, descent_fpm: 500, start_m: null, end_m: 500 });
  near(p.at(79.9), 2500, 0.01, 'bis zum Wegpunkt auf der gesetzten Höhe');
  near(p.tod.km, 80, 0.06);
  near(p.surplus_m, 2000 - 10 * G, 1, 'Resthöhe');
  // auch die gesetzte Höhe des letzten Abschnitts selber darf der Sinkflug unterschreiten
  const q = V.build({ legs: [{ km: 80, alt_m: 2500, gs_kt: 100 }, { km: 60, alt_m: 2000, gs_kt: 100, set: true }], climb_fpm: 500, descent_fpm: 500, start_m: null, end_m: 500 });
  near(q.alt[q.alt.length - 1], 500, 1e-6); assert.strictEqual(q.surplus_m, 0);
  near(q.at(80 + 500 / G + 1), 2000, 0.01, 'Stufe hinunter auf den letzten Abschnitt');
});

t('Rückenwind macht den Steigflug flacher', () => {
  const slow = V.build({ legs: [{ km: 60, alt_m: 2000, gs_kt: 80 }], climb_fpm: 500, descent_fpm: 500, start_m: 500, end_m: null });
  const fast = V.build({ legs: [{ km: 60, alt_m: 2000, gs_kt: 130 }], climb_fpm: 500, descent_fpm: 500, start_m: 500, end_m: null });
  assert.ok(slow.toc.km < fast.toc.km);
  near(fast.toc.km / slow.toc.km, 130 / 80, 0.03);
  assert.strictEqual(fast.tod, null);
});

t('Wegpunkte bleiben Knickpunkte, Abschnitte ohne Länge stören nicht', () => {
  const p = V.build({ legs: [{ km: 30, alt_m: 1800, gs_kt: 100 }, { km: 0, alt_m: 2600, gs_kt: 100 }, { km: 25, alt_m: 1800, gs_kt: 100 }], climb_fpm: 500, descent_fpm: 500 });
  assert.ok(p.pts.some(q => Math.abs(q.km - 30) < 1e-9));
  near(p.at(30), 1800, 0.01, 'ein Abschnitt ohne Länge hat keine eigene Höhe');
  const none = V.build({ legs: [] });
  assert.strictEqual(none.len, 0); assert.strictEqual(none.at(3), null);
  const zero = V.build({ legs: [{ km: 0, alt_m: 1500 }], start_m: 420 });
  assert.strictEqual(zero.at(0), 420);
});

t('Abstand zum Gelände: Bereiche und Zustände', () => {
  const p = V.build({ legs: [{ km: 100, alt_m: 2000, gs_kt: 100 }], climb_fpm: 500, descent_fpm: 500, start_m: null, end_m: null });
  const dist = [], elev = [];
  for (let i = 0; i <= 100; i++) { dist.push(i); elev.push(i >= 40 && i <= 44 ? 1800 : i >= 60 && i <= 62 ? 1900 : i === 80 ? 2100 : i === 90 ? null : 900); }
  const c = V.clearance(p, { dist, elev });
  assert.strictEqual(c.state[10], 0); assert.strictEqual(c.state[42], 1); assert.strictEqual(c.state[61], 2); assert.strictEqual(c.state[80], 3); assert.strictEqual(c.state[90], 0);
  assert.strictEqual(c.worst, 3);
  near(c.min_m, -100, 1e-6); assert.strictEqual(c.min_km, 80);
  const bad = c.ranges.filter(r => r.state > 0);
  assert.deepStrictEqual(bad.map(r => r.state), [1, 2, 3]);
  near(bad[0].from_km, 39.5, 1e-9); near(bad[0].to_km, 44.5, 1e-9);
  near(bad[2].from_km, 79.5, 1e-9); near(bad[2].to_km, 80.5, 1e-9);
  assert.strictEqual(c.ranges[0].from_km, 0); assert.strictEqual(c.ranges[c.ranges.length - 1].to_km, 100);
});

t('Abstand zum Gelände: Start und Landung zählen nicht als zu tief', () => {
  const p = V.build({ legs: [{ km: 100, alt_m: 2000, gs_kt: 100 }], climb_fpm: 500, descent_fpm: 500, start_m: 500, end_m: 400 });
  const dist = [], elev = [];
  for (let i = 0; i <= 200; i++) { dist.push(i / 2); elev.push(i < 4 ? 500 : i > 196 ? 400 : 380); }
  const c = V.clearance(p, { dist, elev });
  near(c.dep_km, 1000 * FT / G, 0.06, 'Bereich nach dem Start'); near(c.arr_km, 100 - 1000 * FT / G, 0.06, 'Bereich vor der Landung');
  assert.strictEqual(c.worst, 0, 'kein Hinweis trotz Bodennähe an den Plätzen');
  assert.ok(c.min_m >= 1000 * FT - 25, 'der kleinste Abstand wird ausserhalb der Platzbereiche gemessen: ' + c.min_m);
  // ein Hügel in der Abflugachse, der die Bahn überragt, zählt trotzdem
  const hill = elev.slice(); hill[6] = 800;
  const h = V.clearance(p, { dist, elev: hill });
  assert.strictEqual(h.state[6], 3); assert.strictEqual(h.worst, 3);
  // Gelände knapp unter der Bahn nach dem Platzbereich: weniger als 500 ft
  const rise = elev.slice(); rise[20] = p.at(10) - 100;
  assert.strictEqual(V.clearance(p, { dist, elev: rise }).state[20], 2);
});

t('Platzbereiche enden, wo die Bahn waagrecht wird: ein tiefer Reiseflug gehört nicht dazu', () => {
  const p = V.build({ legs: [{ km: 60, alt_m: 650, gs_kt: 100 }], climb_fpm: 500, descent_fpm: 500, start_m: 500, end_m: 500 });      // Reiseflug nur 150 m über beiden Plätzen
  const z = V.zones(p);
  near(z.dep_km, 150 / G, 0.06, 'der Bereich endet am Ende des Steigflugs'); near(z.arr_km, 60 - 150 / G, 0.06, 'der Bereich beginnt mit dem Sinkflug');
  const air = V.zones(V.build({ legs: [{ km: 60, alt_m: 650, gs_kt: 100 }], climb_fpm: 500, descent_fpm: 500 }));
  assert.strictEqual(air.dep_km, 0, 'ohne Platz kein Bereich'); assert.strictEqual(air.arr_km, 60);
  const dist = [], elev = [];
  for (let i = 0; i <= 120; i++) { dist.push(i / 2); elev.push(i === 60 ? 550 : 400); }
  assert.strictEqual(V.clearance(p, { dist, elev }).state[60], 2, 'Gelände 100 m unter dem tiefen Reiseflug ist zu nahe');
});

console.log('\n' + n + ' Prüfungen bestanden' + (process.exitCode ? ', es gibt Fehler' : ''));
