/* AlpiNav – eigene Position (window.AlpiGps).
 *
 * Zwei Quellen: der Standort des Geräts (Handy, Tablet, Rechner) oder ein GPS-Empfänger, der NMEA-Sätze über eine
 * serielle Schnittstelle liefert (USB oder Bluetooth, in Browsern mit Web Serial). Die Position erscheint, sobald
 * die App läuft: als Flugzeug auf seiner Höhe über der Karte, mit Lot zum Boden und Spur, dazu Höhe, Geschwindigkeit
 * und Kurs über Grund in der Fusszeile. Das Lesen der NMEA-Sätze ist reine Rechnung und läuft auch unter Node. */
(function (root, factory) {
  'use strict';
  var node = typeof module === 'object' && module.exports;
  var api = factory(root, node ? require('./lib.js') : root.AlpiLib);
  if (node) module.exports = api; else root.AlpiGps = api;
})(typeof self !== 'undefined' ? self : this, function (root, L) {
  'use strict';
  var KT = 0.514444, M2FT = 3.28084;

  /* ---------- NMEA 0183 ---------- */
  function checksumOk(line) {
    var star = line.lastIndexOf('*');
    if (star < 0) return true;                               // ohne Prüfsumme gesendet
    var sum = 0;
    for (var i = 1; i < star; i++) sum ^= line.charCodeAt(i);
    return sum === parseInt(line.slice(star + 1, star + 3), 16);
  }
  function angle(v, hemi) {                                  // «4654.1234» und «N» werden 46,9021°
    if (!v) return null;
    var dot = v.indexOf('.'), k = (dot < 0 ? v.length : dot) - 2;
    if (k < 1) return null;
    var d = parseInt(v.slice(0, k), 10), m = parseFloat(v.slice(k));
    if (!isFinite(d) || !isFinite(m) || m >= 60) return null;
    var x = d + m / 60;
    return hemi === 'S' || hemi === 'W' ? -x : x;
  }
  function numOr(v) { var n = v === '' || v === undefined ? NaN : Number(v); return isFinite(n) ? n : null; }
  /* Leser für einen Datenstrom: feed(text) liefert die Positionen, die mit den neuen Zeilen vollständig geworden sind */
  function createNmea() {
    var cur = { lat: null, lon: null, alt: null, spd: null, trk: null, sats: null, hdop: null, valid: false }, buf = '', seen = 0;
    function fix() {
      return { lon: cur.lon, lat: cur.lat, alt_m: cur.alt, acc_m: cur.hdop === null ? null : Math.max(3, cur.hdop * 5), spd_ms: cur.spd, trk_deg: cur.trk, sats: cur.sats, msl: true };
    }
    function sentence(line) {
      line = String(line || '').trim();
      if (line.charAt(0) !== '$' || line.length < 9 || !checksumOk(line)) return null;
      var star = line.lastIndexOf('*'), f = line.slice(1, star < 0 ? undefined : star).split(','), type = f[0].slice(-3), lat, lon;
      seen++;
      if (type === 'GGA') {
        lat = angle(f[2], f[3]); lon = angle(f[4], f[5]);
        cur.sats = numOr(f[7]); cur.hdop = numOr(f[8]);
        if (!(+f[6] > 0) || lat === null || lon === null) { cur.valid = false; return { valid: false }; }
        cur.lat = lat; cur.lon = lon; cur.alt = numOr(f[9]); cur.valid = true;
        return fix();
      }
      if (type === 'RMC') {
        lat = angle(f[3], f[4]); lon = angle(f[5], f[6]);
        if (f[2] !== 'A' || lat === null || lon === null) { cur.valid = false; return { valid: false }; }
        cur.lat = lat; cur.lon = lon; cur.valid = true;
        var kn = numOr(f[7]), trk = numOr(f[8]);
        if (kn !== null) cur.spd = kn * KT;
        if (trk !== null) cur.trk = trk; else if (kn !== null && kn < 1) cur.trk = null;
        return fix();
      }
      if (type === 'GLL') {
        lat = angle(f[1], f[2]); lon = angle(f[3], f[4]);
        if ((f[6] && f[6] !== 'A') || lat === null || lon === null) return null;
        cur.lat = lat; cur.lon = lon; cur.valid = true;
        return fix();
      }
      if (type === 'VTG') {
        var t = numOr(f[1]), k = numOr(f[5]);
        if (k !== null) cur.spd = k * KT;
        if (t !== null) cur.trk = t;
        return null;
      }
      if (type === 'GSA') { var h = numOr(f[16]); if (h !== null) cur.hdop = h; return null; }
      return null;
    }
    function feed(text) {
      buf += text;
      var out = [], lines = buf.split(/\r?\n|\r/);
      buf = lines.pop();
      if (buf.length > 400) buf = '';                        // kein Zeilenende in Sicht: falsche Geschwindigkeit oder kein NMEA
      lines.forEach(function (l) { var r = sentence(l); if (r) out.push(r); });
      return out;
    }
    return { feed: feed, sentence: sentence, count: function () { return seen; } };
  }
  /* Höhe des Geoids über dem Ellipsoid in der Schweiz, auf wenige Meter genau: im Norden rund 47 m, in den Alpen rund 52 m */
  function geoidCH(lat) { return Math.max(46, Math.min(53.5, 49.5 + (46.8 - lat) * 3.2)); }
  /* Kurs und Geschwindigkeit aus zwei Positionen, wenn das Gerät sie nicht selber liefert */
  function derive(prev, now) {
    if (!prev || !now || !(now.time > prev.time)) return null;
    var dt = (now.time - prev.time) / 1000, km = L.hav([prev.lon, prev.lat], [now.lon, now.lat]);
    if (dt < 0.8 || dt > 30) return null;
    var v = km * 1000 / dt;
    return { spd_ms: v, trk_deg: v > 1.5 && km * 1000 > Math.max(8, (now.acc_m || 0) * 0.5) ? L.bearing([prev.lon, prev.lat], [now.lon, now.lat]) : null };
  }
  function label(fix, unit) {              // «5’420 ft · 98 kt · 245°»
    var out = [];
    if (fix.alt_m !== null && fix.alt_m !== undefined && isFinite(fix.alt_m)) out.push(unit === 'm' ? L.int(fix.alt_m) + ' m' : L.int(Math.round(fix.alt_m * M2FT / 10) * 10) + ' ft');
    if (fix.spd_ms !== null && fix.spd_ms !== undefined && isFinite(fix.spd_ms)) out.push(Math.round(fix.spd_ms / KT) + ' kt');
    if (fix.trk_deg !== null && fix.trk_deg !== undefined && isFinite(fix.trk_deg) && fix.spd_ms > 1.5) out.push(L.pad3(L.wrap360(Math.round(fix.trk_deg)) % 360) + '°');
    return out.join(' · ');
  }

  var api = { createNmea: createNmea, checksumOk: checksumOk, geoidCH: geoidCH, derive: derive, label: label };
  if (!root.document) return api;

  /* ================= Anzeige im Browser ================= */
  var $ = L.$, el = L.el, svgEl = L.svgEl, store = L.store, clamp = L.clamp;
  var BAUDS = [9600, 4800, 38400, 115200, 57600, 19200];
  var saved = store.get('gps', {}) || {};
  var prefs = { on: saved.on !== false, source: saved.source === 'serial' ? 'serial' : 'device', trail: saved.trail !== false };
  var app = null, map = null, R3 = null;
  var S = { status: 'off', source: '', fix: null, follow: 'off', msg: '', ground: null, trail: [], baud: 0 };
  var ui = { plane: null, edge: null, btn: null, ro: null, roText: null, box: null }, watchId = null, serial = null, staleTimer = 0, userBusy = false;
  var APPLE = /iPhone|iPad|iPod|Macintosh/.test(root.navigator.userAgent || '');

  function savePrefs() { store.set('gps', prefs); }
  function has(v) { return v !== null && v !== undefined && isFinite(v); }
  function setStatus(s, msg) { S.status = s; S.msg = msg || ''; render(); L.emit('gps', state()); }
  function state() { return { on: prefs.on, source: prefs.source, status: S.status, fix: S.fix, follow: S.follow, msg: S.msg, baud: S.baud, serial: serialOk(), trail: S.trail.length }; }

  /* ---------- Quelle 1: Standort des Geräts ---------- */
  function deviceOk() { return !!(root.navigator.geolocation && root.navigator.geolocation.watchPosition); }
  function startDevice() {
    if (!deviceOk()) { setStatus('unavailable', 'Dieser Browser gibt keinen Standort heraus.'); return; }
    setStatus('searching');
    watchId = root.navigator.geolocation.watchPosition(function (p) {
      var c = p.coords, alt = has(c.altitude) ? c.altitude - (APPLE ? 0 : geoidCH(c.latitude)) : null;
      take({ lon: c.longitude, lat: c.latitude, alt_m: alt, acc_m: has(c.accuracy) ? c.accuracy : null, spd_ms: has(c.speed) ? c.speed : null,
        trk_deg: has(c.heading) && has(c.speed) && c.speed > 1 ? c.heading : null, sats: null, msl: APPLE }, 'device');
    }, function (e) {
      if (e && e.code === 1) { stopSources(); setStatus('denied', 'Der Standort ist für diese Seite gesperrt. Er lässt sich in den Einstellungen des Browsers freigeben.'); }
      else if (S.status !== 'fix') setStatus('searching', e && e.code === 3 ? 'Noch kein Standort, das Gerät sucht weiter.' : 'Der Standort ist im Moment nicht bestimmbar.');
    }, { enableHighAccuracy: true, maximumAge: 2000, timeout: 30000 });
  }

  /* ---------- Quelle 2: GPS-Empfänger mit NMEA über Web Serial ---------- */
  function serialOk() { return !!(root.navigator.serial && root.navigator.serial.getPorts); }
  function closeSerial() {
    var s = serial; serial = null;
    if (!s) return Promise.resolve();
    s.stop = true;
    return Promise.resolve().then(function () { return s.reader ? s.reader.cancel() : null; }).catch(function () { /* schon zu */ })
      .then(function () { return s.done; }).catch(function () { /* schon zu */ });
  }
  /* Einen Anschluss mit einer Geschwindigkeit öffnen und lesen, bis er endet. ok() meldet, ob gültige Sätze kommen. */
  function readPort(port, baud, s) {
    var dec = new root.TextDecoder(), parser = createNmea(), good = 0, opened = false;
    s.good = function () { return good; };
    return port.open({ baudRate: baud }).then(function () {
      opened = true; s.reader = port.readable.getReader();
      var loop = function () {
        return s.reader.read().then(function (r) {
          if (r.done || s.stop) return null;
          parser.feed(dec.decode(r.value, { stream: true })).forEach(function (f) {
            good++;
            if (f.valid === false) { if (S.status !== 'fix') setStatus('searching', 'Der Empfänger ist verbunden und sucht Satelliten.'); return; }
            S.baud = baud; take(f, 'serial');
          });
          if (!good && parser.count() > 2) good = 1;          // gültige Sätze ohne Position: die Geschwindigkeit stimmt
          return loop();
        });
      };
      return loop();
    }).catch(function (e) { s.error = e; }).then(function () {
      try { if (s.reader) s.reader.releaseLock(); } catch (e) { /* schon frei */ }
      s.reader = null;
      return opened ? port.close().catch(function () { /* schon zu */ }) : null;
    });
  }
  function runSerial(port) {
    var s = { stop: false, reader: null, done: null, error: null, good: function () { return 0; } }, i = 0;
    serial = s;
    setStatus('searching', 'Verbinde mit dem GPS-Empfänger …');
    var next = function () {
      if (s.stop) return null;
      var baud = S.baud || BAUDS[i % BAUDS.length], timer = 0;
      // Kommt nach 2,5 Sekunden nichts Brauchbares, war es die falsche Geschwindigkeit: nächste versuchen
      timer = setTimeout(function () { if (!s.good() && s.reader) { S.baud = 0; s.reader.cancel().catch(function () { /* schon zu */ }); } }, 2500);
      return readPort(port, baud, s).then(function () {
        clearTimeout(timer);
        if (s.stop) return null;
        if (s.good()) { setStatus('searching', 'Die Verbindung zum GPS-Empfänger ist unterbrochen.'); return wait(3000).then(next); }
        i++; S.baud = 0;
        if (i >= BAUDS.length * 2) { setStatus('error', 'Vom Anschluss kommen keine NMEA-Daten. Bitte Empfänger und Anschluss prüfen.'); return null; }
        return wait(250).then(next);
      });
    };
    s.done = Promise.resolve().then(next);
  }
  function wait(ms) { return new Promise(function (r) { setTimeout(r, ms); }); }
  /* ask = true: der Browser zeigt die Auswahl der Anschlüsse (nur nach einem Klick erlaubt), sonst nur bereits freigegebene */
  function startSerial(ask) {
    if (!serialOk()) { setStatus('unavailable', 'Dieser Browser kann keine GPS-Empfänger an einem seriellen Anschluss lesen. Das geht mit Chrome oder Edge.'); return Promise.resolve(false); }
    return root.navigator.serial.getPorts().then(function (ports) {
      if (ports.length) return ports[0];
      if (!ask) return null;
      return root.navigator.serial.requestPort();
    }).then(function (port) {
      if (!port) { setStatus('off', 'Noch kein GPS-Empfänger gewählt.'); return false; }
      runSerial(port); return true;
    }).catch(function (e) {
      setStatus('off', e && e.name === 'NotFoundError' ? 'Kein Anschluss gewählt.' : 'Der Anschluss liess sich nicht öffnen.');
      return false;
    });
  }

  /* ---------- gemeinsamer Ablauf ---------- */
  function stopSources() {
    if (watchId !== null) { try { root.navigator.geolocation.clearWatch(watchId); } catch (e) { /* egal */ } watchId = null; }
    closeSerial();
    clearTimeout(staleTimer);
  }
  function start(ask) {
    stopSources();
    if (!app || app.artifact) { setStatus('unavailable', 'Im Artefakt gibt es keinen Standort.'); return; }
    prefs.on = true; savePrefs();
    if (prefs.source === 'serial') startSerial(!!ask); else startDevice();
  }
  function stop() {
    stopSources(); prefs.on = false; savePrefs();
    S.fix = null; S.trail = []; S.follow = 'off';
    setStatus('off');
  }
  function take(f, source) {
    var now = Date.now(), prev = S.fix;
    if (!has(f.lon) || !has(f.lat)) return;
    f.time = now; f.source = source;
    if (!has(f.spd_ms) || !has(f.trk_deg)) {
      var d = derive(prev, f);
      if (d) { if (!has(f.spd_ms)) f.spd_ms = d.spd_ms; if (!has(f.trk_deg)) f.trk_deg = d.trk_deg !== null ? d.trk_deg : (prev && f.spd_ms > 1.5 ? prev.trk_deg : null); }
      else if (prev && now - prev.time < 3000) { if (!has(f.spd_ms)) f.spd_ms = prev.spd_ms; if (!has(f.trk_deg)) f.trk_deg = prev.trk_deg; }
    }
    S.fix = f; S.source = source;
    S.ground = groundAt(f.lon, f.lat);
    if (prefs.trail) {
      var last = S.trail[S.trail.length - 1];
      if (!last || L.hav([last[0], last[1]], [f.lon, f.lat]) > 0.03) {
        var ta = shownAlt(f);
        if (ta !== null) S.trail.push([f.lon, f.lat, ta, null, now]);
        while (S.trail.length > 1500 || (S.trail.length && now - S.trail[0][4] > 30 * 60000)) S.trail.shift();
      }
    }
    clearTimeout(staleTimer);
    // Ein Empfänger meldet jede Sekunde, ein Gerät in Bewegung alle paar Sekunden. Ein Gerät, das stillsteht, meldet sich dagegen nicht mehr: seine Position bleibt gültig.
    var quiet = source === 'serial' ? 12000 : has(f.spd_ms) && f.spd_ms > 3 ? 30000 : 0;
    if (quiet) staleTimer = setTimeout(function () { if (S.status === 'fix') setStatus('searching', 'Seit einer Weile kommt keine neue Position.'); }, quiet);
    if (S.status !== 'fix') { S.status = 'fix'; S.msg = ''; }
    render(); followCamera(prev);
    L.emit('gps', state());
  }
  function groundAt(lon, lat) {            // Geländehöhe in m: aus den eigenen Höhenkacheln, sonst aus dem Gelände der Karte
    var D = root.AlpiDem, h = D && D.ready() ? D.sampleNow(lon, lat) : null;
    if (h === null || h === undefined || !isFinite(h)) h = app.terrainAt({ lng: lon, lat: lat });
    return h === null || h === undefined || !isFinite(h) ? null : h;
  }
  /* Höhe, auf der das Flugzeug gezeichnet wird: die GPS-Höhe, aber nie unter dem Gelände. null: unbekannt, dann liegt es auf der Karte */
  function shownAlt(f) {
    var g = S.ground;
    if (!has(f.alt_m)) return g;
    return g === null ? f.alt_m : Math.max(f.alt_m, g);
  }
  function airborne(f) { return has(f.alt_m) && S.ground !== null && f.alt_m - S.ground > 60; }

  /* ---------- Karte ---------- */
  function circle(lon, lat, m) {
    var pts = [], k = Math.cos(lat * Math.PI / 180);
    for (var i = 0; i <= 48; i++) { var a = i / 48 * 2 * Math.PI; pts.push([lon + Math.cos(a) * m / 111320 / k, lat + Math.sin(a) * m / 111320]); }
    return pts;
  }
  function groundData() {
    var f = S.fix, feats = [];
    if (f && prefs.on) {
      if (has(f.acc_m) && f.acc_m > 12) feats.push({ type: 'Feature', geometry: { type: 'Polygon', coordinates: [circle(f.lon, f.lat, Math.min(f.acc_m, 5000))] }, properties: { kind: 'acc' } });
      feats.push({ type: 'Feature', geometry: { type: 'Point', coordinates: [f.lon, f.lat] }, properties: { kind: 'dot', air: airborne(f) ? 1 : 0 } });
    }
    return { type: 'FeatureCollection', features: feats };
  }
  function addLayers() {
    if (map.getSource('gps')) return;
    var before = map.getLayer('route-wps') ? 'route-wps' : undefined;
    map.addSource('gps', { type: 'geojson', data: groundData() });
    // der Kreis der Genauigkeit liegt auf dem Gelände und gehört zu den Ebenen am Boden, der Punkt ist eine Ebene darüber (siehe drapeBefore in app.js)
    map.addLayer({ id: 'gps-acc', type: 'fill', source: 'gps', filter: ['==', ['get', 'kind'], 'acc'], paint: { 'fill-color': '#0a84ff', 'fill-opacity': 0.13, 'fill-outline-color': 'rgba(10,132,255,0.55)' } },
      (app.drapeBefore && app.drapeBefore()) || before);
    map.addLayer({ id: 'gps-dot', type: 'circle', source: 'gps', filter: ['all', ['==', ['get', 'kind'], 'dot'], ['==', ['get', 'air'], 1]],
      paint: { 'circle-radius': 4.5, 'circle-color': '#0a84ff', 'circle-stroke-color': '#ffffff', 'circle-stroke-width': 2, 'circle-opacity': 0.9 } }, before);
  }
  function planeNode() {
    var s = svgEl('svg', { viewBox: '0 0 40 40', 'aria-hidden': 'true' });
    s.appendChild(svgEl('path', { class: 'gp-plane', d: 'M20 3c1.700 0 2.600 2.200 2.600 5v6.300l12.400 8.200v3.200l-12.400-3.700v6.800l3.600 2.900v2.500L20 32.600l-6.200 1.600v-2.500l3.600-2.900V22l-12.400 3.700v-3.200l12.400-8.200V8c0-2.800.900-5 2.600-5z' }));
    s.appendChild(svgEl('circle', { class: 'gp-dot', cx: 20, cy: 20, r: 8 }));
    return el('div', { class: 'gps-plane', hidden: '' }, [s]);
  }
  /* Bildpunkt eines Orts in der Luft; ohne die Schicht für 3D der Ort auf dem Gelände */
  function screen(lon, lat, alt) {
    if (alt !== null && R3 && R3.ready() && app.dem()) { var p = R3.project(lon, lat, alt); if (p && p.front) return p; if (p) return null; }
    var q = map.project([lon, lat]); return { x: q.x, y: q.y };
  }
  function place() {
    var f = S.fix, n = ui.plane;
    if (!n) return;
    if (!f || !prefs.on || document.body.classList.contains('flying')) { n.hidden = true; edge(null); return; }
    var alt = shownAlt(f), p = screen(f.lon, f.lat, alt), box = map.getContainer(), pad = app.panelPadding();
    if (!p || p.x < pad.left - 6 || p.y < -6 || p.x > box.clientWidth + 6 || p.y > box.clientHeight + 6) { n.hidden = true; edge(f); return; }
    edge(null);
    var moving = has(f.trk_deg) && has(f.spd_ms) && f.spd_ms > 1.5, rot = 0;
    if (moving) {            // Richtung im Bild: ein Punkt voraus auf gleicher Höhe, so stimmt sie auch in der Schrägansicht
      var a = L.destination([f.lon, f.lat], f.trk_deg, 0.25), q = screen(a[0], a[1], alt);
      rot = q ? Math.atan2(q.x - p.x, -(q.y - p.y)) * 180 / Math.PI : f.trk_deg - map.getBearing();
    }
    n.hidden = false;
    n.classList.toggle('still', !moving);
    n.classList.toggle('old', S.status !== 'fix');
    n.style.transform = 'translate(' + p.x.toFixed(1) + 'px,' + p.y.toFixed(1) + 'px) rotate(' + rot.toFixed(1) + 'deg)';
  }
  /* Liegt die Position ausserhalb des Ausschnitts, zeigt ein Pfeil am Kartenrand, wo sie ist und wie weit weg */
  function edge(f) {
    var n = ui.edge;
    if (!n) return;
    if (!f) { if (!n.hidden) n.hidden = true; return; }
    var box = map.getContainer(), pad = app.panelPadding(), small = box.clientWidth < 620;
    var x0 = pad.left + 62, x1 = box.clientWidth - 110, y0 = small ? 96 : 30, y1 = box.clientHeight - (small ? 150 : 74);
    if (x1 - x0 < 40 || y1 - y0 < 40) { n.hidden = true; return; }
    var c = map.unproject([(pad.left + box.clientWidth) / 2, box.clientHeight / 2]), here = [c.lng, c.lat];
    var km = L.hav(here, [f.lon, f.lat]), ang = (L.bearing(here, [f.lon, f.lat]) - map.getBearing()) * Math.PI / 180;
    var dx = Math.sin(ang), dy = -Math.cos(ang), cx = (x0 + x1) / 2, cy = (y0 + y1) / 2;
    var t = Math.min(Math.abs(dx) > 1e-6 ? (x1 - x0) / 2 / Math.abs(dx) : Infinity, Math.abs(dy) > 1e-6 ? (y1 - y0) / 2 / Math.abs(dy) : Infinity);
    var nm = km / 1.852, text = (nm < 9.95 ? L.dec(nm, 1) : L.int(Math.round(nm))) + ' NM';
    if (n.lastChild.textContent !== text) n.lastChild.textContent = text;
    n.firstChild.style.transform = 'rotate(' + (ang * 180 / Math.PI).toFixed(0) + 'deg)';
    n.classList.toggle('old', S.status !== 'fix');
    n.style.transform = 'translate(' + (cx + dx * t).toFixed(0) + 'px,' + (cy + dy * t).toFixed(0) + 'px) translate(-50%,-50%)';
    n.title = 'Eigene Position: ' + text + ' ausserhalb des Ausschnitts. Antippen holt die Karte dorthin.';
    n.hidden = false;
  }
  function draw3d() {
    if (!R3 || !R3.ready()) return;
    var f = S.fix, paths = [];
    if (f && prefs.on && app.dem()) {
      var alt = shownAlt(f);
      if (alt === null) alt = 0;
      if (airborne(f)) paths.push({ id: 'gps-post', pts: [[f.lon, f.lat, S.ground], [f.lon, f.lat, alt]], color: '#ffffff', width: 0.8, casing: 0.7, ghost: 0.3, pick: false });
      if (prefs.trail && S.trail.length > 1) paths.push({ id: 'gps-trail', pts: S.trail.concat([[f.lon, f.lat, alt, null]]), color: '#0a84ff', width: 1.2, casing: 0.9, light: true, ghost: 0.35, pick: false });
    }
    R3.set('gps', paths);
  }
  /* Die Karte läuft mit der Position mit, gleichmässig von Meldung zu Meldung. Solange jemand zoomt oder dreht, wartet sie. */
  function followCamera(prev) {
    var f = S.fix;
    // Hält jemand die Karte eben fest (Taste oder Finger unten), wartet sie auf die nächste Meldung: eine Fahrt der Kamera bräche die Geste ab
    if (S.follow === 'off' || !f || userBusy || (app.grabbed && app.grabbed()) || document.body.classList.contains('flying')) return;
    var o = { center: [f.lon, f.lat], duration: prev ? clamp(f.time - prev.time, 400, 1500) : 1800, essential: true };
    if (prev) o.easing = function (t) { return t; };
    else o.zoom = Math.max(map.getZoom(), 11);
    if (S.follow === 'track' && has(f.trk_deg) && f.spd_ms > 3) o.bearing = f.trk_deg;
    map.easeTo(o, { gps: true });
  }
  function setFollow(mode) {
    S.follow = mode;
    if (mode !== 'off' && S.fix) followCamera(null);
    render(); L.emit('gps', state());
  }

  /* ---------- Anzeige ---------- */
  function statusText() {
    var f = S.fix;
    if (!prefs.on || S.status === 'off') return 'GPS aus';
    if (S.status === 'denied') return 'GPS gesperrt';
    if (S.status === 'unavailable' || S.status === 'error') return 'GPS nicht verfügbar';
    if (!f) return 'GPS sucht …';
    return label(f, app.settings.unit) || (has(f.acc_m) ? 'GPS ±' + L.int(Math.max(1, Math.round(f.acc_m))) + ' m' : 'GPS aktiv');
  }
  function render() {
    if (!app) return;
    var f = S.fix, on = prefs.on && S.status !== 'off';
    var cls = S.status === 'fix' ? 'g-fix' : on ? (S.status === 'searching' ? 'g-search' : 'g-bad') : 'g-off';      // eigene Namen: «search» gehört schon dem Suchfeld
    if (ui.ro) {
      ui.ro.hidden = !!app.artifact;
      ui.ro.className = 'ro-gps ' + cls + (S.follow !== 'off' ? ' follow' : '');
      ui.roText.textContent = statusText();
      ui.ro.title = S.status === 'fix' && f ? 'Eigene Position' + (f.source === 'serial' ? ' vom GPS-Empfänger' : ' vom Gerät') + ': ' + L.coordText(f.lon, f.lat) +
        (has(f.acc_m) ? ', auf rund ' + L.int(f.acc_m) + ' m genau' : '') + '. Antippen: Karte auf die Position setzen.' : (S.msg || (on ? 'Die Position wird gesucht.' : 'Antippen schaltet die Anzeige der eigenen Position ein.'));
    }
    if (ui.btn) {
      ui.btn.setAttribute('aria-pressed', String(S.follow !== 'off'));
      ui.btn.className = 'gps-btn ' + cls + (S.follow === 'track' ? ' track' : '');
      var t = S.follow === 'off' ? 'Karte auf die eigene Position setzen und ihr folgen' : S.follow === 'center' ? 'Karte folgt der Position. Nochmals: in Flugrichtung drehen' : 'Karte folgt in Flugrichtung. Nochmals: nicht mehr folgen';
      ui.btn.title = t; ui.btn.setAttribute('aria-label', t);
    }
    var src = map && map.getSource('gps');
    if (src) src.setData(groundData());
    draw3d(); place(); renderBox();
  }
  function renderBox() {
    var b = ui.box; if (!b) return;
    var f = S.fix;
    b.state.textContent = !prefs.on || S.status === 'off' ? 'Ausgeschaltet.' : S.status === 'fix' && f ? 'Position ' + L.coordText(f.lon, f.lat) + (has(f.acc_m) ? ', auf rund ' + L.int(f.acc_m) + ' m genau' : '') +
      (has(f.sats) ? ', ' + f.sats + ' Satelliten' : '') + (f.source === 'serial' && S.baud ? ' (Empfänger mit ' + S.baud + ' Baud)' : '') + '.' : (S.msg || 'Die Position wird gesucht …');
    b.state.className = 'small ' + (S.status === 'denied' || S.status === 'error' || S.status === 'unavailable' ? 'bad' : 'muted');
    b.on.checked = prefs.on;
    b.trail.checked = prefs.trail;
    Array.prototype.forEach.call(b.seg.querySelectorAll('button'), function (x) { x.setAttribute('aria-pressed', String(x.getAttribute('data-src') === prefs.source)); });
    b.pick.hidden = !(prefs.source === 'serial' && serialOk());
    b.hint.textContent = prefs.source === 'serial'
      ? (serialOk() ? 'Empfänger mit NMEA-Daten über USB oder Bluetooth. Die Geschwindigkeit des Anschlusses findet die App selber.' : 'Dieser Browser kann keinen seriellen Anschluss lesen (das geht mit Chrome oder Edge). Ein mit dem Handy gekoppelter Empfänger liefert seine Position über «Gerät».')
      : 'Standort von Handy, Tablet oder Rechner. Ein gekoppelter GPS-Empfänger, den das Gerät als Standortquelle nutzt, wird so ebenfalls verwendet.';
  }
  function cycle() {
    if (!prefs.on || S.status === 'off' || S.status === 'denied' || S.status === 'error') { S.follow = 'center'; start(true); return; }
    setFollow(S.follow === 'off' ? 'center' : S.follow === 'center' ? 'track' : 'off');
  }
  function iconTarget() {
    var s = svgEl('svg', { viewBox: '0 0 24 24', fill: 'none', 'stroke-width': '2', 'stroke-linecap': 'round', 'stroke-linejoin': 'round', 'aria-hidden': 'true' });
    s.appendChild(svgEl('circle', { cx: 12, cy: 12, r: 6.2, class: 'ring' }));
    s.appendChild(svgEl('circle', { cx: 12, cy: 12, r: 2.3, class: 'core' }));
    s.appendChild(svgEl('path', { d: 'M12 2.500v3.300M12 18.200v3.300M2.500 12h3.300M18.200 12h3.300', class: 'ring' }));
    return s;
  }
  function Control() {}
  Control.prototype.onAdd = function () {
    ui.btn = el('button', { type: 'button', class: 'gps-btn g-off' }, [iconTarget()]);
    ui.btn.addEventListener('click', cycle);
    this.box = el('div', { class: 'maplibregl-ctrl maplibregl-ctrl-group ctrl-gps' }, [ui.btn]);
    return this.box;
  };
  Control.prototype.onRemove = function () { if (this.box && this.box.parentNode) this.box.parentNode.removeChild(this.box); };

  function buildSettings() {
    var host = $('gps-box'); if (!host) return;
    var on = el('input', { type: 'checkbox', id: 'gps-on' }), trail = el('input', { type: 'checkbox', id: 'gps-trail' });
    var seg = el('div', { class: 'seg compact', role: 'group', 'aria-label': 'Quelle der Position', style: 'flex:1' }, [
      el('button', { type: 'button', 'data-src': 'device', text: 'Gerät' }), el('button', { type: 'button', 'data-src': 'serial', text: 'GPS-Empfänger' })]);
    var pick = el('button', { type: 'button', class: 'btn', id: 'gps-pick', text: 'Empfänger wählen …' });
    var st = el('p', { id: 'gps-state', class: 'small muted', style: 'margin:8px 0 0' }), hint = el('p', { class: 'small muted', style: 'margin:6px 0 0' });
    host.appendChild(el('div', { class: 'checks' }, [
      el('label', { class: 'check' }, [on, el('span', { text: 'Eigene Position dauernd anzeigen' })]),
      el('label', { class: 'check' }, [trail, el('span', { text: 'Spur der letzten 30 Minuten zeichnen' })])]));
    host.appendChild(el('div', { class: 'slider' }, [el('span', { text: 'Quelle' }), seg]));
    host.appendChild(el('div', { class: 'row', style: 'margin-top:8px' }, [pick]));
    host.appendChild(st); host.appendChild(hint);
    on.addEventListener('change', function () { if (on.checked) start(true); else stop(); });
    trail.addEventListener('change', function () { prefs.trail = trail.checked; if (!prefs.trail) S.trail = []; savePrefs(); render(); });
    seg.addEventListener('click', function (e) {
      var b = e.target.closest ? e.target.closest('button') : null; if (!b) return;
      prefs.source = b.getAttribute('data-src'); savePrefs(); S.fix = null; S.trail = []; S.baud = 0;
      if (prefs.on) start(false); else render();
    });
    pick.addEventListener('click', function () {
      closeSerial().then(function () {
        if (!serialOk()) return;
        root.navigator.serial.requestPort().then(function (port) { prefs.on = true; savePrefs(); S.baud = 0; runSerial(port); }).catch(function () { /* nichts gewählt */ });
      });
    });
    ui.box = { on: on, trail: trail, seg: seg, pick: pick, state: st, hint: hint };
  }

  function init(a) {
    app = a; map = a.map; R3 = root.AlpiRoute3D || null;
    if (R3) R3.style('gps', { fade: false });          // die eigene Position verblasst nie, auch nicht nahe der Kamera
    ui.ro = $('ro-gps'); ui.roText = $('ro-gps-text');
    buildSettings();
    if (app.artifact) { if (ui.ro) ui.ro.hidden = true; var host = $('gps-box'); if (host) host.hidden = true; return; }
    addLayers();
    map.on('styledata', function () { if (!map.getSource('gps')) { try { addLayers(); } catch (e) { /* Stil noch nicht bereit */ } } });
    ui.plane = planeNode();
    map.getContainer().appendChild(ui.plane);
    var arrow = svgEl('svg', { viewBox: '0 0 24 24', 'aria-hidden': 'true' });
    arrow.appendChild(svgEl('path', { d: 'M12 2l7.500 18.500L12 16l-7.500 4.500z' }));
    ui.edge = el('button', { type: 'button', class: 'gps-edge', hidden: '' }, [arrow, el('span')]);
    ui.edge.addEventListener('click', function (ev) { ev.stopPropagation(); setFollow('center'); });
    map.getContainer().appendChild(ui.edge);
    map.addControl(new Control(), 'top-right');
    map.on('render', place);
    // Wer die Karte selber verschiebt, löst sie von der Position. Zoomen und Drehen von Hand unterbricht das Mitlaufen nur kurz.
    map.on('dragstart', function (e) { if (S.follow !== 'off' && e && e.originalEvent) setFollow('off'); });
    ['zoomstart', 'rotatestart', 'pitchstart'].forEach(function (n) { map.on(n, function (e) { if (e && e.originalEvent) userBusy = true; }); });
    map.on('moveend', function (e) { if (!e || !e.gps) userBusy = false; });
    if (ui.ro) ui.ro.addEventListener('click', function () {
      if (!prefs.on || S.status === 'off' || S.status === 'denied' || S.status === 'error') { S.follow = 'center'; start(true); }
      else if (S.fix) setFollow('center');
    });
    L.on('unit', render); L.on('flying', function () { setTimeout(place, 0); });
    if (root.navigator.serial && root.navigator.serial.addEventListener) {
      root.navigator.serial.addEventListener('connect', function () { if (prefs.on && prefs.source === 'serial' && !serial) startSerial(false); });
    }
    document.addEventListener('visibilitychange', function () { if (!document.hidden && prefs.on && prefs.source === 'device' && watchId === null && S.status !== 'denied') startDevice(); });
    render();
    if (!prefs.on) return;
    // Beim Start: gleich loslegen. Ist der Standort noch nicht freigegeben, fragt der Browser einmal nach.
    if (prefs.source === 'serial') startSerial(false);
    else if (root.navigator.permissions && root.navigator.permissions.query) {
      root.navigator.permissions.query({ name: 'geolocation' }).then(function (p) {
        if (p.state === 'denied') setStatus('denied', 'Der Standort ist für diese Seite gesperrt. Er lässt sich in den Einstellungen des Browsers freigeben.'); else startDevice();
      }, startDevice);
    } else startDevice();
  }
  L.onApp(init);

  api.state = state; api.start = start; api.stop = stop; api.follow = setFollow; api.take = take;
  return api;
});
