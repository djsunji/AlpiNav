/* Hütten: Antwort von Overpass in Hütten mit Kontakt verwandeln. node tests/huts.test.js */
'use strict';
const assert = require('assert');
const H = require('../src/huts.js');
let data = null;
try { data = require('./harness.js').hutElements; } catch (e) { /* ohne Playwright */ }
let n = 0;
const t = (name, fn) => { try { fn(); n++; console.log('ok      ' + name); } catch (e) { console.log('FEHLER  ' + name + '\n        ' + e.message); process.exitCode = 1; } };

t('Die Abfrage holt Berghütten und Biwaks der Schweiz mit Mittelpunkt', () => {
  assert.ok(/area\(3600051701\)/.test(H.QUERY) && /"tourism"="alpine_hut"/.test(H.QUERY) && /"tourism"="wilderness_hut"/.test(H.QUERY) && /out tags center/.test(H.QUERY), H.QUERY);
});
t('Telefon: Schweizer Nummern bekommen die Landesvorwahl, zu kurze fallen weg', () => {
  assert.deepStrictEqual(H.phones('033 853 00 00'), [{ shown: '033 853 00 00', tel: '+41338530000' }]);
  assert.deepStrictEqual(H.phones('+41 33 853 12 84; 0041 79 123 45 67'), [{ shown: '+41 33 853 12 84', tel: '+41338531284' }, { shown: '0041 79 123 45 67', tel: '+41791234567' }]);
  assert.deepStrictEqual(H.phones('12'), []);
  assert.deepStrictEqual(H.phones('<script>'), []);
});
t('E-Mail und Website: nur brauchbare Adressen, Website immer mit https', () => {
  assert.strictEqual(H.email('mailto:huette@example.ch'), 'huette@example.ch');
  assert.strictEqual(H.email('kein mail'), '');
  assert.strictEqual(H.website('www.example.org'), 'https://www.example.org');
  assert.strictEqual(H.website('javascript:alert(1)'), '');
  assert.strictEqual(H.website('http://example.org/a?b=1'), 'http://example.org/a?b=1');
});
if (data) t('Beispieldaten der Browser-Prüfung: fünf Hütten, SAC erkannt, Kontakt bereinigt, Hotel weg', () => {
  const list = H.normalize(data());
  assert.deepStrictEqual(list.map(h => [h.id, h.name, h.kind, h.sac, h.ele]), [
    ['hw502', 'Berghaus Bort', 'Berghütte', false, 1570],
    ['hn503', 'Biwak am Grat', 'Biwak', false, 2380],
    ['hn505', 'Hütte mit falschem Kontakt', 'Berghütte', false, null],
    ['hn501', 'Testhütte First', 'SAC-Hütte', true, 2167],
    ['hn504', 'Hütte ohne Namen', 'Berghütte', false, 3260]]);
  const first = list.find(h => h.id === 'hn501');
  assert.strictEqual(first.beds, 40); assert.strictEqual(first.winter, true); assert.strictEqual(first.email, 'huette@example.ch'); assert.strictEqual(first.web, 'https://example.ch/huette');
  assert.strictEqual(first.reservation, 'required'); assert.strictEqual(first.hours, 'Jun-Oct'); assert.strictEqual(first.open, 'Juni bis Okt.');
  assert.strictEqual(first.warden, 'Anna und Beat Muster'); assert.deepStrictEqual(first.meals, ['Frühstück', 'Abendessen']); assert.deepStrictEqual(first.pay, ['Karte', 'Twint']);
  assert.strictEqual(first.water, true); assert.strictEqual(first.price, '');
  const bad = list.find(h => h.id === 'hn505');
  assert.deepStrictEqual([bad.web, bad.email, bad.phones.length], ['', '', 0]);
  assert.strictEqual(list.find(h => h.id === 'hw502').web, 'https://www.example.org');
  assert.strictEqual(list.find(h => h.id === 'hn503').beds, 6);
});
t('Öffnungszeiten von OpenStreetMap in Worten, Unbekanntes bleibt stehen', () => {
  assert.strictEqual(H.hoursText('Jun 15-Sep 30: 00:00-24:00; Oct off'), '15. Juni bis 30. Sept.; Okt.: zu');
  assert.strictEqual(H.hoursText('24/7'), 'ganzjährig');
  assert.strictEqual(H.hoursText('Mo-Su 00:00-24:00'), 'täglich');
  assert.strictEqual(H.hoursText('Jul-Sep; Dec 26-Apr 15'), 'Juli bis Sept.; 26. Dez. bis 15. April');
  assert.strictEqual(H.hoursText('nach Absprache'), 'nach Absprache');
  assert.strictEqual(H.hoursText(''), '');
});
t('Preis nur, wenn er erfasst ist; ein Biwak ohne Gebühr ist kostenlos; der SAC als Besitzer zählt', () => {
  const l = H.normalize([
    { type: 'node', id: 1, lat: 46.5, lon: 8, tags: { tourism: 'wilderness_hut', name: 'Biwak A', fee: 'no' } },
    { type: 'node', id: 2, lat: 46.5, lon: 8, tags: { tourism: 'alpine_hut', name: 'Hütte B', charge: 'CHF 35', owner: 'SAC Sektion Bern', operator: 'Familie Muster', fee: 'yes' } },
    { type: 'node', id: 3, lat: 46.5, lon: 8, tags: { tourism: 'alpine_hut', name: 'Hütte C', fee: 'yes', dog: 'leashed', 'payment:reka': 'yes', kitchen: 'yes' } }]);
  const by = Object.fromEntries(l.map(h => [h.name, h]));
  assert.strictEqual(by['Biwak A'].price, 'kostenlos');
  assert.deepStrictEqual([by['Hütte B'].price, by['Hütte B'].sac, by['Hütte B'].owner, by['Hütte B'].kind], ['CHF 35', true, 'SAC Sektion Bern', 'SAC-Hütte']);
  assert.deepStrictEqual([by['Hütte C'].price, by['Hütte C'].dog, by['Hütte C'].pay, by['Hütte C'].meals], ['', 'leashed', ['Reka'], ['Kochstelle zum Selberkochen']]);
});
t('Die Liste der gelesenen Merkmale deckt alles ab, was normalize() braucht', () => {
  ['name', 'operator', 'owner', 'contact:person', 'opening_hours', 'phone', 'email', 'website', 'reservation:website', 'charge', 'fee', 'capacity:winter_room', 'breakfast', 'dinner'].forEach(k => assert.ok(H.TAGS.includes(k), k));
});
console.log('\n' + n + ' Prüfungen bestanden' + (process.exitCode ? ', es gibt Fehler' : ''));
