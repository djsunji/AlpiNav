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
  assert.strictEqual(first.reservation, 'required'); assert.strictEqual(first.hours, 'Jun-Oct');
  const bad = list.find(h => h.id === 'hn505');
  assert.deepStrictEqual([bad.web, bad.email, bad.phones.length], ['', '', 0]);
  assert.strictEqual(list.find(h => h.id === 'hw502').web, 'https://www.example.org');
  assert.strictEqual(list.find(h => h.id === 'hn503').beds, 6);
});
console.log('\n' + n + ' Prüfungen bestanden' + (process.exitCode ? ', es gibt Fehler' : ''));
