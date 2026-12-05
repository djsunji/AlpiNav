/* Tests für den GAFOR-Leser: node tests/gafor.test.js */
'use strict';
const assert = require('assert');
const path = require('path');
const G = require(path.join(__dirname, '..', 'src', 'gafor.js'));

let n = 0;
function t(name, fn) { fn(); n++; console.log('ok  ' + name); }

t('Beispieltext: alle 27 Routen, Gültigkeit 06', () => {
  const r = G.parse(G.EXAMPLE);
  assert.strictEqual(r.found.length, 27);
  assert.strictEqual(r.missing.length, 0);
  assert.strictEqual(r.validFrom, 6);
  assert.deepStrictEqual(r.cats['01'], ['D', 'D', 'O']);
  assert.deepStrictEqual(r.cats['93'], ['M', 'D', 'O']);
});

t('kompakt, mehrere Routen je Zeile', () => {
  const r = G.parse('GAFOR SWITZERLAND VALID 08-14 UTC\n01 OOO 02 OOD 11 DDM\n12 XXX 13 MDO');
  assert.strictEqual(r.validFrom, 8);
  assert.deepStrictEqual(r.cats['02'], ['O', 'O', 'D']);
  assert.deepStrictEqual(r.cats['11'], ['D', 'D', 'M']);
  assert.deepStrictEqual(r.cats['12'], ['X', 'X', 'X']);
  assert.deepStrictEqual(r.cats['13'], ['M', 'D', 'O']);
  assert.strictEqual(r.found.length, 5);
});

t('mit Routennamen und Trennzeichen', () => {
  const r = G.parse('01 Basel - Schaffhausen: O / D / M\n72\tGoldau-Gotthardpass-Biasca\tX\tX\tM\n44 Brig–Simplonpass–Domodossola   D,D,O');
  assert.deepStrictEqual(r.cats['01'], ['O', 'D', 'M']);
  assert.deepStrictEqual(r.cats['72'], ['X', 'X', 'M']);
  assert.deepStrictEqual(r.cats['44'], ['D', 'D', 'O']);
});

t('gesprochene Form und Wörter in vier Sprachen', () => {
  const r = G.parse('Route 53 Spiez-Gemmipass-Sion: Oscar, Delta, X-Ray\n61 offen schwierig geschlossen\n83 ouvert difficile fermé\n93 aperto critico chiuso\n21 open marginal closed');
  assert.deepStrictEqual(r.cats['53'], ['O', 'D', 'X']);
  assert.deepStrictEqual(r.cats['61'], ['O', 'D', 'X']);
  assert.deepStrictEqual(r.cats['83'], ['O', 'D', 'X']);
  assert.deepStrictEqual(r.cats['93'], ['O', 'M', 'X']);
  assert.deepStrictEqual(r.cats['21'], ['O', 'M', 'X']);
});

t('Zeitfenster in der Zeile verwirren den Leser nicht', () => {
  const r = G.parse('ROUTE 06-08 08-10 10-12 UTC\n01 Basel-Schaffhausen 06-08 O 08-10 D 10-12 M\n12 06-08 X 08-10 M 10-12 D');
  assert.deepStrictEqual(r.cats['01'], ['O', 'D', 'M']);
  assert.deepStrictEqual(r.cats['12'], ['X', 'M', 'D']);
  assert.strictEqual(r.found.length, 2);
});

t('Gruppen und 99 = alle; einzelne Route gewinnt', () => {
  let r = G.parse('99 O O O\n72 X M M');
  assert.strictEqual(r.found.length, 27);
  assert.deepStrictEqual(r.cats['41'], ['O', 'O', 'O']);
  assert.deepStrictEqual(r.cats['72'], ['X', 'M', 'M']);
  r = G.parse('40 D D O');
  assert.deepStrictEqual(r.found, ['41', '42', '43', '44', '45']);
});

t('eine Kategorie je Route gilt nur für das gewählte Fenster', () => {
  const r = G.parse('01 O 02 D 11 X\n12 M');
  assert.deepStrictEqual(r.single, { '01': 'O', '02': 'D', '11': 'X', '12': 'M' });
  assert.deepStrictEqual(r.cats, {});
});

t('Kategorien auf der Folgezeile', () => {
  const r = G.parse('33 Meiringen-Brünig-Küssnacht-Goldau\nD D O\n71\nOOO');
  assert.deepStrictEqual(r.cats['33'], ['D', 'D', 'O']);
  assert.deepStrictEqual(r.cats['71'], ['O', 'O', 'O']);
});

t('Legende, Kopfzeilen und Fliesstext erzeugen keine Einträge', () => {
  const r = G.parse('GAFOR SCHWEIZ, AUSGABE 05.12.2026 05:45 UTC, GUELTIG 06-12 UTC\nO = OPEN, D = DIFFICULT, M = MARGINAL, X = CLOSED\nReferenzhöhe 7200 ft\nNächste Ausgabe 07:45 UTC');
  assert.strictEqual(r.found.length, 0);
  assert.strictEqual(r.validFrom, 6);
});

t('unklare Zeilen werden gemeldet, nicht geraten', () => {
  const r = G.parse('01 O D\n02 O D M');
  assert.strictEqual(r.cats['01'], undefined);
  assert.deepStrictEqual(r.cats['02'], ['O', 'D', 'M']);
  assert.strictEqual(r.unclear.length, 1);
});

t('Gültigkeit: verschiedene Schreibweisen', () => {
  assert.strictEqual(G.parseValidity('VALID 0600-1200 UTC'), 6);
  assert.strictEqual(G.parseValidity('Gültig von 12 bis 18 UTC'), 12);
  assert.strictEqual(G.parseValidity('051600/052200'), 16);
  assert.strictEqual(G.parseValidity('04-10 UTC'), 4);
  assert.strictEqual(G.parseValidity('06-08 UTC'), null);
  assert.strictEqual(G.parseValidity('kein Hinweis'), null);
});

t('Zeitfenster-Texte und Gültigkeitslage', () => {
  assert.deepStrictEqual(G.periodLabels(6), ['06–08', '08–10', '10–12']);
  assert.deepStrictEqual(G.periodLabels(null), ['1. Fenster', '2. Fenster', '3. Fenster']);
  const entered = Date.UTC(2026, 11, 5, 5, 50);
  assert.strictEqual(G.validity(6, entered, Date.UTC(2026, 11, 5, 5, 55)).state, 'future');
  let v = G.validity(6, entered, Date.UTC(2026, 11, 5, 8, 30));
  assert.strictEqual(v.state, 'valid'); assert.strictEqual(v.period, 1);
  v = G.validity(6, entered, Date.UTC(2026, 11, 5, 11, 59));
  assert.strictEqual(v.period, 2);
  assert.strictEqual(G.validity(6, entered, Date.UTC(2026, 11, 5, 12, 0)).state, 'expired');
  assert.strictEqual(G.validity(null, entered, Date.UTC(2026, 11, 5, 13, 0)).state, 'old');
});

t('Export und erneutes Einlesen ergeben dasselbe', () => {
  const a = G.parse(G.EXAMPLE);
  const b = G.parse(G.serialise(a.cats, a.validFrom));
  assert.deepStrictEqual(b.cats, a.cats);
  assert.strictEqual(b.validFrom, 6);
});

console.log(n + ' Tests bestanden');
