/* AlpiNav – Wandern und Klettern (window.AlpiTrails).
 *
 * Zu Fuss zeigt die Karte das Wanderwegnetz von swisstopo mit den drei Kategorien der Signalisation: gelb Wanderweg, weiss-rot-weiss
 * Bergwanderweg, weiss-blau-weiss Alpinwanderweg. Die Linien kommen als Vektordaten aus der Basiskarte von swisstopo (Ebene
 * «transportation», Merkmal sac_scale). So lässt sich jeder Weg antippen: AlpiNav folgt ihm über die Verzweigungen bis zu seinen Enden
 * und rechnet Länge, Höhenmeter, höchsten Punkt und Wanderzeit aus der Linie und dem Gelände. Zwei Punkte im Netz ergeben eine geplante Wanderung, den kürzesten Weg auf den gewählten
 * Kategorien. Antwortet der Vektordienst nicht, zeigt das Kartenbild der Wanderwege von swisstopo das Netz, dann ohne diese Angaben.
 * Dazu Klettersteige aus OpenStreetMap (Overpass) und die Wanderrouten von Wanderland Schweiz (ASTRA und SchweizMobil, über
 * geo.admin.ch) für das Suchfenster. Netz, Wege, kürzester Weg, Höhenmeter und Wanderzeit sind reine Rechnung und laufen auch
 * unter Node. */
(function (root, factory) {
  'use strict';
  var node = typeof module === 'object' && module.exports;
  var api = factory(root, node ? require('./lib.js') : root.AlpiLib);
  if (node) module.exports = api; else root.AlpiTrails = api;
})(typeof self !== 'undefined' ? self : this, function (root, L) {
  'use strict';
  var QUERY = '[out:json][timeout:60];area(3600051701)->.ch;way["highway"="via_ferrata"](area.ch);out tags geom qt;';          // 3600051701: die Schweiz
  var RAD = Math.PI / 180;

  /* Die drei Kategorien der Wanderwege, wie die Wegweiser sie zeigen, mit der ungefähren Stufe der SAC-Wanderskala */
  var KINDS = [
    { id: 'hiking', name: 'Wanderweg', marks: 'gelb', sac: 'T1', color: '#f2b100', ink: '#7a5300', layer: 'trails-vt-hiking' },
    { id: 'mountain_hiking', name: 'Bergwanderweg', marks: 'weiss-rot-weiss', sac: 'T2 bis T3', color: '#d71f2e', ink: '#a8101c', layer: 'trails-vt-mountain' },
    { id: 'alpine_hiking', name: 'Alpinwanderweg', marks: 'weiss-blau-weiss', sac: 'T4 bis T6', color: '#1f56c9', ink: '#1a44a8', layer: 'trails-vt-alpine' }
  ];
  var KIND = {};
  KINDS.forEach(function (k, i) { k.rank = i; KIND[k.id] = k; });

  function r5(v) { return Math.round(v * 1e5) / 1e5; }
  function lengthKm(pts) { var d = 0; for (var i = 1; i < pts.length; i++) d += L.hav(pts[i - 1], pts[i]); return d; }
  function middle(pts) {          // Punkt auf halber Länge des Wegs
    var half = lengthKm(pts) / 2, d = 0;
    for (var i = 1; i < pts.length; i++) {
      var s = L.hav(pts[i - 1], pts[i]);
      if (d + s >= half && s > 0) return L.mix(pts[i - 1], pts[i], (half - d) / s);
      d += s;
    }
    return pts[Math.floor(pts.length / 2)];
  }
  /* Schwierigkeit: OpenStreetMap führt meist die Hüsler-Skala von 1 bis 6 (K1 bis K6), manchmal Buchstaben der Schall-Skala */
  function scaleOf(t) {
    var v = String(t.via_ferrata_scale === undefined || t.via_ferrata_scale === null ? '' : t.via_ferrata_scale).trim();
    if (!v) return '';
    if (/^[0-6]$/.test(v)) return v === '0' ? 'leicht' : 'K' + v;
    if (/^[0-6]\s*[-\/]\s*[0-6]$/.test(v)) return 'K' + v.replace(/\s+/g, '');
    return v.length <= 6 ? v.toUpperCase() : '';
  }
  /* Antwort von Overpass in Klettersteige verwandeln. Ein Steig ist oft in mehrere Wege geteilt: Wege gleichen Namens, die höchstens
   * 3 km auseinanderliegen, gehören zusammen. Wege ohne Namen bleiben einzeln. */
  function normalize(elements) {
    var groups = [], byName = {};
    (elements || []).forEach(function (e) {
      if (!e || e.type !== 'way' || !Array.isArray(e.geometry)) return;
      var t = e.tags || {};
      if (t.highway !== 'via_ferrata') return;
      var pts = [];
      e.geometry.forEach(function (g) { if (g && isFinite(g.lon) && isFinite(g.lat)) pts.push([r5(+g.lon), r5(+g.lat)]); });
      if (pts.length < 2) return;
      var name = String(t.name || t['name:de'] || '').replace(/\s+/g, ' ').trim().slice(0, 80), key = L.norm(name), mid = middle(pts), g = null;
      if (key) (byName[key] || []).some(function (c) { if (L.hav(c.mid, mid) < 3) { g = c; return true; } return false; });
      if (!g) {
        g = { id: 'vf' + e.id, osm: e.id, name: name, scale: '', parts: [], km: 0, mid: mid, top: 0 };
        groups.push(g); if (key) (byName[key] = byName[key] || []).push(g);
      }
      var km = lengthKm(pts), sc = scaleOf(t);
      g.parts.push(pts); g.km += km;
      if (sc && (!g.scale || sc > g.scale)) g.scale = sc;          // bei mehreren Abschnitten zählt der schwierigste
      if (km > g.top) { g.top = km; g.mid = mid; }                 // die Beschriftung sitzt am längsten Abschnitt
    });
    return groups.map(function (g) {
      return { id: g.id, osm: g.osm, name: g.name, scale: g.scale, km: Math.round(g.km * 100) / 100, lon: r5(g.mid[0]), lat: r5(g.mid[1]), parts: g.parts };
    });
  }
  function linesOf(geometry) {
    return !geometry ? [] : geometry.type === 'LineString' ? [geometry.coordinates] : geometry.type === 'MultiLineString' ? geometry.coordinates : [];
  }
  function lineLength(geometry) {          // Länge einer Linie oder mehrerer Linien in km
    var km = 0;
    linesOf(geometry).forEach(function (l) { if (Array.isArray(l) && l.length > 1) km += lengthKm(l); });
    return km;
  }
  function bboxOf(geometry) {
    var b = [180, 90, -180, -90];
    linesOf(geometry).forEach(function (l) { (l || []).forEach(function (c) { b[0] = Math.min(b[0], c[0]); b[1] = Math.min(b[1], c[1]); b[2] = Math.max(b[2], c[0]); b[3] = Math.max(b[3], c[1]); }); });
    return b[0] <= b[2] ? b : null;
  }

  /* ---------- Vektorkacheln lesen (Mapbox Vector Tile, Protobuf) ----------
   * Für die geplante Wanderung holt AlpiNav die Kacheln selber, unabhängig vom Kartenausschnitt. Gelesen wird nur, was gebraucht wird. */
  function Pbf(buf) { this.b = buf; this.p = 0; }
  Pbf.prototype.varint = function () {
    var b = this.b, v = 0, s = 1, c;
    do { c = b[this.p++]; v += (c & 0x7f) * s; s *= 128; } while (c >= 0x80 && this.p < b.length);
    return v;
  };
  Pbf.prototype.skip = function (w) {
    if (w === 0) this.varint();
    else if (w === 1) this.p += 8;
    else if (w === 2) this.p += this.varint();
    else if (w === 5) this.p += 4;
    else throw new Error('Kachel nicht lesbar');
  };
  var utf8 = typeof TextDecoder === 'function' ? new TextDecoder('utf-8') : null;
  Pbf.prototype.string = function () {
    var n = this.varint(), s = this.p; this.p += n;
    if (utf8) return utf8.decode(this.b.subarray(s, this.p));
    var out = ''; for (var i = s; i < this.p; i++) out += String.fromCharCode(this.b[i]);
    return out;
  };
  function zz(n) { return n % 2 ? -(n + 1) / 2 : n / 2; }
  function readValue(pb, end) {
    var v = null, dv;
    while (pb.p < end) {
      var tag = pb.varint(), f = Math.floor(tag / 8), w = tag & 7;
      if (f === 1 && w === 2) v = pb.string();
      else if (f === 2 && w === 5) { dv = new DataView(pb.b.buffer, pb.b.byteOffset + pb.p, 4); v = dv.getFloat32(0, true); pb.p += 4; }
      else if (f === 3 && w === 1) { dv = new DataView(pb.b.buffer, pb.b.byteOffset + pb.p, 8); v = dv.getFloat64(0, true); pb.p += 8; }
      else if ((f === 4 || f === 5) && w === 0) v = pb.varint();
      else if (f === 6 && w === 0) v = zz(pb.varint());
      else if (f === 7 && w === 0) v = !!pb.varint();
      else pb.skip(w);
    }
    return v;
  }
  function readLayer(pb, end, want) {
    var name = '', keys = [], values = [], spans = [], extent = 4096, n, e;
    while (pb.p < end) {
      var tag = pb.varint(), f = Math.floor(tag / 8), w = tag & 7;
      if (f === 1 && w === 2) { name = pb.string(); if (want && want.indexOf(name) < 0) return null; }
      else if (f === 2 && w === 2) { n = pb.varint(); spans.push([pb.p, pb.p + n]); pb.p += n; }
      else if (f === 3 && w === 2) keys.push(pb.string());
      else if (f === 4 && w === 2) { n = pb.varint(); e = pb.p + n; values.push(readValue(pb, e)); pb.p = e; }
      else if (f === 5 && w === 0) extent = pb.varint();
      else pb.skip(w);
    }
    if (want && want.indexOf(name) < 0) return null;
    var features = spans.map(function (r) {
      pb.p = r[0];
      var tags = [], type = 0, geom = null;
      while (pb.p < r[1]) {
        var tag = pb.varint(), f = Math.floor(tag / 8), w = tag & 7;
        if (f === 2 && w === 2) { var k = pb.varint(), stop = pb.p + k; while (pb.p < stop) tags.push(pb.varint()); }
        else if (f === 3 && w === 0) type = pb.varint();
        else if (f === 4 && w === 2) { var m = pb.varint(); geom = [pb.p, pb.p + m]; pb.p += m; }
        else pb.skip(w);
      }
      var props = {};
      for (var i = 0; i + 1 < tags.length; i += 2) if (keys[tags[i]] !== undefined) props[keys[tags[i]]] = values[tags[i + 1]];
      return { type: type, props: props, geom: geom };
    });
    return { name: name, extent: extent, features: features, pb: pb };
  }
  /* Kachel lesen: { Ebene: { extent, features: [{ type, props, geom }] } }; want: nur diese Ebenen */
  function decodeMvt(buf, want) {
    var pb = new Pbf(buf instanceof Uint8Array ? buf : new Uint8Array(buf)), out = {};
    while (pb.p < pb.b.length) {
      var tag = pb.varint();
      if (Math.floor(tag / 8) === 3 && (tag & 7) === 2) {
        var len = pb.varint(), end = pb.p + len, layer = readLayer(pb, end, want);
        if (layer) out[layer.name] = layer;
        pb.p = end;
      } else pb.skip(tag & 7);
    }
    return out;
  }
  /* Linien eines Objekts in Kachelkoordinaten (0 bis extent) */
  function geomLines(layer, f) {
    var pb = layer.pb, lines = [], cur = null, x = 0, y = 0, cmd = 0, count = 0;
    if (!f.geom) return lines;
    pb.p = f.geom[0];
    while (pb.p < f.geom[1]) {
      if (count === 0) { var c = pb.varint(); cmd = c & 7; count = Math.floor(c / 8); if (!count) continue; }
      count--;
      if (cmd === 1 || cmd === 2) {
        x += zz(pb.varint()); y += zz(pb.varint());
        if (cmd === 1) { if (cur && cur.length > 1) lines.push(cur); cur = [[x, y]]; } else if (cur) cur.push([x, y]);
      } else if (cmd === 7) { if (cur && cur.length) cur.push(cur[0].slice()); }
    }
    if (cur && cur.length > 1) lines.push(cur);
    return lines;
  }

  /* Eine Linie (Mercator 0..1) auf ein Rechteck beschneiden. Kacheln liefern ihre Linien mit einem Rand über die Kachel hinaus: ohne
   * Beschneiden läge jedes Stück an der Kachelgrenze doppelt im Netz, und die Abschnitte endeten dort. */
  function clipMerc(pts, x0, y0, x1, y1) {
    var out = [], cur = null;
    for (var i = 1; i < pts.length; i++) {
      var a = pts[i - 1], b = pts[i], dx = b[0] - a[0], dy = b[1] - a[1], t0 = 0, t1 = 1, ok = true;
      var P = [-dx, dx, -dy, dy], Q = [a[0] - x0, x1 - a[0], a[1] - y0, y1 - a[1]];
      for (var k = 0; k < 4 && ok; k++) {
        if (P[k] === 0) { if (Q[k] < 0) ok = false; }
        else {
          var r = Q[k] / P[k];
          if (P[k] < 0) { if (r > t1) ok = false; else if (r > t0) t0 = r; } else { if (r < t0) ok = false; else if (r < t1) t1 = r; }
        }
      }
      if (!ok) { if (cur) { out.push(cur); cur = null; } continue; }
      var pa = t0 > 0 ? [a[0] + dx * t0, a[1] + dy * t0] : a, pb = t1 < 1 ? [a[0] + dx * t1, a[1] + dy * t1] : b;
      if (cur && t0 > 0) { out.push(cur); cur = null; }
      if (!cur) cur = [pa];
      cur.push(pb);
      if (t1 < 1) { out.push(cur); cur = null; }
    }
    if (cur) out.push(cur);
    return out.filter(function (l) { return l.length > 1 && (l.length > 2 || l[0][0] !== l[1][0] || l[0][1] !== l[1][1]); });
  }
  function toLonLat(m) { return [L.unmercX(m[0]), L.unmercY(m[1])]; }
  /* Linie in Länge/Breite auf die Kachel z/x/y beschneiden */
  function clipToTile(coords, z, x, y) {
    var n = Math.pow(2, z);
    return clipMerc(coords.map(function (c) { return [L.mercX(c[0]), L.mercY(c[1])]; }), x / n, y / n, (x + 1) / n, (y + 1) / n)
      .map(function (l) { return l.map(toLonLat); });
  }
  /* Wanderwege einer gelesenen Kachel als Stücke { coords, kind }, auf die Kachel beschnitten */
  function tileLines(layer, z, x, y) {
    var out = [];
    if (!layer) return out;
    var n = Math.pow(2, z), ext = layer.extent || 4096;
    layer.features.forEach(function (f) {
      var kind = f.props.sac_scale;
      if (f.type !== 2 || !KIND[kind]) return;
      geomLines(layer, f).forEach(function (l) {
        var m = l.map(function (p) { return [(x + p[0] / ext) / n, (y + p[1] / ext) / n]; });
        clipMerc(m, x / n, y / n, (x + 1) / n, (y + 1) / n).forEach(function (c) { out.push({ coords: c.map(toLonLat), kind: kind }); });
      });
    });
    return out;
  }
  /* Kacheln der Stufe z, die ein Rechteck [W, S, O, N] decken */
  function tilesFor(b, z) {
    var n = Math.pow(2, z), out = [];
    var x0 = Math.floor(L.mercX(b[0]) * n), x1 = Math.floor(L.mercX(b[2]) * n), y0 = Math.floor(L.mercY(b[3]) * n), y1 = Math.floor(L.mercY(b[1]) * n);
    for (var x = x0; x <= x1; x++) for (var y = y0; y <= y1; y++) out.push([z, x, y]);
    return out;
  }

  /* ---------- Netz der Wanderwege ----------
   * Aus den Stücken wird ein Netz: Knoten sind die Enden der Stücke und Punkte, die mehrere Stücke teilen (Verzweigungen). Kanten sind
   * die Linien dazwischen. Enden, die bis auf wenige Meter an einen anderen Weg reichen (Kachelgrenzen, vereinfachte Linien), werden
   * angeschlossen. Gerechnet wird in Metern in einer ebenen Näherung um die mittlere Breite. */
  var SNAP_M = 6, CELL_M = 60, KEY_M = 0.25;
  function graph(pieces, opts) {
    opts = opts || {};
    var snap = opts.snap || SNAP_M, lat0 = 0, cnt = 0;
    pieces.forEach(function (p) { if (p.coords.length) { lat0 += p.coords[0][1]; cnt++; } });
    lat0 = cnt ? lat0 / cnt : 46.8;
    var kx = 111320 * Math.cos(lat0 * RAD), ky = 110574;
    var P = function (c) { return [c[0] * kx, c[1] * ky]; };
    var key = function (c) { return Math.round(c[0] * kx / KEY_M) + ':' + Math.round(c[1] * ky / KEY_M); };
    // wie oft jeder Punkt vorkommt: Enden zählen doppelt, damit sie immer Knoten sind
    var count = {};
    pieces.forEach(function (p) {
      var seen = {}, cs = p.coords, last = cs.length - 1;
      cs.forEach(function (c, i) {
        var k = key(c), w = i === 0 || i === last || seen[k] ? 2 : 1;
        seen[k] = true; count[k] = (count[k] || 0) + w;
      });
    });
    var nodes = [], nodeOf = {}, edges = [], dupe = {}, grid = {};
    function node(c, k) { var i = nodeOf[k]; if (i === undefined) { i = nodeOf[k] = nodes.length; nodes.push({ c: c, deg: 0, kind: '' }); } return i; }
    function cell(x, y) { return Math.floor(x / CELL_M) + ':' + Math.floor(y / CELL_M); }
    function indexEdge(ei) {
      var pts = edges[ei].pts;
      for (var i = 1; i < pts.length; i++) {
        var a = P(pts[i - 1]), b = P(pts[i]);
        var cx0 = Math.floor(Math.min(a[0], b[0]) / CELL_M), cx1 = Math.floor(Math.max(a[0], b[0]) / CELL_M);
        var cy0 = Math.floor(Math.min(a[1], b[1]) / CELL_M), cy1 = Math.floor(Math.max(a[1], b[1]) / CELL_M);
        for (var cx = cx0; cx <= cx1; cx++) for (var cy = cy0; cy <= cy1; cy++) (grid[cx + ':' + cy] = grid[cx + ':' + cy] || []).push([ei, i - 1]);
      }
    }
    function addEdge(a, b, pts, kind) {
      var km = lengthKm(pts);
      if (a === b && km < 0.002) return -1;
      var dk = (a < b ? a + '-' + b : b + '-' + a) + ':' + Math.round(km * 200);          // dieselbe Kante zweimal (5 m genau)
      if (dupe[dk]) return -1;
      dupe[dk] = true;
      edges.push({ a: a, b: b, pts: pts, km: km, kind: kind, live: true });
      nodes[a].deg++; nodes[b].deg++; nodes[a].kind = nodes[a].kind || kind; nodes[b].kind = nodes[b].kind || kind;
      indexEdge(edges.length - 1);
      return edges.length - 1;
    }
    pieces.forEach(function (p) {
      var cs = p.coords; if (cs.length < 2) return;
      var k0 = key(cs[0]), start = node(cs[0], k0), pts = [cs[0]], prev = k0;
      for (var i = 1; i < cs.length; i++) {
        var k = key(cs[i]);
        if (k === prev && i < cs.length - 1) continue;          // doppelter Punkt
        if (k !== prev) pts.push(cs[i]);
        prev = k;
        if (count[k] >= 2 || i === cs.length - 1) {
          var b = node(cs[i], k);
          if (pts.length > 1) addEdge(start, b, pts, p.kind);
          start = b; pts = [cs[i]];
        }
      }
    });
    function closest(pxy, maxM, skip) {          // nächster Punkt auf einer lebenden Kante
      var best = null, r = Math.ceil(maxM / CELL_M), cx = Math.floor(pxy[0] / CELL_M), cy = Math.floor(pxy[1] / CELL_M), seen = {};
      for (var dx = -r; dx <= r; dx++) for (var dy = -r; dy <= r; dy++) {
        var list = grid[(cx + dx) + ':' + (cy + dy)]; if (!list) continue;
        for (var j = 0; j < list.length; j++) {
          var ei = list[j][0], si = list[j][1], e = edges[ei], sk = ei + '/' + si;
          if (!e.live || seen[sk] || (skip && skip(e))) continue;
          seen[sk] = true;
          var a = P(e.pts[si]), b = P(e.pts[si + 1]), vx = b[0] - a[0], vy = b[1] - a[1], l2 = vx * vx + vy * vy;
          var t = l2 ? Math.max(0, Math.min(1, ((pxy[0] - a[0]) * vx + (pxy[1] - a[1]) * vy) / l2)) : 0;
          var qx = a[0] + vx * t - pxy[0], qy = a[1] + vy * t - pxy[1], d = Math.sqrt(qx * qx + qy * qy);
          if (d <= maxM && (!best || d < best.d)) best = { e: ei, si: si, t: t, d: d };
        }
      }
      return best;
    }
    function split(ei, si, t) {          // Kante an einem Punkt teilen, gibt den neuen Knoten
      var e = edges[ei], c = L.mix(e.pts[si], e.pts[si + 1], t);
      if (si === 0 && t <= 1e-9) return e.a;
      if (si === e.pts.length - 2 && t >= 1 - 1e-9) return e.b;
      var m = nodes.length; nodes.push({ c: c, deg: 0, kind: e.kind });
      e.live = false; nodes[e.a].deg--; nodes[e.b].deg--;
      delete dupe[(e.a < e.b ? e.a + '-' + e.b : e.b + '-' + e.a) + ':' + Math.round(e.km * 200)];
      addEdge(e.a, m, e.pts.slice(0, si + 1).concat([c]), e.kind);
      addEdge(m, e.b, [c].concat(e.pts.slice(si + 1)), e.kind);
      return m;
    }
    // lose Enden anschliessen: an einen nahen Knoten oder mitten in eine nahe Kante
    var loose = []; nodes.forEach(function (n, i) { if (n.deg === 1) loose.push(i); });
    loose.forEach(function (ni) {
      var n = nodes[ni]; if (n.deg !== 1) return;
      var pxy = P(n.c), hit = closest(pxy, snap, function (e) { return e.a === ni || e.b === ni; });
      if (!hit) return;
      var e = edges[hit.e], target, da = (function () { var q = P(nodes[e.a].c); return Math.hypot(q[0] - pxy[0], q[1] - pxy[1]); })(),
        db = (function () { var q = P(nodes[e.b].c); return Math.hypot(q[0] - pxy[0], q[1] - pxy[1]); })();
      if (da <= hit.d + 1) target = e.a; else if (db <= hit.d + 1) target = e.b; else target = split(hit.e, hit.si, hit.t);
      if (target === ni) return;
      addEdge(ni, target, [n.c, nodes[target].c], n.kind);
    });
    var adj = nodes.map(function () { return []; });
    edges.forEach(function (e, i) { if (!e.live) return; adj[e.a].push({ e: i, to: e.b }); if (e.b !== e.a) adj[e.b].push({ e: i, to: e.a }); });
    return { nodes: nodes, edges: edges, adj: adj, P: P, closest: closest, lat0: lat0 };
  }
  function kindOk(opts) {
    var ks = opts && opts.kinds;
    if (!ks) return function () { return true; };
    return function (k) { return ks.indexOf(k) >= 0; };
  }
  /* Nächster Punkt des Netzes bei lon/lat, höchstens maxM Meter entfernt: { e, si, t, c, d, along (km ab Anfang der Kante) } */
  function nearest(g, lon, lat, maxM, opts) {
    var ok = kindOk(opts), hit = g.closest(g.P([lon, lat]), maxM, function (e) { return !ok(e.kind); });
    if (!hit) return null;
    var e = g.edges[hit.e], c = L.mix(e.pts[hit.si], e.pts[hit.si + 1], hit.t), along = 0;
    for (var i = 1; i <= hit.si; i++) along += L.hav(e.pts[i - 1], e.pts[i]);
    along += L.hav(e.pts[hit.si], c);
    return { e: hit.e, si: hit.si, t: hit.t, c: c, d: hit.d, along: along };
  }
  function oriented(e, from) { return e.a === from ? e.pts : e.pts.slice().reverse(); }
  /* Abschnitt um einen Treffer: weiter über Knoten, an denen nur dieser Weg weitergeht, bis zur nächsten Verzweigung, zu einem Ende oder
   * dorthin, wo die Kategorie wechselt. { pts, km, kind, at (km bis zum Treffer) } */
  function section(g, hit, opts) {
    var ok = kindOk(opts), E = g.edges, e0 = E[hit.e], kind = e0.kind, used = {};
    used[hit.e] = true;
    function walk(n, from) {
      var out = [];
      for (var guard = 0; guard < 20000; guard++) {
        var ways = g.adj[n].filter(function (r) { return ok(E[r.e].kind); });
        if (ways.length !== 2) break;
        var next = ways[0].e === from ? ways[1] : ways[1].e === from ? ways[0] : null;
        if (!next || used[next.e] || E[next.e].kind !== kind) break;
        used[next.e] = true; out.push({ e: next.e, from: n }); from = next.e; n = next.to;
      }
      return out;
    }
    var back = walk(e0.a, hit.e), fwd = walk(e0.b, hit.e), pts = [], at = 0;
    function add(list) { if (pts.length) list = list.slice(1); Array.prototype.push.apply(pts, list); }
    for (var i = back.length - 1; i >= 0; i--) { var eb = E[back[i].e]; add(oriented(eb, eb.a === back[i].from ? eb.b : eb.a)); at += eb.km; }
    add(e0.pts); at += hit.along;
    fwd.forEach(function (s) { add(oriented(E[s.e], s.from)); });
    return { pts: pts, km: lengthKm(pts), kind: kind, at: at };
  }
  /* Der ganze Weg um einen Treffer, so wie man ihm im Gelände folgt: wo nur er weitergeht, auch um eine Ecke; an einer Verzweigung
   * geradeaus, wenn das nächste Stück höchstens TURN_MAX Grad von der Richtung davor abweicht und die beiden Stücke einander die geradeste
   * Fortsetzung sind (sonst gehört das Stück zu einem Weg, der dort durchläuft, und dieser Weg endet). Die Richtung zählt auf den ersten
   * DIR_M Metern nach dem Knoten, damit kleine Knicke an der Verzweigung nicht zählen. Schluss ist an einem Ende, wo die Kategorie
   * wechselt oder nach TRAIL_KM. { pts, km, kind, at, ends: [Knoten am Anfang, am Ende], parts: [{ km, mid }] je Stück, cut } */
  var TURN_MAX = 60, DIR_M = 40, TRAIL_KM = 60;
  function heading(g, pts) {          // Einheitsvektor (Meter) vom ersten Punkt einer Linie bis DIR_M Meter weiter
    var a = g.P(pts[0]), prev = a, end = a, acc = 0;
    for (var i = 1; i < pts.length; i++) {
      var q = g.P(pts[i]), d = Math.hypot(q[0] - prev[0], q[1] - prev[1]);
      if (acc + d >= DIR_M && d > 0) { var t = (DIR_M - acc) / d; end = [prev[0] + (q[0] - prev[0]) * t, prev[1] + (q[1] - prev[1]) * t]; break; }
      acc += d; prev = q; end = q;
    }
    var vx = end[0] - a[0], vy = end[1] - a[1], l = Math.hypot(vx, vy);
    return l > 0 ? [vx / l, vy / l] : null;
  }
  function trail(g, hit, opts) {
    opts = opts || {};
    var ok = kindOk(opts), E = g.edges, e0 = E[hit.e], kind = e0.kind, used = {}, km = e0.km, maxKm = opts.maxKm || TRAIL_KM, cut = false, dirs = {};
    used[hit.e] = true;
    function away(ei, n) { var k = ei + '@' + n; if (!(k in dirs)) dirs[k] = heading(g, oriented(E[ei], n)); return dirs[k]; }
    function bend(n, i, j) {          // Abweichung von geradeaus zwischen zwei Stücken am Knoten n, in Grad (0: gerade durch)
      var u = away(i, n), v = away(j, n);
      if (!u || !v) return 180;
      return 180 - Math.acos(Math.max(-1, Math.min(1, u[0] * v[0] + u[1] * v[1]))) / RAD;
    }
    function best(n, i, ways) {
      var b = null, bd = Infinity;
      ways.forEach(function (r) { if (r.e === i) return; var d = bend(n, i, r.e); if (d < bd) { bd = d; b = r; } });
      return b ? { r: b, d: bd } : null;
    }
    function walk(n, from) {
      var out = [];
      for (var guard = 0; guard < 20000; guard++) {
        var ways = g.adj[n].filter(function (r) { return ok(E[r.e].kind); }), next = null;
        if (ways.length === 2) next = ways[0].e === from ? ways[1] : ways[0];
        else if (ways.length > 2) {
          var b = best(n, from, ways), back = b && b.d <= TURN_MAX ? best(n, b.r.e, ways) : null;
          if (back && back.r.e === from) next = b.r;
        }
        if (!next || next.e === from || used[next.e] || E[next.e].kind !== kind) break;
        if (km + E[next.e].km > maxKm) { cut = true; break; }
        used[next.e] = true; km += E[next.e].km; out.push({ e: next.e, from: n }); from = next.e; n = next.to;
      }
      return { steps: out, end: n };
    }
    var back = walk(e0.a, hit.e), fwd = walk(e0.b, hit.e), pts = [], parts = [], at = 0;
    function add(list) { parts.push({ km: lengthKm(list), mid: middle(list) }); if (pts.length) list = list.slice(1); Array.prototype.push.apply(pts, list); }
    for (var i = back.steps.length - 1; i >= 0; i--) { var eb = E[back.steps[i].e]; add(oriented(eb, eb.a === back.steps[i].from ? eb.b : eb.a)); at += eb.km; }
    add(e0.pts); at += hit.along;
    fwd.steps.forEach(function (s) { add(oriented(E[s.e], s.from)); });
    return { pts: pts, km: lengthKm(pts), kind: kind, at: at, ends: [back.end, fwd.end], parts: parts, cut: cut };
  }
  /* Enden des Wegs, die an einer Kachelgrenze der Stufe z aufhören, ohne dass es dort weitergeht: hinter der Grenze fehlt vielleicht nur
   * die Kachel. Gibt die Kacheln [x, y], die an diese Enden stossen (zwei, an einer Ecke vier). */
  function openEnds(g, sec, z, opts) {
    var ok = kindOk(opts), n = Math.pow(2, z), out = [];
    sec.ends.forEach(function (ni) {
      if (g.adj[ni].filter(function (r) { return ok(g.edges[r.e].kind); }).length > 1) return;          // dort geht es anders weiter
      var c = g.nodes[ni].c, fx = L.mercX(c[0]) * n, fy = L.mercY(c[1]) * n, x = Math.round(fx), y = Math.round(fy);
      var onX = Math.abs(fx - x) < 1e-6, onY = Math.abs(fy - y) < 1e-6;
      if (!onX && !onY) return;
      (onX ? [x - 1, x] : [Math.floor(fx)]).forEach(function (tx) { (onY ? [y - 1, y] : [Math.floor(fy)]).forEach(function (ty) { out.push([tx, ty]); }); });
    });
    return out;
  }
  /* Kürzester Weg von Treffer A nach Treffer B (Dijkstra), nur über Wege der erlaubten Kategorien.
   * { pts, km, parts: [{ kind, km }] } oder null */
  function route(g, A, B, opts) {
    var ok = kindOk(opts), E = g.edges, N = g.nodes.length, S = N, T = N + 1;
    var ea = E[A.e], eb = E[B.e];
    if (!ok(ea.kind) || !ok(eb.kind)) return null;
    var dist = [], prev = [], via = [], done = [], heap = [];
    for (var i = 0; i < N + 2; i++) { dist.push(Infinity); prev.push(-1); via.push(-1); done.push(false); }
    function push(n, d) {
      heap.push([d, n]); var k = heap.length - 1;
      while (k > 0) { var p = (k - 1) >> 1; if (heap[p][0] <= heap[k][0]) break; var t = heap[p]; heap[p] = heap[k]; heap[k] = t; k = p; }
    }
    function pop() {
      var top = heap[0], last = heap.pop();
      if (heap.length) {
        heap[0] = last; var k = 0;
        for (;;) {
          var l = 2 * k + 1, r = l + 1, m = k;
          if (l < heap.length && heap[l][0] < heap[m][0]) m = l;
          if (r < heap.length && heap[r][0] < heap[m][0]) m = r;
          if (m === k) break;
          var t = heap[m]; heap[m] = heap[k]; heap[k] = t; k = m;
        }
      }
      return top;
    }
    function relax(n, d, from, edge) { if (d < dist[n]) { dist[n] = d; prev[n] = from; via[n] = edge; push(n, d); } }
    dist[S] = 0; push(S, 0);
    while (heap.length) {
      var it = pop(), u = it[1];
      if (done[u] || it[0] > dist[u]) continue;
      done[u] = true;
      if (u === T) break;
      if (u === S) { relax(ea.a, A.along, S, -2); relax(ea.b, ea.km - A.along, S, -3); continue; }
      if (u === eb.a) relax(T, dist[u] + B.along, u, -4);
      if (u === eb.b) relax(T, dist[u] + eb.km - B.along, u, -5);
      g.adj[u].forEach(function (r) { if (ok(E[r.e].kind)) relax(r.to, dist[u] + E[r.e].km, u, r.e); });
    }
    var direct = A.e === B.e ? Math.abs(B.along - A.along) : Infinity;
    if (direct === Infinity && dist[T] === Infinity) return null;
    var pts, parts;
    if (direct <= dist[T]) {
      var mid = A.along <= B.along ? ea.pts.slice(A.si + 1, B.si + 1) : ea.pts.slice(B.si + 1, A.si + 1).reverse();
      pts = [A.c].concat(mid, [B.c]); parts = [{ kind: ea.kind, km: direct }];
    } else {
      var chain = [], n = T;
      while (n !== S && n >= 0) { chain.push({ n: n, via: via[n], from: prev[n] }); n = prev[n]; }
      chain.reverse();
      pts = []; parts = [];
      var add = function (list, kind) {
        var km = lengthKm(list);
        if (pts.length) list = list.slice(1);
        Array.prototype.push.apply(pts, list);
        var last = parts[parts.length - 1];
        if (last && last.kind === kind) last.km += km; else parts.push({ kind: kind, km: km });
      };
      chain.forEach(function (s) {
        if (s.via === -2) add([A.c].concat(ea.pts.slice(0, A.si + 1).reverse()), ea.kind);          // von A zum Anfang der Kante
        else if (s.via === -3) add([A.c].concat(ea.pts.slice(A.si + 1)), ea.kind);                  // von A zum Ende der Kante
        else if (s.via === -4) add(eb.pts.slice(0, B.si + 1).concat([B.c]), eb.kind);               // vom Anfang der Kante zu B
        else if (s.via === -5) add(eb.pts.slice(B.si + 1).reverse().concat([B.c]), eb.kind);        // vom Ende der Kante zu B
        else add(oriented(E[s.via], s.from), E[s.via].kind);
      });
    }
    return { pts: pts, km: lengthKm(pts), parts: parts.filter(function (q) { return q.km >= 0.005; }) };
  }

  /* ---------- Höhenmeter und Wanderzeit ---------- */
  function resample(pts, step) {          // Punkte alle step km entlang der Linie
    var out = [pts[0]], dist = [0], acc = 0, next = step;
    for (var i = 1; i < pts.length; i++) {
      var a = pts[i - 1], b = pts[i], s = L.hav(a, b);
      while (s > 0 && acc + s >= next) { out.push(L.mix(a, b, (next - acc) / s)); dist.push(next); next += step; }
      acc += s;
    }
    if (acc - dist[dist.length - 1] > 1e-6) { out.push(pts[pts.length - 1]); dist.push(acc); }
    return { pts: out, dist: dist, km: acc };
  }
  /* Auf- und Abstieg mit einer Schwelle: kleine Wellen des Geländemodells zählen nicht */
  function climb(h, H) {
    var up = 0, down = 0, ref = h[0];
    for (var i = 1; i < h.length; i++) {
      var d = h[i] - ref;
      if (d >= H) { up += d; ref = h[i]; } else if (d <= -H) { down -= d; ref = h[i]; }
    }
    return { up: up, down: down };
  }
  /* Wanderzeit nach DIN 33466: 4 km/h in der Ebene, 300 Höhenmeter pro Stunde bergauf, 500 bergab; die kleinere der beiden Zeiten
   * zählt halb dazu */
  function walkHours(km, up, down) {
    var h = km / 4, v = up / 300 + down / 500;
    return Math.max(h, v) + Math.min(h, v) / 2;
  }
  function measure(dist, elev) {
    var n = dist.length, h = [], known = [];
    for (var i = 0; i < n; i++) { var v = elev && elev[i]; h.push(v === null || v === undefined || !isFinite(v) ? null : +v); if (h[i] !== null) known.push(i); }
    var km = n ? dist[n - 1] : 0;
    if (!known.length) return { km: km, up: null, down: null, max: null, min: null, start: null, end: null, hours: km / 4, back: km / 4, profile: null, complete: 0 };
    for (var j = 0; j < n; j++) {          // Lücken auffüllen
      if (h[j] !== null) continue;
      var lo = -1, hi = -1;
      for (var a = j - 1; a >= 0; a--) if (h[a] !== null) { lo = a; break; }
      for (var b = j + 1; b < n; b++) if (elev[b] !== null && elev[b] !== undefined && isFinite(elev[b])) { hi = b; break; }
      h[j] = lo < 0 ? +elev[hi] : hi < 0 ? h[lo] : h[lo] + (elev[hi] - h[lo]) * (dist[j] - dist[lo]) / ((dist[hi] - dist[lo]) || 1);
    }
    var s = h.map(function (v, k) { return k === 0 || k === n - 1 ? v : (h[k - 1] + v + h[k + 1]) / 3; });
    var c = climb(s, 3), max = -Infinity, min = Infinity;
    s.forEach(function (v) { if (v > max) max = v; if (v < min) min = v; });
    var up = Math.round(c.up), down = Math.round(c.down);
    return { km: km, up: up, down: down, max: Math.round(max), min: Math.round(min), start: Math.round(s[0]), end: Math.round(s[n - 1]),
      hours: walkHours(km, up, down), back: walkHours(km, down, up), profile: { dist: dist, elev: s }, complete: known.length / n };
  }
  /* Dieselbe Messung in der Gegenrichtung */
  function reverseMeasure(m) {
    if (!m) return m;
    var r = Object.assign({}, m, { up: m.down, down: m.up, start: m.end, end: m.start, hours: m.back, back: m.hours });
    if (m.profile) r.profile = { dist: m.profile.dist.map(function (d) { return m.km - d; }).reverse(), elev: m.profile.elev.slice().reverse() };
    return r;
  }
  function hoursText(h) {          // auf 5 Minuten, wie auf den Wegweisern
    if (h === null || h === undefined || !isFinite(h)) return '';
    var m = Math.max(5, Math.round(h * 12) * 5);
    return m < 60 ? m + ' min' : Math.floor(m / 60) + ' h' + (m % 60 ? ' ' + (m % 60) + ' min' : '');
  }
  function kmText(km) { return km < 1 ? L.int(Math.round(km * 100) * 10) + ' m' : L.dec(km, km < 10 ? 1 : 0) + ' km'; }

  /* ---------- Was es zu einem Abschnitt sonst zu wissen gibt: Namen, Sperrungen, Saison, Gefahren, Fotos ----------
   * Hier nur das Rechnen und Lesen der Antworten; die Abfragen selbst stehen weiter unten bei der Anzeige. */
  /* Abstand eines Punktes von einer Linie in Metern (eben gerechnet: genau genug über einige Kilometer) */
  function distToLine(p, pts) {
    if (!pts || !pts.length) return Infinity;
    if (pts.length === 1) return L.hav(p, pts[0]) * 1000;
    var kx = 111320 * Math.cos(p[1] * RAD), ky = 110540, best = Infinity;
    for (var i = 1; i < pts.length; i++) {
      var ax = (pts[i - 1][0] - p[0]) * kx, ay = (pts[i - 1][1] - p[1]) * ky, dx = (pts[i][0] - pts[i - 1][0]) * kx, dy = (pts[i][1] - pts[i - 1][1]) * ky;
      var l2 = dx * dx + dy * dy, t = l2 ? Math.max(0, Math.min(1, -(ax * dx + ay * dy) / l2)) : 0, x = ax + dx * t, y = ay + dy * t, d = Math.sqrt(x * x + y * y);
      if (d < best) best = d;
    }
    return best;
  }
  /* Eine Linie auf höchstens n Punkte ausdünnen; Anfang und Ende bleiben */
  function thin(pts, n) {
    if (pts.length <= n) return pts.slice();
    var out = [], k = (pts.length - 1) / (n - 1);
    for (var i = 0; i < n; i++) out.push(pts[Math.round(i * k)]);
    return out;
  }
  /* Das Stück einer Linie zwischen zwei Entfernungen vom Anfang (km) */
  function sliceLine(pts, a, b) {
    var out = [], d = 0;
    for (var i = 1; i < pts.length; i++) {
      var s = L.hav(pts[i - 1], pts[i]), e = d + s;
      if (s > 0 && e >= a && d <= b) {
        if (!out.length) out.push(d >= a ? pts[i - 1] : L.mix(pts[i - 1], pts[i], (a - d) / s));
        out.push(e <= b ? pts[i] : L.mix(pts[i - 1], pts[i], (b - d) / s));
      }
      d = e;
    }
    return out;
  }
  /* Eine Linie an beiden Enden kürzen: was an einer Verzweigung zum Nachbarweg gehört, soll bei einer Abfrage entlang der Linie nicht
   * mitzählen. Ein sehr kurzer Abschnitt schrumpft auf seine Mitte. */
  function trimLine(pts, cutKm) {
    var len = lengthKm(pts);
    if (len <= cutKm * 3) { var m = middle(pts); return [m, m]; }
    var out = sliceLine(pts, cutKm, len - cutKm);
    return out.length > 1 ? out : [middle(pts), middle(pts)];
  }

  /* Wann ein Weg auf einer Höhe in der Regel schneefrei ist. Eine grobe Faustregel für die Schweizer Alpen, kein Messwert: je nach Winter,
   * Hanglage und Wetter verschiebt sich das um Wochen. Auf rund 2700 m beginnt der Schnee im Mittel erst im Juni zu schmelzen (SRF Meteo,
   * Weissfluhjoch). Je Zeile: bis zu dieser Höhe, von und bis (Monat, mit Bruchteil), Text. */
  var SEASONS = [
    [1000, 1, 13, 'in der Regel das ganze Jahr begehbar, im Winter zeitweise mit Schnee und Eis'],
    [1500, 4, 11.5, 'meist von April bis Mitte November schneefrei'],
    [2000, 5.6, 10.9, 'meist von Ende Mai bis Ende Oktober schneefrei'],
    [2500, 6.6, 10.4, 'meist von Ende Juni bis Anfang Oktober schneefrei'],
    [3000, 7.2, 9.7, 'meist von Juli bis September schneefrei, Altschneefelder bleiben oft liegen'],
    [Infinity, 0, 0, 'hochalpin: auch im Hochsommer ist mit Schnee und Eis zu rechnen']
  ];
  var MONTHS = ['Januar', 'Februar', 'März', 'April', 'Mai', 'Juni', 'Juli', 'August', 'September', 'Oktober', 'November', 'Dezember'];
  /* { text, open, always, month }: open sagt, ob der Tag in dieser Zeit liegt; always: unter 1000 m gilt die Regel das ganze Jahr */
  function season(maxElev, when) {
    if (maxElev === null || maxElev === undefined || !isFinite(maxElev)) return null;
    var row = SEASONS.filter(function (r) { return maxElev < r[0]; })[0], d = new Date(when === undefined ? Date.now() : when), m = d.getMonth() + 1 + (d.getDate() - 1) / 31;
    return { text: row[3], open: m >= row[1] && m < row[2], always: row[1] === 1 && row[2] === 13, month: MONTHS[d.getMonth()] };
  }
  /* Schneehöhe als Text: 0.42 m -> «rund 40 cm» */
  function snowText(m) {
    if (m === null || m === undefined || !isFinite(m) || m < 0) return '';
    var cm = m * 100;
    if (cm < 2) return 'kein Schnee';
    return 'rund ' + (cm < 10 ? Math.round(cm) : cm < 100 ? Math.round(cm / 5) * 5 : Math.round(cm / 10) * 10) + ' cm Schnee';
  }

  /* Was die Kategorie eines Wegs verlangt und womit zu rechnen ist (Signalisation der Wanderwege, Norm SN 640 829a) */
  var DEMANDS = {
    hiking: 'Keine besonderen Anforderungen. Feste Schuhe mit griffiger Sohle sind empfohlen.',
    mountain_hiking: 'Überwiegend steil, schmal und teilweise exponiert. Verlangt Trittsicherheit, Schwindelfreiheit und gute Verfassung. Zu rechnen ist mit Steinschlag, Rutsch- und Absturzgefahr und Wetterumsturz.',
    alpine_hiking: 'Führt teilweise über Schneefelder, Gletscher oder Geröll und durch Fels mit kurzen Kletterstellen, zum Teil weglos. Verlangt sehr gute Verfassung und sehr gute Kenntnis der Gefahren im Gebirge; Kompass, Seil und Pickel können nötig sein.'
  };

  /* Wanderland Schweiz: Antwort von geo.admin.ch in { id, title, nr } je Route, ohne Doppelte, nach Nummer geordnet */
  function routesOf(results) {
    var out = [], seen = {};
    (results || []).forEach(function (r) {
      var a = r.attributes || {}, title = String(a.chmobil_title || a.label || '').replace(/\s+/g, ' ').trim();
      var id = r.featureId !== undefined && r.featureId !== null ? String(r.featureId) : (r.id !== undefined && r.id !== null ? String(r.id) : '');
      if (!title || !id || seen[id]) return;
      seen[id] = true;
      out.push({ id: id, title: title, nr: a.chmobil_route_number === undefined || a.chmobil_route_number === null ? '' : String(a.chmobil_route_number) });
    });
    out.sort(function (a, b) { return (+a.nr || 9999) - (+b.nr || 9999) || a.id.localeCompare(b.id, 'de', { numeric: true }); });
    return out;
  }
  /* Sperrungen und Umleitungen der Wanderwege: Antwort von geo.admin.ch in { type, title, when, reason, text, by, url, closed } je Meldung.
   * Sperrungen stehen vor Umleitungen. */
  function tidyText(v, max) {
    // Absätze und Zeilenumbrüche werden zu Leerzeichen, Auszeichnungen im Satz fallen ersatzlos weg
    var t = String(v === undefined || v === null ? '' : v).replace(/<\/?(p|br|div|li|ul|ol|h\d|tr|td|th)\b[^>]*>/gi, ' ').replace(/<[^>]*>/g, '')
      .replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&').replace(/\s+/g, ' ').trim();
    return max && t.length > max ? t.slice(0, max - 1).replace(/\s+\S*$/, '') + ' …' : t;
  }
  function closuresOf(results) {
    var out = [], seen = {};
    (results || []).forEach(function (r) {
      var a = r.attributes || {}, type = tidyText(a.sperrungen_type_de || a.sperrungen_type || '', 40), title = tidyText(a.title_de || a.title || a.label || '', 140);
      var when = tidyText(a.duration_de || a.duration || '', 90), key = type + '|' + title + '|' + when;
      if ((!type && !title) || seen[key]) return;
      seen[key] = true;
      var url = String(a.url1_link_de || a.url1_link || '').trim();
      out.push({ type: type || 'Meldung', title: title, when: when, reason: tidyText(a.reason_de || a.reason || '', 120), text: tidyText(a.abstract_de || a.abstract || '', 260),
        by: tidyText(a.content_provider_de || a.content_provider || '', 80), url: /^https:\/\//i.test(url) ? url : '', closed: /sperr/i.test(type) });
    });
    out.sort(function (a, b) { return (b.closed ? 1 : 0) - (a.closed ? 1 : 0); });
    return out;
  }

  /* OpenStreetMap: was die Mitwirkenden zu den Wegen eines Abschnitts eingetragen haben. elements: Antwort von Overpass (Wege mit Verlauf,
   * Wanderrouten), pts: der Abschnitt. Nur Wege, die dem Abschnitt folgen, zählen (nicht solche, die ihn kreuzen).
   * Ergebnis: { name, sac: [tief, hoch] (Stufen 1 bis 6), sacText, marks: [...] (Sicherungen, Leitern, …), hazards: [...], seasonal, closed, routes: [...] } */
  var SAC_OSM = ['hiking', 'mountain_hiking', 'demanding_mountain_hiking', 'alpine_hiking', 'demanding_alpine_hiking', 'difficult_alpine_hiking'];
  var SAC_NAME = ['Wandern', 'Bergwandern', 'anspruchsvolles Bergwandern', 'Alpinwandern', 'anspruchsvolles Alpinwandern', 'schwieriges Alpinwandern'];
  var VISIBILITY = { intermediate: 'Wegspur stellenweise undeutlich', bad: 'Wegspur schlecht sichtbar', horrible: 'Wegspur kaum sichtbar', no: 'ohne Wegspur' };
  var VIS_RANK = { intermediate: 1, bad: 2, horrible: 3, no: 4 };
  var HAZARDS = { falling_rocks: 'Steinschlag', rockfall: 'Steinschlag', rock_slide: 'Steinschlag', landslide: 'Rutschgebiet', avalanche: 'Lawinenzug', flooding: 'Überflutung möglich',
    flash_flood: 'Sturzflut möglich', slippery: 'rutschig', ice: 'Eis', erosion: 'abgerutschter Weg', cliff: 'Absturzgefahr', unstable_cliff: 'Absturzgefahr', shooting_range: 'Schiessplatz' };
  function yes(v) { return v === 'yes' || v === 'true' || v === '1'; }
  function osmFacts(elements, pts) {
    var out = { name: '', sac: null, sacText: '', marks: [], hazards: [], seasonal: '', closed: '', routes: [], posts: [] }, names = {}, vis = 0, visKey = '', seenRoute = {};
    var add = function (list, v) { if (v && list.indexOf(v) < 0) list.push(v); };
    (elements || []).forEach(function (e) {
      var t = e && e.tags; if (!t) return;
      if (e.type === 'relation') {
        var rn = tidyText(t.name || (t.from && t.to ? t.from + ' – ' + t.to : ''), 90);
        if (!/^(hiking|foot)$/.test(t.route || '') || !rn || seenRoute[rn.toLowerCase()]) return;
        seenRoute[rn.toLowerCase()] = true;
        out.routes.push({ name: rn, ref: tidyText(t.ref || '', 12), net: { iwn: 'international', nwn: 'national', rwn: 'regional', lwn: 'lokal' }[t.network] || '' });
        return;
      }
      if (e.type === 'node' && t.information === 'guidepost' && t.name && isFinite(e.lon) && isFinite(e.lat)) {          // Wegweiser mit dem Namen seines Standorts
        var pn = tidyText(t.name, 50);
        if (pn && !out.posts.some(function (q) { return q.name === pn && L.hav([q.lon, q.lat], [e.lon, e.lat]) < 0.05; })) out.posts.push({ name: pn, lon: +e.lon, lat: +e.lat });
        return;
      }
      if (e.type !== 'way' || !Array.isArray(e.geometry) || e.geometry.length < 2 || !t.highway) return;
      var g = e.geometry.filter(function (q) { return q && isFinite(q.lon) && isFinite(q.lat); }), near = 0;
      g.forEach(function (q) { if (distToLine([q.lon, q.lat], pts) <= 18) near++; });
      if (!g.length || near / g.length < 0.6) return;                       // kreuzt nur oder läuft daneben
      if (t.name) names[tidyText(t.name, 80)] = (names[tidyText(t.name, 80)] || 0) + lengthKm(g.map(function (q) { return [q.lon, q.lat]; }));
      var s = SAC_OSM.indexOf(t.sac_scale);
      if (s >= 0) out.sac = out.sac ? [Math.min(out.sac[0], s + 1), Math.max(out.sac[1], s + 1)] : [s + 1, s + 1];
      if (VIS_RANK[t.trail_visibility] > vis) { vis = VIS_RANK[t.trail_visibility]; visKey = t.trail_visibility; }
      if (yes(t.assisted_trail)) add(out.marks, 'Sicherungen (Ketten, Tritte)');
      if (yes(t.safety_rope)) add(out.marks, 'Sicherungsseil');
      if (yes(t.ladder)) add(out.marks, 'Leiter');
      if (yes(t.rungs)) add(out.marks, 'Eisenbügel');
      if (t.via_ferrata_scale !== undefined) add(out.marks, 'Klettersteig-Stelle');
      if (t.ford && t.ford !== 'no') add(out.marks, 'Furt (Bach ohne Brücke)');
      if (t['bridge:structure'] === 'simple-suspension') add(out.marks, 'Hängebrücke');
      if (t.surface === 'scree') add(out.marks, 'Geröll');
      String(t.hazard || '').split(';').forEach(function (h) { add(out.hazards, HAZARDS[h.trim()]); });
      var cond = t['foot:conditional'] || t['access:conditional'] || '';
      if (cond) out.seasonal = out.seasonal || tidyText(String(cond).replace(/^\s*no\s*@\s*\(?/i, 'gesperrt ').replace(/\)\s*$/, ''), 70);
      else if (t.seasonal && t.seasonal !== 'no') out.seasonal = out.seasonal || ({ summer: 'nur im Sommer', winter: 'nur im Winter', spring: 'nur im Frühling', autumn: 'nur im Herbst' }[t.seasonal] || 'nur zeitweise im Jahr');
      if (t.foot === 'no' || (t.access === 'no' && t.foot !== 'yes' && t.foot !== 'designated')) out.closed = 'für Fussgänger gesperrt';
    });
    var best = '', len = 0;
    Object.keys(names).forEach(function (n) { if (names[n] > len) { len = names[n]; best = n; } });
    out.name = best;
    if (visKey) out.marks.push(VISIBILITY[visKey]);
    if (out.sac) out.sacText = out.sac[0] === out.sac[1] ? 'T' + out.sac[0] + ', ' + SAC_NAME[out.sac[0] - 1] : 'T' + out.sac[0] + ' bis T' + out.sac[1];
    return out;
  }

  /* «Bort – Waldspitz»: die Namen der Wegweiser an den beiden Enden eines Abschnitts (bis maxKm daneben). Ein Abschnitt reicht von
   * Verzweigung zu Verzweigung, und dort steht in der Schweiz fast immer ein Wegweiser mit dem Namen des Orts. null: nicht an beiden Enden */
  function signEnds(posts, pts, maxKm) {
    if (!posts || !posts.length || !pts || pts.length < 2) return null;
    var near = function (p) { var best = null, d0 = maxKm || 0.22; posts.forEach(function (q) { var d = L.hav(p, [q.lon, q.lat]); if (d < d0) { d0 = d; best = q.name; } }); return best; };
    var a = near(pts[0]), b = near(pts[pts.length - 1]);
    return a && b && a !== b ? [a, b] : null;
  }

  /* Fotos aus Wikimedia Commons: pages aus der Antwort der Schnittstelle (Bilder mit Aufnahmeort), pts der Abschnitt. Es zählen Fotos (JPEG),
   * die höchstens maxM vom Weg entfernt aufgenommen sind; die nächsten zuerst, höchstens n. Je Foto { title, thumb, page, by, license, m }. */
  function photosOf(pages, pts, maxM, n) {
    var out = [];
    Object.keys(pages || {}).forEach(function (k) {
      var pg = pages[k], ii = pg && pg.imageinfo && pg.imageinfo[0], co = pg && pg.coordinates && pg.coordinates[0];
      if (!ii || !co || !isFinite(co.lat) || !isFinite(co.lon) || !/^https:\/\/upload\.wikimedia\.org\//.test(ii.thumburl || '') || !/^https:\/\/commons\.wikimedia\.org\//.test(ii.descriptionurl || '')) return;
      if (ii.mime && ii.mime !== 'image/jpeg') return;                      // Karten, Pläne und Zeichnungen sind meist PNG oder SVG
      if (ii.thumbwidth && ii.thumbheight && ii.thumbwidth < ii.thumbheight * 0.6) return;      // sehr schmale Hochformate
      var d = distToLine([co.lon, co.lat], pts); if (d > maxM) return;
      var x = ii.extmetadata || {}, by = tidyText(x.Artist && x.Artist.value, 40), lic = tidyText(x.LicenseShortName && x.LicenseShortName.value, 24);
      out.push({ title: tidyText(String(pg.title || '').replace(/^File:/, '').replace(/\.[a-z]{3,4}$/i, '').replace(/_/g, ' '), 80), thumb: ii.thumburl, page: ii.descriptionurl,
        by: by, license: lic, m: Math.round(d), w: ii.thumbwidth || 0, h: ii.thumbheight || 0 });
    });
    out.sort(function (a, b) { return a.m - b.m; });
    return out.slice(0, n || 4);
  }

  var api = { QUERY: QUERY, KINDS: KINDS, normalize: normalize, scaleOf: scaleOf, lengthKm: lengthKm, lineLength: lineLength, bboxOf: bboxOf,
    distToLine: distToLine, thin: thin, sliceLine: sliceLine, trimLine: trimLine, season: season, snowText: snowText, DEMANDS: DEMANDS,
    routesOf: routesOf, closuresOf: closuresOf, osmFacts: osmFacts, signEnds: signEnds, photosOf: photosOf,
    decodeMvt: decodeMvt, geomLines: geomLines, tileLines: tileLines, clipToTile: clipToTile, tilesFor: tilesFor,
    graph: graph, nearest: nearest, section: section, trail: trail, openEnds: openEnds, route: route,
    resample: resample, climb: climb, walkHours: walkHours, measure: measure, reverseMeasure: reverseMeasure, hoursText: hoursText, kmText: kmText };
  if (!root.document) return api;

  /* ================= Anzeige im Browser ================= */
  var $ = L.$, el = L.el, store = L.store;
  var ENDPOINTS = ['https://overpass-api.de/api/interpreter', 'https://overpass.private.coffee/api/interpreter', 'https://overpass.kumi.systems/api/interpreter'];
  var HIKE_WMTS = 'https://wmts.geo.admin.ch/1.0.0/ch.swisstopo.swisstlm3d-wanderwege/default/current/3857/{z}/{x}/{y}.png';
  var HIKE_WMS = 'https://wms.geo.admin.ch/?SERVICE=WMS&VERSION=1.3.0&REQUEST=GetMap&FORMAT=image%2Fpng&TRANSPARENT=true&LAYERS=ch.swisstopo.swisstlm3d-wanderwege&STYLES=&CRS=EPSG%3A3857&WIDTH=256&HEIGHT=256&BBOX={bbox-epsg-3857}';
  var VT_URL = [0, 1, 2, 3, 4].map(function (i) { return 'https://vectortiles' + i + '.geo.admin.ch/tiles/ch.swisstopo.base.vt/v1.0.0/'; });
  var FIND = 'https://api3.geo.admin.ch/rest/services/ech/MapServer/find?layer=ch.astra.wanderland&searchField=chmobil_title&returnGeometry=false&contains=true&searchText=';
  var FEATURE = 'https://api3.geo.admin.ch/rest/services/ech/MapServer/ch.astra.wanderland/';
  var REG = 'KlokanTech Noto Sans Regular', BOLD = 'KlokanTech Noto Sans Bold', WALK = '#0E7C86';
  var KEEP_MS = 7 * 24 * 3600000, VERSION = 1, VT_FROM = 10, RASTER_FROM = 9, FERRATA_FROM = 7.5, PLAN_MAX_TILES = 30, NAME_FROM = 12.5, KIND_LBL_FROM = 13.5, FERRATA_LBL_FROM = 9.5;
  var EMPTY = { type: 'FeatureCollection', features: [] };
  var saved = store.get('trails', {}) || {};
  // zu Fuss sind Wanderwege und Klettersteige an, bis man sie ausschaltet; in der Luft zeigt die Karte sie ohnehin nicht
  var prefs = { hike: saved.hike !== false, ferrata: saved.ferrata !== false, kinds: {} };
  KINDS.forEach(function (k) { prefs.kinds[k.id] = !(saved.kinds && saved.kinds[k.id] === false); });
  var app = null, map = null, ui = {}, list = [], byId = {}, state = 'idle', error = '', loadedAt = 0, failedAt = 0, loading = null;
  var hike = { errors: 0, ok: false, wms: false, bound: false }, route0 = null, routeBusy = false, hinted = false, hintSeen = false;
  var sel = null, selSeq = 0;
  var planSaved = store.get('hike-plan', {}) || {};
  var plan = { a: planSaved.a || null, b: planSaved.b || null, res: null, busy: false, err: '', seq: 0 };

  function savePrefs() { store.set('trails', prefs); }
  function usable() { return !!app && !app.artifact; }
  function foot() { return !app || !app.mode || app.mode() === 'fuss'; }
  function toFoot() { if (app && app.mode && app.mode() !== 'fuss' && app.setMode) app.setMode('fuss'); }
  function before() { return map.getLayer('route-glow') ? 'route-glow' : undefined; }          // unter den Routenlinien, im Stapel der Ebenen auf dem Gelände
  function symbolsUnder() { return ['lake-labels', 'places'].filter(function (l) { return map.getLayer(l); })[0]; }
  function kindsOn() { return KINDS.filter(function (k) { return prefs.kinds[k.id]; }).map(function (k) { return k.id; }); }
  function vtFailed() { var s = app.vtState ? app.vtState() : null; return !s || s.failed; }
  function raster() { return prefs.hike && vtFailed(); }          // nur das Kartenbild, wenn die Vektordaten fehlen

  /* ---------- Wanderwege aus den Vektordaten ---------- */
  function vtFilter(ids) {
    return ['all', ['match', ['geometry-type'], ['LineString', 'MultiLineString'], true, false], ['in', ['get', 'sac_scale'], ['literal', ids]]];
  }
  function widths(a, b, c) { return ['interpolate', ['linear'], ['zoom'], 10, a, 13, b, 16, c]; }
  function addVt() {
    if (map.getLayer('trails-vt-casing')) return true;
    var src = app.swisstopoVt ? app.swisstopoVt() : null;
    if (!src) return false;
    var base = { type: 'line', source: src, 'source-layer': 'transportation', minzoom: VT_FROM };
    var under = map.getLayer('trails-plan-casing') ? 'trails-plan-casing' : before();          // unter der geplanten Wanderung
    var fade = ['interpolate', ['linear'], ['zoom'], VT_FROM, 0.55, VT_FROM + 1.5, 1];          // beim Hineinzoomen weich einblenden
    map.addLayer({ id: 'trails-sel-halo', type: 'line', source: 'trails-sel', layout: { 'line-join': 'round', 'line-cap': 'round' },
      paint: { 'line-color': WALK, 'line-opacity': 0.42, 'line-width': widths(10, 15, 22), 'line-blur': 2 } }, under);
    // Schatten unter dem Weg: hebt ihn auf jedem Hintergrund ab (Luftbild, Relief, Landeskarte)
    map.addLayer(Object.assign({}, base, { id: 'trails-vt-shadow', filter: vtFilter(kindsOn()), layout: { 'line-join': 'round', 'line-cap': 'round' },
      paint: { 'line-color': 'rgba(15,23,42,0.28)', 'line-width': widths(4.5, 7.5, 12), 'line-blur': widths(1.5, 2.5, 4), 'line-opacity': fade } }), under);
    // Weg unter der Maus: leuchtet auf, man sieht, was ein Klick trifft
    map.addLayer({ id: 'trails-hover-glow', type: 'line', source: 'trails-hover', layout: { 'line-join': 'round', 'line-cap': 'round' },
      paint: { 'line-color': '#ffffff', 'line-opacity': 0.95, 'line-width': widths(8, 11.5, 17), 'line-blur': 1.2 } }, under);
    // Rand: gelbe Wanderwege mit dunklem Saum, Berg- und Alpinwanderwege weiss eingefasst wie ihre Zeichen (weiss-rot-weiss, weiss-blau-weiss)
    map.addLayer(Object.assign({}, base, { id: 'trails-vt-casing', filter: vtFilter(kindsOn()), layout: { 'line-join': 'round', 'line-cap': 'round' },
      paint: { 'line-color': ['match', ['get', 'sac_scale'], 'hiking', 'rgba(110,72,0,0.66)', 'rgba(255,255,255,0.97)'], 'line-width': widths(3.3, 6, 10), 'line-opacity': fade } }), under);
    KINDS.forEach(function (k) {
      map.addLayer(Object.assign({}, base, { id: k.layer, filter: vtFilter([k.id]),
        layout: { 'line-join': 'round', 'line-cap': k.id === 'alpine_hiking' ? 'butt' : 'round' },
        paint: Object.assign({ 'line-color': k.color, 'line-width': widths(1.8, 3.3, 5.8), 'line-opacity': fade }, k.id === 'alpine_hiking' ? { 'line-dasharray': [2.2, 1.3] } : {}) }), under);
      if (app.extraHit) app.extraHit.push(k.layer);
    });
    addLabels(src);
    return true;
  }
  /* Beschriftung längs der Wege, neben der Linie: der Name, wo swisstopo einen kennt, aus der Nähe sonst die Kategorie in ihrer Farbe.
   * Die Namen haben Vorrang vor den Kategorien, die Ortsnamen vor beiden. Die Schrift steht aufrecht, auch in geneigter Ansicht. */
  var LBL = { 'symbol-placement': 'line', 'text-max-angle': 34, 'text-padding': 4, 'text-offset': [0, -0.95], 'text-letter-spacing': 0.03,
    'text-rotation-alignment': 'map', 'text-pitch-alignment': 'viewport' };
  function kindLabel() { return ['match', ['get', 'sac_scale']].concat(KINDS.reduce(function (a, k) { return a.concat([k.id, k.name]); }, []), ['']); }
  function kindInk() { return ['match', ['get', 'sac_scale']].concat(KINDS.reduce(function (a, k) { return a.concat([k.id, k.ink]); }, []), ['#3b2a14']); }
  function nameFilter() { return ['all', ['match', ['get', 'class'], ['path', 'track', 'trail', 'footway'], true, false], ['has', 'name']]; }
  function addLabels(src) {
    var under = symbolsUnder();
    map.addLayer({ id: 'trails-vt-kind-lbl', type: 'symbol', source: src, 'source-layer': 'transportation', minzoom: KIND_LBL_FROM, filter: vtFilter(kindsOn()),
      layout: Object.assign({}, LBL, { 'symbol-spacing': 460, 'text-field': kindLabel(), 'text-font': [REG], 'text-size': ['interpolate', ['linear'], ['zoom'], KIND_LBL_FROM, 11, 16, 12.5] }),
      paint: { 'text-color': kindInk(), 'text-halo-color': 'rgba(255,255,255,0.95)', 'text-halo-width': 1.6, 'text-halo-blur': 0.3 } }, under);
    map.addLayer({ id: 'trails-vt-name', type: 'symbol', source: src, 'source-layer': 'transportation_name', minzoom: NAME_FROM, filter: nameFilter(),
      layout: Object.assign({}, LBL, { 'symbol-spacing': 320, 'text-field': ['get', 'name'], 'text-font': [BOLD], 'text-size': ['interpolate', ['linear'], ['zoom'], NAME_FROM, 11, 16, 13.5] }),
      paint: { 'text-color': '#3b2a14', 'text-halo-color': 'rgba(255,255,255,0.96)', 'text-halo-width': 1.7, 'text-halo-blur': 0.3 } }, under);
  }
  function vtVisibility() {
    if (!map.getLayer('trails-vt-casing')) return;
    var on = prefs.hike && !raster(), ids = kindsOn();
    ['trails-vt-casing', 'trails-vt-shadow', 'trails-vt-kind-lbl'].forEach(function (id) {
      if (!map.getLayer(id)) return;
      map.setFilter(id, vtFilter(ids));
      map.setLayoutProperty(id, 'visibility', on && ids.length ? 'visible' : 'none');
    });
    if (map.getLayer('trails-vt-name')) map.setLayoutProperty('trails-vt-name', 'visibility', on && ids.length ? 'visible' : 'none');
    if (!on) hoverTrail(null);
    KINDS.forEach(function (k) { map.setLayoutProperty(k.layer, 'visibility', on && prefs.kinds[k.id] ? 'visible' : 'none'); });
  }

  /* ---------- Kartenbild der Wanderwege, falls die Vektordaten nicht kommen ---------- */
  function hikeSpec(url) {
    return { type: 'raster', tiles: [url], tileSize: 256, minzoom: 8, maxzoom: 17, bounds: [5.9, 45.8, 10.52, 47.83],
      attribution: 'Wanderwege: © <a href="https://www.swisstopo.admin.ch/" target="_blank" rel="noopener">swisstopo</a>' };
  }
  function hikeLayer() {
    map.addLayer({ id: 'trails-hike', type: 'raster', source: 'trails-hike', minzoom: RASTER_FROM, layout: { visibility: raster() ? 'visible' : 'none' }, paint: { 'raster-opacity': 0.95, 'raster-fade-duration': 150 } }, before());
  }
  function addHike() {
    if (map.getSource('trails-hike')) return;
    map.addSource('trails-hike', hikeSpec(hike.wms ? HIKE_WMS : HIKE_WMTS));
    hikeLayer();
    if (hike.bound) return;
    hike.bound = true;
    // Antwortet der Kacheldienst nicht, liefert der Kartendienst (WMS) dieselbe Ebene
    map.on('sourcedata', function (e) { if (e && e.sourceId === 'trails-hike' && e.tile && e.tile.state === 'loaded') hike.ok = true; });
    map.on('error', function (e) {
      if (!e || e.sourceId !== 'trails-hike' || hike.ok || hike.wms) return;
      if (++hike.errors >= 6) { hike.wms = true; setTimeout(swapHike, 0); }
    });
  }
  /* Auf den Kartendienst wechseln: die Quelle neu anlegen und nicht nur ihre Adresse tauschen. Sonst zeichnet die Karte die Kacheln,
   * die nie geladen waren, als wären sie da, und stolpert darüber. */
  function swapHike() {
    try {
      if (map.getLayer('trails-hike')) map.removeLayer('trails-hike');
      if (map.getSource('trails-hike')) map.removeSource('trails-hike');
      map.addSource('trails-hike', hikeSpec(HIKE_WMS));
      hikeLayer();
    } catch (err) { /* die Ebene bleibt leer, die Karte läuft weiter */ }
  }
  function hikeFrom() { return raster() ? RASTER_FROM : VT_FROM; }
  function hikeHint() {          // eingeschaltet, aber zu weit weg: einmal sagen, warum nichts zu sehen ist (wieder nach dem Einschalten)
    var far = prefs.hike && foot() && map.getZoom() < hikeFrom();
    if (far && !hinted && !hintSeen) { hinted = true; hintSeen = true; app.notice('Die Wanderwege erscheinen, sobald man näher heranzoomt.', 'trails'); }
    else if (!far && hinted) { hinted = false; if (app.noticeKind && app.noticeKind() === 'trails') app.notice(''); }
  }

  /* ---------- Eigene Linien: gewählter Abschnitt, geplante Wanderung ---------- */
  function addOwn() {
    if (map.getSource('trails-sel')) return;
    map.addSource('trails-sel', { type: 'geojson', data: EMPTY });
    map.addSource('trails-hover', { type: 'geojson', data: EMPTY });
    map.addSource('trails-plan', { type: 'geojson', data: EMPTY });
    map.addSource('trails-plan-pt', { type: 'geojson', data: EMPTY });
    map.addLayer({ id: 'trails-plan-casing', type: 'line', source: 'trails-plan', layout: { 'line-join': 'round', 'line-cap': 'round' },
      paint: { 'line-color': '#ffffff', 'line-opacity': 0.95, 'line-width': widths(5.5, 8, 11.5) } }, before());
    map.addLayer({ id: 'trails-plan-line', type: 'line', source: 'trails-plan', layout: { 'line-join': 'round', 'line-cap': 'round' },
      paint: { 'line-color': WALK, 'line-width': widths(3, 4.6, 7) } }, before());
    var under = symbolsUnder();
    map.addLayer({ id: 'trails-plan-pts', type: 'circle', source: 'trails-plan-pt',
      paint: { 'circle-radius': 10, 'circle-color': ['match', ['get', 'l'], 'A', WALK, '#0F172A'], 'circle-stroke-color': '#ffffff', 'circle-stroke-width': 2.4 } }, under);
    map.addLayer({ id: 'trails-plan-lbl', type: 'symbol', source: 'trails-plan-pt',
      layout: { 'text-field': ['get', 'l'], 'text-font': [BOLD], 'text-size': 12, 'text-allow-overlap': true, 'text-ignore-placement': true },
      paint: { 'text-color': '#ffffff' } }, under);
    if (app.extraHit) app.extraHit.push('trails-plan-line');
  }
  function showSel(pts) {
    if (!map.getSource('trails-sel')) return;
    map.getSource('trails-sel').setData(pts && pts.length > 1 ? { type: 'FeatureCollection', features: [{ type: 'Feature', geometry: { type: 'LineString', coordinates: pts }, properties: {} }] } : EMPTY);
  }

  /* ---------- Netz aus der Karte (angetippter Abschnitt) oder aus eigenen Kacheln (geplante Wanderung) ---------- */
  function mapPieces() {          // { pieces, z, tiles: { 'x/y': true } der Kacheln mit Wegen }
    var src = app.swisstopoVt ? app.swisstopoVt() : null, none = { pieces: [], z: 0, tiles: {} };
    if (!src || !map.getSource(src)) return none;
    var feats = [];
    try { feats = map.querySourceFeatures(src, { sourceLayer: 'transportation', filter: vtFilter(kindsOn()) }); } catch (e) { return none; }
    var want = Math.max(0, Math.min(14, Math.floor(map.getZoom()))), zs = {};
    feats.forEach(function (f) { if (f._z !== undefined) zs[f._z] = (zs[f._z] || 0) + 1; });
    var have = Object.keys(zs).map(Number), z = zs[want] ? want : have.length ? Math.max.apply(null, have) : undefined;
    var pieces = [], tiles = {};
    feats.forEach(function (f) {
      if (f._z !== z) return;
      var kind = f.properties && f.properties.sac_scale;
      if (!KIND[kind]) return;
      if (f._x !== undefined) tiles[f._x + '/' + f._y] = true;
      linesOf(f.geometry).forEach(function (l) {
        if (!l || l.length < 2) return;
        var parts = f._x !== undefined ? clipToTile(l, f._z, f._x, f._y) : [l];
        parts.forEach(function (p) { pieces.push({ coords: p, kind: kind }); });
      });
    });
    return { pieces: pieces, z: z === undefined ? 0 : z, tiles: tiles };
  }
  var tileCache = {}, tileOrder = [];
  function tilePieces(z, x, y) {
    var k = z + '/' + x + '/' + y;
    if (tileCache[k]) return tileCache[k];
    var url = VT_URL[(x + y) % VT_URL.length] + k + '.pbf';          // dieselbe Adresse wie die Karte, damit der Browser die Kachel schon hat
    var p = L.fetchRaw(url, 25000).then(function (r) { return r.arrayBuffer(); }).then(function (buf) {
      return tileLines(decodeMvt(new Uint8Array(buf), ['transportation']).transportation, z, x, y);
    }, function (e) {
      if (e && (e.status === 404 || e.status === 204)) return [];          // ausserhalb der Daten: keine Wege
      throw e;
    });
    tileCache[k] = p; tileOrder.push(k);
    p.catch(function () { if (tileCache[k] === p) delete tileCache[k]; });
    while (tileOrder.length > 120) delete tileCache[tileOrder.shift()];
    return p;
  }
  function boxAround(a, b) {
    var span = L.hav([a.lon, a.lat], [b.lon, b.lat]), m = Math.max(1.2, span * 0.3), lat = (a.lat + b.lat) / 2;
    var dLat = m / 110.574, dLon = m / (111.32 * Math.cos(lat * RAD));
    return [Math.min(a.lon, b.lon) - dLon, Math.min(a.lat, b.lat) - dLat, Math.max(a.lon, b.lon) + dLon, Math.max(a.lat, b.lat) + dLat];
  }
  function netForBox(box) {
    var tiles = null;
    for (var z = 13; z >= 11; z--) { var t = tilesFor(box, z); if (t.length <= PLAN_MAX_TILES) { tiles = t; break; } }
    if (!tiles) return Promise.reject(new Error('Start und Ziel liegen zu weit auseinander. Wähle zwei Punkte, die höchstens rund 40 km auseinanderliegen.'));
    return Promise.all(tiles.map(function (t) { return tilePieces(t[0], t[1], t[2]); })).then(function (all) {
      var pieces = [];
      all.forEach(function (p) { Array.prototype.push.apply(pieces, p); });
      return graph(pieces);
    });
  }
  /* Den Weg über die Kacheln der Karte hinaus verfolgen: an den offenen Enden die fehlenden Kacheln holen (je ein Block von 3 × 3 um die
   * Kachel hinter der Grenze), das Netz neu bauen und den Weg von derselben Stelle aus neu verfolgen, bis kein Ende mehr an einer
   * fehlenden Kachel hängt. Gerechnet wird auf Stufe 13 oder gröber: zeigt die Karte Stufe 14, holt AlpiNav die grösseren Kacheln der
   * Stufe 13 (weniger Anfragen für denselben Weg). Höchstens TRAIL_TILES Kacheln; reicht das nicht, heisst der Weg «partial». */
  var TRAIL_TILES = 48;
  function completeTrail(g0, hit0, sec0, mp, opts) {
    var z = Math.min(mp.z, 13), same = z === mp.z, kind = sec0.kind, seed = middle(g0.edges[hit0.e].pts);
    var pieces = same ? mp.pieces.slice() : [], have = {}, failed = {}, count = 0, last = sec0;
    if (same) Object.keys(mp.tiles).forEach(function (k) { have[k] = true; count++; });
    function block(list) {
      var out = [], seen = {};
      list.forEach(function (t) { for (var dx = -1; dx <= 1; dx++) for (var dy = -1; dy <= 1; dy++) { var k = (t[0] + dx) + '/' + (t[1] + dy); if (!seen[k]) { seen[k] = true; out.push([t[0] + dx, t[1] + dy]); } } });
      return out;
    }
    function round(list) {
      var add = [];
      list.forEach(function (t) { var k = t[0] + '/' + t[1]; if (!have[k] && count < TRAIL_TILES) { have[k] = true; count++; add.push(t); } });
      if (!add.length) { last.partial = true; return Promise.resolve(last); }
      return Promise.all(add.map(function (t) { return tilePieces(z, t[0], t[1]).catch(function () { failed[t[0] + '/' + t[1]] = true; return []; }); })).then(function (all) {
        all.forEach(function (p) { Array.prototype.push.apply(pieces, p); });
        var g = graph(pieces), hit = nearest(g, seed[0], seed[1], 25, { kinds: [kind] });
        if (!hit) { last.partial = true; return last; }
        var sec = trail(g, hit, opts), ends = openEnds(g, sec, z, opts), miss = ends.filter(function (t) { return !have[t[0] + '/' + t[1]]; });
        last = sec;
        if (!miss.length) { if (ends.some(function (t) { return failed[t[0] + '/' + t[1]]; })) sec.partial = true; return sec; }
        return round(block(miss));
      });
    }
    // erste Runde: auf derselben Stufe die Blöcke hinter den offenen Enden, sonst die gröberen Kacheln unter dem bekannten Stück
    if (same) return round(block(openEnds(g0, sec0, z, opts).filter(function (t) { return !have[t[0] + '/' + t[1]]; })));
    var b = [180, 90, -180, -90];
    sec0.pts.forEach(function (c) { b[0] = Math.min(b[0], c[0]); b[1] = Math.min(b[1], c[1]); b[2] = Math.max(b[2], c[0]); b[3] = Math.max(b[3], c[1]); });
    return round(tilesFor(b, z).map(function (t) { return [t[1], t[2]]; }));
  }
  function metersPerPixel(lat) { return 40075016.686 * Math.cos(lat * RAD) / (512 * Math.pow(2, map.getZoom())); }
  function heights(pts) {
    var D = root.AlpiDem;
    if (!D || !D.ready()) return Promise.resolve(pts.map(function () { return null; }));
    return D.many(pts, { fine: true });
  }
  function measureLine(pts) {          // Höhenmeter entlang einer Linie: Punkte alle 20 m, bei langen Linien weniger
    var km = lengthKm(pts), s = resample(pts, Math.max(0.02, km / 1500));
    return heights(s.pts).then(function (h) { return measure(s.dist, h); });
  }

  /* ---------- Angetippter Weg ----------
   * Das Fenster zeigt sofort, was die Karte selbst weiss (Kategorie, Länge, Lage), und füllt sich dann: Höhenmeter aus dem Gelände, der Name
   * und die Wanderrouten (Wanderland Schweiz, OpenStreetMap), gemeldete Sperrungen und Umleitungen, die Saison nach der Höhe mit der Schneehöhe
   * aus dem Wettermodell, Besonderheiten laut OpenStreetMap und Fotos aus Wikimedia Commons. Jede Quelle für sich: fällt eine aus, bleibt
   * der Rest. Die Karte fährt dabei so, dass der ganze Weg im Bild steht. */
  var IDENTIFY = 'https://api3.geo.admin.ch/rest/services/all/MapServer/identify';
  var COMMONS = 'https://commons.wikimedia.org/w/api.php?action=query&format=json&origin=*&generator=geosearch&ggsnamespace=6&ggslimit=40&prop=coordinates%7Cimageinfo&colimit=40' +
    '&iiprop=url%7Cmime%7Cextmetadata&iiurlwidth=330&iiextmetadatafilter=Artist%7CLicenseShortName';
  function nearName(lon, lat, maxKm) {          // «bei Grindelwald»: nächster Ort, Gipfel, Pass oder nächste Hütte bis 3 km
    var best = null, d0 = maxKm || 3, D = app.data || {};
    ['places', 'peaks', 'passes'].forEach(function (k) {
      (D[k] || []).forEach(function (p) { var d = L.hav([lon, lat], [p.lon, p.lat]); if (d < d0) { d0 = d; best = p.name; } });
    });
    var H = root.AlpiHuts && root.AlpiHuts.list ? root.AlpiHuts.list() : [];
    H.forEach(function (h) { var d = L.hav([lon, lat], [h.lon, h.lat]); if (d < Math.min(d0, 1.5)) { d0 = d; best = h.name; } });
    return best || '';
  }
  /* «First – Bachalpsee»: was an den beiden Enden des Abschnitts liegt, wenn es zwei verschiedene Namen gibt */
  function endNames(pts) {
    var a = nearName(pts[0][0], pts[0][1], 1.2), b = nearName(pts[pts.length - 1][0], pts[pts.length - 1][1], 1.2);
    return a && b && a !== b ? [a, b] : null;
  }
  /* Höhenprofil als kleine Grafik, Beschriftung darunter als Text */
  function profileNode(m, cls) {
    if (!m || !m.profile) return null;
    var W = 300, H = 64, d = m.profile.dist, h = m.profile.elev, lo = m.min, hi = m.max, span = Math.max(40, hi - lo), base = lo - span * 0.12, top = hi + span * 0.08;
    var x = function (v) { return (v / (m.km || 1)) * W; }, y = function (v) { return H - (v - base) / (top - base) * H; };
    var line = '';
    for (var i = 0; i < d.length; i++) line += (i ? 'L' : 'M') + x(d[i]).toFixed(1) + ',' + y(h[i]).toFixed(1);
    var svg = L.svgEl('svg', { viewBox: '0 0 ' + W + ' ' + H, preserveAspectRatio: 'none', class: 'hp-svg', 'aria-hidden': 'true' });
    svg.appendChild(L.svgEl('path', { class: 'hp-area', d: line + 'L' + W + ',' + H + 'L0,' + H + 'Z' }));
    svg.appendChild(L.svgEl('path', { class: 'hp-line', d: line, 'vector-effect': 'non-scaling-stroke' }));
    return el('figure', { class: 'hike-prof' + (cls ? ' ' + cls : ''), role: 'img', 'aria-label': 'Höhenprofil: von ' + L.int(m.start) + ' m auf ' + L.int(m.end) + ' m, höchster Punkt ' + L.int(m.max) + ' m' }, [
      svg,
      el('figcaption', { class: 'hp-t' }, [el('span', { text: L.int(m.start) + ' m' }), el('span', { text: 'höchster Punkt ' + L.int(m.max) + ' m' }), el('span', { text: L.int(m.end) + ' m' })])
    ]);
  }

  /* Was liegt bei geo.admin.ch an einem Punkt (ein Punkt in pts) oder entlang einer Linie in einer Ebene? tolM: so viele Meter daneben zählen noch. */
  function identify(layer, pts, tolM) {
    var c = pts.length === 1 ? pts[0] : middle(pts), d = 0.013;          // Ausschnitt von 0,026° auf 1000 Bildpunkte: ein Bildpunkt sind rund 2 m
    var px = Math.max(1, Math.round(tolM / (2 * d / 1000 * 111320 * Math.cos(c[1] * RAD))));
    var geom = pts.length === 1 ? 'esriGeometryPoint&geometry=' + r5(c[0]) + ',' + r5(c[1]) :
      'esriGeometryPolyline&geometry=' + encodeURIComponent(JSON.stringify({ paths: [pts.map(function (p) { return [r5(p[0]), r5(p[1])]; })] }));
    return L.fetchJson(IDENTIFY + '?geometryType=' + geom + '&sr=4326&layers=all:' + layer + '&tolerance=' + px + '&mapExtent=' + [c[0] - d, c[1] - d, c[0] + d, c[1] + d].map(r5).join(',') +
      '&imageDisplay=1000,1000,96&returnGeometry=false&lang=de', 15000).then(function (j) { return (j && j.results) || []; });
  }
  /* Die Wege von OpenStreetMap entlang einer Linie (bis 14 m daneben) mit ihren Angaben, dazu die Wanderrouten, zu denen sie gehören */
  function osmAlong(pts) {
    var line = thin(pts, Math.max(28, Math.min(90, Math.round(lengthKm(pts) * 10)))).map(function (p) { return r5(p[1]) + ',' + r5(p[0]); }).join(','), a = pts[0], b = pts[pts.length - 1];
    var post = function (p) { return 'node(around:220,' + r5(p[1]) + ',' + r5(p[0]) + ')["information"="guidepost"]["name"];'; };
    return overpass(0, '[out:json][timeout:25];way(around:14,' + line + ')["highway"];out tags geom 40;rel(bw)["route"~"^(hiking|foot)$"];out tags 25;(' + post(a) + post(b) + ');out body 12;', 30000);
  }
  /* Fotos mit Aufnahmeort aus Wikimedia Commons: im Umkreis der Mitte gesucht, dann nach dem Abstand vom Weg ausgewählt */
  function photosNear(pts) {
    var c = middle(pts), r = Math.round(Math.max(400, Math.min(2500, lengthKm(pts) * 500 + 300)));
    return L.fetchJson(COMMONS + '&ggsradius=' + r + '&ggscoord=' + r5(c[1]) + '%7C' + r5(c[0]), 15000, { referrerPolicy: 'no-referrer' })
      .then(function (j) { return photosOf(j && j.query && j.query.pages, pts, 250, 4); });
  }
  /* Schneehöhe jetzt an einem Ort in m, aus dem Wettermodell über Open-Meteo. Das Modell rechnet auf einem Raster von wenigen Kilometern. */
  function snowAt(lon, lat) {
    var W = root.AlpiWx;
    if (!W || !W.openMeteo || !W.state || !W.state.live) return Promise.reject(new Error('ohne Wetter'));
    return W.openMeteo([[lon, lat]], 'current=snow_depth').then(function (r) {
      var v = r && r[0] && r[0].current ? r[0].current.snow_depth : null;
      if (v === null || v === undefined || !isFinite(v)) throw new Error('kein Wert');
      return +v;
    });
  }
  /* Der Ort des höchsten Punkts eines gemessenen Abschnitts */
  function topOf(pts, m) {
    if (!m || !m.profile) return middle(pts);
    var e = m.profile.elev, k = 0;
    for (var i = 1; i < e.length; i++) if (e[i] > e[k]) k = i;
    var p = sliceLine(pts, m.profile.dist[k], m.profile.dist[k]);
    return p.length ? p[0] : middle(pts);
  }

  /* Titel des Fensters: der eigene Name des Wegs, sonst die Wanderroute, sonst wohin er führt */
  function endsOf(I) { return signEnds(I.osm && I.osm.posts, I.sec.pts) || I.ends; }          // Wegweiser an den Enden, sonst Orte und Hütten in der Nähe
  function sectionTitle(I) {
    var o = I.osm, r = I.routes, ends = endsOf(I);
    if (o && o.name) return o.name;
    if (r && r.length) return r[0].title;
    if (o && o.routes.length) return o.routes[0].name;
    if (ends) return ends[0] + ' – ' + ends[1];
    return KIND[I.sec.kind].name + (I.near ? ' bei ' + I.near : '');
  }
  /* Ein Kasten im Fenster: Überschrift und Zeilen. cls 'warn': hervorgehoben */
  var BOX_IC = { closed: 'check', season: 'flake', hazard: 'warn', routes: 'sign2', photos: 'photo' };
  function infoBox(id) { return el('div', { class: 'tinfo', 'data-box': id, hidden: '' }); }
  function setBox(box, head, lines, cls) {
    L.clear(box);
    box.className = 'tinfo' + (cls ? ' ' + cls : '');
    var kids = (lines || []).filter(Boolean), ic = cls === 'warn' ? 'warn' : BOX_IC[box.getAttribute('data-box')];
    box.hidden = !kids.length;
    if (!kids.length) return;
    if (head) box.appendChild(el('div', { class: 'kind' }, [ic && L.icon ? L.icon(ic) : null, el('span', { text: head })]));
    kids.forEach(function (k) { box.appendChild(typeof k === 'string' ? el('p', { text: k }) : k); });
  }
  /* Kopf und Kennzahlen im Fenster eines Wegs: das Zeichen der Kategorie mit der Schwierigkeit, darunter Verlauf und Wanderrouten,
   * dann Länge, Zeit und Höhen als Kacheln mit Symbol */
  function sacShort(I) {
    var o = I.osm;
    if (o && o.sac) return o.sac[0] === o.sac[1] ? 'T' + o.sac[0] : 'T' + o.sac[0] + '–T' + o.sac[1];
    return KIND[I.sec.kind].sac.replace(' bis ', '–');
  }
  function kindHead(box, kind, sac) {
    var k = KIND[kind] || KINDS[0];
    L.clear(box);
    box.appendChild(el('i', { class: 'hk-sw hk-' + k.id, role: 'img', 'aria-label': 'Zeichen ' + k.marks, title: 'Signalisation ' + k.marks }));
    box.appendChild(el('span', { text: k.name }));
    if (sac) box.appendChild(el('span', { class: 'tsac', title: 'Schwierigkeit nach der SAC-Wanderskala', text: sac }));
  }
  function subOf(I) {
    var r = I.routes || [], o = I.osm, title = sectionTitle(I), ends = endsOf(I), out = [], chips = [];
    var where = ends ? ends[0] + ' – ' + ends[1] : I.near ? 'bei ' + I.near : '';
    if (where && where !== title) out.push(el('span', { class: 'tway' }, [L.icon ? L.icon('sign2') : null, el('span', { text: where })]));
    if (r.length) r.slice(0, 2).forEach(function (x) {
      chips.push(el('span', { class: 'troute-chip', title: 'Wanderland Schweiz: ' + (x.nr ? 'Route ' + x.nr + ', ' : '') + x.title }, [x.nr ? el('b', { text: x.nr }) : null, x.title === title && x.nr ? null : el('span', { text: x.title })]));
    });
    else if (o && o.routes.length && o.routes[0].name !== title) chips.push(el('span', { class: 'troute-chip osm', title: 'Wanderroute laut OpenStreetMap' }, [el('span', { text: o.routes[0].name })]));
    var more = r.length ? r.length - 2 : o ? o.routes.length - 1 : 0;
    if (more > 0 && chips.length) chips.push(el('span', { class: 'troute-chip more', title: 'Alle Routen stehen weiter unten', text: '+' + more }));
    if (chips.length) out.push(el('span', { class: 'troutes' }, chips));
    return out;
  }
  function statsOf(I) {
    var m = I.m, box = el('div', { class: 'tstats' });
    var tile = function (ic, k, v, sub, cls) {
      box.appendChild(el('div', { class: 'tstat' + (cls ? ' ' + cls : '') }, [L.icon ? L.icon(ic) : null, el('span', { class: 'tk', text: k }), el('b', { text: v }), sub ? el('small', { text: sub }) : null]));
    };
    tile('len', 'Länge', kmText(m ? m.km : I.sec.km));
    if (m && m.up !== null) {
      tile('time', 'Wanderzeit', hoursText(m.hours), Math.abs(m.back - m.hours) >= 5 / 60 ? 'zurück ' + hoursText(m.back) : 'ohne Pausen');
      tile('asc', 'Aufstieg', L.int(m.up) + ' m');
      tile('desc', 'Abstieg', L.int(m.down) + ' m');
      tile('peak', 'Höchster Punkt', L.int(m.max) + ' m');
      tile('low', 'Tiefster Punkt', L.int(m.min) + ' m');
    } else tile('time', 'Wanderzeit', m ? '–' : '…', m ? 'Gelände nicht verfügbar' : 'wird berechnet', 'wait');
    return box;
  }
  function seasonLines(I) {
    var m = I.m, out = [];
    if (!m || m.max === null) return out;
    var s = season(m.max, Date.now());
    out.push('Höchster Punkt ' + L.int(m.max) + ' m: ' + s.text + '.' + (!s.always && !s.open ? ' Jetzt, im ' + s.month + ', ist dort mit Schnee zu rechnen.' : ''));
    if (I.snow !== undefined && I.snow !== null) out.push(el('p', { class: I.snow >= 0.02 ? 'tsnow' : '', text: 'Laut Wettermodell liegt heute beim höchsten Punkt ' + snowText(I.snow) + ' (Rasterwert, vor Ort kann es anders sein).' }));
    if (I.sec.kind !== 'hiking' || !s.always) out.push(el('p', { class: 'muted', text: 'Faustregel nach der Höhe. Im Winter werden Wanderwege nicht unterhalten.' }));
    return out;
  }
  function hazardLines(I) {
    var o = I.osm, out = [el('p', { class: 'tsacline' }, [el('b', { text: 'SAC-Wanderskala ' + (o && o.sacText ? o.sacText : KIND[I.sec.kind].sac) }), o && o.sacText ? ' (laut OpenStreetMap)' : ' (für die Kategorie)']), DEMANDS[I.sec.kind] || ''];
    if (o) {
      var bits = o.marks.concat(o.hazards);
      if (bits.length) out.push('Laut OpenStreetMap auf diesem Weg: ' + bits.join(', ') + '.');
      if (o.seasonal) out.push('Laut OpenStreetMap ' + o.seasonal + '.');
      if (o.closed) out.push(el('p', { class: 'tsnow', text: 'Laut OpenStreetMap ' + o.closed + '.' }));
    }
    return out;
  }
  function closureLines(list) {
    return list.map(function (c) {
      var kids = [el('p', {}, [el('b', { text: c.type + (c.title ? ': ' : '') }), c.title])];
      var meta = [c.when, c.reason ? 'Grund: ' + c.reason : ''].filter(Boolean).join(' · ');
      if (meta) kids.push(el('p', { text: meta }));
      if (c.text && c.text !== c.title) kids.push(el('p', { class: 'muted', text: c.text }));
      var foot = [];
      if (c.by) foot.push('Gemeldet von ' + c.by + '. ');
      if (c.url) foot.push(el('a', { href: c.url, target: '_blank', rel: 'noopener noreferrer', text: 'Mehr dazu' }));
      if (foot.length) kids.push(el('p', { class: 'muted' }, foot));
      return el('div', { class: 'tclose' }, kids);
    });
  }
  function routeLines(I) {
    var r = I.routes || [], o = I.osm, out = [];
    r.slice(0, 4).forEach(function (x) {
      var b = el('button', { type: 'button', class: 'linkbtn', text: 'zeigen', title: 'Die ganze Route «' + x.title + '» auf der Karte zeigen' });
      b.addEventListener('click', function () { app.closePopup(); showRoute(x.id, x.title, x.nr); });
      out.push(el('p', { class: 'troute' }, [el('span', {}, [x.nr ? el('b', { text: x.nr + ' ' }) : null, x.title]), b]));
    });
    if (r.length > 4) out.push(el('p', { class: 'muted', text: 'und ' + (r.length - 4) + ' weitere' }));
    var seen = r.map(function (x) { return x.title.toLowerCase(); }), more = !o ? [] : o.routes.filter(function (x) { return !seen.some(function (t) { return t.indexOf(x.name.toLowerCase()) >= 0 || x.name.toLowerCase().indexOf(t) >= 0; }); });
    if (more.length) out.push(el('p', { class: 'muted', text: 'In OpenStreetMap' + (r.length ? ' ausserdem' : '') + ': ' + more.slice(0, 4).map(function (x) { return x.name + (x.net ? ' (' + x.net + ')' : ''); }).join('; ') + (more.length > 4 ? ' und weitere' : '') + '.' }));
    return out;
  }
  function photoLines(list) {
    if (!list || !list.length) return [];
    var strip = el('div', { class: 'tphotos' }, list.map(function (p) {
      var img = el('img', { alt: p.title, loading: 'lazy', decoding: 'async', referrerpolicy: 'no-referrer', src: p.thumb });
      var a = el('a', { href: p.page, target: '_blank', rel: 'noopener noreferrer', title: p.title + (p.by ? ' · Foto: ' + p.by : '') + (p.license ? ' · ' + p.license : '') + ' · auf Wikimedia Commons öffnen' }, [img]);
      img.addEventListener('error', function () { a.hidden = true; });
      return a;
    }));
    var who = [];
    list.forEach(function (p) { var t = (p.by || 'unbekannt') + (p.license ? ' (' + p.license + ')' : ''); if (who.indexOf(t) < 0) who.push(t); });
    return [strip, el('p', { class: 'muted', text: 'Aufgenommen am Weg oder nahe daran. Fotos: ' + who.join('; ') + ', über Wikimedia Commons. Ein Klick öffnet das Bild dort.' })];
  }
  /* Stellen für die Abfrage der Wanderrouten: die Mitten der längsten Stücke des Wegs, je rund 3 km eine, höchstens vier, in der
   * Reihenfolge des Wegs */
  function spotsOf(sec) {
    var parts = (sec.parts || []).map(function (p, i) { return { km: p.km, mid: p.mid, i: i }; }), k = Math.max(1, Math.min(4, Math.round(sec.km / 3)));
    if (!parts.length) return [middle(sec.pts)];
    return parts.sort(function (a, b) { return b.km - a.km; }).slice(0, k).sort(function (a, b) { return a.i - b.i; }).map(function (p) { return p.mid; });
  }
  /* Die Karte so stellen, dass der ganze Weg im Bild steht, mit Platz für das Fenster; Blickrichtung und Neigung bleiben */
  /* Die Karte rückt den Abschnitt in das freie Feld neben der Auskunft, am Bild gemessen (über Gelände und in geneigter Ansicht).
   * Hinaus so weit wie nötig, hinein höchstens anderthalb Stufen: ein kurzes Wegstück soll die Karte nicht weit hineinziehen. */
  function focusSection(pts) {
    if (!app.cam || !app.cam.frame || pts.length < 2) return;
    app.cam.frame(thin(pts, 90), { rect: app.cardFree, maxZoom: Math.min(15.5, Math.max(13.5, map.getZoom() + 1.5)) }, 1300);
  }
  /* Antippen zeigt den ganzen Weg (trail). Reicht er über die Kacheln hinaus, welche die Karte geladen hat, steht die Hervorhebung des
   * bekannten Stücks sofort; AlpiNav holt die fehlenden Kacheln und öffnet das Fenster, sobald der Weg ganz ist, spätestens nach
   * TRAIL_WAIT ms mit dem, was bis dahin bekannt ist. */
  var TRAIL_WAIT = 6000;
  function openSection(lngLat, tolM) {          // tolM: so weit darf der Weg vom Punkt weg sein (ohne: 14 Bildpunkte in der Mitte des Bilds)
    if (!usable() || !map.getLayer('trails-vt-casing') || raster()) return false;
    var mp = mapPieces(); if (!mp.pieces.length) return false;
    var opts = { kinds: kindsOn() }, g = graph(mp.pieces), hit = nearest(g, lngLat.lng, lngLat.lat, tolM || Math.max(8, 14 * metersPerPixel(lngLat.lat)), opts);
    if (!hit) return false;
    var sec = trail(g, hit, opts), my = ++selSeq, at = { lng: hit.c[0], lat: hit.c[1] };
    if (!openEnds(g, sec, mp.z, opts).some(function (t) { return !mp.tiles[t[0] + '/' + t[1]]; })) { showTrail(sec, at, my); return true; }
    sel = { sec: sec, at: at, m: null, info: null, busy: true };
    showSel(sec.pts);
    L.emit('trails', 'tracing', true);
    var shown = false, show = function (s) { if (shown || my !== selSeq) return; shown = true; clearTimeout(timer); showTrail(s, at, my); };
    var timer = setTimeout(function () { sec.partial = true; show(sec); }, TRAIL_WAIT);
    completeTrail(g, hit, sec, mp, opts).then(show, function () { sec.partial = true; show(sec); });
    return true;
  }
  function showTrail(sec, at, my) {
    var I = { sec: sec, at: at, m: null, ends: endNames(sec.pts), near: nearName(at.lng, at.lat), routes: null, osm: null, closures: null, photos: null, snow: null, state: {} };
    sel = { sec: sec, at: at, m: null, info: I };
    showSel(sec.pts);
    var node = app.popNode('', sectionTitle(I), [], (sec.partial || sec.cut ? 'Der Weg in dieser Kategorie, soweit er sich verfolgen liess (er geht weiter)' : 'Der ganze Weg in dieser Kategorie') +
      ', an Verzweigungen geradeaus weiter. Zeit ohne Pausen. ');
    if (app.hintLink) node.querySelector('.src').appendChild(app.hintLink('wandern'));
    node.classList.add('pop-trail', 'tk-' + sec.kind);
    var kindBox = node.querySelector('.kind'), h4 = node.querySelector('h4'), dl = node.querySelector('dl'), extra = node.querySelector('.pop-extra'), acts = node.querySelector('.pop-actions');
    // Kopf: Zeichen, Name, Verlauf und Routen; darunter die Kacheln und gleich das Profil, dann die Kästen
    var sub = el('div', { class: 'pop-sub' }), stats = el('div', { class: 'tstats-box' }), prof = el('div', { class: 'tprof' });
    node.insertBefore(sub, dl); dl.parentNode.replaceChild(stats, dl); node.insertBefore(prof, node.querySelector('.src'));
    var box = { closed: infoBox('closed'), season: infoBox('season'), hazard: infoBox('hazard'), routes: infoBox('routes'), photos: infoBox('photos') };
    ['closed', 'season', 'hazard', 'routes', 'photos'].forEach(function (k) { extra.appendChild(box[k]); });
    var bA = el('button', { type: 'button', class: 'btn btn-a', text: 'Start hier' }), bB = el('button', { type: 'button', class: 'btn btn-b', text: 'Ziel hier' });
    bA.addEventListener('click', function () { planEnd('a', at); app.closePopup(); });
    bB.addEventListener('click', function () { planEnd('b', at); app.closePopup(); });
    acts.appendChild(bA); acts.appendChild(bB);
    var live = function () { return my === selSeq && node.isConnected; };
    var done = function (what, ok) { I.state[what] = ok ? 'ok' : 'fail'; L.emit('trails', 'info-' + what, ok); };
    var facts = function () {
      h4.textContent = sectionTitle(I); kindHead(kindBox, sec.kind, sacShort(I));
      L.clear(sub); subOf(I).forEach(function (n) { sub.appendChild(n); }); sub.hidden = !sub.firstChild;
      L.clear(stats); stats.appendChild(statsOf(I));
    };
    facts();
    setBox(box.hazard, 'Anforderungen und Gefahren', hazardLines(I));
    setBox(box.closed, '', [el('p', { class: 'muted', text: 'Sperrungen werden abgefragt …' })]);
    // die Auskunft steht am Rand statt am Ort des Klicks: so bleibt der Weg frei, und die Karte rückt ihn in die Mitte daneben
    app.openCard(node, { label: 'Auskunft zum Wanderweg', onClose: function () { if (my === selSeq) clearSel(); } });
    focusSection(sec.pts);
    L.emit('popup-trail', { lon: at.lng, lat: at.lat }, node);
    L.emit('trails', 'section', true);

    // Höhenmeter, danach Saison und Schnee am höchsten Punkt
    measureLine(sec.pts).then(function (m) {
      if (my !== selSeq) return;
      if (m.start !== null && m.end !== null && m.start > m.end) { m = reverseMeasure(m); sec.pts.reverse(); if (I.ends) I.ends.reverse(); }          // vom tieferen Ende aus gesehen
      sel.m = I.m = m;
      facts();
      if (m.up !== null) { var f = profileNode(m, 'big'); if (f) prof.appendChild(f); }
      setBox(box.season, 'Saison', seasonLines(I));
      L.emit('trails', 'measured', true);
      if (m.max === null) return;
      var top = topOf(sec.pts, m);
      snowAt(top[0], top[1]).then(function (v) { if (!live()) return; I.snow = v; setBox(box.season, 'Saison', seasonLines(I)); done('snow', true); }, function () { if (live()) done('snow', false); });
    });
    var pRoutes = Promise.resolve();
    if (!app.swisstopo || app.swisstopo()) {
      // Wanderrouten von Wanderland Schweiz: je rund 3 km des Wegs eine Abfrage in der Mitte eines der längsten Stücke, also weit weg von
      // den Verzweigungen (entlang der ganzen Linie kämen auch die Routen dazu, die den Weg nur kreuzen)
      pRoutes = Promise.all(spotsOf(sec).map(function (c) { return identify('ch.astra.wanderland', [c], 22); })).then(function (all) {
        if (!live()) return; I.routes = routesOf([].concat.apply([], all)).slice(0, 12); done('routes', true);
      }, function () { if (live()) done('routes', false); });
      // Sperrungen und Umleitungen entlang des Wegs, ohne die Enden: dort beginnen die Nachbarwege
      identify('ch.astra.wanderland-sperrungen_umleitungen', thin(trimLine(sec.pts, 0.04), Math.max(40, Math.min(120, Math.round(sec.km * 8)))), 22).then(function (res) {
        if (!live()) return;
        I.closures = closuresOf(res);
        if (I.closures.length) setBox(box.closed, I.closures.some(function (c) { return c.closed; }) ? 'Sperrung gemeldet' : 'Umleitung gemeldet', closureLines(I.closures), 'warn');
        else setBox(box.closed, '', [el('p', { class: 'tok' }, [L.icon ? L.icon('check') : null, el('span', { text: 'Keine Sperrung oder Umleitung gemeldet (SchweizMobil und Kantone, Stand ' + L.localClock(Date.now()) + ' Uhr).' })])]);
        done('closed', true);
      }, function () { if (!live()) return; setBox(box.closed, '', [el('p', { class: 'muted', text: 'Ob eine Sperrung gemeldet ist, lässt sich im Moment nicht abfragen.' })]); done('closed', false); });
    } else setBox(box.closed, '', []);
    // OpenStreetMap: Name, genaue Schwierigkeit, Sicherungen, Gefahrenstellen, Routen
    var pOsm = osmAlong(trimLine(sec.pts, 0.03)).then(function (els) { if (!live()) return; I.osm = osmFacts(els, sec.pts); done('osm', true); }, function () { if (live()) done('osm', false); });
    // Titel und Zeilen erst setzen, wenn beide Quellen für den Namen geantwortet haben: so wechselt der Titel nur einmal
    var named = function () { if (!live()) return; facts(); setBox(box.hazard, 'Anforderungen und Gefahren', hazardLines(I)); setBox(box.routes, 'Wanderrouten auf diesem Weg', routeLines(I)); L.emit('trails', 'named', true); };
    pRoutes.then(function () { return pOsm; }).then(named, named);
    photosNear(sec.pts).then(function (list) { if (!live()) return; I.photos = list; setBox(box.photos, 'Fotos', photoLines(list)); done('photos', true); }, function () { if (live()) done('photos', false); });
    return true;
  }
  function clearSel() { var had = !!sel; selSeq++; sel = null; showSel(null); if (had && app.closePopup) app.closePopup(); }          // mit der Auswahl geht auch ihre Auskunft

  /* ---------- Geplante Wanderung ---------- */
  function savePlan() { store.set('hike-plan', { a: plan.a, b: plan.b }); }
  function planEnd(which, lngLat) {
    if (which !== 'a' && which !== 'b') return;
    var lon = lngLat.lng !== undefined ? lngLat.lng : lngLat.lon;
    plan[which] = { lon: r5(lon), lat: r5(lngLat.lat), name: lngLat.name || nearName(lon, lngLat.lat) };
    plan.res = null; plan.err = '';
    savePlan(); clearSel();
    if (plan.a && plan.b) computePlan();
    else {
      drawPlan(); renderPlan();
      app.notice(which === 'a' ? 'Start gesetzt. Tippe jetzt einen Wanderweg beim Ziel an und wähle «Ziel hier».' : 'Ziel gesetzt. Tippe jetzt einen Wanderweg beim Start an und wähle «Start hier».', 'trails-plan');
    }
    if (app.setTab && app.wide && app.wide()) app.setTab('wandern', { keep: true });
    L.emit('trails', 'plan', !!(plan.a && plan.b));
  }
  function computePlan() {
    var my = ++plan.seq, a = plan.a, b = plan.b;
    plan.busy = true; plan.err = ''; plan.res = null;
    drawPlan(); renderPlan();
    if (app.noticeKind && app.noticeKind() === 'trails-plan') app.notice('');
    if (!usable() || vtFailed()) { plan.busy = false; plan.err = 'Das Wegnetz von swisstopo ist im Moment nicht abrufbar.'; renderPlan(); return Promise.resolve(false); }
    var ks = kindsOn();
    if (!ks.length) { plan.busy = false; plan.err = 'Alle Kategorien sind ausgeschaltet: schalte unten mindestens eine ein.'; renderPlan(); return Promise.resolve(false); }
    return netForBox(boxAround(a, b)).then(function (g) {
      if (my !== plan.seq) return null;
      var A = nearest(g, a.lon, a.lat, 250, { kinds: ks }), B = nearest(g, b.lon, b.lat, 250, { kinds: ks });
      if (!A) throw new Error('Beim Start liegt kein Wanderweg der gewählten Kategorien.');
      if (!B) throw new Error('Beim Ziel liegt kein Wanderweg der gewählten Kategorien.');
      var r = route(g, A, B, { kinds: ks });
      if (!r) throw new Error('Zwischen Start und Ziel gibt es keinen durchgehenden Weg auf den gewählten Kategorien.');
      return measureLine(r.pts).then(function (m) { r.m = m; return r; });
    }).then(function (r) {
      if (my !== plan.seq || !r) return false;
      plan.res = r; plan.busy = false;
      drawPlan(); renderPlan(); fitPlan();
      if (!app.wide()) app.notice('Wanderung: ' + kmText(r.km) + ', ' + hoursText(r.m.hours) + (r.m.up !== null ? ', ' + L.int(r.m.up) + ' m Aufstieg' : '') + '. Einzelheiten im Reiter «Wandern».', 'trails-plan');          // am Handy ist das Bedienfeld zu
      L.emit('trails', 'planned', true);
      return true;
    }, function (e) {
      if (my !== plan.seq) return false;
      plan.busy = false;
      plan.err = e && /^[A-ZÄÖÜ][a-zäöü]/.test(e.message || '') && / /.test(e.message) ? e.message : 'Das Wegnetz ist im Moment nicht abrufbar' + (e && e.message ? ' (' + e.message + ')' : '') + '.';
      drawPlan(); renderPlan();
      L.emit('trails', 'planned', false);
      return false;
    });
  }
  function clearPlan() {
    plan.seq++; plan.a = null; plan.b = null; plan.res = null; plan.err = ''; plan.busy = false;
    savePlan(); drawPlan(); renderPlan();
    if (app.noticeKind && app.noticeKind() === 'trails-plan') app.notice('');
    L.emit('trails', 'plan', false);
  }
  function reversePlan() {
    if (!plan.a && !plan.b) return;
    var t = plan.a; plan.a = plan.b; plan.b = t;
    savePlan();
    if (plan.res) {
      plan.res = { pts: plan.res.pts.slice().reverse(), km: plan.res.km, parts: plan.res.parts.slice().reverse(), m: reverseMeasure(plan.res.m) };
      drawPlan(); renderPlan();
    } else if (plan.a && plan.b) computePlan(); else { drawPlan(); renderPlan(); }
  }
  function drawPlan() {
    if (!map || !map.getSource('trails-plan')) return;
    map.getSource('trails-plan').setData(plan.res ? { type: 'FeatureCollection', features: [{ type: 'Feature', geometry: { type: 'LineString', coordinates: plan.res.pts }, properties: {} }] } : EMPTY);
    var pts = [];
    if (plan.a) pts.push({ type: 'Feature', geometry: { type: 'Point', coordinates: [plan.a.lon, plan.a.lat] }, properties: { l: 'A' } });
    if (plan.b) pts.push({ type: 'Feature', geometry: { type: 'Point', coordinates: [plan.b.lon, plan.b.lat] }, properties: { l: 'B' } });
    map.getSource('trails-plan-pt').setData({ type: 'FeatureCollection', features: pts });
  }
  function fitPlan() {
    var pts = plan.res ? plan.res.pts : [plan.a, plan.b].filter(Boolean).map(function (p) { return [p.lon, p.lat]; });
    if (!pts.length) return;
    var b = [180, 90, -180, -90];
    pts.forEach(function (c) { b[0] = Math.min(b[0], c[0]); b[1] = Math.min(b[1], c[1]); b[2] = Math.max(b[2], c[0]); b[3] = Math.max(b[3], c[1]); });
    var pad = app.panelPadding ? app.panelPadding() : {};
    app.cam.fit([[b[0], b[1]], [b[2], b[3]]], { padding: { top: 110, right: 70, bottom: app.wide() ? 90 : 150, left: (pad.left || 0) + 60 }, maxZoom: 15 }, 1500);
  }
  function partsBar(parts, km) {
    var bar = el('div', { class: 'hike-kinds-bar', role: 'img', 'aria-label': parts.map(function (p) { return KIND[p.kind].name + ' ' + kmText(p.km); }).join(', ') });
    var sum = {};
    parts.forEach(function (p) { sum[p.kind] = (sum[p.kind] || 0) + p.km; });
    KINDS.forEach(function (k) { if (sum[k.id]) bar.appendChild(el('span', { class: 'hk-' + k.id, style: 'flex:' + (sum[k.id] / (km || 1)).toFixed(4) })); });
    var legend = el('div', { class: 'hike-kinds-legend small' });
    KINDS.forEach(function (k) { if (sum[k.id]) legend.appendChild(el('span', {}, [el('i', { class: 'hk-sw hk-' + k.id }), document.createTextNode(k.name + ' ' + kmText(sum[k.id]))])); });
    return [bar, legend];
  }
  function endRow(which) {
    var p = plan[which], label = which === 'a' ? 'Start' : 'Ziel';
    var x = el('button', { type: 'button', class: 'icon-btn hp-x', 'aria-label': label + ' entfernen', title: label + ' entfernen' }, [L.icon ? L.icon('close') : document.createTextNode('×')]);
    x.addEventListener('click', function () { plan[which] = null; plan.res = null; plan.err = ''; plan.seq++; savePlan(); drawPlan(); renderPlan(); });
    var go = el('button', { type: 'button', class: 'hp-go', title: 'Auf der Karte zeigen' }, [el('b', { text: label }), el('span', { text: p ? (p.name ? 'bei ' + p.name : L.coordText(p.lon, p.lat)) : 'noch nicht gewählt' })]);
    go.disabled = !p;
    go.addEventListener('click', function () { if (p) app.flyToPoint(p.lon, p.lat, Math.max(map.getZoom(), 14)); });
    return el('div', { class: 'hp-end' + (p ? '' : ' empty') }, [el('span', { class: 'hp-dot hp-' + which, text: which === 'a' ? 'A' : 'B' }), go, p ? x : null]);
  }
  function renderPlan() {
    var host = ui.plan; if (!host) return;
    L.clear(host);
    host.appendChild(el('div', { class: 'hike-head' }, [el('strong', { text: 'Wanderung planen' }), plan.res ? el('span', { class: 'badge good', text: hoursText(plan.res.m.hours) }) : null]));
    if (!usable()) { host.appendChild(el('p', { class: 'small muted', text: 'Im Artefakt gibt es kein Wegnetz.' })); return; }
    if (!plan.a && !plan.b) {
      host.appendChild(el('p', { class: 'small', text: 'Tippe auf der Karte einen Wanderweg an und wähle «Start hier», dann einen zweiten und «Ziel hier». AlpiNav sucht den kürzesten Weg auf den gewählten Kategorien und rechnet Länge, Höhenmeter und Wanderzeit.' }));
      return;
    }
    host.appendChild(el('div', { class: 'hp-ends' }, [endRow('a'), endRow('b')]));
    if (plan.busy) host.appendChild(el('p', { class: 'small muted', text: 'Der Weg wird gesucht …' }));
    if (plan.err) host.appendChild(el('p', { class: 'small bad', text: plan.err }));
    var r = plan.res;
    if (r) {
      var m = r.m, facts = el('dl', { class: 'hike-facts' });
      var fact = function (k, v) { if (v) { facts.appendChild(el('div', {}, [el('dt', { text: k }), el('dd', { text: v })])); } };
      fact('Länge', kmText(r.km));
      fact('Wanderzeit', hoursText(m.hours));
      if (m.up !== null) { fact('Aufstieg', L.int(m.up) + ' m'); fact('Abstieg', L.int(m.down) + ' m'); fact('Höchster Punkt', L.int(m.max) + ' m'); fact('Gegenrichtung', hoursText(m.back)); }
      host.appendChild(facts);
      partsBar(r.parts, r.km).forEach(function (n) { host.appendChild(n); });
      var f = profileNode(m, 'big'); if (f) host.appendChild(f);
      var show = el('button', { type: 'button', class: 'btn', text: 'Zeigen' }), rev = el('button', { type: 'button', class: 'btn', text: 'Umkehren' }), del = el('button', { type: 'button', class: 'btn ghost', text: 'Löschen' });
      show.addEventListener('click', function () { if (!app.wide()) app.setPanel(false); fitPlan(); });
      rev.addEventListener('click', reversePlan); del.addEventListener('click', clearPlan);
      host.appendChild(el('div', { class: 'row' }, [show, rev, del]));
      host.appendChild(el('p', { class: 'small muted', text: 'Zeit ohne Pausen. ' }, [app.hintLink ? app.hintLink('wandern') : null]));
    } else if (!plan.busy) {
      if (!(plan.a && plan.b) && !plan.err) host.appendChild(el('p', { class: 'small muted', text: plan.a ? 'Jetzt einen Wanderweg beim Ziel antippen und «Ziel hier» wählen.' : 'Jetzt einen Wanderweg beim Start antippen und «Start hier» wählen.' }));
      var row = el('div', { class: 'row' });
      if (plan.a && plan.b) { var again = el('button', { type: 'button', class: 'btn', text: 'Nochmals suchen' }); again.addEventListener('click', computePlan); row.appendChild(again); }
      var del2 = el('button', { type: 'button', class: 'btn ghost', text: 'Löschen' }); del2.addEventListener('click', clearPlan); row.appendChild(del2);
      host.appendChild(row);
    }
  }

  /* ---------- Klettersteige ---------- */
  function index() { byId = {}; list.forEach(function (f) { byId[f.id] = f; }); }
  function post(url, body, ms) {
    var ctl = typeof AbortController === 'function' ? new AbortController() : null, timer = setTimeout(function () { if (ctl) ctl.abort(); }, ms);
    return fetch(url, { method: 'POST', body: body, headers: { 'Content-Type': 'application/x-www-form-urlencoded; charset=UTF-8' }, credentials: 'omit', referrerPolicy: 'no-referrer', signal: ctl ? ctl.signal : undefined })
      .then(function (r) { if (!r.ok) throw new Error('HTTP ' + r.status); return r.json(); })
      .then(function (j) { clearTimeout(timer); return j; }, function (e) { clearTimeout(timer); throw e; });
  }
  function overpass(k, query, ms) {                   // die Dienste der Reihe nach, bis einer antwortet; ohne query: alle Klettersteige
    k = k || 0;
    return post(ENDPOINTS[k], 'data=' + encodeURIComponent(query || QUERY), ms || 70000).then(function (j) {
      if (!j || !Array.isArray(j.elements)) throw new Error('unerwartete Antwort');
      return j.elements;
    }).catch(function (e) { if (k + 1 < ENDPOINTS.length) return overpass(k + 1, query, ms); throw e; });
  }
  function load(force) {
    if (!usable()) return Promise.resolve(false);
    if (loading) return loading;
    if (!force && state === 'ready') return Promise.resolve(true);
    var cache = force ? null : store.get('ferrata-data', null);
    if (cache && cache.v === VERSION && Array.isArray(cache.list) && cache.list.length && Date.now() - cache.at < KEEP_MS) {
      list = cache.list; loadedAt = cache.at; state = 'ready'; error = ''; index(); sync();
      return Promise.resolve(true);
    }
    if (!force && failedAt && Date.now() - failedAt < 10 * 60000) return Promise.resolve(false);          // die offenen Dienste nicht bestürmen
    state = 'loading'; error = ''; renderUi();
    loading = overpass().then(normalize).then(function (all) {
      if (!all.length) throw new Error('leer');
      list = all; loadedAt = Date.now(); state = 'ready'; failedAt = 0; index();
      store.set('ferrata-data', { v: VERSION, at: loadedAt, list: list });
      loading = null; sync(); return true;
    }).catch(function (e) {
      loading = null; failedAt = Date.now(); state = list.length ? 'ready' : 'error';
      error = 'Die Klettersteige sind im Moment nicht abrufbar' + (e && e.message ? ' (' + e.message + ')' : '') + '.';
      sync(); return false;
    });
    return loading;
  }
  function lineData() {
    var out = [];
    if (prefs.ferrata && state === 'ready') list.forEach(function (f) {
      f.parts.forEach(function (pts) { out.push({ type: 'Feature', geometry: { type: 'LineString', coordinates: pts }, properties: { id: f.id } }); });
    });
    return { type: 'FeatureCollection', features: out };
  }
  function pointData() {
    var out = [];
    if (prefs.ferrata && state === 'ready') list.forEach(function (f) {
      out.push({ type: 'Feature', geometry: { type: 'Point', coordinates: [f.lon, f.lat] }, properties: { id: f.id, label: f.name ? f.name + (f.scale ? ' (' + f.scale + ')' : '') : '', pri: f.name ? 0 : 1 } });
    });
    return { type: 'FeatureCollection', features: out };
  }
  function drawSymbol() {
    if (map.hasImage('ferrata')) return;
    app.addIcon('ferrata', app.drawIcon(26, 26, function (x) {
      x.beginPath(); x.arc(13, 13, 11, 0, 6.2832); x.fillStyle = '#ffffff'; x.fill();
      x.beginPath(); x.arc(13, 13, 9.6, 0, 6.2832); x.fillStyle = '#c2410c'; x.fill();
      // Leiter: zwei Holme, drei Sprossen
      x.strokeStyle = '#ffffff'; x.lineWidth = 1.7; x.lineCap = 'round';
      x.beginPath(); x.moveTo(9.4, 18.6); x.lineTo(11.4, 7.4); x.moveTo(14.6, 18.6); x.lineTo(16.6, 7.4);
      x.moveTo(10, 15.6); x.lineTo(15.1, 15.6); x.moveTo(10.5, 12.6); x.lineTo(15.7, 12.6); x.moveTo(11, 9.6); x.lineTo(16.2, 9.6); x.stroke();
    }));
  }
  function addFerrata() {
    if (map.getSource('ferrata')) return;
    drawSymbol();
    map.addSource('ferrata', { type: 'geojson', data: lineData(), attribution: 'Klettersteige: © <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener">OpenStreetMap</a>' });
    map.addSource('ferrata-pt', { type: 'geojson', data: pointData() });
    map.addLayer({ id: 'ferrata-casing', type: 'line', source: 'ferrata', minzoom: FERRATA_FROM, layout: { 'line-join': 'round', 'line-cap': 'round' },
      paint: { 'line-color': '#ffffff', 'line-opacity': 0.9, 'line-width': ['interpolate', ['linear'], ['zoom'], 8, 3.2, 12, 5.6, 15, 8.4] } }, before());
    map.addLayer({ id: 'ferrata-line', type: 'line', source: 'ferrata', minzoom: FERRATA_FROM, layout: { 'line-join': 'round', 'line-cap': 'butt' },
      paint: { 'line-color': '#c2410c', 'line-width': ['interpolate', ['linear'], ['zoom'], 8, 1.7, 12, 3.2, 15, 4.8], 'line-dasharray': [1.5, 0.9] } }, before());
    // Zeichen und Name: zuoberst im Stapel, damit Gipfel und Orte den Namen nicht verdrängen; der Name sucht sich Platz um das Zeichen
    map.addLayer({ id: 'ferrata-sym', type: 'symbol', source: 'ferrata-pt', minzoom: FERRATA_FROM,
      layout: { 'icon-image': 'ferrata', 'icon-size': ['interpolate', ['linear'], ['zoom'], 7.5, 0.66, 11, 0.9, 14, 1.06], 'icon-padding': 2, 'symbol-sort-key': ['get', 'pri'],
        'icon-allow-overlap': true,
        'text-field': ['step', ['zoom'], '', FERRATA_LBL_FROM, ['get', 'label']], 'text-font': [BOLD], 'text-size': ['interpolate', ['linear'], ['zoom'], FERRATA_LBL_FROM, 10.5, 14, 12.5],
        'text-variable-anchor': ['top', 'bottom', 'right', 'left'], 'text-radial-offset': 1.15, 'text-justify': 'auto', 'text-optional': true, 'text-max-width': 10, 'text-padding': 3 },
      paint: { 'text-color': '#9a3412', 'text-halo-color': 'rgba(255,255,255,0.96)', 'text-halo-width': 1.7, 'text-halo-blur': 0.3 } });
    if (app.extraHit) { app.extraHit.push('ferrata-sym'); app.extraHit.push('ferrata-line'); }
    addFerrataVt();
  }
  /* Ersatz, solange OpenStreetMap nicht antwortet: die Klettersteige aus den Vektordaten von swisstopo, mit ihrem Namen längs der Linie
   * (ohne Schwierigkeit, die kennt nur OpenStreetMap) */
  function addFerrataVt() {
    var src = app.swisstopoVt ? app.swisstopoVt() : null;
    if (!src || map.getLayer('ferrata-vt-line')) return;
    var vis = { visibility: 'none' };
    map.addLayer({ id: 'ferrata-vt-casing', type: 'line', source: src, 'source-layer': 'transportation', minzoom: 11, filter: ['==', ['get', 'class'], 'via_ferrata'],
      layout: Object.assign({ 'line-join': 'round', 'line-cap': 'round' }, vis), paint: { 'line-color': '#ffffff', 'line-opacity': 0.9, 'line-width': ['interpolate', ['linear'], ['zoom'], 11, 4.4, 15, 8.4] } }, before());
    map.addLayer({ id: 'ferrata-vt-line', type: 'line', source: src, 'source-layer': 'transportation', minzoom: 11, filter: ['==', ['get', 'class'], 'via_ferrata'],
      layout: Object.assign({ 'line-join': 'round', 'line-cap': 'butt' }, vis), paint: { 'line-color': '#c2410c', 'line-width': ['interpolate', ['linear'], ['zoom'], 11, 2.4, 15, 4.8], 'line-dasharray': [1.5, 0.9] } }, before());
    map.addLayer({ id: 'ferrata-vt-name', type: 'symbol', source: src, 'source-layer': 'transportation_name', minzoom: 12.5,
      filter: ['all', ['==', ['get', 'class'], 'via_ferrata'], ['has', 'name']],
      layout: Object.assign({}, LBL, vis, { 'symbol-spacing': 300, 'text-field': ['get', 'name'], 'text-font': [BOLD], 'text-size': 12 }),
      paint: { 'text-color': '#9a3412', 'text-halo-color': 'rgba(255,255,255,0.96)', 'text-halo-width': 1.7 } });
  }
  function ferrataVtVisibility() {
    var on = prefs.ferrata && foot() && state === 'error' && !vtFailed();
    ['ferrata-vt-casing', 'ferrata-vt-line', 'ferrata-vt-name'].forEach(function (id) { if (map.getLayer(id)) map.setLayoutProperty(id, 'visibility', on ? 'visible' : 'none'); });
  }
  function openFerrata(f, lngLat) {
    if (!f) return;
    var rows = [];
    if (f.scale) rows.push(['Schwierigkeit', f.scale + (/^K\d/.test(f.scale) ? ' (Hüsler-Skala K1 bis K6)' : '')]);
    rows.push(['Länge des Steigs', f.km < 1 ? L.int(Math.round(f.km * 100) * 10) + ' m' : L.dec(f.km, 1) + ' km']);
    var h = app.terrainAt({ lng: f.lon, lat: f.lat });
    if (h !== null && h !== undefined && isFinite(h)) rows.push(['Höhe am Steig', app.elevBoth(h)]);
    var node = app.popNode('Klettersteig', f.name || 'Klettersteig ohne Namen', rows, 'Quelle: OpenStreetMap. Angaben ohne Gewähr, Zustand und Sperrungen vor Ort prüfen.');
    node.appendChild(el('div', { class: 'row' }, [el('a', { class: 'btn', href: 'https://www.openstreetmap.org/way/' + encodeURIComponent(f.osm), target: '_blank', rel: 'noopener', text: 'Bei OpenStreetMap ansehen' })]));
    app.openPopup(lngLat || { lng: f.lon, lat: f.lat }, node, 12);
  }
  function showFerrata(id) {
    var go = function () {
      var f = byId[id]; if (!f) return false;
      toFoot();
      if (!prefs.ferrata) setOn('ferrata', true);
      app.flyToPoint(f.lon, f.lat, 13.6);
      setTimeout(function () { openFerrata(f); }, 80);
      return true;
    };
    if (state === 'ready') return Promise.resolve(go());
    return load(false).then(go);
  }

  /* ---------- Wanderrouten von Wanderland Schweiz ---------- */
  function findRoutes(q, signal) {
    q = String(q || '').trim();
    if (!usable() || !app.swisstopo() || q.length < 3) return Promise.resolve([]);
    return fetch(FIND + encodeURIComponent(q), { credentials: 'omit', signal: signal })
      .then(function (r) { return r.ok ? r.json() : null; })
      .then(function (j) { return routesOf(j && j.results).slice(0, 40); });
  }
  function addRouteLayers() {
    if (map.getSource('trails-route')) return;
    map.addSource('trails-route', { type: 'geojson', data: EMPTY, attribution: 'Wanderland: © ASTRA, SchweizMobil' });
    map.addLayer({ id: 'trails-route-casing', type: 'line', source: 'trails-route', layout: { 'line-join': 'round', 'line-cap': 'round' },
      paint: { 'line-color': '#ffffff', 'line-opacity': 0.95, 'line-width': ['interpolate', ['linear'], ['zoom'], 7, 4.5, 11, 7, 15, 10] } }, before());
    map.addLayer({ id: 'trails-route-line', type: 'line', source: 'trails-route', layout: { 'line-join': 'round', 'line-cap': 'round' },
      paint: { 'line-color': '#15803d', 'line-width': ['interpolate', ['linear'], ['zoom'], 7, 2.4, 11, 4, 15, 6] } }, before());
    if (app.extraHit) app.extraHit.push('trails-route-line');
  }
  function routeRows() {
    var rows = [], m = route0 && route0.m;
    if (route0.nr) rows.push(['Route', 'Wanderland Nr. ' + route0.nr]);
    if (route0.km) rows.push(['Länge', kmText(route0.km)]);
    if (m && m.up !== null) {
      rows.push(['Aufstieg / Abstieg', 'ca. ' + L.int(m.up) + ' m / ' + L.int(m.down) + ' m']);
      rows.push(['Höchster Punkt', app.elevBoth(m.max)]);
      rows.push(['Wanderzeit', 'ca. ' + hoursText(m.hours) + ' ohne Pausen']);
    }
    return rows;
  }
  function routeInfo(lngLat) {
    if (!route0) return;
    var node = app.popNode('Wanderroute', route0.title, routeRows(), 'Quelle: Wanderland Schweiz (ASTRA, SchweizMobil) über geo.admin.ch. Höhenmeter und Zeit: AlpiNav, aus dem Geländemodell.');
    var off = el('button', { type: 'button', class: 'btn', text: 'Route ausblenden' });
    off.addEventListener('click', function () { hideRoute(); app.closePopup(); });
    node.appendChild(el('div', { class: 'row' }, [off]));
    app.openPopup(lngLat || route0.at, node, 10);
  }
  function fitRoute() {
    if (!route0 || !route0.bbox) return;
    var b = route0.bbox, pad = app.panelPadding();
    if (!app.wide()) app.setPanel(false);
    app.cam.fit([[b[0], b[1]], [b[2], b[3]]], { padding: { top: 110, right: 70, bottom: app.wide() ? 90 : 130, left: (pad.left || 0) + 60 }, pitch: 40, bearing: 0, maxZoom: 13.5 }, 1900);
  }
  function measureRoute(r, g) {          // Höhenmeter und Zeit der Wanderroute, Teil für Teil
    var lines = linesOf(g).filter(function (l) { return l && l.length > 1; });
    return Promise.all(lines.map(measureLine)).then(function (ms) {
      if (route0 !== r) return;
      var m = { km: 0, up: 0, down: 0, max: -Infinity, min: Infinity, hours: 0, back: 0 };
      ms.forEach(function (x) {
        m.km += x.km; m.hours += x.hours; m.back += x.back;
        if (x.up === null) { m.up = null; return; }
        if (m.up !== null) { m.up += x.up; m.down += x.down; m.max = Math.max(m.max, x.max); m.min = Math.min(m.min, x.min); }
      });
      r.m = m; renderUi(); L.emit('trails', 'route-measured', true);
    });
  }
  function showRoute(id, title, nr) {
    if (!usable()) return Promise.resolve(false);
    toFoot();
    routeBusy = true; renderUi();
    return L.fetchJson(FEATURE + encodeURIComponent(id) + '?geometryFormat=geojson&sr=4326', 25000).then(function (j) {
      var f = j && j.feature, g = f && f.geometry;
      if (!g || (g.type !== 'LineString' && g.type !== 'MultiLineString')) throw new Error('keine Linie');
      var bbox = bboxOf(g); if (!bbox) throw new Error('leer');
      var first = g.type === 'LineString' ? g.coordinates : g.coordinates[0], mid = first[Math.floor(first.length / 2)];
      route0 = { id: String(id), title: title || 'Wanderroute', nr: nr || '', km: lineLength(g), bbox: bbox, at: { lng: mid[0], lat: mid[1] }, m: null };
      addRouteLayers();
      map.getSource('trails-route').setData({ type: 'FeatureCollection', features: [{ type: 'Feature', geometry: g, properties: { id: route0.id } }] });
      routeBusy = false; renderUi(); fitRoute();
      measureRoute(route0, g);
      L.emit('trails', 'route', true);
      return true;
    }).catch(function (e) {
      routeBusy = false; renderUi();
      app.notice('Die Wanderroute ist im Moment nicht abrufbar' + (e && e.message ? ' (' + e.message + ')' : '') + '.', 'trails-route');
      return false;
    });
  }
  function hideRoute() {
    route0 = null;
    if (map.getSource('trails-route')) map.getSource('trails-route').setData(EMPTY);
    renderUi(); L.emit('trails', 'route', false);
  }

  /* ---------- Schalter und Zustand ---------- */
  function sync() {
    if (!app) return;
    renderUi();
    if (!usable()) return;
    var f = foot();
    if (prefs.hike && f) { addOwn(); addVt(); }
    if (map.getLayer('trails-vt-casing')) vtVisibility();
    if ((prefs.hike && f && vtFailed()) || map.getSource('trails-hike')) { addHike(); map.setLayoutProperty('trails-hike', 'visibility', raster() ? 'visible' : 'none'); }
    if ((prefs.ferrata && f) || map.getSource('ferrata')) {
      addFerrata();
      map.getSource('ferrata').setData(lineData()); map.getSource('ferrata-pt').setData(pointData());
      ferrataVtVisibility();
    }
    hikeHint();
  }
  function setOn(kind, on) {
    if (kind !== 'hike' && kind !== 'ferrata') return;
    prefs[kind] = !!on; savePrefs();
    if (kind === 'hike' && !on) { clearSel(); if (app.closePopup) app.closePopup(); }
    if (kind === 'hike' && on) { hintSeen = false; hinted = false; }
    if (kind === 'ferrata' && prefs.ferrata && state !== 'ready' && foot()) load(false); else sync();
    L.emit('trails', kind, prefs[kind]);
  }
  function setKind(id, on) {
    if (!KIND[id]) return;
    prefs.kinds[id] = !!on; savePrefs();
    clearSel(); sync();
    if (plan.a && plan.b) computePlan();
    L.emit('trails', 'kinds', kindsOn());
  }
  function renderUi() {
    if (!ui.box) return;
    ui.hike.checked = prefs.hike; ui.ferrata.checked = prefs.ferrata;
    KINDS.forEach(function (k) { ui.kinds[k.id].checked = prefs.kinds[k.id]; ui.kinds[k.id].disabled = !prefs.hike || raster(); });
    ui.kindBox.hidden = !prefs.hike;
    var named = list.filter(function (f) { return !!f.name; }).length, lines = [];
    if (!usable()) lines.push('Im Artefakt gibt es keine Wanderwege und Klettersteige.');
    else {
      if (prefs.hike) {
        if (raster()) lines.push('Die Vektordaten von swisstopo kommen nicht: die Karte zeigt das Kartenbild der Wanderwege, ohne Antippen und Planen.');
        else if (map && map.getZoom() < VT_FROM) lines.push('Die Wanderwege erscheinen beim Heranzoomen.');
        else lines.push('Einen Weg antippen zeigt Länge, Höhenmeter und Wanderzeit.');
      }
      if (prefs.ferrata) lines.push(state === 'loading' ? 'Die Klettersteige werden geladen …' : state === 'error' ? error : state === 'ready' ? list.length + ' Klettersteige, Stand ' + L.localDay(loadedAt) + (error ? ' ' + error : '') : '');
      if (!prefs.hike && !prefs.ferrata) lines.push('Beide Ebenen sind ausgeschaltet. Einzelne Wanderrouten und Klettersteige findet auch das Suchfeld.');
    }
    ui.note.className = 'small ' + (state === 'error' && prefs.ferrata ? 'bad' : 'muted');
    ui.note.textContent = lines.filter(Boolean).join(' ');
    if (usable() && (prefs.hike || prefs.ferrata) && app.hintLink) { ui.note.appendChild(document.createTextNode(' ')); ui.note.appendChild(app.hintLink('wandern')); }
    ui.route.hidden = !route0 && !routeBusy;
    if (route0 || routeBusy) {
      ui.routeName.textContent = routeBusy && !route0 ? 'Wanderroute wird geladen …' : route0.title;
      var m = route0 && route0.m;
      ui.routeSub.textContent = route0 ? 'Wanderroute' + (route0.nr ? ' ' + route0.nr : '') + (route0.km ? ', ' + kmText(route0.km) : '') + (m && m.up !== null ? ', ca. ' + L.int(m.up) + ' m Aufstieg, ' + hoursText(m.hours) : '') : '';
      ui.routeShow.disabled = !route0; ui.routeHide.disabled = !route0;
    }
    var x = $('k-trails-x');
    if (x) { var n = kindsOn().length; x.textContent = !usable() ? '' : prefs.hike ? (n === KINDS.length ? 'alle Wege' : n ? n + ' von 3 Kategorien' : 'keine Kategorie') : prefs.ferrata ? 'nur Klettersteige' : 'aus'; }
  }
  function buildUi() {
    var host = $('trails-box'); if (!host) return;
    ui.box = host;
    ui.hike = el('input', { type: 'checkbox', id: 'trails-hike' }); ui.ferrata = el('input', { type: 'checkbox', id: 'trails-ferrata' });
    host.appendChild(el('div', { class: 'checks' }, [
      el('label', { title: 'Wanderwegnetz von swisstopo mit den drei Kategorien der Signalisation' }, [ui.hike, el('span', { text: 'Wanderwege' })]),
      el('label', { title: 'Klettersteige aus OpenStreetMap, mit Schwierigkeit, wo sie erfasst ist' }, [ui.ferrata, el('span', { text: 'Klettersteige' })])
    ]));
    ui.kinds = {};
    var kinds = el('div', { class: 'checks hike-kinds', role: 'group', 'aria-label': 'Kategorien auf der Karte und beim Planen' });
    ui.kindBox = el('div', { class: 'hike-kinds-wrap' }, [el('p', { class: 'grp-cap', text: 'Kategorien auf der Karte und beim Planen' }), kinds]);
    KINDS.forEach(function (k) {
      var box = el('input', { type: 'checkbox', id: 'trails-kind-' + k.id, 'data-kind': k.id });
      ui.kinds[k.id] = box;
      box.addEventListener('change', function () { setKind(k.id, box.checked); });
      kinds.appendChild(el('label', { class: 'hk-row' }, [box, el('i', { class: 'hk-sw hk-' + k.id, 'aria-hidden': 'true' }),
        el('span', { class: 'hk-t' }, [el('b', { text: k.name }), el('small', { text: k.marks + ' · ' + k.sac })])]));
    });
    host.appendChild(ui.kindBox);
    ui.routeName = el('b'); ui.routeSub = el('small');
    ui.routeShow = el('button', { type: 'button', class: 'btn', text: 'Zeigen' }); ui.routeHide = el('button', { type: 'button', class: 'btn ghost', text: 'Ausblenden' });
    ui.route = el('div', { class: 'trail-route', hidden: '' }, [el('div', { class: 'tr-text' }, [ui.routeName, ui.routeSub]), ui.routeShow, ui.routeHide]);
    host.appendChild(ui.route);
    ui.note = el('p', { id: 'trails-note', class: 'small muted', style: 'margin:8px 0 0' });
    host.appendChild(ui.note);
    ui.hike.addEventListener('change', function () { setOn('hike', ui.hike.checked); });
    ui.ferrata.addEventListener('change', function () { setOn('ferrata', ui.ferrata.checked); });
    ui.routeShow.addEventListener('click', function () { fitRoute(); });
    ui.routeHide.addEventListener('click', hideRoute);
    ui.plan = $('hike-box');
  }
  /* Der Weg unter dem Finger: der nächste Punkt der gezeichneten Wege, im Bild gemessen. Mit Gelände und Perspektive liegen gleich viele
   * Bildpunkte vorne und hinten im Bild ganz verschieden viele Meter auseinander: eine Toleranz in Metern traf hinten oft nicht, und es
   * kam «Punkt im Gelände». { d: Abstand in Bildpunkten, ll: [lon, lat] auf dem Weg } oder null */
  function pickTrail(x, y, r, layers) {
    var feats = [], best = null;
    try { feats = map.queryRenderedFeatures([[x - r, y - r], [x + r, y + r]], { layers: layers }); } catch (e) { return null; }
    feats.forEach(function (f) {
      var g = f.geometry || {}, lines = g.type === 'LineString' ? [g.coordinates] : g.type === 'MultiLineString' ? g.coordinates : [];
      lines.forEach(function (line) {
        var prev = null, pp = null;
        for (var i = 0; i < line.length; i++) {
          var q = map.project(line[i]);
          if (pp) {
            var dx = q.x - pp.x, dy = q.y - pp.y, l2 = dx * dx + dy * dy, t = l2 ? Math.max(0, Math.min(1, ((x - pp.x) * dx + (y - pp.y) * dy) / l2)) : 0;
            var d = Math.sqrt(Math.pow(pp.x + dx * t - x, 2) + Math.pow(pp.y + dy * t - y, 2));
            if (!best || d < best.d) best = { d: d, ll: [prev[0] + (line[i][0] - prev[0]) * t, prev[1] + (line[i][1] - prev[1]) * t] };
          }
          prev = line[i]; pp = q;
        }
      });
    });
    return best && best.d <= r * 1.5 ? best : null;
  }
  /* Weg unter der Maus aufleuchten lassen (nur mit Maus, höchstens einmal je Bild) */
  var hoverKey = '', hoverFrame = 0, hoverAt = null;
  function hoverTrail(f) {
    var key = f ? JSON.stringify(f.geometry.coordinates).slice(0, 200) + f.geometry.coordinates.length : '';
    if (key === hoverKey || !map.getSource('trails-hover')) return;
    hoverKey = key;
    map.getSource('trails-hover').setData(f ? { type: 'FeatureCollection', features: [{ type: 'Feature', geometry: f.geometry, properties: {} }] } : EMPTY);
  }
  function onHover(e) {
    hoverAt = e.point;
    if (hoverFrame) return;
    hoverFrame = requestAnimationFrame(function () {
      hoverFrame = 0;
      var p = hoverAt;
      if (!p || !foot() || !prefs.hike || raster() || !map.getLayer('trails-vt-casing') || map.isMoving()) { hoverTrail(null); return; }
      var layers = KINDS.filter(function (k) { return prefs.kinds[k.id]; }).map(function (k) { return k.layer; }), f = null;
      try { f = layers.length ? map.queryRenderedFeatures([[p.x - 9, p.y - 9], [p.x + 9, p.y + 9]], { layers: layers })[0] : null; } catch (err) { f = null; }
      hoverTrail(f && f.geometry && /LineString/.test(f.geometry.type) ? f : null);
    });
  }
  function onMapClick(ev) {
    if (ev.handled || ev.feature || !foot()) return;
    var x = ev.point.x, y = ev.point.y, box = [[x - 8, y - 8], [x + 8, y + 8]], reach = ev.touch ? 22 : 14;
    if (prefs.ferrata && map.getLayer('ferrata-sym')) {
      var f = map.queryRenderedFeatures(box, { layers: ['ferrata-sym', 'ferrata-line'] });
      if (f.length && byId[f[0].properties.id]) { ev.handled = true; openFerrata(byId[f[0].properties.id], f[0].layer.id === 'ferrata-sym' ? null : ev.lngLat); return; }
    }
    if (route0 && map.getLayer('trails-route-line') && map.queryRenderedFeatures(box, { layers: ['trails-route-line'] }).length) { ev.handled = true; routeInfo(ev.lngLat); return; }
    if (map.getLayer('huts-sym') && map.getLayoutProperty('huts-sym', 'visibility') !== 'none' && map.queryRenderedFeatures([[x - 9, y - 9], [x + 9, y + 9]], { layers: ['huts-sym'] }).length) return;          // eine Hütte geht dem Weg vor (huts.js)
    if (prefs.hike && map.getLayer('trails-vt-casing') && !raster()) {
      var layers = KINDS.filter(function (k) { return prefs.kinds[k.id]; }).map(function (k) { return k.layer; });
      var hit = layers.length ? pickTrail(x, y, reach, layers) : null;
      if (hit && openSection({ lng: hit.ll[0], lat: hit.ll[1] }, 25)) { ev.handled = true; return; }
    }
    if (sel) clearSel();
  }
  function init(a) {
    app = a; map = a.map;
    buildUi();
    renderPlan();
    if (!usable()) { renderUi(); return; }
    map.on('zoomend', function () { hikeHint(); if (prefs.hike) renderUi(); });
    L.on('map-click', onMapClick);
    map.on('mousemove', onHover);
    map.on('mouseout', function () { hoverAt = null; hoverTrail(null); });
    map.on('movestart', function () { hoverTrail(null); });
    L.on('mode', function () { clearSel(); if (prefs.ferrata && foot() && state !== 'ready') load(false); else sync(); if (foot() && plan.a && plan.b && !plan.res && !plan.busy) computePlan(); });
    L.on('swisstopo-vt', function () { sync(); if (foot() && plan.a && plan.b && !plan.res && !plan.busy) computePlan(); });
    if (prefs.ferrata && foot()) load(false); else sync();
    drawPlan();
    if (foot() && plan.a && plan.b) computePlan();
  }
  L.onApp(init);

  /* Was das Fenster des angetippten Abschnitts zusätzlich weiss, für Prüfungen: je Quelle 'ok' oder 'fail', solange sie lädt, fehlt der Eintrag */
  function infoState(I) {
    if (!I) return null;
    return { title: sectionTitle(I), ends: I.ends, near: I.near, state: I.state, snow: I.snow, routes: I.routes ? I.routes.map(function (r) { return { id: r.id, nr: r.nr, title: r.title }; }) : null,
      closures: I.closures ? I.closures.map(function (c) { return { type: c.type, title: c.title, closed: c.closed, url: c.url }; }) : null,
      osm: I.osm ? { name: I.osm.name, sac: I.osm.sac, marks: I.osm.marks, hazards: I.osm.hazards, seasonal: I.osm.seasonal, closed: I.osm.closed, routes: I.osm.routes.map(function (r) { return r.name; }) } : null,
      photos: I.photos ? I.photos.map(function (f) { return { title: f.title, by: f.by, license: f.license, m: Math.round(f.m) }; }) : null };
  }
  api.state = function () {
    return { hike: prefs.hike, ferrata: prefs.ferrata, kinds: kindsOn(), raster: !!(app && usable() && raster()), state: state, error: error, count: list.length, at: loadedAt, wms: hike.wms,
      route: route0 ? { id: route0.id, title: route0.title, nr: route0.nr, km: route0.km, m: route0.m ? { up: route0.m.up, down: route0.m.down, hours: route0.m.hours } : null } : null,
      section: sel ? { kind: sel.sec.kind, km: sel.sec.km, at: sel.at, m: sel.m ? { up: sel.m.up, down: sel.m.down, max: sel.m.max, min: sel.m.min, hours: sel.m.hours, back: sel.m.back } : null, info: infoState(sel.info) } : null,
      plan: { a: plan.a, b: plan.b, busy: plan.busy, err: plan.err, res: plan.res ? { km: plan.res.km, parts: plan.res.parts, n: plan.res.pts.length, m: { up: plan.res.m.up, down: plan.res.m.down, max: plan.res.m.max, min: plan.res.m.min, hours: plan.res.m.hours, back: plan.res.m.back } } : null } };
  };
  api.set = setOn; api.setKind = setKind;
  api.overpass = function (query, ms) { return overpass(0, query, ms); };          // Abfrage bei OpenStreetMap für andere Teile der App (Flugplätze in 3D)
  api.ferratas = function () { return list.map(function (f) { return { id: f.id, name: f.name, scale: f.scale, km: f.km, lon: f.lon, lat: f.lat }; }); };
  api.ferratasReady = function () { return state === 'ready' || !usable(); };
  api.loadFerratas = function () { return load(false); };
  api.reload = function () { return load(true); };
  api.showFerrata = showFerrata; api.findRoutes = findRoutes; api.showRoute = showRoute; api.hideRoute = hideRoute;
  api.openSection = openSection; api.planEnd = planEnd; api.clearPlan = clearPlan; api.reversePlan = reversePlan; api.computePlan = computePlan;
  api.net = function () { return graph(mapPieces().pieces); };
  return api;
});
