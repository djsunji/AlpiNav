/* AlpiNav – Routenplaner (window.AlpiPlan): Wegpunkte setzen, Flugdurchführungsplan rechnen, Geländeprofil,
 * Lufträume entlang der Strecke, Speichern, Export und Import. */
(function () {
  'use strict';
  var L = window.AlpiLib, A = window.AlpiAero, X = window.AlpiExport, D = window.AlpiDem, maplibregl = window.maplibregl;
  var $ = L.$, el = L.el, svgEl = L.svgEl, clear = L.clear, int = L.int, dec = L.dec, store = L.store, clamp = L.clamp;
  var M2FT = L.M2FT, KM2NM = L.KM2NM;
  var BOLD = 'KlokanTech Noto Sans Bold';
  var LINE = '#b5127a';
  var app = null, map = null;
  var markers = [], picking = false, cardClosed = false, seq = 0, lastDrag = 0, profileMarker = null;
  var terrainCache = {}, profileCache = { key: '', data: null }, air = { key: '', rows: null, state: '' };
  var calc = { legs: [], nm: 0, min: 0, fuel: 0, terrainMax: null, profile: null, windUsed: false, windErr: '' };

  /* ---------- Route als Daten ---------- */
  function blank(keep) { return { id: null, name: '', tas: keep ? keep.tas : 100, burn: keep ? keep.burn : 30, alt_ft: keep ? keep.alt_ft : 6500, wind: keep ? keep.wind : false, wps: [] }; }
  function clean(o) {
    var p = blank();
    if (!o || typeof o !== 'object') return p;
    p.id = typeof o.id === 'string' && o.id ? o.id.slice(0, 40) : null;
    p.name = String(o.name || '').slice(0, 60);
    if (isFinite(o.tas) && +o.tas >= 40 && +o.tas <= 400) p.tas = Math.round(+o.tas);
    if (isFinite(o.burn) && o.burn !== null && +o.burn >= 0 && +o.burn <= 500) p.burn = +o.burn;
    if (isFinite(o.alt_ft) && +o.alt_ft >= 500 && +o.alt_ft <= 19500) p.alt_ft = Math.round(+o.alt_ft);
    p.wind = !!o.wind;
    (Array.isArray(o.wps) ? o.wps : []).slice(0, 60).forEach(function (w) {
      if (!w || !isFinite(w.lon) || !isFinite(w.lat) || w.lon === null || w.lat === null || Math.abs(+w.lat) > 90 || Math.abs(+w.lon) > 180) return;
      p.wps.push({ name: String(w.name || 'Wegpunkt').slice(0, 60), id: /^[A-Z]{4}$/.test(w.id || '') ? w.id : undefined, kind: typeof w.kind === 'string' ? w.kind.slice(0, 12) : undefined,
        lon: +w.lon, lat: +w.lat, elev_m: (w.elev_m !== null && w.elev_m !== undefined && isFinite(w.elev_m)) ? +w.elev_m : null });
    });
    return p;
  }
  var plan = clean(store.get('plan', null));
  var saveDraft = L.debounce(function () { store.set('plan', plan); }, 300);
  function route() { return { name: plan.name || X.defaultName(plan), tas: plan.tas, burn: plan.burn, alt_ft: plan.alt_ft, wps: plan.wps }; }
  function coords() { return plan.wps.map(function (w) { return [w.lon, w.lat]; }); }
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
    calc = { legs: legsOf(), nm: 0, min: 0, fuel: 0, terrainMax: null, profile: profileCache.key === routeKey() ? profileCache.data : null, windUsed: false, windErr: '' };
    totals(); renderAll();
    if (!calc.legs.length) { renderAirspace(); return; }
    // Höhenwind
    if (plan.wind) {
      var W = window.AlpiWx;
      if (!W || app.artifact) { calc.windErr = 'Im Artefakt gibt es keinen Höhenwind, gerechnet wird ohne Wind.'; renderCalc(); }
      else {
        W.windsAt(calc.legs.map(function (g) { return g.mid; }), plan.alt_ft).then(function (list) {
          if (my !== seq) return;
          if (!list.some(function (w) { return w; })) throw new Error('leer');
          applyWind(list); totals(); renderCalc(); drawLine();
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
        var key = routeKey();
        D.profile(coords(), 260).then(function (p) {
          profileCache = { key: key, data: p };
          if (my !== seq) return;
          calc.profile = p; renderCard();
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
    air.rows.forEach(function (r) { box.appendChild(AS.rowNode(r, plan.alt_ft)); });
    box.appendChild(el('p', { class: 'small muted', style: 'margin-top:8px', text: 'Rot: die geplante Flughöhe von ' + int(plan.alt_ft) + ' ft liegt in diesem Luftraum. Quelle: BAZL über geo.admin.ch. Gefahren- und Sperrgebiete sowie das DABS sind nicht berücksichtigt.' }));
  }

  /* ---------- Karte: Kurslinie und Wegpunkte ---------- */
  function lineData() {
    var f = [], c = coords();
    if (c.length >= 2) f.push({ type: 'Feature', geometry: { type: 'LineString', coordinates: c }, properties: { kind: 'line' } });
    calc.legs.forEach(function (g) {
      if (g.km < 1.5) return;
      f.push({ type: 'Feature', geometry: { type: 'LineString', coordinates: [g.a, g.b] }, properties: { kind: 'leg', label: deg(g.mh) + '  ' + dec(g.nm, g.nm < 10 ? 1 : 0).replace(',0', '') + ' NM' } });
    });
    return { type: 'FeatureCollection', features: f };
  }
  function addLayers() {
    map.addSource('plan', { type: 'geojson', data: lineData() });
    var before = map.getLayer('route-wps') ? 'route-wps' : undefined;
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
  function drawMarkers() {
    markers.forEach(function (m) { m.remove(); }); markers = [];
    plan.wps.forEach(function (w, i) {
      var node = el('div', { class: 'wp-marker', text: String(i + 1), title: w.name + ' (ziehen zum Verschieben)', 'data-wp': String(i) });
      var m = new maplibregl.Marker({ element: node, draggable: true }).setLngLat([w.lon, w.lat]).addTo(map);
      m.on('drag', function () {
        var p = m.getLngLat(), s = map.getSource('plan'); if (!s) return;
        var c = coords(); c[i] = [p.lng, p.lat];
        s.setData({ type: 'FeatureCollection', features: [{ type: 'Feature', geometry: { type: 'LineString', coordinates: c }, properties: { kind: 'line' } }] });
      });
      m.on('dragend', function () {
        lastDrag = Date.now();
        var p = m.getLngLat(), near = nearName(p.lng, p.lat);
        plan.wps[i] = { name: near ? near.name : 'Wegpunkt ' + (i + 1), id: near && near.id ? near.id : undefined, kind: near ? near.kind : 'coord', lon: near && near.snap ? near.lon : p.lng, lat: near && near.snap ? near.lat : p.lat, elev_m: near && near.snap ? near.elev_m : null };
        fillElevation(plan.wps[i]);
        changed();
      });
      markers.push(m);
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
    if (c.length === 1) { map.easeTo({ center: c[0], zoom: Math.max(map.getZoom(), 9.5), duration: 900 }); return; }
    var x0 = 180, y0 = 90, x1 = -180, y1 = -90;
    c.forEach(function (p) { x0 = Math.min(x0, p[0]); y0 = Math.min(y0, p[1]); x1 = Math.max(x1, p[0]); y1 = Math.max(y1, p[1]); });
    map.fitBounds([[x0, y0], [x1, y1]], { padding: { top: app.wide() ? 100 : 120, right: 80, bottom: app.wide() ? 330 : 320, left: 60 }, pitch: 35, bearing: 0, maxZoom: 11.5, duration: 1300 });
  }

  /* ---------- Wegpunkte ändern ---------- */
  function changed(opts) {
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
    if (index === undefined) plan.wps.push(w); else plan.wps.splice(index, 0, w);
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
    setRoute({ name: r.id + ' ' + r.name, tas: plan.tas, burn: plan.burn, wind: plan.wind, alt_ft: clamp(Math.ceil((top + 1000) / 500) * 500, 2000, 19500),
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
      ol.appendChild(el('li', { class: 'wp' }, [
        el('button', { class: 'wp-n', type: 'button', text: String(i + 1), title: 'Auf der Karte zeigen', 'aria-label': 'Wegpunkt ' + (i + 1) + ' auf der Karte zeigen',
          onclick: function () { map.easeTo({ center: [w.lon, w.lat], zoom: Math.max(map.getZoom(), 10.5), duration: 900 }); if (!app.wide()) app.setPanel(false); } }),
        el('span', { class: 'wp-text' }, [name, el('span', { class: 'wp-sub', text: role + (w.elev_m !== null && w.elev_m !== undefined ? ' · ' + app.elevLabel(w.elev_m) : '') + ' · ' + X.icaoCoord(w.lat, w.lon) })]),
        wxChip(w),
        el('span', { class: 'wp-btns' }, [
          btn('up', 'Nach oben', function () { plan.wps.splice(i - 1, 0, plan.wps.splice(i, 1)[0]); changed(); }, i === 0),
          btn('down', 'Nach unten', function () { plan.wps.splice(i + 1, 0, plan.wps.splice(i, 1)[0]); changed(); }, i === n - 1),
          btn('trash', 'Entfernen', function () { plan.wps.splice(i, 1); changed(); })
        ])
      ]));
    });
  }
  function fact(k, v, unit, sub, cls) {
    return el('div', null, [el('span', { class: 'k', text: k }), el('span', { class: 'v' + (cls ? ' ' + cls : '') }, [v, unit ? el('small', { text: unit }) : null]), el('span', { class: 's', text: sub || '\u00a0' })]);
  }
  function clearance() {            // Abstand der Flughöhe zum höchsten Gelände im Streifen, in Fuss
    return calc.terrainMax === null ? null : plan.alt_ft - calc.terrainMax * M2FT;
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
  function renderLegs() {
    var box = $('plan-legs'); clear(box);
    if (!calc.legs.length) return;
    var withWind = calc.windUsed;
    box.appendChild(el('div', { class: 'leg head' }, [el('span', { text: 'Nach' }),
      el('span', { text: withWind ? 'MH' : 'MC', title: withWind ? 'Missweisender Steuerkurs, mit Wind gerechnet' : 'Missweisender Kurs, ohne Wind' }),
      el('span', { text: 'NM' }), el('span', { text: 'Zeit' }), el('span', { text: 'Liter' })]));
    calc.legs.forEach(function (g, i) {
      var cl = g.terrain === null ? null : plan.alt_ft - g.terrain * M2FT, low = cl !== null && cl < 1000;
      var sub = 'TC ' + deg(g.tc) + (g.wind ? ' · Wind ' + L.pad3(g.wind.dir) + '°/' + Math.round(g.wind.kt) + ' kt · GS ' + (g.ok ? Math.round(g.gs) + ' kt' : '–') : '') +
        (g.terrain === null ? '' : ' · Gelände bis ' + int(g.terrain * M2FT) + ' ft' + (low ? (cl < 0 ? ', höher als die Flughöhe' : ', nur ' + int(cl) + ' ft Abstand') : ''));
      box.appendChild(el('div', { class: 'leg' }, [
        el('span', { class: 'leg-name', text: (i + 2) + '  ' + shortName(g.to), title: shortName(g.from) + ' nach ' + shortName(g.to) }),
        el('span', { class: 'num', text: deg(g.mh) }),
        el('span', { class: 'num', text: dec(g.nm, g.nm < 10 ? 1 : 0) }),
        el('span', { class: 'num' + (g.min === null ? ' bad' : ''), text: g.min === null ? '–' : L.hm(g.min) }),
        el('span', { class: 'num', text: g.fuel === null ? '–' : dec(g.fuel, g.fuel < 10 ? 1 : 0) }),
        el('span', { class: 'leg-sub' + (low || !g.ok ? ' bad' : ''), text: sub + (g.ok ? '' : ' · der Wind ist stärker als das Flugzeug schnell') })
      ]));
    });
    box.appendChild(el('div', { class: 'leg total' }, [el('span', { class: 'leg-name', text: 'Total' }), el('span'),
      el('span', { class: 'num', text: dec(calc.nm, calc.nm < 10 ? 1 : 0) }), el('span', { class: 'num', text: calc.min === null ? '–' : L.hm(calc.min) }),
      el('span', { class: 'num', text: calc.fuel === null ? '–' : int(calc.fuel) })]));
    var v = calc.legs[0].variation;
    box.appendChild(el('p', { class: 'small muted', style: 'margin:8px 0 0', text: 'Kurse missweisend, Missweisung rund ' + dec(Math.abs(v), 1) + '° ' + (v >= 0 ? 'Ost' : 'West') + ' (WMM). ' +
      (withWind ? 'Höhenwind der Vorhersage auf ' + calc.legs.filter(function (g) { return g.wind; })[0].wind.level + ' hPa eingerechnet.' : 'Ohne Wind gerechnet.') + ' Treibstoff ohne Rollen, Steigflug und Reserve.' }));
  }
  function renderWarn() {
    var box = $('plan-warn'); clear(box);
    var warn = function (text, kind) { box.appendChild(el('div', { class: 'feedback ' + (kind || 'warn'), text: text })); };
    if (!calc.legs.length) return;
    if (calc.windErr) warn(calc.windErr);
    var bad = calc.legs.filter(function (g) { return g.terrain !== null && plan.alt_ft - g.terrain * M2FT < 500; });
    var tight = calc.legs.filter(function (g) { var c = g.terrain === null ? null : plan.alt_ft - g.terrain * M2FT; return c !== null && c >= 500 && c < 1000; });
    var names = function (list) { return list.map(function (g) { return shortName(g.from) + ' nach ' + shortName(g.to); }).join(', '); };
    if (bad.length) warn('Gelände zu hoch für ' + int(plan.alt_ft) + ' ft auf: ' + names(bad) + '. Im Streifen von einer Seemeile beidseits der Kurslinie reicht das Gelände bis ' +
      int(Math.max.apply(null, bad.map(function (g) { return g.terrain; })) * M2FT) + ' ft. Höher planen oder die Strecke mit Zwischenpunkten durch das Tal legen.', 'bad');
    if (tight.length) warn('Weniger als 1000 ft über dem höchsten Gelände auf: ' + names(tight) + '.');
    if (D && !D.ready()) warn('Ohne Geländedaten kann der Planer die Höhen nicht prüfen.');
    var AS = window.AlpiAirspace;
    if (AS && air.rows && air.key === routeKey()) {
      var inside = air.rows.filter(function (r) { return AS.touches(r, plan.alt_ft) === 'in' && r.type !== 'CTA'; });
      if (inside.length) warn('Auf ' + int(plan.alt_ft) + ' ft führt die Kurslinie durch: ' + inside.map(function (r) { return r.type + ' ' + r.name; }).join(', ') + '. Bedingungen und Freigaben gemäss VFR Manual klären oder umfliegen.');
    }
    var dest = plan.wps[plan.wps.length - 1], now = Date.now(), s = A.sunTimes(now, dest.lat, dest.lon);
    if (calc.min !== null && s.dusk && s.dawn && now > s.dawn && now < s.dusk && now + calc.min * 60000 > s.dusk) warn('Bei einem Abflug jetzt läge die Ankunft nach dem Ende der bürgerlichen Dämmerung (' + L.localClock(s.dusk) + ' Uhr am Ziel).');
  }
  function renderCalc() { renderSum(); renderLegs(); renderWarn(); renderCard(); }
  function renderAll() { renderWps(); renderCalc(); drawLine(); renderAirspace(); }

  /* ---------- Karte mit Höhenprofil am unteren Rand ---------- */
  function niceStep(raw) { var p = Math.pow(10, Math.floor(Math.log(raw) / Math.LN10)), f = raw / p; return (f <= 1 ? 1 : f <= 2 ? 2 : f <= 5 ? 5 : 10) * p; }
  function renderCard() {
    var card = $('plan-card'); if (!card || !app) return;
    clear(card);
    if (profileMarker) { profileMarker.remove(); profileMarker = null; }
    if (plan.wps.length < 2 || cardClosed || (app.selectedRoute() && app.settings.tab !== 'plan') || document.body.classList.contains('flying')) { card.hidden = true; return; }
    card.hidden = false;
    var r = route();
    card.appendChild(el('div', { class: 'rc-head' }, [el('span', { class: 'shield plan', text: 'PLAN' }), el('h3', { text: r.name, title: r.name }),
      el('button', { class: 'icon-btn', type: 'button', 'aria-label': 'Höhenprofil schliessen', title: 'Schliessen', onclick: function () { cardClosed = true; renderCard(); } }, '×')]));
    var facts = el('div', { class: 'rc-facts' }), cl = clearance();
    var f = function (label, value, cls) { facts.appendChild(el('span', null, [label + ' ', el('b', { class: cls || null, text: value })])); };
    f('Distanz', dec(calc.nm, calc.nm < 100 ? 1 : 0) + ' NM');
    if (calc.min !== null) f('Flugzeit', L.hm(calc.min));
    f('Flughöhe', int(plan.alt_ft) + ' ft');
    if (calc.terrainMax !== null) f('Gelände bis', app.elevBoth(calc.terrainMax), cl !== null && cl < 500 ? 'bad' : null);
    card.appendChild(facts);
    var prof = el('div', { class: 'profile' }); card.appendChild(prof);
    card.appendChild(el('div', { class: 'profile-cap' }, [el('span', { text: shortName(plan.wps[0]) }), el('span', { text: 'Gelände unter der Kurslinie, rot: weniger als 1000 ft Abstand' }), el('span', { text: shortName(plan.wps[plan.wps.length - 1]) })]));
    drawProfile(prof);
  }
  function drawProfile(box) {
    var pr = calc.profile;
    if (!pr || !pr.elev.length) { box.appendChild(el('div', { class: 'profile-wait', text: D && D.ready() ? 'Das Geländeprofil wird gerechnet …' : 'Ohne Geländedaten gibt es kein Profil.' })); return; }
    var W = Math.max(260, Math.round(box.clientWidth || 560)), H = 118, mL = 44, mR = 8, mT = 14, mB = 6, iw = W - mL - mR, ih = H - mT - mB;
    var ft = app.settings.unit === 'ft', k = ft ? M2FT : 1;
    var elev = pr.elev.map(function (v) { return v === null || !isFinite(v) ? 0 : v; }), n = elev.length, altM = plan.alt_ft / M2FT, safeM = altM - 1000 / M2FT;
    var lo = Math.min.apply(null, elev), hi = Math.max(Math.max.apply(null, elev), altM), span = Math.max(300, hi - lo);
    var y0 = Math.max(0, lo - span * 0.08), y1 = hi + span * 0.16;
    var PX = function (i) { return mL + (n > 1 ? i / (n - 1) : 0) * iw; };
    var PY = function (m) { return mT + (1 - (m - y0) / (y1 - y0)) * ih; };
    var svg = svgEl('svg', { viewBox: '0 0 ' + W + ' ' + H, width: W, height: H, role: 'img', 'aria-label': 'Höhenprofil der geplanten Route' });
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
    // Gelände, das näher als 1000 ft an die Flughöhe reicht: rot
    var clipId = 'plan-clip-' + (++clipSeq), clip = svgEl('clipPath', { id: clipId });
    clip.appendChild(svgEl('rect', { x: mL, y: 0, width: iw, height: Math.max(0, PY(safeM)) }));
    svg.appendChild(clip);
    svg.appendChild(svgEl('path', { class: 'p-hit', d: area, 'clip-path': 'url(#' + clipId + ')' }));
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
    var ay = PY(altM);
    svg.appendChild(svgEl('line', { class: 'p-ref', x1: mL, x2: W - mR, y1: ay, y2: ay }));
    var at = svgEl('text', { class: 'p-reftext', x: W - mR - 2, y: ay - 4, 'text-anchor': 'end' }); at.textContent = 'Flughöhe ' + int(plan.alt_ft) + ' ft'; svg.appendChild(at);
    var cur = svgEl('line', { class: 'p-cursor', x1: 0, x2: 0, y1: mT, y2: mT + ih, visibility: 'hidden' });
    svg.appendChild(cur);
    box.appendChild(svg);
    var tip = el('div', { class: 'p-tip', hidden: '' }); box.appendChild(tip);
    var move = function (ev) {
      var rect = svg.getBoundingClientRect(), px = (ev.touches ? ev.touches[0].clientX : ev.clientX) - rect.left;
      var frac = clamp((px * (W / rect.width) - mL) / iw, 0, 1), idx = Math.round(frac * (n - 1)), cx = PX(idx);
      cur.setAttribute('x1', cx); cur.setAttribute('x2', cx); cur.setAttribute('visibility', 'visible');
      tip.hidden = false; tip.style.left = clamp(cx / W * rect.width, 90, rect.width - 90) + 'px';
      var gap = plan.alt_ft - elev[idx] * M2FT;
      tip.textContent = dec(frac * line.len * KM2NM, 1) + ' NM  ·  ' + app.elevBoth(elev[idx]) + '  ·  ' + (gap >= 0 ? int(gap) + ' ft darüber' : int(-gap) + ' ft darunter');
      var p = pr.pts[idx];
      if (!profileMarker) profileMarker = new maplibregl.Marker({ element: el('div', { class: 'dot-marker' }) }).setLngLat(p).addTo(map); else profileMarker.setLngLat(p);
    };
    var leave = function () { cur.setAttribute('visibility', 'hidden'); tip.hidden = true; if (profileMarker) { profileMarker.remove(); profileMarker = null; } };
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
      if (plan.wps.length === 1) map.easeTo({ center: [it.pt.lon, it.pt.lat], zoom: Math.max(map.getZoom(), 9), duration: 900 }); else fit();
    };
    var mark = function (i) {
      var lis = ul.querySelectorAll('li[role="option"]'); if (!lis.length) return;
      active = (i + lis.length) % lis.length;
      Array.prototype.forEach.call(lis, function (li, k) { li.setAttribute('aria-selected', String(k === active)); });
      lis[active].scrollIntoView({ block: 'nearest' });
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
    acc.routes.save({ id: plan.id, name: plan.name, tas: plan.tas, burn: plan.burn, alt_ft: plan.alt_ft, wind: plan.wind, wps: plan.wps, nm: Math.round(calc.nm) }).then(function (res) {
      b.disabled = false;
      say(res.error ? 'warn' : 'good', 'Route «' + plan.name + '» gespeichert' + (res.cloud ? ', sie liegt auch ' + (res.where || 'in deinem Konto') + '.'
        : res.error ? ' auf diesem Gerät. Der Abgleich ist fehlgeschlagen: ' + res.error
        : acc.mode() === 'firebase' ? ' auf diesem Gerät. Wenn du dich im Bereich «Konto» anmeldest, ist sie auf allen deinen Geräten da.' : ' auf diesem Gerät.'));
      renderSaved();
    }, function (e) { b.disabled = false; say('bad', 'Speichern fehlgeschlagen: ' + (e && e.message ? e.message : e)); });
  }
  function renderSaved() {
    var box = $('plan-saved'), acc = account(); if (!box) return;
    clear(box);
    var list = acc ? acc.routes.list() : [];
    if (!list.length) { box.appendChild(el('p', { class: 'small muted', text: 'Noch keine gespeicherte Route. «Speichern» legt die aktuelle Route hier ab.' })); return; }
    list.forEach(function (r) {
      var del = el('button', { class: 'icon-btn', type: 'button', title: 'Löschen', 'aria-label': 'Route ' + r.name + ' löschen' }, [L.icon('trash')]);
      var armed = 0;
      del.addEventListener('click', function () {
        if (!armed) { armed = setTimeout(function () { armed = 0; clear(del); del.appendChild(L.icon('trash')); del.classList.remove('danger'); del.title = 'Löschen'; }, 3500); clear(del); del.textContent = 'Löschen?'; del.classList.add('danger'); del.title = 'Nochmals klicken, um zu löschen'; return; }
        clearTimeout(armed);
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
    } }, [el('span', { text: 'Routentext kopieren' }), el('small', { text: 'für SkyDemon, FliteDeck, Flugplan' })]));
    $('plan-import').addEventListener('change', function () {
      var file = this.files && this.files[0], input = this; if (!file) return;
      if (file.size > 3 * 1024 * 1024) { say('bad', 'Die Datei ist zu gross für eine Route.'); input.value = ''; return; }
      var rd = new FileReader();
      rd.onload = function () {
        try {
          var r = X.parse(String(rd.result || ''), file.name);
          setRoute({ name: r.name, tas: r.tas || plan.tas, burn: (r.burn === undefined || r.burn === null) ? plan.burn : r.burn, alt_ft: r.alt_ft || plan.alt_ft, wind: plan.wind, wps: r.wps });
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
        plan[key] = key === 'burn' ? v : Math.round(v); saveDraft(); compute();
        if (key === 'alt_ft') renderAirspace();
      });
      $(id).addEventListener('change', function () { this.value = String(plan[key]); });
    };
    numField('plan-tas', 'tas', 40, 400); numField('plan-burn', 'burn', 0, 500); numField('plan-alt', 'alt_ft', 500, 19500);
    $('plan-wind').addEventListener('change', function () { plan.wind = this.checked; saveDraft(); compute(); });
    $('plan-pick').addEventListener('click', function () { if (picking) { stopPicking(); say('', ''); } else startPicking(); });
    $('plan-save').addEventListener('click', saveRoute);
    $('plan-fly').addEventListener('click', function () {
      if (plan.wps.length < 2) { say('warn', 'Zum Abfliegen braucht die Route mindestens zwei Punkte.'); return; }
      stopPicking(); L.emit('plan-fly', route());
    });
    $('plan-reverse').addEventListener('click', function () { if (plan.wps.length < 2) return; plan.wps.reverse(); changed(); say('', 'Die Route läuft jetzt in der Gegenrichtung.'); });
    $('plan-new').addEventListener('click', function () { stopPicking(); plan = blank(plan); syncInputs(); say('', ''); changed(); });
    L.on('layout', function () { if (!$('plan-card').hidden) renderCard(); });
    L.on('route-selected', function () { renderCard(); });
    L.on('flying', function () { renderCard(); });
    L.on('wx-metar', L.debounce(renderWps, 200)); L.on('wx-est', L.debounce(renderWps, 200));
    plan.wps.forEach(fillElevation);
    renderWps(); drawMarkers(); renderSaved(); run();
  }
  L.onApp(start);

  window.AlpiPlan = { get: function () { return plan; }, route: route, set: setRoute, add: addPoint, calc: function () { return calc; }, parseCoord: parseCoord, fit: fit, clean: clean,
    airspace: function () { return air; } };
})();
