/* AlpiNav – Flugplätze in 3D (window.AlpiAirports3D).
 *
 * In der Luft zeigt die Karte die Flugplätze aus den Vektordaten von swisstopo: Pisten mit Hartbelag und Graspisten, Rollwege und
 * Vorfelder als Flächen im Gelände, die Pisten mit Rand, unterbrochener Mittellinie, Schwellen und Pistennummer. Aus der Nähe stehen
 * Terminal, Hangars und Tower als Körper mit ihrer Höhe. Die Gebäude kommen nur von den Flugplätzen: AlpiNav holt dafür die Kacheln um
 * einen Flugplatz selber, sobald man ihn aus der Nähe ansieht, und behält, was innerhalb der Anlage steht. Pisten zusammenfügen und
 * Markierungen berechnen ist reine Rechnung und läuft auch unter Node. */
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
    polys.map(function (p) { var pts = p.ring.map(P.to), a = pts.length >= 3 ? axisOf(pts) : null; return { cls: p.cls, pts: pts, a: a, s: a ? spread(pts, a) : null }; })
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
  /* Markierungen einer Piste als GeoJSON: Mittellinie (unterbrochen gezeichnet), Schwellen und die beiden Nummern.
   * names: Pistennummern aus den Flugplatzdaten, wenn die Richtung passt ('14/32' mit hdg 138) */
  function markings(rws, known) {
    var lines = [], bars = [], labels = [];
    rws.forEach(function (r) {
      if (r.cls !== 'runway') return;
      var P = local(r.center[1]), a = P.to(r.ends[0]), b = P.to(r.ends[1]), ux = (b[0] - a[0]) / r.len, uy = (b[1] - a[1]) / r.len, nx = -uy, ny = ux;
      var at = function (s, w) { return P.from([a[0] + ux * s + nx * w, a[1] + uy * s + ny * w]); };
      var inset = Math.min(60, r.len * 0.08);
      lines.push({ type: 'Feature', geometry: { type: 'LineString', coordinates: [at(inset + 40, 0), at(r.len - inset - 40, 0)] }, properties: { kind: 'center' } });
      [6, r.len - 9].forEach(function (s) {          // Schwelle: weisser Balken über die Breite
        var w = r.width * 0.42;
        bars.push({ type: 'Feature', geometry: { type: 'Polygon', coordinates: [[at(s, -w), at(s + 3, -w), at(s + 3, w), at(s, w), at(s, -w)]] }, properties: { kind: 'threshold' } });
      });
      var names = [designator(r.bearing), designator(r.bearing + 180)];
      (known || []).some(function (k) {
        var p = String(k.id || '').match(/^(\d{2})[LRC]?\/(\d{2})[LRC]?$/); if (!p || !isFinite(k.hdg)) return false;
        var d = Math.abs(((k.hdg - r.bearing) % 360 + 540) % 360 - 180);
        if (d <= 12) { names = [p[1], p[2]]; return true; }
        if (Math.abs(d - 180) <= 12) { names = [p[2], p[1]]; return true; }
        return false;
      });
      // Nummer am Anfang jeder Richtung: in Richtung bearing liest man sie vom hinteren Ende aus
      labels.push({ type: 'Feature', geometry: { type: 'Point', coordinates: at(inset, 0) }, properties: { t: names[0], rot: r.bearing } });
      labels.push({ type: 'Feature', geometry: { type: 'Point', coordinates: at(r.len - inset, 0) }, properties: { t: names[1], rot: (r.bearing + 180) % 360 } });
    });
    return { lines: lines, bars: bars, labels: labels };
  }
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
  var api = { runways: runways, markings: markings, designator: designator, tilePolys: tilePolys, bboxOfRings: bboxOfRings };
  if (!root.document) return api;

  /* ================= Anzeige im Browser ================= */
  var store = L.store;
  var VT_URL = [0, 1, 2, 3, 4].map(function (i) { return 'https://vectortiles' + i + '.geo.admin.ch/tiles/ch.swisstopo.base.vt/v1.0.0/'; });
  var FROM = 11, DETAIL_FROM = 12, TZ = 14, BOLD = 'KlokanTech Noto Sans Bold';
  var EMPTY = { type: 'FeatureCollection', features: [] };
  var saved = store.get('ap3d', {}) || {};
  var prefs = { on: saved.on !== false };
  var app = null, map = null, detail = {}, busy = 0, feats = { bld: [], lines: [], bars: [], labels: [] };

  function usable() { return !!app && !app.artifact; }
  function air() { return !app || !app.mode || app.mode() === 'luft'; }
  function vtFailed() { var s = app.vtState ? app.vtState() : null; return !s || s.failed; }
  function exp2(a, b) { return ['interpolate', ['exponential', 2], ['zoom'], 13, a, 17, b]; }
  function addLayers() {
    if (map.getLayer('ap3d-apron')) return true;
    var src = app.swisstopoVt ? app.swisstopoVt() : null;
    if (!src) return false;
    var under = map.getLayer('route-glow') ? 'route-glow' : undefined;
    var base = { source: src, 'source-layer': 'aeroway', minzoom: FROM };
    var cls = function (list) { return ['all', ['match', ['geometry-type'], ['Polygon', 'MultiPolygon'], true, false], ['match', ['get', 'class'], list, true, false]]; };
    map.addLayer(Object.assign({ id: 'ap3d-apron', type: 'fill', filter: cls(['apron']), paint: { 'fill-color': '#c9ced6', 'fill-opacity': 0.9 } }, base), under);
    map.addLayer(Object.assign({ id: 'ap3d-taxiway', type: 'fill', filter: cls(['taxiway']), paint: { 'fill-color': '#9aa3ad', 'fill-opacity': 0.95 } }, base), under);
    map.addLayer(Object.assign({ id: 'ap3d-grass', type: 'fill', filter: cls(['runway_grass']), paint: { 'fill-color': '#8fbf6a', 'fill-opacity': 0.95, 'fill-outline-color': '#f8fafc' } }, base), under);
    map.addLayer(Object.assign({ id: 'ap3d-runway', type: 'fill', filter: cls(['runway']), paint: { 'fill-color': '#4b5563', 'fill-opacity': 1 } }, base), under);
    map.addLayer(Object.assign({ id: 'ap3d-runway-edge', type: 'line', filter: cls(['runway']), layout: { 'line-join': 'miter' },
      paint: { 'line-color': '#f8fafc', 'line-width': ['interpolate', ['linear'], ['zoom'], 11, 0.6, 14, 1.4, 17, 3] } }, base), under);
    map.addSource('ap3d-marks', { type: 'geojson', data: EMPTY });
    map.addSource('ap3d-bars', { type: 'geojson', data: EMPTY });
    map.addSource('ap3d-labels', { type: 'geojson', data: EMPTY });
    map.addSource('ap3d-bld', { type: 'geojson', data: EMPTY, attribution: 'Flugplätze und Gebäude: © <a href="https://www.swisstopo.admin.ch/" target="_blank" rel="noopener">swisstopo</a>' });
    map.addLayer({ id: 'ap3d-bars', type: 'fill', source: 'ap3d-bars', minzoom: 12.5, paint: { 'fill-color': '#f8fafc' } }, under);
    map.addLayer({ id: 'ap3d-center', type: 'line', source: 'ap3d-marks', minzoom: 12.5, layout: { 'line-cap': 'butt' },
      paint: { 'line-color': '#f8fafc', 'line-width': exp2(0.7, 6), 'line-dasharray': [5, 4] } }, under);
    // Nummern und Gebäude sind keine Ebenen am Boden: sie kommen nach allen Ebenen auf dem Gelände (siehe drapeBefore in app.js), sonst
    // teilen sie deren Stapel, und die Karte zeichnet das Gelände in jedem Bild neu
    var top = app.drapeBefore ? app.drapeBefore() : under;
    map.addLayer({ id: 'ap3d-labels', type: 'symbol', source: 'ap3d-labels', minzoom: 13,
      layout: { 'text-field': ['get', 't'], 'text-font': [BOLD], 'text-size': exp2(7, 110), 'text-rotate': ['get', 'rot'], 'text-rotation-alignment': 'map', 'text-pitch-alignment': 'map',
        'text-allow-overlap': true, 'text-ignore-placement': true, 'text-anchor': 'bottom' },
      paint: { 'text-color': '#f8fafc' } }, top);
    // Gebäude: über den Flächen und Linien am Boden, unter den Markierungen der App
    map.addLayer({ id: 'ap3d-bld', type: 'fill-extrusion', source: 'ap3d-bld', minzoom: 12.5,
      paint: { 'fill-extrusion-color': ['match', ['get', 'class'], 'tower', '#cbd5e1', '#e7e2d9'], 'fill-extrusion-height': ['coalesce', ['get', 'h'], 8], 'fill-extrusion-base': ['coalesce', ['get', 'b'], 0],
        'fill-extrusion-opacity': 0.94, 'fill-extrusion-vertical-gradient': true } }, top);
    return true;
  }
  function visibility() {
    if (!map.getLayer('ap3d-apron')) return;
    var on = prefs.on && !vtFailed() ? 'visible' : 'none';
    ['ap3d-apron', 'ap3d-taxiway', 'ap3d-grass', 'ap3d-runway', 'ap3d-runway-edge', 'ap3d-bars', 'ap3d-center', 'ap3d-labels', 'ap3d-bld'].forEach(function (id) { map.setLayoutProperty(id, 'visibility', on); });
  }
  function publish() {
    if (!map.getSource('ap3d-bld')) return;
    map.getSource('ap3d-bld').setData({ type: 'FeatureCollection', features: feats.bld });
    map.getSource('ap3d-marks').setData({ type: 'FeatureCollection', features: feats.lines });
    map.getSource('ap3d-bars').setData({ type: 'FeatureCollection', features: feats.bars });
    map.getSource('ap3d-labels').setData({ type: 'FeatureCollection', features: feats.labels });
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
  function loadDetail(a) {
    if (detail[a.icao]) return detail[a.icao].promise;
    var reach = Math.max(1.1, ((a.rwy && a.rwy.len_m) || 1200) / 1000 * 0.65 + 0.5), dLat = reach / 110.574, dLon = reach / (111.32 * Math.cos(a.lat * RAD));
    var box = [a.lon - dLon, a.lat - dLat, a.lon + dLon, a.lat + dLat], list = T.tilesFor(box, TZ).slice(0, 16), d = { state: 'loading', runways: 0, buildings: 0 };
    detail[a.icao] = d; busy++;
    d.promise = Promise.all(list.map(function (t) { return tile(t[0], t[1], t[2]); })).then(function (all) {
      var aero = [], bld = [];
      all.forEach(function (t) { Array.prototype.push.apply(aero, t.aero); Array.prototype.push.apply(bld, t.bld); });
      var area = bboxOfRings(aero.map(function (p) { return p.ring; }));
      if (area) { var m = 0.0025; area = [area[0] - m * 1.45, area[1] - m, area[2] + m * 1.45, area[3] + m]; }          // rund 250 m um die Anlage
      var rws = runways(aero.filter(function (p) { return p.props.class === 'runway' || p.props.class === 'runway_grass'; }).map(function (p) { return { cls: p.props.class, ring: p.ring }; }));
      var mk = markings(rws, a.rwy ? [a.rwy] : []);
      var seen = {};
      var near = !area ? [] : bld.filter(function (p) {
        var c = centroid(p.ring), k = c[0].toFixed(6) + ',' + c[1].toFixed(6);
        if (seen[k] || !inside(c, area)) return false;
        seen[k] = true; return true;
      });
      near.forEach(function (p) {
        var h = +p.props.render_height, b = +p.props.render_min_height;
        feats.bld.push({ type: 'Feature', geometry: { type: 'Polygon', coordinates: [p.ring] }, properties: { icao: a.icao, class: p.props.class || 'building', h: isFinite(h) && h > 0 ? h : 8, b: isFinite(b) && b > 0 ? b : 0 } });
      });
      Array.prototype.push.apply(feats.lines, mk.lines); Array.prototype.push.apply(feats.bars, mk.bars); Array.prototype.push.apply(feats.labels, mk.labels);
      d.state = 'ready'; d.runways = rws.length; d.buildings = near.length; d.names = mk.labels.map(function (l) { return l.properties.t; });
      busy--; publish(); L.emit('ap3d', 'detail', a.icao);
      return d;
    }).catch(function () { busy--; delete detail[a.icao]; d.state = 'error'; return d; });
    return d.promise;
  }
  function look() {
    if (!usable() || !prefs.on || !air() || vtFailed() || map.getZoom() < DETAIL_FROM || !map.getLayer('ap3d-apron')) return;
    var b = map.getBounds(), c = map.getCenter();
    (app.data && app.data.airports || []).forEach(function (a) {
      if (detail[a.icao]) return;
      if (a.lon < b.getWest() || a.lon > b.getEast() || a.lat < b.getSouth() || a.lat > b.getNorth()) return;
      if (L.hav([c.lng, c.lat], [a.lon, a.lat]) > 12) return;
      loadDetail(a);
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
    L.on('mode', sync);
    L.on('swisstopo-vt', sync);
    sync();
  });

  api.state = function () {
    var d = {}; Object.keys(detail).forEach(function (k) { d[k] = { state: detail[k].state, runways: detail[k].runways, buildings: detail[k].buildings, names: detail[k].names }; });
    return { on: prefs.on, busy: busy, detail: d, layers: !!(map && map.getLayer('ap3d-apron')) };
  };
  api.set = set;
  api.load = function (icao) { var a = (app && app.data && app.data.airports || []).filter(function (x) { return x.icao === icao; })[0]; return a ? loadDetail(a) : Promise.resolve(null); };
  return api;
});
