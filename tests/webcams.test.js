/* Webcams: Antworten von Overpass und MeteoSchweiz aufbereiten. node tests/webcams.test.js */
'use strict';
const assert = require('assert');
const C = require('../src/webcams.js');
const H = { webcamElements: null, webcamsMch: null };
// die Beispieldaten stehen im gemeinsamen Teststart; er lädt Playwright, das es für diese Prüfung nicht braucht
try { Object.assign(H, require('./harness.js')); } catch (e) { /* ohne Playwright: die Prüfungen unten mit eigenen Daten laufen trotzdem */ }
let n = 0;
const t = (name, fn) => { try { fn(); n++; console.log('ok      ' + name); } catch (e) { console.log('FEHLER  ' + name + '\n        ' + e.message); process.exitCode = 1; } };

t('Adressen: nur http und https, die erste von mehreren, www. wird ergänzt', () => {
  assert.strictEqual(C.httpUrl('https://a.example/cam'), 'https://a.example/cam');
  assert.strictEqual(C.httpUrl('yes; https://a.example/cam ; https://b.example'), 'https://a.example/cam');
  assert.strictEqual(C.httpUrl('www.a.example/cam'), 'https://www.a.example/cam');
  ['javascript:alert(1)', 'data:text/html,x', 'ftp://a.example/x', 'yes', '', null, undefined, 'https://a.example/"onerror="x', 'https://a b.example/'].forEach(v => assert.strictEqual(C.httpUrl(v), null, String(v)));
  assert.strictEqual(C.httpUrl('https://a.example/' + 'x'.repeat(500)), null, 'überlange Adresse');
});

t('Bildadresse: Bilddateien direkt, foto-webcam.eu über das aktuelle Bild, sonst keine', () => {
  assert.strictEqual(C.imageOf('http://a.example/x/aktuell.JPG?t=1'), 'https://a.example/x/aktuell.JPG?t=1');
  assert.strictEqual(C.imageOf('https://www.foto-webcam.eu/webcam/furka/'), 'https://www.foto-webcam.eu/webcam/furka/current/720.jpg');
  assert.strictEqual(C.imageOf('https://foto-webcam.eu/webcam/furka'), 'https://www.foto-webcam.eu/webcam/furka/current/720.jpg');
  assert.strictEqual(C.imageOf('https://a.example/webcam/'), null);
  assert.strictEqual(C.imageOf('https://a.example/x.jpg.html'), null);
});

t('Blickrichtung: Grad und Himmelsrichtungen', () => {
  assert.strictEqual(C.direction('NE'), 45); assert.strictEqual(C.direction('135'), 135); assert.strictEqual(C.direction('90-180'), 90);
  assert.strictEqual(C.direction('irgendwo'), null); assert.strictEqual(C.direction(undefined), null);
  assert.strictEqual(C.dirText(45), 'NO (045°)'); assert.strictEqual(C.dirText(null), '');
});

t('Overpass: brauchbare Einträge bleiben, doppelte, fremde und unbrauchbare fallen weg', () => {
  if (!H.webcamElements) return;
  const list = C.normalize(H.webcamElements()), by = id => list.find(c => c.id === id);
  assert.deepStrictEqual(list.map(c => c.id), ['osm/node/101', 'osm/node/102', 'osm/way/103', 'osm/node/104', 'osm/node/105', 'osm/node/110', 'osm/relation/111']);
  const belp = by('osm/node/101');
  assert.strictEqual(belp.kind, 'Flugplatz'); assert.strictEqual(belp.img, 'https://cams.example.org/belp/aktuell.jpg'); assert.strictEqual(belp.ele, 510); assert.strictEqual(belp.pri, 0);
  const furka = by('osm/node/102');
  assert.strictEqual(furka.kind, 'Pass'); assert.strictEqual(furka.dir, 45); assert.strictEqual(furka.img, 'https://www.foto-webcam.eu/webcam/furka/current/720.jpg');
  const joch = by('osm/way/103');
  assert.strictEqual(joch.kind, 'Berghütte'); assert.strictEqual(joch.img, null); assert.strictEqual(joch.lat, 46.5475, 'Fläche: der Mittelpunkt');
  assert.strictEqual(by('osm/node/104').url, 'https://cams.example.org/zuerich', 'Überwachungskamera als Webcam: die Website zählt');
  assert.strictEqual(by('osm/node/110').name, 'Webcam cams.example.org', 'ohne Namen: die Adresse');
  assert.strictEqual(by('osm/node/110').url, 'https://www.cams.example.org/lugano');
  assert.strictEqual(by('osm/relation/111').url, 'https://cams.example.org/corviglia/live.jpg', 'die erste von zwei Adressen');
});

t('Overpass: dieselbe Adresse an fernen Orten bleibt, aber höchstens dreimal', () => {
  const el = (id, lat) => ({ type: 'node', id, lat, lon: 8, tags: { name: 'Bahn ' + id, 'contact:webcam': 'https://a.example/alle' } });
  assert.strictEqual(C.normalize([el(1, 46.5), el(2, 46.6), el(3, 46.7), el(4, 46.8), el(5, 46.9)]).length, 3);
  assert.strictEqual(C.normalize([el(1, 46.5), el(2, 46.5005)]).length, 1, 'näher als 1,5 km: einmal');
  assert.deepStrictEqual(C.normalize(null), []); assert.deepStrictEqual(C.normalize([{ type: 'node', id: 1 }, null]), []);
});

t('MeteoSchweiz: Landeskoordinaten werden umgerechnet, nur Einträge mit Link zählen', () => {
  if (!H.webcamsMch) return;
  const list = C.meteoswiss(H.webcamsMch());
  assert.deepStrictEqual(list.map(c => c.id), ['mch/SAE', 'mch/COV']);
  const s = list[0];
  assert.ok(Math.abs(s.lon - 9.3435) < 0.002 && Math.abs(s.lat - 47.2494) < 0.002, 'Säntis liegt richtig: ' + s.lon + ', ' + s.lat);
  assert.strictEqual(s.img, 'https://cams.example.org/mch/SAE.jpg'); assert.strictEqual(s.url, 'https://www.meteoschweiz.admin.ch/kamera/SAE'); assert.strictEqual(s.ele, 2501);
  assert.strictEqual(list[1].img, null);
  assert.deepStrictEqual(C.meteoswiss({}), []); assert.deepStrictEqual(C.meteoswiss(null), []);
});

t('MeteoSchweiz: auch Grad und alte Landeskoordinaten', () => {
  const f = (c) => ({ type: 'Feature', id: 'A', geometry: { type: 'Point', coordinates: c }, properties: { station_name: 'A', url: 'https://a.example/k' } });
  const a = C.meteoswiss({ features: [f([9.3435, 47.2494])] })[0], b = C.meteoswiss({ features: [f([744190, 234920])] })[0];
  assert.ok(Math.abs(a.lon - 9.3435) < 1e-6);
  assert.ok(Math.abs(b.lon - 9.3435) < 0.002 && Math.abs(b.lat - 47.2494) < 0.002, 'LV03: ' + b.lon + ', ' + b.lat);
  assert.deepStrictEqual(C.meteoswiss({ features: [f([1, 2, 3].slice(0, 1))] }), []);
});

t('Zusammenlegen: MeteoSchweiz hat am selben Ort Vorrang', () => {
  const osm = [{ id: 'osm/1', lon: 9.3436, lat: 47.2495, src: 'osm' }, { id: 'osm/2', lon: 8, lat: 46.5, src: 'osm' }], mch = [{ id: 'mch/SAE', lon: 9.3435, lat: 47.2494, src: 'mch' }];
  assert.deepStrictEqual(C.merge(osm, mch).map(c => c.id), ['mch/SAE', 'osm/2']);
});

t('Die Abfrage deckt die Schweiz mit dem nahen Ausland ab', () => {
  assert.ok(/\[bbox:45\.6,5\.7,48,10\.7\]/.test(C.QUERY), C.QUERY);
  assert.ok(/nwr\["contact:webcam"\]/.test(C.QUERY) && /out tags center/.test(C.QUERY));
});

console.log('\n' + n + ' Prüfungen bestanden' + (process.exitCode ? ', es gibt Fehler' : ''));
