/* AlpiNav – Webcams auf der Karte (window.AlpiWebcams).
 *
 * Standorte aus OpenStreetMap (Abfrage über die Overpass-Schnittstelle), dazu die Wetterkameras von MeteoSchweiz, wo deren
 * Liste einen Link mitliefert. Ein Klick auf das Kamerasymbol öffnet die Webcam: zeigt die Adresse direkt auf ein Bild, erscheint
 * es gleich im Fenster auf der Karte, sonst führt ein Knopf zur Seite der Webcam. Die Liste bleibt eine Woche im Browser.
 * Die 360°-Panoramakameras von Roundshot sind eigens gekennzeichnet: aufgenommen wird jede, die OpenStreetMap mit einer Adresse
 * bei roundshot.com kennt, auch wenn die Adresse nur als Website des Orts eingetragen ist.
 * Dazu kommt eine fest eingebaute Liste (webcams-data.js): Kameras der Skigebiete, Bergbahnen und Hütten und weitere Roundshot-
 * Panoramen, die in OpenStreetMap fehlen. Sie ist auch da, wenn die beiden Dienste nicht antworten. Wo von einer Kamera nur das
 * Gebiet bekannt ist, sagt ihr Fenster, dass der Standort ungefähr ist.
 * Das Aufbereiten der Antworten ist reine Rechnung und läuft auch unter Node. */
(function (root, factory) {
  'use strict';
  var node = typeof module === 'object' && module.exports;
  var api = factory(root, node ? require('./lib.js') : root.AlpiLib);
  if (node) module.exports = api; else root.AlpiWebcams = api;
})(typeof self !== 'undefined' ? self : this, function (root, L) {
  'use strict';
  var AREA = [5.7, 45.6, 10.7, 48.0];                       // West, Süd, Ost, Nord: die Schweiz mit dem nahen Ausland
  var KINDS = [                                              // Art des Standorts aus den Angaben von OpenStreetMap, das Wichtigste zuerst
    ['Flugplatz', function (t) { return !!t.aeroway; }, 0],
    ['Pass', function (t) { return t.mountain_pass === 'yes' || t.natural === 'saddle'; }, 1],
    ['Berghütte', function (t) { return t.tourism === 'alpine_hut' || t.tourism === 'wilderness_hut'; }, 2],
    ['Gipfel', function (t) { return t.natural === 'peak'; }, 2],
    ['Bergbahn', function (t) { return !!t.aerialway || t.railway === 'station' || t.railway === 'halt'; }, 3],
    ['Aussichtspunkt', function (t) { return t.tourism === 'viewpoint'; }, 3]
  ];
  var COMPASS = { N: 0, NNE: 22.5, NE: 45, ENE: 67.5, E: 90, ESE: 112.5, SE: 135, SSE: 157.5, S: 180, SSW: 202.5, SW: 225, WSW: 247.5, W: 270, WNW: 292.5, NW: 315, NNW: 337.5 };
  var ROSE = ['N', 'NO', 'O', 'SO', 'S', 'SW', 'W', 'NW'];

  /* Erste brauchbare Adresse aus einer Angabe (mehrere sind mit Strichpunkt getrennt). Nur http und https. */
  function httpUrl(v) {
    var parts = String(v === undefined || v === null ? '' : v).split(/\s*;\s*/);
    for (var i = 0; i < parts.length; i++) {
      var u = parts[i].trim();
      if (u.length > 400) continue;
      if (/^https?:\/\/[^\s<>"'`\\]+\.[^\s<>"'`\\]+$/i.test(u)) return u;
      if (/^www\.[^\s<>"'`\\\/]+\.[a-z]{2,}(\/[^\s<>"'`\\]*)?$/i.test(u)) return 'https://' + u;
    }
    return null;
  }
  /* Adresse des aktuellen Bildes, wenn sie sich aus der Adresse der Webcam ergibt, sonst null */
  function imageOf(url) {
    var u = String(url || ''), m;
    if (/^https?:\/\/[^?#]+\.(jpe?g|png|webp|gif)(\?[^#]*)?$/i.test(u)) return u.replace(/^http:/i, 'https:');
    if ((m = u.match(/^https?:\/\/(?:www\.)?foto-webcam\.eu\/webcam\/([\w\-]+)(?:\/|$)/i))) return 'https://www.foto-webcam.eu/webcam/' + m[1] + '/current/720.jpg';
    return null;
  }
  /* 360°-Panoramakamera von Roundshot (Seitz Phototechnik): die Adresse liegt bei roundshot.com */
  function isRoundshot(url) { return /^https?:\/\/(?:[\w\-]+\.)*roundshot\.(?:com|co)(?:[\/:?#]|$)/i.test(String(url || '')); }
  function urlKey(url) { return String(url || '').replace(/^https?:\/\/(www\.)?/i, '').replace(/[\/?#]+$/, '').toLowerCase(); }          // dieselbe Adresse, wie auch immer geschrieben
  function tidy(s, max) { s = String(s === undefined || s === null ? '' : s).replace(/\s+/g, ' ').trim(); return s.length > max ? s.slice(0, max - 1).trim() + '…' : s; }
  function host(url) { var m = String(url).match(/^https?:\/\/(?:www\.)?([^\/:?#]+)/i); return m ? m[1].toLowerCase() : ''; }
  function direction(v) {                                    // «45», «NE» oder «45-90» -> Grad, sonst null
    var s = String(v === undefined || v === null ? '' : v).trim().toUpperCase().split(/[;\-]/)[0].trim();
    if (!s) return null;
    if (COMPASS[s] !== undefined) return COMPASS[s];
    var n = Number(s);
    return isFinite(n) && n >= 0 && n <= 360 ? n % 360 : null;
  }
  function dirText(deg) { return deg === null || deg === undefined ? '' : ROSE[Math.round(deg / 45) % 8] + ' (' + L.pad3(Math.round(deg) % 360) + '°)'; }
  function inArea(lon, lat) { return isFinite(lon) && isFinite(lat) && lon >= AREA[0] && lon <= AREA[2] && lat >= AREA[1] && lat <= AREA[3]; }

  /* Antwort der Overpass-Schnittstelle in die eigene, knappe Form bringen: { id, lon, lat, name, url, img, kind, pri, dir, ele, src } */
  function normalize(elements) {
    var out = [], byUrl = {};
    (elements || []).forEach(function (e) {
      var t = e && e.tags;
      if (!t) return;
      var lat = isFinite(e.lat) ? +e.lat : e.center ? +e.center.lat : NaN, lon = isFinite(e.lon) ? +e.lon : e.center ? +e.center.lon : NaN;
      if (!inArea(lon, lat)) return;
      var cam = t.surveillance === 'webcam' || t['surveillance:type'] === 'webcam';
      var url = httpUrl(t['contact:webcam']) || httpUrl(t.webcam) || httpUrl(t['webcam:url']) || (cam ? httpUrl(t.url) || httpUrl(t.website) || httpUrl(t['contact:website']) || httpUrl(t.image) : null);
      // eine Roundshot-Kamera zählt auch, wenn ihre Adresse nur als Website, Link oder Bild des Orts eingetragen ist
      var rsUrl = [t['contact:webcam'], t.webcam, t['webcam:url'], t.url, t.website, t['contact:website'], t.image].map(httpUrl).filter(isRoundshot)[0] || null;
      if (rsUrl) url = rsUrl;
      if (!url) return;
      var key = urlKey(url), same = byUrl[key] || (byUrl[key] = []);
      // dieselbe Adresse an mehreren Dingen am selben Ort (Gebäude und Eingang, Berg- und Talstation): einmal genügt
      if (same.length >= 3 || same.some(function (q) { return L.hav([q.lon, q.lat], [lon, lat]) < 1.5; })) return;
      var kind = 'Webcam', pri = 4;
      for (var i = 0; i < KINDS.length; i++) if (KINDS[i][1](t)) { kind = KINDS[i][0]; pri = KINDS[i][2]; break; }
      var name = tidy(t.name || t['name:de'] || t.description || t.operator || '', 70), ele = Number(String(t.ele || '').replace(',', '.'));
      var item = { id: 'osm/' + String(e.type || 'node') + '/' + String(e.id), lon: Math.round(lon * 1e5) / 1e5, lat: Math.round(lat * 1e5) / 1e5, name: name || 'Webcam ' + host(url), url: url,
        img: imageOf(url), kind: kind, pri: Math.max(0, (name ? pri : pri + 1) - (rsUrl ? 1 : 0)), rs: rsUrl ? 1 : 0,
        dir: direction(t['camera:direction'] !== undefined ? t['camera:direction'] : t.direction), ele: isFinite(ele) && ele > 100 && ele < 5000 ? Math.round(ele) : null, src: 'osm' };
      same.push(item); out.push(item);
    });
    return out;
  }
  /* Liste der Wetterkameras von MeteoSchweiz (GeoJSON von data.geo.admin.ch). Aufgenommen wird nur, was einen Link mitbringt. */
  function meteoswiss(json) {
    var out = [];
    ((json && json.features) || []).forEach(function (f) {
      var g = f && f.geometry, p = (f && f.properties) || {};
      if (!g || g.type !== 'Point' || !Array.isArray(g.coordinates)) return;
      var x = +g.coordinates[0], y = +g.coordinates[1], ll;
      if (Math.abs(x) <= 180 && Math.abs(y) <= 90) ll = [x, y];
      else if (x > 2000000 && y > 1000000) ll = L.fromLV95(x, y);
      else if (x > 400000 && x < 900000 && y > 50000 && y < 350000) ll = L.fromLV95(x + 2000000, y + 1000000);          // alte Landeskoordinaten LV03
      else return;
      if (!inArea(ll[0], ll[1])) return;
      var html = String(p.description || ''), link = (html.match(/href\s*=\s*["'](https?:\/\/[^"'\s<>]+)["']/i) || [])[1];
      var pic = (html.match(/src\s*=\s*["'](https?:\/\/[^"'\s<>]+\.(?:jpe?g|png|webp)(?:\?[^"'\s<>]*)?)["']/i) || [])[1];
      var url = httpUrl(p.url) || httpUrl(p.link) || httpUrl(p.webcam) || httpUrl(link) || httpUrl(pic);
      if (!url) return;
      var ele = Number(p.altitude !== undefined ? p.altitude : p.station_height);
      out.push({ id: 'mch/' + String(f.id !== undefined ? f.id : p.id !== undefined ? p.id : out.length), lon: Math.round(ll[0] * 1e5) / 1e5, lat: Math.round(ll[1] * 1e5) / 1e5,
        name: tidy(p.station_name || p.name || p.title || 'Wetterkamera', 70), url: url, img: (pic ? pic.replace(/^http:/i, 'https:') : null) || imageOf(url), kind: 'Wetterkamera', pri: 1, rs: isRoundshot(url) ? 1 : 0, dir: null,
        ele: isFinite(ele) && ele > 100 && ele < 5000 ? Math.round(ele) : null, src: 'mch' });
    });
    return out;
  }
  /* Zwei Listen zusammenlegen: was MeteoSchweiz liefert, hat Vorrang vor einem Eintrag aus OpenStreetMap am selben Ort */
  function merge(osm, mch) {
    var out = (mch || []).slice();
    (osm || []).forEach(function (c) { if (!out.some(function (m) { return m.src === 'mch' && L.hav([m.lon, m.lat], [c.lon, c.lat]) < 0.15; })) out.push(c); });
    return out;
  }
  /* Die fest eingebauten Webcams (webcams-data.js) in dieselbe Form bringen. Je Zeile: Name, Länge, Breite, Adresse, Art, Höhe in m,
   * 1 = Standort nur ungefähr, Bildadresse. Unbrauchbare Zeilen fallen weg. */
  var LIST_KINDS = { Flugplatz: ['Flugplatz', 0], Pass: ['Pass', 1], 'Hütte': ['Berghütte', 2], Gipfel: ['Gipfel', 2], Bergbahn: ['Bergbahn', 3], Skigebiet: ['Skigebiet', 3],
    Aussichtspunkt: ['Aussichtspunkt', 3], See: ['See', 4], Ort: ['Ort', 4], Hotel: ['Hotel', 5] };
  function fromList(D) {
    var out = [];
    (D && Array.isArray(D.cams) ? D.cams : []).forEach(function (r, i) {
      if (!Array.isArray(r)) return;
      var name = tidy(r[0], 70), lon = +r[1], lat = +r[2], url = httpUrl(r[3]);
      if (!name || !url || !inArea(lon, lat)) return;
      var k = LIST_KINDS[r[4]] || ['Webcam', 4], rs = isRoundshot(url) ? 1 : 0, ele = +r[5], pic = r[7] ? httpUrl(r[7]) : null;
      out.push({ id: 'lst/' + i, lon: Math.round(lon * 1e5) / 1e5, lat: Math.round(lat * 1e5) / 1e5, name: name, url: url, img: (pic ? imageOf(pic) : null) || imageOf(url), kind: k[0], pri: Math.max(0, k[1] - rs), rs: rs, dir: null,
        ele: isFinite(ele) && ele > 100 && ele < 5000 ? Math.round(ele) : null, src: 'list', approx: r[6] ? 1 : 0 });
    });
    return out;
  }
  /* Die eingebauten Webcams zu denen der Dienste legen. Kennt ein Dienst die Kamera schon, bleibt dessen Eintrag (der Standort dort ist
   * eingemessen): dieselbe Adresse im Umkreis von 3 km, oder derselbe Anbieter am selben Ort (bis 120 m). */
  function addList(dyn, list) {
    var out = (dyn || []).slice(), byKey = {}, n = out.length;
    out.forEach(function (c) { var k = urlKey(c.url); (byKey[k] || (byKey[k] = [])).push(c); });
    (list || []).forEach(function (c) {
      var at = [c.lon, c.lat], h = host(c.url);
      if ((byKey[urlKey(c.url)] || []).some(function (q) { return L.hav([q.lon, q.lat], at) < 3; })) return;
      for (var i = 0; i < n; i++) if (Math.abs(out[i].lat - c.lat) < 0.002 && host(out[i].url) === h && L.hav([out[i].lon, out[i].lat], at) < 0.12) return;
      out.push(c);
    });
    return out;
  }
  /* Abfrage für Overpass: alles in der Umgebung der Schweiz, das die Adresse einer Webcam trägt */
  var QUERY = '[out:json][timeout:40][bbox:' + [AREA[1], AREA[0], AREA[3], AREA[2]].join(',') + '];(nwr["contact:webcam"];nwr["webcam"];nwr["webcam:url"];nwr["surveillance"="webcam"];' +
    'nwr["website"~"roundshot[.]com"];nwr["url"~"roundshot[.]com"];nwr["contact:website"~"roundshot[.]com"];nwr["image"~"roundshot[.]com"];);out tags center qt 5000;';

  var api = { normalize: normalize, meteoswiss: meteoswiss, merge: merge, fromList: fromList, addList: addList, urlKey: urlKey, imageOf: imageOf, httpUrl: httpUrl, isRoundshot: isRoundshot, direction: direction, dirText: dirText, QUERY: QUERY };
  if (!root.document) return api;

  /* ================= Anzeige im Browser ================= */
  var $ = L.$, el = L.el, svgEl = L.svgEl, store = L.store, int = L.int;
  var ENDPOINTS = ['https://overpass-api.de/api/interpreter', 'https://overpass.private.coffee/api/interpreter', 'https://overpass.kumi.systems/api/interpreter'];
  var MCH = 'https://data.geo.admin.ch/ch.meteoschweiz.messnetz-webcams/ch.meteoschweiz.messnetz-webcams_de.json';
  var KEEP_MS = 7 * 24 * 3600000, VERSION = 2, MIN_ZOOM = 7.5, BADGE_ZOOM = 8.6, BADGE_SIZE = 0.8, BADGE_OFFSET = [17, -17];
  var BUILTIN = root.ALPINAV_WEBCAMS || { cams: [], checked: '' }, LIST = fromList(BUILTIN);          // die fest eingebaute Liste
  var saved = store.get('webcams', {}) || {};
  var prefs = { on: saved.on !== false };
  var app = null, map = null, cams = [], byId = {}, state = 'idle', error = '', loadedAt = 0, failedAt = 0, ui = {};

  function savePrefs() { store.set('webcams', prefs); }
  function usable() { return !!app && !app.artifact; }
  /* Steht eine Webcam bei einem Flugplatz, Pass oder Gipfel der Karte, würde dessen Markierung ihr Symbol verdecken:
   * dort sitzt es als kleines Abzeichen oben rechts neben der Markierung. */
  function isBadge(c) {
    var D = app.data, at = [c.lon, c.lat], near = function (list, km) { return (list || []).some(function (p) { return Math.abs(p.lat - c.lat) < 0.02 && L.hav([p.lon, p.lat], at) < km; }); };
    return near(D.airports, 0.6) || near(D.passes, 0.25) || near(D.peaks, 0.25);
  }
  function index() { byId = {}; cams.forEach(function (c, i) { c.i = i; c.b = isBadge(c) ? 1 : 0; byId[c.id] = c; }); }
  function post(url, body, ms) {
    var ctl = typeof AbortController === 'function' ? new AbortController() : null, timer = setTimeout(function () { if (ctl) ctl.abort(); }, ms);
    return fetch(url, { method: 'POST', body: body, headers: { 'Content-Type': 'application/x-www-form-urlencoded; charset=UTF-8' }, credentials: 'omit', referrerPolicy: 'no-referrer', signal: ctl ? ctl.signal : undefined })
      .then(function (r) { if (!r.ok) throw new Error('HTTP ' + r.status); return r.json(); })
      .then(function (j) { clearTimeout(timer); return j; }, function (e) { clearTimeout(timer); throw e; });
  }
  function overpass(k) {                   // die Dienste der Reihe nach, bis einer antwortet
    k = k || 0;
    return post(ENDPOINTS[k], 'data=' + encodeURIComponent(QUERY), 45000).then(function (j) {
      if (!j || !Array.isArray(j.elements)) throw new Error('unerwartete Antwort');
      return j.elements;
    }).catch(function (e) { if (k + 1 < ENDPOINTS.length) return overpass(k + 1); throw e; });
  }
  function load(force) {
    if (!usable() || state === 'loading') return Promise.resolve(false);
    var cache = force ? null : store.get('webcams-data', null);
    // im Browser bleibt nur, was die Dienste geliefert haben; die eingebaute Liste kommt bei jedem Start frisch dazu
    if (cache && cache.v === VERSION && Array.isArray(cache.cams) && cache.cams.length && Date.now() - cache.at < KEEP_MS) {
      cams = addList(cache.cams, LIST); loadedAt = cache.at; state = 'ready'; error = ''; index(); sync();
      return Promise.resolve(true);
    }
    if (!force && failedAt && Date.now() - failedAt < 10 * 60000) return Promise.resolve(false);          // die offenen Dienste nicht bestürmen
    state = 'loading'; error = ''; renderUi();
    var mch = L.fetchJson(MCH, 20000).then(meteoswiss).catch(function () { return []; });
    var osm = overpass().then(normalize).then(function (l) { return { list: l }; }, function (e) { return { err: e || new Error('Fehler') }; });
    return Promise.all([osm, mch]).then(function (res) {
      var o = res[0], m = res[1], all = merge(o.list || [], m);
      if (!o.err && all.length) {
        loadedAt = Date.now(); state = 'ready'; failedAt = 0;
        store.set('webcams-data', { v: VERSION, at: loadedAt, cams: all.map(function (c) { return { id: c.id, lon: c.lon, lat: c.lat, name: c.name, url: c.url, img: c.img, kind: c.kind, pri: c.pri, rs: c.rs ? 1 : 0, dir: c.dir, ele: c.ele, src: c.src }; }) });
        cams = addList(all, LIST); index();
        sync(); return true;
      }
      // OpenStreetMap antwortet nicht: nichts merken, damit der nächste Start es wieder versucht. Was schon da war, bleibt; sonst zeigt die
      // Karte die Wetterkameras von MeteoSchweiz und die eingebaute Liste.
      failedAt = Date.now();
      var why = o.err ? (o.err.message ? ' (' + o.err.message + ')' : '') : ' (leer)';
      if (!loadedAt) { cams = addList(m, LIST); index(); }
      state = cams.length ? 'ready' : 'error';
      error = !cams.length ? 'Die Liste der Webcams ist im Moment nicht abrufbar' + why + '.' :
        'OpenStreetMap ist im Moment nicht abrufbar' + why + (loadedAt ? '.' : ': gezeigt ' + (m.length ? 'werden die Wetterkameras von MeteoSchweiz und die eingebaute Liste.' : 'wird die eingebaute Liste.'));
      sync(); return false;
    });
  }

  /* ---------- Karte ---------- */
  function data() {
    return { type: 'FeatureCollection', features: prefs.on && state === 'ready' ? cams.map(function (c) {
      return { type: 'Feature', geometry: { type: 'Point', coordinates: [c.lon, c.lat] }, properties: { id: c.id, pri: c.pri, name: c.name, b: c.b, rs: c.rs ? 1 : 0 } };
    }) : [] };
  }
  function drawSymbol() {
    if (map.hasImage('webcam')) return;
    app.addIcon('webcam', app.drawIcon(26, 26, function (x) {
      x.beginPath(); x.arc(13, 13, 11, 0, 6.2832); x.fillStyle = '#ffffff'; x.fill();
      x.beginPath(); x.arc(13, 13, 9.6, 0, 6.2832); x.fillStyle = '#7b3fb8'; x.fill();
      // Kamera: Gehäuse mit Sucher und Linse
      x.fillStyle = '#ffffff';
      x.beginPath(); x.moveTo(8.2, 10.2); x.lineTo(10.6, 10.2); x.lineTo(11.5, 8.7); x.lineTo(14.5, 8.7); x.lineTo(15.4, 10.2); x.lineTo(17.8, 10.2);
      x.arcTo(18.9, 10.2, 18.9, 11.3, 1.1); x.lineTo(18.9, 16.2); x.arcTo(18.9, 17.3, 17.8, 17.3, 1.1); x.lineTo(8.2, 17.3); x.arcTo(7.1, 17.3, 7.1, 16.2, 1.1); x.lineTo(7.1, 11.3); x.arcTo(7.1, 10.2, 8.2, 10.2, 1.1);
      x.closePath(); x.fill();
      x.beginPath(); x.arc(13, 13.7, 2.5, 0, 6.2832); x.fillStyle = '#7b3fb8'; x.fill();
    }));
    // Roundshot: dieselbe Kamera mit einem Ring aussen herum, als Zeichen für den Rundblick
    app.addIcon('webcam-rs', app.drawIcon(30, 30, function (x) {
      x.beginPath(); x.arc(15, 15, 14, 0, 6.2832); x.fillStyle = '#ffffff'; x.fill();
      x.beginPath(); x.arc(15, 15, 12.6, 0, 6.2832); x.lineWidth = 1.5; x.strokeStyle = '#7b3fb8'; x.stroke();
      x.beginPath(); x.arc(15, 15, 9.8, 0, 6.2832); x.fillStyle = '#7b3fb8'; x.fill();
      x.fillStyle = '#ffffff';
      x.beginPath(); x.moveTo(10.2, 12.2); x.lineTo(12.6, 12.2); x.lineTo(13.5, 10.7); x.lineTo(16.5, 10.7); x.lineTo(17.4, 12.2); x.lineTo(19.8, 12.2);
      x.arcTo(20.9, 12.2, 20.9, 13.3, 1.1); x.lineTo(20.9, 18.2); x.arcTo(20.9, 19.3, 19.8, 19.3, 1.1); x.lineTo(10.2, 19.3); x.arcTo(9.1, 19.3, 9.1, 18.2, 1.1); x.lineTo(9.1, 13.3); x.arcTo(9.1, 12.2, 10.2, 12.2, 1.1);
      x.closePath(); x.fill();
      x.beginPath(); x.arc(15, 15.7, 2.5, 0, 6.2832); x.fillStyle = '#7b3fb8'; x.fill();
    }));
  }
  function addLayers() {
    if (map.getSource('webcams')) return;
    drawSymbol();
    map.addSource('webcams', { type: 'geojson', data: data() });
    // über den Körpern und Bändern in 3D, aber unter den Markierungen: denen weichen die Kamerasymbole aus
    var before = ['lake-labels', 'places', 'route-wps'].filter(function (l) { return map.getLayer(l); })[0];
    map.addLayer({ id: 'webcams', type: 'symbol', source: 'webcams', minzoom: MIN_ZOOM, filter: ['!=', ['get', 'b'], 1],
      layout: { 'icon-image': ['case', ['==', ['get', 'rs'], 1], 'webcam-rs', 'webcam'], 'icon-size': ['interpolate', ['linear'], ['zoom'], 7.5, 0.72, 11, 0.92, 14, 1.08], 'icon-allow-overlap': false, 'icon-ignore-placement': false, 'icon-padding': 3,
        'symbol-sort-key': ['get', 'pri'], 'symbol-z-order': 'auto',
        'text-field': ['step', ['zoom'], '', 12.5, ['get', 'name']], 'text-font': ['KlokanTech Noto Sans Regular'], 'text-size': 11, 'text-offset': [0, 1.25], 'text-anchor': 'top', 'text-optional': true, 'text-max-width': 9 },
      paint: { 'text-color': '#4f2382', 'text-halo-color': 'rgba(255,255,255,0.92)', 'text-halo-width': 1.4 } }, before);
    map.addLayer({ id: 'webcams-badge', type: 'symbol', source: 'webcams', minzoom: BADGE_ZOOM, filter: ['==', ['get', 'b'], 1],
      layout: { 'icon-image': ['case', ['==', ['get', 'rs'], 1], 'webcam-rs', 'webcam'], 'icon-size': BADGE_SIZE, 'icon-offset': BADGE_OFFSET, 'icon-allow-overlap': true, 'icon-ignore-placement': true, 'symbol-sort-key': ['get', 'pri'] } }, before);
    ['webcams', 'webcams-badge'].forEach(function (l) { if (app.extraHit && app.extraHit.indexOf(l) < 0) app.extraHit.push(l); });
  }
  function sync() {
    if (!app) return;
    renderUi();
    if (!usable() || !map) return;
    try { addLayers(); } catch (e) { return; }
    var s = map.getSource('webcams');
    if (s) s.setData(data());
    L.emit('webcams', stateOf());
  }

  /* ---------- Fenster einer Webcam ---------- */
  function openIcon() {
    var s = svgEl('svg', { viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor', 'stroke-width': '2.2', 'stroke-linecap': 'round', 'stroke-linejoin': 'round', 'aria-hidden': 'true', width: '15', height: '15' });
    s.appendChild(svgEl('path', { d: 'M14 4h6v6M20 4l-9 9M18 13.500V19a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V7a1 1 0 0 1 1-1h5.500' }));
    return s;
  }
  function link(c, cls, kids) { return el('a', { class: cls, href: c.url, target: '_blank', rel: 'noopener noreferrer', referrerpolicy: 'no-referrer' }, kids); }
  function fill(node, c) {
    var extra = node.querySelector('.pop-extra'), actions = node.querySelector('.pop-actions');
    if (c.img) {
      var pic = el('img', { class: 'cam-img', alt: 'Aktuelles Bild der Webcam ' + c.name, referrerpolicy: 'no-referrer', loading: 'eager', decoding: 'async' });
      var frame = link(c, 'cam-frame loading', [pic]), note = el('p', { class: 'small muted cam-note', hidden: '' });
      frame.title = 'Webcam in einem neuen Tab öffnen';
      pic.addEventListener('load', function () { frame.classList.remove('loading'); });
      pic.addEventListener('error', function () { frame.hidden = true; note.hidden = false; note.textContent = 'Das Bild lässt sich hier nicht anzeigen. Der Knopf öffnet die Webcam.'; });
      pic.src = c.img;
      extra.appendChild(frame); extra.appendChild(note);
    }
    actions.appendChild(link(c, 'btn primary cam-open', [openIcon(), el('span', { text: c.rs ? 'Panorama öffnen' : 'Webcam öffnen' })]));
  }
  function open(c) {
    if (!c) return;
    var rows = [['Kamera', c.rs ? 'Roundshot, 360°-Panorama' : ''], ['Blick', dirText(c.dir)], ['Höhe', c.ele !== null && c.ele !== undefined ? int(c.ele) + ' m (' + int(Math.round(c.ele * L.M2FT / 10) * 10) + ' ft)' : ''], ['Adresse', host(c.url)],
      ['Standort', c.approx ? 'ungefähr: bekannt ist nur das Gebiet' : '']];
    var node = app.popNode(c.kind === 'Webcam' ? 'Webcam' : 'Webcam · ' + c.kind, c.name, rows,
      c.src === 'mch' ? 'Quelle: MeteoSchweiz.' : c.src === 'list' ? 'Standort und Adresse: von AlpiNav zusammengetragen' + (BUILTIN.checked ? ', Stand ' + L.localDay(Date.parse(BUILTIN.checked + 'T12:00:00Z')) : '.') + ' Das Bild stammt vom Betreiber der Webcam.' :
        'Standort und Adresse: OpenStreetMap-Mitwirkende. Das Bild stammt vom Betreiber der Webcam.');
    fill(node, c);
    app.openPopup([c.lon, c.lat], node, 15);
  }
  function near(lon, lat, km) {            // Webcams im Umkreis, die nächste zuerst
    return cams.map(function (c) { return { c: c, d: L.hav([lon, lat], [c.lon, c.lat]) }; }).filter(function (x) { return x.d <= km; }).sort(function (a, b) { return a.d - b.d; }).map(function (x) { return x.c; });
  }

  /* ---------- Bedienung ---------- */
  function stateOf() { return { on: prefs.on, state: state, error: error, count: cams.length, roundshot: cams.filter(function (c) { return c.rs; }).length, builtin: cams.filter(function (c) { return c.src === 'list'; }).length, at: loadedAt, usable: usable() }; }
  function rsText(n) { return !n ? '' : n === 1 ? ', davon 1 Roundshot-Panorama (Symbol mit Ring)' : ', davon ' + int(n) + ' Roundshot-Panoramen (Symbol mit Ring)'; }
  function renderUi() {
    if (!ui.box) return;
    ui.on.checked = prefs.on;
    ui.note.className = 'small ' + (state === 'error' ? 'bad' : 'muted');
    ui.note.textContent = !usable() ? 'Im Artefakt gibt es keine Webcams.' : !prefs.on ? '' : state === 'loading' ? 'Die Liste der Webcams wird geladen …' : state === 'error' ? error :
      state === 'ready' ? int(cams.length) + ' Webcams' + rsText(stateOf().roundshot) + (loadedAt ? ', Stand ' + L.localDay(loadedAt) : '.') + ' Sichtbar ab einer mittleren Zoomstufe; ein Klick auf das Kamerasymbol öffnet die Webcam.' + (error ? ' ' + error : '') : '';
    ui.reload.hidden = !usable() || !prefs.on || state === 'loading' || state === 'idle';
  }
  function buildUi() {
    var host = $('webcams-box'); if (!host) return;
    ui.box = host;
    ui.on = el('input', { type: 'checkbox', id: 'webcams-on' });
    ui.note = el('p', { class: 'small muted', style: 'margin:8px 0 0' });
    ui.reload = el('button', { type: 'button', class: 'linkbtn', id: 'webcams-reload', text: 'Liste neu laden', hidden: '' });
    host.appendChild(el('div', { class: 'checks' }, [el('label', { class: 'check' }, [ui.on, el('span', { text: 'Webcams auf der Karte zeigen' })])]));
    host.appendChild(ui.note); host.appendChild(ui.reload);
    ui.on.addEventListener('change', function () { setOn(ui.on.checked); });
    ui.reload.addEventListener('click', function () { load(true); });
  }
  function setOn(on) {
    prefs.on = !!on; savePrefs();
    if (prefs.on && state !== 'ready' && state !== 'loading') load(false); else sync();
    if (!prefs.on) L.emit('webcams', stateOf());
  }
  /* Das Abzeichen unter einem Bildpunkt: gemessen wird zur Mitte des Abzeichens. Liegt der Zeiger der Markierung daneben näher
   * (Flugplatz, Pass, Gipfel), gilt der Klick ihr. */
  function badgeAt(x, y, mark) {
    if (!map.getLayer('webcams-badge') || map.getZoom() < BADGE_ZOOM) return null;
    var r = 13 * BADGE_SIZE + 2, best = null, bd = r;
    map.queryRenderedFeatures([[x - r - 2, y - r - 2], [x + r + 2, y + r + 2]], { layers: ['webcams-badge'] }).forEach(function (h) {
      var c = byId[h.properties.id]; if (!c) return;
      var p = map.project([c.lon, c.lat]), d = Math.sqrt(Math.pow(p.x + BADGE_OFFSET[0] * BADGE_SIZE - x, 2) + Math.pow(p.y + BADGE_OFFSET[1] * BADGE_SIZE - y, 2));
      if (d < bd) { bd = d; best = c; }
    });
    if (best && mark && mark.geometry && mark.geometry.type === 'Point') {
      var q = map.project(mark.geometry.coordinates);
      if (Math.sqrt(Math.pow(q.x - x, 2) + Math.pow(q.y - y, 2)) <= bd) return null;
    }
    return best;
  }

  // die Hütte unter dem Zeiger, wenn Hütten gezeigt werden (huts.js, zu Fuss)
  function hutAt(x, y) {
    if (!map.getLayer('huts-sym') || map.getLayoutProperty('huts-sym', 'visibility') === 'none') return null;
    return map.queryRenderedFeatures([[x - 9, y - 9], [x + 9, y + 9]], { layers: ['huts-sym'] })[0] || null;
  }

  function init(a) {
    app = a; map = a.map;
    buildUi();
    if (!usable()) { renderUi(); return; }
    map.on('styledata', function () { if (!map.getSource('webcams')) { try { addLayers(); } catch (e) { /* Stil noch nicht bereit */ } } });
    L.on('map-click', function (ev) {
      if (ev.handled || !prefs.on || !map.getLayer('webcams')) return;
      var x = ev.point.x, y = ev.point.y, mark = ev.feature && /^(airports|peaks|passes|places|places-major)$/.test(ev.feature.layer.id) ? ev.feature : null;
      if (!mark) mark = hutAt(x, y);          // eine Hütte zählt wie ein Gipfel: sie liegt über der Webcam
      // ein Abzeichen neben einem Flugplatz, Pass oder Gipfel: nur ein Treffer auf das Abzeichen selbst zählt
      var c = badgeAt(x, y, mark);
      if (!c) {
        if (mark) return;          // ein Flugplatz, Pass, Gipfel oder eine Hütte genau unter dem Zeiger geht vor: die Webcams stehen dort im Fenster
        var f = map.queryRenderedFeatures([[x - 9, y - 9], [x + 9, y + 9]], { layers: ['webcams'] });
        c = f.length ? byId[f[0].properties.id] : null;
      }
      if (c) { ev.handled = true; open(c); }
    });
    // Webcams in der Nähe eines Flugplatzes oder Passes: je ein Knopf in dessen Fenster
    var offer = function (lon, lat, node, km) {
      if (!prefs.on || state !== 'ready') return;
      var list = near(lon, lat, km).slice(0, 3), row = node.querySelector('.pop-actions');
      if (!row || !list.length) return;
      list.forEach(function (c, i) {
        var b = el('button', { type: 'button', class: 'btn cam-near', title: 'Webcam ' + c.name + ' zeigen' }, [el('span', { text: list.length > 1 ? 'Webcam ' + (i + 1) : 'Webcam' })]);
        b.addEventListener('click', function () { open(c); });
        row.appendChild(b);
      });
    };
    L.on('popup-airport', function (a2, node) { offer(a2.lon, a2.lat, node, 2.5); });
    L.on('popup-poi', function (o, node) { if (o && o.p && o.kind !== 'place') offer(o.p.lon, o.p.lat, node, 1.2); });
    L.on('popup-hut', function (h, node) { if (h) offer(h.lon, h.lat, node, 1.2); });
    L.on('popup-trail', function (o, node) { if (o) offer(o.lon, o.lat, node, 2); });
    if (prefs.on) load(false); else renderUi();
  }
  L.onApp(init);

  api.state = stateOf; api.set = setOn; api.reload = function () { return load(true); };
  api.list = function () { return cams.slice(); };
  api.open = function (id) { open(byId[id]); };
  api.near = near;
  return api;
});
