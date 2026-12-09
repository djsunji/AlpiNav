/* AlpiNav – Wetter in 3D (window.AlpiWx3D): Wolken und Niederschlag als Körper über der Karte.
 *
 * Die Daten kommen aus dem Modell ICON-CH1 von MeteoSchweiz (über Open-Meteo), auf einem Raster von rund 20 km über der ganzen
 * Schweiz: Bedeckung tief, mittel und hoch, Wolkenuntergrenze, Niederschlag, Schneefall und Nullgradgrenze, für jetzt und die
 * nächsten Stunden. Gezeichnet wird über mesh3d.js: Wolkendecken als gestapelte Schalen auf ihrer Höhe (das Gelände ragt hindurch,
 * wo es höher ist), Niederschlag als Schleier, die von der Wolke zum Boden fallen, oberhalb der Nullgradgrenze als Schnee.
 * Das ist eine Vorhersage und kein Messwert: die Form der Wolken ist ein Muster, das den Bedeckungsgrad zeigt.
 *
 * Dazu kommt, was gemessen ist: der Hochnebel. fog.js liest aus den Messwerten der Stationen und den METAR, wo eine Decke liegt und
 * wie hoch sie reicht. Sie erscheint zur Stunde «jetzt» als geschlossenes Nebelmeer auf dieser Höhe und ersetzt dort die tiefen
 * Wolken des Modells. Das Wetter in 3D ist von Anfang an eingeschaltet. */
(function () {
  'use strict';
  var L = window.AlpiLib, W = window.AlpiWx, M = window.AlpiMesh3D, F = window.AlpiFog;
  var el = L.el, store = L.store, clamp = L.clamp, int = L.int;
  var GRID = { x0: 5.7, x1: 10.7, nx: 21, y0: 45.7, y1: 47.9, ny: 12 };
  var HOURS = 7, KEEP_MS = 55 * 60000, SHOW_MS = 6 * 3600000, KX = 111.32 * Math.cos(46.8 * Math.PI / 180), KY = 111.32;
  var LOW = { shells: 5, opacity: 0.5, cell: 9, color: [255, 255, 255] };
  var MID = { shells: 2, opacity: 0.42, cell: 16, color: [240, 243, 248], alt: 4300, thick: 260 };
  var HIGH = { opacity: 0.26, cell: 34, color: [255, 255, 255], alt: 8600 };
  var RAIN = [96, 150, 225], SNOW = [244, 247, 255];
  var FOG = { shells: 3, opacity: 0.5, cell: 13, color: [250, 251, 253] };          // drei Schalen übereinander decken zu sieben Achteln: die Karte schimmert durch
  var FOGGRID = { x0: GRID.x0, x1: GRID.x1, nx: 61, y0: GRID.y0, y1: GRID.y1, ny: 41 };      // feiner als das Modell: die Decke folgt den Stationen
  var METAR = { shells: 3, opacity: 0.5, cell: 9, color: [255, 255, 255], drift: 0.5 };          // gemeldete Wolken: wie der Hochnebel, aber locker wie die Wolken
  var MGRID = { x0: GRID.x0, x1: GRID.x1, nx: 121, y0: GRID.y0, y1: GRID.y1, ny: 81 };      // rund 3 km: die Decke eines Flugplatzes reicht rund 20 km weit
  var saved = store.get('wx3d', {}) || {};
  var prefs = { on: saved.on !== false, clouds: saved.clouds !== false, rain: saved.rain !== false, fog: saved.fog !== false };
  var app = null, map = null, data = null, hour = 0, state = 'idle', error = '', ui = {}, timer = 0, built = { clouds: 0, rain: 0, fog: 0, ground: false };
  var fogNow = null, fogTimer = 0, metarAps = [], metarDrawn = [];

  function savePrefs() { store.set('wx3d', prefs); }
  function usable() { return !!app && !app.artifact && !!M && !!W && W.state.live; }
  function points() {
    var pts = [];
    for (var j = 0; j < GRID.ny; j++) for (var i = 0; i < GRID.nx; i++) pts.push([GRID.x0 + (GRID.x1 - GRID.x0) * i / (GRID.nx - 1), GRID.y0 + (GRID.y1 - GRID.y0) * j / (GRID.ny - 1)]);
    return pts;
  }
  function num(v) { return v === null || v === undefined || !isFinite(v) ? NaN : +v; }
  var PTS = points();

  /* ---------- Daten ----------
   * Die Modelldaten bleiben im Browser liegen: beim nächsten Laden der Seite gelten sie bis KEEP_MS weiter, ohne neuen Abruf.
   * Kann Open-Meteo gerade nicht abgefragt werden, zeigt die Karte ältere Daten (bis SHOW_MS), mit ihrer Uhrzeit. */
  var FIELDS = ['base', 'low', 'mid', 'high', 'rain', 'snow', 'zero'];
  function keep() {
    var o = { v: 1, at: data.at, times: data.times };
    FIELDS.forEach(function (f) { o[f] = data[f].map(function (a) { return a.map(function (x) { return isFinite(x) ? Math.round(x * 1000) / 1000 : null; }); }); });
    store.set('wx3d-data', o);
  }
  function fromStore() {          // gespeicherte Daten ab der laufenden Stunde, null wenn nichts mehr gilt
    var o = store.get('wx3d-data', null), now = Date.now();
    if (!o || o.v !== 1 || !o.at || now - o.at > SHOW_MS || !Array.isArray(o.times) || !FIELDS.every(function (f) { return Array.isArray(o[f]) && o[f].length === GRID.nx * GRID.ny; })) return null;
    var k0 = 0;
    while (k0 < o.times.length - 1 && o.times[k0 + 1] <= now) k0++;
    var n = Math.min(HOURS, o.times.length - k0);
    if (n < 1 || o.times[k0] > now + 3600000) return null;
    var d = { at: o.at, pts: points(), n: n, times: o.times.slice(k0, k0 + n), stored: true };
    FIELDS.forEach(function (f) { d[f] = o[f].map(function (a) { return a.slice(k0, k0 + n).map(num); }); });
    d.low0 = Float32Array.from(d.low.map(function (a) { return isFinite(a[0]) ? clamp(a[0], 0, 1) : 0; }));
    return d;
  }
  function load(force) {
    if (!usable() || state === 'loading') return Promise.resolve(false);
    if (!force && data && Date.now() - data.at < KEEP_MS) { sync(); return Promise.resolve(true); }
    var pause = W.modelPause && W.modelPause();
    if (pause) {          // Open-Meteo hat abgewiesen: bis zum nächsten Versuch nichts abfragen
      state = data ? 'ready' : 'error'; error = W.limitText({ status: 429, until: pause.until, kind: pause.kind }) + (data ? ' Die Karte zeigt die Modelldaten von ' + L.localClock(data.at) + ' Uhr.' : '');
      sync(); return Promise.resolve(false);
    }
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
        data.low0 = Float32Array.from(data.low.map(function (a) { return isFinite(a[0]) ? clamp(a[0], 0, 1) : 0; }));      // tiefe Wolken jetzt: Gegenprobe für den Hochnebel
        if (hour >= n) hour = 0;
        keep();
        state = 'ready'; refreshFog(); sync(); return true;
      }).catch(function (e) {
        state = data ? 'ready' : 'error';
        error = (W.limitText(e) || 'Die Modelldaten für das Wetter in 3D sind im Moment nicht abrufbar' + (e && e.message ? ' (' + e.message + ')' : '') + '.') +
          (data ? ' Die Karte zeigt die Modelldaten von ' + L.localClock(data.at) + ' Uhr.' : '');
        sync(); return false;
      });
  }
  /* Werte des Rasters zur gewählten Stunde. Am Rand des Rasters läuft die Bedeckung auf null aus, damit keine Kante entsteht.
   * has: es gibt Modelldaten (sonst bleibt alles leer). fog: der gemessene Hochnebel, er ersetzt die tiefen Wolken des Modells. */
  function fields(has, fog, mlist) {
    var n = GRID.nx * GRID.ny, f = { low: new Float32Array(n), mid: new Float32Array(n), high: new Float32Array(n), rain: new Float32Array(n), snowShare: new Float32Array(n),
      lowAlt: new Float32Array(n), midAlt: new Float32Array(n), zero: new Float32Array(n) }, hasLow = [], hasMid = [];
    for (var k = 0; k < n; k++) {
      var i = k % GRID.nx, j = (k - i) / GRID.nx, rim = i === 0 || j === 0 || i === GRID.nx - 1 || j === GRID.ny - 1 ? 0 : 1;
      var lo = NaN, mi = NaN, hi = NaN, b = NaN, r = NaN, s = NaN, z = NaN;
      if (has) { lo = num(data.low[k][hour]); mi = num(data.mid[k][hour]); hi = num(data.high[k][hour]); b = num(data.base[k][hour]); r = num(data.rain[k][hour]); s = num(data.snow[k][hour]); z = num(data.zero[k][hour]); }
      f.low[k] = rim * clamp(isFinite(lo) ? lo : 0, 0, 1); f.mid[k] = rim * clamp(isFinite(mi) ? mi : 0, 0, 1); f.high[k] = rim * clamp(isFinite(hi) ? hi : 0, 0, 1);
      f.rain[k] = rim * (isFinite(r) && r > 0 ? r : 0); f.snowShare[k] = isFinite(r) && r > 0.02 && isFinite(s) ? clamp(s / (0.7 * r), 0, 1) : 0;          // Schnee in cm, 0,7 cm je mm Wasser
      f.zero[k] = isFinite(z) ? z : 2500;
      var known = isFinite(b) && b < 20000;
      // die Untergrenze gehört zur tiefsten Schicht, die es gibt
      hasLow[k] = known && f.low[k] > 0.05 && b < 3400; f.lowAlt[k] = hasLow[k] ? b : NaN;
      hasMid[k] = known && !(f.low[k] > 0.05) && f.mid[k] > 0.05 && b >= 2000 && b < 7000; f.midAlt[k] = hasMid[k] ? b : NaN;
    }
    fill(f.lowAlt, 1700); fill(f.midAlt, MID.alt);
    for (k = 0; k < n; k++) f.midAlt[k] = Math.max(f.midAlt[k], f.lowAlt[k] + 1200);          // die mittlere Schicht liegt immer klar über der tiefen
    if (fog) for (k = 0; k < n; k++) {
      var c = fog.coverAt(PTS[k][0], PTS[k][1]);
      if (c > 0 && f.lowAlt[k] < fog.topAt(PTS[k][0], PTS[k][1]) + 400) f.low[k] *= 1 - c;      // dieselbe Decke nicht zweimal zeichnen
    }
    // was ein Flugplatz meldet, geht der Rechnung vor: in seiner Nähe und auf gleicher Höhe fallen die tiefen Wolken des Modells weg
    if (mlist && mlist.length) for (k = 0; k < n; k++) for (var b = 0; b < 2; b++) {
      var r = F.metarAt(mlist, PTS[k][0], PTS[k][1], b);
      if (r && r.near > 0 && Math.abs(f.lowAlt[k] - r.base) < 500) f.low[k] *= 1 - r.near;
    }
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
    var b = M.builder(1, param), nx = GRID.nx, ny = GRID.ny, pts = PTS, any = false, k;
    b.room(nx * ny);
    for (k = 0; k < nx * ny; k++) b.v(pts[k][0], pts[k][1], alt(k), (pts[k][0] - GRID.x0) * KX + seed, (pts[k][1] - GRID.y0) * KY + seed * 0.37, [color[0], color[1], color[2], cover(k)]);
    for (var j = 0; j < ny - 1; j++) for (var i = 0; i < nx - 1; i++) {
      k = j * nx + i;
      if (Math.max(cover(k), cover(k + 1), cover(k + nx), cover(k + nx + 1)) < 0.03) continue;
      b.quad(k, k + 1, k + nx, k + nx + 1); any = true;
    }
    return any ? b.done() : [];
  }
  /* Die vierte Zahl je Schale: wie stark sie mit dem Wind zieht. Höhere Wolken ziehen schneller, der Hochnebel zieht nicht. */
  function cloudMeshes(f) {
    var out = [], s;
    // von unten nach oben: so mischen sich die Schalen richtig, wenn man von oben auf die Wolken schaut
    for (s = 0; s < LOW.shells; s++) (function (t) {
      out = out.concat(shell([t, LOW.opacity, LOW.cell, 1], LOW.color, function (k) { return f.lowAlt[k] + (260 + 620 * f.low[k]) * t; }, function (k) { return f.low[k]; }, 0));
    })(s / (LOW.shells - 1));
    for (s = 0; s < MID.shells; s++) (function (t) {
      out = out.concat(shell([t, MID.opacity, MID.cell, 1.25], MID.color, function (k) { return f.midAlt[k] + MID.thick * t; }, function (k) { return f.mid[k]; }, 311));
    })(s / (MID.shells - 1));
    out = out.concat(shell([0.5, HIGH.opacity, HIGH.cell, 1.6], HIGH.color, function () { return HIGH.alt; }, function (k) { return f.high[k] * 0.85; }, 733));
    return out;
  }
  /* Eine Decke in Schalen von der Unter- bis zur Obergrenze, auf dem Raster G. d: { cover, base, top } je Rasterpunkt; seed verschiebt das Muster. */
  function deckMeshes(G, d, style, seed) {
    var out = [], nx = G.nx, ny = G.ny, n = nx * ny;
    for (var s = 0; s < style.shells; s++) (function (t) {
      var b = M.builder(1, [t, style.opacity, style.cell, style.drift || 0]), any = false, k, i, j;
      b.room(n);
      for (k = 0; k < n; k++) {
        i = k % nx; j = (k - i) / nx;
        var lon = G.x0 + (G.x1 - G.x0) * i / (nx - 1), lat = G.y0 + (G.y1 - G.y0) * j / (ny - 1);
        b.v(lon, lat, d.base[k] + (d.top[k] - d.base[k]) * t, (lon - G.x0) * KX + seed[0], (lat - G.y0) * KY + seed[1], [style.color[0], style.color[1], style.color[2], d.cover[k]]);
      }
      for (j = 0; j < ny - 1; j++) for (i = 0; i < nx - 1; i++) {
        k = j * nx + i;
        if (Math.max(d.cover[k], d.cover[k + 1], d.cover[k + nx], d.cover[k + nx + 1]) < 0.03) continue;
        b.quad(k, k + 1, k + nx, k + nx + 1); any = true;
      }
      if (any) out = out.concat(b.done());
    })(s / (style.shells - 1));
    return out;
  }
  /* Der gemessene Hochnebel: eine geschlossene Decke in drei Schalen von der Unter- bis zur Obergrenze. Das Gelände ragt heraus. */
  function fogMeshes(ff) { return deckMeshes(FOGGRID, ff, FOG, [97, 53]); }
  /* Die gemeldeten Wolken der Flugplätze: je Schicht eine Decke um den Platz auf der gemeldeten Höhe (fog.js, metarField) */
  function metarMeshes(mf) {
    var out = [];
    mf.bands.forEach(function (band, i) { if (band.any) out = out.concat(deckMeshes(MGRID, band, METAR, [41 + 173 * i, 29 + 61 * i])); });
    return out;
  }
  /* Die Flugplätze mit frischem METAR: Höhe, tiefste Wolkendecke über Meer und die gemeldeten Schichten (ft über dem Platz) */
  function fogAirports() {
    var out = [], now = Date.now();
    app.data.airports.forEach(function (a) {
      var x = W.metarOf(a.icao, now);
      if (!x || x.old) return;
      var elev = a.elev_ft / L.M2FT, c = x.m.ceiling;
      out.push({ id: a.icao, lon: a.lon, lat: a.lat, elev: elev, ceil: c === null || c === undefined || !isFinite(c) ? null : elev + c / L.M2FT,
        clouds: x.m.clouds || [], vv: x.m.vv === undefined ? null : x.m.vv });
    });
    return out;
  }
  function modelLow(lon, lat) {
    if (!data || !data.low0) return null;
    var x = (lon - GRID.x0) / (GRID.x1 - GRID.x0) * (GRID.nx - 1), y = (lat - GRID.y0) / (GRID.y1 - GRID.y0) * (GRID.ny - 1);
    return x < 0 || y < 0 || x > GRID.nx - 1 || y > GRID.ny - 1 ? null : at(data.low0, x, y);
  }
  function refreshFog() {
    fogNow = null; metarAps = [];
    if (!F || !usable()) return;
    try { metarAps = fogAirports(); } catch (e) { metarAps = []; }
    if (!window.ALPINAV_STATIONS || !W.state.obsAt) return;
    try { fogNow = F.analyse({ stations: window.ALPINAV_STATIONS, obs: W.state.obs, now: Date.now(), airports: metarAps, model: data && data.low0 ? modelLow : null }); }
    catch (e) { fogNow = null; }
  }
  function fogLater() { clearTimeout(fogTimer); fogTimer = setTimeout(function () { refreshFog(); sync(); }, 200); }      // Messwerte und METAR kommen kurz nacheinander
  function rnd(seed) { var x = Math.sin(seed * 127.1 + 311.7) * 43758.5453; return x - Math.floor(x); }
  function at(a, x, y) {                    // Wert eines Rasterfelds an einem Ort (x, y in Rasterschritten), geradlinig dazwischen
    var nx = GRID.nx, ny = GRID.ny, i = clamp(Math.floor(x), 0, nx - 2), j = clamp(Math.floor(y), 0, ny - 2), u = clamp(x - i, 0, 1), v = clamp(y - j, 0, 1), k = j * nx + i;
    return (a[k] * (1 - u) + a[k + 1] * u) * (1 - v) + (a[k + nx] * (1 - u) + a[k + nx + 1] * u) * v;
  }
  /* Niederschlag: weiche Vorhänge unter der Wolke, so wie man Regen von weitem sieht. Je Rasterfeld zwei bis vier Schäfte an
   * zufälligen Orten, jeder aus drei senkrechten Flächen im Winkel von 60 Grad: so ist er von jeder Seite gleich breit und nie nur ein
   * Strich. Quer läuft die Deckkraft weich aus, der Höhe nach ist der Vorhang gleich unter der Wolke am dichtesten und wird gegen den
   * Boden lichter; der Wind trägt das untere Ende mit. Unter der Nullgradgrenze Regen in Blaugrau, darüber Schnee in Weiss. */
  var SHAFT = [[-1, 0], [-0.55, 0.6], [0, 1], [0.55, 0.6], [1, 0]], RAIN_SHAFT = [84, 106, 140], SNOW_SHAFT = [208, 218, 240];
  function rainMeshes(f) {
    var b = M.builder(2, [0.55, 0, 0, 0]), nx = GRID.nx, ny = GRID.ny, any = false, wk = windKt();
    var dx = (GRID.x1 - GRID.x0) / (nx - 1), dy = (GRID.y1 - GRID.y0) / (ny - 1), cell = Math.min(dx * KX, dy * KY);
    var wkt = Math.sqrt(wk[0] * wk[0] + wk[1] * wk[1]), wdir = wkt > 0 ? [wk[0] / wkt, wk[1] / wkt] : [0, 0];
    for (var j = 0; j < ny - 1; j++) for (var i = 0; i < nx - 1; i++) {
      var k = j * nx + i, most = Math.max(f.rain[k], f.rain[k + 1], f.rain[k + nx], f.rain[k + nx + 1]);
      if (most < 0.1) continue;
      var count = most > 2 ? 4 : most > 0.6 ? 3 : 2;
      for (var q = 0; q < count; q++) {
        var seed = k * 7 + q, cx = i + 0.1 + 0.8 * rnd(seed), cy = j + 0.1 + 0.8 * rnd(seed + 0.5), mm = at(f.rain, cx, cy);
        if (mm < 0.08) continue;
        var half = cell * (0.15 + 0.13 * rnd(seed + 0.75)) * (mm > 1 ? 1.2 : 1);          // halbe Breite in km
        var top = at(f.low, cx, cy) > 0.15 ? at(f.lowAlt, cx, cy) + 150 : at(f.midAlt, cx, cy), zero = at(f.zero, cx, cy), snowy = at(f.snowShare, cx, cy);
        top = clamp(top, 900, 6500);
        var allSnow = zero <= 350 || snowy > 0.85, a0 = clamp(0.08 + 0.16 * Math.sqrt(mm), 0.1, 0.44) * (allSnow ? 0.9 : 1);
        // so weit trägt der Wind das untere Ende auf dem Weg von der Wolke zum Boden (Schnee fällt langsamer), höchstens gut die halbe Breite
        var lean = Math.min(wkt * 0.5144 * (top + 200) / (allSnow ? 1.3 : 5.5) * 0.45 / 1000, half * 0.7);
        var prof = [[-200, 0.55], [top * 0.45, 0.85], [top * 0.8, 1], [top, 0]], alts = prof.map(function (r) { return r[0]; });
        var band = !allSnow && zero > 0 && zero < top - 250;          // Regen unten, Schnee oben: weicher Übergang an der Nullgradgrenze
        if (band) alts.push(zero - 120, zero + 120);
        alts.sort(function (x, y) { return x - y; });
        var rows = [];
        alts.forEach(function (alt) { if (!rows.length || alt - rows[rows.length - 1][0] > 40) rows.push([alt, profAt(prof, alt)]); });
        var rot = rnd(seed + 0.25) * Math.PI / 3, lon0 = GRID.x0 + cx * dx, lat0 = GRID.y0 + cy * dy;
        b.room(3 * SHAFT.length * rows.length);
        for (var p = 0; p < 3; p++) {
          var ang = rot + p * Math.PI / 3, ux = Math.cos(ang), uy = Math.sin(ang), base = (seed % 13) * 997 + p * 331;
          for (var c = 0; c < SHAFT.length; c++) {
            var h = SHAFT[c][0] * half;
            for (var r = 0; r < rows.length; r++) {
              var alt = rows[r][0], sl = lean * (top - alt) / (top + 200), col = allSnow ? SNOW_SHAFT : band ? mixRgb(RAIN_SHAFT, SNOW_SHAFT, clamp((alt - zero + 120) / 240, 0, 1)) : RAIN_SHAFT;
              var id = b.v(lon0 + (ux * h + wdir[0] * sl) / KX, lat0 + (uy * h + wdir[1] * sl) / KY, alt, base + h * 1000, ang, [col[0], col[1], col[2], a0 * SHAFT[c][1] * rows[r][1]]);
              if (c > 0 && r > 0) b.quad(id - rows.length - 1, id - 1, id - rows.length, id);
            }
          }
        }
        any = true;
      }
    }
    return any ? b.done() : [];
  }
  function profAt(prof, alt) {          // Deckkraft der Höhe nach, geradlinig zwischen den Stützwerten
    for (var n = 1; n < prof.length; n++) if (alt <= prof[n][0]) return prof[n - 1][1] + (prof[n][1] - prof[n - 1][1]) * clamp((alt - prof[n - 1][0]) / (prof[n][0] - prof[n - 1][0]), 0, 1);
    return prof[prof.length - 1][1];
  }
  function mixRgb(a, b, t) { return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t]; }
  /* Von oben gesehen wären die Vorhänge nur Striche: flach blickend blenden sie aus, dann zeigt der Farbton am Boden den Niederschlag */
  function rainFade() { return map ? clamp((map.getPitch() - 15) / 25, 0, 1) : 1; }
  /* Auf dem Gelände: der Schatten der Wolken und, wo es regnet oder schneit, ein Farbton. So liest sich das Wetter auch beim Blick
   * senkrecht von oben, wo die Schleier des Niederschlags nur als Striche erscheinen. Ein kleines Bild, das die Karte weich vergrössert. */
  var GROUND = 'wx3d-ground', OVER = 4;
  function groundImage(f, fog) {
    var w = (GRID.nx - 1) * OVER + 1, h = (GRID.ny - 1) * OVER + 1, c = document.createElement('canvas');
    c.width = w; c.height = h;
    var x = c.getContext('2d'), img = x.createImageData(w, h), d = img.data, any = false;
    for (var py = 0; py < h; py++) for (var px = 0; px < w; px++) {
      var gx = px / OVER, gy = (h - 1 - py) / OVER, o = (py * w + px) * 4;                // die oberste Zeile ist der Norden
      var sh = prefs.clouds ? clamp(0.30 * at(f.low, gx, gy) + 0.13 * at(f.mid, gx, gy), 0, 0.36) : 0;
      if (fog) sh = Math.max(sh, 0.30 * fog.coverAt(GRID.x0 + (GRID.x1 - GRID.x0) * gx / (GRID.nx - 1), GRID.y0 + (GRID.y1 - GRID.y0) * gy / (GRID.ny - 1)));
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
  function shown() { return usable() && prefs.on && !!app.dem(); }
  /* Zug der Wolken: der mittlere Wind der Bergstationen, auf der Karte rund 15-mal so schnell wie in Wirklichkeit, damit man es
   * sieht. Bei Windstille oder ohne Messwerte ziehen sie nicht, sie verändern nur langsam ihre Form. Ergebnis in km/s (Ost, Nord). */
  var DRIFT = 0.0075;          // km/s je Knoten
  function windKt() {          // mittlerer Wind der Bergstationen in Knoten, dorthin, wohin er weht: [Ost, Nord]
    var T = window.AlpiTurb, list = T && window.ALPINAV_STATIONS && W.state.obs ? T.winds(window.ALPINAV_STATIONS, W.state.obs, Date.now()) : [];
    if (list.length < 3) return [0, 0];
    var u = 0, v = 0;
    list.forEach(function (w) { var r = w.dir * Math.PI / 180; u -= Math.sin(r) * w.kt; v -= Math.cos(r) * w.kt; });
    return [u / list.length, v / list.length];
  }
  function drift() {
    var w = windKt(), u = w[0], v = w[1];
    var kt = Math.sqrt(u * u + v * v);
    if (kt < 3) return [0, 0];
    var s = Math.min(kt, 45) / kt * DRIFT;
    return [u * s, v * s];
  }
  /* Der Hochnebel ist gemessen und gilt für jetzt: bei den Stunden der Vorhersage zeigt die Karte wieder die Wolken des Modells */
  function fogShown() { return shown() && prefs.fog && hour === 0 && !!fogNow && fogNow.any ? fogNow : null; }
  /* Die gemeldeten Wolken gelten wie der Hochnebel für jetzt; sie gehören zum Schalter «Wolken». Leer, wenn nichts zu zeigen ist. */
  function metarShown(fog) { return shown() && prefs.clouds && hour === 0 && F && F.metarClouds ? F.metarClouds(metarAps, fog) : []; }
  function sync() {
    if (!app) return;
    if (!M) { renderUi(); return; }
    var model = shown() && state === 'ready' && !!data, fog = fogShown(), mlist = metarShown(fog);
    metarDrawn = mlist;
    renderUi();
    if (!model && !fog && !mlist.length) {
      M.clear('fog'); M.clear('metar'); M.clear('clouds'); M.clear('rain'); setGround(null);
      built = { clouds: 0, rain: 0, fog: 0, metar: 0, ground: false }; L.emit('wx3d', stateOf()); return;
    }
    var f = fields(model, fog, mlist), ff = fog ? F.field(fog, FOGGRID) : null, mf = mlist.length ? F.metarField(mlist, MGRID) : null;
    var deck = ff && ff.any ? fogMeshes(ff) : [], low = mf && mf.any ? metarMeshes(mf) : [];
    var clouds = model && prefs.clouds ? cloudMeshes(f) : [], rain = model && prefs.rain ? rainMeshes(f) : [], ground = groundImage(f, deck.length ? fog : null);
    // Von unten nach oben: zuerst das Nebelmeer, dann die gemeldeten Wolken, dann die Wolken des Modells. Der Niederschlag wird danach
    // gezeichnet: so bleiben die Schleier auch beim Blick von oben durch die Wolkendecke sichtbar.
    if (M.wind) M.wind.apply(null, drift());
    M.set('fog', deck, { z: 18, opacity: 1, moving: 240 });          // Wolken und Nebel bewegen sich langsam: wenige Bilder je Sekunde genügen
    M.set('metar', low, { z: 19, opacity: 1, moving: 200 });
    M.set('clouds', clouds, { z: 20, opacity: 1, moving: 160 });
    M.set('rain', rain, { z: 25, opacity: rainFade(), moving: true });
    setGround(ground);
    built = { clouds: clouds.length, rain: rain.length, fog: deck.length, metar: low.length, ground: !!ground };
    L.emit('wx3d', stateOf());
  }

  /* ---------- Bedienung ---------- */
  function hourLabel(k) {
    if (!data || !data.times[k]) return '–';
    return (k === 0 ? 'jetzt, ' : '+' + k + ' h, ') + L.localClock(data.times[k]) + ' Uhr';
  }
  function stateOf() {
    return { on: prefs.on, clouds: prefs.clouds, rain: prefs.rain, fog: prefs.fog, state: state, error: error, hour: hour, hours: data ? data.n : 0, at: data ? data.at : 0, time: data ? data.times[hour] : 0,
      meshes: built, usable: usable(), decks: fogNow ? fogNow.decks.map(function (d) { return { id: d.id, name: d.name, top: Math.round(d.top), base: Math.round(d.base), confirm: d.confirm, under: d.under, above: d.above }; }) : [],
      fogTime: fogNow ? fogNow.time : 0, fogStations: fogNow ? fogNow.n : 0,
      metar: metarDrawn.map(function (a) { return { id: a.id, layers: a.layers.map(function (l) { return { amt: l.amt, base: Math.round(l.base), top: Math.round(l.top) }; }) }; }) };
  }
  /* Zeile «Hochnebel» in der Übersicht oben im Reiter «Wetter»: was die Messwerte gerade zeigen */
  function fogCard() {
    var host = L.$('wx-now'); if (!host) return;
    if (!ui.card) { ui.card = el('div', { class: 'wn', id: 'wn-fog', hidden: '' }); host.insertBefore(ui.card, host.firstChild); }
    var decks = usable() && fogNow ? fogNow.decks : [];
    ui.card.hidden = !decks.length;
    if (decks.length) {
      var kids = [el('strong', { text: 'Hochnebel' })];
      decks.forEach(function (d) { kids.push(el('span', { class: 'wn-row', text: F.describe(d) })); });
      kids.push(el('small', { text: 'Aus den Messwerten von ' + L.localClock(fogNow.time) + ' Uhr, ' + (decks.some(function (d) { return d.confirm === 'metar'; }) ? 'bestätigt durch METAR' : 'bestätigt durch das Wettermodell') +
        (fogShown() ? '.' : !prefs.on || !prefs.fog ? '. Auf der Karte ausgeschaltet.' : hour !== 0 ? '. Die Karte zeigt gerade eine Stunde der Vorhersage.' : '.') }));
      L.clear(ui.card); kids.forEach(function (k) { ui.card.appendChild(k); });
    }
    host.hidden = !host.querySelector('.wn:not([hidden])');
  }
  function renderUi() {
    if (!ui.box) return;
    fogCard();
    ui.on.checked = prefs.on; ui.clouds.checked = prefs.clouds; ui.rain.checked = prefs.rain; ui.fog.checked = prefs.fog;
    ui.clouds.disabled = ui.rain.disabled = ui.fog.disabled = !prefs.on;
    ui.time.hidden = !(prefs.on && data);
    if (data) { ui.range.max = String(data.n - 1); ui.range.value = String(hour); ui.out.textContent = hourLabel(hour); }
    ui.note.className = 'small ' + (state === 'error' ? 'bad' : 'muted');
    var fogText = !prefs.fog ? '' : fogShown() ? ' Hochnebel aus den Messwerten.' :
      fogNow && fogNow.any && hour !== 0 ? ' Hochnebel nur für jetzt.' : fogNow && !fogNow.any ? ' Kein Hochnebel gemessen.' : '';
    ui.note.textContent = !usable() ? 'Im Artefakt gibt es kein Wetter in 3D.' : !app.dem() ? 'Ohne 3D-Gelände wird das Wetter nicht als Körper gezeigt.' : !prefs.on ? '' :
      state === 'loading' ? 'Die Modelldaten werden geladen …' + fogText : state === 'error' ? error + fogText :
      data ? 'Stand ' + L.localClock(data.at) + ' Uhr.' + fogText + (error ? ' ' + error : '') : fogText.trim();
    // Herkunft und Grenzen (Modell, Raster, kein Messwert) stehen im Disclaimer
    if (app && app.hintLink && usable() && prefs.on) { ui.note.appendChild(document.createTextNode(' ')); ui.note.appendChild(app.hintLink('wetter3d')); }
  }
  function buildUi() {
    var host = L.$('wx3d-box'); if (!host) return;
    ui.box = host;
    ui.on = el('input', { type: 'checkbox', id: 'wx3d-on' }); ui.clouds = el('input', { type: 'checkbox', id: 'wx3d-clouds' }); ui.rain = el('input', { type: 'checkbox', id: 'wx3d-rain' });
    ui.fog = el('input', { type: 'checkbox', id: 'wx3d-fog' });
    host.appendChild(el('div', { class: 'checks' }, [
      el('label', { class: 'check' }, [ui.on, el('span', { text: 'Wetter in 3D zeigen' })]),
      el('label', { class: 'check sub' }, [ui.fog, el('span', { text: 'Hochnebel' })]),
      el('label', { class: 'check sub' }, [ui.clouds, el('span', { text: 'Wolken' })]),
      el('label', { class: 'check sub' }, [ui.rain, el('span', { text: 'Niederschlag' })])]));
    ui.range = el('input', { type: 'range', id: 'wx3d-t', min: '0', max: String(HOURS - 1), step: '1', value: '0', 'aria-label': 'Zeitpunkt des Wetters in 3D' });
    ui.out = el('output', { class: 'num', id: 'wx3d-out', text: '–' });
    ui.time = el('div', { class: 'subctl', id: 'wx3d-ctl', hidden: '' }, [ui.range, ui.out]);
    ui.note = el('p', { class: 'small muted', style: 'margin:8px 0 0' });
    host.appendChild(ui.time); host.appendChild(ui.note);
    ui.on.addEventListener('change', function () { setOn(ui.on.checked); });
    ui.clouds.addEventListener('change', function () { prefs.clouds = ui.clouds.checked; savePrefs(); sync(); });
    ui.rain.addEventListener('change', function () { prefs.rain = ui.rain.checked; savePrefs(); sync(); });
    ui.fog.addEventListener('change', function () { setFog(ui.fog.checked); });
    ui.range.addEventListener('input', function () { setHour(+ui.range.value); });
  }
  function setHour(k) { if (!data) return; hour = clamp(Math.round(k) || 0, 0, data.n - 1); sync(); }
  function setOn(on) {
    prefs.on = !!on; savePrefs();
    if (prefs.on && usable()) load(false); else sync();
  }
  function setFog(on) { prefs.fog = !!on; savePrefs(); sync(); }
  function init(a) {
    app = a; map = a.map;
    buildUi();
    if (!usable()) { renderUi(); return; }
    clearInterval(timer);
    var stale = function () { return !data || Date.now() - data.at > KEEP_MS; };
    timer = setInterval(function () { if (prefs.on && !document.hidden && stale()) load(true); }, 5 * 60000);
    document.addEventListener('visibilitychange', function () { if (!document.hidden && prefs.on && stale()) load(true); });
    L.on('wx-obs', fogLater); L.on('wx-metar', fogLater);
    var fade = rainFade();
    map.on('pitch', function () { var o = rainFade(); if (Math.abs(o - fade) > 0.02 || (o === 0) !== (fade === 0) || (o === 1) !== (fade === 1)) { fade = o; M.style('rain', { opacity: o }); } });
    data = fromStore();          // Daten vom letzten Laden der Seite
    if (data) state = 'ready';
    refreshFog();
    if (prefs.on) load(false); else renderUi();
  }
  L.onApp(init);

  window.AlpiWx3D = { state: stateOf, set: setOn, setFog: setFog, setHour: setHour, reload: function () { return load(true); }, grid: GRID,
    /* Der gemessene Hochnebel an einem Ort: Bedeckung 0..1 und Obergrenze in m ü. M., null ohne Auswertung */
    fogAt: function (lon, lat) { return fogNow ? { cover: fogNow.coverAt(lon, lat), top: fogNow.topAt(lon, lat) } : null; },
    /* Die gemeldeten Wolken an einem Ort: Schicht 0 die tiefste, 1 die dichteste darüber; Bedeckung 0..1, Unter- und Obergrenze in m ü. M. */
    metarAt: function (lon, lat, b) { return F && F.metarAt ? F.metarAt(metarDrawn, lon, lat, b || 0) : null; },
    /* Für Tests und Auskunft: die Werte des Modells an einem Ort zur gewählten Stunde */
    sample: function (lon, lat) {
      if (!data) return null;
      var f = fields(true, fogShown(), metarDrawn), x = (lon - GRID.x0) / (GRID.x1 - GRID.x0) * (GRID.nx - 1), y = (lat - GRID.y0) / (GRID.y1 - GRID.y0) * (GRID.ny - 1);
      return { low: at(f.low, x, y), mid: at(f.mid, x, y), high: at(f.high, x, y), rain: at(f.rain, x, y), lowAlt: at(f.lowAlt, x, y), midAlt: at(f.midAlt, x, y), zero: at(f.zero, x, y) };
    } };
})();
