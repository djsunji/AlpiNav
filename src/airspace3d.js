/* AlpiNav – Lufträume in 3D (window.AlpiAirspace3D).
 *
 * Kontrollzonen, Nahkontrollbezirke und Fluginformationszonen des BAZL als durchscheinende Körper zwischen ihrer Unter- und
 * Obergrenze: eine Bodenplatte auf der Untergrenze, Wände, die nach oben verblassen, und bei tiefen Lufträumen ein Deckel.
 * Die Umrisse und Grenzen kommen von geo.admin.ch und werden für einige Tage im Browser aufbewahrt.
 * Gezeichnet wird über mesh3d.js (Flächen) und route3d.js (Kanten); die Beschriftung hängt an den Körpern in der Luft. */
(function () {
  'use strict';
  var L = window.AlpiLib, A = window.AlpiAirspace, M = window.AlpiMesh3D, R = window.AlpiRoute3D;
  var el = L.el, int = L.int, store = L.store, M2FT = L.M2FT, clamp = L.clamp;
  var API = 'https://api3.geo.admin.ch/rest/services/api/MapServer/identify';
  var CLASSES = [
    { id: 'ctr', cls: 'CTR', label: 'Kontrollzonen', hint: 'CTR', layer: 'ch.bazl.luftraeume-kontrollzonen', color: '#d81b60' },
    { id: 'tma', cls: 'TMA', label: 'Nahkontrollbezirke', hint: 'TMA', layer: 'ch.bazl.luftraeume-nahkontrollbezirke', color: '#2563eb' },
    { id: 'fiz', cls: 'FIZ', label: 'Fluginformationszonen', hint: 'FIZ', layer: 'ch.bazl.luftraeume-fluginformationszonen', color: '#0f9d7a' }
  ];
  var BY_CLS = {}; CLASSES.forEach(function (c) { BY_CLS[c.cls] = c; });
  var LIMITS = [{ ft: 6000, label: 'bis 6000 ft' }, { ft: 10000, label: 'bis 10 000 ft' }, { ft: 99999, label: 'alle' }];
  var CAP_M = 19500 / M2FT, LID_MAX_M = 13000 / M2FT, KEEP_MS = 3 * 24 * 3600000, VERSION = 1, MAX_RING = 150;
  var app = null, map = null, feats = [], state = 'idle', error = '', loadedAt = 0, labels = null, pool = [], lastLabels = 0, ui = {};
  var saved = store.get('airspace3d', {}) || {};
  var prefs = { on: saved.on !== false, ctr: saved.ctr !== false, tma: saved.tma !== false, fiz: saved.fiz !== false, max: [6000, 10000, 99999].indexOf(saved.max) >= 0 ? saved.max : 10000 };
  function savePrefs() { store.set('airspace3d', prefs); }

  /* ---------- Daten ---------- */
  function nice(name, type) {
    var s = String(name || '').replace(new RegExp('^' + type + '\\s+'), '');
    return s.toLowerCase().replace(/(^|[\s\-\/(.])([a-zäöü])/g, function (m, a, b) { return a + b.toUpperCase(); }).replace(/\b(\d+)([a-z])\b/g, function (m, d, c) { return d + c.toUpperCase(); })
      .replace(/\bSector\b/g, 'Sektor').replace(/\bPart\b/g, 'Teil');
  }
  function cleanRing(ring) {
    var out = [];
    (ring || []).forEach(function (c) {
      if (!c || !isFinite(c[0]) || !isFinite(c[1])) return;
      var p = [Math.round(c[0] * 1e5) / 1e5, Math.round(c[1] * 1e5) / 1e5], q = out[out.length - 1];
      if (!q || q[0] !== p[0] || q[1] !== p[1]) out.push(p);
    });
    if (out.length > 1 && out[0][0] === out[out.length - 1][0] && out[0][1] === out[out.length - 1][1]) out.pop();
    return out;
  }
  /* Umriss ausdünnen (Douglas-Peucker ohne Rekursion): die Kreisbögen der Lufträume kommen mit sehr vielen Punkten.
   * tol in Grad Breite; k gleicht die Längengrade an. pts ist der geschlossene Zug mit doppeltem Schlusspunkt. */
  function dp(pts, tol, k) {
    var n = pts.length, keep = new Uint8Array(n), far = 0, fd = -1, i;
    for (i = 1; i < n - 1; i++) { var ux = (pts[i][0] - pts[0][0]) * k, uy = pts[i][1] - pts[0][1], ud = ux * ux + uy * uy; if (ud > fd) { fd = ud; far = i; } }
    keep[0] = 1; keep[far] = 1;
    var stack = [[0, far], [far, n - 1]];
    while (stack.length) {
      var s = stack.pop(), a = pts[s[0]], b = pts[s[1]], worst = 0, at = -1;
      var bx = (b[0] - a[0]) * k, by = b[1] - a[1], len2 = bx * bx + by * by;
      for (i = s[0] + 1; i < s[1]; i++) {
        var px = (pts[i][0] - a[0]) * k, py = pts[i][1] - a[1], t = len2 ? clamp((px * bx + py * by) / len2, 0, 1) : 0, ex = px - bx * t, ey = py - by * t, e = ex * ex + ey * ey;
        if (e > worst) { worst = e; at = i; }
      }
      if (at > 0 && worst > tol * tol) { keep[at] = 1; stack.push([s[0], at]); stack.push([at, s[1]]); }
    }
    var out = [];
    for (i = 0; i < n - 1; i++) if (keep[i]) out.push(pts[i]);
    return out;
  }
  function thin(ring) {          // auf 20 m genau, bei sehr langen Umrissen gröber, bis höchstens MAX_RING Punkte bleiben
    if (ring.length < 8) return ring;
    var k = Math.cos(ring[0][1] * Math.PI / 180), pts = ring.concat([ring[0]]), tol = 20 / 111320, out = dp(pts, tol, k);
    for (var round = 0; round < 10 && out.length > MAX_RING; round++) { tol *= 1.7; out = dp(pts, tol, k); }
    return out.length >= 3 ? out : ring;
  }
  function centroid(ring) {
    var a = 0, x = 0, y = 0;
    for (var i = 0; i < ring.length; i++) { var p = ring[i], q = ring[(i + 1) % ring.length], k = p[0] * q[1] - q[0] * p[1]; a += k; x += (p[0] + q[0]) * k; y += (p[1] + q[1]) * k; }
    if (Math.abs(a) < 1e-12) return ring[0].slice();
    return [x / (3 * a), y / (3 * a)];
  }
  function ringArea(ring) { var a = 0; for (var i = 0; i < ring.length; i++) { var p = ring[i], q = ring[(i + 1) % ring.length]; a += p[0] * q[1] - q[0] * p[1]; } return Math.abs(a) / 2; }
  /* Antwort von geo.admin.ch in die eigene, knappe Form bringen */
  function normalize(rows, c) {
    var out = [];
    (rows || []).forEach(function (r) {
      var p = r.properties || r.attributes || {}, g = r.geometry;
      if (!g || !g.coordinates) return;
      var polys = (g.type === 'Polygon' ? [g.coordinates] : g.type === 'MultiPolygon' ? g.coordinates : [])
        .map(function (rings) { return rings.map(cleanRing).filter(function (x) { return x.length >= 3; }).map(thin); }).filter(function (x) { return x.length; });
      if (!polys.length) return;
      var lo = [p.loli_value, p.loli_type], hi = [p.upli_value, p.upli_type];
      if (!isFinite(+lo[0]) || !isFinite(+hi[0])) return;
      out.push({ c: c.cls, n: nice(p.name, c.cls), d: String(p.designator || ''), lo: [+lo[0], String(lo[1] || '')], hi: [+hi[0], String(hi[1] || '')], p: polys });
    });
    return out;
  }
  /* Punkt im Innern für die Beschriftung: auf der Breite des Schwerpunkts die längste Strecke, die im Luftraum liegt, davon die Mitte.
   * Bei Ringen und Hufeisen (ein Nahkontrollbezirk um eine Kontrollzone) läge der Schwerpunkt selbst im Loch oder ausserhalb. */
  function inner(rings, c) {
    var y = c[1], xs = [], best = null;
    rings.forEach(function (ring) {
      for (var i = 0; i < ring.length; i++) {
        var p = ring[i], q = ring[(i + 1) % ring.length];
        if ((p[1] > y) !== (q[1] > y)) xs.push(p[0] + (y - p[1]) / (q[1] - p[1]) * (q[0] - p[0]));
      }
    });
    xs.sort(function (a, b) { return a - b; });
    for (var k = 0; k + 1 < xs.length; k += 2) { var w = xs[k + 1] - xs[k]; if (!best || w > best[1]) best = [(xs[k] + xs[k + 1]) / 2, w]; }
    return best ? [best[0], y] : c;
  }
  function prepare(list) {       // abgeleitete Grössen je Luftraum
    return list.map(function (f, i) {
      var big = f.p[0], x0 = 180, y0 = 90, x1 = -180, y1 = -90;
      f.p.forEach(function (rings) { if (ringArea(rings[0]) > ringArea(big[0])) big = rings; rings[0].forEach(function (c) { x0 = Math.min(x0, c[0]); y0 = Math.min(y0, c[1]); x1 = Math.max(x1, c[0]); y1 = Math.max(y1, c[1]); }); });
      var center = centroid(big[0]);
      return { i: i, cls: f.c, name: f.n, id: f.d, lo: A.limit(f.lo[0], f.lo[1]), hi: A.limit(f.hi[0], f.hi[1]), polys: f.p, center: center, at: inner(big, center), bbox: [x0, y0, x1, y1], ground: null, gnd: null, raw: f };
    });
  }
  function fetchLayer(c, offset) {
    var url = API + '?geometryType=esriGeometryEnvelope&geometry=5.9,45.8,10.5,47.9&sr=4326&layers=all:' + c.layer + '&tolerance=0&returnGeometry=true&geometryFormat=geojson&lang=de&limit=200&offset=' + offset;
    return L.fetchJson(url, 40000).then(function (j) {
      var rows = (j && j.results) || [];
      if (rows.length >= 200 && offset < 800) return fetchLayer(c, offset + 200).then(function (more) { return rows.concat(more); });
      return rows;
    });
  }
  function usable() { return !!app && !app.artifact && !!M && !!R && !!A; }
  function load(force) {
    if (!usable()) return Promise.resolve(false);
    if (state === 'loading') return Promise.resolve(false);
    var cache = force ? null : store.get('airspace3d-data', null);
    if (cache && cache.v === VERSION && Array.isArray(cache.feats) && cache.feats.length && Date.now() - cache.at < KEEP_MS) {
      feats = prepare(cache.feats); loadedAt = cache.at; state = 'ready'; error = '';
      ground(); sync(); return Promise.resolve(true);
    }
    state = 'loading'; error = ''; renderUi();
    return Promise.all(CLASSES.map(function (c) { return fetchLayer(c, 0).then(function (rows) { return normalize(rows, c); }); })).then(function (parts) {
      var all = [].concat.apply([], parts);
      if (!all.length) throw new Error('leer');
      feats = prepare(all); loadedAt = Date.now(); state = 'ready';
      store.set('airspace3d-data', { v: VERSION, at: loadedAt, feats: all });
      ground(); sync(); return true;
    }).catch(function (e) {
      state = feats.length ? 'ready' : 'error';
      error = 'Die Lufträume sind im Moment nicht abrufbar' + (e && e.message ? ' (' + e.message + ')' : '') + '.';
      sync(); return false;
    });
  }
  /* Grenzen über Grund brauchen die Geländehöhe: einmal je Luftraum in dessen Mitte nachschlagen */
  function ground() {
    var D = window.AlpiDem;
    if (!D || !D.ready()) return;
    var need = feats.filter(function (f) { return f.ground === null && ((f.lo.ref === 'AGL' && f.lo.v > 0) || f.hi.ref === 'AGL'); });
    if (!need.length) return;
    Promise.all(need.map(function (f) { return D.sample(f.center[0], f.center[1]).then(function (h) { if (h !== null && isFinite(h)) f.ground = h; }).catch(function () { /* Schätzung bleibt */ }); })).then(sync);
  }

  /* ---------- Höhen ---------- */
  function loM(f) {              // Untergrenze in m ü. M., null = Boden
    if (f.lo.ref === 'AGL') return f.lo.v === 0 ? null : (f.ground === null ? 450 : f.ground) + f.lo.v / M2FT;
    return f.lo.ft === null ? null : f.lo.ft / M2FT;
  }
  function hiM(f) {
    if (f.hi.ref === 'AGL') return (f.ground === null ? 450 : f.ground) + f.hi.v / M2FT;
    return f.hi.ft === null ? CAP_M : f.hi.ft / M2FT;
  }
  function floorFt(f) { var m = loM(f); return m === null ? 0 : m * M2FT; }
  function shown(f) { return prefs[BY_CLS[f.cls].id] && floorFt(f) < prefs.max; }
  function limitText(l) { return l.ref === 'AGL' ? (l.v === 0 ? 'Boden' : int(l.v) + ' ft über Grund') : l.ref === 'FL' ? l.text : int(l.v) + ' ft'; }
  function rangeText(f) { return limitText(f.lo) + ' – ' + limitText(f.hi); }

  /* ---------- Körper bauen ---------- */
  function rgb(hex) { var n = parseInt(hex.slice(1), 16); return [(n >> 16) & 255, (n >> 8) & 255, n & 255]; }
  function build() {
    var walls = M.builder(3), lids = M.builder(0), lines = [], foot = [];
    feats.forEach(function (f) {
      if (!shown(f)) return;
      var c = BY_CLS[f.cls], col = rgb(c.color), lo = loM(f), top = hiM(f), open = top > CAP_M - 1, hi = Math.min(top, CAP_M), base = lo === null ? 0 : lo;
      if (hi - base < 30) return;
      var lidTop = !open && hi <= LID_MAX_M, levels;
      if (lo !== null) { levels = [[lo, 0.40]]; if (hi - lo > 950) levels.push([lo + 700, 0.11]); levels.push([hi, lidTop ? 0.24 : 0.02]); }
      else { levels = [[0, 0.09]]; if (hi > 650) levels.push([hi - 450, 0.13]); levels.push([hi, lidTop ? 0.42 : 0.05]); }
      f.polys.forEach(function (rings) {
        rings.forEach(function (ring, ri) {
          var n = ring.length, u = 0, prev = null, first = -1, i, k;
          walls.room((n + 1) * levels.length);
          for (i = 0; i <= n; i++) {
            var p = ring[i % n];
            if (prev) u += L.hav(prev, p) * 1000;
            var at = -1;
            for (k = 0; k < levels.length; k++) { var id = walls.v(p[0], p[1], levels[k][0], u, 0, [col[0], col[1], col[2], levels[k][1]]); if (k === 0) at = id; }
            if (first < 0) first = at;
            if (i > 0) for (k = 0; k < levels.length - 1; k++) walls.quad(at - levels.length + k, at + k, at - levels.length + k + 1, at + k + 1);
            prev = p;
          }
          var loop = ring.concat([ring[0]]);
          if (lo !== null) lines.push({ id: 'as:' + f.i, pts: loop.map(function (q) { return [q[0], q[1], lo, null]; }), color: c.color, width: 0.85, casing: 0.75, light: true, ghost: 0 });
          if (lidTop) lines.push({ id: 'as:' + f.i, pts: loop.map(function (q) { return [q[0], q[1], hi, null]; }), color: c.color, width: lo === null ? 0.85 : 0.55, casing: lo === null ? 0.75 : 0.5, light: true, ghost: 0 });
          if (lo === null && ri === 0) foot.push({ type: 'Feature', geometry: { type: 'LineString', coordinates: loop }, properties: { cls: f.cls, color: c.color } });
          if (ri > 0) return;                                           // Platten nur für den äusseren Umriss
          var tris = ring.tris || (ring.tris = M.triangulate(ring)), plate = function (alt, alpha) {
            lids.room(n);
            var b0 = lids.count();
            ring.forEach(function (q) { lids.v(q[0], q[1], alt, 0, 0, [col[0], col[1], col[2], alpha]); });
            for (var t = 0; t < tris.length; t += 3) lids.tri(b0 + tris[t], b0 + tris[t + 1], b0 + tris[t + 2]);
          };
          if (lo !== null) plate(lo, f.cls === 'TMA' ? 0.13 : 0.17);
          if (lidTop) plate(hi, lo === null ? 0.17 : 0.07);
        });
      });
    });
    return { meshes: lids.done().concat(walls.done()), lines: lines, foot: foot };
  }
  function visible() { return usable() && prefs.on && state === 'ready' && !!app.dem() && (!app.mode || app.mode() === 'luft'); }          // zu Fuss keine Lufträume
  /* In der Übersicht bleiben die Körper weg: dort wären sie nur ein Gewirr von Kanten. Sie erscheinen, sobald man hineinzoomt. */
  var FROM_ZOOM = 6.3, drawn = false;
  function near() { return map.getZoom() >= FROM_ZOOM; }
  function sync() {
    if (!app) return;
    renderUi();
    if (!M || !R) return;
    var on = visible() && near();
    drawn = on;
    if (!on) { M.clear('airspace'); R.set('airspace', []); setFoot([]); hideLabels(); return; }
    var b = build();
    M.set('airspace', b.meshes, { z: 10, opacity: opacityFor(map.getZoom()), fade: true });          // Deckel und Wände nahe der Kamera verblassen
    R.set('airspace', b.lines);
    R.style('airspace', { width: 1, ghost: false });
    setFoot(b.foot);
    placeLabels(true);
  }
  function opacityFor(z) { return clamp(0.55 + (z - 6.5) / 2.5 * 0.45, 0.55, 1) * (document.body.classList.contains('flying') ? 0.8 : 1); }
  function setFoot(features) {
    if (!map.getSource('airspace-foot')) {
      if (!features.length) return;
      map.addSource('airspace-foot', { type: 'geojson', data: { type: 'FeatureCollection', features: [] } });
      map.addLayer({ id: 'airspace-foot', type: 'line', source: 'airspace-foot', layout: { 'line-join': 'round' },
        paint: { 'line-color': ['get', 'color'], 'line-width': ['interpolate', ['linear'], ['zoom'], 6, 0.8, 12, 1.8], 'line-dasharray': [3, 2], 'line-opacity': 0.75 } }, map.getLayer('route-glow') ? 'route-glow' : undefined);
    }
    map.getSource('airspace-foot').setData({ type: 'FeatureCollection', features: features });
  }

  /* ---------- Beschriftung in der Luft ---------- */
  function hideLabels() { pool.forEach(function (n) { n.hidden = true; }); }
  function labelNode(k) {
    while (pool.length <= k) {
      var n = el('button', { type: 'button', class: 'as-label', hidden: '' }, [el('b'), el('span')]);
      n.addEventListener('click', function (ev) { ev.stopPropagation(); var f = feats[+this.getAttribute('data-i')]; if (f) openInfo(f, { lng: f.at[0], lat: f.at[1] }); });
      labels.appendChild(n); pool.push(n);
    }
    return pool[k];
  }
  /* Höhe der Schrift: mitten im sichtbaren Teil des Körpers. Vom Boden aus halbwegs zur Obergrenze, bei einem Luftraum mit
   * Untergrenze knapp darüber, weil der Körper dort am dichtesten gezeichnet ist. */
  function labelAlt(f) {
    var lo = loM(f), hi = Math.min(hiM(f), CAP_M);
    if (lo !== null) return lo + Math.min(350, Math.max(0, hi - lo) / 2);
    if (f.gnd === null) { var h = f.ground; if (h === null) { try { h = app.terrainAt({ lng: f.at[0], lat: f.at[1] }); } catch (e) { h = null; } } if (h !== null && isFinite(h)) f.gnd = h; }
    var g = f.gnd === null ? 450 : f.gnd;
    return g + Math.max(60, (hi - g) / 2);
  }
  function placeLabels(force) {
    if (!labels) return;
    var now = Date.now();
    if (!force && now - lastLabels < 70) return;
    lastLabels = now;
    if (!visible() || map.getZoom() < 7.6 || document.body.classList.contains('flying')) { hideLabels(); return; }
    var box = map.getContainer(), W = box.clientWidth, H = box.clientHeight, pad = app.panelPadding(), cand = [];
    var cx = (W + pad.left) / 2, cy = H / 2, fd = R.fade ? R.fade() : [-2, -1], wMin = (fd[0] + fd[1]) / 2;
    feats.forEach(function (f) {
      if (!shown(f)) return;
      var p = R.project(f.at[0], f.at[1], labelAlt(f));
      if (!p || !p.front || p.w < wMin || p.x < pad.left + 50 || p.x > W - 70 || p.y < 70 || p.y > H - 70) return;
      cand.push({ f: f, x: p.x, y: p.y, pri: (f.cls === 'TMA' ? 1e7 : 0) + (p.x - cx) * (p.x - cx) + (p.y - cy) * (p.y - cy) });
    });
    cand.sort(function (a, b) { return a.pri - b.pri; });
    var placed = [], k = 0;
    cand.some(function (c) {
      var title = c.f.cls + ' ' + c.f.name, sub = rangeText(c.f), w = Math.max(title.length * 7.2, sub.length * 5.9) + 10, h = 30;
      var r = [c.x - w / 2, c.y - h / 2, c.x + w / 2, c.y + h / 2];
      if (placed.some(function (q) { return r[0] < q[2] + 6 && r[2] > q[0] - 6 && r[1] < q[3] + 4 && r[3] > q[1] - 4; })) return false;
      placed.push(r);
      var n = labelNode(k++);
      if (n.getAttribute('data-i') !== String(c.f.i)) {
        n.setAttribute('data-i', String(c.f.i)); n.firstChild.textContent = title; n.lastChild.textContent = sub;
        n.className = 'as-label ' + BY_CLS[c.f.cls].id; n.title = title + ', ' + sub;
      }
      n.style.transform = 'translate(' + Math.round(c.x) + 'px,' + Math.round(c.y) + 'px) translate(-50%,-50%)';
      n.hidden = false;
      return k >= 16;
    });
    for (; k < pool.length; k++) pool[k].hidden = true;
  }

  /* ---------- Auskunft ---------- */
  function openInfo(f, lngLat) {
    var lo = loM(f), hi = hiM(f), rows = [
      ['Untergrenze', limitText(f.lo) + (lo !== null && f.lo.ref !== 'AMSL' ? ' (rund ' + int(Math.round(lo * M2FT / 100) * 100) + ' ft über Meer)' : lo !== null ? ' (' + int(lo) + ' m)' : '')],
      ['Obergrenze', limitText(f.hi) + (f.hi.ref === 'FL' ? ' (rund ' + int(Math.round(hi / 10) * 10) + ' m)' : f.hi.ref === 'AMSL' ? ' (' + int(hi) + ' m)' : '')],
      ['Kennung', f.id]];
    var node = app.popNode('Luftraum ' + f.cls, f.cls + ' ' + f.name, rows, 'BAZL über geo.admin.ch. ');
    if (app.hintLink) node.querySelector('.src').appendChild(app.hintLink('luftraeume'));
    app.openPopup(lngLat, node, 10);
  }
  function hitAt(point) {
    if (!visible() || !drawn) return null;
    var h = R.hit(point, { groups: ['airspace'], tol: 6 });
    if (!h || String(h.id).indexOf('as:') !== 0) return null;
    return feats[+String(h.id).slice(3)] || null;
  }

  /* ---------- Bedienung ---------- */
  function renderUi() {
    if (!ui.box) return;
    ui.on.checked = prefs.on;
    CLASSES.forEach(function (c) { ui[c.id].checked = prefs[c.id]; ui[c.id].disabled = !prefs.on; });
    Array.prototype.forEach.call(ui.seg.querySelectorAll('button'), function (b) { b.setAttribute('aria-pressed', String(+b.getAttribute('data-max') === prefs.max)); b.disabled = !prefs.on; });
    var n = feats.filter(shown).length;
    ui.note.className = 'small ' + (state === 'error' ? 'bad' : 'muted');
    ui.note.textContent = !usable() ? 'Im Artefakt gibt es keine Lufträume in 3D.' : !app.dem() ? 'Ohne 3D-Gelände werden die Lufträume nicht als Körper gezeigt.' : !prefs.on ? '' :
      state === 'loading' ? 'Die Lufträume werden geladen …' : state === 'error' ? error :
      state === 'ready' ? n + ' von ' + feats.length + ' Lufträumen des BAZL, Stand ' + L.localDay(loadedAt) + (error ? ' ' + error : '') : '';
    if (usable() && prefs.on && state === 'ready' && app.hintLink) { ui.note.appendChild(document.createTextNode(' ')); ui.note.appendChild(app.hintLink('luftraeume')); }
  }
  function buildUi() {
    var host = L.$('airspace3d-box'); if (!host) return;
    ui.box = host;
    ui.on = el('input', { type: 'checkbox', id: 'as3d-on' });
    var checks = el('div', { class: 'checks' }, [el('label', { class: 'check' }, [ui.on, el('span', { text: 'Lufträume in 3D zeigen' })])]);
    CLASSES.forEach(function (c) {
      ui[c.id] = el('input', { type: 'checkbox', 'data-cls': c.id });
      checks.appendChild(el('label', { class: 'check sub' }, [ui[c.id], el('i', { class: 'swatch', style: 'background:' + c.color }), el('span', { text: c.label }), el('small', { text: c.hint })]));
      ui[c.id].addEventListener('change', function () { prefs[c.id] = ui[c.id].checked; savePrefs(); sync(); });
    });
    ui.seg = el('div', { class: 'seg compact', role: 'group', 'aria-label': 'Lufträume nach ihrer Untergrenze wählen', style: 'flex:1' },
      LIMITS.map(function (l) { return el('button', { type: 'button', 'data-max': String(l.ft), text: l.label }); }));
    ui.note = el('p', { class: 'small muted', style: 'margin:8px 0 0' });
    host.appendChild(checks);
    host.appendChild(el('div', { class: 'slider' }, [el('span', { text: 'Untergrenze' }), ui.seg]));
    host.appendChild(ui.note);
    ui.on.addEventListener('change', function () { setOn(ui.on.checked); });
    ui.seg.addEventListener('click', function (e) { var b = e.target.closest ? e.target.closest('button') : null; if (!b) return; prefs.max = +b.getAttribute('data-max'); savePrefs(); sync(); });
  }
  function setOn(on) {
    prefs.on = !!on; savePrefs();
    if (prefs.on && state !== 'ready' && state !== 'loading') load(false); else sync();
    L.emit('airspace3d', prefs.on);
  }

  function init(a) {
    app = a; map = a.map;
    buildUi();
    if (!usable()) { renderUi(); return; }
    labels = el('div', { class: 'as-labels' });
    map.getContainer().appendChild(labels);
    map.on('render', function () { placeLabels(false); });
    map.on('moveend', function () { placeLabels(true); });
    map.on('zoom', function () {
      if (!visible()) return;
      if (near() !== drawn) sync(); else if (drawn) M.style('airspace', { opacity: opacityFor(map.getZoom()) });
    });
    L.on('flying', function () { setTimeout(function () { if (visible() && drawn) M.style('airspace', { opacity: opacityFor(map.getZoom()) }); placeLabels(true); }, 0); });
    L.on('mode', function () { sync(); placeLabels(true); });
    L.on('map-click', function (ev) {
      if (ev.handled || ev.feature) return;
      var f = hitAt(ev.point);
      if (f) { ev.handled = true; openInfo(f, ev.lngLat); }
    });
    if (app.extraTest) app.extraTest.push(function (point) { return !!hitAt(point); });
    if (prefs.on) load(false); else renderUi();
  }
  L.onApp(init);

  window.AlpiAirspace3D = {
    classes: CLASSES, prefs: prefs, set: setOn, reload: function () { return load(true); },
    state: function () { return { on: prefs.on, state: state, error: error, count: feats.length, shown: feats.filter(shown).length, drawn: drawn, at: loadedAt, max: prefs.max, labels: pool.filter(function (n) { return !n.hidden; }).length }; },
    list: function () { return feats.map(function (f) { return { i: f.i, cls: f.cls, name: f.name, id: f.id, lo_m: loM(f), hi_m: hiM(f), range: rangeText(f), center: f.center, at: f.at, labelAlt: labelAlt(f), shown: shown(f) }; }); },
    normalize: normalize, hitAt: hitAt, open: function (i) { var f = feats[i]; if (f) openInfo(f, { lng: f.at[0], lat: f.at[1] }); }
  };
})();
