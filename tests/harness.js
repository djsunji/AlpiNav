/* Gemeinsamer Start für die Browser-Tests: Chrome ohne Fenster, Kartendienste nach Bedarf umgeleitet. */
'use strict';
const path = require('path');
const fs = require('fs');
// Playwright: zuerst das übliche Paket, sonst der Pfad aus PLAYWRIGHT_PATH oder der Ort in der Bauumgebung
let playwright;
try { playwright = require(process.env.PLAYWRIGHT_PATH || 'playwright'); } catch (e) { playwright = require('/opt/node-tools/node_modules/playwright'); }
const { chromium } = playwright;
const CHROME = process.env.CHROME_PATH || (fs.existsSync('/usr/bin/google-chrome') ? '/usr/bin/google-chrome' : undefined);

const ROOT = path.join(__dirname, '..');
const Fog = require('../src/fog.js'), Turb = require('../src/turb.js');
const MVT = require('./mvt.js'), VTW = require('./vtworld.js');
const STATIONS = JSON.parse(fs.readFileSync(path.join(ROOT, 'src', 'stations.js'), 'utf8').replace(/^[\s\S]*?=\s*/, '').replace(/;\s*$/, ''));
/* Was beim Start schon im Browser liegt, damit jede Prüfung dieselbe Ausgangslage hat: alle Abschnitte der Reiter offen, Wetter in 3D,
 * Hochnebel und Turbulenz aus (in der App sind sie von Anfang an eingeschaltet). opts.store überschreibt einzelne Einträge,
 * null lässt einen Eintrag ganz weg: dann gilt die Voreinstellung der App. */
// mode: die Prüfungen beginnen in der Luft, ohne Startseite; wer zu Fuss prüft, setzt { mode: { mode: 'fuss', ask: false } }
const STORE = { sections: { '*': true }, wx3d: { on: false, fog: false }, wxlive: { turb: false }, mode: { mode: 'luft', ask: false } };
const TILE_BASE = fs.readFileSync(path.join(__dirname, 'tile_base.png'));
const TILE_OVERLAY = fs.readFileSync(path.join(__dirname, 'tile_overlay.png'));
const TILE_WHITE = fs.readFileSync(path.join(__dirname, 'tile_white.png'));

async function open(opts = {}) {
  const proxy = process.env.HTTPS_PROXY || process.env.https_proxy;
  // opts.browser: ein schon offener Browser (zweite Seite in eigenem Kontext, etwa für den Live-Standort: wer teilt und wer zusieht)
  const browser = opts.browser || await chromium.launch({
    executablePath: CHROME, headless: true,
    args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist', '--enable-webgl',
      '--allow-file-access-from-files'].concat(proxy ? ['--proxy-server=' + proxy] : [])
  });
  // opts.geo: { latitude, longitude, accuracy }: der Standort ist freigegeben und liefert diese Position. Ohne opts.geo lehnt der Browser die Frage ab.
  const context = await browser.newContext(Object.assign({ viewport: opts.viewport || { width: 1440, height: 900 }, deviceScaleFactor: opts.dpr || 1,
    colorScheme: opts.dark ? 'dark' : 'light', hasTouch: !!opts.touch, isMobile: !!opts.mobile }, opts.geo ? { geolocation: opts.geo, permissions: ['geolocation'] } : {}));
  const page = await context.newPage();
  // opts.serial: { baud, lines, granted }: nachgebauter GPS-Empfänger an einem seriellen Anschluss (Web Serial)
  if (opts.serial) await page.addInitScript(fakeSerial, opts.serial);
  // opts.store: Einstellungen, die schon im Browser liegen sollen: { 'gps': {...}, ... }
  const store = Object.assign({}, STORE, opts.store || {});
  Object.keys(store).forEach(k => { if (store[k] === null) delete store[k]; });
  await page.addInitScript(o => { try { Object.keys(o).forEach(k => { if (localStorage.getItem('alpinav.' + k) === null) localStorage.setItem('alpinav.' + k, JSON.stringify(o[k])); }); } catch (e) { /* kein Speicher */ } }, store);
  /* Hütten: statt der fest eingebauten Liste (src/huts-data.js, vom Bot aufgefrischt) die Beispieldaten, damit jede Prüfung dieselben Hütten
   * hat. opts.huts === 'overpass': keine Liste, die App fragt Overpass; opts.huts === false: keine Liste, und die Abfrage scheitert. */
  await page.addInitScript(o => { Object.defineProperty(window, 'AlpiHutsData', { configurable: true, get: () => o, set: () => {} }); },
    opts.huts === 'overpass' || opts.huts === false ? null : { v: 1, at: '2026-12-01', elements: hutElements() });
  const log = { errors: [], warnings: [], requests: {}, external: [] };
  page.on('console', m => { const t = m.type(); if (t === 'error') log.errors.push(m.text()); else if (t === 'warning') log.warnings.push(m.text()); });
  page.on('pageerror', e => log.errors.push('PAGEERROR ' + e.message));
  const count = h => { log.requests[h] = (log.requests[h] || 0) + 1; };

  // opts.url: Seite von einem lokalen Server (Artefakt-Fassung). Dort ist alles Fremde gesperrt; jeder Versuch wird notiert.
  if (opts.url) {
    await page.addInitScript(() => { window.__csp = []; document.addEventListener('securitypolicyviolation', e => window.__csp.push(e.violatedDirective + ' ' + e.blockedURI)); });
    await context.route(u => !u.href.startsWith(opts.url) && !/^(data|blob):/.test(u.href), route => {
      // MapLibre GL JS kommt im Artefakt von cdnjs: hier aus vendor/ beantwortet, die Prüfsumme muss also stimmen
      const lib = route.request().url().match(/^https:\/\/cdnjs\.cloudflare\.com\/ajax\/libs\/maplibre-gl\/[\d.]+\/(maplibre-gl\.(js|css))$/);
      if (lib) return route.fulfill({ status: 200, contentType: lib[2] === 'js' ? 'text/javascript' : 'text/css', headers: { 'access-control-allow-origin': '*' }, body: fs.readFileSync(path.join(ROOT, 'vendor', lib[1])) });
      log.external.push(route.request().url()); return route.abort('blockedbyclient');
    });
  }
  // opts.claude: nachgebaute Laufzeit des Artefakts (window.claude.use) mit Speicher, Person und Dateiablage
  if (opts.claude) await page.addInitScript(fakeClaude, opts.claude === true ? {} : opts.claude);
  // swisstopo: echte Kacheln sind von hier nicht erreichbar -> Testkacheln oder Abbruch
  await context.route(/https:\/\/wmts\.geo\.admin\.ch\/.*/, route => {
    count('wmts');
    if (opts.swisstopo === false) return route.abort('failed');
    const url = route.request().url();
    const overlay = /ch\.bazl\.luftraeume|sperr-gefahren|gebirgslande|flugplaetze|swisstlm3d-wanderwege/.test(url);
    if (/swisstlm3d-wanderwege/.test(url)) { count('hike'); if (opts.hikeWmts === false) return route.fulfill({ status: 503, contentType: 'text/plain', body: 'Dienst antwortet nicht' }); }          // 503 und nicht 404: eine fehlende Kachel (404) gilt der Karte nicht als Ausfall
    // opts.tile: eigene Testkachel für die Grundkarten; opts.whiteFrom: ab dieser Zoomstufe kommen ganz weisse Kacheln (wie ausserhalb der Kartenblätter)
    const zm = url.match(/\/3857\/(\d+)\//);
    if (!overlay && opts.whiteFrom && zm && +zm[1] >= opts.whiteFrom) return route.fulfill({ status: 200, contentType: 'image/png', headers: { 'access-control-allow-origin': '*' }, body: TILE_WHITE });
    return route.fulfill({ status: 200, contentType: 'image/png', headers: { 'access-control-allow-origin': '*' }, body: overlay ? TILE_OVERLAY : (opts.tile || TILE_BASE) });
  });
  // Kartendienst (WMS): Ersatz für die Wanderwege, wenn der Kacheldienst ausfällt
  await context.route(/https:\/\/wms\.geo\.admin\.ch\/.*/, route => {
    count('wms');
    if (opts.swisstopo === false) return route.abort('failed');
    return route.fulfill({ status: 200, contentType: 'image/png', headers: { 'access-control-allow-origin': '*' }, body: TILE_OVERLAY });
  });
  await context.route(/https:\/\/api3\.geo\.admin\.ch\/.*/, route => {
    count('api3');
    if (opts.swisstopo === false) return route.abort('failed');
    const url = route.request().url();
    // Wanderland Schweiz: Routen suchen und eine Route als Linie holen
    if (url.includes('/MapServer/find') && url.includes('ch.astra.wanderland')) {
      count('wanderland');
      const q = (new URL(url).searchParams.get('searchText') || '').toLowerCase();
      return route.fulfill({ status: 200, contentType: 'application/json', headers: { 'access-control-allow-origin': '*' }, body: JSON.stringify({ results: wanderland().filter(r => r.attributes.chmobil_title.toLowerCase().includes(q)) }) });
    }
    const wl = url.match(/\/MapServer\/ch\.astra\.wanderland\/([^?/]+)/);
    if (wl) {
      count('wanderland-route');
      const id = decodeURIComponent(wl[1]), hit = wanderland().find(r => r.featureId === id);
      if (!hit || opts.wanderlandRoute === false) return route.fulfill({ status: 404, contentType: 'application/json', headers: { 'access-control-allow-origin': '*' }, body: JSON.stringify({ detail: 'No feature', status: 404 }) });
      return route.fulfill({ status: 200, contentType: 'application/json', headers: { 'access-control-allow-origin': '*' },
        body: JSON.stringify({ feature: { type: 'Feature', id, layerBodId: 'ch.astra.wanderland', geometry: { type: 'MultiLineString', coordinates: hit.line }, properties: hit.attributes } }) });
    }
    if (url.includes('/height')) return route.fulfill({ status: 200, contentType: 'application/json', headers: { 'access-control-allow-origin': '*' }, body: JSON.stringify({ height: '1234.5' }) });
    if (url.includes('/MapServer/identify') && url.includes('layers=all:ch.astra.wanderland')) {
      // Fenster eines Wanderwegs: Wanderrouten an einem Punkt, Sperrungen und Umleitungen entlang einer Linie (Testwelt oberhalb von Grindelwald).
      // opts.trailInfo === false: alle Auskünfte zum Weg fallen aus; opts.trailClosed === false: nur die Sperrungen.
      const closed = url.includes('sperrungen_umleitungen'), g = new URL(url).searchParams.get('geometry') || '';
      count(closed ? 'trail-closed' : 'trail-routes');
      if (opts.trailInfo === false || (closed && opts.trailClosed === false)) return route.abort('failed');
      let pts = [];
      try { pts = g[0] === '{' ? JSON.parse(g).paths[0] : [g.split(',').map(Number)]; } catch (e) { pts = []; }
      const c = pts[Math.floor(pts.length / 2)] || [0, 0];
      log.trail = log.trail || {}; log.trail[closed ? 'closed' : 'routes'] = { n: pts.length, mid: c, url };
      let rows = [];
      if (closed) { if (c[1] > 46.660 && c[1] < 46.672 && opts.trailClosed !== 'none') rows = trailClosures(); }          // der Alpinwanderweg First – Grat ist gesperrt
      else if (c[1] > 46.640 && c[1] < 46.658 && Math.abs(c[0] - 8.056) < 0.004) rows = trailRoutes();          // über den Bergwanderweg Bort – First laufen zwei Routen
      return route.fulfill({ status: 200, contentType: 'application/json', headers: { 'access-control-allow-origin': '*' }, body: JSON.stringify({ results: rows }) });
    }
    if (url.includes('/MapServer/identify') && url.includes('esriGeometryEnvelope') && /returnGeometry=true/.test(url)) {
      // Lufträume in 3D: alle Lufträume einer Ebene samt Umriss
      count('airspace3d');
      if (opts.airspace3d === false) return route.abort('failed');
      const layer = (url.match(/layers=all:([\w.\-]+)/) || [])[1] || '', offset = +((url.match(/offset=(\d+)/) || [0, 0])[1]);
      return route.fulfill({ status: 200, contentType: 'application/json', headers: { 'access-control-allow-origin': '*' }, body: JSON.stringify({ results: offset ? [] : airspaces3d(layer) }) });
    }
    if (url.includes('/MapServer/identify')) {
      count('identify');
      const line = url.includes('esriGeometryPolyline');
      const rows = [
        { layerBodId: 'ch.bazl.luftraeume-kontrollzonen', attributes: { name: 'CTR BERN', designator: 'LSZB', type: 'CTR', loli_value: 0, loli_type: 'AGL', upli_value: 5500, upli_type: 'AMSL' } },
        { layerBodId: 'ch.bazl.luftraeume-nahkontrollbezirke', attributes: { name: 'TMA BERN SECTOR 2', designator: 'LSZB-2', type: 'TMA', loli_value: 5500, loli_type: 'AMSL', upli_value: 100, upli_type: 'FL' } }
      ].concat(line ? [{ layerBodId: 'ch.bazl.luftraeume-nahkontrollbezirke', attributes: { name: 'TMA MEIRINGEN SECTOR 2', designator: 'LSMM-2', type: 'TMA', loli_value: 7500, loli_type: 'AMSL', upli_value: 130, upli_type: 'FL' } },
        { layerBodId: 'ch.bazl.luftraeume-kontrollbezirke', attributes: { name: 'CTA ZURICH', designator: 'LSAZ', type: 'CTA', loli_value: 2000, loli_type: 'AGL', upli_value: 245, upli_type: 'FL' } }] : []);
      return route.fulfill({ status: 200, contentType: 'application/json', headers: { 'access-control-allow-origin': '*' }, body: JSON.stringify({ results: rows }) });
    }
    return route.fulfill({ status: 200, contentType: 'application/json', headers: { 'access-control-allow-origin': '*' },
      body: JSON.stringify({ results: [{ attrs: { label: '<i>Alp</i> <b>Testalp</b> (BE) - Grindelwald', lat: 46.62, lon: 8.03, origin: 'gazetteer' } }] }) });
  });
  // Vektordaten von swisstopo: Kacheln aus der Testwelt (Wanderwege oberhalb von Grindelwald, Flugplatz Bern-Belp), leere Kacheln
  // anderswo. opts.vt === false: der Dienst fällt aus.
  await context.route(/https:\/\/vectortiles\d?\.geo\.admin\.ch\/.*/, route => {
    count('vt');
    if (opts.vt === false || opts.swisstopo === false) return route.abort('failed');
    const m = route.request().url().match(/\/(\d+)\/(\d+)\/(\d+)\.pbf/);
    const buf = (m && MVT.tileFromWorld(VTW.world(), +m[1], +m[2], +m[3])) || Buffer.alloc(0);
    return route.fulfill({ status: 200, contentType: 'application/x-protobuf', headers: { 'access-control-allow-origin': '*' }, body: buf });
  });
  // Mapterhorn: von hier nicht erreichbar -> wahlweise auf die offenen AWS-Kacheln umlenken oder abbrechen
  await context.route(/https:\/\/tiles\.mapterhorn\.com\/.*/, route => {
    count('mapterhorn');
    if (opts.mapterhorn === 'aws') {
      const m = route.request().url().match(/\/(\d+)\/(\d+)\/(\d+)\.webp/);
      if (m) return route.continue({ url: `https://s3.amazonaws.com/elevation-tiles-prod/terrarium/${m[1]}/${m[2]}/${m[3]}.png` });
    }
    return route.abort('failed');
  });
  if (opts.aws === false) await context.route(/https:\/\/s3\.amazonaws\.com\/.*/, route => { count('aws'); return route.abort('failed'); });
  await mockWeather(context, opts, count, log);
  log.firebase = await mockFirebase(context, opts, count);

  // ALPINAV_FILE=dist/AlpiNav.html prüft die gebaute Einzeldatei statt der Entwicklungsseite
  // Die fest eingebaute Liste der Webcams (webcams-data.js) wächst mit jeder Recherche: in den Prüfungen ist sie darum leer, damit die Zahlen
  // feststehen. opts.webcamList 'test': vier Beispielzeilen (siehe webcamList), 'real': die echte Liste. Die Seite kann den Wert nicht überschreiben.
  if (opts.webcamList !== 'real') await page.addInitScript(d => { Object.defineProperty(window, 'ALPINAV_WEBCAMS', { value: d, writable: false, configurable: false }); },
    opts.webcamList === 'test' ? webcamList() : { checked: '', found: 0, cams: [] });
  const file = opts.file || (process.env.ALPINAV_FILE ? path.resolve(ROOT, process.env.ALPINAV_FILE) : path.join(ROOT, 'src', 'index.html'));
  await page.goto(opts.url ? opts.url + (opts.hash || '') : 'file://' + file + (opts.hash || ''));
  await page.waitForFunction(() => window.AlpiNavApp && window.AlpiNavApp.map, null, { timeout: 30000 });
  // opts.ready 'app': nur warten, bis die App steht, nicht bis alle Kacheln da sind (für Seiten, die gleich nah und schräg heranfliegen:
  // das zeichnet der Software-Renderer hier mit kaum einem Bild pro Sekunde)
  if (opts.ready === 'app') await page.waitForFunction(() => document.getElementById('splash').hidden, null, { timeout: 90000 }).catch(() => log.errors.push('TIMEOUT splash'));
  else await page.waitForFunction(() => window.AlpiNavApp.map.loaded() && document.getElementById('splash').hidden, null, { timeout: 90000 }).catch(() => log.errors.push('TIMEOUT map.loaded'));
  return { browser, context, page, log };
}

/* Wanderrouten von Wanderland Schweiz, wie geo.admin.ch sie liefert */
function wanderland() {
  return [
    { featureId: '1.01', id: '1.01', layerBodId: 'ch.astra.wanderland', attributes: { chmobil_title: 'Via Alpina', chmobil_route_number: 1 }, line: [[[9.50, 47.05], [9.20, 46.95], [8.60, 46.88]], [[8.60, 46.88], [8.00, 46.65], [7.20, 46.40]]] },
    { featureId: '2.01', id: '2.01', layerBodId: 'ch.astra.wanderland', attributes: { chmobil_title: 'Trans Swiss Trail', chmobil_route_number: 2 }, line: [[[7.07, 47.42], [7.45, 46.95], [8.63, 46.56], [8.95, 46.00]]] },
    { featureId: '56.02', id: '56.02', layerBodId: 'ch.astra.wanderland', attributes: { chmobil_title: 'Via Gottardo', chmobil_route_number: 7 }, line: [[[8.59, 46.69], [8.57, 46.56]]] },
    { featureId: '1.01', id: 'doppelt', layerBodId: 'ch.astra.wanderland', attributes: { chmobil_title: 'Via Alpina', chmobil_route_number: 1 }, line: [] }          // dieselbe Route zweimal
  ];
}
/* Wanderland Schweiz an einem Punkt (identify): zwei Routen über den Bergwanderweg der Testwelt, eine davon doppelt gemeldet */
function trailRoutes() {
  return [
    { layerBodId: 'ch.astra.wanderland', layerName: 'Wanderland', featureId: '38.15', id: '38.15', attributes: { chmobil_title: 'ViaBerna (Schynige Platte - Grindelwald, First)', chmobil_route_number: 38, chmobil_has_segment: true, label: 'ViaBerna (Schynige Platte - Grindelwald, First)' } },
    { layerBodId: 'ch.astra.wanderland', layerName: 'Wanderland', featureId: '1.01', id: '1.01', attributes: { chmobil_title: 'Via Alpina', chmobil_route_number: 1, chmobil_has_segment: true, label: 'Via Alpina' } },
    { layerBodId: 'ch.astra.wanderland', layerName: 'Wanderland', featureId: '38.15', id: '38.15', attributes: { chmobil_title: 'ViaBerna (Schynige Platte - Grindelwald, First)', chmobil_route_number: 38 } }
  ];
}
/* Sperrungen und Umleitungen der Wanderwege (identify): eine Wintersperre und eine Umleitung, deren Verweis keine Webadresse ist */
function trailClosures() {
  return [
    { layerBodId: 'ch.astra.wanderland-sperrungen_umleitungen', featureId: 9002, id: 9002, attributes: { sperrungen_type_de: 'Umleitung', title_de: 'Umleitung über die Alp', duration_de: 'bis auf Weiteres', reason_de: 'Felssturz',
      abstract_de: 'Die Umleitung ist signalisiert.', state_validate_de: 'gültig', content_provider_de: 'Berner Wanderwege', url1_link_de: 'javascript:alert(1)' } },
    { layerBodId: 'ch.astra.wanderland-sperrungen_umleitungen', featureId: 9001, id: 9001, attributes: { sperrungen_type_de: 'Sperrung', title_de: 'First – Grat: im Winter gesperrt', duration_de: '01.11.2026 – 31.05.2027', reason_de: 'Lawinengefahr',
      abstract_de: '<p>Der Alpinwanderweg ist im Winter gesperrt.&nbsp;Bitte die Signalisation vor Ort beachten.</p>', state_validate_de: 'gültig', content_provider_de: 'Berner Wanderwege', url1_link_de: 'https://example.org/sperrung-first-grat' } }
  ];
}
/* OpenStreetMap entlang eines Wegs (Overpass, around): am Bergwanderweg zwei Wege mit Namen, Schwierigkeit und Sicherungen, ein Weg, der nur
 * kreuzt, und drei Routen (eine doppelt zu Wanderland, eine für Velos); am Alpinwanderweg ein Weg ohne Namen, nur im Sommer */
function trailOsm(lat) {
  const P = VTW.P, geo = pts => pts.map(p => ({ lat: p[1], lon: p[0] }));
  if (lat > 46.640 && lat < 46.658) return [
    { type: 'way', id: 9101, tags: { highway: 'path', name: 'Firstweg', sac_scale: 'demanding_mountain_hiking', trail_visibility: 'intermediate', assisted_trail: 'yes', hazard: 'falling_rocks', surface: 'ground' }, geometry: geo([P.j1, P.b1, P.b2]) },
    { type: 'way', id: 9102, tags: { highway: 'path', sac_scale: 'demanding_mountain_hiking', ladder: 'yes' }, geometry: geo([P.b2, P.first]) },
    { type: 'way', id: 9103, tags: { highway: 'track', name: 'Alpstrasse', sac_scale: 'difficult_alpine_hiking', hazard: 'avalanche' }, geometry: geo([[8.0500, 46.6460], [8.0570, 46.6460], [8.0640, 46.6460]]) },
    { type: 'relation', id: 9201, tags: { type: 'route', route: 'hiking', name: 'Bärentrek', network: 'rwn', ref: 'BT' } },
    { type: 'relation', id: 9202, tags: { type: 'route', route: 'hiking', name: 'Via Alpina', network: 'iwn' } },
    { type: 'relation', id: 9203, tags: { type: 'route', route: 'bicycle', name: 'Velotour' } }
  ];
  if (lat > 46.660 && lat < 46.672) return [
    { type: 'way', id: 9111, tags: { highway: 'path', sac_scale: 'alpine_hiking', trail_visibility: 'bad', seasonal: 'summer' }, geometry: geo([P.first, P.d1, P.grat]) }
  ];
  return [];
}
/* Wikimedia Commons, Bilder mit Aufnahmeort im Umkreis: zwei Fotos am Bergwanderweg, eines zu weit weg, eine Karte (PNG) und ein Bild ohne Ort */
function commonsPages(lat) {
  if (!(lat > 46.640 && lat < 46.658)) return { batchcomplete: '' };
  const P = VTW.P, page = (id, title, lon, la, mime, by, lic, w, h) => ({ pageid: id, ns: 6, title: 'File:' + title, index: id,
    coordinates: lon === null ? undefined : [{ lat: la, lon, primary: '', globe: 'earth' }],
    imageinfo: [{ thumburl: 'https://upload.wikimedia.org/wikipedia/commons/thumb/a/ab/' + encodeURIComponent(title) + '/330px-' + encodeURIComponent(title), thumbwidth: w || 330, thumbheight: h || 220,
      url: 'https://upload.wikimedia.org/wikipedia/commons/a/ab/' + encodeURIComponent(title), descriptionurl: 'https://commons.wikimedia.org/wiki/File:' + encodeURIComponent(title), mime,
      extmetadata: { Artist: { value: by, source: 'commons-desc-page' }, LicenseShortName: { value: lic, source: 'commons-desc-page', hidden: '' } } }] });
  return { batchcomplete: '', query: { pages: {
    11: page(11, 'Bort Blick zum Eiger.jpg', P.b1[0] + 0.0020, P.b1[1], 'image/jpeg', 'B. Beispiel', 'CC BY 2.0'),          // rund 150 m neben dem Weg
    12: page(12, 'Weg_zur_First.jpg', P.b2[0] + 0.0004, P.b2[1], 'image/jpeg', '<a href="//commons.wikimedia.org/wiki/User:Muster" title="User:Muster">A. Muster</a>', 'CC BY-SA 4.0'),          // rund 30 m
    13: page(13, 'Weit weg.jpg', P.b1[0] + 0.0090, P.b1[1], 'image/jpeg', 'C. Fern', 'CC0'),          // rund 690 m
    14: page(14, 'Karte First.png', P.b1[0], P.b1[1], 'image/png', 'D. Karte', 'CC BY-SA 3.0'),
    15: page(15, 'Ohne Ort.jpg', null, null, 'image/jpeg', 'E. Ohne', 'CC BY 4.0')
  } } };
}
/* Fest eingebaute Webcams für die Prüfungen: eine im Skigebiet mit Bild, ein Roundshot-Panorama mit ungefährem Standort, eine, die
 * OpenStreetMap schon kennt (dieselbe Adresse an der First), und eine mit unbrauchbarer Adresse */
function webcamList() {
  return { checked: '2026-12-07', found: 6, cams: [
    ['Testgebiet Hörnli', 9.6800, 46.7800, 'https://www.example.org/webcams/hoernli', 'Skigebiet', 2511, 0, 'https://cams.example.org/hoernli/aktuell.jpg'],
    ['Testgebiet Tal', 9.6900, 46.7700, 'https://testgebiet.roundshot.com/tal/', 'Ort', 0, 1, ''],
    ['First (schon in OpenStreetMap)', 8.0560, 46.6620, 'https://first.roundshot.com', 'Bergbahn', 2166, 0, ''],
    ['Böse Adresse', 9.7000, 46.7600, 'javascript:alert(1)', 'Ort', 0, 0, '']
  ] };
}
/* Klettersteige, wie Overpass sie liefert: Wege mit ihrem Verlauf */
/* Hütten aus OpenStreetMap, wie Overpass sie liefert (out tags center): zwei Hütten und ein Biwak beim Wanderwegnetz der Testwelt,
 * eine Hütte ohne Namen weit weg, eine mit unbrauchbarem Kontakt, ein Hotel, das nicht dazugehört */
function hutElements() {
  return [
    { type: 'node', id: 501, lat: 46.6594, lon: 8.0549, tags: { tourism: 'alpine_hut', name: 'Testhütte First', operator: 'SAC Sektion Grindelwald', ele: '2167', beds: '40',
      phone: '+41 33 853 12 84', email: 'huette@example.ch', website: 'https://example.ch/huette', winter_room: 'yes', opening_hours: 'Jun-Oct', reservation: 'required',
      'contact:person': 'Anna und Beat Muster', breakfast: 'yes', dinner: 'yes', 'payment:credit_cards': 'yes', 'payment:twint': 'yes', drinking_water: 'yes' } },
    { type: 'way', id: 502, center: { lat: 46.6386, lon: 8.0590 }, tags: { tourism: 'alpine_hut', name: 'Berghaus Bort', operator: 'Familie Muster', ele: '1570', 'contact:phone': '033 853 00 00', 'contact:website': 'www.example.org' } },
    { type: 'node', id: 503, lat: 46.6703, lon: 8.0592, tags: { tourism: 'wilderness_hut', name: 'Biwak am Grat', ele: '2380', capacity: '6' } },
    { type: 'node', id: 504, lat: 46.0200, lon: 7.7500, tags: { tourism: 'alpine_hut', ele: '3260' } },
    { type: 'node', id: 505, lat: 46.6500, lon: 8.0400, tags: { tourism: 'alpine_hut', name: 'Hütte mit falschem Kontakt', website: 'javascript:alert(1)', email: 'kein mail', phone: '12' } },
    { type: 'node', id: 506, lat: 46.6250, lon: 8.0350, tags: { tourism: 'hotel', name: 'Hotel im Dorf' } }
  ];
}

function ferrataElements() {
  const g = pts => pts.map(p => ({ lon: p[0], lat: p[1] }));
  return [
    { type: 'way', id: 201, tags: { highway: 'via_ferrata', name: 'Klettersteig Fürenwand', via_ferrata_scale: '4' }, geometry: g([[8.4520, 46.7850], [8.4540, 46.7870], [8.4550, 46.7895]]) },
    { type: 'way', id: 202, tags: { highway: 'via_ferrata', name: 'Klettersteig Fürenwand' }, geometry: g([[8.4550, 46.7895], [8.4570, 46.7920]]) },          // zweiter Teil desselben Steigs
    { type: 'way', id: 203, tags: { highway: 'via_ferrata', name: 'Via ferrata de la Tour d’Aï', via_ferrata_scale: '3' }, geometry: g([[7.0030, 46.3660], [7.0050, 46.3680]]) },
    { type: 'way', id: 204, tags: { highway: 'via_ferrata' }, geometry: g([[7.9000, 46.6000], [7.9020, 46.6010]]) },                                           // ohne Namen
    { type: 'way', id: 205, tags: { highway: 'via_ferrata', name: 'Nur ein Punkt' }, geometry: g([[8.0, 46.5]]) },
    { type: 'node', id: 206, lat: 46.5, lon: 8.1, tags: { highway: 'via_ferrata', name: 'Kein Weg' } }
  ];
}

/* Wetterdienste: von hier nicht erreichbar, darum Antworten mit Werten, die zur jetzigen Uhrzeit passen.
 * opts.weather === false: alle Dienste fallen aus. opts.metno === false: nur MET Norway fällt aus (Ersatzquelle VATSIM springt ein).
 * opts.fog: { top } legt ein Nebelmeer über die Alpennordseite: alle Stationen dort unter der Obergrenze (sonst 1100 m) melden feuchte Luft
 * ohne Sonne, alle anderen trockene Luft mit Sonne; die Flugplätze im Norden melden eine tiefe Wolkendecke, das Modell tiefe Wolken.
 * opts.wind: { dir, kt, gust } setzt den Wind aller exponierten Bergstationen.
 * opts.metar: { LSGS: 'LSGS {z} VRB03KT 9999 OVC006 00/M01 Q1037' } ersetzt einzelne METAR. */
const p2 = n => (n < 10 ? '0' : '') + n;
function metarSet(now = Date.now(), opts = {}) {
  const t = new Date(now - 25 * 60000); t.setUTCMinutes(t.getUTCMinutes() < 30 ? 20 : 50, 0, 0);
  if (t.getTime() > now) t.setTime(t.getTime() - 30 * 60000);
  const z = p2(t.getUTCDate()) + p2(t.getUTCHours()) + p2(t.getUTCMinutes()) + 'Z';
  const from = new Date(now); from.setUTCMinutes(0, 0, 0);
  const g = h => { const d = new Date(from.getTime() + h * 3600000); return p2(d.getUTCDate()) + p2(d.getUTCHours()); };
  const issued = p2(from.getUTCDate()) + p2(from.getUTCHours()) + '00Z';
  const metar = {
    LSZH: `LSZH ${z} 24008KT 9999 FEW040 BKN070 12/04 Q1021 NOSIG`,
    LSGG: `LSGG ${z} 05004KT 3500 BR BKN012 06/05 Q1019 TEMPO 2000`,
    LSZB: `LSZB ${z} VRB02KT 0300 FG VV002 02/02 Q1020`,
    LSZA: `LSZA ${z} 02010G25KT CAVOK 14/02 Q1012`,
    LSZS: `LSZS ${z} 22012KT 9999 SCT030 BKN045 M05/M12 Q1018`,
    LSGS: `LSGS ${z} 25006KT 6000 -RA BKN018 08/06 Q1017`,
    LSZG: `LSZG ${z} AUTO 00000KT 9999 NCD 09/03 Q1021`,
    LSZR: `LSZR ${z} 27005KT 9999 FEW035 10/04 Q1020`,
    LSMP: `LSMP ${z} 23007KT 8000 SCT025 BKN050 09/05 Q1020`,
    LFSB: `LFSB ${z} 20006KT 9999 SCT045 11/05 Q1020 NOSIG`,
    EDNY: `EDNY ${z} 25004KT 7000 BKN016 08/06 Q1021`,
    LIMW: `LIMW ${z} 09005KT CAVOK 13/01 Q1014`
  };
  if (opts.fog) Object.assign(metar, {
    LSZH: `LSZH ${z} 05006KT 4500 BR BKN009 01/00 Q1028 NOSIG`, LSGG: `LSGG ${z} 05008KT 6000 OVC012 02/00 Q1027 NOSIG`, LSZB: `LSZB ${z} 03004KT 5000 BR BKN008 00/M01 Q1028`,
    LSZG: `LSZG ${z} AUTO 04005KT 5000 BR OVC010 01/00 Q1028`, LSZR: `LSZR ${z} 06004KT 6000 BKN011 01/M01 Q1028`, LSMP: `LSMP ${z} 04006KT 7000 BKN010 01/M01 Q1028`,
    LFSB: `LFSB ${z} 06005KT 7000 BKN012 02/00 Q1028 NOSIG`, EDNY: `EDNY ${z} 05004KT 5000 BR BKN010 01/00 Q1028`,
    LSGS: `LSGS ${z} 07004KT CAVOK 04/M06 Q1026`, LSZS: `LSZS ${z} 03006KT CAVOK M08/M17 Q1027` });
  if (opts.metar) Object.keys(opts.metar).forEach(k => { metar[k] = opts.metar[k].replace('{z}', z); });          // einzelne METAR vorgeben, {z} ist die Zeit
  const taf = {
    LSZH: `TAF LSZH ${issued} ${g(0)}/${g(24)} 24008KT 9999 FEW040 BKN070 TEMPO ${g(2)}/${g(6)} 4000 RA BKN014 BECMG ${g(8)}/${g(10)} 02012KT CAVOK`,
    LSGG: `TAF LSGG ${issued} ${g(0)}/${g(24)} 05004KT 3500 BR BKN012 PROB30 TEMPO ${g(1)}/${g(5)} 0800 FG VV002 BECMG ${g(6)}/${g(8)} 9999 NSW SCT030`,
    LSZA: `TAF LSZA ${issued} ${g(0)}/${g(18)} 02010G25KT CAVOK`
  };
  return { metar, taf, z };
}
function obsCsv(now = Date.now(), opts = {}) {
  const d = new Date(now - 12 * 60000); d.setUTCMinutes(Math.floor(d.getUTCMinutes() / 10) * 10, 0, 0);
  const stamp = d.getUTCFullYear() + p2(d.getUTCMonth() + 1) + p2(d.getUTCDate()) + p2(d.getUTCHours()) + p2(d.getUTCMinutes());
  const head = 'Station/Location;Date;tre200s0;rre150z0;sre000z0;gre000z0;ure200s0;tde200s0;dkl010z0;fu3010z0;fu3010z1;prestas0;pp0qffs0;pp0qnhs0;ppz850s0;ppz700s0;dv1towz0;fu3towz0;fu3towz1;ta1tows0;uretows0;tdetows0';
  //            id   t     rain sun  rad  rh    td    dir  kmh   gust  qfe     qff     qnh
  const rows = [['KLO', 11.8, 0, 10, 230, 60, 4.2, 240, 14.8, 25.9, 968.1, 1021.4, 1020.8], ['LUG', 14.1, 0, 10, 250, 45, 2.3, 20, 18.5, 46.3, 980.2, 1012.9, 1012.4],
    ['BER', 2.1, 0, 0, 20, 99, 2.0, 0, 0.4, 2.2, 955.0, 1021.0, 1020.2], ['GVE', 6.2, 0.1, 0, 60, 94, 5.3, 50, 7.4, 13.0, 970.5, 1019.6, 1019.0],
    ['SMA', 10.9, 0, 10, 220, 62, 3.9, 250, 11.1, 22.2, 954.3, 1021.9, 1021.1], ['SIO', 8.4, 0.3, 2, 90, 82, 5.5, 250, 11.1, 20.4, 961.7, 1017.8, 1017.2],
    ['SAM', -4.8, 0, 10, 300, 55, -12.4, 220, 22.2, 37.0, 822.0, '-', '-'], ['JUN', -14.2, 0, 10, 350, 40, -25.0, 300, 55.6, 83.3, 650.1, '-', '-'],
    ['ABO', 3.4, 0, 8, 180, 70, -1.5, 180, 9.3, 18.5, 865.2, '-', '-'], ['ALT', 12.5, 0, 9, 200, 38, -1.4, 170, 31.5, 64.8, 965.9, 1018.8, 1018.1],
    ['CHU', 9.8, 0, 10, 210, 50, 0.0, 200, 13.0, 24.1, 953.9, 1019.4, 1018.9], ['INT', 7.7, 0, 6, 150, 75, 3.6, 270, 5.6, 11.1, 954.8, 1020.6, 1020.0]];
  if (opts.fog || opts.wind) {
    // alle Stationen: zuerst sonnig und trocken mit schwachem Wind, dann je nach Lage
    const have = {}; rows.forEach(r => { have[r[0]] = r; });
    rows.length = 0;
    STATIONS.forEach(st => {
      const r = (have[st[0]] || [st[0], 5.0, 0, 10, 200, 40, -7.5, 200, 9.3, 16.7, '-', '-', '-']).slice();
      if (opts.fog) {
        const under = Fog.regionOf(st[2], st[3]) === 'nord' && st[4] < (opts.fog.top || 1100);
        r[1] = under ? 1.0 : 6.0; r[2] = 0; r[3] = under ? 0 : 10; r[5] = under ? 92 : 28; r[6] = under ? -0.2 : -11.0;
      }
      if (opts.wind && Turb.EXPOSED[st[0]]) { r[7] = opts.wind.dir; r[8] = +(opts.wind.kt / 0.539957).toFixed(1); r[9] = +((opts.wind.gust || opts.wind.kt) / 0.539957).toFixed(1); }
      rows.push(r);
    });
  }
  return head + '\n' + rows.map(r => [r[0], stamp, r[1], r[2], r[3], r[4], r[5], r[6], r[7], r[8], r[9], r[10], r[11], r[12], '-', '-', '-', '-', '-', '-', '-', '-'].join(';')).join('\n') + '\n';
}
function openMeteo(url, now = Date.now(), opts = {}) {
  const u = new URL(url), lat = u.searchParams.get('latitude').split(',').map(Number), lon = u.searchParams.get('longitude').split(',').map(Number);
  const vars = (u.searchParams.get('hourly') || '').split(',').filter(Boolean), days = +(u.searchParams.get('forecast_days') || 1);
  const d0 = new Date(now); d0.setUTCHours(0, 0, 0, 0);
  const hours = +(u.searchParams.get('forecast_hours') || 0);
  if (hours) d0.setUTCHours(new Date(now).getUTCHours());          // forecast_hours: ab der laufenden Stunde
  const time = []; for (let h = 0; h < (hours || days * 24); h++) time.push(new Date(d0.getTime() + h * 3600000).toISOString().slice(0, 16));
  const out = lat.map((la, i) => {
    const hourly = { time };
    // Norden: tiefe Wolken und mässige Sicht; Alpen und Süden: offen. So entstehen alle Kategorien.
    const north = la > 47.2, mid = la > 46.75 && !north;
    for (const v of vars) {
      let val;
      const foggy = opts.fog && Fog.regionOf(lon[i], la) === 'nord', own = opts.modelFn ? opts.modelFn(v, lon[i], la) : undefined;
      if (own !== undefined) val = own;                                                // eigene Lage, z. B. für Bilder: (Grösse, Länge, Breite) -> Wert
      else if (opts.fog && v === 'cloud_base') val = foggy ? 750 : 20900;                    // Nebelmeer: tiefe Wolken im ganzen Norden, sonst klar
      else if (opts.fog && v === 'cloud_cover_low') val = foggy ? 95 : 3;
      else if (opts.fog && /^(cloud_cover_mid|cloud_cover_high|precipitation|snowfall)$/.test(v)) val = 0;
      else if (v === 'cloud_base') val = north ? 900 : mid ? 2100 : 20900;
      else if (v === 'cloud_cover_low') val = north ? 90 : mid ? 55 : 5;
      else if (v === 'visibility') val = north ? 4200 : mid ? 9000 : 40000;
      else if (/^wind_speed_/.test(v)) val = 10 + Math.round((la - 45.8) * 10 + (/_(700|600)hPa/.test(v) ? 15 : 0));
      else if (/^wind_direction_/.test(v)) val = Math.round(200 + (lon[i] - 6) * 12) % 360;
      else if (/^temperature_/.test(v)) val = /_(700|600)hPa/.test(v) ? -8 : 3;
      // Wetter in 3D: im Norden eine tiefe Decke mit Regen im Nordosten, über den Alpen mittelhohe Wolken, im Süden nur Schleierwolken
      else if (v === 'cloud_cover_mid') val = north ? 20 : mid ? 70 : 0;
      else if (v === 'cloud_cover_high') val = north ? 0 : mid ? 30 : 60;
      else if (v === 'precipitation') val = north && lon[i] > 8.4 ? 2.4 : mid && lon[i] > 9.2 ? 0.8 : 0;
      else if (v === 'snowfall') val = mid && lon[i] > 9.2 ? 0.56 : 0;
      else if (v === 'freezing_level_height') val = north ? 1900 : mid ? 1500 : 3100;
      // Wetter für die Wanderung: morgen von 13 bis 17 Uhr UTC ein Gewitter (Wettercode 95, viel CAPE), sonst meist sonnig
      else if (v === 'weather_code') val = h => (h >= 37 && h <= 40 ? 95 : north ? 3 : 1);
      else if (v === 'cape') val = h => (h >= 37 && h <= 40 ? 1500 : 60);
      else if (v === 'precipitation_probability') val = h => (h >= 37 && h <= 40 ? 70 : 5);
      else if (v === 'wind_gusts_10m') val = 28;
      else val = null;
      hourly[v] = time.map((t, h) => (typeof val === 'function' ? val(h) : v === 'precipitation' && h >= 3 ? 0 : val));          // ab der vierten Stunde ist es trocken
    }
    const cur = (u.searchParams.get('current') || '').split(',').filter(Boolean);
    if (cur.length) {          // aktuelle Werte: die Schneehöhe in m für das Fenster eines Wanderwegs (opts.snow, sonst 42 cm)
      const current = { time: new Date(now).toISOString().slice(0, 16), interval: 900 };
      cur.forEach(v => { current[v] = v === 'snow_depth' ? (opts.snow === undefined ? 0.42 : opts.snow) : null; });
      return { latitude: la, longitude: lon[i], elevation: 2100, current };
    }
    return { latitude: la, longitude: lon[i], hourly };
  });
  return JSON.stringify(out.length === 1 ? out[0] : out);
}
/* Lufträume mit Umriss, wie sie die Ebenen des BAZL liefern (geometryFormat=geojson) */
function ringAround(lon, lat, km, n = 72) {
  const k = Math.cos(lat * Math.PI / 180), out = [];
  for (let i = 0; i <= n; i++) { const a = (i % n) / n * 2 * Math.PI; out.push([+(lon + Math.cos(a) * km / 111.32 / k).toFixed(6), +(lat + Math.sin(a) * km / 111.32).toFixed(6)]); }
  return out;
}
const boxRing = (x0, y0, x1, y1) => [[x0, y0], [x1, y0], [x1, y1], [x0, y1], [x0, y0]];
function airspaces3d(layer) {
  const f = (name, des, lo, lot, hi, hit, geometry) => ({ type: 'Feature', layerBodId: layer, layerName: layer, featureId: des, id: des, geometry,
    properties: { name, designator: des, loli_value: lo, loli_type: lot, upli_value: hi, upli_type: hit, label: name } });
  const poly = (...rings) => ({ type: 'Polygon', coordinates: rings });
  if (/kontrollzonen/.test(layer)) return [
    f('CTR BERN', 'LSZB', 0, 'AGL', 5500, 'AMSL', poly(ringAround(7.50, 46.91, 9, 480))),                    // sehr viele Punkte: wird ausgedünnt
    f('CTR ZURICH', 'LSZH', 0, 'AGL', 4500, 'AMSL', { type: 'MultiPolygon', coordinates: [[ringAround(8.55, 47.46, 10)], [ringAround(8.78, 47.36, 3, 24)]] }),
    f('CTR MEIRINGEN', 'LSMM', 0, 'AGL', 7500, 'AMSL', poly(ringAround(8.11, 46.74, 6)))];
  if (/nahkontrollbezirke/.test(layer)) return [
    f('TMA BERN SECTOR 1', 'LSZB-1', 3500, 'AMSL', 100, 'FL', poly(ringAround(7.50, 46.91, 17, 96), ringAround(7.50, 46.91, 9, 48).reverse())),      // mit Loch über der CTR
    f('TMA BERN SECTOR 2', 'LSZB-2', 5500, 'AMSL', 100, 'FL', poly(boxRing(7.05, 46.68, 7.95, 47.14))),
    f('TMA ZURICH SECTOR 4', 'LSZH-4', 1000, 'AGL', 195, 'FL', poly(boxRing(8.3, 47.3, 8.9, 47.65))),
    f('TMA ZURICH SECTOR 14', 'LSZH-14', 110, 'FL', 195, 'FL', poly(boxRing(8.0, 47.0, 9.2, 47.75))),         // Untergrenze über 10 000 ft
    { type: 'Feature', layerBodId: layer, id: 'ohne', geometry: null, properties: { name: 'TMA OHNE UMRISS', loli_value: 1, loli_type: 'AMSL', upli_value: 2, upli_type: 'AMSL' } }];
  if (/fluginformationszonen/.test(layer)) return [f('FIZ SAMEDAN', 'LSZS', 0, 'AGL', 13000, 'AMSL', poly(ringAround(9.88, 46.53, 8)))];
  return [];
}
/* Flugplatz Bern-Belp bei OpenStreetMap (Overpass): der Rollweg A mit seiner Mittellinie in zwei Stücken, eine Zufahrt ohne Namen zum
 * Vorfeld, die Pisten 14/32 und 14R/32L (Gras) mit ihrer Lage, dazu Terminal, ein Hangar mit Namen, der Tower als Punkt und das Vorfeld mit Namen; ein Hangar weit ausserhalb der Anlage */
function airportOsm() {
  const A = VTW.AIRPORT, mid = (p, q) => [(p[0] + q[0]) / 2, (p[1] + q[1]) / 2], c = f => mid(f.coords[0], f.coords[2]);
  const t = A.taxi.coords, a = mid(t[0], t[1]), b = mid(t[2], t[3]), m = mid(a, b), geom = pts => pts.map(q => ({ lon: +q[0].toFixed(7), lat: +q[1].toFixed(7) }));
  const r = A.runway.coords, g = A.grass.coords;
  const at = f => ({ lon: +c(f)[0].toFixed(7), lat: +c(f)[1].toFixed(7) });
  return [
    { type: 'way', id: 9001, tags: { aeroway: 'taxiway', ref: 'A', surface: 'asphalt' }, geometry: geom([a, m]) },
    { type: 'way', id: 9002, tags: { aeroway: 'taxiway', ref: 'A' }, geometry: geom([m, b]) },
    { type: 'way', id: 9003, tags: { aeroway: 'taxiway' }, geometry: geom([m, c(A.apron)]) },
    { type: 'way', id: 9020, tags: { aeroway: 'runway', ref: '14/32', surface: 'asphalt', length: '1730' }, geometry: geom([mid(r[0], r[1]), mid(r[2], r[3])]) },
    { type: 'way', id: 9021, tags: { aeroway: 'runway', ref: '14R/32L', surface: 'grass', length: '650' }, geometry: geom([mid(g[2], g[3]), mid(g[0], g[1])]) },          // andersherum gezeichnet
    { type: 'way', id: 9022, tags: { aeroway: 'runway', ref: 'H1', surface: 'grass' }, geometry: geom([c(A.apron), c(A.terminal)]) },          // Helikopterfeld ohne Pistennummern
    { type: 'way', id: 9010, tags: { aeroway: 'terminal', building: 'yes', name: 'Terminal' }, center: at(A.terminal) },
    { type: 'way', id: 9011, tags: { building: 'hangar', name: 'Hangar 3' }, center: at(A.hangar) },
    Object.assign({ type: 'node', id: 9012, tags: { man_made: 'tower', service: 'aircraft_control' } }, at(A.tower)),
    { type: 'way', id: 9013, tags: { aeroway: 'apron', name: 'Vorfeld Süd' }, center: at(A.apron) },
    { type: 'way', id: 9014, tags: { building: 'hangar', name: 'Werkhalle im Dorf' }, center: { lon: 7.5300, lat: 46.9300 } }
  ];
}
/* Webcams, wie Overpass sie liefert: Punkte, Flächen mit Mittelpunkt, doppelte und unbrauchbare Einträge */
function webcamElements() {
  return [
    { type: 'node', id: 101, lat: 46.9120, lon: 7.4990, tags: { aeroway: 'aerodrome', name: 'Flughafen Bern-Belp', 'contact:webcam': 'https://cams.example.org/belp/aktuell.jpg', ele: '510' } },
    { type: 'node', id: 102, lat: 46.5720, lon: 8.4150, tags: { mountain_pass: 'yes', name: 'Furkapass', 'contact:webcam': 'https://www.foto-webcam.eu/webcam/furka/', 'camera:direction': 'NE' } },
    { type: 'way', id: 103, center: { lat: 46.5475, lon: 7.9850 }, tags: { tourism: 'alpine_hut', name: 'Berghaus Jungfraujoch', webcam: 'https://cams.example.org/joch/', ele: '3454' } },
    { type: 'node', id: 104, lat: 47.3770, lon: 8.5410, tags: { man_made: 'surveillance', surveillance: 'webcam', 'surveillance:type': 'camera', name: 'Zürich Seebecken', website: 'https://cams.example.org/zuerich', 'camera:direction': '135' } },
    { type: 'node', id: 105, lat: 46.2030, lon: 6.1450, tags: { name: 'Genève Rade', 'contact:webcam': 'https://cams.example.org/kaputt/bild.jpg' } },
    { type: 'node', id: 106, lat: 46.9121, lon: 7.4992, tags: { name: 'Belp Turm', 'contact:webcam': 'https://cams.example.org/belp/aktuell.jpg' } },                // dieselbe Adresse am selben Ort
    { type: 'node', id: 107, lat: 46.80, lon: 8.20, tags: { name: 'Ohne Adresse', webcam: 'yes' } },
    { type: 'node', id: 108, lat: 46.81, lon: 8.21, tags: { name: 'Böse Adresse', 'contact:webcam': 'javascript:alert(1)' } },
    { type: 'node', id: 109, lat: 52.52, lon: 13.40, tags: { name: 'Berlin', 'contact:webcam': 'https://cams.example.org/berlin.jpg' } },
    { type: 'node', id: 110, lat: 46.0110, lon: 8.9600, tags: { 'contact:webcam': 'www.cams.example.org/lugano' } },
    { type: 'relation', id: 111, center: { lat: 46.4950, lon: 9.8390 }, tags: { aerialway: 'station', name: 'Corviglia', 'contact:webcam': 'https://cams.example.org/corviglia/live.jpg;https://cams.example.org/corviglia/zwei.jpg' } },
    { type: 'node', id: 112, lat: 46.6610, lon: 8.0540, tags: { tourism: 'viewpoint', name: 'Grindelwald First', website: 'https://first.roundshot.com/' } }          // Roundshot: nur über die Website erkennbar
  ];
}
function webcamsMch() {
  const desc = (id, pic) => `<table><tr><td><a href="https://www.meteoschweiz.admin.ch/kamera/${id}" target="_blank">Kamera</a></td></tr>${pic ? `<tr><td><img src="https://cams.example.org/mch/${id}.jpg"></td></tr>` : ''}</table>`;
  return { type: 'FeatureCollection', crs: { type: 'name', properties: { name: 'EPSG:2056' } }, features: [
    { type: 'Feature', id: 'SAE', geometry: { type: 'Point', coordinates: [2744190, 1234920] }, properties: { station_name: 'Säntis', altitude: '2501.00', description: desc('SAE', true) } },
    { type: 'Feature', id: 'COV', geometry: { type: 'Point', coordinates: [2783150, 1143520] }, properties: { station_name: 'Piz Corvatsch', altitude: '3294.00', description: desc('COV', false) } },
    { type: 'Feature', id: 'XXX', geometry: { type: 'Point', coordinates: [2600000, 1200000] }, properties: { station_name: 'Ohne Link', description: '<b>nichts</b>' } }
  ] };
}
/* Nachgebauter GPS-Empfänger für Web Serial: liefert bei der richtigen Geschwindigkeit laufend die Zeilen aus window.__serial.lines, sonst Datenmüll */
function fakeSerial(cfg) {
  const enc = new TextEncoder();
  const st = window.__serial = { opens: [], lines: (cfg.lines || []).slice(), requested: 0, closed: 0 };
  const make = () => {
    let timer = 0, opened = 0;
    const port = { readable: null,
      open: o => {
        if (opened) return Promise.reject(new Error('already open'));
        opened = o.baudRate; st.opens.push(o.baudRate);
        let i = 0;
        port.readable = new ReadableStream({
          start(c) { timer = setInterval(() => { try { c.enqueue(opened === cfg.baud ? enc.encode(st.lines.length ? st.lines[i++ % st.lines.length] + '\r\n' : '') : new Uint8Array([255, 254, 0, 17, 201, 3, 250, 128])); } catch (e) { clearInterval(timer); } }, 60); },
          cancel() { clearInterval(timer); }
        });
        return Promise.resolve();
      },
      close: () => { clearInterval(timer); opened = 0; port.readable = null; st.closed++; return Promise.resolve(); } };
    return port;
  };
  const ports = cfg.granted === false ? [] : [make()];
  Object.defineProperty(navigator, 'serial', { configurable: true, value: {
    getPorts: () => Promise.resolve(ports.slice()),
    requestPort: () => { st.requested++; if (!ports.length) ports.push(make()); return Promise.resolve(ports[0]); },
    addEventListener() {} } });
}
async function mockWeather(context, opts, count, log) {
  const head = { 'access-control-allow-origin': '*' };
  const off = opts.weather === false;
  await context.route(/https:\/\/api\.met\.no\/.*/, route => {
    count('metno');
    if (off || opts.metno === false) return route.abort('failed');
    const s = metarSet(Date.now(), opts), body = Object.values(s.metar).map(m => m + '=').concat(Object.values(s.taf).map(t => t + '=')).join('\n\n') + '\n';
    return route.fulfill({ status: 200, contentType: 'text/plain; charset=utf-8', headers: head, body });
  });
  await context.route(/https:\/\/metar\.vatsim\.net\/.*/, route => {
    count('vatsim');
    if (off) return route.abort('failed');
    const s = metarSet(Date.now(), opts), swiss = /\/LS$/.test(route.request().url().split('?')[0]);
    const body = Object.keys(s.metar).filter(k => (k.slice(0, 2) === 'LS') === swiss).map(k => s.metar[k]).join('\n') + '\n';
    return route.fulfill({ status: 200, contentType: 'text/plain', headers: head, body });
  });
  await context.route(/https:\/\/data\.geo\.admin\.ch\/.*/, route => {
    if (/messnetz-webcams/.test(route.request().url())) {
      count('webcams-mch');
      if (opts.webcams === false || opts.webcamsMch === false) return route.abort('failed');
      return route.fulfill({ status: 200, contentType: 'application/json', headers: head, body: JSON.stringify(webcamsMch()) });
    }
    count('obs');
    if (off) return route.abort('failed');
    return route.fulfill({ status: 200, contentType: 'text/csv', headers: head, body: obsCsv(Date.now(), opts) });
  });
  // Webcams aus OpenStreetMap: drei Overpass-Dienste. opts.webcams === false: alle fallen aus (und MeteoSchweiz), opts.overpassAll === false: alle
  // drei, opts.overpassFirst === false: nur der erste.
  await context.route(/https:\/\/(overpass-api\.de|overpass\.private\.coffee|overpass\.kumi\.systems)\/.*/, route => {
    const first = /overpass-api\.de/.test(route.request().url());
    const body = route.request().postData() || '';
    if (route.request().method() === 'POST' && /^data=/.test(body) && /alpine_hut/.test(body)) {          // Hütten: opts.huts === false lässt die Abfrage scheitern
      count('huts');
      if (opts.huts === false) return route.abort('failed');
      return route.fulfill({ status: 200, contentType: 'application/json', headers: head, body: JSON.stringify({ version: 0.6, generator: 'Test', elements: hutElements() }) });
    }
    if (route.request().method() === 'POST' && /^data=/.test(body) && /via_ferrata/.test(body)) {          // Klettersteige: opts.ferrata === false lässt die Abfrage scheitern
      count('ferrata');
      if (opts.ferrata === false) return route.abort('failed');
      return route.fulfill({ status: 200, contentType: 'application/json', headers: head, body: JSON.stringify({ version: 0.6, generator: 'Test', elements: ferrataElements() }) });
    }
    if (route.request().method() === 'POST' && /^data=/.test(body) && /around%3A14/.test(body)) {          // Fenster eines Wanderwegs: die Wege von OpenStreetMap entlang des Abschnitts
      count('trail-osm');
      if (opts.trailInfo === false || opts.trailOsm === false) return route.abort('failed');
      const nums = (decodeURIComponent(body.slice(5)).match(/around:14,([\d.,]+)\)/) || ['', ''])[1].split(',').map(Number), lats = nums.filter((v, i) => i % 2 === 0);
      const lat = lats.length ? lats.reduce((a, v) => a + v, 0) / lats.length : 0;
      log.trail = log.trail || {}; log.trail.osm = { n: lats.length, lat, query: decodeURIComponent(body.slice(5)) };
      return route.fulfill({ status: 200, contentType: 'application/json', headers: head, body: JSON.stringify({ version: 0.6, generator: 'Test', elements: trailOsm(lat) }) });
    }
    if (route.request().method() === 'POST' && /^data=/.test(body) && /aeroway/.test(body)) {          // Flugplatz in 3D: Rollwege und Namen. opts.apOsm === false: Ausfall, 'empty': OpenStreetMap kennt nichts
      count('ap-osm');
      if (opts.apOsm === false) return route.abort('failed');
      log.apOsm = decodeURIComponent(body.slice(5));
      return route.fulfill({ status: 200, contentType: 'application/json', headers: head, body: JSON.stringify({ version: 0.6, generator: 'Test', elements: opts.apOsm === 'empty' ? [] : airportOsm() }) });
    }
    count(first ? 'overpass' : 'overpass-2');
    if (opts.webcams === false || opts.overpassAll === false || (first && opts.overpassFirst === false)) return route.abort('failed');          // overpassAll === false: alle drei, MeteoSchweiz antwortet
    if (route.request().method() !== 'POST' || !/^data=/.test(body) || !/contact%3Awebcam/.test(body)) return route.fulfill({ status: 400, contentType: 'text/plain', headers: head, body: 'bad request' });
    return route.fulfill({ status: 200, contentType: 'application/json', headers: head, body: JSON.stringify({ version: 0.6, generator: 'Test', elements: webcamElements() }) });
  });
  // Bilder der Webcams: ein kleines Testbild; Adressen mit «kaputt» liefern einen Fehler
  await context.route(/https:\/\/(www\.foto-webcam\.eu|cams\.example\.org)\/.*/, route => {
    count('camimg');
    if (/kaputt/.test(route.request().url())) return route.fulfill({ status: 404, contentType: 'text/plain', body: 'nicht da' });
    return route.fulfill({ status: 200, contentType: 'image/png', headers: head, body: TILE_BASE });
  });
  // Fotos aus Wikimedia Commons für das Fenster eines Wanderwegs; opts.commons === false: der Dienst fällt aus
  await context.route(/https:\/\/commons\.wikimedia\.org\/w\/api\.php.*/, route => {
    count('commons');
    if (opts.trailInfo === false || opts.commons === false) return route.abort('failed');
    const u = new URL(route.request().url()), c = (u.searchParams.get('ggscoord') || '').split('|').map(Number);
    log.trail = log.trail || {}; log.trail.commons = { lat: c[0], lon: c[1], radius: +u.searchParams.get('ggsradius'), url: route.request().url() };
    return route.fulfill({ status: 200, contentType: 'application/json', headers: head, body: JSON.stringify(commonsPages(c[0])) });
  });
  await context.route(/https:\/\/upload\.wikimedia\.org\/.*/, route => { count('commons-img'); return route.fulfill({ status: 200, contentType: 'image/png', headers: head, body: TILE_BASE }); });
  await context.route(/https:\/\/api\.open-meteo\.com\/.*/, route => {
    count('openmeteo');
    if (off || opts.model === false) return route.abort('failed');
    // opts.model429: Open-Meteo weist ab wie bei überschrittener Grenze, mit diesem Grund im Text
    if (opts.model429) return route.fulfill({ status: 429, contentType: 'application/json', headers: head, body: JSON.stringify({ error: true, reason: opts.model429 }) });
    return route.fulfill({ status: 200, contentType: 'application/json', headers: head, body: openMeteo(route.request().url(), Date.now(), opts) });
  });
  await context.route(/https:\/\/api\.rainviewer\.com\/.*/, route => {
    count('radar');
    if (off) return route.abort('failed');
    const t0 = Math.floor(Date.now() / 600000) * 600 - 600, past = [];
    for (let i = 12; i >= 0; i--) past.push({ time: t0 - i * 600, path: '/v2/radar/' + (t0 - i * 600) });
    return route.fulfill({ status: 200, contentType: 'application/json', headers: head, body: JSON.stringify({ version: '2.0', generated: t0, host: 'https://tilecache.rainviewer.com', radar: { past, nowcast: [] } }) });
  });
  await context.route(/https:\/\/tilecache\.rainviewer\.com\/.*/, route => {
    count('radartiles');
    if (off) return route.abort('failed');
    return route.fulfill({ status: 200, contentType: 'image/png', headers: head, body: TILE_OVERLAY });
  });
}

/* Firebase: ein kleiner Nachbau von Anmeldedienst und Firestore im Speicher des Tests.
 * Gültig sind der Schlüssel FIREBASE.apiKey und das Projekt FIREBASE.projectId. opts.firestore: 'missing' (keine Datenbank) oder 'denied' (Regeln verweigern).
 * state.offline = true lässt alle Anfragen ins Leere laufen. */
const FIREBASE = { apiKey: 'nur-fuer-tests-kein-echter-schluessel-01', projectId: 'alpinav-test' };          // erfunden, bewusst nicht in der Form eines echten Schlüssels
async function mockFirebase(context, opts, count) {
  // opts.firebaseState: derselbe Zustand wie in einer anderen Seite (gleiches Firebase-Projekt). shares: Live-Standorte, clock: Zeit des Servers
  // gegenüber Date.now() in ms, shareRules: 'neu' (Regeln mit dem Live-Standort) oder 'alt' (ohne: jeder Zugriff auf shares scheitert)
  const state = opts.firebaseState || { users: {}, refresh: {}, ids: {}, docs: {}, mails: [], calls: [], offline: false, firestore: opts.firestore || 'ok', seq: 0,
    shares: {}, shareLog: [], clock: 0, shareRules: opts.shareRules || 'neu' };
  const head = { 'access-control-allow-origin': '*' };
  const json = (route, status, body) => route.fulfill({ status, contentType: 'application/json', headers: head, body: JSON.stringify(body) });
  const err = (route, status, message, st) => json(route, status, { error: { code: status, message, status: st || 'INVALID_ARGUMENT' } });
  const issue = uid => { const id = 'idtoken-' + uid + '-' + (++state.seq); state.ids[id] = uid; return id; };
  const login = (route, u) => { const rt = 'refresh-' + u.uid + '-' + (++state.seq); state.refresh[rt] = u.uid; return json(route, 200, { kind: 'identitytoolkit#x', idToken: issue(u.uid), email: u.email, refreshToken: rt, expiresIn: '3600', localId: u.uid }); };
  await context.route(/https:\/\/identitytoolkit\.googleapis\.com\/.*/, route => {
    count('firebase-auth');
    if (state.offline) return route.abort('failed');
    const url = new URL(route.request().url()), op = url.pathname.split(':').pop();
    let body = {}; try { body = JSON.parse(route.request().postData() || '{}'); } catch (e) { body = {}; }
    state.calls.push(op);
    if (url.searchParams.get('key') !== FIREBASE.apiKey) return err(route, 400, 'API key not valid. Please pass a valid API key.');
    const email = String(body.email || '').toLowerCase(), u = state.users[email];
    if (op === 'signUp') {
      if (!/^[^\s@]+@[^\s@]+\.[a-z]{2,}$/.test(email) || /\.invalid$/.test(email)) return err(route, 400, 'INVALID_EMAIL');
      if (u) return err(route, 400, 'EMAIL_EXISTS');
      if (String(body.password || '').length < 6) return err(route, 400, 'WEAK_PASSWORD : Password should be at least 6 characters');
      const nu = state.users[email] = { uid: 'uid' + (++state.seq) + 'x' + email.replace(/[^a-z0-9]/g, '').slice(0, 8), email, password: body.password };
      return login(route, nu);
    }
    if (op === 'signInWithPassword') {
      if (/\.invalid$/.test(email)) return err(route, 400, 'INVALID_EMAIL');
      if (!u || u.password !== body.password) return err(route, 400, 'INVALID_LOGIN_CREDENTIALS');
      return login(route, u);
    }
    if (op === 'sendOobCode') { state.mails.push({ email, type: body.requestType, locale: route.request().headers()['x-firebase-locale'] || '' }); return json(route, 200, { kind: 'identitytoolkit#x', email }); }
    if (op === 'delete') {
      const uid = state.ids[body.idToken]; if (!uid) return err(route, 400, 'INVALID_ID_TOKEN');
      Object.keys(state.users).forEach(k => { if (state.users[k].uid === uid) delete state.users[k]; });
      Object.keys(state.refresh).forEach(k => { if (state.refresh[k] === uid) delete state.refresh[k]; });
      Object.keys(state.ids).forEach(k => { if (state.ids[k] === uid) delete state.ids[k]; });
      return json(route, 200, { kind: 'identitytoolkit#DeleteAccountResponse' });
    }
    return err(route, 404, 'NOT_FOUND', 'NOT_FOUND');
  });
  await context.route(/https:\/\/securetoken\.googleapis\.com\/.*/, route => {
    count('firebase-token');
    if (state.offline) return route.abort('failed');
    const url = new URL(route.request().url()), form = new URLSearchParams(route.request().postData() || '');
    state.calls.push('token');
    if (url.searchParams.get('key') !== FIREBASE.apiKey) return err(route, 400, 'API key not valid. Please pass a valid API key.');
    const uid = state.refresh[form.get('refresh_token')];
    if (form.get('grant_type') !== 'refresh_token' || !uid) return err(route, 400, 'INVALID_REFRESH_TOKEN');
    return json(route, 200, { access_token: 'x', expires_in: '3600', token_type: 'Bearer', refresh_token: form.get('refresh_token'), id_token: issue(uid), user_id: uid, project_id: '1234567890' });
  });
  await context.route(/https:\/\/firestore\.googleapis\.com\/.*/, route => {
    count('firestore');
    if (state.offline) return route.abort('failed');
    const req = route.request(), url = new URL(req.url()), method = req.method();
    const sh = decodeURIComponent(url.pathname).match(/^\/v1\/projects\/([^/]+)\/databases\/\(default\)\/documents\/shares(?:\/([^/]+))?$/);
    if (sh) return shareRoute(route, req, url, method, sh);
    const m = decodeURIComponent(url.pathname).match(/^\/v1\/projects\/([^/]+)\/databases\/\(default\)\/documents\/users\/([^/]+)\/routes(?:\/([^/]+))?$/);
    state.calls.push('fs:' + method);
    if (!m || m[1] !== FIREBASE.projectId) return err(route, 404, 'Project not found.', 'NOT_FOUND');
    if (state.firestore === 'missing') return err(route, 404, 'The database (default) does not exist for project ' + m[1] + ' Please visit https://console.cloud.google.com/datastore/setup?project=' + m[1] + ' to add a Cloud Datastore or Cloud Firestore database. ', 'NOT_FOUND');
    const tok = (req.headers()['authorization'] || '').replace(/^Bearer /, ''), uid = state.ids[tok];
    if (!uid) return err(route, 401, 'Missing or invalid authentication.', 'UNAUTHENTICATED');
    if (uid !== m[2] || state.firestore === 'denied') return err(route, 403, 'Missing or insufficient permissions.', 'PERMISSION_DENIED');
    const col = state.docs[uid] = state.docs[uid] || {}, name = id => `projects/${m[1]}/databases/(default)/documents/users/${uid}/routes/${id}`;
    if (method === 'GET' && !m[3]) {
      const ids = Object.keys(col).sort(), size = +(url.searchParams.get('pageSize') || 100), from = +(url.searchParams.get('pageToken') || 0);
      const page = ids.slice(from, from + size).map(id => ({ name: name(id), fields: col[id], createTime: '2026-01-01T00:00:00Z', updateTime: '2026-01-01T00:00:00Z' }));
      const out = page.length ? { documents: page } : {};
      if (from + size < ids.length) out.nextPageToken = String(from + size);
      return json(route, 200, out);
    }
    if (method === 'PATCH' && m[3]) {
      let body = {}; try { body = JSON.parse(req.postData() || '{}'); } catch (e) { body = {}; }
      if (!body.fields) return err(route, 400, 'Invalid JSON payload received.');
      col[m[3]] = body.fields;
      return json(route, 200, { name: name(m[3]), fields: body.fields });
    }
    if (method === 'DELETE' && m[3]) { delete col[m[3]]; return json(route, 200, {}); }
    return err(route, 400, 'Bad request.');
  });
  /* Live-Standort: shares/{id}, mit den Regeln aus account.js (RULES) nachgebaut. Lesen geht ohne Anmeldung, aber nur einzelne Einträge,
   * deren Ende (until) noch nicht erreicht ist. Fehlt der Eintrag, sagen die Regeln nein (403), wie bei Firestore. */
  const SHARE_KEYS = ['v', 'owner', 'name', 'lat', 'lon', 'acc', 'alt', 'at', 'seen', 'until'];
  const tsOf = f => (f && typeof f.timestampValue === 'string' ? Date.parse(f.timestampValue) : NaN);
  const validShare = (d, uid) => Object.keys(d).every(k => SHARE_KEYS.indexOf(k) >= 0) && d.owner && d.owner.stringValue === uid
    && d.name && typeof d.name.stringValue === 'string' && d.name.stringValue.length <= 40 && isFinite(tsOf(d.until));
  function shareRoute(route, req, url, method, sh) {
    const id = sh[2] || url.searchParams.get('documentId') || '', now = Date.now() + state.clock;
    const tok = (req.headers()['authorization'] || '').replace(/^Bearer /, ''), uid = tok ? state.ids[tok] : null;
    const mask = url.searchParams.getAll('updateMask.fieldPaths');
    state.shareLog.push({ method, id, auth: !!uid, mask, at: now });
    if (sh[1] !== FIREBASE.projectId) return err(route, 404, 'Project not found.', 'NOT_FOUND');
    if (url.searchParams.has('key') && url.searchParams.get('key') !== FIREBASE.apiKey) return err(route, 400, 'API key not valid. Please pass a valid API key.');
    if (state.firestore === 'missing') return err(route, 404, 'The database (default) does not exist for project ' + sh[1] + '.', 'NOT_FOUND');
    if (tok && !uid) return err(route, 401, 'Missing or invalid authentication.', 'UNAUTHENTICATED');
    const deny = () => err(route, 403, 'Missing or insufficient permissions.', 'PERMISSION_DENIED');
    if (state.shareRules !== 'neu' || state.firestore === 'denied') return deny();
    const doc = state.shares[id], name = `projects/${sh[1]}/databases/(default)/documents/shares/${id}`;
    const out = d => ({ name, fields: d.fields, createTime: d.created, updateTime: d.updated });
    let body = {}; try { body = JSON.parse(req.postData() || '{}'); } catch (e) { body = {}; }
    if (method === 'GET' && sh[2]) return doc && tsOf(doc.fields.until) > now ? json(route, 200, out(doc)) : deny();
    if (method === 'GET') return deny();          // auflisten lassen die Regeln nicht zu
    if (method === 'POST' && !sh[2]) {
      if (!/^[A-Za-z0-9_-]{20,40}$/.test(id) || !body.fields) return err(route, 400, 'Invalid document id or payload.');
      const until = tsOf(body.fields.until);
      if (!uid || !validShare(body.fields, uid) || !(until > now) || !(until < now + 725 * 60000)) return deny();
      if (doc) return err(route, 409, 'Document already exists: ' + name, 'ALREADY_EXISTS');
      const t = new Date(now).toISOString();
      state.shares[id] = { fields: body.fields, created: t, updated: t };
      return json(route, 200, out(state.shares[id]));
    }
    if (method === 'PATCH' && sh[2]) {
      if (!body.fields) return err(route, 400, 'Invalid JSON payload received.');
      if (!uid || !doc) return deny();          // ohne Eintrag wäre es ein Anlegen, und dafür fehlen die Felder
      const merged = Object.assign({}, doc.fields);
      (mask.length ? mask : Object.keys(body.fields)).forEach(k => { if (k in body.fields) merged[k] = body.fields[k]; else delete merged[k]; });
      if (doc.fields.owner.stringValue !== uid || !(tsOf(doc.fields.until) > now) || !validShare(merged, uid) || tsOf(merged.until) !== tsOf(doc.fields.until)) return deny();
      doc.fields = merged; doc.updated = new Date(now).toISOString();
      return json(route, 200, out(doc));
    }
    if (method === 'DELETE' && sh[2]) {
      if (!uid || !doc || doc.fields.owner.stringValue !== uid) return deny();
      delete state.shares[id];
      return json(route, 200, {});
    }
    return err(route, 400, 'Bad request.');
  }
  // Kurzformen für die Tests
  state.share = id => {
    const d = state.shares[id]; if (!d) return null;
    const o = {};
    Object.keys(d.fields).forEach(k => { const f = d.fields[k]; o[k] = 'timestampValue' in f ? Date.parse(f.timestampValue) : 'stringValue' in f ? f.stringValue : 'integerValue' in f ? +f.integerValue : +f.doubleValue; });
    return o;
  };
  state.routesOf = emailAddr => { const u = state.users[String(emailAddr).toLowerCase()]; const col = u ? (state.docs[u.uid] || {}) : {}; return Object.keys(col).map(id => Object.assign({ id }, JSON.parse(col[id].json.stringValue), { updated: +col[id].updated.integerValue })); };
  state.put = (emailAddr, route) => { const u = state.users[String(emailAddr).toLowerCase()]; (state.docs[u.uid] = state.docs[u.uid] || {})[route.id] = { name: { stringValue: route.name }, updated: { integerValue: String(route.updated) }, json: { stringValue: JSON.stringify(route) } }; };
  state.drop = (emailAddr, id) => { const u = state.users[String(emailAddr).toLowerCase()]; if (u && state.docs[u.uid]) delete state.docs[u.uid][id]; };
  return state;
}

/* Nachbau der Artefakt-Laufzeit, so wie die Seite sie braucht: claude.use('db' | 'user' | 'downloads').
 * cfg.user: Kennung der Person, cfg.docs: Dokumente, die schon im Speicher liegen, cfg.absent: Namen, die es in dieser Ansicht nicht gibt.
 * Der Zustand steht zum Nachsehen in window.__claude. */
function fakeClaude(cfg) {
  const clone = v => JSON.parse(JSON.stringify(v));
  const docs = clone(cfg.docs || {}), saved = [];
  window.__claude = { docs, saved, fail: null };
  const later = v => new Promise((res, rej) => setTimeout(() => (window.__claude.fail ? rej({ code: window.__claude.fail, message: 'Test' }) : res(v)), 15));
  const docRef = path => Object.freeze({
    get: () => later(null).then(() => ({ id: path.split('/').pop(), exists: path in docs, data: () => (path in docs ? clone(docs[path]) : undefined) })),
    set: v => later(null).then(() => { docs[path] = clone(v); }),
    update: v => later(null).then(() => { docs[path] = Object.assign({}, docs[path] || {}, clone(v)); }),
    delete: () => later(null).then(() => { delete docs[path]; })
  });
  const collection = (base, n) => Object.freeze({
    limit: k => collection(base, k),
    doc: id => docRef(base + '/' + id),
    get: () => later(null).then(() => {
      const keys = Object.keys(docs).filter(k => k.startsWith(base + '/') && k.slice(base.length + 1).indexOf('/') < 0).slice(0, n || 1e9);
      return { docs: keys.map(k => ({ id: k.slice(base.length + 1), exists: true, data: () => clone(docs[k]) })) };
    })
  });
  const table = {
    db: Object.freeze({ collection: p => collection(p), doc: p => docRef(p) }),
    user: Object.freeze({ id: () => Promise.resolve(cfg.user || 'viewer-1'), isOwner: () => Promise.resolve(true) }),
    downloads: Object.freeze({ save: o => later({ status: 'saved' }).then(r => {
      const d = o.data, size = typeof d === 'string' ? d.length : (d && (d.size !== undefined ? d.size : d.byteLength)) || 0;
      if (!/\.(gif|png|jpe?g|webp|mp4|webm|mov|txt|json|md|docx|pptx|epub|csv|ttf|html|svg|pdf|xlsx|zip|fig|ics|mp3|m4a|tiff?|otf|woff2|psd|ai|sketch)$/i.test(o.filename)) return Promise.reject({ code: 'rejected_extension', message: o.filename });
      const entry = { filename: o.filename, size, head: '' };
      saved.push(entry);
      return (d instanceof Blob ? d.slice(0, 4).arrayBuffer() : Promise.resolve(null)).then(buf => { if (buf) entry.head = Array.from(new Uint8Array(buf)).map(x => x.toString(16).padStart(2, '0')).join(''); return r; });
    }) })
  };
  const absent = cfg.absent || [];
  window.claude = Object.freeze({ use: name => new Promise(res => setTimeout(() => res(absent.indexOf(name) >= 0 ? null : (table[name] || null)), 40)) });
}

/* Warten, bis die Karte fertig gezeichnet hat (keine Kacheln mehr unterwegs). */
async function settle(page, ms = 60000) {
  await page.evaluate(timeout => new Promise(resolve => {
    const map = window.AlpiNavApp.map; let done = false;
    const fin = () => { if (!done) { done = true; resolve(); } };
    map.once('idle', fin);          // alle Kacheln da, keine Bewegung, Beschriftung eingeblendet
    map.triggerRepaint();
    setTimeout(fin, timeout);
  }), ms);
  await page.waitForTimeout(300);
}

/* Farben an Kartenpunkten aus einem Bildschirmfoto lesen: pts = [[lon, lat], ...] -> [[r, g, b, x, y], ...]
 * Ein Punkt mit Höhe [lon, lat, Meter über Meer] liegt in der Luft, so wie die Routen in 3D. */
async function colorsAt(page, pts) {
  const png = (await page.screenshot()).toString('base64');
  return page.evaluate(async ({ png, pts }) => {
    const blob = await (await fetch('data:image/png;base64,' + png)).blob();
    const bmp = await createImageBitmap(blob);
    const c = document.createElement('canvas'); c.width = bmp.width; c.height = bmp.height;
    const g = c.getContext('2d'); g.drawImage(bmp, 0, 0);
    const map = window.AlpiNavApp.map, box = map.getContainer().getBoundingClientRect();
    return pts.map(p => {
      const q = p.length > 2 ? window.AlpiRoute3D.project(p[0], p[1], p[2]) : map.project(p), x = Math.round(q.x + box.left), y = Math.round(q.y + box.top);
      if (x < 0 || y < 0 || x >= c.width || y >= c.height) return null;
      const d = g.getImageData(x, y, 1, 1).data;
      return [d[0], d[1], d[2], x, y];
    });
  }, { png, pts });
}

module.exports = { open, settle, colorsAt, ROOT, metarSet, FIREBASE, webcamElements, webcamsMch, airspaces3d, ferrataElements, hutElements, wanderland, STATIONS,
  trailRoutes, trailClosures, trailOsm, commonsPages, webcamList };
