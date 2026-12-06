/* AlpiNav – Routenplaner (window.AlpiPlan): Wegpunkte setzen, Flugdurchführungsplan rechnen, Höhenstufen und Flugbahn in 3D,
 * Geländeprofil, Lufträume entlang der Strecke, Speichern, Export und Import. */
(function () {
  'use strict';
  var L = window.AlpiLib, A = window.AlpiAero, X = window.AlpiExport, D = window.AlpiDem, V = window.AlpiVPath, maplibregl = window.maplibregl;
  var $ = L.$, el = L.el, svgEl = L.svgEl, clear = L.clear, int = L.int, dec = L.dec, store = L.store, clamp = L.clamp;
  var M2FT = L.M2FT, KM2NM = L.KM2NM;
  var BOLD = 'KlokanTech Noto Sans Bold';
  var LINE = '#b5127a', TIGHT = '#e08600', LOW = '#d6202f';          // Flugbahn: genug Abstand, weniger als 1000 ft, weniger als 500 ft über Grund
  var app = null, map = null;
  var markers = [], mids = [], picking = false, cardClosed = false, seq = 0, lastDrag = 0, profileMarker = null;
  var terrainCache = {}, profileCache = { key: '', data: null }, air = { key: '', rows: null, state: '' };
  var calc = { legs: [], nm: 0, min: 0, fuel: 0, terrainMax: null, profile: null, vpath: null, clear: null, windUsed: false, windErr: '' };

  /* ---------- Route als Daten ---------- */
  function blank(keep) {
    return { id: null, name: '', tas: keep ? keep.tas : 100, burn: keep ? keep.burn : 30, alt_ft: keep ? keep.alt_ft : 6500,
      climb: keep ? keep.climb : 500, sink: keep ? keep.sink : 500, wind: keep ? keep.wind : false, wps: [] };
  }
  function okAlt(v) { return v !== null && v !== undefined && v !== '' && isFinite(v) && +v >= 500 && +v <= 19500; }
  function okRate(v) { return v !== null && v !== undefined && v !== '' && isFinite(v) && +v >= 100 && +v <= 3000; }
  function clean(o) {
    var p = blank();
    if (!o || typeof o !== 'object') return p;
    p.id = typeof o.id === 'string' && o.id ? o.id.slice(0, 40) : null;
    p.name = String(o.name || '').slice(0, 60);
    if (isFinite(o.tas) && +o.tas >= 40 && +o.tas <= 400) p.tas = Math.round(+o.tas);
    if (isFinite(o.burn) && o.burn !== null && +o.burn >= 0 && +o.burn <= 500) p.burn = +o.burn;
    if (okAlt(o.alt_ft)) p.alt_ft = Math.round(+o.alt_ft);
    if (okRate(o.climb)) p.climb = Math.round(+o.climb);
    if (okRate(o.sink)) p.sink = Math.round(+o.sink);
    p.wind = !!o.wind;
    (Array.isArray(o.wps) ? o.wps : []).slice(0, 60).forEach(function (w) {
      if (!w || !isFinite(w.lon) || !isFinite(w.lat) || w.lon === null || w.lat === null || Math.abs(+w.lat) > 90 || Math.abs(+w.lon) > 180) return;
      var q = { name: String(w.name || 'Wegpunkt').slice(0, 60), id: /^[A-Z]{4}$/.test(w.id || '') ? w.id : undefined, kind: typeof w.kind === 'string' ? w.kind.slice(0, 12) : undefined,
        lon: +w.lon, lat: +w.lat, elev_m: (w.elev_m !== null && w.elev_m !== undefined && isFinite(w.elev_m)) ? +w.elev_m : null };
      if (okAlt(w.alt_ft)) q.alt_ft = Math.round(+w.alt_ft);          // eigene Flughöhe für den Abschnitt ab diesem Punkt
      p.wps.push(q);
    });
    if (p.wps.length) delete p.wps[p.wps.length - 1].alt_ft;
    return p;
  }
  var plan = clean(store.get('plan', null));
  var saveDraft = L.debounce(function () { store.set('plan', plan); }, 300);
  function route() {
    return { name: plan.name || X.defaultName(plan), tas: plan.tas, burn: plan.burn, alt_ft: plan.alt_ft, climb: plan.climb, sink: plan.sink, wps: plan.wps,
      vpath: calc.vpath && plan.wps.length >= 2 ? calc.vpath : null, track: track3d() };
  }
  function coords() { return plan.wps.map(function (w) { return [w.lon, w.lat]; }); }
  /* Flughöhe eines Abschnitts in Fuss: die eigene Höhe des Wegpunkts, an dem er beginnt, sonst die allgemeine Flughöhe */
  function legAlt(i) { var w = plan.wps[i]; return w && okAlt(w.alt_ft) ? w.alt_ft : plan.alt_ft; }
  function hasSteps() { for (var i = 0; i < plan.wps.length - 1; i++) if (legAlt(i) !== plan.alt_ft) return true; return false; }
  function altRange() {
    var lo = plan.alt_ft, hi = plan.alt_ft;
    for (var i = 0; i < plan.wps.length - 1; i++) { var a = legAlt(i); if (i === 0 || a < lo) lo = a; if (i === 0 || a > hi) hi = a; }
    return [lo, hi];
  }
  function altText() { var r = altRange(); return r[0] === r[1] ? int(r[0]) + ' ft' : int(r[0]) + ' bis ' + int(r[1]) + ' ft'; }
  function routeKey() { return plan.wps.map(function (w) { return w.lon.toFixed(4) + ',' + w.lat.toFixed(4); }).join('|'); }
  function shortName(w) { return w.id || w.name; }
  function deg(v) { var r = Math.round(v) % 360; return L.pad3(r === 0 ? 360 : r) + '°'; }

  /* ---------- Rechnung ---------- */
  function legsOf() {
    var legs = [], w = plan.wps;
    for (var i = 1; i < w.length; i++) {
      var a = [w[i - 1].lon, w[i - 1].lat], b = [w[i].lon, w[i].lat], km = L.hav(a, b), mid = L.mix(a, b, 0.5);
      var tc = L.bearing(a, b), v = A.declination(mid[0], mid[1]);
      legs.push({ a: a, b: b, mid: mid, from: w[i - 1], to: w[i], km: km, nm: km * KM2NM, tc: tc, variation: v, mc: L.wrap360(tc - v), mh: L.wrap360(tc - v),
        alt_ft: legAlt(i - 1), set: okAlt(w[i - 1].alt_ft),
        wca: 0, gs: plan.tas, wind: null, ok: true, min: 0, fuel: 0, terrain: terrainCache[legKey(a, b)] === undefined ? null : terrainCache[legKey(a, b)] });
    }
    return legs;
  }
  function legKey(a, b) { return a[0].toFixed(4) + ',' + a[1].toFixed(4) + '>' + b[0].toFixed(4) + ',' + b[1].toFixed(4); }
  function totals() {
    var nm = 0, min = 0, okAll = true, tmax = null;
    calc.legs.forEach(function (g) {
      g.min = g.ok && g.gs > 0 ? g.nm / g.gs * 60 : null;
      g.fuel = g.min === null ? null : g.min / 60 * plan.burn;
      nm += g.nm;
      if (g.min === null) okAll = false; else min += g.min;
      if (g.terrain !== null && (tmax === null || g.terrain > tmax)) tmax = g.terrain;
    });
    calc.nm = nm; calc.min = okAll ? min : null; calc.fuel = okAll ? min / 60 * plan.burn : null; calc.terrainMax = tmax;
    buildPath();
  }
  /* Höhenverlauf: Stufen je Abschnitt, dazwischen Steig- und Sinkflug. Auf Flugplätzen beginnt und endet die Bahn am Boden. */
  function fieldElev(w) { return w && (w.kind === 'airport' || w.id) && w.elev_m !== null && w.elev_m !== undefined && isFinite(w.elev_m) ? w.elev_m : null; }
  function buildPath() {
    if (!V || !calc.legs.length) { calc.vpath = null; calc.clear = null; return; }
    calc.vpath = V.build({
      legs: calc.legs.map(function (g) { return { km: g.km, alt_m: g.alt_ft / M2FT, gs_kt: g.ok && g.gs > 0 ? g.gs : plan.tas, set: g.set }; }),
      climb_fpm: plan.climb, descent_fpm: plan.sink, start_m: fieldElev(plan.wps[0]), end_m: fieldElev(plan.wps[plan.wps.length - 1])
    });
    var pr = calc.profile;
    calc.clear = pr && pr.elev.length ? V.clearance(calc.vpath, { dist: pr.dist, elev: pr.elev }) : null;
  }
  function applyWind(list) {
    calc.legs.forEach(function (g, i) {
      var w = list[i]; if (!w) return;
      var t = A.windTriangle(g.tc, plan.tas, w.dir, w.kt);
      g.wind = w; g.wca = t.wca; g.gs = t.gs; g.ok = t.ok; g.mh = L.wrap360(t.hdg - g.variation);
    });
    calc.windUsed = true;
  }
  var compute = L.debounce(run, 120);
  function run() {
    if (!app) return;
    var my = ++seq;
    calc = { legs: legsOf(), nm: 0, min: 0, fuel: 0, terrainMax: null, profile: profileCache.key === routeKey() ? profileCache.data : null, vpath: null, clear: null, windUsed: false, windErr: '' };
    totals(); renderAll();
    if (!calc.legs.length) { renderAirspace(); return; }
    // Höhenwind
    if (plan.wind) {
      var W = window.AlpiWx;
      if (!W || app.artifact) { calc.windErr = 'Im Artefakt gibt es keinen Höhenwind, gerechnet wird ohne Wind.'; renderCalc(); }
      else {
        // je Druckfläche ein Abruf: Abschnitte auf verschiedenen Höhen haben verschiedenen Wind
        var legs = calc.legs, levels = {};
        legs.forEach(function (g, i) { var lv = A.levelFor(g.alt_ft); (levels[lv] = levels[lv] || { alt: g.alt_ft, idx: [] }).idx.push(i); });
        Promise.all(Object.keys(levels).map(function (lv) {
          var gr = levels[lv];
          return W.windsAt(gr.idx.map(function (i) { return legs[i].mid; }), gr.alt).then(function (list) { return { idx: gr.idx, list: list }; });
        })).then(function (res) {
          if (my !== seq) return;
          var all = [];
          res.forEach(function (r) { r.idx.forEach(function (i, k) { all[i] = r.list[k]; }); });
          if (!all.some(function (w) { return w; })) throw new Error('leer');
          applyWind(all); totals(); drawLine(); renderCalc();
        }).catch(function () { if (my === seq) { calc.windErr = 'Der Höhenwind ist im Moment nicht abrufbar, gerechnet wird ohne Wind.'; renderCalc(); } });
      }
    }
    // Gelände: höchster Punkt im Streifen von einer Seemeile beidseits jeder Strecke, dazu das Profil unter der Kurslinie
    if (D && D.ready()) {
      var open = calc.legs.filter(function (g) { return g.terrain === null && g.km > 0.05; });
      open.reduce(function (chain, g) {
        return chain.then(function () {
          if (my !== seq) return null;
          return D.corridorMax(g.a, g.b, 1.852).then(function (m) {
            if (m !== null) terrainCache[legKey(g.a, g.b)] = m;
            if (my !== seq) return;
            g.terrain = m; totals(); renderCalc();
          });
        });
      }, Promise.resolve()).catch(function () { /* ohne Geländeangabe */ });
      if (!calc.profile && plan.wps.length >= 2) {
        var key = routeKey(), km = calc.nm / KM2NM;
        D.profile(coords(), clamp(Math.ceil(km / 0.2) + 1, 260, 900)).then(function (p) {
          profileCache = { key: key, data: p };
          if (my !== seq) return;
          calc.profile = p; buildPath(); renderCalc();
        }).catch(function () { /* Profil bleibt leer */ });
      }
    }
    queryAirspace();
  }

  /* ---------- Lufträume entlang der Strecke ---------- */
  var queryAirspace = L.debounce(function () {
    var AS = window.AlpiAirspace, key = routeKey();
    if (plan.wps.length < 2) { air = { key: '', rows: null, state: '' }; renderAirspace(); return; }
    if (!AS || !AS.usable()) { air = { key: key, rows: null, state: 'off' }; renderAirspace(); return; }
    if (air.key === key && (air.rows || air.state === 'load')) { renderAirspace(); return; }
    air = { key: key, rows: null, state: 'load' }; renderAirspace();
    AS.along(coords()).then(function (rows) { if (air.key === key) { air.rows = rows; air.state = ''; renderAirspace(); renderWarn(); } })
      .catch(function () { if (air.key === key) { air.state = 'fail'; renderAirspace(); } });
  }, 700);
  function renderAirspace() {
    var box = $('plan-airspace'), AS = window.AlpiAirspace; clear(box);
    if (plan.wps.length < 2) { box.appendChild(el('p', { class: 'small muted', text: 'Sobald die Route zwei Punkte hat, stehen hier die Kontrollzonen und Nahkontrollbezirke, die sie berührt.' })); return; }
    if (air.state === 'off') { box.appendChild(el('p', { class: 'small muted', text: app && app.artifact ? 'Im Artefakt lassen sich die Lufträume nicht abfragen.' : 'Die Lufträume sind im Moment nicht abrufbar.' })); return; }
    if (air.state === 'load' || !air.rows) { box.appendChild(el('p', { class: 'small muted', text: air.state === 'fail' ? 'Die Lufträume sind im Moment nicht abrufbar.' : 'Lufträume werden abgefragt …' })); return; }
    if (!air.rows.length) { box.appendChild(el('p', { class: 'small muted', text: 'Die Kurslinie berührt keine Kontrollzone, keinen Nahkontrollbezirk und keine Fluginformationszone.' })); return; }
    air.rows.forEach(function (r) { box.appendChild(AS.rowNode(r, altIn(r))); });
    box.appendChild(el('p', { class: 'small muted', style: 'margin-top:8px', text: 'Rot: ' + (hasSteps() ? 'eine der geplanten Flughöhen (' + altText() + ')' : 'die geplante Flughöhe von ' + int(plan.alt_ft) + ' ft') +
      ' liegt in diesem Luftraum. Quelle: BAZL über geo.admin.ch. Gefahren- und Sperrgebiete sowie das DABS sind nicht berücksichtigt.' }));
  }

  /* Geplante Höhe, die in einem Luftraum liegt (sonst die allgemeine Flughöhe). Wo genau die Route den Luftraum quert, ist nicht bekannt:
   * darum zählt jede Höhe, die auf einem Abschnitt geplant ist. */
  function altIn(row) {
    var AS = window.AlpiAirspace, hit = null, maybe = null;
    for (var i = 0; i < plan.wps.length - 1; i++) {
      var a = legAlt(i), t = AS.touches(row, a);
      if (t === 'in' && hit === null) hit = a; else if (t === 'maybe' && maybe === null) maybe = a;
    }
    return hit !== null ? hit : maybe !== null ? maybe : plan.alt_ft;
  }

  /* ---------- Karte: Kurslinie und Wegpunkte ---------- */
  function lineData() {
    var f = [], c = coords(), steps = hasSteps();
    if (c.length >= 2) f.push({ type: 'Feature', geometry: { type: 'LineString', coordinates: c }, properties: { kind: 'line' } });
    calc.legs.forEach(function (g) {
      if (g.km < 1.5) return;
      f.push({ type: 'Feature', geometry: { type: 'LineString', coordinates: [g.a, g.b] }, properties: { kind: 'leg',
        label: deg(g.mh) + '  ' + dec(g.nm, g.nm < 10 ? 1 : 0).replace(',0', '') + ' NM' + (steps ? '  ' + int(g.alt_ft) + ' ft' : '') } });
    });
    return { type: 'FeatureCollection', features: f };
  }
  function addLayers() {
    map.addSource('plan', { type: 'geojson', data: lineData() });
    var before = (app.drapeBefore && app.drapeBefore()) || (map.getLayer('route-wps') ? 'route-wps' : undefined);          // Linien am Boden: vor der ersten Ebene, die nicht auf dem Gelände liegt
    map.addLayer({ id: 'plan-casing', type: 'line', source: 'plan', filter: ['==', ['get', 'kind'], 'line'], layout: { 'line-join': 'round', 'line-cap': 'round' },
      paint: { 'line-color': '#ffffff', 'line-width': ['interpolate', ['linear'], ['zoom'], 6, 5.5, 12, 9], 'line-opacity': 0.95 } }, before);
    map.addLayer({ id: 'plan-line', type: 'line', source: 'plan', filter: ['==', ['get', 'kind'], 'line'], layout: { 'line-join': 'round', 'line-cap': 'round' },
      paint: { 'line-color': LINE, 'line-width': ['interpolate', ['linear'], ['zoom'], 6, 3, 12, 5] } }, before);
    map.addLayer({ id: 'plan-labels', type: 'symbol', source: 'plan', filter: ['==', ['get', 'kind'], 'leg'], minzoom: 7,
      layout: { 'symbol-placement': 'line-center', 'text-field': ['get', 'label'], 'text-font': [BOLD], 'text-size': 12, 'text-offset': [0, -0.95], 'text-letter-spacing': 0.02,
        'text-allow-overlap': false, 'text-keep-upright': true, 'text-padding': 4 },
      paint: { 'text-color': '#7d0a55', 'text-halo-color': 'rgba(255,255,255,0.95)', 'text-halo-width': 2 } });
  }
  function drawLine() { var s = map && map.getSource('plan'); if (s) s.setData(lineData()); }

  /* ---------- Flugbahn in 3D: Band auf der geplanten Höhe, Vorhang bis zum Boden ---------- */
  function mercMix(a, b, f) { return [a[0] + (b[0] - a[0]) * f, L.unmercY(L.mercY(a[1]) + (L.mercY(b[1]) - L.mercY(a[1])) * f)]; }
  function posAt(line, km) {          // Punkt auf der Kurslinie, gerade wie die Linie auf der Karte
    var d = clamp(km, 0, line.len), i = 0;
    while (i < line.cum.length - 2 && line.cum[i + 1] < d) i++;
    var seg = line.cum[i + 1] - line.cum[i];
    return mercMix(line.pts[i], line.pts[i + 1], seg > 0 ? (d - line.cum[i]) / seg : 0);
  }
  function track3d() {                // Knickpunkte der Flugbahn als [Länge, Breite, Höhe in m]
    var vp = calc.vpath;
    if (!vp || plan.wps.length < 2 || vp.pts.length < 2) return null;
    var line = L.lineOf(coords());
    return vp.pts.map(function (p) { var c = posAt(line, p.km); return [c[0], c[1], p.alt_m]; });
  }
  function groundAt(km) {
    var pr = calc.profile; if (!pr || !pr.elev.length) return null;
    if (!pr.clean) pr.clean = pr.elev.map(function (v) { return v === null || v === undefined || !isFinite(v) ? NaN : v; });
    var h = V.interp(pr.dist, pr.clean, km);
    return h === null || isNaN(h) ? null : h;
  }
  function stateAt(km) {
    var r = calc.clear ? calc.clear.ranges : [];
    for (var i = 0; i < r.length; i++) if (km >= r[i].from_km && km <= r[i].to_km) return r[i].state;
    return 0;
  }
  function draw3d() {
    var R = window.AlpiRoute3D; if (!R || !app || !map) return;
    var vp = calc.vpath, air = !!(app.in3d() && plan.wps.length >= 2 && vp && vp.x.length > 1 && vp.len > 0);
    if (map.getLayer('plan-line')) { map.setPaintProperty('plan-line', 'line-opacity', air ? 0.5 : 1); map.setPaintProperty('plan-casing', 'line-opacity', air ? 0.45 : 0.95); }
    if (!air) { R.clear('plan'); return; }
    var line = L.lineOf(coords()), ks = line.cum.slice();
    vp.pts.forEach(function (p) { ks.push(p.km); });
    (calc.clear ? calc.clear.ranges : []).forEach(function (r) { ks.push(r.from_km); ks.push(r.to_km); });
    ks.sort(function (a, b) { return a - b; });
    var st = [ks[0]];                                     // Stützstellen: Knicke, Wegpunkte, Farbwechsel, dazwischen höchstens 1,5 km Abstand
    for (var i = 1; i < ks.length; i++) {
      var prev = st[st.length - 1], gap = ks[i] - prev;
      if (gap < 0.02) continue;
      for (var k = 1, n = Math.ceil(gap / 1.5); k < n; k++) st.push(prev + gap * k / n);
      st.push(ks[i]);
    }
    var point = function (km) { var c = posAt(line, km); return [c[0], c[1], vp.at(km), groundAt(km)]; };
    var paths = [], run = null;
    for (var j = 0; j < st.length - 1; j++) {
      var s = stateAt((st[j] + st[j + 1]) / 2);
      if (!run || run.state !== s) {
        run = { state: s, id: 'plan', pts: [point(st[j])], color: s >= 2 ? LOW : s === 1 ? TIGHT : LINE, width: 2.1, casing: 1.5, light: true,
          ghost: s >= 2 ? 0.85 : 0.5, curtain: s >= 2 ? [0.4, 0.16] : [0.3, 0.07] };
        paths.push(run);
      }
      run.pts.push(point(st[j + 1]));
    }
    // Stangen von den Wegpunkten am Boden hinauf zur Flugbahn
    var posts = [];
    plan.wps.forEach(function (w, wi) {
      var km = line.cum[wi], top = vp.at(km), g = groundAt(km), foot = w.elev_m !== null && w.elev_m !== undefined && isFinite(w.elev_m) ? w.elev_m : g;
      if (foot === null || top - foot < 25) return;
      posts.push({ id: 'post', pts: [[w.lon, w.lat, foot], [w.lon, w.lat, top]], color: '#ffffff', width: 0.8, casing: 0.7, ghost: 0.3, pick: false });
    });
    R.set('plan', posts.concat(paths));
  }
  /* Wegpunkt an einer Stelle, auf die etwas gezogen wurde: ein Flugplatz in der Nähe schnappt ein, sonst gibt der nächste bekannte Ort den Namen */
  function droppedPoint(lon, lat, n) {
    var near = nearName(lon, lat);
    return { name: near ? near.name : 'Wegpunkt ' + n, id: near && near.id ? near.id : undefined, kind: near ? near.kind : 'coord', lon: near && near.snap ? near.lon : lon, lat: near && near.snap ? near.lat : lat, elev_m: near && near.snap ? near.elev_m : null };
  }
  function previewLine(c) {
    var s = map.getSource('plan');
    if (s) s.setData({ type: 'FeatureCollection', features: [{ type: 'Feature', geometry: { type: 'LineString', coordinates: c }, properties: { kind: 'line' } }] });
  }
  function drawMarkers() {
    markers.forEach(function (m) { m.remove(); }); markers = [];
    mids.forEach(function (m) { m.marker.remove(); }); mids = [];
    plan.wps.forEach(function (w, i) {
      var node = el('div', { class: 'wp-marker', text: String(i + 1), title: w.name + ' (ziehen zum Verschieben)', 'data-wp': String(i) });
      var m = new maplibregl.Marker({ element: node, draggable: true }).setLngLat([w.lon, w.lat]).addTo(map);
      m.on('dragstart', function () { node.classList.add('dragging'); });
      m.on('drag', function () {
        var p = m.getLngLat(), c = coords(); c[i] = [p.lng, p.lat];
        previewLine(c); placeMids(c);
      });
      m.on('dragend', function () {
        lastDrag = Date.now();
        var p = m.getLngLat(), was = plan.wps[i];
        plan.wps[i] = droppedPoint(p.lng, p.lat, i + 1);
        if (was && okAlt(was.alt_ft)) plan.wps[i].alt_ft = was.alt_ft;          // die Höhe des Abschnitts bleibt beim Verschieben
        fillElevation(plan.wps[i]);
        changed();
      });
      markers.push(m);
    });
    // Griff in der Mitte jedes Abschnitts: ziehen fügt dort einen Wegpunkt ein, so lässt sich die Route um ein Hindernis legen
    for (var k = 0; k + 1 < plan.wps.length && plan.wps.length < 60; k++) (function (i) {
      var node = el('div', { class: 'wp-mid', title: 'Ziehen fügt hier einen Wegpunkt ein', 'data-leg': String(i) });
      var m = new maplibregl.Marker({ element: node, draggable: true }).setLngLat(midOf(coords(), i)).addTo(map);
      m.on('dragstart', function () { node.classList.add('dragging'); });
      m.on('drag', function () { var p = m.getLngLat(), c = coords(); c.splice(i + 1, 0, [p.lng, p.lat]); previewLine(c); });
      m.on('dragend', function () {
        lastDrag = Date.now();
        var p = m.getLngLat();
        if (L.hav([p.lng, p.lat], midOf(coords(), i)) < 0.05) { drawLine(); placeMids(); node.classList.remove('dragging'); return; }      // nur angetippt: nichts einfügen
        addPoint(droppedPoint(p.lng, p.lat, i + 2), i + 1);
      });
      mids.push({ marker: m, node: node, leg: i });
    })(k);
    placeMids();
  }
  function midOf(c, i) { return mercMix(c[i], c[i + 1], 0.5); }
  /* Die Griffe sitzen in der Mitte ihres Abschnitts und zeigen sich nur, wo der Abschnitt im Bild lang genug ist */
  function placeMids(c) {
    if (!mids.length || !map) return;
    c = c || coords();
    mids.forEach(function (m) {
      if (m.node.classList.contains('dragging') || !c[m.leg + 1]) return;
      var a = map.project(c[m.leg]), b = map.project(c[m.leg + 1]), far = Math.abs(a.x - b.x) + Math.abs(a.y - b.y) > 96;
      m.marker.setLngLat(midOf(c, m.leg));
      m.node.classList.toggle('off', !far);
    });
  }
  /* Bekannter Punkt in der Nähe: Flugplätze schnappen ein, sonst gibt der nächste Ort, Pass oder Gipfel den Namen */
  function nearName(lon, lat) {
    var here = [lon, lat], best = null, bd = 1.6, d = app.data;
    var scan = function (list, kind) {
      list.forEach(function (p) { var k = L.hav(here, [p.lon, p.lat]); if (k < bd) { bd = k; best = { name: p.name, kind: kind, lon: p.lon, lat: p.lat, elev_m: p.elev_m === undefined ? null : p.elev_m, snap: false }; } });
    };
    scan(d.passes, 'pass'); scan(d.peaks, 'peak'); scan(d.places, 'place');
    var ap = null, ad = 1.2;
    d.airports.forEach(function (a) { var k = L.hav(here, [a.lon, a.lat]); if (k < ad) { ad = k; ap = a; } });
    if (ap) return apPoint(ap, true);
    if (best && bd > 0.35) best.name = 'bei ' + best.name;
    return best;
  }
  function apPoint(a, snap) { return { name: a.icao + ' ' + a.name, id: a.icao, kind: 'airport', lon: a.lon, lat: a.lat, elev_m: a.elev_ft / M2FT, snap: !!snap }; }
  function fillElevation(w) {
    if (w.elev_m !== null && w.elev_m !== undefined) return;
    var t = app.terrainAt({ lng: w.lon, lat: w.lat });
    if (t !== null) w.elev_m = t;
    if (D && D.ready()) D.sample(w.lon, w.lat).then(function (h) { if (h !== null && isFinite(h) && plan.wps.indexOf(w) >= 0) { w.elev_m = h; saveDraft(); renderWps(); } }).catch(function () { /* Näherung bleibt */ });
  }
  function fit() {
    var c = coords(); if (!c.length || !map) return;
    if (c.length === 1) { app.cam.ease({ center: c[0], zoom: Math.max(map.getZoom(), 9.5) }, 1300); return; }
    var x0 = 180, y0 = 90, x1 = -180, y1 = -90;
    c.forEach(function (p) { x0 = Math.min(x0, p[0]); y0 = Math.min(y0, p[1]); x1 = Math.max(x1, p[0]); y1 = Math.max(y1, p[1]); });
    app.cam.fit([[x0, y0], [x1, y1]], { padding: { top: app.wide() ? 100 : 120, right: 80, bottom: app.wide() ? 330 : 320, left: 60 }, pitch: 35, bearing: 0, maxZoom: 11.5 }, 1900);
  }

  /* ---------- Wegpunkte ändern ---------- */
  function changed(opts) {
    if (plan.wps.length) delete plan.wps[plan.wps.length - 1].alt_ft;          // nach dem letzten Punkt beginnt kein Abschnitt mehr
    saveDraft();
    L.emit('plan-changed');
    if (plan.wps.length >= 2 && app.selectedRoute()) app.selectRoute(null);      // die eigene Route hat Vorrang vor der gewählten GAFOR-Route
    if (!(opts && opts.keepCard)) cardClosed = false;
    run();
    drawMarkers();
  }
  function addPoint(p, index) {
    if (plan.wps.length >= 60) { say('warn', 'Mehr als 60 Wegpunkte fasst eine Route nicht.'); return; }
    var w = { name: String(p.name || 'Wegpunkt ' + (plan.wps.length + 1)).slice(0, 60), id: p.id && /^[A-Z]{4}$/.test(p.id) ? p.id : undefined, kind: p.kind || 'coord', lon: p.lon, lat: p.lat,
      elev_m: (p.elev_m === null || p.elev_m === undefined || !isFinite(p.elev_m)) ? null : p.elev_m };
    var last = plan.wps[plan.wps.length - 1];
    if (index === undefined && last && L.hav([last.lon, last.lat], [w.lon, w.lat]) < 0.03) { say('warn', w.name + ' ist bereits der letzte Punkt der Route.'); return; }
    if (index === undefined) plan.wps.push(w);
    else { var prev = plan.wps[index - 1]; if (prev && okAlt(prev.alt_ft)) w.alt_ft = prev.alt_ft; plan.wps.splice(index, 0, w); }          // ein eingefügter Punkt teilt den Abschnitt: beide Hälften behalten dessen Höhe
    fillElevation(w); say('', ''); changed();
  }
  function setRoute(o, opts) {
    plan = clean(o); cardClosed = false; say('', '');
    plan.wps.forEach(fillElevation);
    syncInputs(); changed();
    if (!(opts && opts.fit === false)) fit();
  }
  function stopPicking() {
    if (!picking) return;
    picking = false; document.body.classList.remove('picking');
    $('plan-pick').setAttribute('aria-pressed', 'false');
  }
  function startPicking() {
    picking = true; document.body.classList.add('picking');
    $('plan-pick').setAttribute('aria-pressed', 'true');
    app.closePopup();
    if (!app.wide()) { app.setPanel(false); app.notice('Tippe auf die Karte, um den nächsten Wegpunkt zu setzen.', 'pick'); }
    else say('', 'Klicke auf die Karte, um Wegpunkte zu setzen. Ein Klick auf einen Flugplatz, Pass, Gipfel oder Ort übernimmt dessen Namen. Beenden mit Esc.');
  }
  var POI = { airports: 'airport', peaks: 'peak', passes: 'pass', places: 'place', 'places-major': 'place' };
  function pointOfFeature(f) {
    var kind = f && f.layer ? POI[f.layer.id] : null; if (!kind) return null;
    var d = app.data, i = f.properties.idx;
    if (kind === 'airport') return d.airports[i] ? apPoint(d.airports[i]) : null;
    var p = (kind === 'peak' ? d.peaks : kind === 'pass' ? d.passes : d.places)[i];
    return p ? { name: p.name, kind: kind, lon: p.lon, lat: p.lat, elev_m: (p.elev_m === null || p.elev_m === undefined) ? null : p.elev_m } : null;
  }
  L.on('map-click', function (ev) {
    if (ev.handled || !app) return;
    if (ev.target && ev.target.closest && ev.target.closest('.wp-mid')) { ev.handled = true; return; }      // der Griff eines Abschnitts wird gezogen, nicht geklickt
    var t = ev.target && ev.target.closest ? ev.target.closest('.wp-marker') : null;
    if (t) {                                 // Klick auf einen Wegpunkt der Route
      ev.handled = true;
      if (Date.now() - lastDrag > 350) openWaypoint(+t.getAttribute('data-wp'));
      return;
    }
    if (!picking) return;
    ev.handled = true;
    var p = pointOfFeature(ev.feature);
    if (!p) { var near = nearName(ev.lngLat.lng, ev.lngLat.lat); p = near && near.snap ? near : { name: near ? near.name : 'Wegpunkt ' + (plan.wps.length + 1), kind: 'coord', lon: ev.lngLat.lng, lat: ev.lngLat.lat, elev_m: null }; }
    addPoint(p);
    if (!app.wide()) { stopPicking(); app.notice(''); app.setTab('plan'); }
  });
  L.on('escape', function (e) { if (picking) { stopPicking(); say('', ''); e.handled = true; } });
  L.on('tab', function (id) { if (id !== 'plan' && picking && app.wide()) { stopPicking(); say('', ''); } if (id === 'plan') { cardClosed = false; renderCard(); } });

  function openWaypoint(i) {
    var w = plan.wps[i]; if (!w) return;
    var rows = [];
    if (w.elev_m !== null && w.elev_m !== undefined) rows.push(['Höhe', app.elevBoth(w.elev_m)]);
    rows.push(['Lage', L.coordText(w.lon, w.lat)]);
    var node = app.popNode('Wegpunkt ' + (i + 1) + ' der Route', w.name, rows, 'Der Punkt lässt sich auf der Karte verschieben.');
    var act = node.querySelector('.pop-actions');
    act.appendChild(el('button', { class: 'btn', type: 'button', text: 'Aus der Route entfernen', onclick: function () { app.closePopup(); plan.wps.splice(i, 1); changed(); } }));
    if (w.id) {
      var a = app.data.airports.filter(function (x) { return x.icao === w.id; })[0];
      if (a) act.appendChild(el('button', { class: 'btn', type: 'button', text: 'Flugplatz zeigen', onclick: function () { app.openAirport(a); } }));
    }
    app.openPopup([w.lon, w.lat], node, 18);
  }
  /* Knopf «Zur Route» in den Fenstern der Karte */
  function addButton(node, point) {
    var act = node.querySelector('.pop-actions'); if (!act) return;
    var b = el('button', { class: 'btn', type: 'button', text: plan.wps.length ? 'Zur Route hinzufügen' : 'Als Start der Route', onclick: function () {
      addPoint(point());
      b.textContent = 'Hinzugefügt'; b.disabled = true;
      if (app.wide()) app.setTab('plan');
    } });
    act.appendChild(b);
  }
  L.on('popup-airport', function (a, node) { addButton(node, function () { return apPoint(a); }); });
  L.on('popup-poi', function (o, node) { addButton(node, function () { return { name: o.p.name, kind: o.kind, lon: o.p.lon, lat: o.p.lat, elev_m: o.p.elev_m }; }); });
  L.on('popup-position', function (o, node) {
    addButton(node, function () { var near = nearName(o.lon, o.lat); return { name: o.title || (near ? near.name : 'Wegpunkt ' + (plan.wps.length + 1)), kind: 'coord', lon: o.lon, lat: o.lat, elev_m: o.elev }; });
  });
  /* GAFOR- oder Passroute in den Planer übernehmen */
  L.on('route-to-plan', function (r) {
    var top = r.ref_ft || (r.top ? r.top.elev_m * M2FT : r.max_m * M2FT);
    setRoute({ name: r.id + ' ' + r.name, tas: plan.tas, burn: plan.burn, wind: plan.wind, climb: plan.climb, sink: plan.sink, alt_ft: clamp(Math.ceil((top + 1000) / 500) * 500, 2000, 19500),
      wps: r.wps.map(function (w) { var near = nearName(w[0], w[1]); return near && near.snap ? near : { name: w[2], kind: 'place', lon: w[0], lat: w[1], elev_m: null }; }) });
    app.setTab('plan');
    say('good', 'Route ' + r.id + ' übernommen. Die Kurslinie verbindet die Wegpunkte gerade, der Talverlauf der GAFOR-Route ist nur Orientierung.');
  });

  /* ---------- Bedienfeld ---------- */
  function say(kind, text) {
    var f = $('plan-feedback'); if (!f) return;
    if (!text) { f.hidden = true; return; }
    f.hidden = false; f.className = 'feedback' + (kind ? ' ' + kind : ''); f.textContent = text;
  }
  function syncInputs() {
    $('plan-name').value = plan.name; $('plan-tas').value = String(plan.tas); $('plan-burn').value = String(plan.burn); $('plan-alt').value = String(plan.alt_ft); $('plan-wind').checked = !!plan.wind;
    $('plan-climb').value = String(plan.climb); $('plan-sink').value = String(plan.sink);
  }
  function kindText(w) { return w.kind === 'airport' ? 'Flugplatz' : w.kind === 'pass' ? 'Pass' : w.kind === 'peak' ? 'Gipfel' : w.kind === 'place' ? 'Ort' : 'Punkt'; }
  function wxChip(w) {
    var W = window.AlpiWx; if (!w.id || !W || !W.state.live) return null;
    var x = W.metarOf(w.id), e = W.state.est && W.state.est.airports[w.id];
    var cat = x ? x.m.cat : (e ? e.cat : ''); if (!cat) return null;
    return el('span', { class: 'cat' + (x ? '' : ' est'), 'data-c': cat, text: cat, title: 'Wetter am Platz: ' + window.AlpiMetar.CAT_NAME[cat] + (x ? ' (METAR)' : ' (Schätzung)') });
  }
  function renderWps() {
    var ol = $('plan-wps'); clear(ol);
    $('plan-empty').hidden = plan.wps.length > 0;
    var n = plan.wps.length;
    plan.wps.forEach(function (w, i) {
      var name = el('input', { class: 'wp-name', type: 'text', value: w.name, 'aria-label': 'Name des Wegpunkts ' + (i + 1), maxlength: '60', autocomplete: 'off', spellcheck: 'false' });
      name.addEventListener('change', function () { w.name = name.value.trim() || 'Wegpunkt ' + (i + 1); name.value = w.name; saveDraft(); drawMarkers(); renderCalc(); });
      var btn = function (icon, label, fn, off) { var b = el('button', { class: 'icon-btn', type: 'button', title: label, 'aria-label': label + ': ' + w.name, onclick: fn }, [L.icon(icon)]); if (off) b.disabled = true; return b; };
      var role = i === 0 ? 'Start' : i === n - 1 ? 'Ziel' : kindText(w);
      var grip = el('span', { class: 'wp-grip', title: 'Ziehen, um die Reihenfolge zu ändern', 'aria-hidden': 'true' }, [el('i'), el('i'), el('i'), el('i'), el('i'), el('i')]);
      var li = el('li', { class: 'wp', 'data-i': String(i) });
      grip.addEventListener('pointerdown', function (ev) { startSort(ev, li, grip); });
      if (n < 2) grip.classList.add('off');
      ol.appendChild(li);
      [grip,
        el('button', { class: 'wp-n', type: 'button', text: String(i + 1), title: 'Auf der Karte zeigen', 'aria-label': 'Wegpunkt ' + (i + 1) + ' auf der Karte zeigen',
          onclick: function () { app.cam.ease({ center: [w.lon, w.lat], zoom: Math.max(map.getZoom(), 10.5) }, 1300); if (!app.wide()) app.setPanel(false); } }),
        el('span', { class: 'wp-text' }, [name, el('span', { class: 'wp-sub', text: role + (w.elev_m !== null && w.elev_m !== undefined ? ' · ' + app.elevLabel(w.elev_m) : '') + ' · ' + X.icaoCoord(w.lat, w.lon) })]),
        wxChip(w),
        el('span', { class: 'wp-btns' }, [
          btn('up', 'Nach oben', function () { plan.wps.splice(i - 1, 0, plan.wps.splice(i, 1)[0]); changed(); }, i === 0),
          btn('down', 'Nach unten', function () { plan.wps.splice(i + 1, 0, plan.wps.splice(i, 1)[0]); changed(); }, i === n - 1),
          btn('trash', 'Entfernen', function () { plan.wps.splice(i, 1); changed(); })
        ])
      ].forEach(function (k) { if (k) li.appendChild(k); });
    });
    $('plan-drag-hint').hidden = n < 2;
  }
  /* Reihenfolge in der Liste durch Ziehen am Griff ändern: die Zeile folgt dem Finger oder Zeiger, die anderen rücken nach */
  function startSort(ev, li, grip) {
    if (ev.button !== undefined && ev.button > 0) return;
    var ol = li.parentNode, from = Array.prototype.indexOf.call(ol.children, li), y0 = ev.clientY, moved = false, scroller = ol.closest ? ol.closest('.tab-body') : null, id = ev.pointerId;
    ev.preventDefault();
    try { grip.setPointerCapture(id); } catch (e) { /* ohne Zeigerfang geht es auch */ }
    li.classList.add('sorting'); document.body.classList.add('sorting-wps');
    var move = function (e) {
      if (e.pointerId !== id) return;
      if (Math.abs(e.clientY - y0) > 3) moved = true;
      // über die Mitte der Nachbarzeile gezogen: Platz tauschen
      var prev = li.previousElementSibling, next = li.nextElementSibling, r;
      if (prev && e.clientY < (r = prev.getBoundingClientRect()).top + r.height / 2) { ol.insertBefore(li, prev); y0 = e.clientY; }
      else if (next && e.clientY > (r = next.getBoundingClientRect()).top + r.height / 2) { ol.insertBefore(next, li); y0 = e.clientY; }
      li.style.transform = 'translateY(' + Math.round(e.clientY - y0) + 'px)';
      if (scroller) { var box = scroller.getBoundingClientRect(); if (e.clientY < box.top + 46) scroller.scrollTop -= 12; else if (e.clientY > box.bottom - 46) scroller.scrollTop += 12; }
    };
    var done = function (e) {
      if (e && e.pointerId !== undefined && e.pointerId !== id) return;
      grip.removeEventListener('pointermove', move); grip.removeEventListener('pointerup', done); grip.removeEventListener('pointercancel', done);
      try { grip.releasePointerCapture(id); } catch (err) { /* schon frei */ }
      li.classList.remove('sorting'); document.body.classList.remove('sorting-wps'); li.style.transform = '';
      var to = Array.prototype.indexOf.call(ol.children, li);
      if (moved && to !== from && to >= 0) { plan.wps.splice(to, 0, plan.wps.splice(from, 1)[0]); changed(); }
      else renderWps();
    };
    grip.addEventListener('pointermove', move); grip.addEventListener('pointerup', done); grip.addEventListener('pointercancel', done);
  }
  function fact(k, v, unit, sub, cls) {
    return el('div', null, [el('span', { class: 'k', text: k }), el('span', { class: 'v' + (cls ? ' ' + cls : '') }, [v, unit ? el('small', { text: unit }) : null]), el('span', { class: 's', text: sub || '\u00a0' })]);
  }
  function legGap(g) { return g.terrain === null ? null : g.alt_ft - g.terrain * M2FT; }      // Abstand der Flughöhe des Abschnitts zum höchsten Gelände im Streifen, in Fuss
  function clearance() {            // kleinster solcher Abstand über alle Abschnitte
    var min = null;
    calc.legs.forEach(function (g) { var c = legGap(g); if (c !== null && (min === null || c < min)) min = c; });
    return min;
  }
  function renderSum() {
    var box = $('plan-sum'); clear(box);
    var has = calc.legs.length > 0, cl = clearance(), dest = plan.wps[plan.wps.length - 1];
    box.appendChild(fact('Distanz', has ? dec(calc.nm, calc.nm < 100 ? 1 : 0) : '–', has ? 'NM' : '', has ? int(calc.nm / KM2NM) + ' km' : ''));
    box.appendChild(fact('Flugzeit', has && calc.min !== null ? L.hm(calc.min) : '–', '', has && calc.min !== null ? 'Stunden:Minuten' : ''));
    box.appendChild(fact('Treibstoff', has && calc.fuel !== null ? int(calc.fuel) : '–', has && calc.fuel !== null ? 'l' : '', has && calc.fuel !== null ? '+ ' + int(plan.burn / 2) + ' l Reserve' : ''));
    box.appendChild(fact('Gelände bis', calc.terrainMax === null ? '–' : int(calc.terrainMax * M2FT), calc.terrainMax === null ? '' : 'ft', calc.terrainMax === null ? '' : int(calc.terrainMax) + ' m'));
    box.appendChild(fact('Abstand', cl === null ? '–' : int(cl), cl === null ? '' : 'ft', cl === null ? '' : cl < 0 ? 'Gelände höher' : cl < 500 ? 'zu knapp' : cl < 1000 ? 'knapp' : 'über dem Gelände', cl === null ? '' : cl < 500 ? 'bad' : cl < 1000 ? 'warn' : 'good'));
    var dusk = dest ? A.sunTimes(Date.now(), dest.lat, dest.lon).dusk : null;
    box.appendChild(fact('Tag bis', dusk ? L.localClock(dusk) : '–', '', dusk ? 'Dämmerung am Ziel' : ''));
  }
  function setLegAlt(i, text) {      // eigene Flughöhe für den Abschnitt ab Wegpunkt i; leer heisst: wieder die allgemeine Flughöhe
    var w = plan.wps[i]; if (!w) return;
    var raw = String(text === null || text === undefined ? '' : text).trim().replace(/[’'\s]/g, '').replace(',', '.'), v = parseFloat(raw);
    if (raw === '') delete w.alt_ft;
    else if (okAlt(v)) w.alt_ft = Math.round(v);
    else { say('warn', 'Die Flughöhe muss zwischen 500 und 19’500 ft liegen.'); renderLegs(); return; }
    say('', '');
    saveDraft(); L.emit('plan-changed'); run();
  }
  function legRow(i) {               // Zeile eines Abschnitts; den Inhalt setzt fillLeg, so behält ein Höhenfeld beim Neurechnen Fokus und Auswahl
    var alt = el('input', { class: 'leg-alt', type: 'text', inputmode: 'numeric', autocomplete: 'off', maxlength: '6', 'data-leg': String(i) });
    var stored = function () { var w = plan.wps[i]; return w && okAlt(w.alt_ft) ? String(w.alt_ft) : ''; };
    var commit = function () {
      if (!alt.isConnected || alt.value.trim() === stored()) return;
      setLegAlt(i, alt.value);
      alt.value = stored();          // übernommen oder abgelehnt: im Feld steht, was gilt
    };
    alt.addEventListener('change', commit);
    alt.addEventListener('blur', commit);            // ein mit den Pfeiltasten gesetzter Wert löst kein «change» aus
    alt.addEventListener('keydown', function (ev) {
      if (ev.key === 'Enter') { ev.preventDefault(); alt.blur(); }
      else if (ev.key === 'ArrowUp' || ev.key === 'ArrowDown') {          // in Schritten von 500 ft, sofort wirksam
        ev.preventDefault();
        var g = calc.legs[i], cur = okAlt(parseFloat(alt.value)) ? parseFloat(alt.value) : g ? g.alt_ft : plan.alt_ft, up = ev.key === 'ArrowUp';
        alt.value = String(clamp(up ? Math.floor(cur / 500) * 500 + 500 : Math.ceil(cur / 500) * 500 - 500, 500, 19500));
        commit();
      }
    });
    return el('div', { class: 'leg' }, [el('span', { class: 'leg-name' }), el('span', { class: 'num' }), el('span', { class: 'num' }), el('span', { class: 'num' }), el('span', { class: 'num' }),
      el('span', { class: 'leg-sub' }, [el('label', { class: 'leg-altbox' }, ['Höhe ', alt, ' ft']), el('span')])]);
  }
  function fillLeg(row, g, i) {
    var q = row.children, cl = legGap(g), low = cl !== null && cl < 1000, alt = q[5].querySelector('.leg-alt');
    q[0].textContent = (i + 2) + '  ' + shortName(g.to); q[0].title = shortName(g.from) + ' nach ' + shortName(g.to);
    q[1].textContent = deg(g.mh);
    q[2].textContent = dec(g.nm, g.nm < 10 ? 1 : 0);
    q[3].textContent = g.min === null ? '–' : L.hm(g.min); q[3].className = 'num' + (g.min === null ? ' bad' : '');
    q[4].textContent = g.fuel === null ? '–' : dec(g.fuel, g.fuel < 10 ? 1 : 0);
    q[5].className = 'leg-sub' + (low || !g.ok ? ' bad' : '');
    q[5].lastChild.textContent = 'TC ' + deg(g.tc) + (g.wind ? ' · Wind ' + L.pad3(g.wind.dir) + '°/' + Math.round(g.wind.kt) + ' kt · GS ' + (g.ok ? Math.round(g.gs) + ' kt' : '–') : '') +
      (g.terrain === null ? '' : ' · Gelände bis ' + int(g.terrain * M2FT) + ' ft' + (low ? (cl < 0 ? ', höher als die Flughöhe' : ', nur ' + int(cl) + ' ft Abstand') : '')) +
      (g.ok ? '' : ' · der Wind ist stärker als das Flugzeug schnell');
    alt.placeholder = String(plan.alt_ft);
    alt.title = 'Eigene Flughöhe für diesen Abschnitt in Fuss. Leer: es gilt die allgemeine Flughöhe von ' + int(plan.alt_ft) + ' ft.';
    alt.setAttribute('aria-label', 'Flughöhe von ' + shortName(g.from) + ' nach ' + shortName(g.to) + ' in Fuss');
    alt.classList.toggle('set', !!g.set);
    if (document.activeElement !== alt) alt.value = g.set ? String(g.alt_ft) : '';          // wer gerade tippt, wird nicht überschrieben
  }
  function renderLegs() {
    var box = $('plan-legs'), n = calc.legs.length, rows = box.querySelectorAll('.leg:not(.head):not(.total)');
    if (!n) { clear(box); return; }
    var withWind = calc.windUsed, v = calc.legs[0].variation;
    var head = el('div', { class: 'leg head' }, [el('span', { text: 'Nach' }),
      el('span', { text: withWind ? 'MH' : 'MC', title: withWind ? 'Missweisender Steuerkurs, mit Wind gerechnet' : 'Missweisender Kurs, ohne Wind' }),
      el('span', { text: 'NM' }), el('span', { text: 'Zeit' }), el('span', { text: 'Liter' })]);
    var total = el('div', { class: 'leg total' }, [el('span', { class: 'leg-name', text: 'Total' }), el('span'),
      el('span', { class: 'num', text: dec(calc.nm, calc.nm < 10 ? 1 : 0) }), el('span', { class: 'num', text: calc.min === null ? '–' : L.hm(calc.min) }),
      el('span', { class: 'num', text: calc.fuel === null ? '–' : int(calc.fuel) })]);
    var note = el('p', { class: 'small muted', style: 'margin:8px 0 0', text: 'Kurse missweisend, Missweisung rund ' + dec(Math.abs(v), 1) + '° ' + (v >= 0 ? 'Ost' : 'West') + ' (WMM). ' +
      (withWind ? 'Höhenwind der Vorhersage auf ' + windLevels() + ' hPa eingerechnet.' : 'Ohne Wind gerechnet.') + ' Zeit und Treibstoff ohne Rollen, Zuschlag für den Steigflug und Reserve.' });
    if (rows.length !== n) {         // andere Zahl von Abschnitten: neu aufbauen
      clear(box); box.appendChild(head);
      calc.legs.forEach(function (g, i) { box.appendChild(legRow(i)); });
      box.appendChild(total); box.appendChild(note);
      rows = box.querySelectorAll('.leg:not(.head):not(.total)');
    } else { box.replaceChild(head, box.firstChild); box.replaceChild(total, rows[n - 1].nextSibling); box.replaceChild(note, box.lastChild); }
    calc.legs.forEach(function (g, i) { fillLeg(rows[i], g, i); });
  }
  function windLevels() {
    var seen = [];
    calc.legs.forEach(function (g) { if (g.wind && seen.indexOf(g.wind.level) < 0) seen.push(g.wind.level); });
    return seen.length > 1 ? seen.slice(0, -1).join(', ') + ' und ' + seen[seen.length - 1] : String(seen[0]);
  }
  function legAtKm(km) {
    var b = calc.vpath ? calc.vpath.bounds : [0];
    for (var i = 0; i < calc.legs.length; i++) if (km <= b[i + 1] + 1e-6) return i;
    return calc.legs.length - 1;
  }
  function nmAt(km) { return dec(km * KM2NM, 0) + ' NM'; }
  function renderWarn() {
    var box = $('plan-warn'); clear(box);
    var warn = function (text, kind) { box.appendChild(el('div', { class: 'feedback ' + (kind || 'warn'), text: text })); };
    if (!calc.legs.length) return;
    if (calc.windErr) warn(calc.windErr);
    var bad = calc.legs.filter(function (g) { var c = legGap(g); return c !== null && c < 500; });
    var tight = calc.legs.filter(function (g) { var c = legGap(g); return c !== null && c >= 500 && c < 1000; });
    var names = function (list) { return list.map(function (g) { return shortName(g.from) + ' nach ' + shortName(g.to) + (hasSteps() ? ' (' + int(g.alt_ft) + ' ft)' : ''); }).join(', '); };
    if (bad.length) warn('Gelände zu hoch für ' + (hasSteps() ? 'die geplante Höhe' : int(plan.alt_ft) + ' ft') + ' auf: ' + names(bad) + '. Im Streifen von einer Seemeile beidseits der Kurslinie reicht das Gelände bis ' +
      int(Math.max.apply(null, bad.map(function (g) { return g.terrain; })) * M2FT) + ' ft. Höher planen oder die Strecke mit Zwischenpunkten durch das Tal legen.', 'bad');
    if (tight.length) warn('Weniger als 1000 ft über dem höchsten Gelände auf: ' + names(tight) + '.');
    if (D && !D.ready()) warn('Ohne Geländedaten kann der Planer die Höhen nicht prüfen.');
    // Flugbahn: reicht der Steigflug, und kommt sie im Steig- oder Sinkflug dem Gelände zu nahe?
    var vp = calc.vpath, cl = calc.clear;
    if (vp && vp.toc) {
      if (vp.toc.open) warn('Die Strecke ist zu kurz, um mit ' + int(plan.climb) + ' ft/min auf die geplante Höhe zu steigen: erreicht werden ' + int(vp.toc.alt_m * M2FT / 100) * 100 + ' ft.');
      else {
        var late = [];
        for (var li = 1; li < calc.legs.length; li++) {
          var at = vp.bounds[li], have = vp.at(at) * M2FT, g = calc.legs[li];
          if (at < vp.toc.km - 0.3 && have < g.alt_ft - 100) late.push(shortName(g.from) + ' (dort erst ' + int(Math.round(have / 100) * 100) + ' statt ' + int(g.alt_ft) + ' ft)');
        }
        if (late.length) warn('Der Steigflug mit ' + int(plan.climb) + ' ft/min reicht nicht bis ' + late.join(', ') + '. Die Höhe ist nach ' + nmAt(vp.toc.km) + ' erreicht.');
      }
    }
    if (vp && vp.surplus_m > 30) warn('Über dem Ziel ist die Flugbahn noch ' + int(Math.round(vp.surplus_m * M2FT / 100) * 100) + ' ft über dem Platz: der Sinkflug mit ' + int(plan.sink) + ' ft/min kann wegen der gesetzten Höhe erst nach ' +
      nmAt(vp.tod ? vp.tod.km : vp.len) + ' beginnen. Höhe über dem Platz abbauen oder für den letzten Abschnitt eine tiefere Höhe setzen.');
    if (vp && cl) {
      var slope = function (r) {       // nur Stellen im Steig- oder Sinkflug: den Reiseflug prüft schon der Streifen oben
        var mid = (r.from_km + r.to_km) / 2, g = calc.legs[legAtKm(mid)];
        return g && vp.at(mid) * M2FT < g.alt_ft - 60;
      };
      // zusammenhängende Stellen sind ein Hindernis, genannt wird es mit seinem schlechtesten Zustand
      var spots = [], spot = null;
      cl.ranges.forEach(function (r) {
        if (!r.state || !slope(r)) { spot = null; return; }
        var mid = (r.from_km + r.to_km) / 2;
        if (spot && Math.abs(spot.to_km - r.from_km) < 1e-6) { spot.to_km = r.to_km; if (r.state > spot.state) { spot.state = r.state; spot.at = mid; } }
        else { spot = { to_km: r.to_km, state: r.state, at: mid }; spots.push(spot); }
      });
      var where = function (state) {
        return spots.filter(function (o) { return o.state === state; }).map(function (o) { var g = calc.legs[legAtKm(o.at)]; return shortName(g.from) + ' nach ' + shortName(g.to) + ' bei ' + nmAt(o.at); })
          .filter(function (t, i, a) { return a.indexOf(t) === i; }).slice(0, 4).join(', ');
      };
      var hit = where(3), near = where(2), close = where(1);
      if (hit) warn('Im Steig- oder Sinkflug führt die Flugbahn ins Gelände: ' + hit + '. Früher steigen, später sinken oder die Strecke anders legen.', 'bad');
      if (near) warn('Im Steig- oder Sinkflug weniger als 500 ft über dem Gelände unter der Kurslinie: ' + near + '.', 'bad');
      if (close && !hit && !near) warn('Im Steig- oder Sinkflug weniger als 1000 ft über dem Gelände unter der Kurslinie: ' + close + '.');
    }
    var AS = window.AlpiAirspace;
    if (AS && air.rows && air.key === routeKey()) {
      var inside = air.rows.filter(function (r) { return AS.touches(r, altIn(r)) === 'in' && r.type !== 'CTA'; });
      if (inside.length) warn('Auf ' + altText() + ' führt die Kurslinie durch: ' + inside.map(function (r) { return r.type + ' ' + r.name; }).join(', ') + '. Bedingungen und Freigaben gemäss VFR Manual klären oder umfliegen.');
    }
    var dest = plan.wps[plan.wps.length - 1], now = Date.now(), s = A.sunTimes(now, dest.lat, dest.lon);
    if (calc.min !== null && s.dusk && s.dawn && now > s.dawn && now < s.dusk && now + calc.min * 60000 > s.dusk) warn('Bei einem Abflug jetzt läge die Ankunft nach dem Ende der bürgerlichen Dämmerung (' + L.localClock(s.dusk) + ' Uhr am Ziel).');
  }
  function renderCalc() { renderSum(); renderLegs(); renderWarn(); renderCard(); draw3d(); }
  function renderAll() { renderWps(); renderCalc(); drawLine(); renderAirspace(); }

  /* ---------- Karte mit Höhenprofil am unteren Rand ---------- */
  function niceStep(raw) { var p = Math.pow(10, Math.floor(Math.log(raw) / Math.LN10)), f = raw / p; return (f <= 1 ? 1 : f <= 2 ? 2 : f <= 5 ? 5 : 10) * p; }
  function renderCard() {
    var card = $('plan-card'); if (!card || !app) return;
    clear(card);
    if (profileMarker) { profileMarker.remove(); profileMarker = null; }
    if (plan.wps.length < 2 || cardClosed || (app.selectedRoute() && app.settings.tab !== 'plan') || document.body.classList.contains('flying')) { card.hidden = true; return; }
    card.hidden = false;
    var name = plan.name || X.defaultName(plan), vp = calc.vpath;
    card.appendChild(el('div', { class: 'rc-head' }, [el('span', { class: 'shield plan', text: 'PLAN' }), el('h3', { text: name, title: name }),
      el('button', { class: 'icon-btn', type: 'button', 'aria-label': 'Höhenprofil schliessen', title: 'Schliessen', onclick: function () { cardClosed = true; renderCard(); } }, '×')]));
    var facts = el('div', { class: 'rc-facts' }), cl = clearance();
    var f = function (label, value, cls) { facts.appendChild(el('span', null, [label + ' ', el('b', { class: cls || null, text: value })])); };
    f('Distanz', dec(calc.nm, calc.nm < 100 ? 1 : 0) + ' NM');
    if (calc.min !== null) f('Flugzeit', L.hm(calc.min));
    f('Flughöhe', altText());
    if (vp && vp.toc && !vp.toc.open && vp.toc.km > 0.5) f('Steigflug bis', nmAt(vp.toc.km));
    if (vp && vp.tod && vp.len - vp.tod.km > 0.5) f('Sinkflug ab', nmAt(vp.tod.km));
    if (calc.terrainMax !== null) f('Gelände bis', app.elevBoth(calc.terrainMax), cl !== null && cl < 500 ? 'bad' : null);
    card.appendChild(facts);
    var prof = el('div', { class: 'profile' }); card.appendChild(prof);
    card.appendChild(el('div', { class: 'profile-cap' }, [el('span', { text: shortName(plan.wps[0]) }),
      el('span', { text: 'Flugbahn und Gelände, gelb unter 1000 ft, rot unter 500 ft Abstand' }), el('span', { text: shortName(plan.wps[plan.wps.length - 1]) })]));
    drawProfile(prof);
  }
  function drawProfile(box) {
    var pr = calc.profile, vp = calc.vpath, cl = calc.clear;
    if (!pr || !pr.elev.length) { box.appendChild(el('div', { class: 'profile-wait', text: D && D.ready() ? 'Das Geländeprofil wird gerechnet …' : 'Ohne Geländedaten gibt es kein Profil.' })); return; }
    var W = Math.max(260, Math.round(box.clientWidth || 560)), H = 118, mL = 44, mR = 8, mT = 14, mB = 6, iw = W - mL - mR, ih = H - mT - mB;
    var ft = app.settings.unit === 'ft', k = ft ? M2FT : 1;
    var elev = pr.elev.map(function (v) { return v === null || !isFinite(v) ? 0 : v; }), n = elev.length;
    var len = pr.len > 0 ? pr.len : 1, cruise = plan.alt_ft / M2FT, sloped = !!(vp && vp.x.length > 1);
    var bahn = sloped && vp.pts.length > 1 ? vp.pts : [{ km: 0, alt_m: cruise }, { km: len, alt_m: cruise }];      // Knickpunkte der Flugbahn
    var pathAt = function (km) { return sloped ? vp.at(km) : cruise; };
    var lo = Math.min.apply(null, elev), hi = Math.max(Math.max.apply(null, elev), Math.max.apply(null, bahn.map(function (p) { return p.alt_m; }))), span = Math.max(300, hi - lo);
    var y0 = Math.max(0, lo - span * 0.08), y1 = hi + span * 0.16;
    var KX = function (km) { return mL + clamp(km / len, 0, 1) * iw; };
    var PX = function (i) { return KX(pr.dist[i]); };
    var PY = function (m) { return mT + (1 - (m - y0) / (y1 - y0)) * ih; };
    var svg = svgEl('svg', { viewBox: '0 0 ' + W + ' ' + H, width: W, height: H, role: 'img', 'aria-label': 'Höhenprofil der geplanten Route mit der Flugbahn' });
    var stepU = niceStep((y1 - y0) * k / 4.2), u0 = Math.ceil(y0 * k / stepU) * stepU;
    for (var u = u0; u <= y1 * k - stepU * 0.15; u += stepU) {
      var gy = PY(u / k);
      svg.appendChild(svgEl('line', { class: 'p-grid', x1: mL, x2: W - mR, y1: gy, y2: gy }));
      var t = svgEl('text', { x: mL - 5, y: gy + 3.5, 'text-anchor': 'end' }); t.textContent = String(Math.round(u)); svg.appendChild(t);
    }
    var unitT = svgEl('text', { x: 2, y: 9 }); unitT.textContent = ft ? 'ft' : 'm ü. M.'; svg.appendChild(unitT);
    var d = 'M' + PX(0).toFixed(1) + ' ' + PY(elev[0]).toFixed(1);
    for (var i = 1; i < n; i++) d += 'L' + PX(i).toFixed(1) + ' ' + PY(elev[i]).toFixed(1);
    var area = d + 'L' + PX(n - 1).toFixed(1) + ' ' + (mT + ih) + 'L' + PX(0).toFixed(1) + ' ' + (mT + ih) + 'Z';
    svg.appendChild(svgEl('path', { class: 'p-area', d: area }));
    // Gelände, dem die Flugbahn zu nahe kommt: alles, was höher reicht als 1000 ft unter der Bahn. Gelb unter 1000 ft Abstand, rot unter 500 ft.
    var margin = 1000 / M2FT, caps = { 1: '', 2: '' };
    (cl ? cl.ranges : []).forEach(function (r) {
      if (!r.state) return;
      var xa = KX(r.from_km), xb = KX(r.to_km);
      if (xb - xa < 2) { var mid = (xa + xb) / 2; xa = mid - 1; xb = mid + 1; }
      var c = 'M' + xa.toFixed(1) + ' ' + PY(pathAt(r.from_km) - margin).toFixed(1);
      bahn.forEach(function (p) { if (p.km > r.from_km && p.km < r.to_km) c += 'L' + KX(p.km).toFixed(1) + ' ' + PY(p.alt_m - margin).toFixed(1); });
      caps[r.state >= 2 ? 2 : 1] += c + 'L' + xb.toFixed(1) + ' ' + PY(pathAt(r.to_km) - margin).toFixed(1) + 'L' + xb.toFixed(1) + ' -4L' + xa.toFixed(1) + ' -4Z';
    });
    [1, 2].forEach(function (st) {
      if (!caps[st]) return;
      var clipId = 'plan-clip-' + (++clipSeq), clip = svgEl('clipPath', { id: clipId });
      clip.appendChild(svgEl('path', { d: caps[st] }));
      svg.appendChild(clip);
      svg.appendChild(svgEl('path', { class: st === 2 ? 'p-hit' : 'p-tight', d: area, 'clip-path': 'url(#' + clipId + ')' }));
    });
    svg.appendChild(svgEl('path', { class: 'p-line', d: d }));
    // Wegpunkte
    var line = L.lineOf(coords());
    line.cum.forEach(function (c, wi) {
      if (wi === 0 || wi === line.cum.length - 1 || !line.len) return;
      var wx = mL + c / line.len * iw;
      var tick = svgEl('line', { class: 'p-grid', x1: wx, x2: wx, y1: mT, y2: mT + ih, 'stroke-dasharray': '2 3' });
      svg.appendChild(tick);
      var lab = svgEl('text', { x: clamp(wx, mL + 14, W - mR - 14), y: mT - 4, 'text-anchor': 'middle' }); lab.textContent = String(wi + 1); svg.appendChild(lab);
    });
    // Flugbahn: Stufen, dazwischen Steig- und Sinkflug
    var pd = '';
    bahn.forEach(function (p, bi) { pd += (bi ? 'L' : 'M') + KX(p.km).toFixed(1) + ' ' + PY(p.alt_m).toFixed(1); });
    svg.appendChild(svgEl('path', { class: 'p-path', d: pd }));
    var flats = [];                         // waagrechte Stücke bekommen ihre Höhe angeschrieben, wo der Platz reicht
    for (var b = 1; b < bahn.length; b++) {
      var p0 = bahn[b - 1], p1 = bahn[b], prev = flats[flats.length - 1];
      if (Math.abs(p1.alt_m - p0.alt_m) > 1.5) continue;
      if (prev && Math.abs(prev.to - p0.km) < 1e-6 && Math.abs(prev.alt - p0.alt_m) < 1.5) prev.to = p1.km; else flats.push({ from: p0.km, to: p1.km, alt: p0.alt_m });
    }
    flats.forEach(function (s, si) {
      var xa = KX(s.from), xb = KX(s.to); if (xb - xa < 58) return;
      var at = svgEl('text', { class: 'p-reftext', x: ((xa + xb) / 2).toFixed(1), y: (PY(s.alt) - 4.5).toFixed(1), 'text-anchor': 'middle' });
      at.textContent = (flats.length === 1 && xb - xa > 150 ? 'Flughöhe ' : '') + int(Math.round(s.alt * M2FT / 10) * 10) + ' ft'; svg.appendChild(at);
    });
    var cur = svgEl('line', { class: 'p-cursor', x1: 0, x2: 0, y1: mT, y2: mT + ih, visibility: 'hidden' });
    svg.appendChild(cur);
    var dot = svgEl('circle', { class: 'p-dot', r: 3.5, cx: 0, cy: 0, visibility: 'hidden' });
    svg.appendChild(dot);
    box.appendChild(svg);
    var tip = el('div', { class: 'p-tip', hidden: '' }); box.appendChild(tip);
    var move = function (ev) {
      var rect = svg.getBoundingClientRect(), px = (ev.touches ? ev.touches[0].clientX : ev.clientX) - rect.left;
      var frac = clamp((px * (W / rect.width) - mL) / iw, 0, 1), idx = Math.round(frac * (n - 1)), cx = PX(idx), km = pr.dist[idx];
      var bahnM = pathAt(km), gap = (bahnM - elev[idx]) * M2FT;
      cur.setAttribute('x1', cx); cur.setAttribute('x2', cx); cur.setAttribute('visibility', 'visible');
      dot.setAttribute('cx', cx); dot.setAttribute('cy', PY(bahnM)); dot.setAttribute('visibility', 'visible');
      tip.hidden = false;
      tip.textContent = dec(km * KM2NM, 1) + ' NM  ·  Gelände ' + app.elevLabel(elev[idx]) + '  ·  Flugbahn ' + int(Math.round(bahnM * M2FT / 10) * 10) + ' ft, ' +
        (gap >= 0 ? int(gap) + ' ft darüber' : int(-gap) + ' ft darunter');
      var half = Math.min(rect.width / 2, tip.offsetWidth / 2 + 2);
      tip.style.left = clamp(cx / W * rect.width, half, rect.width - half) + 'px';
      var p = pr.pts[idx];
      if (!profileMarker) profileMarker = new maplibregl.Marker({ element: el('div', { class: 'dot-marker' }) }).setLngLat(p).addTo(map); else profileMarker.setLngLat(p);
    };
    var leave = function () { cur.setAttribute('visibility', 'hidden'); dot.setAttribute('visibility', 'hidden'); tip.hidden = true; if (profileMarker) { profileMarker.remove(); profileMarker = null; } };
    svg.addEventListener('mousemove', move); svg.addEventListener('mouseleave', leave);
    svg.addEventListener('touchstart', move, { passive: true }); svg.addEventListener('touchmove', move, { passive: true }); svg.addEventListener('touchend', leave);
  }
  var clipSeq = 0;

  /* ---------- Suche nach Wegpunkten ---------- */
  function parseCoord(q) {
    var s = String(q || '').trim().toUpperCase(), m, lat, lon;
    if ((m = s.match(/^(\d{2})(\d{2})([NS])\s*(\d{3})(\d{2})([EW])$/))) {
      lat = (+m[1] + +m[2] / 60) * (m[3] === 'S' ? -1 : 1); lon = (+m[4] + +m[5] / 60) * (m[6] === 'W' ? -1 : 1);
    } else if ((m = s.match(/^(2\d{6})(?:[.,]\d+)?[\s;\/]+(1\d{6})(?:[.,]\d+)?$/))) {
      var ll = L.fromLV95(+m[1], +m[2]); lon = ll[0]; lat = ll[1];
    } else if ((m = s.match(/^(\d{1,2})[° ]\s*(\d{1,2})['′ ]\s*(?:(\d{1,2}(?:[.,]\d+)?)["″]?)?\s*([NS])[\s,]+(\d{1,3})[° ]\s*(\d{1,2})['′ ]\s*(?:(\d{1,2}(?:[.,]\d+)?)["″]?)?\s*([EW])$/))) {
      var num = function (t) { return t ? parseFloat(t.replace(',', '.')) : 0; };
      lat = (+m[1] + +m[2] / 60 + num(m[3]) / 3600) * (m[4] === 'S' ? -1 : 1); lon = (+m[5] + +m[6] / 60 + num(m[7]) / 3600) * (m[8] === 'W' ? -1 : 1);
    } else if ((m = s.match(/^(-?\d{1,3}[.,]\d+)\s*[,; ]\s*(-?\d{1,3}[.,]\d+)$/))) {
      lat = parseFloat(m[1].replace(',', '.')); lon = parseFloat(m[2].replace(',', '.'));
      if (lat < lon && lon > 40 && lon <= 90) { var sw = lat; lat = lon; lon = sw; }      // «8.34 46.56»: Länge zuerst
    } else return null;
    if (!isFinite(lat) || !isFinite(lon) || Math.abs(lat) > 90 || Math.abs(lon) > 180) return null;
    return { lon: lon, lat: lat };
  }
  function setupSearch() {
    var input = $('plan-search'), ul = $('plan-results'), items = [], active = -1, token = 0, abort = null;
    var hide = function () { ul.hidden = true; input.setAttribute('aria-expanded', 'false'); active = -1; };
    var show = function (list, pending) {
      items = list; active = -1; clear(ul);
      list.forEach(function (it, i) {
        ul.appendChild(el('li', { role: 'option', id: 'pr-' + i, 'aria-selected': 'false', onmousedown: function (ev) { ev.preventDefault(); choose(i); } }, [
          el('span', { class: 'r-kind', text: it.kind }), el('span', { class: 'r-name', text: it.name }), el('span', { class: 'r-extra', text: it.elev !== undefined ? app.elevLabel(it.elev) : (it.extra || '') })]));
      });
      if (!list.length) ul.appendChild(el('li', { class: 'r-empty', text: pending ? 'Suche bei swisstopo …' : 'Nichts gefunden.' }));
      ul.hidden = false; input.setAttribute('aria-expanded', 'true');
    };
    var choose = function (i) {
      var it = items[i]; if (!it || !it.pt) return;
      hide(); input.value = ''; items = []; token++;
      addPoint(it.pt);
      if (plan.wps.length === 1) app.cam.ease({ center: [it.pt.lon, it.pt.lat], zoom: Math.max(map.getZoom(), 9) }, 1300); else fit();
    };
    var mark = function (i) {
      var lis = ul.querySelectorAll('li[role="option"]'); if (!lis.length) return;
      active = (i + lis.length) % lis.length;
      Array.prototype.forEach.call(lis, function (li, k) { li.setAttribute('aria-selected', String(k === active)); });
      L.reveal(lis[active]);
    };
    var stale = false;              // der Text hat sich geändert, die Trefferliste gehört noch zum alten Text
    var search = function () {
      stale = false;
      var q = input.value.trim(), my = ++token;
      if (!q) { items = []; hide(); return; }
      var c = parseCoord(q), local = [];
      if (c) local.push({ kind: 'Koordinate', name: L.coordText(c.lon, c.lat), extra: '', pt: { lon: c.lon, lat: c.lat, name: (nearName(c.lon, c.lat) || {}).name || 'Wegpunkt ' + (plan.wps.length + 1), kind: 'coord', elev_m: null } });
      local = local.concat(app.search.local(q, true));
      var remote = !c && app.swisstopo() && q.length >= 3;
      show(local, remote);
      if (!remote) return;
      if (abort) { try { abort.abort(); } catch (e) { /* egal */ } }
      abort = window.AbortController ? new AbortController() : null;
      app.search.remote(q, abort ? abort.signal : undefined).then(function (found) {
        if (my !== token) return;
        var seen = {}; local.forEach(function (it) { seen[L.norm(it.name)] = true; });
        show(local.concat(found.filter(function (it) { if (seen[it.n]) return false; seen[it.n] = true; return true; })).slice(0, 12), false);
      }).catch(function () { if (my === token && !local.length) show([], false); });
    };
    var run = L.debounce(search, 180);
    input.addEventListener('input', function () { stale = true; run(); });
    input.addEventListener('focus', function () { if (input.value.trim()) { stale = true; run(); } });
    input.addEventListener('blur', function () { setTimeout(hide, 130); });
    input.addEventListener('keydown', function (ev) {
      if (ev.key === 'ArrowDown') { ev.preventDefault(); mark(active + 1); }
      else if (ev.key === 'ArrowUp') { ev.preventDefault(); mark(active - 1); }
      else if (ev.key === 'Enter') {
        ev.preventDefault();
        if (stale) { run.cancel(); search(); }          // schnell getippt und gleich Enter: zuerst zum jetzigen Text suchen
        choose(active >= 0 ? active : 0);
      }
      else if (ev.key === 'Escape') { hide(); ev.stopPropagation(); }
    });
  }

  /* ---------- Speichern, Laden, Export, Import ---------- */
  function account() { return window.AlpiAccount || null; }
  function saveRoute() {
    if (plan.wps.length < 2) { say('warn', 'Eine Route braucht mindestens einen Start und ein Ziel.'); return; }
    var acc = account(); if (!acc) { say('bad', 'Der Speicher ist nicht verfügbar.'); return; }
    if (!plan.name) { plan.name = X.defaultName(plan); $('plan-name').value = plan.name; }
    if (!plan.id) plan.id = L.uid();
    saveDraft();
    var b = $('plan-save'); b.disabled = true;
    acc.routes.save({ id: plan.id, name: plan.name, tas: plan.tas, burn: plan.burn, alt_ft: plan.alt_ft, climb: plan.climb, sink: plan.sink, wind: plan.wind, wps: plan.wps, nm: Math.round(calc.nm) }).then(function (res) {
      b.disabled = false;
      say(res.error ? 'warn' : 'good', 'Route «' + plan.name + '» gespeichert' + (res.cloud ? ', sie liegt auch ' + (res.where || 'in deinem Konto') + '.'
        : res.error ? ' auf diesem Gerät. Der Abgleich ist fehlgeschlagen: ' + res.error
        : acc.mode() === 'firebase' ? ' auf diesem Gerät. Wenn du dich im Bereich «Konto» anmeldest, ist sie auf allen deinen Geräten da.' : ' auf diesem Gerät.'));
      renderSaved();
    }, function (e) { b.disabled = false; say('bad', 'Speichern fehlgeschlagen: ' + (e && e.message ? e.message : e)); });
  }
  /* Löschen in zwei Klicks: der erste macht aus dem Knopf «Löschen?», der zweite löscht. Welche Route gerade so dasteht, steht hier und
   * nicht im Knopf: wird die Liste dazwischen neu gezeichnet (Abgleich mit dem Konto), gilt der zweite Klick trotzdem. */
  var armedDel = null, armedBtn = null, armedTimer = 0;
  function delLook(b, on) {
    clear(b);
    if (on) { b.textContent = 'Löschen?'; b.classList.add('danger'); b.title = 'Nochmals klicken, um zu löschen'; }
    else { b.appendChild(L.icon('trash')); b.classList.remove('danger'); b.title = 'Löschen'; }
  }
  function renderSaved() {
    var box = $('plan-saved'), acc = account(); if (!box) return;
    clear(box);
    var list = acc ? acc.routes.list() : [];
    if (!list.length) { box.appendChild(el('p', { class: 'small muted', text: 'Noch keine gespeicherte Route. «Speichern» legt die aktuelle Route hier ab.' })); return; }
    list.forEach(function (r) {
      var del = el('button', { class: 'icon-btn', type: 'button', title: 'Löschen', 'aria-label': 'Route ' + r.name + ' löschen' }, [L.icon('trash')]);
      if (armedDel === r.id) { delLook(del, true); armedBtn = del; }
      del.addEventListener('click', function () {
        clearTimeout(armedTimer);
        if (armedDel !== r.id) {
          if (armedBtn) delLook(armedBtn, false);
          armedDel = r.id; armedBtn = del; delLook(del, true);
          armedTimer = setTimeout(function () { if (armedBtn) delLook(armedBtn, false); armedDel = null; armedBtn = null; }, 3500);
          return;
        }
        armedDel = null; armedBtn = null;
        acc.routes.remove(r.id).then(function () { if (plan.id === r.id) plan.id = null; renderSaved(); say('', 'Route «' + r.name + '» gelöscht.'); }, function () { renderSaved(); });
      });
      var when = r.updated ? L.localDay(r.updated) : '';
      box.appendChild(el('div', { class: 'saved-row' + (plan.id === r.id ? ' current' : '') }, [
        el('button', { class: 'pick', type: 'button', title: 'Route laden', onclick: function () { setRoute(r); say('', 'Route «' + r.name + '» geladen.'); } }, [
          el('b', { text: r.name || 'Route' }),
          el('small', { text: (r.wps ? r.wps.length : 0) + ' Punkte' + (r.nm ? ' · ' + int(r.nm) + ' NM' : '') + (when ? ' · ' + when : '') })]),
        r.cloud ? el('span', { class: 'cloud', text: acc.tag(), title: 'Liegt auch online und ist auf deinen anderen Geräten verfügbar' }) : null,
        del
      ]));
    });
  }
  L.on('routes-changed', renderSaved); L.on('account', renderSaved);
  function exportAs(f) {
    if (plan.wps.length < 2) { say('warn', 'Für den Export braucht die Route mindestens zwei Punkte.'); return; }
    var r = route(), name = X.fileName(r, f.ext);
    L.saveFile(name, f.make(r), f.mime).then(function (saved) {
      say(saved ? 'good' : 'bad', saved ? 'Datei ' + saved + ' erstellt. ' + (saved !== name ? 'Im Artefakt kommt sie in ein ZIP-Archiv verpackt, darin liegt ' + name + '. ' : '') + importHint(f.id) : 'Die Datei konnte nicht gespeichert werden.');
    });
  }
  function importHint(id) {
    if (id === 'fpl') return 'In ForeFlight: Datei teilen und «In ForeFlight öffnen» wählen. Garmin Pilot und Garmin-Geräte lesen sie ebenfalls.';
    if (id === 'gpx') return 'ForeFlight, SkyDemon und Air Navigation Pro öffnen GPX direkt aus der Dateiablage oder aus einer E-Mail.';
    if (id === 'kml') return 'Google Earth öffnet die Datei direkt, ForeFlight zeigt sie als eigene Kartenebene.';
    return 'Mit «Route importieren» lässt sie sich wieder einlesen.';
  }
  function setupExport() {
    var box = $('plan-export'); clear(box);
    X.FORMATS.forEach(function (f) {
      box.appendChild(el('button', { class: 'btn', type: 'button', 'data-format': f.id, onclick: function () { exportAs(f); } }, [el('span', { text: f.label }), el('small', { text: f.hint })]));
    });
    // Der Link mit eigenem Schema öffnet die App auf dem Gerät. Im Artefakt sind solche Links gesperrt, dort bleibt die Datei.
    if (!app.artifact) box.appendChild(el('a', { class: 'btn', id: 'plan-foreflight', href: '#', onclick: function (ev) {
      if (plan.wps.length < 2) { ev.preventDefault(); say('warn', 'Für ForeFlight braucht die Route mindestens zwei Punkte.'); return; }
      this.href = X.foreflightUrl(route());
      say('', 'Der Link öffnet die Route in ForeFlight, wenn die App auf diesem Gerät installiert ist (iPad oder iPhone).');
    } }, [el('span', { text: 'In ForeFlight öffnen' }), el('small', { text: 'direkt auf iPad oder iPhone' })]));
    box.appendChild(el('button', { class: 'btn', id: 'plan-copy', type: 'button', onclick: function () {
      if (plan.wps.length < 2) { say('warn', 'Die Route braucht mindestens zwei Punkte.'); return; }
      var text = X.routeString(route());
      L.copyText(text).then(function (ok) { say(ok ? 'good' : 'warn', ok ? 'Routentext kopiert: ' + text : 'Kopieren nicht möglich. Routentext: ' + text); });
    } }, [el('span', { text: 'Routentext kopieren' }), el('small', { text: 'zum Einfügen in ForeFlight, SkyDemon oder den Flugplan' })]));
    $('plan-import').addEventListener('change', function () {
      var file = this.files && this.files[0], input = this; if (!file) return;
      if (file.size > 3 * 1024 * 1024) { say('bad', 'Die Datei ist zu gross für eine Route.'); input.value = ''; return; }
      var rd = new FileReader();
      rd.onload = function () {
        try {
          var r = X.parse(String(rd.result || ''), file.name);
          setRoute({ name: r.name, tas: r.tas || plan.tas, burn: (r.burn === undefined || r.burn === null) ? plan.burn : r.burn, alt_ft: r.alt_ft || plan.alt_ft,
            climb: r.climb || plan.climb, sink: r.sink || plan.sink, wind: plan.wind, wps: r.wps });
          say('good', 'Route «' + (plan.name || file.name) + '» mit ' + plan.wps.length + ' Wegpunkten eingelesen.');
        } catch (e) { say('bad', e && e.message ? e.message : 'Die Datei ist nicht lesbar.'); }
        input.value = '';
      };
      rd.onerror = function () { say('bad', 'Die Datei konnte nicht gelesen werden.'); input.value = ''; };
      rd.readAsText(file);
    });
  }

  /* ---------- Start ---------- */
  function start(a) {
    app = a; map = a.map;
    addLayers();
    syncInputs(); setupSearch(); setupExport();
    $('plan-name').addEventListener('input', function () { plan.name = this.value.slice(0, 60); saveDraft(); renderCard(); });
    var numField = function (id, key, lo, hi) {
      $(id).addEventListener('input', function () {
        var v = parseFloat(String(this.value).replace(',', '.'));
        if (!isFinite(v) || v < lo || v > hi) return;
        plan[key] = key === 'burn' ? v : Math.round(v); saveDraft(); L.emit('plan-changed'); compute();
        if (key === 'alt_ft') renderAirspace();
      });
      $(id).addEventListener('change', function () { this.value = String(plan[key]); });
    };
    numField('plan-tas', 'tas', 40, 400); numField('plan-burn', 'burn', 0, 500); numField('plan-alt', 'alt_ft', 500, 19500);
    numField('plan-climb', 'climb', 100, 3000); numField('plan-sink', 'sink', 100, 3000);
    $('plan-wind').addEventListener('change', function () { plan.wind = this.checked; saveDraft(); compute(); });
    $('plan-pick').addEventListener('click', function () { if (picking) { stopPicking(); say('', ''); } else startPicking(); });
    $('plan-save').addEventListener('click', saveRoute);
    $('plan-fly').addEventListener('click', function () {
      if (plan.wps.length < 2) { say('warn', 'Zum Abfliegen braucht die Route mindestens zwei Punkte.'); return; }
      stopPicking(); L.emit('plan-fly', route());
    });
    $('plan-reverse').addEventListener('click', function () {
      if (plan.wps.length < 2) return;
      var alts = plan.wps.slice(0, -1).map(function (w) { return w.alt_ft; }).reverse();          // Höhe je Abschnitt, in der neuen Reihenfolge
      plan.wps.reverse();
      plan.wps.forEach(function (w, i) { if (okAlt(alts[i])) w.alt_ft = alts[i]; else delete w.alt_ft; });
      changed(); say('', 'Die Route läuft jetzt in der Gegenrichtung.');
    });
    $('plan-new').addEventListener('click', function () { stopPicking(); plan = blank(plan); syncInputs(); say('', ''); changed(); });
    L.on('layout', function () { if (!$('plan-card').hidden) renderCard(); });
    map.on('zoomend', function () { placeMids(); });          // die Griffe der Abschnitte zeigen sich nur, wo der Abschnitt im Bild lang genug ist
    L.on('route-selected', function () { renderCard(); });
    L.on('flying', function () { renderCard(); });
    L.on('routes3d', function () { draw3d(); });
    L.on('wx-metar', L.debounce(renderWps, 200)); L.on('wx-est', L.debounce(renderWps, 200));
    plan.wps.forEach(fillElevation);
    renderWps(); drawMarkers(); renderSaved(); run();
  }
  L.onApp(start);

  window.AlpiPlan = { get: function () { return plan; }, route: route, set: setRoute, add: addPoint, calc: function () { return calc; }, parseCoord: parseCoord, fit: fit, clean: clean,
    airspace: function () { return air; } };
})();
