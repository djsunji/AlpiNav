/* AlpiNav – Turbulenz und Rotoren auf der Karte (window.AlpiWxLive).
 *
 * turb.js schätzt aus dem Wind der Bergstationen und der Form des Geländes, wo im Lee der Kämme mit Turbulenz zu rechnen ist.
 * Hier kommt alles dazu, was die Karte braucht: die Höhen des ganzen Landes aus vier groben Höhenkacheln, das Bild der Turbulenz auf
 * dem Gelände (gelb mässig, orange stark, rot sehr stark), Wirbelzeichen an steilen Leehängen, an denen Rotoren möglich sind, und
 * Windpfeile an den Bergstationen. Gerechnet wird neu, sobald frische Messwerte da sind (alle zehn Minuten).
 * Das ist eine Schätzung und von Anfang an eingeschaltet: bei schwachem Wind zeigt die Karte nichts. */
(function () {
  'use strict';
  var L = window.AlpiLib, W = window.AlpiWx, T = window.AlpiTurb, D = window.AlpiDem;
  var el = L.el, store = L.store;
  var BOLD = 'KlokanTech Noto Sans Bold';
  var GRID = { x0: 5.85, y0: 45.75, dx: 0.0066, dy: 0.0045, nx: 728, ny: 468 };      // rund 500 m, die ganze Schweiz mit Rand
  var Z = 7, ARROW_FROM = 7.4, ROTOR_FROM = 8.2;
  var NAMES = ['', 'mässige Turbulenz', 'starke Turbulenz', 'sehr starke Turbulenz'];
  var saved = store.get('wxlive', {}) || {};
  var prefs = { turb: saved.turb !== false };
  var app = null, map = null, ui = {}, terrain = null, terrainState = 'idle', terrainJob = null;
  var res = null, list = [], sum = null, at = 0, timer = 0, shown = false;

  function usable() { return !!app && !app.artifact && !!T && !!W && W.state.live; }
  function before() { return map.getLayer('route-glow') ? 'route-glow' : undefined; }

  /* ---------- Höhen des ganzen Landes ---------- */
  function loadTerrain() {
    if (terrainJob) return terrainJob;
    if (!D || !D.ready() || !D.tile) { terrainState = 'error'; return Promise.resolve(false); }
    terrainState = 'loading';
    var n = Math.pow(2, Z), east = GRID.x0 + GRID.dx * (GRID.nx - 1), north = GRID.y0 + GRID.dy * (GRID.ny - 1);
    var tx0 = Math.floor(L.mercX(GRID.x0) * n), tx1 = Math.floor(L.mercX(east) * n), ty0 = Math.floor(L.mercY(north) * n), ty1 = Math.floor(L.mercY(GRID.y0) * n), jobs = [], keys = [];
    for (var y = ty0; y <= ty1; y++) for (var x = tx0; x <= tx1; x++) { keys.push(x + '/' + y); jobs.push(D.tile(Z, x, y)); }
    terrainJob = Promise.all(jobs).then(function (tiles) {
      var got = {}, ok = 0;
      tiles.forEach(function (e, i) { if (e && e.data) { got[keys[i]] = e; ok++; } });
      if (!ok) throw new Error('keine Höhen');
      var z = new Float32Array(GRID.nx * GRID.ny);
      for (var j = 0; j < GRID.ny; j++) {
        var my = L.mercY(GRID.y0 + j * GRID.dy) * n, ty = Math.floor(my);
        for (var i = 0; i < GRID.nx; i++) {
          var mx = L.mercX(GRID.x0 + i * GRID.dx) * n, tx = Math.floor(mx), e = got[tx + '/' + ty];
          z[j * GRID.nx + i] = e ? D.read(e, mx - tx, my - ty) : NaN;
        }
      }
      terrain = { x0: GRID.x0, y0: GRID.y0, dx: GRID.dx, dy: GRID.dy, nx: GRID.nx, ny: GRID.ny, z: z };
      terrainState = 'ready';
      return true;
    }).catch(function () { terrainState = 'error'; terrainJob = null; return false; });
    return terrainJob;
  }

  /* ---------- Rechnen ---------- */
  function compute() {
    list = []; res = null; sum = null;
    if (!usable() || !W.state.obsAt || !window.ALPINAV_STATIONS) return;
    list = T.winds(window.ALPINAV_STATIONS, W.state.obs, Date.now());
    if (terrain) res = T.analyse(terrain, T.windField(list));
    sum = T.summary(res, list);
    at = Date.now();
  }
  function run() {
    clearTimeout(timer); timer = 0;
    if (!usable() || !prefs.turb) { compute(); draw(); return; }
    if (!terrain && terrainState !== 'error') { loadTerrain().then(function () { compute(); draw(); }); renderUi(); return; }
    compute(); draw();
  }
  /* Die Rechnung dauert einige Zehntelsekunden: sie wartet, bis der Browser gerade nichts zu tun hat */
  function later() {
    clearTimeout(timer);
    timer = setTimeout(function () { if (window.requestIdleCallback) window.requestIdleCallback(run, { timeout: 2000 }); else run(); }, 250);
  }

  /* ---------- Zeichnen ---------- */
  function latOf(my) { return Math.atan((Math.exp(Math.PI * (1 - 2 * my)) - Math.exp(-Math.PI * (1 - 2 * my))) / 2) * 180 / Math.PI; }
  function imageUrl() {
    var img = T.rgba(res);
    if (!img.any) return null;
    var w = GRID.nx, h = GRID.ny, c = document.createElement('canvas');
    c.width = w; c.height = h;
    var x = c.getContext('2d'), out = x.createImageData(w, h);
    // Das Raster ist gleichmässig in der Breite, die Karte streckt nach Norden: Zeile für Zeile an die richtige Stelle setzen
    var yN = L.mercY(GRID.y0 + (h - 0.5) * GRID.dy), yS = L.mercY(GRID.y0 - 0.5 * GRID.dy);
    for (var r = 0; r < h; r++) {
      var lat = latOf(yN + (yS - yN) * (r + 0.5) / h), j = Math.max(0, Math.min(h - 1, Math.round((lat - GRID.y0) / GRID.dy))), from = (h - 1 - j) * w * 4;
      out.data.set(img.data.subarray(from, from + w * 4), r * w * 4);
    }
    x.putImageData(out, 0, 0);
    return c.toDataURL('image/png');
  }
  function box() {
    var w = GRID.x0 - GRID.dx / 2, e = GRID.x0 + (GRID.nx - 0.5) * GRID.dx, s = GRID.y0 - GRID.dy / 2, n = GRID.y0 + (GRID.ny - 0.5) * GRID.dy;
    return [[w, n], [e, n], [e, s], [w, s]];
  }
  function setImage(url) {
    try {
      var src = map.getSource('turb');
      if (!url) { if (map.getLayer('turb')) map.setLayoutProperty('turb', 'visibility', 'none'); return; }
      if (src) src.updateImage({ url: url, coordinates: box() });
      else {
        map.addSource('turb', { type: 'image', url: url, coordinates: box() });
        map.addLayer({ id: 'turb', type: 'raster', source: 'turb', paint: { 'raster-fade-duration': 0, 'raster-resampling': 'linear', 'raster-opacity': ['interpolate', ['linear'], ['zoom'], 5.5, 0.62, 8.5, 1] } }, before());          // in der Übersicht zurückhaltender
      }
      map.setLayoutProperty('turb', 'visibility', 'visible');
    } catch (e) { /* ohne Bild bleiben die Zeichen */ }
  }
  function fc(features) { return { type: 'FeatureCollection', features: features }; }
  function rotorData() {
    return fc((res ? res.zones : []).map(function (z, i) { return { type: 'Feature', geometry: { type: 'Point', coordinates: [z.lon, z.lat] }, properties: { i: i, icon: 'turb-rotor-' + z.level, sort: -z.level * 100 - Math.min(99, z.n) } }; }));
  }
  function windData() {
    return fc(list.map(function (w, i) {
      var v = T.eff(w.kt, w.gust), lev = T.levelOf(v);
      return { type: 'Feature', geometry: { type: 'Point', coordinates: [w.lon, w.lat] }, properties: { i: i, icon: w.kt < 3 ? 'turb-calm' : 'turb-arrow', rot: (w.dir + 180) % 360,
        label: Math.round(w.kt) + (w.gust >= w.kt + 5 ? ' G' + Math.round(w.gust) : ''), col: lev >= 3 ? '#b3123f' : lev === 2 ? '#b85300' : '#1d2a36', sort: -v } };
    }));
  }
  function icons() {
    if (map.hasImage('turb-arrow')) return;
    var INK = '#1d2a36';
    T.LEVELS.forEach(function (lv, k) {
      var col = 'rgb(' + lv.color.join(',') + ')';
      app.addIcon('turb-rotor-' + (k + 1), app.drawIcon(30, 30, function (x) {
        x.beginPath(); x.arc(15, 15, 13, 0, 6.2832); x.fillStyle = '#ffffff'; x.fill();
        x.beginPath(); x.arc(15, 15, 11.4, 0, 6.2832); x.lineWidth = 3; x.strokeStyle = col; x.stroke();
        // der Wirbel: eine Spirale mit Pfeilspitze
        x.beginPath();
        for (var a = 0.4; a <= 8.4; a += 0.2) { var r = 0.9 + a * 0.86, px = 15 + Math.cos(a) * r, py = 15 + Math.sin(a) * r; if (a === 0.4) x.moveTo(px, py); else x.lineTo(px, py); }
        x.lineWidth = 1.9; x.lineCap = 'round'; x.lineJoin = 'round'; x.strokeStyle = INK; x.stroke();
        var e = 8.4, er = 0.9 + e * 0.86, ex = 15 + Math.cos(e) * er, ey = 15 + Math.sin(e) * er, t = e + Math.PI / 2;
        x.beginPath(); x.moveTo(ex + Math.cos(t) * 3.4, ey + Math.sin(t) * 3.4); x.lineTo(ex + Math.cos(t + 2.5) * 3, ey + Math.sin(t + 2.5) * 3); x.lineTo(ex + Math.cos(t - 2.5) * 3, ey + Math.sin(t - 2.5) * 3); x.closePath(); x.fillStyle = INK; x.fill();
      }));
    });
    app.addIcon('turb-arrow', app.drawIcon(26, 26, function (x) {
      var shape = function (col, w, edge) {
        x.strokeStyle = col; x.fillStyle = col; x.lineCap = 'round'; x.lineJoin = 'round';
        x.lineWidth = w; x.beginPath(); x.moveTo(13, 23); x.lineTo(13, 10); x.stroke();
        x.beginPath(); x.moveTo(13, 3); x.lineTo(18.6, 11.6); x.lineTo(7.4, 11.6); x.closePath(); x.fill();
        if (edge) { x.lineWidth = edge; x.stroke(); }
      };
      shape('#ffffff', 6.4, 3.6); shape('#7a3fb0', 2.8, 0);
    }));
    app.addIcon('turb-calm', app.drawIcon(16, 16, function (x) {
      x.beginPath(); x.arc(8, 8, 4.6, 0, 6.2832); x.lineWidth = 4.6; x.strokeStyle = '#ffffff'; x.stroke(); x.lineWidth = 2; x.strokeStyle = '#7a3fb0'; x.stroke();
    }));
  }
  function addSymbols() {
    if (map.getSource('turb-rotor')) return;
    icons();
    var under = ['lake-labels', 'places'].filter(function (l) { return map.getLayer(l); })[0];
    map.addSource('turb-wind', { type: 'geojson', data: fc([]), attribution: 'Bergwind: © <a href="https://www.meteoschweiz.admin.ch/" target="_blank" rel="noopener">MeteoSchweiz</a>' });
    map.addLayer({ id: 'turb-wind', type: 'symbol', source: 'turb-wind', minzoom: ARROW_FROM,
      layout: { 'icon-image': ['get', 'icon'], 'icon-rotate': ['get', 'rot'], 'icon-rotation-alignment': 'map', 'icon-pitch-alignment': 'viewport', 'icon-size': 0.92, 'icon-padding': 1, 'symbol-sort-key': ['get', 'sort'],
        'text-field': ['get', 'label'], 'text-font': [BOLD], 'text-size': 11.4, 'text-anchor': 'top', 'text-offset': [0, 1.0], 'text-optional': true, 'text-padding': 1 },
      paint: { 'text-color': ['to-color', ['get', 'col'], '#1d2a36'], 'text-halo-color': 'rgba(255,255,255,0.94)', 'text-halo-width': 1.5 } }, under);
    map.addSource('turb-rotor', { type: 'geojson', data: fc([]) });
    map.addLayer({ id: 'turb-rotor', type: 'symbol', source: 'turb-rotor', minzoom: ROTOR_FROM,
      layout: { 'icon-image': ['get', 'icon'], 'icon-size': ['interpolate', ['linear'], ['zoom'], 8, 0.7, 11, 0.92, 13, 1.05], 'icon-padding': 6, 'symbol-sort-key': ['get', 'sort'] } }, under);
    if (app.extraHit) { app.extraHit.push('turb-rotor'); app.extraHit.push('turb-wind'); }
  }
  function setVis(id, on) { if (map.getLayer(id)) map.setLayoutProperty(id, 'visibility', on ? 'visible' : 'none'); }
  function draw() {
    if (!map) return;
    var on = usable() && prefs.turb && !!sum;
    try {
      if (on) {
        addSymbols();
        setImage(res ? imageUrl() : null);
        map.getSource('turb-rotor').setData(rotorData()); map.getSource('turb-wind').setData(windData());
      } else setImage(null);
      setVis('turb-rotor', on); setVis('turb-wind', on);
    } catch (e) { /* die Übersicht im Reiter bleibt */ }
    shown = on;
    renderUi();
    L.emit('wxlive', stateOf());
  }

  /* ---------- Auskunft ---------- */
  function openZone(z) {
    var rows = [['Lage', 'Leehang auf ' + app.elevBoth(z.alt) + ', ' + L.int(Math.round((z.crest - z.alt) / 10) * 10) + ' m unter dem Kamm'],
      ['Wind am Kamm', 'aus ' + T.compass(z.dir) + ' (' + L.pad3(z.dir) + '°) mit ' + z.kt + ' kt' + (z.gust >= z.kt + 5 ? ', Böen ' + z.gust + ' kt' : '')],
      ['Im Lee', NAMES[z.level] + ', Rotoren möglich', z.level >= 3 ? 'bad' : z.level === 2 ? 'warn' : '']];
    app.openPopup([z.lon, z.lat], app.popNode('Turbulenz', 'Rotoren möglich', rows, 'Schätzung aus dem Wind der Bergstationen von ' + L.localClock(sourceTime()) + ' Uhr und der Geländeform. Schichtung der Luft und Leewellen sind nicht berücksichtigt.'), 14);
  }
  function openWind(w) {
    var rows = [['Höhe', app.elevBoth(w.alt)], ['Wind', w.kt < 3 ? 'windstill' : 'aus ' + T.compass(w.dir) + ' (' + L.pad3(Math.round(w.dir)) + '°) mit ' + Math.round(w.kt) + ' kt'], ['Böenspitze', Math.round(w.gust) + ' kt']];
    var lev = T.levelOf(T.eff(w.kt, w.gust));
    if (lev) rows.push(['Im Lee der Kämme', NAMES[lev] + ' möglich', lev >= 3 ? 'bad' : lev === 2 ? 'warn' : '']);
    app.openPopup([w.lon, w.lat], app.popNode('Bergwind', w.name, rows, 'Mittel und Böenspitze der letzten zehn Minuten, Messung von ' + L.localClock(w.time) + ' Uhr. Quelle: MeteoSchweiz.'), 12);
  }
  function sourceTime() { var t = 0; list.forEach(function (w) { if (w.time > t) t = w.time; }); return t || at; }
  function stateOf() {
    return { turb: prefs.turb, shown: shown, terrain: terrainState, stations: list.length, level: sum ? sum.level : 0, text: sum ? sum.text : '', count: res ? res.count.slice() : [0, 0, 0, 0],
      rotors: res ? res.rotors : 0, zones: res ? res.zones.length : 0, at: at, time: sourceTime(), usable: usable() };
  }
  function card() {
    var host = L.$('wx-now'); if (!host) return;
    if (!ui.card) { ui.card = el('div', { class: 'wn', id: 'wn-turb', hidden: '' }); host.appendChild(ui.card); }
    var on = usable() && !!sum && sum.level >= 1;
    ui.card.hidden = !on;
    if (on) {
      ui.card.className = 'wn lv' + sum.level;
      L.clear(ui.card);
      ui.card.appendChild(el('strong', { text: 'Turbulenz' }));
      ui.card.appendChild(el('span', { class: 'wn-row', text: sum.text }));
      ui.card.appendChild(el('small', { text: 'Schätzung aus dem Wind von ' + list.length + ' Bergstationen, ' + L.localClock(sourceTime()) + ' Uhr' + (prefs.turb ? '.' : '. Auf der Karte ausgeschaltet.') }));
    }
    host.hidden = !host.querySelector('.wn:not([hidden])');
  }
  function renderUi() {
    card();
    if (!ui.box) return;
    ui.on.checked = prefs.turb;
    ui.legend.hidden = !(prefs.turb && usable());
    var tail = ' Eine Schätzung aus dem Wind der Bergstationen und der Geländeform, ohne Schichtung der Luft und ohne Leewellen. Massgebend ist das amtliche Flugwetter.';
    ui.note.className = 'small muted';
    ui.note.textContent = !usable() ? 'Im Artefakt gibt es keine Turbulenzschätzung.' :
      !prefs.turb ? 'Wo im Lee der Kämme mit Turbulenz und Rotoren zu rechnen ist, geschätzt aus dem Wind der Bergstationen und der Geländeform.' :
      terrainState === 'loading' ? 'Die Höhen des Geländes werden geladen …' :
      !W.state.obsAt ? (W.state.obsErr ? W.state.obsErr + ' Ohne Messwerte gibt es keine Turbulenzschätzung.' : 'Die Messwerte der Bergstationen werden geladen …') :
      !list.length ? 'Von den Bergstationen liegen keine frischen Windwerte vor.' :
      terrainState === 'error' ? sum.text + ' Ohne 3D-Gelände lässt sich das Lee nicht einzeichnen.' :
      sum.text + ' Stand ' + L.localClock(sourceTime()) + ' Uhr, ' + list.length + ' Bergstationen.' + tail;
  }
  function buildUi() {
    var host = L.$('wxlive-box'); if (!host) return;
    ui.box = host;
    ui.on = el('input', { type: 'checkbox', id: 'wxlive-turb' });
    host.appendChild(el('div', { class: 'checks' }, [el('label', { class: 'check' }, [ui.on, el('span', { text: 'Turbulenz und Rotoren' }), el('small', { text: 'Schätzung' })])]));
    var sw = function (k, text) { return el('span', { class: 'tl' }, [el('i', { style: 'background:rgb(' + T.LEVELS[k].color.join(',') + ')' }), el('span', { text: text })]); };
    ui.legend = el('div', { class: 'turb-legend', id: 'turb-legend', 'aria-label': 'Legende der Turbulenz', hidden: '' },
      T ? [sw(0, 'mässig'), sw(1, 'stark'), sw(2, 'sehr stark'), el('span', { class: 'tl' }, [el('i', { class: 'rot' }), el('span', { text: 'Rotor möglich' })])] : []);
    ui.note = el('p', { class: 'small muted', style: 'margin:8px 0 0' });
    host.appendChild(ui.legend); host.appendChild(ui.note);
    ui.on.addEventListener('change', function () { setOn('turb', ui.on.checked); });
  }
  function setOn(kind, on) {
    if (kind !== 'turb') return;
    prefs.turb = !!on; store.set('wxlive', prefs);
    run();
  }
  function init(a) {
    app = a; map = a.map;
    buildUi();
    if (!usable()) { renderUi(); return; }
    L.on('wx-obs', later);
    L.on('map-click', function (ev) {
      if (ev.handled || ev.feature || !shown) return;
      var x = ev.point.x, y = ev.point.y, f = map.queryRenderedFeatures([[x - 9, y - 9], [x + 9, y + 9]], { layers: ['turb-rotor', 'turb-wind'].filter(function (l) { return map.getLayer(l); }) });
      if (!f.length) return;
      var i = f[0].properties.i;
      if (f[0].layer.id === 'turb-rotor' && res && res.zones[i]) { ev.handled = true; openZone(res.zones[i]); }
      else if (f[0].layer.id === 'turb-wind' && list[i]) { ev.handled = true; openWind(list[i]); }
    });
    if (prefs.turb) run(); else renderUi();
  }
  L.onApp(init);

  window.AlpiWxLive = { state: stateOf, set: setOn, refresh: run, grid: GRID,
    zones: function () { return res ? res.zones.slice() : []; },
    winds: function () { return list.slice(); },
    /* Für Tests und Auskunft: Stufe der Turbulenz an einem Ort (0 bis 3) und ob dort ein Rotor möglich ist */
    at: function (lon, lat) {
      if (!res) return null;
      var i = Math.round((lon - GRID.x0) / GRID.dx), j = Math.round((lat - GRID.y0) / GRID.dy);
      if (i < 0 || j < 0 || i >= GRID.nx || j >= GRID.ny) return null;
      return { level: res.level[j * GRID.nx + i], rotor: !!res.rotor[j * GRID.nx + i], ground: terrain ? Math.round(terrain.z[j * GRID.nx + i]) : null };
    } };
})();
