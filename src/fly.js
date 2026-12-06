/* AlpiNav – Flugmodus (window.AlpiFly): virtuell über das 3D-Gelände fliegen, frei oder entlang einer Route.
 *
 * Kein Flugsimulator: das Flugzeug folgt einfachen Regeln (Kurve über die Querlage, Steigen und Sinken mit fester Rate),
 * damit man sich Täler, Pässe und markante Punkte in Ruhe einprägen kann. Im Flug wird das Gelände ohne Überhöhung
 * gezeigt, so wie es draussen aussieht. Die Kamera sitzt knapp hinter dem Flugzeug oder im Cockpit. */
(function () {
  'use strict';
  var L = window.AlpiLib, D = window.AlpiDem, V = window.AlpiVPath;
  var $ = L.$, el = L.el, svgEl = L.svgEl, clear = L.clear, int = L.int, dec = L.dec, clamp = L.clamp, store = L.store;
  var RAD = Math.PI / 180, M2FT = L.M2FT, KM2NM = L.KM2NM, KT = 0.514444, G = 9.80665, EARTH = 40075016.686;
  var AREA = [5.2, 45.3, 11.3, 48.3];                         // Fluggebiet: West, Süd, Ost, Nord
  var CHASE = { back: 60, up: 14, pitch: 82, roll: 0.35 }, COCKPIT = { pitch: 86 }, SPAN = 11;
  /* Querlage nach rechts dreht die Kamera im Uhrzeigersinn (positiver Rollwinkel in MapLibre): der Horizont steigt dann rechts an.
   * Von aussen neigt sich die Kamera nur zum Teil mit, den Rest zeigt das Flugzeugbild. */
  var PPD = 5.2, TAPE_W = 520;                                // Kursband: Bildpunkte pro Grad und Breite
  var MIN_AGL = 45, CEILING = 6100;                           // m
  var PATH_CLEAR = 165;                                       // m: so nahe darf das Gelände einer geplanten Flugbahn kommen, bevor der Autopilot darüber steigt (gut 500 ft)
  var HANDLERS = ['scrollZoom', 'boxZoom', 'dragRotate', 'dragPan', 'keyboard', 'doubleClickZoom', 'touchZoomRotate', 'touchPitch'];
  var WARPS = [1, 2, 4, 8];
  var THIN = ['route-glow', 'route-shadow', 'route-casing-pass', 'route-casing-gafor', 'route-line-pass', 'route-line-gafor', 'plan-casing', 'plan-line'], THIN_BY = 0.5;
  var app = null, map = null, S = null, raf = 0, keys = {}, ui = {};

  function num(v, lo, hi, fallback) { var n = Number(v); return v !== null && v !== '' && v !== undefined && isFinite(n) && n >= lo && n <= hi ? n : fallback; }
  var saved = store.get('fly', {}) || {};
  var prefs = { from: /^(map|airport|route)$/.test(saved.from) ? saved.from : 'map', airport: typeof saved.airport === 'string' ? saved.airport : 'LSZB',
    route: typeof saved.route === 'string' ? saved.route : 'plan', speed: num(saved.speed, 50, 300, 110), alt: num(saved.alt, 1000, 19500, 6500),
    view: saved.view === 'cockpit' ? 'cockpit' : 'chase' };
  function savePrefs() { store.set('fly', prefs); }

  /* ---------- Routen als Fluglinie ---------- */
  function nearOnLine(line, p, i0, i1) {          // nächster Punkt der Linie: Abstand d (km), Distanz km entlang der Linie, Teilstück i
    var kx = Math.cos(p[1] * RAD), best = { d: Infinity, km: 0, i: i0 };
    for (var i = i0; i <= i1; i++) {
      var a = line.pts[i], b = line.pts[i + 1];
      var ax = (a[0] - p[0]) * kx, ay = a[1] - p[1], dx = (b[0] - a[0]) * kx, dy = b[1] - a[1];
      var len2 = dx * dx + dy * dy, t = len2 ? clamp(-(ax * dx + ay * dy) / len2, 0, 1) : 0;
      var cx = ax + dx * t, cy = ay + dy * t, d = cx * cx + cy * cy;
      if (d < best.d) best = { d: d, km: line.cum[i] + (line.cum[i + 1] - line.cum[i]) * t, i: i };
    }
    best.d = Math.sqrt(best.d) * 111.2;
    return best;
  }
  function planRoute(r) {                         // Route aus dem Planer: gerade Strecken, geflogen wird die geplante Flugbahn mit ihren Höhenstufen
    var pts = r.wps.map(function (w) { return [w.lon, w.lat]; }), line = L.lineOf(pts);
    var path = V && r.vpath && r.vpath.x && r.vpath.x.length > 1 && Math.abs(r.vpath.len - line.len) < 0.05 ? r.vpath : null, z = path ? V.zones(path) : null;
    return { kind: 'plan', name: r.name, line: line, marks: r.wps.map(function (w, i) { return { name: w.id || w.name, km: line.cum[i] }; }),
      cruise: r.alt_ft / M2FT, clear: path ? PATH_CLEAR : 305, spd: r.tas, path: path, dep_km: z ? z.dep_km : 0, arr_km: z ? z.arr_km : line.len,
      up: path ? Math.max(10, path.climb_fpm * 0.00508 * 1.25) : 10, down: path ? Math.max(5.1, path.descent_fpm * 0.00508 * 1.25) : 5.1 };
  }
  /* Verlangter Abstand zum Gelände auf einer geplanten Flugbahn. Kurz nach dem Start und kurz vor der Landung ist die Bahn bewusst tief:
   * dort wächst der Abstand mit der Höhe über dem Platz. */
  function clearAt(route, km) {
    var p = route.path;
    if (p.start_m !== null && km < route.dep_km) return clamp((p.at(km) - p.start_m) * 0.5, MIN_AGL, route.clear);
    if (p.end_m !== null && km > route.arr_km) return clamp((p.at(km) - p.end_m) * 0.5, MIN_AGL, route.clear);
    return route.clear;
  }
  function nearField(route, km) { var p = route && route.path; return !!p && ((p.start_m !== null && km < route.dep_km) || (p.end_m !== null && km > route.arr_km)); }
  function gaforRoute(r) {                        // GAFOR- oder Passroute: dem Talverlauf nach, rund 1500 ft über dem Gelände
    var rl = app.routeLine(r), line = { pts: rl.pts, cum: rl.cum, len: rl.len };
    var marks = r.wps.map(function (w) { return { name: w[2], km: nearOnLine(line, w, 0, line.pts.length - 2).km }; }).sort(function (a, b) { return a.km - b.km; });
    return { kind: 'gafor', name: r.id + ' ' + r.name, line: line, marks: marks, cruise: 0, clear: 457, spd: null };
  }

  /* ---------- Bewegung ---------- */
  function terrain(lon, lat) { var h = D && D.ready() ? D.sampleNow(lon, lat) : null; return h !== null && isFinite(h) ? h : null; }
  function scanAhead() {       // Höhenkacheln voraus anfordern und das höchste Gelände auf den nächsten Kilometern der Route merken
    if (S.route) {
      var line = S.route.line, max = null, path = S.route.path, raise = 0;
      [0.3, 0.8, 1.4, 2, 2.8, 3.6, 4.5, 5.5].forEach(function (d) {
        if (S.km + d > line.len + 0.5) return;
        var at = Math.min(line.len, S.km + d), p = L.lineAt(line, at).p, h = terrain(p[0], p[1]);
        if (h === null) return;
        if (max === null || h > max) max = h;
        if (path) raise = Math.max(raise, h + clearAt(S.route, at) - path.at(at));          // so viel muss die Bahn angehoben werden, damit sie hier durchkommt
      });
      if (S.ground !== null) {
        if (max === null || S.ground > max) max = S.ground;
        if (path) raise = Math.max(raise, S.ground + clearAt(S.route, S.km) - path.at(S.km));
      }
      S.aheadMax = max; S.raise = raise;
    }
    [2, 5].forEach(function (km) { var q = L.destination([S.lon, S.lat], S.hdg, km); terrain(q[0], q[1]); });
  }
  function guide() {           // Autopilot: Kurs auf einen Punkt etwas weiter vorn auf der Route, Höhe mit Abstand zum Gelände
    var line = S.route.line, v = S.spd * KT;
    var look = clamp(v * 10 / 1000, 0.5, 2.5) + Math.min(S.off, 3);
    var target = L.lineAt(line, Math.min(line.len, S.km + look)).p, here = [S.lon, S.lat], path = S.route.path;
    if (path)                  // geplante Flugbahn: ihr folgen (sechs Sekunden vorausgeschaut, damit Steig- und Sinkflug ohne Rückstand beginnen), angehoben nur, wo das Gelände zu nahe kommt
      return { hdg: L.hav(here, target) > 0.05 ? L.bearing(here, target) : S.hdg, alt: path.at(Math.min(line.len, S.km + v * 6 / 1000)) + S.raise,
        raised: S.raise - (S.ground !== null ? Math.max(0, S.ground + MIN_AGL - path.at(S.km)) : 0) > 15 };          // am Boden des Platzes zählt der Mindestabstand nicht als Ausweichen
    var floor = S.aheadMax !== null ? S.aheadMax + S.route.clear : (S.ground !== null ? S.ground + S.route.clear : null);
    return { hdg: L.hav(here, target) > 0.05 ? L.bearing(here, target) : S.hdg, alt: Math.max(S.route.cruise, floor === null ? 0 : floor),
      raised: S.route.cruise > 0 && floor !== null && floor > S.route.cruise + 15 };
  }
  function track(full) {       // wo auf der Route sind wir?
    var line = S.route.line, n = line.pts.length - 2;
    var near = full ? nearOnLine(line, [S.lon, S.lat], 0, n) : nearOnLine(line, [S.lon, S.lat], Math.max(0, S.seg - 3), Math.min(n, S.seg + 40));
    S.seg = near.i; S.km = near.km; S.off = near.d;
    if (!S.done && S.km >= line.len - 0.12) { S.done = true; shade('end'); }
  }
  function step(dt) {
    var v = S.spd * KT, g = terrain(S.lon, S.lat);
    if (g !== null) S.ground = g;
    S.scan -= dt;
    if (S.scan <= 0) { S.scan = 0.3; scanAhead(); }
    var bankT, vsT;
    if (S.ap && S.route) {
      var gd = guide();
      bankT = clamp(L.angDiff(gd.hdg, S.hdg) * 1.3, -30, 30);
      vsT = clamp((gd.alt - S.alt) / 6, -(S.route.down || 5.1), S.route.up || 10);
      S.raised = gd.raised;
    } else {
      bankT = ((keys.right ? 1 : 0) - (keys.left ? 1 : 0)) * 30;
      vsT = keys.climb ? 7.6 : keys.sink ? -9 : 0;
      S.raised = false;
    }
    S.bank += clamp(bankT - S.bank, -45 * dt, 45 * dt);
    S.vs += clamp(vsT - S.vs, -5 * dt, 5 * dt);
    S.hdg = L.wrap360(S.hdg + G * Math.tan(S.bank * RAD) / v / RAD * dt);
    S.alt = clamp(S.alt + S.vs * dt, 0, CEILING);
    var p = L.destination([S.lon, S.lat], S.hdg, v * dt / 1000);
    S.lon = p[0]; S.lat = p[1]; S.flown += v * dt / 1000;
    if (S.ground !== null && S.alt < S.ground + MIN_AGL) { S.alt = S.ground + MIN_AGL; if (S.vs < 0) S.vs = 0; }     // nie ins Gelände
    if (S.lon < AREA[0] || S.lon > AREA[2] || S.lat < AREA[1] || S.lat > AREA[3]) { shade('edge'); return; }
    if (S.route) track(false);
  }
  function advance(seconds) {          // in kleinen Schritten, damit auch der Zeitraffer ruhig fliegt
    var left = seconds;
    while (left > 1e-6 && S && !S.paused && !S.shade) { var dt = Math.min(left, 0.08); step(dt); left -= dt; }
  }

  /* ---------- Kamera ---------- */
  function fovFor() {                  // Blickwinkel: 50° in der Höhe, im Hochformat mehr, damit das Bild seitlich nicht zu eng wird
    var c = map.getContainer(), W = c.clientWidth || 800, H = c.clientHeight || 600;
    return clamp(2 * Math.atan(Math.tan(20 * RAD) * H / W) / RAD, 50, 72);
  }
  function placeCamera() {
    var chase = S.view === 'chase', pitch = chase ? CHASE.pitch : COCKPIT.pitch;
    var cam = [S.lon, S.lat], camAlt = S.alt;
    if (chase) {
      cam = L.destination(cam, S.hdg + 180, CHASE.back / 1000); camAlt = S.alt + CHASE.up;
      var gc = terrain(cam[0], cam[1]);
      if (gc !== null && camAlt < gc + 12) camAlt = gc + 12;
    }
    var P = pitch * RAD, cosP = Math.cos(P), H = map.getContainer().clientHeight || 600;
    var c2c = H / 2 / Math.tan(S.fov * RAD / 2), scale = EARTH / 512;
    var dMin = c2c * scale * Math.cos(S.lat * RAD) / Math.pow(2, map.getMaxZoom() - 0.1);
    var ground = S.ground === null ? camAlt - 600 : S.ground;
    var dist = Math.max(dMin, clamp((camAlt - ground) / cosP, 1500, 12000));          // Blickpunkt dort, wo die Blickachse etwa den Boden trifft
    var center = L.destination(cam, S.hdg, dist * Math.sin(P) / 1000);
    var zoom = Math.log(c2c * scale * Math.cos(center[1] * RAD) / dist) / Math.LN2;
    map.jumpTo({ center: center, elevation: camAlt - dist * cosP, zoom: zoom, bearing: S.hdg, pitch: pitch, roll: S.bank * (chase ? CHASE.roll : 1) });
    posePlane();
  }
  function posePlane() {               // von aussen: das Flugzeug neigt sich in die Kurve. Im Cockpit: die Marke bleibt auf dem Horizont
    if (!ui.plane) return;
    var t;
    if (S.view === 'chase') t = 'rotate(' + (S.bank * (1 - CHASE.roll)).toFixed(1) + 'deg)';
    else { var r = S.bank * RAD, h = ui.horizon || 0; t = 'translate(' + (-h * Math.sin(r)).toFixed(1) + 'px,' + (h - h * Math.cos(r)).toFixed(1) + 'px)'; }
    if (t !== ui.planeT) { ui.planeT = t; ui.plane.style.transform = t; }
  }
  function layoutPlane() {             // Grösse und Lage des Flugzeugs im Bild aus der Kamerageometrie
    if (!ui.plane) return;
    var H = map.getContainer().clientHeight || 600, c2c = H / 2 / Math.tan(S.fov * RAD / 2);
    var chase = S.view === 'chase';
    ui.plane.classList.toggle('cockpit', !chase);
    if (chase) {
      var dist = Math.sqrt(CHASE.back * CHASE.back + CHASE.up * CHASE.up), w = Math.round(c2c * SPAN / dist);
      var below = Math.atan(CHASE.up / CHASE.back) - (90 - CHASE.pitch) * RAD;
      ui.plane.style.width = w + 'px'; ui.plane.style.height = Math.round(w * 70 / 190) + 'px';
      ui.plane.style.marginLeft = (-w / 2) + 'px'; ui.plane.style.marginTop = Math.round(-w * 70 / 190 * 0.5) + 'px';
      ui.plane.style.top = Math.round(H / 2 + c2c * Math.tan(below)) + 'px';
    } else {
      // Die Marke liegt auf der Höhe des eigenen Auges: was im Bild darüber aufragt, ist höher als das Flugzeug
      ui.horizon = c2c * Math.tan((90 - COCKPIT.pitch) * RAD);
      ui.plane.style.width = '150px'; ui.plane.style.height = '30px'; ui.plane.style.marginLeft = '-75px'; ui.plane.style.marginTop = '-15px';
      ui.plane.style.top = Math.round(H / 2 - ui.horizon) + 'px';
    }
    ui.planeT = null; posePlane();
  }
  /* Routenlinien im Flug schmaler zeichnen: aus der Nähe und flach gesehen würden sie sonst zu breiten Bändern */
  function scaled(v, k) {
    if (typeof v === 'number') return v * k;
    if (Array.isArray(v) && v[0] === 'interpolate') return v.map(function (x, i) { return i >= 4 && i % 2 === 0 ? (typeof x === 'number' ? x * k : ['*', k, x]) : x; });
    return Array.isArray(v) ? ['*', k, v] : v;
  }
  function thinLines(keep) {
    keep.paint = []; keep.hidden = [];
    ['plan-labels'].forEach(function (id) {          // Beschriftung entlang der Kurslinie: von so flach gesehen nicht lesbar
      try { if (map.getLayer(id) && map.getLayoutProperty(id, 'visibility') !== 'none') { map.setLayoutProperty(id, 'visibility', 'none'); keep.hidden.push(id); } } catch (e) { /* bleibt sichtbar */ }
    });
    THIN.forEach(function (id) {
      if (!map.getLayer(id)) return;
      ['line-width', 'line-offset'].forEach(function (prop) {
        try {
          var v = map.getPaintProperty(id, prop);
          if (v === undefined || v === null) return;
          map.setPaintProperty(id, prop, scaled(v, THIN_BY)); keep.paint.push([id, prop, v]);
        } catch (e) { /* Linie bleibt, wie sie ist */ }
      });
    });
  }
  function restoreLines(keep) {
    (keep.paint || []).forEach(function (x) { try { if (map.getLayer(x[0])) map.setPaintProperty(x[0], x[1], x[2]); } catch (e) { /* Ebene gibt es nicht mehr */ } });
    (keep.hidden || []).forEach(function (id) { try { if (map.getLayer(id)) map.setLayoutProperty(id, 'visibility', 'visible'); } catch (e) { /* Ebene gibt es nicht mehr */ } });
  }

  /* ---------- Anzeige ---------- */
  function planeSvg(cockpit) {
    var s = svgEl('svg', { viewBox: cockpit ? '0 0 150 30' : '0 0 190 70', 'aria-hidden': 'true' });
    var add = function (tag, a) { var n = svgEl(tag, a); s.appendChild(n); return n; };
    if (cockpit) {             // Flugzeugsymbol wie im künstlichen Horizont
      add('path', { d: 'M4 15h44l8 8M146 15h-44l-8 8', fill: 'none', stroke: '#17242e', 'stroke-width': 7, 'stroke-linecap': 'round', 'stroke-linejoin': 'round' });
      add('path', { d: 'M4 15h44l8 8M146 15h-44l-8 8', fill: 'none', stroke: '#ffd23c', 'stroke-width': 3.5, 'stroke-linecap': 'round', 'stroke-linejoin': 'round' });
      add('circle', { cx: 75, cy: 15, r: 4, fill: '#ffd23c', stroke: '#17242e', 'stroke-width': 1.6 });
      return s;
    }
    var ink = '#17242e';         // Hochdecker von hinten
    add('path', { d: 'M82 50l-9 13M108 50l9 13', fill: 'none', stroke: ink, 'stroke-width': 3, 'stroke-linecap': 'round' });
    add('ellipse', { cx: 72, cy: 64, rx: 4, ry: 5, fill: ink }); add('ellipse', { cx: 118, cy: 64, rx: 4, ry: 5, fill: ink });
    add('path', { d: 'M86 34 62 27M104 34l24-7', fill: 'none', stroke: ink, 'stroke-width': 2 });
    add('rect', { x: 3, y: 22, width: 184, height: 7, rx: 3.5, fill: '#f4f1e8', stroke: ink, 'stroke-width': 1.6 });
    add('rect', { x: 3, y: 22, width: 16, height: 7, rx: 3.5, fill: '#d9182b', stroke: ink, 'stroke-width': 1.6 });
    add('rect', { x: 171, y: 22, width: 16, height: 7, rx: 3.5, fill: '#d9182b', stroke: ink, 'stroke-width': 1.6 });
    add('path', { d: 'M95 22c9 0 14 6 14 15s-5 16-14 16-14-7-14-16 5-15 14-15z', fill: '#f4f1e8', stroke: ink, 'stroke-width': 1.6 });
    add('rect', { x: 66, y: 30, width: 58, height: 4.5, rx: 2.2, fill: '#f4f1e8', stroke: ink, 'stroke-width': 1.4 });
    add('path', { d: 'M92.500 31 94 4h2l1.500 27z', fill: '#d9182b', stroke: ink, 'stroke-width': 1.4, 'stroke-linejoin': 'round' });
    return s;
  }
  function tapeLabel(d) { var v = ((d % 360) + 360) % 360; return v === 0 ? 'N' : v === 90 ? 'E' : v === 180 ? 'S' : v === 270 ? 'W' : L.pad2(v / 10); }
  function buildHud() {
    var hud = $('hud'); clear(hud); hud.hidden = false; ui = {};
    // Kursband
    var svg = svgEl('svg', { viewBox: '0 0 ' + TAPE_W + ' 46', preserveAspectRatio: 'xMidYMid slice', role: 'img', 'aria-label': 'Kurs' });
    ui.strip = svgEl('g', {});
    for (var d = -60; d <= 420; d += 5) {
      var x = d * PPD, major = d % 10 === 0;
      ui.strip.appendChild(svgEl('line', { class: 'tick', x1: x, x2: x, y1: 0, y2: major ? 11 : 6 }));
      if (d % 30 === 0) { var t = svgEl('text', { x: x, y: 26 }); t.textContent = tapeLabel(d); ui.strip.appendChild(t); }
    }
    svg.appendChild(ui.strip);
    ui.bug = svgEl('path', { class: 'bug', d: 'M-7 0h14l-7 10z' }); svg.appendChild(ui.bug);
    svg.appendChild(svgEl('rect', { x: TAPE_W / 2 - 31, y: 27, width: 62, height: 19, rx: 4, fill: '#0a1015', stroke: '#f1ecdf', 'stroke-width': 1.2 }));
    ui.hdg = svgEl('text', { x: TAPE_W / 2, y: 41.5, style: 'font-size:14.5px;font-weight:700' }); svg.appendChild(ui.hdg);
    svg.appendChild(svgEl('path', { class: 'idx', d: 'M' + (TAPE_W / 2 - 6) + ' 0h12l-6 9z' }));
    hud.appendChild(el('div', { class: 'hud-tape' }, [svg]));
    // Geschwindigkeit und Höhe
    ui.spd = el('b'); ui.spdSub = el('span', { class: 'sub' }); ui.warp = el('span', { class: 'sub' });
    hud.appendChild(el('div', { class: 'hud-box hud-spd' }, [el('span', { class: 'k', text: 'FAHRT' }), ui.spd, ui.spdSub, ui.warp]));
    ui.alt = el('b'); ui.altSub = el('span', { class: 'sub' }); ui.agl = el('span', { class: 'sub' });
    hud.appendChild(el('div', { class: 'hud-box hud-alt' }, [el('span', { class: 'k', text: 'HÖHE' }), ui.alt, ui.altSub, ui.agl]));
    ui.alert = el('div', { class: 'hud-alert', role: 'status', hidden: '' }); hud.appendChild(ui.alert);
    ui.plane = el('div', { class: 'hud-plane' }); hud.appendChild(ui.plane);
    // Hinweise: nächster Wegpunkt und markante Punkte ringsum
    ui.next = el('div', { class: 'next' }); ui.cues = el('div', { class: 'cues' });
    ui.info = el('div', { class: 'hud-info' }, [ui.next, ui.cues]); hud.appendChild(ui.info);
    // Steuerflächen für den Touchscreen
    var pad = function (icon, key, label, rot) {
      var b = el('button', { type: 'button', 'aria-label': label, title: label }, [L.icon(icon)]);
      if (rot) b.firstChild.style.transform = 'rotate(' + rot + 'deg)';
      var set = function (on) { return function (ev) { ev.preventDefault(); keys[key] = on; b.classList.toggle('on', on); if (on) manual(); }; };
      b.addEventListener('pointerdown', set(true)); b.addEventListener('pointerup', set(false)); b.addEventListener('pointerleave', set(false)); b.addEventListener('pointercancel', set(false));
      b.addEventListener('contextmenu', function (ev) { ev.preventDefault(); });
      return b;
    };
    hud.appendChild(el('div', { class: 'hud-pad left' }, [pad('left', 'left', 'Kurve links'), pad('left', 'right', 'Kurve rechts', 180)]));
    hud.appendChild(el('div', { class: 'hud-pad right' }, [pad('down', 'sink', 'Sinken'), pad('up', 'climb', 'Steigen')]));
    // Leiste
    var btn = function (id, kids, title, fn, cls) { var b = el('button', { type: 'button', id: id, title: title, 'aria-label': title, class: cls || null, onclick: function () { fn(); b.blur(); } }, kids); return b; };
    ui.pause = btn('hud-pause', [L.icon('pause')], 'Pause (Leertaste)', togglePause);
    ui.viewBtn = btn('hud-view', 'Blick', 'Blick wechseln (C)', toggleView);
    ui.apBtn = btn('hud-ap', 'Autopilot', 'Autopilot auf der Route (A)', function () { setAp(!S.ap); });
    ui.warpBtn = btn('hud-warp', '1×', 'Zeitraffer (T)', cycleWarp);
    hud.appendChild(el('div', { class: 'hud-bar' }, [ui.pause, ui.viewBtn, ui.apBtn,
      btn('hud-slow', '−', 'Langsamer (−)', function () { speed(-10); }), btn('hud-fast', '+', 'Schneller (+)', function () { speed(10); }), ui.warpBtn,
      btn('hud-exit', 'Beenden', 'Flug beenden (Esc)', function () { end(); }, 'exit')]));
    refreshControls();
  }
  function refreshControls() {
    if (!S || !ui.plane) return;
    clear(ui.plane); ui.plane.appendChild(planeSvg(S.view !== 'chase')); layoutPlane();
    clear(ui.pause); ui.pause.appendChild(L.icon(S.paused ? 'play' : 'pause')); ui.pause.setAttribute('aria-pressed', String(S.paused));
    ui.viewBtn.textContent = S.view === 'chase' ? 'Cockpit' : 'Aussen';
    ui.apBtn.hidden = !S.route; ui.apBtn.setAttribute('aria-pressed', String(S.ap));
    ui.warpBtn.textContent = S.warp + '×'; ui.warpBtn.setAttribute('aria-pressed', String(S.warp > 1));
  }
  function setText(node, text) { if (node.textContent !== text) node.textContent = text; }
  var KIND = { place: 'Ort', pass: 'Pass', peak: 'Gipfel', airport: 'Flugplatz' };
  function lookAround() {        // markante Punkte links, voraus und rechts: was man jetzt draussen sehen müsste
    var here = [S.lon, S.lat], d = app.data, slot = { l: null, a: null, r: null }, near = null, nd = 3.5;
    var take = function (name, kind, lon, lat, elev) {
      var km = L.hav(here, [lon, lat]); if (km > 40) return;
      if (km < nd) { nd = km; near = { name: name, kind: kind }; }
      if (km < 2.5) return;
      var rel = L.angDiff(L.bearing(here, [lon, lat]), S.hdg), key = Math.abs(rel) <= 25 ? 'a' : (rel < -25 && rel >= -115) ? 'l' : (rel > 25 && rel <= 115) ? 'r' : null;
      if (!key || (key !== 'a' && km > 22)) return;
      if (!slot[key] || km < slot[key].km) slot[key] = { name: name, kind: kind, km: km, elev: elev };
    };
    d.places.forEach(function (p) { if (p.rank <= 2) take(p.name, 'place', p.lon, p.lat, p.elev_m); });
    d.passes.forEach(function (p) { take(p.name, 'pass', p.lon, p.lat, p.elev_m); });
    d.peaks.forEach(function (p) { take(p.name, 'peak', p.lon, p.lat, p.elev_m); });
    d.airports.forEach(function (a) { take(a.icao + ' ' + a.name, 'airport', a.lon, a.lat, a.elev_ft / M2FT); });
    S.cues = { l: slot.l, a: slot.a, r: slot.r, near: near };
  }
  function nmText(km) { var nm = km * KM2NM; return dec(nm, nm < 9.95 ? 1 : 0) + ' NM'; }
  function cueText(c) { return c.name + ' ' + nmText(c.km); }
  function drawHud(now) {
    ui.strip.setAttribute('transform', 'translate(' + (TAPE_W / 2 - S.hdg * PPD).toFixed(1) + ' 0)');
    setText(ui.hdg, L.pad3(Math.round(S.hdg) % 360 || 360) + '°');
    var here = [S.lon, S.lat], next = null;
    if (S.route) { for (var i = 0; i < S.route.marks.length; i++) if (S.route.marks[i].km > S.km + 0.15) { next = S.route.marks[i]; break; } }
    if (next) {
      var np = L.lineAt(S.route.line, next.km).p, rel = L.angDiff(L.bearing(here, np), S.hdg);
      ui.bug.style.display = ''; ui.bug.setAttribute('transform', 'translate(' + (TAPE_W / 2 + clamp(rel, -48, 48) * PPD).toFixed(1) + ' 0)');
    } else ui.bug.style.display = 'none';
    setText(ui.spd, String(Math.round(S.spd))); if (!ui.spd.unit) { ui.spd.unit = true; }
    setText(ui.spdSub, 'kt · ' + Math.round(S.spd * 1.852) + ' km/h');
    setText(ui.warp, S.warp > 1 ? 'Zeitraffer ' + S.warp + '×' : '');
    setText(ui.alt, int(Math.round(S.alt * M2FT / 10) * 10));
    var fpm = Math.round(S.vs * M2FT * 60 / 50) * 50;
    setText(ui.altSub, 'ft · ' + int(S.alt) + ' m' + (Math.abs(fpm) >= 100 ? (fpm > 0 ? ' ↑' : ' ↓') : ''));
    var agl = S.ground === null ? null : (S.alt - S.ground) * M2FT;
    setText(ui.agl, agl === null ? 'Grund unbekannt' : int(Math.round(agl / 10) * 10) + ' ft über Grund');
    ui.agl.className = 'sub' + (agl !== null && agl < 500 ? ' bad' : agl !== null && agl < 1000 ? ' warn' : '');
    // Warnung
    var alert = '', cls = '';
    if (S.paused) { alert = 'PAUSE'; cls = 'warn'; }
    else if (S.ap && nearField(S.route, S.km)) alert = '';          // nach dem Start und vor der Landung auf der geplanten Bahn ist die Nähe zum Boden gewollt
    else if (agl !== null && agl < 500) alert = 'GELÄNDE';
    else if (agl !== null && agl < 1000 && S.vs < -0.5) { alert = 'TIEF'; cls = 'warn'; }
    ui.alert.hidden = !alert; setText(ui.alert, alert); ui.alert.className = 'hud-alert' + (cls ? ' ' + cls : '');
    // Hinweise
    if (!S.lookAt || now - S.lookAt > 800) { S.lookAt = now; lookAround(); }
    var line = '';
    if (S.note && now < S.noteUntil) line = S.note;
    else if (next) {
      var km = next.km - S.km, min = km * KM2NM / S.spd * 60;
      line = '→ ' + next.name + ' · ' + nmText(km) + ' · ' + L.hm(min) + (S.ap ? (S.raised ? ' · Autopilot steigt wegen des Geländes' : '') : ' · von Hand, ' + dec(S.off * KM2NM, 1) + ' NM neben der Route');
    } else if (S.cues && S.cues.near) line = 'Bei ' + S.cues.near.name;
    else line = S.route ? S.route.name : 'Freier Flug';
    setText(ui.next, line);
    var c = S.cues || {}, parts = [c.l ? '◀ ' + cueText(c.l) : '', c.a ? '▲ ' + cueText(c.a) : '', c.r ? cueText(c.r) + ' ▶' : ''];
    for (var k = 0; k < 3; k++) {
      var node = ui.cues.children[k] || ui.cues.appendChild(el('span', { class: k === 1 ? 'ahead' : null }));
      setText(node, parts[k]);
    }
  }
  function note(text, ms) { if (!S) return; S.note = text; S.noteUntil = performance.now() + (ms || 4500); }

  /* ---------- Bedienung im Flug ---------- */
  function manual() { if (S && S.ap && (keys.left || keys.right || keys.sink || keys.climb)) setAp(false); }
  function setAp(on) {
    if (!S || !S.route) return;
    S.ap = !!on;
    if (S.ap) { track(true); note('Autopilot ein: zurück auf die Route.'); } else note('Autopilot aus: du steuerst selbst. Der Knopf «Autopilot» schaltet ihn wieder ein.', 6000);
    refreshControls();
  }
  function togglePause() { if (!S || S.shade) return; S.paused = !S.paused; refreshControls(); }
  function toggleView() { if (!S) return; S.view = S.view === 'chase' ? 'cockpit' : 'chase'; S.dirty = true; prefs.view = S.view; savePrefs(); syncPanel(); refreshControls(); }
  function cycleWarp() { if (!S) return; S.warp = WARPS[(WARPS.indexOf(S.warp) + 1) % WARPS.length]; refreshControls(); }
  function speed(delta) { if (!S) return; S.spd = clamp(Math.round((S.spd + delta) / 5) * 5, 50, 300); }
  function onKey(ev, down) {
    if (!S || ev.ctrlKey || ev.metaKey || ev.altKey) return;
    var k = ev.key, used = true;
    if (S.shade) { if (down && k === 'Escape') { ev.preventDefault(); end(); } return; }
    if (k === 'ArrowLeft') keys.left = down;
    else if (k === 'ArrowRight') keys.right = down;
    else if (k === 'ArrowUp') keys.sink = down;             // wie am Steuerknüppel: drücken heisst sinken
    else if (k === 'ArrowDown') keys.climb = down;
    else if (!down) used = false;
    else if (k === '+' || k === '=') speed(5);
    else if (k === '-' || k === '_') speed(-5);
    else if (k === ' ' || k === 'Spacebar') { if (!ev.repeat) togglePause(); }
    else if (k === 'c' || k === 'C') { if (!ev.repeat) toggleView(); }
    else if (k === 'a' || k === 'A') { if (!ev.repeat) setAp(!S.ap); }
    else if (k === 't' || k === 'T') { if (!ev.repeat) cycleWarp(); }
    else if (k === 'Escape') end();
    else used = false;
    if (used) { ev.preventDefault(); ev.stopPropagation(); }
    if (down) manual();
  }
  var keyDown = function (ev) { onKey(ev, true); }, keyUp = function (ev) { onKey(ev, false); };
  var onBlur = function () { keys = {}; };
  /* Bildschirm wach halten, solange geflogen wird (der Autopilot braucht keine Eingaben, das Gerät würde sonst abdunkeln) */
  var wake = null;
  function holdScreen(on) {
    try {
      if (!on) { if (wake) { var w0 = wake; wake = null; w0.release().then(null, function () { /* schon frei */ }); } return; }
      if (wake || !navigator.wakeLock || !navigator.wakeLock.request || document.visibilityState !== 'visible') return;
      navigator.wakeLock.request('screen').then(function (w) { if (S && !wake) wake = w; else w.release().then(null, function () { /* egal */ }); }, function () { /* nicht erlaubt: dann eben ohne */ });
    } catch (e) { wake = null; }
  }
  var onVisible = function () { if (S && document.visibilityState === 'visible') { wake = null; holdScreen(true); } };
  var onResize = function () { if (S) { S.fov = fovFor(); map.setVerticalFieldOfView(S.fov); layoutPlane(); S.dirty = true; } };

  function shade(kind) {
    if (!S || S.shade) return;
    S.shade = kind; keys = {};
    var box = el('div'), row = el('div', { class: 'row' });
    var b = function (text, fn, primary) { var x = el('button', { class: 'btn' + (primary ? ' primary' : ''), type: 'button', text: text, onclick: fn }); row.appendChild(x); return x; };
    var close = function () { if (ui.shade) { ui.shade.remove(); ui.shade = null; } S.shade = null; S.last = 0; S.dirty = true; };
    var first;
    if (kind === 'end') {
      var last = S.route.marks[S.route.marks.length - 1];
      box.appendChild(el('h2', { text: 'Ziel erreicht' }));
      box.appendChild(el('p', { text: (last ? last.name + ': ' : '') + 'Route «' + S.route.name + '», ' + dec(S.route.line.len * KM2NM, 0) + ' NM.' }));
      first = b('Nochmals abfliegen', function () { var r = S.route; close(); launchRoute(r); }, true);
      b('Frei weiterfliegen', function () { close(); S.route = null; S.ap = false; refreshControls(); });
    } else {
      box.appendChild(el('h2', { text: 'Rand der Karte' }));
      box.appendChild(el('p', { text: 'Hier endet das Fluggebiet von AlpiNav.' }));
      first = b('Umkehren', function () { close(); S.hdg = L.wrap360(S.hdg + 180); S.bank = 0; S.lon = clamp(S.lon, AREA[0] + 0.01, AREA[2] - 0.01); S.lat = clamp(S.lat, AREA[1] + 0.01, AREA[3] - 0.01); if (S.ap) setAp(false); }, true);
    }
    b('Flug beenden', function () { end(); });
    box.appendChild(row);
    ui.shade = el('div', { class: 'hud-shade', role: 'dialog', 'aria-modal': 'true', 'aria-label': kind === 'end' ? 'Ziel erreicht' : 'Rand der Karte' }, [box]);
    $('hud').appendChild(ui.shade);
    try { first.focus(); } catch (e) { /* ohne Fokus */ }
  }

  /* ---------- Start und Ende ---------- */
  function frame(now) {
    if (!S) return;
    raf = requestAnimationFrame(frame);
    var dt = S.last ? Math.min(0.1, (now - S.last) / 1000) : 0; S.last = now;
    var moving = !S.paused && !S.shade && dt > 0;
    if (moving) advance(dt * S.warp);
    if (!S) return;
    if (moving || S.dirty) { S.dirty = false; placeCamera(); }          // in der Pause steht die Kamera still: die Karte kann zur Ruhe kommen
    if (now - S.hudAt > 90) { S.hudAt = now; drawHud(now); }
  }
  function begin(o) {
    if (S) end(true);
    var keep = { center: map.getCenter(), zoom: map.getZoom(), pitch: map.getPitch(), bearing: map.getBearing(), maxPitch: map.getMaxPitch(), fov: map.getVerticalFieldOfView(), handlers: {}, hash: null };
    S = { lon: o.lon, lat: o.lat, alt: clamp(o.alt, 0, CEILING), hdg: L.wrap360(o.hdg || 0), spd: clamp(Math.round(o.spd || prefs.speed), 50, 300), vs: 0, bank: 0,
      ground: o.ground === undefined ? null : o.ground, view: prefs.view, warp: 1, paused: false, ap: !!o.route, route: o.route || null, km: 0, seg: 0, off: 0, done: false,
      flown: 0, scan: 0, aheadMax: null, raise: 0, raised: false, cues: null, lookAt: 0, note: '', noteUntil: 0, shade: null, last: 0, hudAt: 0, dirty: false, fov: 50, keep: keep };
    keys = {};
    app.closePopup();
    if (document.activeElement && document.activeElement.blur) document.activeElement.blur();
    document.body.classList.add('flying');
    HANDLERS.forEach(function (h) { if (map[h] && map[h].isEnabled) { keep.handlers[h] = map[h].isEnabled(); map[h].disable(); } });
    // Die Adresszeile soll im Flug nicht laufend umgeschrieben werden: die Karte meldet ihre Lage solange nicht weiter
    try { var hs = map._hash; if (hs && typeof hs._updateHash === 'function') { map.off('moveend', hs._updateHash); keep.hash = hs; } } catch (e) { keep.hash = null; }
    map.stop();
    map.setCenterClampedToGround(false);
    map.setMaxPitch(89);
    S.fov = fovFor();
    map.setVerticalFieldOfView(S.fov);
    if (app.dem()) map.setTerrain({ source: 'dem', exaggeration: 1 });
    map.setPadding({ top: 0, right: 0, bottom: 0, left: 0 });
    thinLines(keep);
    buildHud();
    window.addEventListener('keydown', keyDown, true); window.addEventListener('keyup', keyUp, true);
    window.addEventListener('blur', onBlur); window.addEventListener('resize', onResize);
    document.addEventListener('visibilitychange', onVisible); holdScreen(true);
    var touch = !!(window.matchMedia && window.matchMedia('(hover: none), (pointer: coarse)').matches);
    if (S.route) { track(true); note('Autopilot fliegt die Route «' + S.route.name + '». ' + (touch ? 'Die runden Flächen unten' : 'Die Pfeiltasten') + ' übernehmen die Steuerung.', 7000); }
    else note(touch ? 'Die runden Flächen unten steuern das Flugzeug.' : 'Pfeiltasten steuern, Leertaste hält an, Esc beendet den Flug.', 7000);
    L.emit('flying', true);
    placeCamera(); drawHud(performance.now());
    raf = requestAnimationFrame(frame);
  }
  function end(silent) {
    if (!S) return;
    var s = S, k = s.keep; S = null;
    cancelAnimationFrame(raf); raf = 0; keys = {};
    window.removeEventListener('keydown', keyDown, true); window.removeEventListener('keyup', keyUp, true);
    window.removeEventListener('blur', onBlur); window.removeEventListener('resize', onResize);
    document.removeEventListener('visibilitychange', onVisible); holdScreen(false);
    var hud = $('hud'); clear(hud); hud.hidden = true; ui = {};
    document.body.classList.remove('flying');
    map.stop();
    if (app.dem()) map.setTerrain({ source: 'dem', exaggeration: app.settings.exag });
    restoreLines(k);
    map.setVerticalFieldOfView(k.fov);
    map.setCenterClampedToGround(true);
    // zurück in die gewohnte Kartenansicht, mit Blick auf die Stelle, an der der Flug endete
    map.jumpTo({ center: [s.lon, s.lat], zoom: clamp(k.zoom, 10.5, 12.5), pitch: Math.min(60, k.maxPitch), bearing: s.hdg, roll: 0, padding: app.panelPadding() });
    map.setMaxPitch(k.maxPitch);
    HANDLERS.forEach(function (h) { if (k.handlers[h] && map[h]) map[h].enable(); });
    if (k.hash) { try { map.on('moveend', k.hash._updateHash); k.hash._updateHash(); } catch (e) { /* ohne Adresszeile */ } }
    L.emit('flying', false);
    if (!silent) say('', 'Flug beendet nach ' + dec(s.flown * KM2NM, 1) + ' NM.');
  }

  /* Start vorbereiten: Geländehöhe am Startpunkt holen, damit das Flugzeug nicht im Berg beginnt */
  var launching = 0;
  function launch(o) {
    var my = ++launching;
    say('', 'Flug wird vorbereitet …');
    var ready = D && D.ready() ? Promise.race([D.sample(o.lon, o.lat), new Promise(function (res) { setTimeout(function () { res(null); }, 5000); })]) : Promise.resolve(null);
    return ready.then(function (g) {
      if (my !== launching) return false;
      if (g === null || !isFinite(g)) g = app.terrainAt({ lng: o.lon, lat: o.lat });
      var ground = (g === null || !isFinite(g)) ? undefined : g, raised = false;
      if (ground !== undefined && o.alt < ground + (o.minAgl || 300)) { o.alt = ground + (o.minAgl || 300); raised = !o.route; }
      o.ground = ground;
      say('', '');
      begin(o);
      if (raised) note('Das Gelände ist hier höher: Start auf ' + int(Math.round(o.alt * M2FT / 100) * 100) + ' ft.', 6000);
      return true;
    });
  }
  function launchRoute(route) {
    var line = route.line;
    if (!line || line.pts.length < 2 || line.len < 0.5) { say('warn', 'Die Route ist zu kurz zum Abfliegen.'); return Promise.resolve(false); }
    var p0 = line.pts[0], p1 = L.lineAt(line, Math.min(line.len, 0.4)).p;
    return launch({ lon: p0[0], lat: p0[1], alt: route.path ? route.path.at(0) : route.cruise || 0, minAgl: route.path ? clearAt(route, 0) : route.clear,
      hdg: L.bearing(p0, p1), spd: route.spd || prefs.speed, route: route });
  }
  function startFromPanel() {
    if (prefs.from === 'route') {
      if (prefs.route === 'plan') {
        var P = window.AlpiPlan;
        if (!P || P.get().wps.length < 2) { say('warn', 'Der Routenplaner hat noch keine Route mit Start und Ziel.'); return; }
        launchRoute(planRoute(P.route())); return;
      }
      var r = app.routeById[prefs.route];
      if (!r) { say('warn', 'Bitte eine Route wählen.'); return; }
      launchRoute(gaforRoute(r)); return;
    }
    if (prefs.from === 'airport') {
      var a = app.data.airports.filter(function (x) { return x.icao === prefs.airport; })[0] || app.data.airports[0];
      launch({ lon: a.lon, lat: a.lat, alt: a.elev_ft / M2FT + 457, hdg: a.rwy && a.rwy.hdg !== null && a.rwy.hdg !== undefined ? a.rwy.hdg : 0 }); return;
    }
    var c = map.getCenter();
    launch({ lon: clamp(c.lng, AREA[0] + 0.05, AREA[2] - 0.05), lat: clamp(c.lat, AREA[1] + 0.05, AREA[3] - 0.05), alt: prefs.alt / M2FT, hdg: map.getBearing() });
  }

  /* ---------- Bedienfeld «Flug» ---------- */
  function say(kind, text) {
    var f = $('fly-feedback'); if (!f) return;
    if (!text) { f.hidden = true; return; }
    f.hidden = false; f.className = 'feedback' + (kind ? ' ' + kind : ''); f.textContent = text;
  }
  function syncPanel() {
    Array.prototype.forEach.call(document.querySelectorAll('#fly-view button'), function (b) { b.setAttribute('aria-pressed', String(b.getAttribute('data-view') === prefs.view)); });
    Array.prototype.forEach.call(document.querySelectorAll('#fly-from input[type="radio"]'), function (r) { r.checked = r.value === prefs.from; });
    var planOpt = document.querySelector('#fly-route option[value="plan"]'), P = window.AlpiPlan;
    if (planOpt) { var has = P && P.get().wps.length >= 2; planOpt.textContent = has ? 'Meine Route: ' + P.route().name : 'Meine Route (Planer ist leer)'; }
    var hint = $('fly-route-hint');
    if (hint) hint.textContent = prefs.from !== 'route' ? '' : prefs.route === 'plan' ? 'Der Autopilot fliegt die geplante Flugbahn mit ihren Höhenstufen ab und steigt, wo das Gelände zu nahe kommt.'
      : 'Der Autopilot folgt dem Tal mit rund 1500 ft Abstand zum Gelände.';
    $('fly-alt').disabled = prefs.from !== 'map';
  }
  function buildPanel() {
    var box = $('fly-from'); clear(box);
    var apSel = el('select', { id: 'fly-airport', 'aria-label': 'Flugplatz für den Start' });
    app.data.airports.slice().sort(function (a, b) { return a.icao < b.icao ? -1 : 1; }).forEach(function (a) { apSel.appendChild(el('option', { value: a.icao, text: a.icao + ' ' + a.name })); });
    if (!app.data.airports.some(function (a) { return a.icao === prefs.airport; })) prefs.airport = app.data.airports[0].icao;
    apSel.value = prefs.airport;
    var rtSel = el('select', { id: 'fly-route', 'aria-label': 'Route zum Abfliegen' }, [el('option', { value: 'plan', text: 'Meine Route' })]);
    app.data.routes.forEach(function (r) { rtSel.appendChild(el('option', { value: r.id, text: r.id + ' ' + r.name })); });
    if (prefs.route !== 'plan' && !app.routeById[prefs.route]) prefs.route = 'plan';
    rtSel.value = prefs.route;
    var radio = function (value, label, extra) {
      var input = el('input', { type: 'radio', name: 'fly-from', value: value });
      input.addEventListener('change', function () { if (input.checked) { prefs.from = value; savePrefs(); syncPanel(); } });
      return el('label', null, [input, el('span', { text: label }), extra || null]);
    };
    box.appendChild(radio('map', 'Kartenmitte, in Blickrichtung'));
    box.appendChild(radio('airport', 'Über einem Flugplatz', apSel));
    box.appendChild(radio('route', 'Entlang einer Route', rtSel));
    box.parentNode.insertBefore(el('p', { class: 'small muted', id: 'fly-route-hint', style: 'margin:6px 0 0' }), box.nextSibling);
    apSel.addEventListener('change', function () { prefs.airport = apSel.value; prefs.from = 'airport'; savePrefs(); syncPanel(); });
    rtSel.addEventListener('change', function () { prefs.route = rtSel.value; prefs.from = 'route'; savePrefs(); syncPanel(); });
    var field = function (id, key, lo, hi) {
      var input = $(id); input.value = String(prefs[key]);
      input.addEventListener('input', function () { var v = parseFloat(String(input.value).replace(',', '.')); if (isFinite(v) && v >= lo && v <= hi) { prefs[key] = Math.round(v); savePrefs(); } });
      input.addEventListener('change', function () { input.value = String(prefs[key]); });
    };
    field('fly-speed', 'speed', 50, 300); field('fly-alt', 'alt', 1000, 19500);
    Array.prototype.forEach.call(document.querySelectorAll('#fly-view button'), function (b) {
      b.addEventListener('click', function () { prefs.view = b.getAttribute('data-view') === 'cockpit' ? 'cockpit' : 'chase'; savePrefs(); syncPanel(); });
    });
    $('fly-start').addEventListener('click', startFromPanel);
    syncPanel();
  }

  L.on('plan-fly', function (r) { if (app) launchRoute(planRoute(r)); });
  L.on('route-fly', function (r) { if (app) launchRoute(gaforRoute(r)); });
  L.on('tab', function (id) { if (id === 'flug' && app) syncPanel(); });
  L.on('plan-changed', function () { if (app && !S) syncPanel(); });
  L.on('route-selected', function (r) { if (app && r && !S) { prefs.route = r.id; var s = $('fly-route'); if (s) s.value = r.id; syncPanel(); } });
  L.onApp(function (a) { app = a; map = a.map; buildPanel(); });

  window.AlpiFly = {
    running: function () { return !!S; },
    state: function () { return S ? { lon: S.lon, lat: S.lat, alt: S.alt, hdg: S.hdg, spd: S.spd, vs: S.vs, bank: S.bank, ground: S.ground, view: S.view, warp: S.warp, paused: S.paused, ap: S.ap,
      route: S.route ? S.route.name : null, km: S.km, off: S.off, len: S.route ? S.route.line.len : 0, done: S.done, shade: S.shade, flown: S.flown, cues: S.cues,
      path: S.route && S.route.path ? S.route.path.at(S.km) : null, raise: S.raise, raised: S.raised, near: nearField(S.route, S.km) } : null; },
    start: startFromPanel, stop: function () { end(); },
    free: function (o) { return launch({ lon: o.lon, lat: o.lat, alt: o.alt_ft / M2FT, hdg: o.hdg || 0, spd: o.spd }); },
    /* Für Tests: die Zeit von Hand vorstellen (Sekunden im Flug), ohne auf den Bildaufbau zu warten */
    advance: function (seconds) { if (!S) return; advance(seconds); if (S) { placeCamera(); drawHud(performance.now()); } },
    set: function (o) { if (!S) return; ['lon', 'lat', 'alt', 'hdg', 'bank', 'spd'].forEach(function (k) { if (typeof o[k] === 'number' && isFinite(o[k])) S[k] = o[k]; }); S.dirty = true; },
    key: function (name, on) { keys[name] = !!on; if (on) manual(); }
  };
})();
