/* AlpiNav – gemeinsame Helfer für alle Teile der App (window.AlpiLib). Reine Rechenhelfer laufen auch unter Node. */
(function (root, factory) {
  'use strict';
  var api = factory(root);
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.AlpiLib = api;
})(typeof self !== 'undefined' ? self : this, function (root) {
  'use strict';

  var L = {};
  var doc = root.document || null;
  L.M2FT = 3.28084;
  L.KM2NM = 1 / 1.852;
  L.NM2KM = 1.852;
  L.KT2KMH = 1.852;
  var RAD = Math.PI / 180;

  /* ---------- Seite ---------- */
  L.$ = function (id) { return doc.getElementById(id); };
  L.el = function (tag, attrs, kids) {
    var n = doc.createElement(tag), k;
    if (attrs) {
      for (k in attrs) {
        if (!Object.prototype.hasOwnProperty.call(attrs, k) || attrs[k] === null || attrs[k] === undefined) continue;
        if (k === 'class') n.className = attrs[k];
        else if (k === 'text') n.textContent = attrs[k];
        else if (k === 'style') n.style.cssText = attrs[k];
        else if (k.slice(0, 2) === 'on') n.addEventListener(k.slice(2), attrs[k]);
        else n.setAttribute(k, attrs[k]);
      }
    }
    if (kids !== undefined && kids !== null) {
      (Array.isArray(kids) ? kids : [kids]).forEach(function (c) {
        if (c === null || c === undefined || c === false) return;
        n.appendChild(typeof c === 'string' ? doc.createTextNode(c) : c);
      });
    }
    return n;
  };
  /* Bringt ein Element in seinem rollenden Bereich in Sicht. Anders als scrollIntoView bewegt das nur diesen Bereich und nie die Seite. */
  L.reveal = function (node) {
    if (!node || !node.getBoundingClientRect) return;
    var box = node.parentNode;
    while (box && box !== doc.body && box.nodeType === 1) {
      if (box.scrollHeight > box.clientHeight + 1 && /auto|scroll/.test(root.getComputedStyle(box).overflowY)) break;
      box = box.parentNode;
    }
    if (!box || box === doc.body || box.nodeType !== 1) return;
    var n = node.getBoundingClientRect(), b = box.getBoundingClientRect();
    var top = n.top - b.top - box.clientTop, bottom = n.bottom - b.top - box.clientTop;
    if (top < 0) box.scrollTop += top;
    else if (bottom > box.clientHeight) box.scrollTop += Math.min(top, bottom - box.clientHeight);
  };
  L.svgEl = function (tag, attrs) {
    var n = doc.createElementNS('http://www.w3.org/2000/svg', tag), k;
    for (k in attrs) if (Object.prototype.hasOwnProperty.call(attrs, k)) n.setAttribute(k, attrs[k]);
    return n;
  };
  /* Symbol aus der Sammlung in index.html (<symbol id="i-name">) */
  L.icon = function (name, cls) {
    var s = L.svgEl('svg', { class: 'ic' + (cls ? ' ' + cls : ''), 'aria-hidden': 'true', focusable: 'false' });
    var u = L.svgEl('use', { href: '#i-' + name });
    s.appendChild(u);
    return s;
  };
  L.clear = function (node) { while (node.firstChild) node.removeChild(node.firstChild); };

  /* ---------- Zahlen und Text ---------- */
  L.clamp = function (v, a, b) { return Math.max(a, Math.min(b, v)); };
  L.pad2 = function (n) { return (n < 10 ? '0' : '') + n; };
  L.pad3 = function (n) { n = Math.round(n); return (n < 10 ? '00' : n < 100 ? '0' : '') + n; };
  /* Ganze Zahl mit Tausendertrennung wie in der Schweiz üblich: 12’345. Minuszeichen typografisch. */
  L.int = function (n) {
    var v = Math.round(n);
    return (v < 0 ? '−' : '') + String(Math.abs(v)).replace(/\B(?=(\d{3})+(?!\d))/g, '’');
  };
  L.dec = function (n, digits) { var v = Number(n), s = Math.abs(v).toFixed(digits === undefined ? 1 : digits); return (v < 0 && +s !== 0 ? '−' : '') + s.replace('.', ','); };
  L.debounce = function (fn, ms) {
    var t, d = function () { var a = arguments, c = this; clearTimeout(t); t = setTimeout(function () { fn.apply(c, a); }, ms); };
    d.cancel = function () { clearTimeout(t); };
    return d;
  };
  L.norm = function (s) {
    return String(s || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^a-z0-9]+/g, ' ').trim();
  };
  L.b64ToBuffer = function (b64) {
    var bin = atob(b64), u8 = new Uint8Array(bin.length);
    for (var i = 0; i < bin.length; i++) u8[i] = bin.charCodeAt(i);
    return u8.buffer;
  };
  L.uid = function () { return Date.now().toString(36) + Math.random().toString(36).slice(2, 8); };

  /* ---------- Geometrie auf der Kugel ---------- */
  L.hav = function (a, b) {      // Distanz in km zwischen [lon,lat]-Punkten
    var dLat = (b[1] - a[1]) * RAD, dLon = (b[0] - a[0]) * RAD;
    var h = Math.sin(dLat / 2) * Math.sin(dLat / 2) + Math.cos(a[1] * RAD) * Math.cos(b[1] * RAD) * Math.sin(dLon / 2) * Math.sin(dLon / 2);
    return 12742 * Math.asin(Math.sqrt(h));
  };
  L.bearing = function (a, b) {  // rechtweisender Anfangskurs von a nach b in Grad
    var p1 = a[1] * RAD, p2 = b[1] * RAD, dl = (b[0] - a[0]) * RAD;
    var y = Math.sin(dl) * Math.cos(p2), x = Math.cos(p1) * Math.sin(p2) - Math.sin(p1) * Math.cos(p2) * Math.cos(dl);
    return (Math.atan2(y, x) / RAD + 360) % 360;
  };
  L.destination = function (p, brg, km) {
    var d = km / 6371, t = brg * RAD, p1 = p[1] * RAD, l1 = p[0] * RAD;
    var p2 = Math.asin(Math.sin(p1) * Math.cos(d) + Math.cos(p1) * Math.sin(d) * Math.cos(t));
    var l2 = l1 + Math.atan2(Math.sin(t) * Math.sin(d) * Math.cos(p1), Math.cos(d) - Math.sin(p1) * Math.sin(p2));
    return [((l2 / RAD + 540) % 360) - 180, p2 / RAD];
  };
  L.mix = function (a, b, f) { return [a[0] + (b[0] - a[0]) * f, a[1] + (b[1] - a[1]) * f]; };
  L.angDiff = function (a, b) { return ((a - b + 540) % 360) - 180; };       // kleinster Winkel a-b in -180..180
  L.wrap360 = function (a) { return ((a % 360) + 360) % 360; };

  /* Linie mit laufender Distanz: {pts, cum (km), len} und Punkt bei einem Anteil 0..1 */
  L.lineOf = function (pts) {
    var cum = [0];
    for (var i = 1; i < pts.length; i++) cum.push(cum[i - 1] + L.hav(pts[i - 1], pts[i]));
    return { pts: pts, cum: cum, len: cum[cum.length - 1] || 0 };
  };
  L.lineAt = function (line, km) {
    var d = L.clamp(km, 0, line.len), lo = 0, hi = line.cum.length - 1;
    if (hi <= 0) return { p: line.pts[0], i: 0, brg: 0 };
    while (hi - lo > 1) { var mid = (lo + hi) >> 1; if (line.cum[mid] <= d) lo = mid; else hi = mid; }
    var seg = line.cum[hi] - line.cum[lo], f = seg ? (d - line.cum[lo]) / seg : 0;
    return { p: L.mix(line.pts[lo], line.pts[hi], f), i: lo, brg: L.bearing(line.pts[lo], line.pts[hi]) };
  };

  /* Linie glätten: gleichmässig abtasten, Sackgassen entfernen, entlang der Länge mit einer Glockenkurve mitteln und wieder ausdünnen.
   * Aus Knicken werden Bögen, kleine Zacken verschwinden. Anfang und Ende bleiben an ihrem Ort, weil die Linie dort
   * gespiegelt weitergedacht wird. Eine Sackgasse ist ein Stück, das die Linie hin und auf demselben Weg zurück läuft.
   * opt: sigma (Breite der Glocke in km, Vorgabe 0.5), step (Abstand der Abtastung in km, 0.1), tol (Ausdünnen: grösste Abweichung
   * in km, 0.004), spur (Hin- und Rückweg näher als so viele km gelten als Sackgasse, 0.3; 0 lässt sie stehen),
   * gap (grösster Abstand zweier Punkte in km, 0.8), keep (Indizes von Punkten der Linie, an denen sie später geteilt wird).
   * Liefert { pts, at, along, cut }: at[k] ist der Index in pts, der zum k-ten Eintrag von keep gehört; along[i] sagt, bei welchem
   * Kilometer der ursprünglichen Linie der Punkt i liegt; cut ist die Länge der entfernten Sackgassen in km. */
  L.smoothLine = function (pts, opt) {
    opt = opt || {};
    var sigma = opt.sigma > 0 ? opt.sigma : 0.5, step = opt.step > 0 ? opt.step : 0.1, tol = opt.tol >= 0 ? opt.tol : 0.004, spur = opt.spur >= 0 ? opt.spur : 0.3, gap = opt.gap > 0 ? opt.gap : 0.8, keep = opt.keep || [];
    var src = (pts || []).filter(function (p) { return p && isFinite(p[0]) && isFinite(p[1]); });
    var plain = function () {
      var c = [0]; for (var q = 1; q < src.length; q++) c.push(c[q - 1] + L.hav(src[q - 1], src[q]));
      return { pts: src.map(function (p) { return [p[0], p[1]]; }), at: keep.map(function (k) { return L.clamp(k, 0, Math.max(0, src.length - 1)); }), along: c, cut: 0 };
    };
    if (src.length < 3) return plain();
    var i, k, lat0 = 0;
    for (i = 0; i < src.length; i++) lat0 += src[i][1];
    lat0 /= src.length;
    var kx = 111.32 * Math.cos(lat0 * RAD), ky = 110.57;          // in die Ebene: Kilometer
    var lengths = function (x, y) { var c = [0]; for (var q = 1; q < x.length; q++) c.push(c[q - 1] + Math.sqrt((x[q] - x[q - 1]) * (x[q] - x[q - 1]) + (y[q] - y[q - 1]) * (y[q] - y[q - 1]))); return c; };
    /* gleichmässig abtasten; extra: eine Grösse je Punkt, die mit abgetastet wird */
    var resample = function (x, y, cum, extra) {
      var len = cum[cum.length - 1], n = Math.max(2, Math.ceil(len / step)), h = len / n, X = [], Y = [], E = [], seg = 0;
      for (var q = 0; q <= n; q++) {
        var s = Math.min(len, q * h);
        while (seg < cum.length - 2 && cum[seg + 1] < s) seg++;
        var d = cum[seg + 1] - cum[seg], f = d > 0 ? (s - cum[seg]) / d : 0;
        X.push(x[seg] + (x[seg + 1] - x[seg]) * f); Y.push(y[seg] + (y[seg + 1] - y[seg]) * f);
        E.push(extra ? extra[seg] + (extra[seg + 1] - extra[seg]) * f : s);
      }
      return { X: X, Y: Y, E: E, n: n, h: h };
    };
    var x0 = [], y0 = [];
    for (i = 0; i < src.length; i++) { x0.push(src[i][0] * kx); y0.push(src[i][1] * ky); }
    var cum0 = lengths(x0, y0), len0 = cum0[cum0.length - 1];
    if (!(len0 > step * 2)) return plain();
    var A = resample(x0, y0, cum0, null), X = A.X, Y = A.Y, S0 = A.E, cutKm = 0;          // S0: Ort jedes Punkts auf der ursprünglichen Linie
    // Sackgassen: an einer Kehre so weit zurückgehen, wie Hin- und Rückweg beieinanderliegen, und dieses Stück herausnehmen
    if (spur > 0) {
      var m = Math.max(1, Math.round(0.2 / A.h)), maxK = Math.round(6 / A.h), guard = 0, again = true;
      while (again && guard++ < 40) {
        again = false;
        for (i = m; i < X.length - m; i++) {
          var ux = X[i] - X[i - m], uy = Y[i] - Y[i - m], vx = X[i + m] - X[i], vy = Y[i + m] - Y[i], ul = Math.sqrt(ux * ux + uy * uy), vl = Math.sqrt(vx * vx + vy * vy);
          if (!(ul > 0 && vl > 0) || (ux * vx + uy * vy) / (ul * vl) > -0.5) continue;          // Kehre: Richtungswechsel um mehr als 120 Grad
          k = 0;
          while (k < maxK && i - k - 1 >= 0 && i + k + 1 < X.length && Math.sqrt((X[i - k - 1] - X[i + k + 1]) * (X[i - k - 1] - X[i + k + 1]) + (Y[i - k - 1] - Y[i + k + 1]) * (Y[i - k - 1] - Y[i + k + 1])) < spur) k++;
          if (k < 1 || i - k < 1 || i + k > X.length - 2) continue;          // Anfang und Ende der Linie bleiben
          cutKm += 2 * k * A.h;
          X.splice(i - k + 1, 2 * k - 1); Y.splice(i - k + 1, 2 * k - 1); S0.splice(i - k + 1, 2 * k - 1);
          again = true; break;
        }
      }
    }
    var cumB = lengths(X, Y);
    if (!(cumB[cumB.length - 1] > step * 2)) return plain();
    var B = cutKm > 0 ? resample(X, Y, cumB, S0) : { X: X, Y: Y, E: S0, n: A.n, h: A.h }, n = B.n, h = B.h;
    X = B.X; Y = B.Y; S0 = B.E;
    // mitteln
    var R = Math.max(1, Math.ceil(3 * sigma / h)), w = [], sum = 0;
    for (k = -R; k <= R; k++) { var g = Math.exp(-(k * h) * (k * h) / (2 * sigma * sigma)); w.push(g); sum += g; }
    var SX = new Float64Array(n + 1), SY = new Float64Array(n + 1);
    for (i = 0; i <= n; i++) {
      var ax = 0, ay = 0;
      for (k = -R; k <= R; k++) {
        var j = i + k, px, py;
        if (j < 0) { var a = Math.min(n, -j); px = 2 * X[0] - X[a]; py = 2 * Y[0] - Y[a]; }
        else if (j > n) { var b = Math.max(0, 2 * n - j); px = 2 * X[n] - X[b]; py = 2 * Y[n] - Y[b]; }
        else { px = X[j]; py = Y[j]; }
        ax += px * w[k + R]; ay += py * w[k + R];
      }
      SX[i] = ax / sum; SY[i] = ay / sum;
    }
    // ausdünnen: gerade Stücke brauchen wenige Punkte, Bögen viele
    var must = new Uint8Array(n + 1);
    var cutAt = keep.map(function (ki) {          // der Punkt der neuen Linie, der dem Teilungspunkt auf der alten am nächsten liegt
      var s = cum0[L.clamp(ki, 0, cum0.length - 1)], best = 0, bd = Infinity;
      for (var q = 0; q <= n; q++) { var d = Math.abs(S0[q] - s); if (d < bd) { bd = d; best = q; } }
      must[best] = 1; return best;
    });
    must[0] = must[n] = 1;
    var every = Math.max(1, Math.floor(gap / h));
    for (i = every; i < n; i += every) must[i] = 1;          // auch auf geraden Stücken regelmässig ein Punkt
    var stack = [], last = 0;
    for (i = 1; i <= n; i++) if (must[i]) { stack.push([last, i]); last = i; }
    while (stack.length) {
      var r = stack.pop(), a0 = r[0], b0 = r[1];
      if (b0 - a0 < 2) continue;
      var dx = SX[b0] - SX[a0], dy = SY[b0] - SY[a0], l2 = dx * dx + dy * dy, worst = -1, wi = -1;
      for (i = a0 + 1; i < b0; i++) {
        var ex = SX[i] - SX[a0], ey = SY[i] - SY[a0], t = l2 > 0 ? L.clamp((ex * dx + ey * dy) / l2, 0, 1) : 0, qx = ex - dx * t, qy = ey - dy * t, dd = qx * qx + qy * qy;
        if (dd > worst) { worst = dd; wi = i; }
      }
      if (worst > tol * tol) { must[wi] = 1; stack.push([a0, wi]); stack.push([wi, b0]); }
    }
    var out = [], along = [], index = new Int32Array(n + 1), scale = len0 > 0 ? L.lineOf(src).len / len0 : 1;          // S0 ist in der Ebene gemessen: auf die Länge über die Kugel umrechnen
    for (i = 0; i <= n; i++) { index[i] = out.length; if (must[i]) { out.push([Math.round(SX[i] / kx * 1e5) / 1e5, Math.round(SY[i] / ky * 1e5) / 1e5]); along.push(S0[i] * scale); } }
    return { pts: out, at: cutAt.map(function (c) { return index[c]; }), along: along, cut: Math.round(cutKm * 100) / 100 };
  };
  /* Der Punkt einer Linie, der einem Ort am nächsten liegt: { p, km (Abstand), at (Kilometer entlang der Linie), i (Teilstück) } */
  L.nearestOnLine = function (line, p) {
    var pts = line.pts, kx = 111.32 * Math.cos(p[1] * RAD), ky = 110.57, best = null;
    for (var i = 1; i < pts.length; i++) {
      var ax = (pts[i - 1][0] - p[0]) * kx, ay = (pts[i - 1][1] - p[1]) * ky, dx = (pts[i][0] - pts[i - 1][0]) * kx, dy = (pts[i][1] - pts[i - 1][1]) * ky, l2 = dx * dx + dy * dy;
      var t = l2 > 0 ? L.clamp(-(ax * dx + ay * dy) / l2, 0, 1) : 0, qx = ax + dx * t, qy = ay + dy * t, d = Math.sqrt(qx * qx + qy * qy);
      if (!best || d < best.km) best = { p: L.mix(pts[i - 1], pts[i], t), km: d, at: line.cum[i - 1] + (line.cum[i] - line.cum[i - 1]) * t, i: i - 1 };
    }
    return best || (pts.length ? { p: pts[0], km: L.hav(pts[0], p), at: 0, i: 0 } : null);
  };

  /* WGS84 <-> LV95 (Näherungsformeln swisstopo, in der Schweiz rund 1 m genau) */
  L.toLV95 = function (lon, lat) {
    var p = (lat * 3600 - 169028.66) / 10000, l = (lon * 3600 - 26782.5) / 10000;
    var e = 2600072.37 + 211455.93 * l - 10938.51 * l * p - 0.36 * l * p * p - 44.54 * l * l * l;
    var n = 1200147.07 + 308807.95 * p + 3745.25 * l * l + 76.63 * p * p - 194.56 * l * l * p + 119.79 * p * p * p;
    return [e, n];
  };
  L.fromLV95 = function (e, n) {
    var y = (e - 2600000) / 1e6, x = (n - 1200000) / 1e6;
    var lon = 2.6779094 + 4.728982 * y + 0.791484 * y * x + 0.1306 * y * x * x - 0.0436 * y * y * y;
    var lat = 16.9023892 + 3.238272 * x - 0.270978 * y * y - 0.002528 * x * x - 0.0447 * y * y * x - 0.0140 * x * x * x;
    return [lon * 100 / 36, lat * 100 / 36];
  };
  L.inSwitzerlandBox = function (lon, lat) { return lon > 5.9 && lon < 10.55 && lat > 45.78 && lat < 47.85; };
  L.dms = function (v, pos, neg, width) {
    var s = Math.round(Math.abs(v) * 3600), d = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), sec = s % 60;
    var ds = String(d); while (ds.length < width) ds = '0' + ds;
    return ds + '°' + L.pad2(m) + '′' + L.pad2(sec) + '″' + (v >= 0 ? pos : neg);
  };
  L.coordText = function (lon, lat) { return L.dms(lat, 'N', 'S', 2) + ' ' + L.dms(lon, 'E', 'W', 3); };

  /* Web-Mercator: Anteil 0..1 der Weltkarte */
  L.mercX = function (lon) { return (lon + 180) / 360; };
  L.mercY = function (lat) { var s = Math.sin(lat * RAD); return 0.5 - Math.log((1 + s) / (1 - s)) / (4 * Math.PI); };
  L.unmercX = function (x) { return x * 360 - 180; };
  L.unmercY = function (y) { return Math.atan(Math.sinh(Math.PI * (1 - 2 * y))) / RAD; };

  /* ---------- Zeit ---------- */
  function fmt(opts, ms) { return new Intl.DateTimeFormat('de-CH', opts).format(new Date(ms)); }
  L.localClock = function (ms) {
    try { return fmt({ hour: '2-digit', minute: '2-digit', hour12: false, timeZone: 'Europe/Zurich' }, ms); }
    catch (e) { var d = new Date(ms); return L.pad2(d.getHours()) + ':' + L.pad2(d.getMinutes()); }
  };
  L.localHour = function (ms) {
    try { return fmt({ hour: '2-digit', hour12: false, timeZone: 'Europe/Zurich' }, ms).replace(/\D/g, '').slice(0, 2); }
    catch (e) { return L.pad2(new Date(ms).getHours()); }
  };
  L.localDay = function (ms) {
    try { return fmt({ day: 'numeric', month: 'numeric', timeZone: 'Europe/Zurich' }, ms); }
    catch (e) { var d = new Date(ms); return d.getDate() + '.' + (d.getMonth() + 1) + '.'; }
  };
  L.utcClock = function (ms) { var d = new Date(ms); return L.pad2(d.getUTCHours()) + ':' + L.pad2(d.getUTCMinutes()); };
  L.ago = function (ms, now) {       // «vor 12 Min.»
    var m = Math.round(((now || Date.now()) - ms) / 60000);
    if (m < 1) return 'gerade eben';
    if (m < 60) return 'vor ' + m + ' Min.';
    var h = Math.floor(m / 60);
    if (h < 24) return 'vor ' + h + ' Std. ' + (m % 60 ? (m % 60) + ' Min.' : '');
    return 'vor ' + Math.floor(h / 24) + ' Tagen';
  };
  L.hm = function (minutes) {         // Dauer als «1:25»
    var m = Math.max(0, Math.round(minutes));
    return Math.floor(m / 60) + ':' + L.pad2(m % 60);
  };

  /* ---------- Speicher (übersteht das Schliessen des Browsers, falls erlaubt) ---------- */
  L.store = (function () {
    var mem = {}, ok = false;
    try { root.localStorage.setItem('alpinav.t', '1'); root.localStorage.removeItem('alpinav.t'); ok = true; } catch (e) { ok = false; }
    return {
      persistent: ok,
      get: function (key, fallback) {
        try { var v = ok ? root.localStorage.getItem('alpinav.' + key) : mem[key]; return v ? JSON.parse(v) : fallback; } catch (e) { return fallback; }
      },
      set: function (key, value) {
        try { var s = JSON.stringify(value); if (ok) root.localStorage.setItem('alpinav.' + key, s); else mem[key] = s; } catch (e) { /* voll oder gesperrt */ }
      },
      remove: function (key) {
        try { if (ok) root.localStorage.removeItem('alpinav.' + key); else delete mem[key]; } catch (e) { /* egal */ }
      }
    };
  })();

  /* ---------- Netz: Abruf mit Zeitgrenze, ohne Cookies ---------- */
  L.fetchRaw = function (url, ms, opts) {
    return new Promise(function (resolve, reject) {
      var ctl = root.AbortController ? new AbortController() : null, done = false;
      var timer = setTimeout(function () {
        if (done) return; done = true;
        if (ctl) { try { ctl.abort(); } catch (e) { /* egal */ } }
        reject(new Error('Zeitüberschreitung'));
      }, ms || 12000);
      var o = { credentials: 'omit', mode: 'cors', signal: ctl ? ctl.signal : undefined };
      if (opts) Object.keys(opts).forEach(function (k) { o[k] = opts[k]; });
      root.fetch(url, o).then(function (r) {
        if (done) return; done = true; clearTimeout(timer);
        if (!r.ok) { var e = new Error('HTTP ' + r.status); e.status = r.status; e.response = r; reject(e); } else resolve(r);
      }, function (e) { if (done) return; done = true; clearTimeout(timer); reject(e); });
    });
  };
  L.fetchText = function (url, ms, opts) { return L.fetchRaw(url, ms, opts).then(function (r) { return r.text(); }); };
  L.fetchJson = function (url, ms, opts) { return L.fetchRaw(url, ms, opts).then(function (r) { return r.json(); }); };

  /* ---------- Anmeldung der App-Teile: jeder Teil wartet, bis die Karte steht ---------- */
  var appReady = null, waiting = [];
  L.onApp = function (fn) { if (appReady) { try { fn(appReady); } catch (e) { if (root.console) console.error(e); } } else waiting.push(fn); };
  L.fireApp = function (app) {
    appReady = app;
    waiting.splice(0).forEach(function (fn) { try { fn(app); } catch (e) { if (root.console) console.error(e); } });
  };

  /* Kleines Ereignisbrett zwischen den Teilen */
  var subs = {};
  L.on = function (name, fn) { (subs[name] = subs[name] || []).push(fn); };
  L.emit = function (name, a, b) {
    (subs[name] || []).slice().forEach(function (fn) { try { fn(a, b); } catch (e) { if (root.console) console.error(e); } });
  };

  /* ZIP-Archiv ohne Kompression mit einer Datei (für Dateitypen, die ein Artefakt nicht direkt speichern darf) */
  var crcTable = null;
  function crc32(u8) {
    if (!crcTable) {
      crcTable = new Uint32Array(256);
      for (var n = 0; n < 256; n++) { var c = n; for (var k = 0; k < 8; k++) c = (c & 1) ? (0xEDB88320 ^ (c >>> 1)) : (c >>> 1); crcTable[n] = c >>> 0; }
    }
    var crc = 0xFFFFFFFF;
    for (var i = 0; i < u8.length; i++) crc = crcTable[(crc ^ u8[i]) & 0xFF] ^ (crc >>> 8);
    return (crc ^ 0xFFFFFFFF) >>> 0;
  }
  L.zipOne = function (name, text, date) {
    var enc = new TextEncoder(), nameB = enc.encode(name), data = typeof text === 'string' ? enc.encode(text) : text;
    var d = date || new Date(), crc = crc32(data);
    var time = (d.getHours() << 11) | (d.getMinutes() << 5) | (d.getSeconds() >> 1);
    var day = ((Math.max(1980, d.getFullYear()) - 1980) << 9) | ((d.getMonth() + 1) << 5) | d.getDate();
    var head = function (central) {
      var b = new Uint8Array((central ? 46 : 30) + nameB.length), v = new DataView(b.buffer), o = 0;
      var u16 = function (x) { v.setUint16(o, x, true); o += 2; }, u32 = function (x) { v.setUint32(o, x >>> 0, true); o += 4; };
      u32(central ? 0x02014b50 : 0x04034b50);
      if (central) u16(20);
      u16(20); u16(0x0800); u16(0); u16(time); u16(day); u32(crc); u32(data.length); u32(data.length); u16(nameB.length); u16(0);
      if (central) { u16(0); u16(0); u16(0); u32(0); u32(0); }
      b.set(nameB, o);
      return b;
    };
    var local = head(false), central = head(true), end = new Uint8Array(22), ev = new DataView(end.buffer);
    ev.setUint32(0, 0x06054b50, true); ev.setUint16(8, 1, true); ev.setUint16(10, 1, true);
    ev.setUint32(12, central.length, true); ev.setUint32(16, local.length + data.length, true);
    return new Blob([local, data, central, end], { type: 'application/zip' });
  };

  /* Datei zum Sichern anbieten: im Artefakt über die Freigabe «downloads», sonst als gewöhnlicher Download.
   * Liefert den Namen der gespeicherten Datei oder '' bei einem Fehlschlag. Das Artefakt lässt nur wenige Dateitypen zu,
   * alle anderen (GPX, FPL, KML) kommen dort in ein ZIP-Archiv verpackt. */
  var ARTIFACT_TYPES = /\.(txt|json|md|csv|html|svg|pdf|zip|png|jpg|jpeg|webp|gif)$/i;
  L.saveFile = function (filename, text, mime) {
    var blob = new Blob([text], { type: mime || 'application/octet-stream' });
    var viaLink = function () {
      var url = URL.createObjectURL(blob), a = L.el('a', { href: url, download: filename, style: 'display:none' });
      doc.body.appendChild(a); a.click();
      setTimeout(function () { doc.body.removeChild(a); URL.revokeObjectURL(url); }, 1500);
      return Promise.resolve(filename);
    };
    if (root.claude && typeof root.claude.use === 'function') {
      return root.claude.use('downloads').then(function (dl) {
        if (!dl) return root.ALPINAV_MODE === 'artifact' ? '' : viaLink();          // im Artefakt sind gewöhnliche Downloads gesperrt: nicht so tun, als ob
        var direct = ARTIFACT_TYPES.test(filename), name = direct ? filename : filename + '.zip';
        return dl.save({ filename: name, data: direct ? blob : L.zipOne(filename, text) }).then(function () { return name; });
      }).catch(function () { return ''; });
    }
    try { return viaLink(); } catch (e) { return Promise.resolve(''); }
  };
  L.copyText = function (text) {
    if (root.navigator && navigator.clipboard && navigator.clipboard.writeText) {
      return navigator.clipboard.writeText(text).then(function () { return true; }, function () { return legacyCopy(text); });
    }
    return Promise.resolve(legacyCopy(text));
  };
  function legacyCopy(text) {
    try {
      var ta = L.el('textarea', { style: 'position:fixed;left:-999px;top:0', 'aria-hidden': 'true' });
      ta.value = text; doc.body.appendChild(ta); ta.select();
      var ok = doc.execCommand('copy'); doc.body.removeChild(ta); return !!ok;
    } catch (e) { return false; }
  }

  return L;
});
