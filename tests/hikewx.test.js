/* Wetter für die Wanderung: Vorhersage von Open-Meteo auswerten, Gewitter erkennen. node tests/hikewx.test.js */
'use strict';
const assert = require('assert');
const X = require('../src/hikewx.js');
let n = 0;
const t = (name, fn) => { try { fn(); n++; console.log('ok      ' + name); } catch (e) { console.log('FEHLER  ' + name + '\n        ' + e.message); process.exitCode = 1; } };

/* Stunden ab Mitternacht UTC des Tages von now; fn(h) liefert die Werte der Stunde h */
function answer(now, fn) {
  const d0 = new Date(now); d0.setUTCHours(0, 0, 0, 0);
  const hourly = { time: [] }; X.VARS.forEach(v => { hourly[v] = []; });
  for (let h = 0; h < 72; h++) {
    hourly.time.push(new Date(d0.getTime() + h * 3600000).toISOString().slice(0, 16));
    const o = Object.assign({ weather_code: 1, temperature_2m: 12, precipitation: 0, precipitation_probability: 5, cape: 50, wind_gusts_10m: 20, freezing_level_height: 3000 }, fn(h));
    X.VARS.forEach(v => hourly[v].push(o[v]));
  }
  return { hourly };
}
const NOW = Date.parse('2026-07-08T07:20:00Z');          // Sommer: Ortszeit UTC+2, also 9:20 Uhr

t('Die Abfrage holt Wettercode, Temperatur, Niederschlag, CAPE, Böen und Nullgradgrenze aus den Modellen von MeteoSchweiz', () => {
  assert.ok(/models=meteoswiss_icon_seamless/.test(X.PARAMS) && /forecast_days=3/.test(X.PARAMS), X.PARAMS);
  ['weather_code', 'cape', 'precipitation', 'wind_gusts_10m', 'freezing_level_height'].forEach(v => assert.ok(X.VARS.includes(v), v));
  assert.ok(X.VARS.length <= 10, 'höchstens zehn Grössen, damit die Abfrage einfach zählt');
});
t('Wettercodes werden zu Symbol und Wort', () => {
  assert.deepStrictEqual([X.sky(0).ic, X.sky(2).ic, X.sky(3).ic, X.sky(45).ic, X.sky(61).ic, X.sky(73).ic, X.sky(81).ic, X.sky(95).ic, X.sky(99).t],
    ['i-sun', 'i-part', 'i-cloud', 'i-fog', 'i-rain', 'i-snow', 'i-rain', 'i-storm', 'Gewitter mit Hagel']);
  assert.strictEqual(X.sky(null).t, 'keine Angabe');
});
t('Gewitter: Wettercode 95 bis 99, oder viel CAPE mit Niederschlag; CAPE allein reicht nicht', () => {
  assert.strictEqual(X.stormAt({ code: 95, cape: 0, precip: 0, prob: 0 }), 2);
  assert.strictEqual(X.stormAt({ code: 80, cape: 1200, precip: 0.8, prob: null }), 1);
  assert.strictEqual(X.stormAt({ code: 2, cape: 1200, precip: 0, prob: 50 }), 1);
  assert.strictEqual(X.stormAt({ code: 2, cape: 1500, precip: 0, prob: 10 }), 0);
  assert.strictEqual(X.stormAt({ code: null, cape: null, precip: null, prob: null }), 0);
});
t('Gewitter heute am Nachmittag: rote Überschrift mit der Zeit in Ortszeit', () => {
  const r = X.analyse(X.hours(answer(NOW, h => (h >= 12 && h <= 14 ? { weather_code: 95, cape: 1400, precipitation: 2 } : {}))), NOW);
  assert.deepStrictEqual([r.head.level, r.head.cls, r.head.text, r.head.short], [2, 'bad', 'Heute Gewitter 14 bis 17 Uhr', 'Gewitter heute']);
  assert.strictEqual(r.days[0].label, 'Heute'); assert.strictEqual(r.days[1].label, 'Morgen'); assert.strictEqual(r.days[2].label, 'Freitag');
  assert.ok(r.strip.length >= 6 && r.strip.length <= 9 && r.strip.some(h => h.storm === 2), JSON.stringify(r.strip.map(h => h.hour)));
  assert.ok(r.strip[0].hour >= 8 && r.strip[0].hour <= 10, 'heute ab der laufenden Stunde: ' + r.strip[0].hour);
});
t('Kein Gewitter heute, aber morgen möglich: orange Überschrift für morgen', () => {
  const r = X.analyse(X.hours(answer(NOW, h => (h === 37 ? { weather_code: 80, cape: 1100, precipitation: 0.6 } : {}))), NOW);
  assert.deepStrictEqual([r.head.level, r.head.cls, r.head.text, r.head.day, r.head.short], [1, 'warn', 'Morgen Gewitter möglich um 15 Uhr', 1, 'Gewitter morgen']);
});
t('Ruhiges Wetter: grün, Tage mit Temperatur, Niederschlag, Böen und Nullgradgrenze', () => {
  const r = X.analyse(X.hours(answer(NOW, h => ({ temperature_2m: 8 + (h % 24) / 2, precipitation: h === 30 ? 1.2 : 0 }))), NOW);
  assert.deepStrictEqual([r.head.level, r.head.cls, r.head.text, r.head.short], [0, 'good', 'Keine Gewitter erwartet', 'kein Gewitter']);
  const d1 = r.days[1];
  assert.deepStrictEqual([d1.precip, d1.gust, d1.zero, d1.storm, d1.tmax], [1.2, 20, 3000, 0, 19.5]);
});
t('Ort auf 0,05 Grad gerundet als Schlüssel für den Speicher', () => {
  assert.strictEqual(X.cellKey(8.0561, 46.6523), '8.05,46.65');
  assert.strictEqual(X.cellKey(8.0261, 46.6271), '8.05,46.65');
});
console.log('\n' + n + ' Prüfungen bestanden' + (process.exitCode ? ', es gibt Fehler' : ''));
