/* Export und Import von Routen: node tests/export.test.js */
'use strict';
const assert = require('assert');
const X = require('../src/exporter.js');
let n = 0;
const t = (name, fn) => { try { fn(); n++; console.log('ok      ' + name); } catch (e) { console.log('FEHLER  ' + name + '\n        ' + e.message); process.exitCode = 1; } };
const NOW = Date.UTC(2026, 11, 5, 20, 30);
const route = { name: 'Grenchen – Samedan über Grimsel & Furka', tas: 105, burn: 32, alt_ft: 11500, wps: [
  { name: 'LSZG Grenchen', id: 'LSZG', kind: 'airport', lon: 7.417222, lat: 47.181667, elev_m: 430 },
  { name: 'Grimselpass', kind: 'pass', lon: 8.3372, lat: 46.5614, elev_m: 2164 },
  { name: 'Furkapass', kind: 'pass', lon: 8.4153, lat: 46.5725, elev_m: 2429 },
  { name: 'Chur', kind: 'place', lon: 9.5329, lat: 46.8499, elev_m: 593 },
  { name: 'Punkt <A> "x"', lon: 9.75, lat: 46.6, elev_m: null },
  { name: 'Punkt <A> "x"', lon: 9.8, lat: 46.55, elev_m: null },
  { name: 'LSZS Samedan', id: 'LSZS', kind: 'airport', lon: 9.884167, lat: 46.534167, elev_m: 1707 }
] };
/* einfache Prüfung, dass jedes geöffnete Element wieder geschlossen wird */
function balanced(xml) {
  const stack = [], re = /<(\/?)([A-Za-z][\w:.-]*)([^>]*?)(\/?)>/g; let m;
  const body = xml.replace(/<\?xml[^>]*\?>/, '');
  while ((m = re.exec(body))) {
    if (m[4] === '/') continue;
    if (m[1] === '/') { const top = stack.pop(); if (top !== m[2]) return 'unerwartet </' + m[2] + '> statt </' + top + '>'; }
    else stack.push(m[2]);
  }
  return stack.length ? 'offen: ' + stack.join(',') : true;
}
const close = (a, b) => Math.abs(a - b) < 1e-5;

t('Kennungen: Flugplätze bleiben, andere sind kurz und eindeutig', () => {
  assert.deepStrictEqual(X.idents(route), ['LSZG', 'GRIMSE', 'FURKAP', 'CHURX', 'PUNKTA', 'PUNKT2', 'LSZS']);
});
t('Garmin FPL', () => {
  const s = X.fpl(route, NOW);
  assert.strictEqual(balanced(s), true);
  assert.ok(s.includes('xmlns="http://www8.garmin.com/xmlschemas/FlightPlan/v1"'));
  assert.ok(s.includes('<created>2026-12-05T20:30:00Z</created>'));
  assert.ok(s.includes('<identifier>LSZG</identifier>\n      <type>AIRPORT</type>\n      <country-code>LS</country-code>'));
  assert.ok(s.includes('<identifier>GRIMSE</identifier>\n      <type>USER WAYPOINT</type>\n      <country-code></country-code>'));
  assert.ok(s.includes('<route-name>GRENCHEN SAMEDAN UBER GRI</route-name>'));
  assert.strictEqual((s.match(/<route-point>/g) || []).length, 7);
  assert.ok(!/[<>&"]\s*x/.test(s.replace(/<[^>]+>/g, '')), 'Sonderzeichen müssen ersetzt sein');
  const back = X.parse(s, 'x.fpl');
  assert.strictEqual(back.wps.length, 7);
  assert.strictEqual(back.wps[0].id, 'LSZG'); assert.strictEqual(back.wps[6].id, 'LSZS');
  assert.ok(close(back.wps[1].lat, 46.5614) && close(back.wps[1].lon, 8.3372));
  assert.strictEqual(back.wps[1].name, 'GRIMSELPASS');
});
t('GPX mit Route (rte), wie es ForeFlight verlangt', () => {
  const s = X.gpx(route, NOW);
  assert.strictEqual(balanced(s), true);
  assert.ok(/<gpx version="1.1" creator="AlpiNav" xmlns="http:\/\/www.topografix.com\/GPX\/1\/1"/.test(s));
  assert.strictEqual((s.match(/<rtept /g) || []).length, 7);
  assert.ok(s.includes('<name>Grenchen – Samedan über Grimsel &amp; Furka</name>'));
  assert.ok(s.includes('<desc>Punkt &lt;A&gt; &quot;x&quot;</desc>'));
  const back = X.parse(s, 'x.gpx');
  assert.strictEqual(back.name, 'Grenchen – Samedan über Grimsel & Furka');
  assert.deepStrictEqual(back.wps.map(w => w.name), ['LSZG Grenchen', 'Grimselpass', 'Furkapass', 'Chur', 'Punkt <A> "x"', 'Punkt <A> "x"', 'LSZS Samedan']);
  assert.strictEqual(back.wps[0].id, 'LSZG'); assert.strictEqual(back.wps[2].elev_m, 2429);
});
t('KML', () => {
  const s = X.kml(route);
  assert.strictEqual(balanced(s), true);
  assert.ok(s.includes('<altitudeMode>absolute</altitudeMode>') && s.includes('7.417222,47.181667,3505'));
  const back = X.parse(s, 'x.kml');
  assert.strictEqual(back.wps.length, 7); assert.strictEqual(back.wps[1].name, 'Grimselpass');
});
t('Routentext und ForeFlight-Link', () => {
  assert.strictEqual(X.routeString(route), 'LSZG 4634N00820E 4634N00825E 4651N00932E 4636N00945E 4633N00948E LSZS');
  assert.strictEqual(X.foreflightUrl(route), 'foreflightmobile://maps/search?q=LSZG+46.5614%2F8.3372+46.5725%2F8.4153+46.8499%2F9.5329+46.6000%2F9.7500+46.5500%2F9.8000+LSZS+105kts+11500ft');
  assert.ok(/^Grenchen/.test(X.listing(route)) && /02  GRIMSE  4634N00820E  Grimselpass/.test(X.listing(route)));
  assert.strictEqual(X.icaoCoord(-33.999, -70.999), '3400S07100W');
});
t('eigenes JSON hin und zurück', () => {
  const back = X.parse(X.json(route), 'x.json');
  assert.strictEqual(back.name, route.name); assert.strictEqual(back.tas, 105); assert.strictEqual(back.alt_ft, 11500);
  assert.deepStrictEqual(back.wps.map(w => [w.name, w.id]), route.wps.map(w => [w.name, w.id]));
});
t('Höhenstufen: JSON behält die Höhe je Abschnitt und die Raten, der ForeFlight-Link nennt die höchste Höhe', () => {
  const steps = JSON.parse(JSON.stringify(route));
  steps.climb = 700; steps.sink = 600;
  steps.wps[1].alt_ft = 12500; steps.wps[3].alt_ft = 9500; steps.wps[6].alt_ft = 4000;          // am letzten Punkt beginnt kein Abschnitt mehr
  assert.deepStrictEqual(X.legAlts(steps), [11500, 12500, 11500, 9500, 11500, 11500]);
  assert.strictEqual(X.cruiseFt(steps), 12500);
  const raw = JSON.parse(X.json(steps));
  assert.deepStrictEqual(raw.wps.map(w => w.alt_ft), [undefined, 12500, undefined, 9500, undefined, undefined, undefined]);
  const back = X.parse(X.json(steps), 'x.json');
  assert.strictEqual(back.climb, 700); assert.strictEqual(back.sink, 600); assert.strictEqual(back.alt_ft, 11500);
  assert.deepStrictEqual(back.wps.map(w => w.alt_ft), [undefined, 12500, undefined, 9500, undefined, undefined, undefined]);
  assert.ok(/\+105kts\+12500ft$/.test(X.foreflightUrl(steps)), X.foreflightUrl(steps));
  const junk = X.parse(JSON.stringify({ wps: [{ name: 'A', lon: 8, lat: 46, alt_ft: 99999 }, { name: 'B', lon: 8.1, lat: 46.1, alt_ft: 'hoch' }] }), 'j.json');
  assert.deepStrictEqual(junk.wps.map(w => w.alt_ft), [undefined, undefined], 'unsinnige Höhen fallen weg');
  assert.strictEqual(JSON.parse(X.json(route)).climb, undefined, 'ohne Raten bleibt die Datei wie bisher');
});
t('KML mit Flugbahn in 3D: Steigflug, Stufen und Vorhang bis zum Boden', () => {
  const r = JSON.parse(JSON.stringify(route));
  r.track = [[7.417222, 47.181667, 430.4], [7.6, 47.05, 2000], [8.3372, 46.5614, 3505.2], [9.884167, 46.534167, 1707]];
  const s = X.kml(r);
  assert.strictEqual(balanced(s), true);
  assert.ok(s.includes('<extrude>1</extrude><altitudeMode>absolute</altitudeMode>') && !s.includes('<tessellate>'), 'Linie mit Vorhang, in echter Höhe');
  assert.ok(s.includes('<coordinates>7.417222,47.181667,430 7.600000,47.050000,2000 8.337200,46.561400,3505 9.884167,46.534167,1707</coordinates>'), s.slice(0, 700));
  assert.ok(s.includes('<PolyStyle>'));
  const back = X.parse(s, 'x.kml');
  assert.strictEqual(back.wps.length, 7, 'eingelesen werden weiterhin die Wegpunkte, nicht die Knicke der Flugbahn');
  assert.ok(X.kml(Object.assign({}, r, { track: [[8, 46, 1000]] })).includes('<tessellate>1</tessellate>'), 'eine Flugbahn aus einem Punkt ist keine');
});
t('fremde Dateien: GPX nur mit Wegpunkten, GPX mit Spur, KML nur mit Linie', () => {
  const a = X.parse('<?xml version="1.0"?><gpx version="1.1"><wpt lat="46.5" lon="8.1"><name>Alpha</name></wpt><wpt lon="8.2" lat="46.6"><name>LSZB</name><desc>Bern</desc></wpt></gpx>', 'tour.gpx');
  assert.deepStrictEqual(a.wps.map(w => [w.name, w.id, w.lat, w.lon]), [['Alpha', undefined, 46.5, 8.1], ['LSZB Bern', 'LSZB', 46.6, 8.2]]);
  assert.strictEqual(a.name, 'tour');
  let trk = '<gpx><trk><trkseg>'; for (let i = 0; i < 500; i++) trk += '<trkpt lat="' + (46 + i / 1000) + '" lon="8"/>'; trk += '</trkseg></trk></gpx>';
  const b = X.parse(trk, 'spur.gpx');
  assert.ok(b.wps.length > 10 && b.wps.length <= 60, String(b.wps.length));
  const c = X.parse('<kml><Document><name>Linie</name><Placemark><LineString><coordinates>8,46,0 8.5,46.5,0\n9,47,0</coordinates></LineString></Placemark></Document></kml>', 'l.kml');
  assert.strictEqual(c.wps.length, 3); assert.strictEqual(c.name, 'Linie');
});
t('unbrauchbare Dateien werden mit einer verständlichen Meldung abgelehnt', () => {
  assert.throws(() => X.parse('', 'a.gpx'), /leer/);
  assert.throws(() => X.parse('hallo', 'a.txt'), /Format/);
  assert.throws(() => X.parse('<gpx></gpx>', 'a.gpx'), /keine Wegpunkte/);
  assert.throws(() => X.parse('{"x":1}', 'a.json'), /keine Route/);
});
t('Dateiname', () => { assert.strictEqual(X.fileName(route, 'fpl'), 'AlpiNav-Grenchen-Samedan-uber-Grimsel-Furka.fpl'); });
console.log('\n' + n + ' Prüfungen bestanden' + (process.exitCode ? ', es gibt Fehler' : ''));
