/* AlpiNav – swisstopo-Kacheln ohne weisse Ränder (window.AlpiTiles).
 *
 * Landeskarte und Luftbild kommen als JPEG. Ausserhalb der Daten sind diese Kacheln weiss statt durchsichtig, und zwar
 * überall, wo die Kachel über das Rechteck der Landesvermessung hinausreicht (LV95 2'420'000–2'900'000 / 1'030'000–1'350'000).
 * Auf der gekippten Karte sah man das als weisse Balken links und rechts. Hier werden die Kacheln darum über ein eigenes
 * Protokoll geladen:
 *   - ganz im Rechteck: unverändert durchgereicht,
 *   - am Rand: auf das Rechteck zugeschnitten, der Rest ist durchsichtig (darunter liegt das Relief),
 *   - ganz ausserhalb: durchsichtig, ohne Abruf,
 *   - beim Hineinzoomen ganz weisse Kacheln (ausserhalb der Kartenblätter): abgelehnt, die Karte zeigt die gröbere Stufe.
 */
(function () {
  'use strict';
  var L = window.AlpiLib;
  var SCHEME = 'alpinav-st';
  var INSET = 400;                         // Meter nach innen, damit sicher kein weisser Saum bleibt
  var RECT = { w: 2420000 + INSET, e: 2900000 - INSET, s: 1030000 + INSET, n: 1350000 - INSET };
  var WHITE_FROM = { 'ch.swisstopo.pixelkarte-farbe': 12, 'ch.swisstopo.pixelkarte-grau': 12, 'ch.swisstopo.swissimage': 16 };
  var ring = null, box = null, scan = null;

  function buildRing() {
    var pts = [], N = 24;
    var edge = function (e0, n0, e1, n1) {
      for (var i = 0; i < N; i++) {
        var f = i / N, ll = L.fromLV95(e0 + (e1 - e0) * f, n0 + (n1 - n0) * f);
        pts.push([L.mercX(ll[0]), L.mercY(ll[1])]);
      }
    };
    edge(RECT.w, RECT.s, RECT.e, RECT.s); edge(RECT.e, RECT.s, RECT.e, RECT.n);
    edge(RECT.e, RECT.n, RECT.w, RECT.n); edge(RECT.w, RECT.n, RECT.w, RECT.s);
    var b = [1, 1, 0, 0];
    pts.forEach(function (p) { b[0] = Math.min(b[0], p[0]); b[1] = Math.min(b[1], p[1]); b[2] = Math.max(b[2], p[0]); b[3] = Math.max(b[3], p[1]); });
    ring = pts; box = b;
  }
  function inside(px, py) {             // Punkt im Vieleck (Strahlverfahren)
    var c = false;
    for (var i = 0, j = ring.length - 1; i < ring.length; j = i++) {
      var a = ring[i], b = ring[j];
      if ((a[1] > py) !== (b[1] > py) && px < (b[0] - a[0]) * (py - a[1]) / (b[1] - a[1]) + a[0]) c = !c;
    }
    return c;
  }
  /* Lage einer Kachel zum Rechteck: 'in', 'edge' oder 'out' */
  function relation(z, x, y) {
    if (!ring) buildRing();
    var n = Math.pow(2, z), x0 = x / n, x1 = (x + 1) / n, y0 = y / n, y1 = (y + 1) / n;
    if (x1 <= box[0] || x0 >= box[2] || y1 <= box[1] || y0 >= box[3]) return 'out';
    var k = (inside(x0, y0) ? 1 : 0) + (inside(x1, y0) ? 1 : 0) + (inside(x0, y1) ? 1 : 0) + (inside(x1, y1) ? 1 : 0);
    if (k === 4) return 'in';
    if (k === 0) {
      // keine Ecke drin: entweder ganz draussen, oder das Rechteck ragt in die Kachel (bei kleinem Zoom) oder schneidet eine Kante an
      var touches = ring.some(function (p) { return p[0] > x0 && p[0] < x1 && p[1] > y0 && p[1] < y1; });
      if (!touches) return 'out';
    }
    return 'edge';
  }

  function makeCanvas(w, h) {
    if (typeof OffscreenCanvas !== 'undefined') return new OffscreenCanvas(w, h);
    var c = document.createElement('canvas'); c.width = w; c.height = h; return c;
  }
  function blank() { return createImageBitmap(makeCanvas(1, 1)); }
  function clip(bitmap, z, x, y) {
    var w = bitmap.width, h = bitmap.height, c = makeCanvas(w, h), g = c.getContext('2d');
    var n = Math.pow(2, z);
    g.beginPath();
    ring.forEach(function (p, i) {
      var px = (p[0] * n - x) * w, py = (p[1] * n - y) * h;
      if (i) g.lineTo(px, py); else g.moveTo(px, py);
    });
    g.closePath(); g.clip();
    g.drawImage(bitmap, 0, 0);
    return createImageBitmap(c);
  }
  function isWhite(bitmap) {
    var w = bitmap.width, h = bitmap.height;
    if (!scan || scan.width !== w || scan.height !== h) scan = makeCanvas(w, h);
    var g = scan.getContext('2d', { willReadFrequently: true });
    g.drawImage(bitmap, 0, 0);
    var d = g.getImageData(0, 0, w, h).data;
    for (var i = 0; i < d.length; i += 4) { if (d[i] < 250 || d[i + 1] < 250 || d[i + 2] < 250) return false; }
    return true;
  }
  function fail(text, status) { var e = new Error(text); e.status = status; return e; }

  function handler(params, abortController) {
    var m = params.url.match(/^alpinav-st:\/\/([^/]+)\/([a-z]+)\/(\d+)\/(\d+)\/(\d+)$/);
    if (!m) return Promise.reject(fail('Kachel-Adresse unbekannt: ' + params.url, 400));
    var layer = m[1], ext = m[2], z = +m[3], x = +m[4], y = +m[5];
    var rel = relation(z, x, y);
    if (rel === 'out') return blank().then(function (b) { return { data: b }; });
    var url = 'https://wmts.geo.admin.ch/1.0.0/' + layer + '/default/current/3857/' + z + '/' + x + '/' + y + '.' + ext;
    var check = WHITE_FROM[layer] !== undefined && z >= WHITE_FROM[layer];
    var req = fetch(url, { mode: 'cors', credentials: 'omit', signal: abortController ? abortController.signal : undefined })
      .then(function (res) { if (!res.ok) throw fail('Kachel ' + z + '/' + x + '/' + y + ': ' + res.status, res.status); return res; });
    if (rel === 'in' && !check) return req.then(function (res) { return res.arrayBuffer(); }).then(function (buf) { return { data: buf }; });
    return req.then(function (res) { return res.blob(); })
      .then(function (blob) { return createImageBitmap(blob); })
      .then(function (bmp) {
        if (check && isWhite(bmp)) throw fail('Kachel ' + z + '/' + x + '/' + y + ' ist leer', 404);     // 404: die Karte nimmt die gröbere Stufe
        return rel === 'edge' ? clip(bmp, z, x, y) : bmp;
      })
      .then(function (bmp) { return { data: bmp }; });
  }

  window.AlpiTiles = {
    scheme: SCHEME,
    usable: function () { return typeof createImageBitmap === 'function' && typeof fetch === 'function'; },
    url: function (layer, ext) { return SCHEME + '://' + layer + '/' + ext + '/{z}/{x}/{y}'; },
    register: function (maplibregl) { maplibregl.addProtocol(SCHEME, handler); },
    relation: relation
  };
})();
