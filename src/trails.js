/* AlpiNav – Wandern und Klettern (window.AlpiTrails).
 *
 * Zwei Ebenen, die erst erscheinen, wenn man sie einschaltet:
 *  - Wanderwege: das Wanderwegnetz von swisstopo (swissTLM3D) als Kartenbild: gelb Wanderweg, rot Bergwanderweg, blau Alpinwanderweg.
 *  - Klettersteige: Wege mit highway=via_ferrata aus OpenStreetMap über die Overpass-Schnittstelle, mit Name und Schwierigkeit.
 * Dazu die Wanderrouten von Wanderland Schweiz (ASTRA und SchweizMobil, über geo.admin.ch) für das Suchfenster: suchen und als Linie zeigen.
 * Die Liste der Klettersteige bleibt eine Woche im Browser. Das Aufbereiten der Antwort ist reine Rechnung und läuft auch unter Node. */
(function (root, factory) {
  'use strict';
  var node = typeof module === 'object' && module.exports;
  var api = factory(root, node ? require('./lib.js') : root.AlpiLib);
  if (node) module.exports = api; else root.AlpiTrails = api;
})(typeof self !== 'undefined' ? self : this, function (root, L) {
  'use strict';
  var QUERY = '[out:json][timeout:60];area(3600051701)->.ch;way["highway"="via_ferrata"](area.ch);out tags geom qt;';          // 3600051701: die Schweiz

  function r5(v) { return Math.round(v * 1e5) / 1e5; }
  function lengthKm(pts) { var d = 0; for (var i = 1; i < pts.length; i++) d += L.hav(pts[i - 1], pts[i]); return d; }
  function middle(pts) {          // Punkt auf halber Länge des Wegs
    var half = lengthKm(pts) / 2, d = 0;
    for (var i = 1; i < pts.length; i++) {
      var s = L.hav(pts[i - 1], pts[i]);
      if (d + s >= half && s > 0) return L.mix(pts[i - 1], pts[i], (half - d) / s);
      d += s;
    }
    return pts[Math.floor(pts.length / 2)];
  }
  /* Schwierigkeit: OpenStreetMap führt meist die Hüsler-Skala von 1 bis 6 (K1 bis K6), manchmal Buchstaben der Schall-Skala */
  function scaleOf(t) {
    var v = String(t.via_ferrata_scale === undefined || t.via_ferrata_scale === null ? '' : t.via_ferrata_scale).trim();
    if (!v) return '';
    if (/^[0-6]$/.test(v)) return v === '0' ? 'leicht' : 'K' + v;
    if (/^[0-6]\s*[-\/]\s*[0-6]$/.test(v)) return 'K' + v.replace(/\s+/g, '');
    return v.length <= 6 ? v.toUpperCase() : '';
  }
  /* Antwort von Overpass in Klettersteige verwandeln. Ein Steig ist oft in mehrere Wege geteilt: Wege gleichen Namens, die höchstens
   * 3 km auseinanderliegen, gehören zusammen. Wege ohne Namen bleiben einzeln. */
  function normalize(elements) {
    var groups = [], byName = {};
    (elements || []).forEach(function (e) {
      if (!e || e.type !== 'way' || !Array.isArray(e.geometry)) return;
      var t = e.tags || {};
      if (t.highway !== 'via_ferrata') return;
      var pts = [];
      e.geometry.forEach(function (g) { if (g && isFinite(g.lon) && isFinite(g.lat)) pts.push([r5(+g.lon), r5(+g.lat)]); });
      if (pts.length < 2) return;
      var name = String(t.name || t['name:de'] || '').replace(/\s+/g, ' ').trim().slice(0, 80), key = L.norm(name), mid = middle(pts), g = null;
      if (key) (byName[key] || []).some(function (c) { if (L.hav(c.mid, mid) < 3) { g = c; return true; } return false; });
      if (!g) {
        g = { id: 'vf' + e.id, osm: e.id, name: name, scale: '', parts: [], km: 0, mid: mid, top: 0 };
        groups.push(g); if (key) (byName[key] = byName[key] || []).push(g);
      }
      var km = lengthKm(pts), sc = scaleOf(t);
      g.parts.push(pts); g.km += km;
      if (sc && (!g.scale || sc > g.scale)) g.scale = sc;          // bei mehreren Abschnitten zählt der schwierigste
      if (km > g.top) { g.top = km; g.mid = mid; }                 // die Beschriftung sitzt am längsten Abschnitt
    });
    return groups.map(function (g) {
      return { id: g.id, osm: g.osm, name: g.name, scale: g.scale, km: Math.round(g.km * 100) / 100, lon: r5(g.mid[0]), lat: r5(g.mid[1]), parts: g.parts };
    });
  }
  function lineLength(geometry) {          // Länge einer Linie oder mehrerer Linien in km
    var lines = !geometry ? [] : geometry.type === 'LineString' ? [geometry.coordinates] : geometry.type === 'MultiLineString' ? geometry.coordinates : [], km = 0;
    lines.forEach(function (l) { if (Array.isArray(l) && l.length > 1) km += lengthKm(l); });
    return km;
  }
  function bboxOf(geometry) {
    var lines = !geometry ? [] : geometry.type === 'LineString' ? [geometry.coordinates] : geometry.type === 'MultiLineString' ? geometry.coordinates : [], b = [180, 90, -180, -90];
    lines.forEach(function (l) { (l || []).forEach(function (c) { b[0] = Math.min(b[0], c[0]); b[1] = Math.min(b[1], c[1]); b[2] = Math.max(b[2], c[0]); b[3] = Math.max(b[3], c[1]); }); });
    return b[0] <= b[2] ? b : null;
  }
  var api = { QUERY: QUERY, normalize: normalize, scaleOf: scaleOf, lengthKm: lengthKm, lineLength: lineLength, bboxOf: bboxOf };
  if (!root.document) return api;

  /* ================= Anzeige im Browser ================= */
  var $ = L.$, el = L.el, store = L.store;
  var ENDPOINTS = ['https://overpass-api.de/api/interpreter', 'https://overpass.private.coffee/api/interpreter', 'https://overpass.kumi.systems/api/interpreter'];
  var HIKE_WMTS = 'https://wmts.geo.admin.ch/1.0.0/ch.swisstopo.swisstlm3d-wanderwege/default/current/3857/{z}/{x}/{y}.png';
  var HIKE_WMS = 'https://wms.geo.admin.ch/?SERVICE=WMS&VERSION=1.3.0&REQUEST=GetMap&FORMAT=image%2Fpng&TRANSPARENT=true&LAYERS=ch.swisstopo.swisstlm3d-wanderwege&STYLES=&CRS=EPSG%3A3857&WIDTH=256&HEIGHT=256&BBOX={bbox-epsg-3857}';
  var FIND = 'https://api3.geo.admin.ch/rest/services/ech/MapServer/find?layer=ch.astra.wanderland&searchField=chmobil_title&returnGeometry=false&contains=true&searchText=';
  var FEATURE = 'https://api3.geo.admin.ch/rest/services/ech/MapServer/ch.astra.wanderland/';
  var REG = 'KlokanTech Noto Sans Regular';
  var KEEP_MS = 7 * 24 * 3600000, VERSION = 1, HIKE_FROM = 9, FERRATA_FROM = 7.5;
  var saved = store.get('trails', {}) || {};
  var prefs = { hike: saved.hike === true, ferrata: saved.ferrata === true };          // beide Ebenen sind aus, bis man sie einschaltet
  var app = null, map = null, ui = {}, list = [], byId = {}, state = 'idle', error = '', loadedAt = 0, failedAt = 0, loading = null;
  var hike = { errors: 0, ok: false, wms: false, bound: false }, route = null, routeBusy = false, hinted = false;

  function savePrefs() { store.set('trails', prefs); }
  function usable() { return !!app && !app.artifact; }
  function before() { return map.getLayer('route-glow') ? 'route-glow' : undefined; }          // unter den Routenlinien, im Stapel der Ebenen auf dem Gelände

  /* ---------- Wanderwege ---------- */
  function hikeSpec(url) {
    return { type: 'raster', tiles: [url], tileSize: 256, minzoom: 8, maxzoom: 17, bounds: [5.9, 45.8, 10.52, 47.83],
      attribution: 'Wanderwege: © <a href="https://www.swisstopo.admin.ch/" target="_blank" rel="noopener">swisstopo</a>' };
  }
  function hikeLayer() {
    map.addLayer({ id: 'trails-hike', type: 'raster', source: 'trails-hike', minzoom: HIKE_FROM, layout: { visibility: prefs.hike ? 'visible' : 'none' }, paint: { 'raster-opacity': 0.95, 'raster-fade-duration': 150 } }, before());
  }
  function addHike() {
    if (map.getSource('trails-hike')) return;
    map.addSource('trails-hike', hikeSpec(hike.wms ? HIKE_WMS : HIKE_WMTS));
    hikeLayer();
    if (hike.bound) return;
    hike.bound = true;
    // Antwortet der Kacheldienst nicht, liefert der Kartendienst (WMS) dieselbe Ebene
    map.on('sourcedata', function (e) { if (e && e.sourceId === 'trails-hike' && e.tile && e.tile.state === 'loaded') hike.ok = true; });
    map.on('error', function (e) {
      if (!e || e.sourceId !== 'trails-hike' || hike.ok || hike.wms) return;
      if (++hike.errors >= 6) { hike.wms = true; setTimeout(swapHike, 0); }
    });
  }
  /* Auf den Kartendienst wechseln: die Quelle neu anlegen und nicht nur ihre Adresse tauschen. Sonst zeichnet die Karte die Kacheln,
   * die nie geladen waren, als wären sie da, und stolpert darüber. */
  function swapHike() {
    try {
      if (map.getLayer('trails-hike')) map.removeLayer('trails-hike');
      if (map.getSource('trails-hike')) map.removeSource('trails-hike');
      map.addSource('trails-hike', hikeSpec(HIKE_WMS));
      hikeLayer();
    } catch (err) { /* die Ebene bleibt leer, die Karte läuft weiter */ }
  }
  function hikeHint() {          // eingeschaltet, aber zu weit weg: sagen, warum nichts zu sehen ist
    var far = prefs.hike && map.getZoom() < HIKE_FROM;
    if (far && !hinted) { hinted = true; app.notice('Die Wanderwege erscheinen, sobald man näher heranzoomt.', 'trails'); }
    else if (!far && hinted) { hinted = false; if (app.noticeKind && app.noticeKind() === 'trails') app.notice(''); }
  }

  /* ---------- Klettersteige ---------- */
  function index() { byId = {}; list.forEach(function (f) { byId[f.id] = f; }); }
  function post(url, body, ms) {
    var ctl = typeof AbortController === 'function' ? new AbortController() : null, timer = setTimeout(function () { if (ctl) ctl.abort(); }, ms);
    return fetch(url, { method: 'POST', body: body, headers: { 'Content-Type': 'application/x-www-form-urlencoded; charset=UTF-8' }, credentials: 'omit', referrerPolicy: 'no-referrer', signal: ctl ? ctl.signal : undefined })
      .then(function (r) { if (!r.ok) throw new Error('HTTP ' + r.status); return r.json(); })
      .then(function (j) { clearTimeout(timer); return j; }, function (e) { clearTimeout(timer); throw e; });
  }
  function overpass(k) {                   // die Dienste der Reihe nach, bis einer antwortet
    k = k || 0;
    return post(ENDPOINTS[k], 'data=' + encodeURIComponent(QUERY), 70000).then(function (j) {
      if (!j || !Array.isArray(j.elements)) throw new Error('unerwartete Antwort');
      return j.elements;
    }).catch(function (e) { if (k + 1 < ENDPOINTS.length) return overpass(k + 1); throw e; });
  }
  function load(force) {
    if (!usable()) return Promise.resolve(false);
    if (loading) return loading;
    if (!force && state === 'ready') return Promise.resolve(true);
    var cache = force ? null : store.get('ferrata-data', null);
    if (cache && cache.v === VERSION && Array.isArray(cache.list) && cache.list.length && Date.now() - cache.at < KEEP_MS) {
      list = cache.list; loadedAt = cache.at; state = 'ready'; error = ''; index(); sync();
      return Promise.resolve(true);
    }
    if (!force && failedAt && Date.now() - failedAt < 10 * 60000) return Promise.resolve(false);          // die offenen Dienste nicht bestürmen
    state = 'loading'; error = ''; renderUi();
    loading = overpass().then(normalize).then(function (all) {
      if (!all.length) throw new Error('leer');
      list = all; loadedAt = Date.now(); state = 'ready'; failedAt = 0; index();
      store.set('ferrata-data', { v: VERSION, at: loadedAt, list: list });
      loading = null; sync(); return true;
    }).catch(function (e) {
      loading = null; failedAt = Date.now(); state = list.length ? 'ready' : 'error';
      error = 'Die Klettersteige sind im Moment nicht abrufbar' + (e && e.message ? ' (' + e.message + ')' : '') + '.';
      sync(); return false;
    });
    return loading;
  }
  function lineData() {
    var out = [];
    if (prefs.ferrata && state === 'ready') list.forEach(function (f) {
      f.parts.forEach(function (pts) { out.push({ type: 'Feature', geometry: { type: 'LineString', coordinates: pts }, properties: { id: f.id } }); });
    });
    return { type: 'FeatureCollection', features: out };
  }
  function pointData() {
    var out = [];
    if (prefs.ferrata && state === 'ready') list.forEach(function (f) {
      out.push({ type: 'Feature', geometry: { type: 'Point', coordinates: [f.lon, f.lat] }, properties: { id: f.id, label: f.name ? f.name + (f.scale ? ' (' + f.scale + ')' : '') : '', pri: f.name ? 0 : 1 } });
    });
    return { type: 'FeatureCollection', features: out };
  }
  function drawSymbol() {
    if (map.hasImage('ferrata')) return;
    app.addIcon('ferrata', app.drawIcon(26, 26, function (x) {
      x.beginPath(); x.arc(13, 13, 11, 0, 6.2832); x.fillStyle = '#ffffff'; x.fill();
      x.beginPath(); x.arc(13, 13, 9.6, 0, 6.2832); x.fillStyle = '#c2410c'; x.fill();
      // Leiter: zwei Holme, drei Sprossen
      x.strokeStyle = '#ffffff'; x.lineWidth = 1.7; x.lineCap = 'round';
      x.beginPath(); x.moveTo(9.4, 18.6); x.lineTo(11.4, 7.4); x.moveTo(14.6, 18.6); x.lineTo(16.6, 7.4);
      x.moveTo(10, 15.6); x.lineTo(15.1, 15.6); x.moveTo(10.5, 12.6); x.lineTo(15.7, 12.6); x.moveTo(11, 9.6); x.lineTo(16.2, 9.6); x.stroke();
    }));
  }
  function addFerrata() {
    if (map.getSource('ferrata')) return;
    drawSymbol();
    map.addSource('ferrata', { type: 'geojson', data: lineData(), attribution: 'Klettersteige: © <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener">OpenStreetMap</a>' });
    map.addSource('ferrata-pt', { type: 'geojson', data: pointData() });
    map.addLayer({ id: 'ferrata-casing', type: 'line', source: 'ferrata', minzoom: FERRATA_FROM, layout: { 'line-join': 'round', 'line-cap': 'round' },
      paint: { 'line-color': '#ffffff', 'line-opacity': 0.9, 'line-width': ['interpolate', ['linear'], ['zoom'], 8, 3.2, 12, 5.6, 15, 8.4] } }, before());
    map.addLayer({ id: 'ferrata-line', type: 'line', source: 'ferrata', minzoom: FERRATA_FROM, layout: { 'line-join': 'round', 'line-cap': 'butt' },
      paint: { 'line-color': '#c2410c', 'line-width': ['interpolate', ['linear'], ['zoom'], 8, 1.7, 12, 3.2, 15, 4.8], 'line-dasharray': [1.5, 0.9] } }, before());
    var under = ['lake-labels', 'places'].filter(function (l) { return map.getLayer(l); })[0];          // über den Körpern in 3D, unter den Markierungen
    map.addLayer({ id: 'ferrata-sym', type: 'symbol', source: 'ferrata-pt', minzoom: FERRATA_FROM,
      layout: { 'icon-image': 'ferrata', 'icon-size': ['interpolate', ['linear'], ['zoom'], 7.5, 0.66, 11, 0.9, 14, 1.06], 'icon-padding': 2, 'symbol-sort-key': ['get', 'pri'],
        'text-field': ['step', ['zoom'], '', 10.5, ['get', 'label']], 'text-font': [REG], 'text-size': 11.5, 'text-offset': [0, 1.2], 'text-anchor': 'top', 'text-optional': true, 'text-max-width': 9 },
      paint: { 'text-color': '#8a2c06', 'text-halo-color': 'rgba(255,255,255,0.94)', 'text-halo-width': 1.5 } }, under);
    if (app.extraHit) { app.extraHit.push('ferrata-sym'); app.extraHit.push('ferrata-line'); }
  }
  function openFerrata(f, lngLat) {
    if (!f) return;
    var rows = [];
    if (f.scale) rows.push(['Schwierigkeit', f.scale + (/^K\d/.test(f.scale) ? ' (Hüsler-Skala K1 bis K6)' : '')]);
    rows.push(['Länge des Steigs', f.km < 1 ? L.int(Math.round(f.km * 100) * 10) + ' m' : L.dec(f.km, 1) + ' km']);
    var h = app.terrainAt({ lng: f.lon, lat: f.lat });
    if (h !== null && h !== undefined && isFinite(h)) rows.push(['Höhe am Steig', app.elevBoth(h)]);
    var node = app.popNode('Klettersteig', f.name || 'Klettersteig ohne Namen', rows, 'Quelle: OpenStreetMap. Angaben ohne Gewähr, Zustand und Sperrungen vor Ort prüfen.');
    node.appendChild(el('div', { class: 'row' }, [el('a', { class: 'btn', href: 'https://www.openstreetmap.org/way/' + encodeURIComponent(f.osm), target: '_blank', rel: 'noopener', text: 'Bei OpenStreetMap ansehen' })]));
    app.openPopup(lngLat || { lng: f.lon, lat: f.lat }, node, 12);
  }
  function showFerrata(id) {
    var go = function () {
      var f = byId[id]; if (!f) return false;
      if (!prefs.ferrata) setOn('ferrata', true);
      app.flyToPoint(f.lon, f.lat, 13.6);
      setTimeout(function () { openFerrata(f); }, 80);
      return true;
    };
    if (state === 'ready') return Promise.resolve(go());
    return load(false).then(go);
  }

  /* ---------- Wanderrouten von Wanderland Schweiz ---------- */
  function findRoutes(q, signal) {
    q = String(q || '').trim();
    if (!usable() || !app.swisstopo() || q.length < 3) return Promise.resolve([]);
    return fetch(FIND + encodeURIComponent(q), { credentials: 'omit', signal: signal })
      .then(function (r) { return r.ok ? r.json() : null; })
      .then(function (j) {
        var out = [], seen = {};
        ((j && j.results) || []).forEach(function (r) {
          var a = r.attributes || {}, title = String(a.chmobil_title || a.label || '').replace(/\s+/g, ' ').trim();
          var id = r.featureId !== undefined && r.featureId !== null ? String(r.featureId) : (r.id !== undefined && r.id !== null ? String(r.id) : '');
          if (!title || !id || seen[id]) return;
          seen[id] = true;
          out.push({ id: id, title: title, nr: a.chmobil_route_number === undefined || a.chmobil_route_number === null ? '' : String(a.chmobil_route_number) });
        });
        out.sort(function (a, b) { return (+a.nr || 9999) - (+b.nr || 9999) || a.id.localeCompare(b.id, 'de', { numeric: true }); });
        return out.slice(0, 40);
      });
  }
  function addRouteLayers() {
    if (map.getSource('trails-route')) return;
    map.addSource('trails-route', { type: 'geojson', data: { type: 'FeatureCollection', features: [] }, attribution: 'Wanderland: © ASTRA, SchweizMobil' });
    map.addLayer({ id: 'trails-route-casing', type: 'line', source: 'trails-route', layout: { 'line-join': 'round', 'line-cap': 'round' },
      paint: { 'line-color': '#ffffff', 'line-opacity': 0.95, 'line-width': ['interpolate', ['linear'], ['zoom'], 7, 4.5, 11, 7, 15, 10] } }, before());
    map.addLayer({ id: 'trails-route-line', type: 'line', source: 'trails-route', layout: { 'line-join': 'round', 'line-cap': 'round' },
      paint: { 'line-color': '#15803d', 'line-width': ['interpolate', ['linear'], ['zoom'], 7, 2.4, 11, 4, 15, 6] } }, before());
    if (app.extraHit) app.extraHit.push('trails-route-line');
  }
  function routeInfo(lngLat) {
    if (!route) return;
    var rows = [];
    if (route.nr) rows.push(['Route', 'Wanderland Nr. ' + route.nr]);
    if (route.km) rows.push(['Länge', L.dec(route.km, 1) + ' km']);
    var node = app.popNode('Wanderroute', route.title, rows, 'Quelle: Wanderland Schweiz (ASTRA, SchweizMobil) über geo.admin.ch.');
    var off = el('button', { type: 'button', class: 'btn', text: 'Route ausblenden' });
    off.addEventListener('click', function () { hideRoute(); app.closePopup(); });
    node.appendChild(el('div', { class: 'row' }, [off]));
    app.openPopup(lngLat || route.at, node, 10);
  }
  function fitRoute() {
    if (!route || !route.bbox) return;
    var b = route.bbox, pad = app.panelPadding();
    if (!app.wide()) app.setPanel(false);
    app.cam.fit([[b[0], b[1]], [b[2], b[3]]], { padding: { top: 110, right: 70, bottom: app.wide() ? 90 : 130, left: (pad.left || 0) + 60 }, pitch: 40, bearing: 0, maxZoom: 13.5 }, 1900);
  }
  function showRoute(id, title, nr) {
    if (!usable()) return Promise.resolve(false);
    routeBusy = true; renderUi();
    return L.fetchJson(FEATURE + encodeURIComponent(id) + '?geometryFormat=geojson&sr=4326', 25000).then(function (j) {
      var f = j && j.feature, g = f && f.geometry;
      if (!g || (g.type !== 'LineString' && g.type !== 'MultiLineString')) throw new Error('keine Linie');
      var bbox = bboxOf(g); if (!bbox) throw new Error('leer');
      var first = g.type === 'LineString' ? g.coordinates : g.coordinates[0], mid = first[Math.floor(first.length / 2)];
      route = { id: String(id), title: title || 'Wanderroute', nr: nr || '', km: lineLength(g), bbox: bbox, at: { lng: mid[0], lat: mid[1] } };
      addRouteLayers();
      map.getSource('trails-route').setData({ type: 'FeatureCollection', features: [{ type: 'Feature', geometry: g, properties: { id: route.id } }] });
      routeBusy = false; renderUi(); fitRoute();
      L.emit('trails', 'route', true);
      return true;
    }).catch(function (e) {
      routeBusy = false; renderUi();
      app.notice('Die Wanderroute ist im Moment nicht abrufbar' + (e && e.message ? ' (' + e.message + ')' : '') + '.', 'trails-route');
      return false;
    });
  }
  function hideRoute() {
    route = null;
    if (map.getSource('trails-route')) map.getSource('trails-route').setData({ type: 'FeatureCollection', features: [] });
    renderUi(); L.emit('trails', 'route', false);
  }

  /* ---------- Schalter und Zustand ---------- */
  function sync() {
    if (!app) return;
    renderUi();
    if (!usable()) return;
    if (prefs.hike || map.getSource('trails-hike')) { addHike(); map.setLayoutProperty('trails-hike', 'visibility', prefs.hike ? 'visible' : 'none'); }
    if (prefs.ferrata || map.getSource('ferrata')) {
      addFerrata();
      map.getSource('ferrata').setData(lineData()); map.getSource('ferrata-pt').setData(pointData());
    }
    hikeHint();
  }
  function setOn(kind, on) {
    if (kind !== 'hike' && kind !== 'ferrata') return;
    prefs[kind] = !!on; savePrefs();
    if (kind === 'ferrata' && prefs.ferrata && state !== 'ready') load(false); else sync();
    L.emit('trails', kind, prefs[kind]);
  }
  function renderUi() {
    if (!ui.box) return;
    ui.hike.checked = prefs.hike; ui.ferrata.checked = prefs.ferrata;
    var named = list.filter(function (f) { return !!f.name; }).length, lines = [];
    if (!usable()) lines.push('Im Artefakt gibt es keine Wanderwege und Klettersteige.');
    else {
      if (prefs.hike) lines.push(map && map.getZoom() < HIKE_FROM ? 'Wanderwege: erscheinen, sobald man näher heranzoomt.' : 'Wanderwege: gelb Wanderweg, rot Bergwanderweg, blau Alpinwanderweg.');
      if (prefs.ferrata) lines.push(state === 'loading' ? 'Die Klettersteige werden geladen …' : state === 'error' ? error : state === 'ready' ? list.length + ' Klettersteige, ' + named + ' davon mit Namen, Stand ' + L.localDay(loadedAt) + '.' + (error ? ' ' + error : '') : '');
      if (!prefs.hike && !prefs.ferrata) lines.push('Beide Ebenen sind ausgeschaltet. Einzelne Wanderrouten und Klettersteige findet auch das Suchfeld.');
    }
    ui.note.className = 'small ' + (state === 'error' && prefs.ferrata ? 'bad' : 'muted');
    ui.note.textContent = lines.filter(Boolean).join(' ');
    ui.route.hidden = !route && !routeBusy;
    if (route || routeBusy) {
      ui.routeName.textContent = routeBusy && !route ? 'Wanderroute wird geladen …' : route.title;
      ui.routeSub.textContent = route ? 'Wanderroute' + (route.nr ? ' ' + route.nr : '') + (route.km ? ' · ' + L.dec(route.km, 1) + ' km' : '') : '';
      ui.routeShow.disabled = !route; ui.routeHide.disabled = !route;
    }
  }
  function buildUi() {
    var host = $('trails-box'); if (!host) return;
    ui.box = host;
    ui.hike = el('input', { type: 'checkbox', id: 'trails-hike' }); ui.ferrata = el('input', { type: 'checkbox', id: 'trails-ferrata' });
    host.appendChild(el('div', { class: 'checks' }, [
      el('label', { title: 'Wanderwegnetz von swisstopo: gelb Wanderweg, rot Bergwanderweg, blau Alpinwanderweg' }, [ui.hike, el('span', { text: 'Wanderwege' }), el('small', { text: 'swisstopo' })]),
      el('label', { title: 'Klettersteige aus OpenStreetMap, mit Schwierigkeit, wo sie erfasst ist' }, [ui.ferrata, el('span', { text: 'Klettersteige' }), el('small', { text: 'OpenStreetMap' })])
    ]));
    ui.routeName = el('b'); ui.routeSub = el('small');
    ui.routeShow = el('button', { type: 'button', class: 'btn', text: 'Zeigen' }); ui.routeHide = el('button', { type: 'button', class: 'btn ghost', text: 'Ausblenden' });
    ui.route = el('div', { class: 'trail-route', hidden: '' }, [el('div', { class: 'tr-text' }, [ui.routeName, ui.routeSub]), ui.routeShow, ui.routeHide]);
    host.appendChild(ui.route);
    ui.note = el('p', { class: 'small muted', style: 'margin:8px 0 0' });
    host.appendChild(ui.note);
    ui.hike.addEventListener('change', function () { setOn('hike', ui.hike.checked); });
    ui.ferrata.addEventListener('change', function () { setOn('ferrata', ui.ferrata.checked); });
    ui.routeShow.addEventListener('click', function () { fitRoute(); });
    ui.routeHide.addEventListener('click', hideRoute);
  }
  function init(a) {
    app = a; map = a.map;
    buildUi();
    if (!usable()) { renderUi(); return; }
    map.on('zoomend', function () { hikeHint(); if (prefs.hike) renderUi(); });
    L.on('map-click', function (ev) {
      if (ev.handled || ev.feature) return;
      var x = ev.point.x, y = ev.point.y, box = [[x - 8, y - 8], [x + 8, y + 8]];
      if (prefs.ferrata && map.getLayer('ferrata-sym')) {
        var f = map.queryRenderedFeatures(box, { layers: ['ferrata-sym', 'ferrata-line'] });
        if (f.length && byId[f[0].properties.id]) { ev.handled = true; openFerrata(byId[f[0].properties.id], f[0].layer.id === 'ferrata-sym' ? null : ev.lngLat); return; }
      }
      if (route && map.getLayer('trails-route-line') && map.queryRenderedFeatures(box, { layers: ['trails-route-line'] }).length) { ev.handled = true; routeInfo(ev.lngLat); }
    });
    if (prefs.ferrata) load(false); else sync();
  }
  L.onApp(init);

  api.state = function () { return { hike: prefs.hike, ferrata: prefs.ferrata, state: state, error: error, count: list.length, at: loadedAt, wms: hike.wms, route: route ? { id: route.id, title: route.title, nr: route.nr, km: route.km } : null }; };
  api.set = setOn;
  api.ferratas = function () { return list.map(function (f) { return { id: f.id, name: f.name, scale: f.scale, km: f.km, lon: f.lon, lat: f.lat }; }); };
  api.ferratasReady = function () { return state === 'ready' || !usable(); };
  api.loadFerratas = function () { return load(false); };
  api.reload = function () { return load(true); };
  api.showFerrata = showFerrata; api.findRoutes = findRoutes; api.showRoute = showRoute; api.hideRoute = hideRoute;
  return api;
});
