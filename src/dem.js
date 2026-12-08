/* AlpiNav – Geländehöhen aus den Höhenkacheln lesen (window.AlpiDem).
 * Die Karte zeichnet das Gelände selber. Für Höhenprofile, Sicherheitshöhen und den Flugmodus braucht die App die Höhen aber als Zahlen:
 * dafür werden dieselben Kacheln (Terrarium-Kodierung) geladen und Bildpunkt für Bildpunkt gelesen. */
(function () {
  'use strict';
  var L = window.AlpiLib;
  var src = null;            // { url(z,x,y) -> Adresse oder null, size, zooms: [bevorzugt ... gröber] }
  var cache = {}, order = [], MAX = 36;

  function init(dem, own) {
    cache = {}; order = [];
    if (!dem) { src = null; return; }
    if (dem.embedded && own) {
      var base = own.base;
      try { base = new URL(own.base, document.baseURI).href; } catch (e) { /* relativer Pfad bleibt */ }
      src = { size: own.tileSize || 512, zooms: [],
        url: function (z, x, y) { var r = own.ranges[z]; return (r && x >= r[0] && x <= r[2] && y >= r[1] && y <= r[3]) ? base + z + '/' + x + '/' + y + '.' + (own.ext || 'webp') : null; } };
      for (var z = own.maxzoom; z >= own.minzoom; z--) src.zooms.push(z);
    } else {
      var tpl = dem.spec.tiles[0], size = dem.spec.tileSize || 256, top = size >= 512 ? 10 : 11, max = dem.spec.maxzoom || top;
      src = { size: size, zooms: [top, top - 1, top - 2, top - 3], fine: [],
        url: function (z, x, y) { return tpl.replace('{z}', z).replace('{x}', x).replace('{y}', y); } };
      for (var f = max; f > top; f--) src.fine.push(f);          // feinere Stufen für Wanderwege: dort zählen Höhenmeter auf kurzen Strecken
    }
  }
  function ready() { return !!src; }

  function load(z, x, y, soon) {          // soon: vor den Kacheln der Karte holen (die Kamera wartet darauf)
    var key = z + '/' + x + '/' + y;
    if (cache[key]) return cache[key].promise;
    var url = src.url(z, x, y);
    var entry = { data: null, w: 0, h: 0, failed: false, promise: null };
    if (!url) { entry.failed = true; entry.promise = Promise.resolve(entry); cache[key] = entry; return entry.promise; }
    entry.promise = fetch(url, { mode: 'cors', credentials: 'omit', priority: soon ? 'high' : 'auto' })
      .then(function (r) { if (!r.ok) throw new Error('HTTP ' + r.status); return r.blob(); })
      .then(function (b) { return createImageBitmap(b); })
      .then(function (bmp) {
        var c = (typeof OffscreenCanvas !== 'undefined') ? new OffscreenCanvas(bmp.width, bmp.height) : L.el('canvas', { width: bmp.width, height: bmp.height });
        var g = c.getContext('2d', { willReadFrequently: true });
        g.drawImage(bmp, 0, 0);
        entry.data = g.getImageData(0, 0, bmp.width, bmp.height).data; entry.w = bmp.width; entry.h = bmp.height;
        if (bmp.close) bmp.close();
        return entry;
      })
      .catch(function () { entry.failed = true; return entry; });
    cache[key] = entry; order.push(key);
    while (order.length > MAX) { var old = order.shift(); if (cache[old] && cache[old] !== entry) delete cache[old]; }
    return entry.promise;
  }
  function px(t, x, y) {
    var i = (Math.max(0, Math.min(t.h - 1, y)) * t.w + Math.max(0, Math.min(t.w - 1, x))) * 4, d = t.data;
    return d[i] * 256 + d[i + 1] + d[i + 2] / 256 - 32768;
  }
  function read(t, fx, fy, corner) {          // fx, fy: Lage in der Kachel 0..1, zwischen vier Bildpunkten gemittelt; corner: Werte auf den Ecken der Bildpunkte wie in der Karte
    var o = corner ? 0 : 0.5, X = fx * t.w - o, Y = fy * t.h - o, x0 = Math.floor(X), y0 = Math.floor(Y), tx = X - x0, ty = Y - y0;
    return (px(t, x0, y0) * (1 - tx) + px(t, x0 + 1, y0) * tx) * (1 - ty) + (px(t, x0, y0 + 1) * (1 - tx) + px(t, x0 + 1, y0 + 1) * tx) * ty;
  }
  function tileAt(lon, lat, z) {
    var n = Math.pow(2, z), mx = L.mercX(lon) * n, my = L.mercY(lat) * n;
    return { z: z, x: Math.floor(mx), y: Math.floor(my), fx: mx - Math.floor(mx), fy: my - Math.floor(my) };
  }
  /* Höhe in m ü. M. an einem Punkt, null wenn nichts verfügbar ist */
  function sample(lon, lat, zi) {
    if (!src) return Promise.resolve(null);
    zi = zi || 0;
    if (zi >= src.zooms.length) return Promise.resolve(null);
    var t = tileAt(lon, lat, src.zooms[zi]);
    return load(t.z, t.x, t.y).then(function (e) { return e.failed ? sample(lon, lat, zi + 1) : read(e, t.fx, t.fy); });
  }
  /* Höhe an einem Punkt aus der Stufe z oder der nächst gröberen, die es gibt (fehlt eine Kachel: noch eine Stufe gröber). Die Karte
   * zeichnet das Gelände je nach Zoom aus einer anderen Stufe; wer die Höhe so liest wie sie (Stufe und Lage der Bildpunkte), bekommt
   * denselben Wert. */
  function sampleAt(lon, lat, z) {
    if (!src) return Promise.resolve(null);
    var list = (src.fine || []).concat(src.zooms).filter(function (q) { return q <= z; }), i = 0;
    if (!list.length) list = src.zooms.slice(-1);
    var next = function () {
      if (i >= list.length) return Promise.resolve(null);
      var t = tileAt(lon, lat, list[i++]);
      return load(t.z, t.x, t.y, true).then(function (e) { return e.failed ? next() : read(e, t.fx, t.fy, true); });
    };
    return next();
  }
  /* Dasselbe ohne Warten: nur wenn die Kachel schon geladen ist, sonst null (und die Kachel wird für später geholt) */
  function sampleNow(lon, lat) {
    if (!src) return null;
    for (var zi = 0; zi < src.zooms.length; zi++) {
      var t = tileAt(lon, lat, src.zooms[zi]), e = cache[t.z + '/' + t.x + '/' + t.y];
      if (!e) { load(t.z, t.x, t.y); return null; }
      if (e.data) return read(e, t.fx, t.fy);
      if (!e.failed) return null;        // noch unterwegs
    }
    return null;
  }
  /* Höhen an vielen Punkten: alle nötigen Kacheln zuerst laden. opts.fine: mit den feinsten Stufen beginnen (Wanderwege) */
  function many(points, opts) {
    if (!src) return Promise.resolve(points.map(function () { return null; }));
    // Feinste Stufe, bei der alle nötigen Kacheln zusammen in den Zwischenspeicher passen (lange Strecken: gröber)
    var list = opts && opts.fine && src.fine ? src.fine.concat(src.zooms) : src.zooms;
    var zi = 0, z, need, keys;
    for (;;) {
      z = list[zi]; need = {};
      points.forEach(function (p) { var t = tileAt(p[0], p[1], z); need[t.x + '/' + t.y] = [t.x, t.y]; });
      keys = Object.keys(need);
      if (keys.length <= MAX - 8 || zi >= list.length - 1) break;
      zi++;
    }
    var next = Math.max(0, src.zooms.indexOf(z) + 1);          // fehlt eine Kachel, die nächst gröbere Stufe
    return Promise.all(keys.map(function (k) { return load(z, need[k][0], need[k][1]); })).then(function (tiles) {
      var got = {};
      tiles.forEach(function (e, i) { got[keys[i]] = e; });
      return Promise.all(points.map(function (p) {
        var t = tileAt(p[0], p[1], z), e = got[t.x + '/' + t.y];
        return (e && e.data) ? read(e, t.fx, t.fy) : sample(p[0], p[1], next);
      }));
    });
  }
  /* Profil entlang einer Linie aus Wegpunkten: n Stützpunkte mit Distanz (km) und Höhe (m) */
  function profile(pts, n) {
    var line = L.lineOf(pts), out = { dist: [], pts: [], elev: [], len: line.len };
    n = Math.max(2, n || 200);
    for (var i = 0; i < n; i++) { var d = line.len * i / (n - 1), at = L.lineAt(line, d); out.dist.push(d); out.pts.push(at.p); }
    return many(out.pts).then(function (h) { out.elev = h; return out; });
  }
  /* Höchstes Gelände in einem Streifen der halben Breite halfKm um die Strecke a-b */
  function corridorMax(a, b, halfKm) {
    var len = L.hav(a, b), brg = L.bearing(a, b), steps = Math.max(2, Math.ceil(len / 0.5)), pts = [];
    var offs = [0]; for (var o = 0.6; o <= halfKm + 1e-6; o += 0.6) { offs.push(o); offs.push(-o); }
    for (var i = 0; i <= steps; i++) {
      var c = L.mix(a, b, i / steps);
      for (var k = 0; k < offs.length; k++) pts.push(offs[k] ? L.destination(c, brg + (offs[k] > 0 ? 90 : -90), Math.abs(offs[k])) : c);
    }
    return many(pts).then(function (h) {
      var max = null; h.forEach(function (v) { if (v !== null && isFinite(v) && (max === null || v > max)) max = v; });
      return max;
    });
  }

  /* Eine ganze Höhenkachel für Auswertungen über das ganze Land (Turbulenz): { data, w, h, failed }, mit read(Kachel, fx, fy) gelesen */
  function tile(z, x, y) { return src ? load(z, x, y) : Promise.resolve({ data: null, w: 0, h: 0, failed: true }); }

  window.AlpiDem = { init: init, ready: ready, sample: sample, sampleAt: sampleAt, sampleNow: sampleNow, many: many, profile: profile, corridorMax: corridorMax, tile: tile, read: read };
  L.onApp(function (app) { init(app.dem(), app.ownDem); });
})();
