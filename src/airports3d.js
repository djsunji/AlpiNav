/* AlpiNav – Flugplätze in 3D (window.AlpiAirports3D).
 *
 * In der Luft zeigt die Karte die Flugplätze aus den Vektordaten von swisstopo: Pisten mit Hartbelag und Graspisten, Rollwege und
 * Vorfelder als Flächen im Gelände, mit ihrem Belag (Asphalt, Beton, Gras). Die Pisten tragen Rand, unterbrochene Mittellinie,
 * Schwellenstreifen, Aufsetzpunkte und Pistennummer, daneben liegt ihr Name mit der Länge. Aus der Nähe stehen Terminal, Hangars und
 * Tower als Körper mit ihrer Höhe und einer Fassade. Die Gebäude kommen nur von den Flugplätzen: AlpiNav holt dafür die Kacheln um einen
 * Flugplatz selber, sobald man ihn aus der Nähe ansieht, und behält, was innerhalb der Anlage steht.
 * Was swisstopo nicht kennt, kommt aus OpenStreetMap: die Mittellinien und Namen der Rollwege (A, B, C ...) und die Namen von Terminal,
 * Hangars, Tower und Vorfeldern. Fehlt diese Auskunft, heissen die Flächen schlicht «Rollweg» und «Vorfeld».
 * Pisten zusammenfügen, Markierungen berechnen und die Antwort von OpenStreetMap ordnen ist reine Rechnung und läuft auch unter Node. */
(function (root, factory) {
  'use strict';
  var node = typeof module === 'object' && module.exports;
  var api = factory(root, node ? require('./lib.js') : root.AlpiLib, node ? require('./trails.js') : root.AlpiTrails);
  if (node) module.exports = api; else root.AlpiAirports3D = api;
})(typeof self !== 'undefined' ? self : this, function (root, L, T) {
  'use strict';
  var RAD = Math.PI / 180, VAR = 3;          // Missweisung in der Schweiz: rund 3° Ost

  function local(lat0) {
    var kx = 111320 * Math.cos(lat0 * RAD), ky = 110574;
    return { to: function (c) { return [c[0] * kx, c[1] * ky]; }, from: function (p) { return [p[0] / kx, p[1] / ky]; } };
  }
  /* Hauptachse einer Fläche (Punkte in Metern): Schwerpunkt, Richtung (Winkel zur x-Achse), Länge und Breite entlang der Achse */
  function axisOf(pts) {
    var n = pts.length, cx = 0, cy = 0, sxx = 0, syy = 0, sxy = 0;
    pts.forEach(function (p) { cx += p[0]; cy += p[1]; });
    cx /= n; cy /= n;
    pts.forEach(function (p) { var dx = p[0] - cx, dy = p[1] - cy; sxx += dx * dx; syy += dy * dy; sxy += dx * dy; });
    var th = 0.5 * Math.atan2(2 * sxy, sxx - syy);
    return { c: [cx, cy], th: th };
  }
  function bearingOf(th) { return ((90 - th / RAD) % 180 + 180) % 180; }          // Richtung der Achse in Grad, 0 bis 180
  /* Pistennummer für eine rechtweisende Richtung */
  function designator(brg) {
    var d = Math.round((((brg - VAR) % 360) + 360) % 360 / 10);
    if (d === 0) d = 36;
    return (d < 10 ? '0' : '') + d;
  }
  /* Pistenstücke aus den Kacheln (eine Piste ist an Kachelgrenzen geteilt) zu ganzen Pisten zusammenfügen.
   * polys: [{ cls: 'runway' | 'runway_grass', ring: [[lon, lat], ...] }]
   * -> [{ cls, bearing, center: [lon, lat], len, width, ends: [[lon, lat] in Richtung bearing hinten, [lon, lat] vorne] }] */
  function runways(polys) {
    if (!polys.length) return [];
    var lat0 = polys[0].ring[0][1], P = local(lat0), groups = [];
    var spread = function (pts, a) {          // Länge und Breite entlang der Achse a
      var ux = Math.cos(a.th), uy = Math.sin(a.th), lo = Infinity, hi = -Infinity, wlo = Infinity, whi = -Infinity;
      pts.forEach(function (p) { var dx = p[0] - a.c[0], dy = p[1] - a.c[1], s = dx * ux + dy * uy, w = -dx * uy + dy * ux; lo = Math.min(lo, s); hi = Math.max(hi, s); wlo = Math.min(wlo, w); whi = Math.max(whi, w); });
      return { len: hi - lo, width: whi - wlo };
    };
    // grosse Stücke zuerst: ihre Achse ist verlässlich; kleine Randstücke einer Kachel schliessen sich an, wenn sie im Band der Piste liegen
    polys.map(function (p) {
      var pts = p.ring.map(P.to), n = pts.length;
      if (n > 3 && pts[0][0] === pts[n - 1][0] && pts[0][1] === pts[n - 1][1]) pts.pop();          // der Schlusspunkt eines Rings zählt nicht doppelt, sonst kippt die Achse
      var a = pts.length >= 3 ? axisOf(pts) : null;
      return { cls: p.cls, pts: pts, a: a, s: a ? spread(pts, a) : null };
    })
      .filter(function (it) { return it.a; })
      .sort(function (x, y) { return y.s.len - x.s.len; })
      .forEach(function (it) {
        var g = null;
        groups.some(function (q) {
          if (q.cls !== it.cls) return false;
          var d = Math.abs(((it.a.th - q.a.th) / RAD % 180 + 270) % 180 - 90);          // Winkelunterschied der Achsen, 0 bis 90
          if (d > 8 && it.s.len > 3 * it.s.width) return false;
          var ok = it.pts.every(function (p) { return Math.abs((p[0] - q.a.c[0]) * -Math.sin(q.a.th) + (p[1] - q.a.c[1]) * Math.cos(q.a.th)) <= q.s.width / 2 + 15; });
          if (ok) g = q;
          return ok;
        });
        if (!g) { g = { cls: it.cls, a: it.a, s: it.s, pts: [] }; groups.push(g); }
        Array.prototype.push.apply(g.pts, it.pts);
      });
    return groups.map(function (g) {
      var a = axisOf(g.pts), ux = Math.cos(a.th), uy = Math.sin(a.th), lo = Infinity, hi = -Infinity, wlo = Infinity, whi = -Infinity;
      g.pts.forEach(function (p) {
        var dx = p[0] - a.c[0], dy = p[1] - a.c[1], s = dx * ux + dy * uy, w = -dx * uy + dy * ux;
        lo = Math.min(lo, s); hi = Math.max(hi, s); wlo = Math.min(wlo, w); whi = Math.max(whi, w);
      });
      var brg = bearingOf(a.th), sx = Math.sin(brg * RAD), sy = Math.cos(brg * RAD);          // Einheitsvektor in Richtung brg (Ost, Nord)
      if (sx * ux + sy * uy < 0) { var t = lo; lo = -hi; hi = -t; ux = -ux; uy = -uy; }          // Achse zeigt in Richtung brg
      var mid = (lo + hi) / 2, wmid = (wlo + whi) / 2, cx = a.c[0] + ux * mid - uy * wmid, cy = a.c[1] + uy * mid + ux * wmid, len = hi - lo;
      return { cls: g.cls, bearing: Math.round(brg * 10) / 10, len: Math.round(len), width: Math.round(whi - wlo),
        center: P.from([cx, cy]), ends: [P.from([cx - ux * len / 2, cy - uy * len / 2]), P.from([cx + ux * len / 2, cy + uy * len / 2])] };
    }).filter(function (r) { return r.len > 150 && r.width > 6 && r.len > 3 * r.width; });
  }
  /* Zahl der Schwellenstreifen nach der Breite der Piste (ICAO Anhang 14: 18 m 4, 23 m 6, 30 m 8, 45 m 12, 60 m 16) */
  function stripeCount(w) { return w < 20.5 ? 4 : w < 26.5 ? 6 : w < 37.5 ? 8 : w < 52.5 ? 12 : 16; }
  function inRing(p, ring) {          // Punkt in einer Fläche: Strahl nach Osten
    var inside = false;
    for (var i = 0, j = ring.length - 1; i < ring.length; j = i++) {
      var a = ring[i], b = ring[j];
      if ((a[1] > p[1]) !== (b[1] > p[1]) && p[0] < (b[0] - a[0]) * (p[1] - a[1]) / (b[1] - a[1]) + a[0]) inside = !inside;
    }
    return inside;
  }
  /* Ein Punkt sicher in der Fläche, auch wenn sie gebogen ist: die Mitte des längsten Stücks einer waagrechten Linie durch den Schwerpunkt */
  function pointOn(ring) {
    var n = ring.length - 1, cy = 0, xs = [], best = null, w = -1, i;
    if (n < 3) return null;
    for (i = 0; i < n; i++) cy += ring[i][1];
    cy /= n;
    for (i = 0; i < n; i++) {
      var a = ring[i], b = ring[i + 1];
      if ((a[1] > cy) !== (b[1] > cy)) xs.push(a[0] + (b[0] - a[0]) * (cy - a[1]) / (b[1] - a[1]));
    }
    xs.sort(function (p, q) { return p - q; });
    for (i = 0; i + 1 < xs.length; i += 2) if (xs[i + 1] - xs[i] > w) { w = xs[i + 1] - xs[i]; best = [(xs[i] + xs[i + 1]) / 2, cy]; }
    return best;
  }
  function ringArea(ring) {          // Fläche in m²
    var P = local(ring[0][1]), a = 0;
    for (var i = 1; i < ring.length; i++) { var p = P.to(ring[i - 1]), q = P.to(ring[i]); a += p[0] * q[1] - q[0] * p[1]; }
    return Math.abs(a / 2);
  }
  /* Abstand eines Punkts zu einem Linienzug in Metern */
  function lineGap(c, pts) {
    var P = local(c[1]), p = P.to(c), best = Infinity;
    for (var i = 1; i < pts.length; i++) {
      var a = P.to(pts[i - 1]), b = P.to(pts[i]), dx = b[0] - a[0], dy = b[1] - a[1], l2 = dx * dx + dy * dy;
      var t = l2 > 0 ? Math.max(0, Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / l2)) : 0;
      best = Math.min(best, Math.hypot(p[0] - a[0] - t * dx, p[1] - a[1] - t * dy));
    }
    return best;
  }
  /* Piste aus OpenStreetMap ({ id: '14R/32L', len, surface, pts }) im Format der Flugplatzdaten: hdg ist die Richtung der ersten Nummer */
  function osmRunway(r) {
    var P = local(r.pts[0][1]), a = P.to(r.pts[0]), b = P.to(r.pts[r.pts.length - 1]);
    var hdg = (Math.atan2(b[0] - a[0], b[1] - a[1]) / RAD + 360) % 360, n = parseInt(r.id, 10) * 10;
    if (Math.abs(((hdg - n) % 360 + 540) % 360 - 180) > 90) hdg = (hdg + 180) % 360;
    return { id: r.id, hdg: Math.round(hdg * 10) / 10, len_m: r.len > 0 ? r.len : NaN, surface: r.surface || '', pts: r.pts };
  }
  /* Markierungen der Pisten als GeoJSON.
   * lines: Mittellinie (unterbrochen gezeichnet). bars: weisse Flächen, auf breiten Pisten die Schwellenstreifen wie in Wirklichkeit, auf
   * schmalen ein Balken, dazu ab 800 m die Aufsetzpunkte. labels: die beiden Nummern. names: ein Name je Piste («Piste 14/32 · 1’730 m ·
   * Asphalt»), der neben der Piste liegt, auf der Seite, wo kein Rollweg und kein Vorfeld ist.
   * known: Pisten aus den Flugplatzdaten ({ id: '14/32', hdg: 138, len_m, surface }) und aus OpenStreetMap (dazu pts, ihre Lage),
   * other: die übrigen Flächen der Anlage als Ringe */
  function markings(rws, known, other) {
    var lines = [], bars = [], labels = [], names = [], taken = [];
    rws.forEach(function (r) {
      var hard = r.cls === 'runway';
      var P = local(r.center[1]), a = P.to(r.ends[0]), b = P.to(r.ends[1]), ux = (b[0] - a[0]) / r.len, uy = (b[1] - a[1]) / r.len, nx = -uy, ny = ux;
      var at = function (s, w) { return P.from([a[0] + ux * s + nx * w, a[1] + uy * s + ny * w]); };
      var quad = function (s0, s1, w0, w1, kind) { bars.push({ type: 'Feature', geometry: { type: 'Polygon', coordinates: [[at(s0, w0), at(s1, w0), at(s1, w1), at(s0, w1), at(s0, w0)]] }, properties: { kind: kind } }); };
      var nums = [designator(r.bearing), designator(r.bearing + 180)], exact = null;
      // Zuerst Pisten mit Lage (aus OpenStreetMap): so trägt eine Graspiste neben der Hartbelagpiste ihre eigenen Nummern (14R/32L)
      var list = (known || []).filter(function (k) { return k && k.pts; }).concat((known || []).filter(function (k) { return k && !k.pts; }));
      list.some(function (k) {
        var p = String(k.id || '').match(/^(\d{2}[LRC]?)\/(\d{2}[LRC]?)$/); if (!p || !isFinite(k.hdg)) return false;
        var d = Math.abs(((k.hdg - r.bearing) % 360 + 540) % 360 - 180), rev = Math.abs(d - 180) <= 12;
        if (d > 12 && !rev) return false;
        if (k.pts && lineGap(r.center, k.pts) > Math.max(45, r.width * 1.2)) return false;
        nums = rev ? [p[2], p[1]] : [p[1], p[2]];
        var src = k;          // Länge und Belag der Hauptpiste kennen die Flugplatzdaten genauer
        if (k.pts) list.some(function (o) { if (!o.pts && o.id === k.id) { src = o; return true; } return false; });
        // Länge und Belag aus den Flugplatzdaten gelten nur für die Piste, zu der sie gehören: eine Graspiste neben der Hartbelagpiste trägt dieselben Nummern, aber nicht deren Länge
        var grass = /gras/i.test(src.surface || '');
        if (taken.indexOf(src) < 0 && (!src.surface || grass !== hard) && isFinite(src.len_m) && Math.abs(src.len_m - r.len) <= Math.max(120, src.len_m * 0.12)) { exact = src; taken.push(src); }
        return true;
      });
      if (hard) {
        var inset = Math.min(60, r.len * 0.08);
        lines.push({ type: 'Feature', geometry: { type: 'LineString', coordinates: [at(inset + 40, 0), at(r.len - inset - 40, 0)] }, properties: { kind: 'center' } });
        if (r.width >= 14 && r.len >= 500) {          // Schwellenstreifen längs der Piste, in der Mitte eine doppelte Lücke
          var n = stripeCount(r.width), sw = (r.width / 2 - Math.min(3, r.width * 0.08)) / n, sl = Math.max(12, Math.min(30, inset - 16));
          [[6, 6 + sl], [r.len - 6 - sl, r.len - 6]].forEach(function (s) {
            for (var k = 0; k < n / 2; k++) { var w0 = sw + k * 2 * sw; quad(s[0], s[1], w0, w0 + sw, 'threshold'); quad(s[0], s[1], -w0 - sw, -w0, 'threshold'); }
          });
        } else {
          [6, r.len - 9].forEach(function (s) { var w = r.width * 0.42; quad(s, s + 3, -w, w, 'threshold'); });          // schmale Piste: ein Balken über die Breite
        }
        if (r.len >= 800) {          // Aufsetzpunkte: zwei Rechtecke beidseits der Mittellinie
          var ad = r.len < 1200 ? 250 : r.len < 2400 ? 300 : 400, al = r.len < 2400 ? 45 : 60, aw = Math.max(4, Math.min(10, r.width * 0.14)), ai = Math.max(3, Math.min(11, r.width * 0.15));
          [[ad, ad + al], [r.len - ad - al, r.len - ad]].forEach(function (s) { quad(s[0], s[1], ai, ai + aw, 'aim'); quad(s[0], s[1], -ai - aw, -ai, 'aim'); });
        }
        // Nummer am Anfang jeder Richtung: in Richtung bearing liest man sie vom hinteren Ende aus
        // Grösse wie gemalt: die Nummer füllt gut die Hälfte der Pistenbreite und ragt nie über den Rand
        var k = Math.round(Math.max(0.35, Math.min(1.4, r.width / 45)) * 100) / 100;
        labels.push({ type: 'Feature', geometry: { type: 'Point', coordinates: at(inset, 0) }, properties: { t: nums[0], rot: r.bearing, k: k } });
        labels.push({ type: 'Feature', geometry: { type: 'Point', coordinates: at(r.len - inset, 0) }, properties: { t: nums[1], rot: (r.bearing + 180) % 360, k: k } });
      }
      // Name neben der Piste: die erste Stelle, an der nichts anderes liegt
      var half = r.width / 2, best = null;
      [[0.5, -1], [0.5, 1], [0.32, -1], [0.32, 1], [0.68, -1], [0.68, 1]].some(function (c) {
        var hits = 0;
        [-120, -60, 0, 60, 120].forEach(function (ds) {
          [10, 28].forEach(function (dw) {
            var p = at(Math.max(0, Math.min(r.len, r.len * c[0] + ds)), c[1] * (half + dw));
            if ((other || []).some(function (ring) { return inRing(p, ring); })) hits++;
          });
        });
        if (!best || hits < best.hits) best = { s: r.len * c[0], side: c[1], hits: hits };
        return hits === 0;
      });
      var pair = nums.slice().sort().join('/'), len = exact ? L.int(exact.len_m) + ' m' : 'ca. ' + L.int(Math.round(r.len / 10) * 10) + ' m';
      names.push({ type: 'Feature', geometry: { type: 'Point', coordinates: at(best.s, best.side * (half + 2)) },
        properties: { t: (hard ? 'Piste ' : 'Graspiste ') + pair + ' · ' + len + (exact && hard && exact.surface ? ' · ' + exact.surface : ''), rot: r.bearing - 90, right: best.side < 0 ? 1 : 0, cls: r.cls } });
    });
    return { lines: lines, bars: bars, labels: labels, names: names };
  }
  /* Ein Name neben der Piste liegt wie gemalt am Boden und liest sich entlang der Piste. Schaut die Karte von der anderen Seite, wird er
   * gewendet, damit er nie auf dem Kopf steht; er bleibt dabei auf derselben Seite der Piste.
   * rot: Drehung der Schrift bei Norden oben, right: Name rechts der Leserichtung, bearing: Blickrichtung der Karte */
  function upright(rot, right, bearing) {
    var flip = Math.abs((((rot - bearing) % 360) + 540) % 360 - 180) > 90;
    return { rot: flip ? rot + 180 : rot, anchor: (right ? !flip : flip) ? 'top' : 'bottom', flip: flip };
  }

  /* ---------- OpenStreetMap: Rollwege mit Namen, Namen der Gebäude und Vorfelder ---------- */
  var GENERIC = { tower: 'Tower', terminal: 'Terminal', hangar: 'Hangar' }, PRI = { tower: 0, terminal: 1, hangar: 2, apron: 3 };
  function osmQuery(lat, lon, radius) {
    var ar = '(around:' + Math.round(radius) + ',' + (+lat).toFixed(5) + ',' + (+lon).toFixed(5) + ')';
    return '[out:json][timeout:25];way["aeroway"~"^(taxiway|taxilane)$"]' + ar + ';out tags geom 1500;' +
      'way["aeroway"="runway"]' + ar + ';out tags geom 40;' +
      'nwr["aeroway"~"^(terminal|hangar|tower|control_tower|apron)$"]' + ar + ';out tags center 300;' +
      'nwr["building"~"^(hangar|terminal)$"]' + ar + ';out tags center 300;' +
      'nwr["man_made"="tower"]["service"="aircraft_control"]' + ar + ';out tags center 20;';
  }
  function r5(v) { return Math.round(v * 1e5) / 1e5; }
  function clean(s, max) {          // Namen von aussen: Leerraum glätten, zu lange an einer Wortgrenze kürzen
    s = String(s == null ? '' : s).replace(/\s+/g, ' ').trim();
    if (s.length <= max) return s;
    var cut = s.slice(0, max - 1), sp = cut.lastIndexOf(' ');
    return (sp > max * 0.6 ? cut.slice(0, sp) : cut).trim() + '…';
  }
  function osmKind(t) {
    if (/^(tower|control_tower)$/.test(t.aeroway || '') || (t.man_made === 'tower' && (t.service === 'aircraft_control' || t['tower:type'] === 'airport_control'))) return 'tower';
    if (t.aeroway === 'terminal' || t.building === 'terminal') return 'terminal';
    if (t.aeroway === 'hangar' || t.building === 'hangar') return 'hangar';
    return t.aeroway === 'apron' ? 'apron' : '';
  }
  function along(pts, frac) {          // Punkt auf einem Linienzug bei einem Anteil seiner Länge, dazu die Länge in km
    var segs = [], total = 0, run = 0, i;
    for (i = 1; i < pts.length; i++) { var d = L.hav(pts[i - 1], pts[i]); segs.push(d); total += d; }
    for (i = 0; i < segs.length; i++) {
      if (segs[i] > 0 && run + segs[i] >= total * frac) { var f = (total * frac - run) / segs[i]; return { p: [pts[i][0] + (pts[i + 1][0] - pts[i][0]) * f, pts[i][1] + (pts[i + 1][1] - pts[i][1]) * f], km: total }; }
      run += segs[i];
    }
    return { p: pts[pts.length - 1], km: total };
  }
  /* Antwort von Overpass ordnen.
   * -> { taxi: [{ ref, lane, pts }] Mittellinien, signs: [{ ref, lon, lat }] Stellen für die Schilder der Rollwege,
   *      names: [{ kind: 'tower' | 'terminal' | 'hangar' | 'apron', name, own, lon, lat }] } */
  function osmLine(e) {
    var pts = [];
    (Array.isArray(e.geometry) ? e.geometry : []).forEach(function (g) {
      if (!g || !isFinite(g.lon) || !isFinite(g.lat)) return;
      var c = [r5(+g.lon), r5(+g.lat)], q = pts[pts.length - 1];
      if (!q || q[0] !== c[0] || q[1] !== c[1]) pts.push(c);
    });
    return pts;
  }
  var SURFACE = { asphalt: 'Asphalt', concrete: 'Beton', 'concrete:plates': 'Beton', paved: 'Hartbelag', grass: 'Gras' };
  function osmDetail(elements) {
    var taxi = [], names = [], signs = [], rwys = [], ids = {};
    (elements || []).forEach(function (e) {
      var t = e && e.tags; if (!t) return;
      var id = e.type + '/' + e.id; if (ids[id]) return; ids[id] = true;
      if (e.type === 'way' && t.aeroway === 'runway') {          // Nummern der Pisten, wie sie auf der Piste stehen (14R/32L), mit Lage
        var line = osmLine(e), m = String(t.ref || '').toUpperCase().replace(/\s+/g, '').match(/^(\d{2}[LRC]?)[\/-](\d{2}[LRC]?)$/);
        if (line.length >= 2 && m) rwys.push({ id: m[1] + '/' + m[2], len: +t.length > 0 ? Math.round(+t.length) : 0, surface: SURFACE[t.surface] || '', pts: line });
        return;
      }
      if (e.type === 'way' && (t.aeroway === 'taxiway' || t.aeroway === 'taxilane')) {
        var pts = osmLine(e);
        if (pts.length < 2) return;
        var ref = String(t.ref || '').toUpperCase().replace(/\s+/g, '');
        taxi.push({ ref: t.aeroway === 'taxiway' && /^[A-Z0-9]{1,6}$/.test(ref) ? ref : '', lane: t.aeroway === 'taxilane' ? 1 : 0, pts: pts });
        return;
      }
      var kind = osmKind(t); if (!kind) return;
      var c2 = e.center && isFinite(e.center.lon) && isFinite(e.center.lat) ? [+e.center.lon, +e.center.lat] : e.type === 'node' && isFinite(e.lon) && isFinite(e.lat) ? [+e.lon, +e.lat] : null;
      if (!c2) return;
      var name = clean(t.name, 30), own = name ? 1 : 0;
      if (!name && kind === 'hangar' && /^[A-Za-z0-9]{1,4}$/.test(String(t.ref || ''))) { name = 'Hangar ' + String(t.ref).toUpperCase(); own = 1; }
      if (!name) name = GENERIC[kind];
      if (!name) return;          // ein Vorfeld ohne Namen
      if (names.some(function (n) { return n.kind === kind && n.name === name && L.hav([n.lon, n.lat], c2) < 0.035; })) return;
      names.push({ kind: kind, name: name, own: own, lon: r5(c2[0]), lat: r5(c2[1]) });
    });
    names.sort(function (p, q) { return PRI[p.kind] - PRI[q.kind] || q.own - p.own; });
    taxi.filter(function (w) { return w.ref; }).map(function (w) { return { w: w, km: along(w.pts, 1).km }; }).sort(function (p, q) { return q.km - p.km; }).forEach(function (it) {
      var n = Math.max(1, Math.round(it.km / 0.45));
      for (var i = 0; i < n; i++) {
        var p = along(it.w.pts, (i + 0.5) / n).p;
        if (signs.some(function (s) { return s.ref === it.w.ref && L.hav([s.lon, s.lat], p) < 0.3; })) continue;
        signs.push({ ref: it.w.ref, lon: r5(p[0]), lat: r5(p[1]) });
      }
    });
    return { taxi: taxi, signs: signs.slice(0, 120), names: names.slice(0, 40), rwys: rwys.slice(0, 12) };
  }
  /* Linienzug für den Speicher des Browsers: ganze Zahlen (1e-5 Grad), jeder Punkt als Abstand zum vorigen */
  function pack(pts) { var out = [], px = 0, py = 0; pts.forEach(function (c) { var x = Math.round(c[0] * 1e5), y = Math.round(c[1] * 1e5); out.push(x - px, y - py); px = x; py = y; }); return out; }
  function unpack(arr) { var out = [], x = 0, y = 0; for (var i = 0; i + 1 < arr.length; i += 2) { x += arr[i]; y += arr[i + 1]; out.push([x / 1e5, y / 1e5]); } return out; }
  function bboxOfRings(rings) {
    var b = [180, 90, -180, -90];
    rings.forEach(function (r) { r.forEach(function (c) { b[0] = Math.min(b[0], c[0]); b[1] = Math.min(b[1], c[1]); b[2] = Math.max(b[2], c[0]); b[3] = Math.max(b[3], c[1]); }); });
    return b[0] <= b[2] ? b : null;
  }
  /* Fläche auf das Quadrat 0..ext beschneiden (Sutherland-Hodgman): Kacheln liefern Flächen mit einem Rand über die Kachel hinaus, sonst
   * stünde ein Gebäude an der Kachelgrenze doppelt */
  function clipSquare(ring, ext) {
    var pts = ring.slice(0, ring.length - 1);
    [[0, 0, 1], [0, ext, -1], [1, 0, 1], [1, ext, -1]].forEach(function (e) {
      var ax = e[0], v = e[1], s = e[2], out = [];
      for (var i = 0; i < pts.length; i++) {
        var a = pts[i], b = pts[(i + 1) % pts.length], ia = (a[ax] - v) * s >= 0, ib = (b[ax] - v) * s >= 0;
        if (ia) out.push(a);
        if (ia !== ib) { var t = (v - a[ax]) / (b[ax] - a[ax]); out.push([a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t]); }
      }
      pts = out;
    });
    if (pts.length < 3) return null;
    pts.push(pts[0].slice());
    return pts;
  }
  /* Flächen einer gelesenen Kachel in Länge/Breite, auf die Kachel beschnitten: [{ props, ring }] (nur äussere Ringe, Löcher braucht es hier nicht) */
  function tilePolys(layer, z, x, y) {
    var out = [];
    if (!layer || !T) return out;
    var n = Math.pow(2, z), ext = layer.extent || 4096;
    layer.features.forEach(function (f) {
      if (f.type !== 3) return;
      var sign = null;
      T.geomLines(layer, f).forEach(function (ring) {
        if (ring.length < 4) return;
        var area = 0;
        for (var k = 1; k < ring.length; k++) area += ring[k - 1][0] * ring[k][1] - ring[k][0] * ring[k - 1][1];
        if (sign === null) sign = area > 0; else if ((area > 0) !== sign) return;          // Loch
        var c = clipSquare(ring, ext); if (!c) return;
        out.push({ props: f.props, ring: c.map(function (p) { return [L.unmercX((x + p[0] / ext) / n), L.unmercY((y + p[1] / ext) / n)]; }) });
      });
    });
    return out;
  }
  var api = { runways: runways, markings: markings, designator: designator, lineGap: lineGap, osmRunway: osmRunway, tilePolys: tilePolys, bboxOfRings: bboxOfRings, stripeCount: stripeCount, inRing: inRing, pointOn: pointOn,
    ringArea: ringArea, upright: upright, osmQuery: osmQuery, osmDetail: osmDetail, pack: pack, unpack: unpack };
  if (!root.document) return api;

  /* ================= Anzeige im Browser ================= */
  var store = L.store;
  var VT_URL = [0, 1, 2, 3, 4].map(function (i) { return 'https://vectortiles' + i + '.geo.admin.ch/tiles/ch.swisstopo.base.vt/v1.0.0/'; });
  var FROM = 11, DETAIL_FROM = 12, OSM_FROM = 13.3, TZ = 14, BOLD = 'KlokanTech Noto Sans Bold', PAD_NEAR = 100;
  var OSM_KEEP = 30 * 24 * 3600000, OSM_MAX = 16, OSM_ITEM = 40000, OSM_ALL = 400000, OSM_V = 2, OSM_RETRY = 10 * 60000;
  var EMPTY = { type: 'FeatureCollection', features: [] };
  var SOURCES = { bld: 'ap3d-bld', top: 'ap3d-top', lines: 'ap3d-marks', bars: 'ap3d-bars', labels: 'ap3d-labels', taxi: 'ap3d-taxi', poi: 'ap3d-poi' };
  var LAYERS = ['ap3d-apron', 'ap3d-taxiway', 'ap3d-grass', 'ap3d-grass-edge', 'ap3d-runway', 'ap3d-runway-edge', 'ap3d-taxi-line', 'ap3d-bars', 'ap3d-center', 'ap3d-labels', 'ap3d-names', 'ap3d-bld', 'ap3d-top', 'ap3d-signs', 'ap3d-poi'];
  var saved = store.get('ap3d', {}) || {};
  var prefs = { on: saved.on !== false };
  var app = null, map = null, detail = {}, busy = 0, flipKey = null, pitchQ = -1, lastOrient = 0, nameAlign = 'map', signKey = null, shownSigns = 0, SIGNS_MAX = 14;
  var mesh = false;          // die Gebäude zeichnet bld3d.js mit echten Fassaden; die Ebenen ap3d-bld und ap3d-top bleiben dann unsichtbar (für Abfragen)

  function usable() { return !!app && !app.artifact; }
  function air() { return !app || !app.mode || app.mode() === 'luft'; }
  function vtFailed() { var s = app.vtState ? app.vtState() : null; return !s || s.failed; }
  function exp2(a, b) { return ['interpolate', ['exponential', 2], ['zoom'], 13, a, 17, b]; }

  /* ---------- Beläge und Fassaden: kleine gezeichnete Bilder, die sich wiederholen ---------- */
  function rnd(seed) { var s = seed >>> 0; return function () { s = (s * 1664525 + 1013904223) >>> 0; return s / 4294967296; }; }
  function speckle(x, w, h, seed, n, colors, size) {
    var r = rnd(seed);
    for (var i = 0; i < n; i++) { x.fillStyle = colors[Math.floor(r() * colors.length)]; x.fillRect(Math.floor(r() * (w - size) * 2) / 2, Math.floor(r() * (h - size) * 2) / 2, size, size); }
  }
  function textures() {
    var S = 64, all = ['ap3d-asphalt', 'ap3d-tarmac', 'ap3d-concrete', 'ap3d-turf', 'ap3d-wall', 'ap3d-wall-hangar', 'ap3d-wall-glass', 'ap3d-wall-tower', 'ap3d-sign'];
    var have = function () { return all.every(function (n) { return map.hasImage(n); }); };
    if (have()) return true;
    if (!app.addIcon || !app.drawIcon) return false;
    var tex = function (name, base, draw) {
      if (map.hasImage(name)) return;
      app.addIcon(name, app.drawIcon(S, S, function (x, w, h) { x.fillStyle = base; x.fillRect(0, 0, w, h); draw(x, w, h); }));
    };
    try {
      tex('ap3d-asphalt', '#4a515c', function (x, w, h) {          // Piste: dunkler Asphalt mit feinem Korn
        speckle(x, w, h, 11, 620, ['rgba(255,255,255,0.08)', 'rgba(0,0,0,0.13)', 'rgba(255,255,255,0.05)'], 0.5);
        speckle(x, w, h, 12, 150, ['rgba(0,0,0,0.10)', 'rgba(255,255,255,0.06)'], 1);
        speckle(x, w, h, 13, 14, ['rgba(0,0,0,0.07)', 'rgba(255,255,255,0.035)'], 3);
      });
      tex('ap3d-tarmac', '#8d96a1', function (x, w, h) {          // Rollweg: heller, verwitterter Asphalt
        speckle(x, w, h, 21, 560, ['rgba(255,255,255,0.10)', 'rgba(0,0,0,0.10)', 'rgba(255,255,255,0.06)'], 0.5);
        speckle(x, w, h, 22, 130, ['rgba(0,0,0,0.07)', 'rgba(255,255,255,0.08)'], 1);
        speckle(x, w, h, 23, 12, ['rgba(0,0,0,0.045)', 'rgba(255,255,255,0.05)'], 3);
      });
      tex('ap3d-concrete', '#c9ced5', function (x, w, h) {          // Vorfeld: heller Beton, ohne Fugenraster (es stünde in jeder Zoomstufe anders da)
        speckle(x, w, h, 31, 420, ['rgba(255,255,255,0.14)', 'rgba(71,85,105,0.07)'], 0.5);
        speckle(x, w, h, 32, 60, ['rgba(71,85,105,0.05)', 'rgba(255,255,255,0.08)'], 1.5);
      });
      tex('ap3d-turf', '#8cb46d', function (x, w, h) {          // Graspiste: kurz gemähtes Gras
        speckle(x, w, h, 41, 520, ['rgba(38,92,30,0.16)', 'rgba(214,236,160,0.16)', 'rgba(60,120,40,0.10)'], 0.5);
        speckle(x, w, h, 42, 170, ['rgba(38,92,30,0.09)', 'rgba(214,236,160,0.10)'], 1);
      });
      // Fassaden: nur die Wände tragen ein Muster, die Dächer deckt eine eigene, glatte Ebene (ap3d-top)
      tex('ap3d-wall', '#e6e2da', function (x, w, h) {          // übrige Gebäude der Anlage: verputzt, Fensterreihen
        for (var j = 6; j < h; j += 16) for (var i = 2; i < w; i += 8) { x.fillStyle = 'rgba(51,65,85,0.20)'; x.fillRect(i, j, 4, 4); }
      });
      tex('ap3d-wall-hangar', '#e2e0da', function (x, w, h) {          // Hangar: Blech mit feinen Rippen
        for (var i = 0; i < w; i += 4) { x.fillStyle = 'rgba(71,60,40,0.06)'; x.fillRect(i, 0, 1, h); x.fillStyle = 'rgba(255,255,255,0.16)'; x.fillRect(i + 1, 0, 1, h); }
      });
      tex('ap3d-wall-glass', '#b4c6d4', function (x, w, h) {          // Terminal: Glas mit Sprossen und Deckenbändern
        var r = rnd(51), i, j;
        for (i = 0; i < w; i += 8) for (j = 0; j < h; j += 16) { x.fillStyle = 'rgba(' + (r() < 0.5 ? '255,255,255' : '30,58,90') + ',' + (0.03 + r() * 0.06).toFixed(3) + ')'; x.fillRect(i, j, 8, 16); }
        x.fillStyle = 'rgba(51,65,85,0.22)'; for (i = 0; i < w; i += 8) x.fillRect(i, 0, 0.5, h);
        x.fillStyle = 'rgba(241,245,249,0.55)'; for (j = 0; j < h; j += 16) x.fillRect(0, j, w, 1.5);
      });
      tex('ap3d-wall-tower', '#e9edf1', function (x, w, h) {          // Tower: heller Schaft mit schmalen Fenstern
        x.fillStyle = 'rgba(40,62,84,0.30)'; for (var j = 6; j < h; j += 16) for (var i = 6; i < w; i += 16) x.fillRect(i, j, 3, 5);
      });
      if (!map.hasImage('ap3d-sign')) {          // Schild eines Rollwegs: gelbe Schrift auf Schwarz mit gelbem Rand, wächst mit dem Text
        var box = function (x, px, py, w, h, r) { x.beginPath(); x.moveTo(px + r, py); x.arcTo(px + w, py, px + w, py + h, r); x.arcTo(px + w, py + h, px, py + h, r); x.arcTo(px, py + h, px, py, r); x.arcTo(px, py, px + w, py, r); x.closePath(); };
        app.addIcon('ap3d-sign', app.drawIcon(20, 14, function (x, w, h) {
          x.fillStyle = '#facc15'; box(x, 0, 0, w, h, 3.5); x.fill();
          x.fillStyle = '#111827'; box(x, 1.25, 1.25, w - 2.5, h - 2.5, 2.5); x.fill();
        }), { stretchX: [[10, 30]], stretchY: [[8, 20]], content: [8, 6, 32, 22] });
      }
    } catch (e) { /* ohne Bilder bleiben es Farbflächen */ }
    return have();
  }
  /* Namen über den Gebäuden: die Schrift steht am Fuss des Gebäudes und wird um dessen Höhe auf dem Bildschirm gehoben. Wie weit, hängt
   * von der Neigung der Karte ab: von oben gesehen gar nicht */
  function poiOffset() {
    var k = pitchQ < 0 ? 0.8 : pitchQ, up = function (v) { return ['literal', [0, -(0.2 + v * k)]]; };
    return ['interpolate', ['exponential', 2], ['zoom'], 13, ['case', ['<', ['get', 'hb'], 0], ['literal', [0, 0]], ['literal', [0, -0.2]]],
      17, ['match', ['get', 'hb'], 0, up(1.4), 1, up(2.4), 2, up(3.9), 3, up(6.3), ['literal', [0, 0]]]];
  }
  function addLayers() {
    if (map.getLayer('ap3d-apron')) return true;
    var src = app.swisstopoVt ? app.swisstopoVt() : null;
    if (!src) return false;
    var tex = textures();
    var under = map.getLayer('route-glow') ? 'route-glow' : undefined;
    var base = { source: src, 'source-layer': 'aeroway', minzoom: FROM };
    var cls = function (list) { return ['all', ['match', ['geometry-type'], ['Polygon', 'MultiPolygon'], true, false], ['match', ['get', 'class'], list, true, false]]; };
    var skin = function (image, color, opacity) { return tex ? { 'fill-pattern': image, 'fill-opacity': opacity } : { 'fill-color': color, 'fill-opacity': opacity }; };
    map.addLayer(Object.assign({ id: 'ap3d-apron', type: 'fill', filter: cls(['apron']), paint: skin('ap3d-concrete', '#c9ced6', 0.92) }, base), under);
    map.addLayer(Object.assign({ id: 'ap3d-taxiway', type: 'fill', filter: cls(['taxiway']), paint: skin('ap3d-tarmac', '#9aa3ad', 0.96) }, base), under);
    map.addLayer(Object.assign({ id: 'ap3d-grass', type: 'fill', filter: cls(['runway_grass']), paint: skin('ap3d-turf', '#8fbf6a', 0.78) }, base), under);
    map.addLayer(Object.assign({ id: 'ap3d-grass-edge', type: 'line', filter: cls(['runway_grass']), layout: { 'line-join': 'miter' },
      paint: { 'line-color': '#f8fafc', 'line-opacity': 0.9, 'line-width': ['interpolate', ['linear'], ['zoom'], 11, 0.4, 14, 0.8, 17, 1.8], 'line-dasharray': [3, 3] } }, base), under);
    map.addLayer(Object.assign({ id: 'ap3d-runway', type: 'fill', filter: cls(['runway']), paint: skin('ap3d-asphalt', '#4b5563', 1) }, base), under);
    map.addLayer(Object.assign({ id: 'ap3d-runway-edge', type: 'line', filter: cls(['runway']), layout: { 'line-join': 'miter' },
      paint: { 'line-color': '#f8fafc', 'line-width': ['interpolate', ['linear'], ['zoom'], 11, 0.6, 14, 1.4, 17, 3] } }, base), under);
    map.addSource('ap3d-marks', { type: 'geojson', data: EMPTY });
    map.addSource('ap3d-bars', { type: 'geojson', data: EMPTY });
    map.addSource('ap3d-labels', { type: 'geojson', data: EMPTY });
    map.addSource('ap3d-names', { type: 'geojson', data: EMPTY });
    map.addSource('ap3d-taxi', { type: 'geojson', data: EMPTY, attribution: 'Rollwege und Namen der Gebäude: © <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener">OpenStreetMap</a>' });
    map.addSource('ap3d-signs', { type: 'geojson', data: EMPTY });
    map.addSource('ap3d-poi', { type: 'geojson', data: EMPTY });
    map.addSource('ap3d-top', { type: 'geojson', data: EMPTY });
    map.addSource('ap3d-bld', { type: 'geojson', data: EMPTY, attribution: 'Flugplätze und Gebäude: © <a href="https://www.swisstopo.admin.ch/" target="_blank" rel="noopener">swisstopo</a>' });
    // gelbe Mittellinie der Rollwege: sie führt wie in Wirklichkeit bis auf die Piste, die weissen Markierungen liegen darüber
    map.addLayer({ id: 'ap3d-taxi-line', type: 'line', source: 'ap3d-taxi', minzoom: 13.2, layout: { 'line-cap': 'round', 'line-join': 'round' },
      paint: { 'line-color': '#f2c21a', 'line-width': exp2(0.45, 3.6), 'line-opacity': 0.92 } }, under);
    map.addLayer({ id: 'ap3d-bars', type: 'fill', source: 'ap3d-bars', minzoom: 12.5, paint: { 'fill-color': '#f8fafc' } }, under);
    map.addLayer({ id: 'ap3d-center', type: 'line', source: 'ap3d-marks', minzoom: 12.5, layout: { 'line-cap': 'butt' },
      paint: { 'line-color': '#f8fafc', 'line-width': exp2(0.7, 6), 'line-dasharray': [5, 4] } }, under);
    // Nummern, Namen und Gebäude sind keine Ebenen am Boden: sie kommen nach allen Ebenen auf dem Gelände (siehe drapeBefore in app.js), sonst
    // teilen sie deren Stapel, und die Karte zeichnet das Gelände in jedem Bild neu
    var top = app.drapeBefore ? app.drapeBefore() : under;
    var halo = { 'text-color': '#f8fafc', 'text-halo-color': 'rgba(15,23,42,0.86)', 'text-halo-width': 1.4 };
    map.addLayer({ id: 'ap3d-labels', type: 'symbol', source: 'ap3d-labels', minzoom: 13,
      layout: { 'text-field': ['get', 't'], 'text-font': [BOLD], 'text-size': ['interpolate', ['exponential', 2], ['zoom'], 13, ['*', 1.9, ['get', 'k']], 17, ['*', 30.4, ['get', 'k']]], 'text-rotate': ['get', 'rot'], 'text-rotation-alignment': 'map', 'text-pitch-alignment': 'map',
        'text-allow-overlap': true, 'text-ignore-placement': true, 'text-anchor': 'bottom' },
      paint: { 'text-color': '#f8fafc' } }, top);
    // Name der Piste: liegt neben ihr am Boden und liest sich entlang der Piste
    map.addLayer({ id: 'ap3d-names', type: 'symbol', source: 'ap3d-names', minzoom: 12.8,
      layout: { 'text-field': ['get', 't'], 'text-font': [BOLD], 'text-size': ['interpolate', ['linear'], ['zoom'], 12.8, 10, 15, 12.5, 17, 15], 'text-max-width': 60, 'text-letter-spacing': 0.03,
        'text-rotate': ['get', 'r'], 'text-anchor': ['get', 'a'], 'text-offset': ['case', ['==', ['get', 'a'], 'top'], ['literal', [0, 0.3]], ['literal', [0, -0.3]]],
        'text-rotation-alignment': 'map', 'text-pitch-alignment': 'map', 'text-allow-overlap': true, 'text-ignore-placement': true },
      paint: halo }, top);
    // Gebäude: über den Flächen und Linien am Boden, unter den Markierungen der App
    var faces = tex ? { 'fill-extrusion-pattern': ['match', ['get', 'kind'], 'tower', 'ap3d-wall-tower', 'terminal', 'ap3d-wall-glass', 'hangar', 'ap3d-wall-hangar', 'ap3d-wall'] }
      : { 'fill-extrusion-color': ['match', ['get', 'kind'], 'tower', '#e2e8f0', 'terminal', '#b9cbd9', '#e7e2d9'] };
    map.addLayer({ id: 'ap3d-bld', type: 'fill-extrusion', source: 'ap3d-bld', minzoom: 12.5,
      paint: Object.assign(faces, { 'fill-extrusion-height': ['coalesce', ['get', 'h'], 8], 'fill-extrusion-base': ['coalesce', ['get', 'b'], 0], 'fill-extrusion-opacity': 0.94, 'fill-extrusion-vertical-gradient': true }) }, top);
    // Dächer glatt in eigener Farbe (das Muster der Wände läge sonst auch auf dem Dach), beim Tower die dunkle, etwas breitere Kanzel
    map.addLayer({ id: 'ap3d-top', type: 'fill-extrusion', source: 'ap3d-top', minzoom: 12.5,
      paint: { 'fill-extrusion-color': ['get', 'c'], 'fill-extrusion-height': ['get', 'h'], 'fill-extrusion-base': ['get', 'b'], 'fill-extrusion-opacity': 0.94, 'fill-extrusion-vertical-gradient': true } }, top);
    // Schilder der Rollwege und Namen der Gebäude stehen aufrecht zum Betrachter
    map.addLayer({ id: 'ap3d-signs', type: 'symbol', source: 'ap3d-signs', minzoom: 14,
      layout: Object.assign({ 'text-field': ['get', 'ref'], 'text-font': [BOLD], 'text-size': ['interpolate', ['linear'], ['zoom'], 14, 9, 17, 12], 'text-padding': 8, 'symbol-sort-key': ['get', 'n'] },
        tex ? { 'icon-image': 'ap3d-sign', 'icon-text-fit': 'both', 'icon-text-fit-padding': [1.5, 4, 0.5, 4] } : {}),
      paint: { 'text-color': '#fde047', 'text-halo-color': '#111827', 'text-halo-width': tex ? 0 : 2 } }, top);
    map.addLayer({ id: 'ap3d-poi', type: 'symbol', source: 'ap3d-poi', minzoom: 13.8,
      layout: { 'text-field': ['get', 't'], 'text-font': [BOLD], 'text-max-width': 9, 'text-padding': 3, 'symbol-sort-key': ['get', 'pri'],
        'text-size': ['interpolate', ['linear'], ['zoom'], 13.8, ['match', ['get', 'kind'], ['tower', 'terminal'], 11, 10], 17, ['match', ['get', 'kind'], ['tower', 'terminal'], 14, 12]],
        'text-anchor': ['case', ['<', ['get', 'hb'], 0], 'center', 'bottom'], 'text-offset': poiOffset(),
        'text-transform': ['case', ['<', ['get', 'hb'], 0], 'uppercase', 'none'], 'text-letter-spacing': ['case', ['<', ['get', 'hb'], 0], 0.12, 0] },
      paint: halo }, top);
    meshOn();
    return true;
  }
  /* Gebäude mit Fassaden aus bld3d.js: zwischen den Gebäuden und den Dächern der Karte, die dann nur noch für Abfragen da sind.
   * Klappt das nicht (kein eigenes Zeichnen möglich), zeigt die Karte die Gebäude wieder selbst. */
  var SOLID = 0.94;
  function solid(on) {
    ['ap3d-bld', 'ap3d-top'].forEach(function (id) { if (map.getLayer(id)) map.setPaintProperty(id, 'fill-extrusion-opacity', on ? SOLID : 0); });
  }
  function meshOn() {
    var B = window.AlpiBld3D;
    mesh = !!(B && B.attach(map, 'ap3d-top', { follow: 'ap3d-bld', minzoom: 12.5, onFail: function () { mesh = false; solid(true); } }));
    solid(!mesh);
    if (mesh) B.set(collect('bld'));
  }
  function visibility() {
    if (!map.getLayer('ap3d-apron')) return;
    var on = prefs.on && !vtFailed() ? 'visible' : 'none';
    LAYERS.forEach(function (id) { if (map.getLayer(id)) map.setLayoutProperty(id, 'visibility', on); });
  }
  function collect(key) {
    var out = [];
    Object.keys(detail).forEach(function (k) { var f = detail[k].f; if (f && f[key]) Array.prototype.push.apply(out, f[key]); });
    return out;
  }
  /* Namen der Pisten zur Blickrichtung wenden, Namen der Gebäude zur Neigung heben; rechnet nur neu, wenn sich etwas ändert */
  function orient() {
    if (!map || !map.getSource('ap3d-names')) return;
    var b = map.getBearing();
    var list = collect('names').map(function (f) { var u = upright(f.properties.rot, f.properties.right, b); return { type: 'Feature', geometry: f.geometry, properties: { t: f.properties.t, r: u.rot, a: u.anchor } }; });
    var key = list.map(function (f) { return f.properties.t + f.properties.a + f.properties.r; }).join('|');
    if (key !== flipKey) { flipKey = key; map.getSource('ap3d-names').setData({ type: 'FeatureCollection', features: list }); }
    var q = Math.round(Math.sin(map.getPitch() * RAD) * 5) / 5;
    if (q !== pitchQ && map.getLayer('ap3d-poi')) { pitchQ = q; map.setLayoutProperty('ap3d-poi', 'text-offset', poiOffset()); }
    // Flach von der Seite gesehen wäre der Name am Boden kaum zu lesen: dann steht er aufrecht, liegt aber weiter entlang der Piste
    var align = map.getPitch() > 45 ? 'viewport' : 'map';
    if (align !== nameAlign && map.getLayer('ap3d-names')) {          // aufrecht stehende Namen dürfen sich nicht überdecken
      nameAlign = align; map.setLayoutProperty('ap3d-names', 'text-pitch-alignment', align);
      map.setLayoutProperty('ap3d-names', 'text-allow-overlap', align === 'map'); map.setLayoutProperty('ap3d-names', 'text-ignore-placement', align === 'map');
    }
    nearSigns();
  }
  /* Schilder der Rollwege nur in der Nähe der Kartenmitte, die nächsten zuerst: auf grossen Flughäfen wären es sonst Hunderte */
  function nearSigns() {
    if (!map.getSource('ap3d-signs')) return;
    var c = map.getCenter(), z = map.getZoom(), reach = Math.min(2.5, 0.3 * Math.pow(2, 17 - z)), here = [c.lng, c.lat];
    var list = z < 14 ? [] : collect('signs').map(function (f) { return { f: f, km: L.hav(here, f.geometry.coordinates) }; })
      .filter(function (it) { return it.km <= reach; }).sort(function (x, y) { return x.km - y.km; }).slice(0, SIGNS_MAX).map(function (it) { return it.f; });
    var key = list.map(function (f) { return f.properties.icao + f.properties.n; }).join('|');
    if (key !== signKey) { signKey = key; shownSigns = list.length; map.getSource('ap3d-signs').setData({ type: 'FeatureCollection', features: list }); }
  }
  function orientSoon() { var t = Date.now(); if (t - lastOrient > 140) { lastOrient = t; orient(); } }
  function publish() {
    if (!map.getSource('ap3d-bld')) return;
    Object.keys(SOURCES).forEach(function (k) { map.getSource(SOURCES[k]).setData({ type: 'FeatureCollection', features: collect(k) }); });
    if (mesh && window.AlpiBld3D) window.AlpiBld3D.set(collect('bld'));
    signKey = null;
    orient();
  }

  /* ---------- Einzelheiten eines Flugplatzes: eigene Kacheln ---------- */
  var tiles = {};
  function tile(z, x, y) {
    var k = z + '/' + x + '/' + y;
    if (tiles[k]) return tiles[k];
    var p = L.fetchRaw(VT_URL[(x + y) % VT_URL.length] + k + '.pbf', 25000).then(function (r) { return r.arrayBuffer(); }).then(function (buf) {
      var t = T.decodeMvt(new Uint8Array(buf), ['aeroway', 'building']);
      return { aero: tilePolys(t.aeroway, z, x, y), bld: tilePolys(t.building, z, x, y) };
    }, function (e) { if (e && (e.status === 404 || e.status === 204)) return { aero: [], bld: [] }; throw e; });
    tiles[k] = p;
    p.catch(function () { if (tiles[k] === p) delete tiles[k]; });
    return p;
  }
  function inside(c, b) { return c[0] >= b[0] && c[0] <= b[2] && c[1] >= b[1] && c[1] <= b[3]; }
  function centroid(ring) { var x = 0, y = 0; ring.forEach(function (c) { x += c[0]; y += c[1]; }); return [x / ring.length, y / ring.length]; }
  function reachKm(a) { return Math.max(1.1, ((a.rwy && a.rwy.len_m) || 1200) / 1000 * 0.65 + 0.5); }
  function pt(c, props) { return { type: 'Feature', geometry: { type: 'Point', coordinates: c }, properties: props }; }
  /* Liegt ein Punkt auf oder höchstens dist Meter neben einer der Flächen? Flächen in Metern mit Rahmen, damit nur wenige geprüft werden */
  function padsNear(polys, lat0, dist) {
    var P = local(lat0), pads = polys.map(function (p) {
      var r = p.ring.map(P.to), b = [Infinity, Infinity, -Infinity, -Infinity];
      r.forEach(function (q) { b[0] = Math.min(b[0], q[0]); b[1] = Math.min(b[1], q[1]); b[2] = Math.max(b[2], q[0]); b[3] = Math.max(b[3], q[1]); });
      return { r: r, b: [b[0] - dist, b[1] - dist, b[2] + dist, b[3] + dist] };
    });
    return function (c) {
      var q = P.to(c);
      return pads.some(function (pd) {
        if (!inside(q, pd.b)) return false;
        if (inRing(q, pd.r)) return true;
        for (var i = 1; i < pd.r.length; i++) {
          var a = pd.r[i - 1], e = pd.r[i], dx = e[0] - a[0], dy = e[1] - a[1], l2 = dx * dx + dy * dy;
          var t = l2 > 0 ? Math.max(0, Math.min(1, ((q[0] - a[0]) * dx + (q[1] - a[1]) * dy) / l2)) : 0;
          if (Math.hypot(q[0] - a[0] - t * dx, q[1] - a[1] - t * dy) <= dist) return true;
        }
        return false;
      });
    };
  }
  /* Glatte Dächer in eigener Farbe, beim Tower die dunkle Kanzel (etwas breiter als der Schaft) mit hellem Dach */
  var ROOF = { terminal: '#e3e8ee', hangar: '#cdd3da', tower: '#cbd5e1', '': '#d9d5ce' };
  function roofs(bld, icao) {
    var out = [], shape = function (f, s, b, h, c) {
      var ring = f.geometry.coordinates[0], m = centroid(ring.slice(0, -1));
      out.push({ type: 'Feature', geometry: { type: 'Polygon', coordinates: [s === 1 ? ring : ring.map(function (p) { return [m[0] + (p[0] - m[0]) * s, m[1] + (p[1] - m[1]) * s]; })] },
        properties: { icao: icao, b: Math.round(b * 10) / 10, h: Math.round(h * 10) / 10, c: c } });
    };
    bld.forEach(function (f) {
      var p = f.properties;
      if (p.kind === 'tower' && p.h >= 12) {
        shape(f, 1.2, Math.max(p.b, p.h - 5.5), p.h - 0.7, '#3b5068');          // Kanzel aus Glas
        shape(f, 1.26, p.h - 0.7, p.h - 0.2, '#e2e8f0');          // vorstehendes Dach
      }
      shape(f, 1, p.h, p.h + 0.35, ROOF[p.kind] || ROOF['']);
    });
    return out;
  }
  /* Gebäude, Rollwege und Namen eines Flugplatzes aus dem, was geladen ist: die Flächen von swisstopo, dazu die Auskunft von OpenStreetMap */
  function dress(a, d) {
    var o = d.osm, f = d.f;
    var named = ((o && o.names) || []).filter(function (n) { return !d.area || inside([n.lon, n.lat], d.area); });
    named.forEach(function (n) { n.h = 0; });
    // Nummern und Namen der Pisten: aus den Flugplatzdaten, dazu die Pisten von OpenStreetMap, sobald sie da sind
    var mk = markings(d.rws || [], (a.rwy ? [a.rwy] : []).concat(((o && o.rwys) || []).map(osmRunway)), d.others || []);
    f.lines = mk.lines; f.bars = mk.bars; f.labels = mk.labels; f.names = mk.names;
    d.names = mk.labels.map(function (l) { return l.properties.t; }); d.rwyNames = mk.names.map(function (l) { return l.properties.t; });
    // Gebäude der Anlage: am Vorfeld oder an einem Rollweg, dazu jedes, das OpenStreetMap als Tower, Terminal oder Hangar kennt
    var own = d.near.concat((d.cand || []).filter(function (p) {
      return d.near.indexOf(p) < 0 && named.some(function (n) { return n.kind !== 'apron' && inRing([n.lon, n.lat], p.ring); });
    }));
    f.bld = own.map(function (p) {
      var h = +p.props.render_height, b = +p.props.render_min_height, kind = p.props.class === 'tower' ? 'tower' : '';
      h = isFinite(h) && h > 0 ? h : 8;
      named.some(function (n) { if (n.kind === 'apron' || !inRing([n.lon, n.lat], p.ring)) return false; kind = n.kind; n.h = Math.max(n.h, h); return true; });
      return { type: 'Feature', geometry: { type: 'Polygon', coordinates: [p.ring] }, properties: { icao: a.icao, class: p.props.class || 'building', kind: kind, h: h, b: isFinite(b) && b > 0 ? b : 0, ax: a.lon, ay: a.lat } };
    });
    f.top = roofs(f.bld, a.icao);
    d.buildings = f.bld.length;
    f.taxi = ((o && o.taxi) || []).map(function (w) { return { type: 'Feature', geometry: { type: 'LineString', coordinates: w.pts }, properties: { icao: a.icao, ref: w.ref, lane: w.lane } }; });
    f.signs = ((o && o.signs) || []).map(function (s, i) { return pt([s.lon, s.lat], { icao: a.icao, ref: s.ref, n: i }); });
    f.poi = named.map(function (n, i) {
      return pt([n.lon, n.lat], { icao: a.icao, t: n.name, kind: n.kind, hb: n.kind === 'apron' ? -1 : n.h < 9 ? 0 : n.h < 16 ? 1 : n.h < 26 ? 2 : 3, pri: PRI[n.kind] * 10 + (n.own ? 0 : 5) + i / 100 });
    });
    if (d.osmState === 'ready' || d.osmState === 'error') {          // was OpenStreetMap nicht benennt, heisst so, wie es ist
      var biggest = function (klass, min) {
        var best = null, area = min;
        d.aero.forEach(function (p) { if (p.props.class !== klass) return; var s = ringArea(p.ring); if (s > area) { area = s; best = p.ring; } });
        return best ? pointOn(best) : null;
      };
      var c1 = f.signs.length ? null : biggest('taxiway', 1500), c2 = named.some(function (n) { return n.kind === 'apron'; }) ? null : biggest('apron', 2500);
      if (c1) f.poi.push(pt(c1, { icao: a.icao, t: 'Rollweg', kind: 'taxi', hb: -1, pri: 60 }));
      if (c2) f.poi.push(pt(c2, { icao: a.icao, t: 'Vorfeld', kind: 'apron', hb: -1, pri: 50 }));
    }
  }
  function loadDetail(a) {
    if (detail[a.icao]) return detail[a.icao].promise;
    var reach = reachKm(a), dLat = reach / 110.574, dLon = reach / (111.32 * Math.cos(a.lat * RAD));
    var box = [a.lon - dLon, a.lat - dLat, a.lon + dLon, a.lat + dLat], list = T.tilesFor(box, TZ).slice(0, 16), d = { state: 'loading', runways: 0, buildings: 0, osmState: 'idle' };
    detail[a.icao] = d; busy++;
    d.promise = Promise.all(list.map(function (t) { return tile(t[0], t[1], t[2]); })).then(function (all) {
      var aero = [], bld = [];
      all.forEach(function (t) { Array.prototype.push.apply(aero, t.aero); Array.prototype.push.apply(bld, t.bld); });
      var area = bboxOfRings(aero.map(function (p) { return p.ring; }));
      if (area) { var m = 0.0025; area = [area[0] - m * 1.45, area[1] - m, area[2] + m * 1.45, area[3] + m]; }          // rund 250 m um die Anlage
      var rws = runways(aero.filter(function (p) { return p.props.class === 'runway' || p.props.class === 'runway_grass'; }).map(function (p) { return { cls: p.props.class, ring: p.ring }; }));
      var seen = {};
      d.cand = !area ? [] : bld.filter(function (p) {
        var c = centroid(p.ring), k = c[0].toFixed(6) + ',' + c[1].toFixed(6);
        if (seen[k] || !inside(c, area)) return false;
        seen[k] = true; return true;
      });
      // Nur was zur Anlage gehört: Wohnhäuser und Werkhallen im Dorf daneben bleiben flach auf der Karte
      var near = padsNear(aero.filter(function (p) { return p.props.class === 'apron' || p.props.class === 'taxiway'; }), a.lat, PAD_NEAR);
      d.near = d.cand.filter(function (p) { return p.props.class === 'tower' || near(centroid(p.ring)); });
      d.aero = aero; d.area = area; d.rws = rws; d.others = aero.map(function (p) { return p.ring; });
      d.f = {};
      dress(a, d);
      d.state = 'ready'; d.runways = rws.length;
      busy--; publish(); L.emit('ap3d', 'detail', a.icao);
      setTimeout(look, 0);
      return d;
    }).catch(function () { busy--; delete detail[a.icao]; d.state = 'error'; return d; });
    return d.promise;
  }

  /* ---------- OpenStreetMap je Flugplatz, im Browser 30 Tage aufbewahrt ---------- */
  var osmCache = store.get('ap3d-osm', null);
  if (!osmCache || osmCache.v !== OSM_V || !osmCache.items || typeof osmCache.items !== 'object') osmCache = { v: OSM_V, items: {} };
  function osmSave(icao, o) {
    var it = { at: Date.now(), taxi: o.taxi.map(function (w) { return [w.ref, w.lane, pack(w.pts)]; }), signs: o.signs.map(function (s) { return [s.ref, s.lon, s.lat]; }),
      names: o.names.map(function (n) { return [n.kind, n.name, n.own, n.lon, n.lat]; }), rwys: (o.rwys || []).map(function (r) { return [r.id, r.len, r.surface, pack(r.pts)]; }) };
    var size = function (v) { try { return JSON.stringify(v).length; } catch (e) { return Infinity; } };
    if (size(it) > OSM_ITEM) return;          // sehr grosse Flugplätze werden jedes Mal neu geholt
    osmCache.items[icao] = it;
    var total = 0;          // die neusten zuerst, bis die Grenzen erreicht sind
    Object.keys(osmCache.items).sort(function (x, y) { return osmCache.items[y].at - osmCache.items[x].at; }).forEach(function (k, i) {
      total += size(osmCache.items[k]);
      if (i >= OSM_MAX || total > OSM_ALL) delete osmCache.items[k];
    });
    store.set('ap3d-osm', osmCache);
  }
  function osmRead(icao) {
    var it = osmCache.items[icao];
    if (!it || !(Date.now() - it.at < OSM_KEEP) || !Array.isArray(it.taxi) || !Array.isArray(it.signs) || !Array.isArray(it.names)) return null;
    try {
      return { taxi: it.taxi.map(function (w) { return { ref: String(w[0] || ''), lane: w[1] ? 1 : 0, pts: unpack(w[2]) }; }),
        signs: it.signs.map(function (s) { return { ref: String(s[0]), lon: +s[1], lat: +s[2] }; }),
        names: it.names.map(function (n) { return { kind: String(n[0]), name: String(n[1]), own: n[2] ? 1 : 0, lon: +n[3], lat: +n[4] }; }).filter(function (n) { return PRI[n.kind] !== undefined; }),
        rwys: (Array.isArray(it.rwys) ? it.rwys : []).map(function (r) { return { id: String(r[0]), len: +r[1] || 0, surface: String(r[2] || ''), pts: unpack(r[3] || []) }; })
          .filter(function (r) { return /^\d{2}[LRC]?\/\d{2}[LRC]?$/.test(r.id) && r.pts.length >= 2; }) };
    } catch (e) { return null; }
  }
  function loadOsm(a, d) {
    if (d.osmState === 'loading' || d.osmState === 'ready') return d.osmPromise;
    var cached = osmRead(a.icao);
    d.osmState = 'loading';
    var p = cached ? Promise.resolve(cached) : T && T.overpass ? T.overpass(osmQuery(a.lat, a.lon, reachKm(a) * 1000), 30000).then(osmDetail).then(function (o) { osmSave(a.icao, o); return o; })
      : Promise.reject(new Error('kein Dienst'));
    d.osmPromise = p.then(function (o) { d.osm = o; d.osmState = 'ready'; d.osmFrom = cached ? 'cache' : 'net'; }, function () { d.osm = null; d.osmState = 'error'; d.osmAt = Date.now(); })
      .then(function () { dress(a, d); publish(); L.emit('ap3d', 'osm', a.icao); return d; });
    return d.osmPromise;
  }
  function look() {
    if (!usable() || !prefs.on || !air() || vtFailed() || map.getZoom() < DETAIL_FROM || !map.getLayer('ap3d-apron')) return;
    var b = map.getBounds(), c = map.getCenter(), z = map.getZoom();
    (app.data && app.data.airports || []).forEach(function (a) {
      var d = detail[a.icao];
      if (a.lon < b.getWest() || a.lon > b.getEast() || a.lat < b.getSouth() || a.lat > b.getNorth()) return;
      var far = L.hav([c.lng, c.lat], [a.lon, a.lat]);
      if (!d) { if (far <= 12) loadDetail(a); return; }
      // Rollwege und Namen erst aus der Nähe, und nach einem Ausfall frühestens nach zehn Minuten wieder
      if (d.state === 'ready' && z >= OSM_FROM && far <= 6 && (d.osmState === 'idle' || (d.osmState === 'error' && Date.now() - d.osmAt > OSM_RETRY))) loadOsm(a, d);
    });
  }
  function sync() {
    if (!usable()) return;
    if (prefs.on && air() && !vtFailed()) addLayers();
    visibility();
    look();
  }
  function set(on) {
    prefs.on = !!on; store.set('ap3d', prefs);
    sync(); L.emit('ap3d', 'on', prefs.on);
  }
  L.onApp(function (a) {
    app = a; map = a.map;
    if (!usable()) return;
    map.on('moveend', L.debounce(look, 250));
    map.on('moveend', orient);
    map.on('rotate', orientSoon);
    map.on('pitch', orientSoon);
    L.on('mode', sync);
    L.on('swisstopo-vt', sync);
    sync();
  });

  api.state = function () {
    var d = {};
    Object.keys(detail).forEach(function (k) {
      var x = detail[k], f = x.f || {};
      d[k] = { state: x.state, runways: x.runways, buildings: x.buildings, names: x.names, rwyNames: x.rwyNames, osm: x.osmState, osmFrom: x.osmFrom, taxi: (f.taxi || []).length,
        signs: (f.signs || []).map(function (s) { return s.properties.ref; }), poi: (f.poi || []).map(function (s) { return s.properties.t; }), kinds: (f.bld || []).map(function (s) { return s.properties.kind; }).filter(Boolean).sort() };
    });
    return { on: prefs.on, busy: busy, detail: d, shownSigns: shownSigns, layers: !!(map && map.getLayer('ap3d-apron')), textures: !!(map && map.hasImage('ap3d-asphalt') && map.hasImage('ap3d-wall')), facades: mesh };
  };
  api.set = set;
  api.load = function (icao) { var a = (app && app.data && app.data.airports || []).filter(function (x) { return x.icao === icao; })[0]; return a ? loadDetail(a) : Promise.resolve(null); };
  return api;
});
