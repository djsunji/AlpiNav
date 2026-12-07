/* AlpiNav – Hochnebel aus Messwerten und Wolken aus den METAR (window.AlpiFog). Reine Rechnung ohne Karte, läuft auch unter Node.
 *
 * Unter einer Hochnebeldecke ist die Luft feucht und die Sonne scheint nicht, darüber ist es trocken und sonnig. Aus den Messwerten
 * der Stationen von MeteoSchweiz (Sonnenscheindauer der letzten zehn Minuten, Feuchte, Temperatur) bekommt darum jede Station ein
 * Zeichen: unter der Decke, darüber oder unbekannt. Je Landesteil wird die Höhe gesucht, die diese Zeichen am besten trennt: das ist
 * die Obergrenze. Die Untergrenze kommt aus den METAR der Flugplätze unter der Decke, die Ausdehnung aus den Stationen unterhalb
 * der Obergrenze. Bei Nacht und tiefer Sonne sind die Zeichen unsicher: dann zählt eine Station nur, wenn auch das Wettermodell dort
 * tiefe Wolken hat. Eine Decke gilt erst, wenn ein METAR oder das Modell sie bestätigt.
 *
 * Höhen in Metern über Meer, Feuchte in Prozent, Sonnenschein in Minuten je zehn Minuten. */
(function (root, factory) {
  'use strict';
  var api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.AlpiFog = api;
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';
  var RAD = Math.PI / 180, KY = 111.32;
  var REGIONS = [
    { id: 'nord', name: 'Alpennordseite', strict: false },
    { id: 'sued', name: 'Alpensüdseite', strict: false },
    { id: 'wallis', name: 'Wallis', strict: true },            // in den inneren Alpentälern täuschen Schatten und Kaltluftseen: nur mit METAR
    { id: 'gr', name: 'Graubünden', strict: true }
  ];
  var EPS = 0.08;              // so oft meldet eine Station über der Decke fälschlich «darunter»
  var GAIN = 3;                // um so viel muss die Erklärung mit Decke besser sein als die ohne
  var MIN_UNDER = 3, MIN_ABOVE = 2, MIN_SHARE = 0.1, TOP_MAX = 2300, MAX_AGE = 45 * 60000;

  function clamp(v, a, b) { return v < a ? a : v > b ? b : v; }
  function fin(v) { return v !== null && v !== undefined && isFinite(v); }
  function smooth(a, b, v) { var t = clamp((v - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); }
  function median(a) { var s = a.slice().sort(function (x, y) { return x - y; }), n = s.length; return n ? (n % 2 ? s[(n - 1) / 2] : (s[n / 2 - 1] + s[n / 2]) / 2) : null; }

  /* Landesteil eines Orts: Alpennordseite, Alpensüdseite, Wallis, Graubünden. Die Grenzen folgen grob dem Alpenhauptkamm. */
  function regionOf(lon, lat) {
    if ((lon >= 8.42 && lon < 9.0 && lat < 46.53) || (lon >= 9.0 && lon < 9.25 && lat < 46.48) || (lon >= 9.25 && lon < 9.75 && lat < 46.42) || (lon >= 9.95 && lat < 46.40)) return 'sued';
    if (lon >= 6.98 && lon < 8.42 && lat < 46.30 + (lon - 7.19) * 0.228) return lat >= 45.84 + Math.max(0, lon - 7.9) * 1.2 ? 'wallis' : 'sued';
    if ((lon >= 9.35 && lat < 46.95) || (lon >= 8.72 && lon < 9.35 && lat < 46.84)) return 'gr';
    return 'nord';
  }

  /* Höhe der Sonne über dem Horizont in Grad (ohne Lichtbrechung), auf rund ein Zehntelgrad genau */
  function sunElev(ms, lon, lat) {
    var d = ms / 86400000 - 10957.5;                                   // Tage seit dem 1.1.2000, 12 Uhr UTC
    var g = (357.529 + 0.98560028 * d) * RAD, q = 280.459 + 0.98564736 * d;
    var lam = (q + 1.915 * Math.sin(g) + 0.020 * Math.sin(2 * g)) * RAD, eps = (23.439 - 0.00000036 * d) * RAD;
    var ra = Math.atan2(Math.cos(eps) * Math.sin(lam), Math.cos(lam)), dec = Math.asin(Math.sin(eps) * Math.sin(lam));
    var gmst = (18.697374558 + 24.06570982441908 * d) * 15;            // Sternzeit in Grad
    var ha = ((gmst + lon) % 360) * RAD - ra;
    return Math.asin(Math.sin(lat * RAD) * Math.sin(dec) + Math.cos(lat * RAD) * Math.cos(dec) * Math.cos(ha)) / RAD;
  }

  /* Feuchte bezogen auf Sättigung: unter null Grad ist die Luft über Eis schon bei weniger als 100 % gesättigt */
  function rhEff(rh, t) {
    if (!fin(rh)) return null;
    if (!fin(t) || t >= 0) return Math.min(100, rh);
    return Math.min(100, rh * Math.exp(17.62 * t / (243.12 + t)) / Math.exp(22.46 * t / (272.62 + t)));
  }

  /* Zeichen einer Station: { f: 1 unter der Decke | -1 darüber oder im Klaren, w: Gewicht 0..1, cloud: in der Wolke }, null wenn unbekannt.
   * elev: Sonnenhöhe in Grad, model: Anteil tiefer Wolken im Modell an diesem Ort (0..1) oder null. */
  function classify(o, elev, model) {
    if (!o) return null;
    var rh = rhEff(o.rh, o.t);
    if (rh === null && fin(o.t) && fin(o.td)) rh = clamp(100 - 5 * (o.t - o.td), 0, 100);
    var sun = fin(o.sun) ? o.sun : null, up = elev >= 4, high = elev >= 14;
    if (up && sun !== null && sun >= 5) return { f: -1, w: 1, cloud: false };                 // die Sonne scheint
    if (rh === null) return null;
    var dull = up && sun !== null && sun <= 1;
    if (rh <= 60 && !dull) return { f: -1, w: up && sun !== null ? 1 : 0.8, cloud: false };   // trockene Luft
    if (high && dull && rh >= 78) return { f: 1, w: 1, cloud: rh >= 97 };                     // hohe Sonne, kein Sonnenschein, feucht
    var weak = (dull && rh >= 65) || ((!up || sun === null) && rh >= 85);
    if (!weak) return null;
    var w = !fin(model) ? 0.5 : model >= 0.4 ? 1 : model < 0.15 ? 0 : 0.5;
    return w > 0 ? { f: 1, w: w, cloud: rh >= 97 } : null;
  }

  function ll(U, Ba, Bu, A) {                 // wie gut erklärt eine Decke bis zur Höhe T die Zeichen (Logarithmus der Wahrscheinlichkeit)
    var c = U + Ba > 0 ? U / (U + Ba) : 0, s = Bu * Math.log(EPS) + A * Math.log(1 - EPS);
    if (U > 0) s += U * Math.log(c);
    if (Ba > 0 && c < 1) s += Ba * Math.log(1 - c);
    return s;
  }
  /* Obergrenze in einer nach Höhe geordneten Liste von Zeichen suchen */
  function findTop(list) {
    var n = list.length, totU = 0, totC = 0, i;
    for (i = 0; i < n; i++) { if (list[i].f > 0) totU += list[i].w; else totC += list[i].w; }
    if (totU < MIN_UNDER || totC < MIN_ABOVE) return null;
    var none = totU * Math.log(EPS) + totC * Math.log(1 - EPS), best = null, U = 0, Ba = 0;
    for (i = 0; i < n - 1; i++) {
      if (list[i].f > 0) U += list[i].w; else Ba += list[i].w;
      if (list[i + 1].alt - list[i].alt < 1) continue;
      var s = ll(U, Ba, totU - U, totC - Ba);
      if (!best || s > best.s + 1e-9) best = { s: s, i: i, U: U, Ba: Ba, Bu: totU - U, A: totC - Ba };
    }
    if (!best || best.s < none + GAIN || best.U < MIN_UNDER || best.A < MIN_ABOVE) return null;
    var lo = null, hi = null, wet = 0, cnt = 0;
    for (i = 0; i <= best.i; i++) if (list[i].f > 0) { lo = list[i].alt; cnt++; if (list[i].rain) wet++; }
    if (lo === null || cnt < MIN_UNDER) return null;
    for (i = 0; i < n; i++) if (list[i].f < 0 && list[i].alt > lo) { hi = list[i].alt; break; }
    if (hi === null) return null;
    var share = best.U / (best.U + best.Ba);
    if (share < MIN_SHARE || wet / cnt >= 0.3) return null;                         // zu wenige Stationen, oder es regnet: das ist kein Hochnebel
    return { top: lo + Math.min((hi - lo) / 2, 200), lo: lo, hi: hi, under: cnt, clear: Math.round(best.Ba), above: Math.round(best.A), share: share };
  }

  /* Die ganze Auswertung.
   * inp: { stations: [[id, name, lon, lat, alt], ...], obs: { id: { time, t, td, rh, sun, rain } }, now,
   *        airports: [{ id, lon, lat, elev, ceil }]   ceil = tiefste Wolkendecke (BKN, OVC, Vertikalsicht) in m ü. M., null wenn keine,
   *        model: function (lon, lat) -> Anteil tiefer Wolken 0..1 oder null } */
  function analyse(inp) {
    inp = inp || {};
    var now = inp.now || Date.now(), obs = inp.obs || {}, model = typeof inp.model === 'function' ? inp.model : null, pts = [], latest = 0;
    (inp.stations || []).forEach(function (s) {
      var o = obs[s[0]];
      if (!o || !fin(s[2]) || !fin(s[3]) || !fin(s[4])) return;
      if (o.time && Math.abs(now - o.time) > (inp.maxAge || MAX_AGE)) return;         // alte Messwerte zählen nicht
      var m = model ? model(s[2], s[3]) : null, c = classify(o, sunElev(o.time || now, s[2], s[3]), m);
      if (!c) return;
      if (o.time > latest) latest = o.time;
      pts.push({ id: s[0], name: s[1], lon: s[2], lat: s[3], alt: s[4], f: c.f, w: c.w, cloud: c.cloud, rain: fin(o.rain) && o.rain > 0, model: fin(m) ? m : null, region: regionOf(s[2], s[3]), kind: 'station' });
    });
    var airports = (inp.airports || []).filter(function (a) { return a && fin(a.lon) && fin(a.lat) && fin(a.elev); }).map(function (a) {
      return { id: a.id, lon: a.lon, lat: a.lat, alt: a.elev, ceil: fin(a.ceil) ? a.ceil : null, region: regionOf(a.lon, a.lat), kind: 'metar' };
    });
    var regions = {}, decks = [], ext = {};
    REGIONS.forEach(function (R) {
      regions[R.id] = null;
      var list = pts.filter(function (p) { return p.region === R.id; }).sort(function (a, b) { return a.alt - b.alt; });
      if (list.length < MIN_UNDER + MIN_ABOVE) return;
      var d = findTop(list);
      if (!d || d.top > TOP_MAX) return;
      // Bestätigung: ein Flugplatz unter der Decke meldet eine tiefe Wolkendecke, sonst das Modell
      var aps = airports.filter(function (a) { return a.region === R.id && a.alt < d.top - 30; });
      var seen = aps.filter(function (a) { return a.ceil !== null && a.ceil <= d.top + 200; });
      var confirm = '';
      if (seen.length) confirm = 'metar';
      else if (aps.length >= 3 || R.strict) return;                                   // mehrere Flugplätze sehen keine Decke: dann gibt es keine
      else {
        var mv = list.filter(function (p) { return p.f > 0 && p.alt <= d.top && p.model !== null; }).map(function (p) { return p.model; });
        if (mv.length >= 2 && mv.reduce(function (a, b) { return a + b; }, 0) / mv.length >= 0.4) confirm = 'modell';
        else return;
      }
      // Untergrenze: aus den METAR, sonst die tiefste Station in der Wolke, sonst 300 m unter der Obergrenze
      var low = list[0].alt, bases = seen.filter(function (a) { return a.ceil <= d.top - 50; }).map(function (a) { return a.ceil; }), base, baseFrom;
      var inCloud = list.filter(function (p) { return p.f > 0 && p.cloud && p.alt <= d.top; });
      if (bases.length) { base = median(bases); baseFrom = 'metar'; }
      else if (inCloud.length) { base = inCloud[0].alt - 40; baseFrom = 'station'; }
      else { base = d.top - 300; baseFrom = ''; }
      base = clamp(base, Math.min(low, d.top - 80), d.top - 80);
      var deck = { id: R.id, name: R.name, top: d.top, base: base, baseFrom: baseFrom, confirm: confirm, under: d.under, clear: d.clear, above: d.above, share: d.share, lo: d.lo, hi: d.hi, airports: seen.length };
      regions[R.id] = deck; decks.push(deck);
      // Stützpunkte für die Ausdehnung: alles unterhalb der Obergrenze. 1 = unter der Decke, 0 = frei.
      var e = [];
      list.forEach(function (p) { if (p.alt <= d.top + 30) e.push({ lon: p.lon, lat: p.lat, v: p.f > 0 ? 1 : 0, w: p.w }); });
      aps.forEach(function (a) { e.push({ lon: a.lon, lat: a.lat, v: a.ceil !== null && a.ceil <= d.top + 200 ? 1 : 0, w: 1 }); });
      ext[R.id] = e;
    });

    /* Bedeckung 0..1 an einem Ort: aus den Stützpunkten des Landesteils, nach Abstand gewichtet; fern aller Stationen läuft sie aus */
    function coverAt(lon, lat) {
      var id = regionOf(lon, lat), e = ext[id];
      if (!e || !e.length) return 0;
      var kx = KY * Math.cos(lat * RAD), sum = 0, wsum = 0, near = 1e9;
      for (var i = 0; i < e.length; i++) {
        var dx = (e[i].lon - lon) * kx, dy = (e[i].lat - lat) * KY, d2 = dx * dx + dy * dy, w = e[i].w / (d2 + 25);
        sum += w * e[i].v; wsum += w;
        if (d2 < near) near = d2;
      }
      if (!wsum) return 0;
      return clamp((sum / wsum - 0.25) / 0.3, 0, 1) * (1 - smooth(35, 60, Math.sqrt(near)));
    }
    return { at: now, time: latest, n: pts.length, points: pts, regions: regions, decks: decks, any: decks.length > 0, coverAt: coverAt,
      topAt: function (lon, lat) { var d = regions[regionOf(lon, lat)]; return d ? d.top : null; } };
  }

  /* Felder auf einem Raster für die Zeichnung: Bedeckung, Ober- und Untergrenze je Rasterpunkt, an den Nähten geglättet.
   * grid: { x0, x1, nx, y0, y1, ny }, Punkt k = j * nx + i, j von Süden nach Norden. */
  function field(res, g) {
    var nx = g.nx, ny = g.ny, n = nx * ny, cover = new Float32Array(n), top = new Float32Array(n), base = new Float32Array(n), any = false, k, i, j;
    if (!res || !res.any) return { nx: nx, ny: ny, cover: cover, top: top, base: base, any: false };
    for (k = 0; k < n; k++) {
      i = k % nx; j = (k - i) / nx;
      var lon = g.x0 + (g.x1 - g.x0) * i / (nx - 1), lat = g.y0 + (g.y1 - g.y0) * j / (ny - 1), d = res.regions[regionOf(lon, lat)];
      if (d) { cover[k] = res.coverAt(lon, lat); top[k] = d.top; base[k] = d.base; } else { top[k] = NaN; base[k] = NaN; }
    }
    spread(top, nx, ny); spread(base, nx, ny);
    blur(cover, nx, ny); blur(top, nx, ny); blur(top, nx, ny); blur(base, nx, ny); blur(base, nx, ny);
    for (k = 0; k < n; k++) {
      i = k % nx; j = (k - i) / nx;
      cover[k] *= clamp(Math.min(i, j, nx - 1 - i, ny - 1 - j) / 3, 0, 1);            // am Rand des Rasters läuft die Decke aus
      if (cover[k] > 0.03) any = true;
    }
    return { nx: nx, ny: ny, cover: cover, top: top, base: base, any: any };
  }
  function spread(a, nx, ny) {                 // Lücken aus den Nachbarn füllen, bis das ganze Raster einen Wert hat
    var n = nx * ny, k, i, j;
    for (var pass = 0; pass < nx + ny; pass++) {
      var next = [];
      for (k = 0; k < n; k++) {
        if (a[k] === a[k]) continue;
        i = k % nx; j = (k - i) / nx;
        var s = 0, c = 0;
        for (var dj = -1; dj <= 1; dj++) for (var di = -1; di <= 1; di++) {
          var x = i + di, y = j + dj;
          if ((di || dj) && x >= 0 && y >= 0 && x < nx && y < ny && a[y * nx + x] === a[y * nx + x]) { s += a[y * nx + x]; c++; }
        }
        if (c) next.push(k, s / c);
      }
      if (!next.length) break;
      for (k = 0; k < next.length; k += 2) a[next[k]] = next[k + 1];
    }
    for (k = 0; k < n; k++) if (a[k] !== a[k]) a[k] = 0;
  }
  function blur(a, nx, ny) {
    var copy = Float32Array.from(a), n = nx * ny;
    for (var k = 0; k < n; k++) {
      var i = k % nx, j = (k - i) / nx, s = copy[k] * 2, c = 2;
      if (i > 0) { s += copy[k - 1]; c++; } if (i < nx - 1) { s += copy[k + 1]; c++; }
      if (j > 0) { s += copy[k - nx]; c++; } if (j < ny - 1) { s += copy[k + nx]; c++; }
      a[k] = s / c;
    }
  }

  /* ---------- Wolken aus den METAR ----------
   * Was ein Flugplatz meldet, gilt dort und jetzt. Jede Schicht bis 5000 ft über dem Platz liegt darum als Decke um den Flugplatz,
   * auf der gemeldeten Höhe und so dicht wie gemeldet (FEW 1–2, SCT 3–4, BKN 5–7, OVC 8 Achtel): voll bis 8 km, ausgelaufen bei 22 km.
   * Das Gelände schneidet die Decke zu, im Tal bleibt sie im Tal. «VV» heisst Nebel vom Boden an. Je Flugplatz höchstens zwei
   * Schichten: die tiefste und die dichteste darüber. Die Dicke meldet der METAR nicht: angenommen sind 250 m, bei höheren Schichten 300 m.
   * Höhen in m ü. M.; die Wolkenhöhen des METAR in ft über dem Platz. */
  var AMOUNT = { FEW: 0.25, SCT: 0.5, BKN: 0.8, OVC: 1 };
  var M_FULL = 8, M_GONE = 22, M_MAX = 1524, FT = 3.28084;
  /* a: { lon, lat, elev, clouds: [{ amt, base }], vv } wie aus dem METAR; Rückgabe [{ amt, cover, base, top }], von unten nach oben */
  function metarLayers(a) {
    if (!a || !fin(a.lon) || !fin(a.lat) || !fin(a.elev)) return [];
    if (fin(a.vv)) return [{ amt: 'VV', cover: 1, base: a.elev - 30, top: a.elev + Math.max(a.vv / FT, 60) + 120 }];
    var all = (a.clouds || []).filter(function (l) { return l && AMOUNT[l.amt] && fin(l.base) && l.base / FT <= M_MAX; }).map(function (l) {
      var agl = l.base / FT;
      return { amt: l.amt, cover: AMOUNT[l.amt], base: a.elev + agl, top: a.elev + agl + (agl < 900 ? 250 : 300) };
    }).sort(function (x, y) { return x.base - y.base; });
    if (all.length < 2) return all;
    var first = all[0], second = null;
    all.slice(1).forEach(function (l) { if (!second || l.cover > second.cover) second = l; });
    first.top = Math.max(first.base + 60, Math.min(first.top, second.base - 40));
    return [first, second];
  }
  /* Die Flugplätze mit ihren Schichten. fog: der Hochnebel, wenn er gezeichnet wird. Eine Schicht in seiner Decke fällt weg, damit
   * dieselbe Wolke nicht zweimal da ist. */
  function metarClouds(airports, fog) {
    var out = [];
    (airports || []).forEach(function (a) {
      var layers = metarLayers(a);
      if (fog && fog.any && layers.length) {
        var c = fog.coverAt(a.lon, a.lat), top = fog.topAt(a.lon, a.lat);
        if (c >= 0.4 && fin(top)) layers = layers.filter(function (l) { return l.base > top + 150; });
      }
      if (layers.length) out.push({ id: a.id, lon: a.lon, lat: a.lat, elev: a.elev, layers: layers });
    });
    return out;
  }
  /* Schicht b (0 die tiefste, 1 die dichteste darüber) an einem Ort: Bedeckung, Nähe zum Flugplatz (1 bis 8 km, 0 ab 22 km), Unter- und
   * Obergrenze; null ohne Flugplatz mit dieser Schicht.
   * Die Bedeckung ist die des stärksten Flugplatzes, die Höhen sind nach Abstand gemittelt: zwischen zwei Plätzen steigt die Decke sanft an. */
  function metarAt(list, lon, lat, b) {
    var kx = KY * Math.cos(lat * RAD), c = 0, near = 0, sb = 0, st = 0, sw = 0;
    for (var i = 0; i < (list || []).length; i++) {
      var l = list[i].layers[b || 0]; if (!l) continue;
      var dx = (list[i].lon - lon) * kx, dy = (list[i].lat - lat) * KY, d = Math.sqrt(dx * dx + dy * dy), f = 1 - smooth(M_FULL, M_GONE, d), w = (0.02 + f) / (d * d + 4);
      if (l.cover * f > c) c = l.cover * f;
      if (f > near) near = f;
      sb += w * l.base; st += w * l.top; sw += w;
    }
    return sw ? { cover: c, near: near, base: sb / sw, top: st / sw } : null;
  }
  /* Felder für die Zeichnung, je Schicht: Bedeckung, Unter- und Obergrenze je Rasterpunkt; am Rand des Rasters läuft die Decke aus */
  function metarField(list, g) {
    var nx = g.nx, ny = g.ny, n = nx * ny, bands = [], any = false;
    for (var b = 0; b < 2; b++) {
      var cover = new Float32Array(n), base = new Float32Array(n), top = new Float32Array(n), has = false;
      if ((list || []).some(function (a) { return a.layers[b]; })) for (var k = 0; k < n; k++) {
        var i = k % nx, j = (k - i) / nx, r = metarAt(list, g.x0 + (g.x1 - g.x0) * i / (nx - 1), g.y0 + (g.y1 - g.y0) * j / (ny - 1), b);
        if (!r) continue;
        cover[k] = r.cover * clamp(Math.min(i, j, nx - 1 - i, ny - 1 - j) / 3, 0, 1); base[k] = r.base; top[k] = r.top;
        if (cover[k] > 0.03) has = true;
      }
      bands.push({ cover: cover, base: base, top: top, any: has });
      if (has) any = true;
    }
    return { nx: nx, ny: ny, bands: bands, any: any };
  }

  /* Höhe für die Anzeige: auf 50 m gerundet, dazu in Fuss auf 100 ft */
  function altText(m) { var r = Math.round(m / 50) * 50; return r + ' m (' + Math.round(r * 3.28084 / 100) * 100 + ' ft)'; }
  function describe(d) { return d.name + ': Obergrenze um ' + altText(d.top) + ', Untergrenze um ' + altText(d.base); }

  return { REGIONS: REGIONS, regionOf: regionOf, sunElev: sunElev, rhEff: rhEff, classify: classify, findTop: findTop, analyse: analyse, field: field, describe: describe, altText: altText,
    metarLayers: metarLayers, metarClouds: metarClouds, metarAt: metarAt, metarField: metarField };
});
