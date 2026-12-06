/* AlpiNav – Wetter in 3D (window.AlpiWx3D): Wolken und Niederschlag als Körper über der Karte.
 *
 * Die Daten kommen aus dem Modell ICON-CH1 von MeteoSchweiz (über Open-Meteo), auf einem Raster von rund 20 km über der ganzen
 * Schweiz: Bedeckung tief, mittel und hoch, Wolkenuntergrenze, Niederschlag, Schneefall und Nullgradgrenze, für jetzt und die
 * nächsten Stunden. Gezeichnet wird über mesh3d.js: Wolkendecken als gestapelte Schalen auf ihrer Höhe (das Gelände ragt hindurch,
 * wo es höher ist), Niederschlag als Schleier, die von der Wolke zum Boden fallen, oberhalb der Nullgradgrenze als Schnee.
 * Das ist eine Vorhersage und kein Messwert: die Form der Wolken ist ein Muster, das den Bedeckungsgrad zeigt. */
(function () {
  'use strict';
  var L = window.AlpiLib, W = window.AlpiWx, M = window.AlpiMesh3D;
  var el = L.el, store = L.store, clamp = L.clamp, int = L.int;
  var GRID = { x0: 5.7, x1: 10.7, nx: 21, y0: 45.7, y1: 47.9, ny: 12 };
  var HOURS = 7, KEEP_MS = 25 * 60000, KX = 111.32 * Math.cos(46.8 * Math.PI / 180), KY = 111.32;
  var LOW = { shells: 5, opacity: 0.5, cell: 9, color: [255, 255, 255] };
  var MID = { shells: 2, opacity: 0.42, cell: 16, color: [240, 243, 248], alt: 4300, thick: 260 };
  var HIGH = { opacity: 0.26, cell: 34, color: [255, 255, 255], alt: 8600 };
  var RAIN = [96, 150, 225], SNOW = [244, 247, 255];
  var saved = store.get('wx3d', {}) || {};
  var prefs = { on: saved.on === true, clouds: saved.clouds !== false, rain: saved.rain !== false };
  var app = null, map = null, data = null, hour = 0, state = 'idle', error = '', ui = {}, timer = 0, built = { clouds: 0, rain: 0, ground: false };

  function savePrefs() { store.set('wx3d', prefs); }
  function usable() { return !!app && !app.artifact && !!M && !!W && W.state.live; }
  function points() {
    var pts = [];
    for (var j = 0; j < GRID.ny; j++) for (var i = 0; i < GRID.nx; i++) pts.push([GRID.x0 + (GRID.x1 - GRID.x0) * i / (GRID.nx - 1), GRID.y0 + (GRID.y1 - GRID.y0) * j / (GRID.ny - 1)]);
    return pts;
  }
  function num(v) { return v === null || v === undefined || !isFinite(v) ? NaN : +v; }

  /* ---------- Daten ---------- */
  function load(force) {
    if (!usable() || state === 'loading') return Promise.resolve(false);
    if (!force && data && Date.now() - data.at < KEEP_MS) { sync(); return Promise.resolve(true); }
    state = 'loading'; error = ''; renderUi();
    var pts = points();
    return W.openMeteo(pts, 'hourly=cloud_base,cloud_cover_low,cloud_cover_mid,cloud_cover_high,precipitation,snowfall,freezing_level_height&models=meteoswiss_icon_ch1&forecast_hours=' + HOURS)
      .then(function (res) {
        if (!res || res.length !== pts.length || !res[0].hourly || !res[0].hourly.time) throw new Error('unvollständig');
        var t = res[0].hourly.time, k0 = Math.max(0, W.hourIndex(t, Date.now())), n = Math.min(HOURS, t.length - k0);
        if (n < 1) throw new Error('keine Stunden');
        var take = function (name, scale) {
          return res.map(function (r) { var a = (r.hourly && r.hourly[name]) || [], out = []; for (var k = 0; k < n; k++) out.push(num(a[k0 + k]) * (scale || 1)); return out; });
        };
        data = { at: Date.now(), pts: pts, n: n, times: t.slice(k0, k0 + n).map(function (s) { return Date.parse(s + ':00Z'); }),
          base: take('cloud_base'), low: take('cloud_cover_low', 0.01), mid: take('cloud_cover_mid', 0.01), high: take('cloud_cover_high', 0.01),
          rain: take('precipitation'), snow: take('snowfall', 10 / 7), zero: take('freezing_level_height') };
        if (hour >= n) hour = 0;
        state = 'ready'; sync(); return true;
      }).catch(function (e) {
        state = data ? 'ready' : 'error';
        error = 'Die Modelldaten für das Wetter in 3D sind im Moment nicht abrufbar' + (e && e.message ? ' (' + e.message + ')' : '') + '.';
        sync(); return false;
      });
  }
  /* Werte des Rasters zur gewählten Stunde. Am Rand des Rasters läuft die Bedeckung auf null aus, damit keine Kante entsteht. */
  function fields() {
    var n = GRID.nx * GRID.ny, f = { low: new Float32Array(n), mid: new Float32Array(n), high: new Float32Array(n), rain: new Float32Array(n), snowShare: new Float32Array(n),
      lowAlt: new Float32Array(n), midAlt: new Float32Array(n), zero: new Float32Array(n) }, hasLow = [], hasMid = [];
    for (var k = 0; k < n; k++) {
      var i = k % GRID.nx, j = (k - i) / GRID.nx, rim = i === 0 || j === 0 || i === GRID.nx - 1 || j === GRID.ny - 1 ? 0 : 1;
      var lo = num(data.low[k][hour]), mi = num(data.mid[k][hour]), hi = num(data.high[k][hour]), b = num(data.base[k][hour]), r = num(data.rain[k][hour]), s = num(data.snow[k][hour]), z = num(data.zero[k][hour]);
      f.low[k] = rim * clamp(isFinite(lo) ? lo : 0, 0, 1); f.mid[k] = rim * clamp(isFinite(mi) ? mi : 0, 0, 1); f.high[k] = rim * clamp(isFinite(hi) ? hi : 0, 0, 1);
      f.rain[k] = rim * (isFinite(r) && r > 0 ? r : 0); f.snowShare[k] = isFinite(r) && r > 0.02 && isFinite(s) ? clamp(s / r, 0, 1) : 0;
      f.zero[k] = isFinite(z) ? z : 2500;
      var known = isFinite(b) && b < 20000;
      // die Untergrenze gehört zur tiefsten Schicht, die es gibt
      hasLow[k] = known && f.low[k] > 0.05 && b < 3400; f.lowAlt[k] = hasLow[k] ? b : NaN;
      hasMid[k] = known && !(f.low[k] > 0.05) && f.mid[k] > 0.05 && b >= 2000 && b < 7000; f.midAlt[k] = hasMid[k] ? b : NaN;
    }
    fill(f.lowAlt, 1700); fill(f.midAlt, MID.alt);
    for (k = 0; k < n; k++) f.midAlt[k] = Math.max(f.midAlt[k], f.lowAlt[k] + 1200);          // die mittlere Schicht liegt immer klar über der tiefen
    return f;
  }
  /* Höhen dort ergänzen, wo es keine eigene gibt: aus den Nachbarn, sonst der übliche Wert. Danach leicht glätten. */
  function fill(a, fallback) {
    var nx = GRID.nx, ny = GRID.ny, n = nx * ny, pass, k, i, j;
    for (pass = 0; pass < nx + ny; pass++) {
      var next = null;
      for (k = 0; k < n; k++) {
        if (isFinite(a[k])) continue;
        i = k % nx; j = (k - i) / nx;
        var sum = 0, cnt = 0;
        for (var dj = -1; dj <= 1; dj++) for (var di = -1; di <= 1; di++) {
          var x = i + di, y = j + dj;
          if ((di || dj) && x >= 0 && y >= 0 && x < nx && y < ny && isFinite(a[y * nx + x])) { sum += a[y * nx + x]; cnt++; }
        }
        if (cnt) { next = next || []; next.push([k, sum / cnt]); }
      }
      if (!next) break;
      next.forEach(function (q) { a[q[0]] = q[1]; });
    }
    for (k = 0; k < n; k++) if (!isFinite(a[k])) a[k] = fallback;
    var copy = Float32Array.from(a);
    for (k = 0; k < n; k++) {
      i = k % nx; j = (k - i) / nx;
      var s2 = copy[k] * 2, c2 = 2;
      if (i > 0) { s2 += copy[k - 1]; c2++; } if (i < nx - 1) { s2 += copy[k + 1]; c2++; }
      if (j > 0) { s2 += copy[k - nx]; c2++; } if (j < ny - 1) { s2 += copy[k + nx]; c2++; }
      a[k] = s2 / c2;
    }
  }

  /* ---------- Körper bauen ---------- */
  /* Eine Schale: das ganze Raster als Fläche. alt(k) und cover(k) je Rasterpunkt, seed verschiebt das Muster. */
  function shell(param, color, alt, cover, seed) {
    var b = M.builder(1, param), nx = GRID.nx, ny = GRID.ny, pts = data.pts, any = false, k;
    b.room(nx * ny);
    for (k = 0; k < nx * ny; k++) b.v(pts[k][0], pts[k][1], alt(k), (pts[k][0] - GRID.x0) * KX + seed, (pts[k][1] - GRID.y0) * KY + seed * 0.37, [color[0], color[1], color[2], cover(k)]);
    for (var j = 0; j < ny - 1; j++) for (var i = 0; i < nx - 1; i++) {
      k = j * nx + i;
      if (Math.max(cover(k), cover(k + 1), cover(k + nx), cover(k + nx + 1)) < 0.03) continue;
      b.quad(k, k + 1, k + nx, k + nx + 1); any = true;
    }
    return any ? b.done() : [];
  }
  function cloudMeshes(f) {
    var out = [], s;
    // von unten nach oben: so mischen sich die Schalen richtig, wenn man von oben auf die Wolken schaut
    for (s = 0; s < LOW.shells; s++) (function (t) {
      out = out.concat(shell([t, LOW.opacity, LOW.cell, 0], LOW.color, function (k) { return f.lowAlt[k] + (260 + 620 * f.low[k]) * t; }, function (k) { return f.low[k]; }, 0));
    })(s / (LOW.shells - 1));
    for (s = 0; s < MID.shells; s++) (function (t) {
      out = out.concat(shell([t, MID.opacity, MID.cell, 0], MID.color, function (k) { return f.midAlt[k] + MID.thick * t; }, function (k) { return f.mid[k]; }, 311));
    })(s / (MID.shells - 1));
    out = out.concat(shell([0.5, HIGH.opacity, HIGH.cell, 0], HIGH.color, function () { return HIGH.alt; }, function (k) { return f.high[k] * 0.85; }, 733));
    return out;
  }
  function rnd(seed) { var x = Math.sin(seed * 127.1 + 311.7) * 43758.5453; return x - Math.floor(x); }
  function at(a, x, y) {                    // Wert eines Rasterfelds an einem Ort (x, y in Rasterschritten), geradlinig dazwischen
    var nx = GRID.nx, ny = GRID.ny, i = clamp(Math.floor(x), 0, nx - 2), j = clamp(Math.floor(y), 0, ny - 2), u = clamp(x - i, 0, 1), v = clamp(y - j, 0, 1), k = j * nx + i;
    return (a[k] * (1 - u) + a[k + 1] * u) * (1 - v) + (a[k + nx] * (1 - u) + a[k + nx + 1] * u) * v;
  }
  /* Niederschlag: je Rasterfeld einige senkrechte Schleier in zufälliger Richtung, von der Wolke bis unter das Gelände */
  function rainMeshes(f) {
    var b = M.builder(2, [0.42, 0, 0, 0]), nx = GRID.nx, ny = GRID.ny, any = false;
    var dx = (GRID.x1 - GRID.x0) / (nx - 1), dy = (GRID.y1 - GRID.y0) / (ny - 1);
    for (var j = 0; j < ny - 1; j++) for (var i = 0; i < nx - 1; i++) {
      var k = j * nx + i, most = Math.max(f.rain[k], f.rain[k + 1], f.rain[k + nx], f.rain[k + nx + 1]);
      if (most < 0.1) continue;
      var count = most > 2 ? 6 : most > 0.6 ? 5 : 4;
      for (var q = 0; q < count; q++) {
        var seed = k * 7 + q, cx = i + 0.1 + 0.8 * rnd(seed), cy = j + 0.1 + 0.8 * rnd(seed + 0.5), ang = rnd(seed + 0.25) * Math.PI, half = 0.34 + 0.22 * rnd(seed + 0.75);
        var ux = Math.cos(ang) * half, uy = Math.sin(ang) * half * (dx * KX) / (dy * KY), mm = at(f.rain, cx, cy);
        if (mm < 0.08) continue;
        var top = at(f.low, cx, cy) > 0.15 ? at(f.lowAlt, cx, cy) + 150 : at(f.midAlt, cx, cy), zero = at(f.zero, cx, cy), snowy = at(f.snowShare, cx, cy);
        top = clamp(top, 900, 6500);
        var alpha = clamp(0.16 + 0.2 * Math.sqrt(mm), 0, 0.62), rows = [[-200, RAIN]];
        if (zero <= 350 || snowy > 0.85) rows = [[-200, SNOW], [top, SNOW]];
        else if (zero < top - 250) rows.push([zero - 130, RAIN], [zero + 130, SNOW], [top, SNOW]);
        else rows.push([top, RAIN]);
        var cols = [[-1, 0], [0, 1], [1, 0]], len = half * dx * KX * 1000, first = -1;
        b.room(cols.length * rows.length);
        for (var c = 0; c < cols.length; c++) {
          var lon = GRID.x0 + (cx + ux * cols[c][0]) * dx, lat = GRID.y0 + (cy + uy * cols[c][0]) * dy;
          for (var r = 0; r < rows.length; r++) {
            var id = b.v(lon, lat, rows[r][0], seed * 913 + (cols[c][0] + 1) * len, clamp((rows[r][0] + 200) / (top + 200), 0, 1), [rows[r][1][0], rows[r][1][1], rows[r][1][2], alpha * cols[c][1]]);
            if (first < 0) first = id;
            if (c > 0 && r > 0) b.quad(id - rows.length - 1, id - 1, id - rows.length, id);
          }
        }
        any = true;
      }
    }
    return any ? b.done() : [];
  }
  /* Auf dem Gelände: der Schatten der Wolken und, wo es regnet oder schneit, ein Farbton. So liest sich das Wetter auch beim Blick
   * senkrecht von oben, wo die Schleier des Niederschlags nur als Striche erscheinen. Ein kleines Bild, das die Karte weich vergrössert. */
  var GROUND = 'wx3d-ground', OVER = 4;
  function groundImage(f) {
    var w = (GRID.nx - 1) * OVER + 1, h = (GRID.ny - 1) * OVER + 1, c = document.createElement('canvas');
    c.width = w; c.height = h;
    var x = c.getContext('2d'), img = x.createImageData(w, h), d = img.data, any = false;
    for (var py = 0; py < h; py++) for (var px = 0; px < w; px++) {
      var gx = px / OVER, gy = (h - 1 - py) / OVER, o = (py * w + px) * 4;                // die oberste Zeile ist der Norden
      var sh = prefs.clouds ? clamp(0.30 * at(f.low, gx, gy) + 0.13 * at(f.mid, gx, gy), 0, 0.36) : 0;
      var mm = prefs.rain ? at(f.rain, gx, gy) : 0, pr = mm > 0.04 ? clamp(0.14 + 0.16 * Math.sqrt(mm), 0, 0.46) * clamp((mm - 0.04) / 0.3, 0, 1) : 0;
      var a = sh + pr - sh * pr, k = a > 0 ? pr / (sh + pr) : 0, snowy = at(f.snowShare, gx, gy), tint = [RAIN[0] * (1 - snowy) + 205 * snowy, RAIN[1] * (1 - snowy) + 215 * snowy, RAIN[2] * (1 - snowy) + 245 * snowy];
      d[o] = Math.round(22 * (1 - k) + tint[0] * 0.62 * k); d[o + 1] = Math.round(30 * (1 - k) + tint[1] * 0.62 * k); d[o + 2] = Math.round(46 * (1 - k) + tint[2] * 0.78 * k);
      d[o + 3] = Math.round(a * 255);
      if (a > 0.01) any = true;
    }
    if (!any) return null;
    x.putImageData(img, 0, 0);
    return c.toDataURL('image/png');
  }
  function setGround(url) {
    if (!map) return;
    var dx = (GRID.x1 - GRID.x0) / (GRID.nx - 1) / OVER / 2, dy = (GRID.y1 - GRID.y0) / (GRID.ny - 1) / OVER / 2;      // die Bildpunkte sitzen mittig auf den Rasterpunkten
    var box = [[GRID.x0 - dx, GRID.y1 + dy], [GRID.x1 + dx, GRID.y1 + dy], [GRID.x1 + dx, GRID.y0 - dy], [GRID.x0 - dx, GRID.y0 - dy]];
    try {
      var src = map.getSource(GROUND);
      if (!url) { if (map.getLayer(GROUND)) map.setLayoutProperty(GROUND, 'visibility', 'none'); return; }
      if (src) src.updateImage({ url: url, coordinates: box });
      else {
        map.addSource(GROUND, { type: 'image', url: url, coordinates: box });
        map.addLayer({ id: GROUND, type: 'raster', source: GROUND, paint: { 'raster-fade-duration': 0, 'raster-resampling': 'linear', 'raster-opacity': 1 } }, map.getLayer('route-glow') ? 'route-glow' : undefined);
      }
      map.setLayoutProperty(GROUND, 'visibility', 'visible');
    } catch (e) { /* ohne Bodenbild bleiben die Körper */ }
  }
  function visible() { return usable() && prefs.on && state === 'ready' && !!data && !!app.dem(); }
  function sync() {
    if (!app) return;
    renderUi();
    if (!M) return;
    if (!visible()) { M.clear('clouds'); M.clear('rain'); setGround(null); built = { clouds: 0, rain: 0, ground: false }; L.emit('wx3d', stateOf()); return; }
    var f = fields(), clouds = prefs.clouds ? cloudMeshes(f) : [], rain = prefs.rain ? rainMeshes(f) : [], ground = groundImage(f);
    // Der Niederschlag wird nach den Wolken gezeichnet: so bleiben die Schleier auch beim Blick von oben durch die Wolkendecke sichtbar
    M.set('clouds', clouds, { z: 20, opacity: 1 });
    M.set('rain', rain, { z: 25, opacity: 1, moving: true });
    setGround(ground);
    built = { clouds: clouds.length, rain: rain.length, ground: !!ground };
    L.emit('wx3d', stateOf());
  }

  /* ---------- Bedienung ---------- */
  function hourLabel(k) {
    if (!data || !data.times[k]) return '–';
    return (k === 0 ? 'jetzt, ' : '+' + k + ' h, ') + L.localClock(data.times[k]) + ' Uhr';
  }
  function stateOf() {
    return { on: prefs.on, clouds: prefs.clouds, rain: prefs.rain, state: state, error: error, hour: hour, hours: data ? data.n : 0, at: data ? data.at : 0, time: data ? data.times[hour] : 0,
      meshes: built, usable: usable() };
  }
  function renderUi() {
    if (!ui.box) return;
    ui.on.checked = prefs.on; ui.clouds.checked = prefs.clouds; ui.rain.checked = prefs.rain;
    ui.clouds.disabled = ui.rain.disabled = !prefs.on;
    ui.time.hidden = !(prefs.on && data);
    if (data) { ui.range.max = String(data.n - 1); ui.range.value = String(hour); ui.out.textContent = hourLabel(hour); }
    ui.note.className = 'small ' + (state === 'error' ? 'bad' : 'muted');
    ui.note.textContent = !usable() ? 'Im Artefakt gibt es kein Wetter in 3D.' : !app.dem() ? 'Ohne 3D-Gelände wird das Wetter nicht als Körper gezeigt.' : !prefs.on ? 'Wolken und Niederschlag aus dem Wettermodell, als Körper auf ihrer Höhe über der Karte.' :
      state === 'loading' ? 'Die Modelldaten werden geladen …' : state === 'error' ? error :
      data ? 'Modell ICON-CH1 von MeteoSchweiz über Open-Meteo, geholt um ' + L.localClock(data.at) + ' Uhr. Eine Vorhersage auf einem Raster von rund 20 km, kein Messwert: die Form der Wolken ist ein Muster für den Bedeckungsgrad. Massgebend ist das amtliche Flugwetter.' + (error ? ' ' + error : '') : '';
  }
  function buildUi() {
    var host = L.$('wx3d-box'); if (!host) return;
    ui.box = host;
    ui.on = el('input', { type: 'checkbox', id: 'wx3d-on' }); ui.clouds = el('input', { type: 'checkbox', id: 'wx3d-clouds' }); ui.rain = el('input', { type: 'checkbox', id: 'wx3d-rain' });
    host.appendChild(el('div', { class: 'checks' }, [
      el('label', { class: 'check' }, [ui.on, el('span', { text: 'Wetter in 3D zeigen' }), el('small', { text: 'Modell ICON-CH1' })]),
      el('label', { class: 'check sub' }, [ui.clouds, el('span', { text: 'Wolken' }), el('small', { text: 'tief, mittel, hoch' })]),
      el('label', { class: 'check sub' }, [ui.rain, el('span', { text: 'Niederschlag' }), el('small', { text: 'Regen und Schnee' })])]));
    ui.range = el('input', { type: 'range', id: 'wx3d-t', min: '0', max: String(HOURS - 1), step: '1', value: '0', 'aria-label': 'Zeitpunkt des Wetters in 3D' });
    ui.out = el('output', { class: 'num', id: 'wx3d-out', text: '–' });
    ui.time = el('div', { class: 'subctl', id: 'wx3d-ctl', hidden: '' }, [ui.range, ui.out]);
    ui.note = el('p', { class: 'small muted', style: 'margin:8px 0 0' });
    host.appendChild(ui.time); host.appendChild(ui.note);
    ui.on.addEventListener('change', function () { setOn(ui.on.checked); });
    ui.clouds.addEventListener('change', function () { prefs.clouds = ui.clouds.checked; savePrefs(); sync(); });
    ui.rain.addEventListener('change', function () { prefs.rain = ui.rain.checked; savePrefs(); sync(); });
    ui.range.addEventListener('input', function () { setHour(+ui.range.value); });
  }
  function setHour(k) { if (!data) return; hour = clamp(Math.round(k) || 0, 0, data.n - 1); sync(); }
  function setOn(on) {
    prefs.on = !!on; savePrefs();
    if (prefs.on && usable()) load(false); else sync();
  }
  function init(a) {
    app = a; map = a.map;
    buildUi();
    if (!usable()) { renderUi(); return; }
    clearInterval(timer);
    timer = setInterval(function () { if (prefs.on && !document.hidden && data && Date.now() - data.at > KEEP_MS) load(true); }, 5 * 60000);
    document.addEventListener('visibilitychange', function () { if (!document.hidden && prefs.on && data && Date.now() - data.at > KEEP_MS) load(true); });
    if (prefs.on) load(false); else renderUi();
  }
  L.onApp(init);

  window.AlpiWx3D = { state: stateOf, set: setOn, setHour: setHour, reload: function () { return load(true); }, grid: GRID,
    /* Für Tests und Auskunft: die Werte des Modells an einem Ort zur gewählten Stunde */
    sample: function (lon, lat) {
      if (!data) return null;
      var f = fields(), x = (lon - GRID.x0) / (GRID.x1 - GRID.x0) * (GRID.nx - 1), y = (lat - GRID.y0) / (GRID.y1 - GRID.y0) * (GRID.ny - 1);
      return { low: at(f.low, x, y), mid: at(f.mid, x, y), high: at(f.high, x, y), rain: at(f.rain, x, y), lowAlt: at(f.lowAlt, x, y), midAlt: at(f.midAlt, x, y), zero: at(f.zero, x, y) };
    } };
})();
