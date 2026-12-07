/* AlpiNav – Routen in 3D (window.AlpiRoute3D): Linien auf ihrer Flughöhe über dem Gelände.
 *
 * Die Karte selber kann Linien nur auf das Gelände legen. Diese Schicht zeichnet sie darum selbst, mit denselben
 * Kameradaten wie das Gelände: ein Band auf der Flughöhe (in Bildpunkten gleich breit wie die Linien der Karte),
 * darunter ein durchscheinender Vorhang bis zum Boden. Berge verdecken, was hinter ihnen liegt; wo das für eine
 * gewählte Route stört, scheint ihr Band blass durch das Gelände.
 *
 * Gruppen (zum Beispiel «gafor», «sel», «plan») werden einzeln gesetzt und haben je eigene Deckkraft und Breite. */
(function () {
  'use strict';
  var L = window.AlpiLib;
  var ID = 'routes-3d';
  var OX = L.mercX(8.2), OY = L.mercY(46.8);            // Bezugspunkt mitten in der Schweiz: die Zahlen bleiben klein und damit genau
  var MAX_QUADS = 16000;                                // Vierecke je Paket (Indizes mit 16 Bit)
  var RIB_F = 17, CUR_F = 4;                            // Fliesskommazahlen je Eckpunkt (dazu je acht Bytes für Farbe und Art)
  var WIDTH = [[6, 0.63], [9, 1], [12, 1.47], [15, 2.1]], LANE = [[6, 5.2], [9, 7], [12, 9.2], [15, 12]];

  var map = null, gl = null, before = null, attached = false, enabled = true, flying = false;
  var groups = {}, order = [];
  var res = null;                                       // Programme und gemeinsame Puffer im aktuellen Grafikkontext
  var view = { m: null, w: 0, h: 0, near: 0, exag: 1, zoom: 0, frame: 0, fade: [-2, -1] };
  var info = { draws: 0, error: '', frames: 0 };

  /* ---------- Zeichenprogramme ---------- */
  var RIB_VS = [
    'precision highp float;',
    'attribute vec3 a_pos; attribute vec3 a_other; attribute vec3 a_adj;',
    'attribute vec4 a_cfg; attribute vec4 a_style; attribute vec4 a_color; attribute vec4 a_extra;',
    'uniform mat4 u_matrix; uniform vec2 u_half; uniform float u_near; uniform float u_wscale; uniform float u_lane; uniform float u_ghost; uniform float u_mpp;',
    'varying vec4 v_color; varying vec3 v_edge; varying vec3 v_dash; varying vec2 v_misc; varying float v_w;',
    'void main() {',
    '  v_color = a_color; v_edge = vec3(0.0); v_dash = vec3(0.0); v_misc = vec2(0.0); v_w = 0.0;',
    '  vec4 p = u_matrix * vec4(a_pos, 1.0);',
    '  vec4 q = u_matrix * vec4(a_other, 1.0);',
    '  if ((u_ghost > 0.5 && a_extra.y < 0.004) || (p.w < u_near && q.w < u_near)) { gl_Position = vec4(2.0, 2.0, 2.0, 1.0); return; }',
    '  bool cut = false;',                                                    // Teilstück, das hinter die Kamera reicht: an der vorderen Grenze abschneiden
    '  if (p.w < u_near) { p = mix(p, q, (u_near - p.w) / (q.w - p.w)); cut = true; }',
    '  else if (q.w < u_near) { q = mix(q, p, (u_near - q.w) / (p.w - q.w)); }',
    '  vec2 sp = p.xy / p.w * u_half;',
    '  vec2 sq = q.xy / q.w * u_half;',
    '  vec2 d = (sq - sp) * a_cfg.y;',
    '  float len = length(d);',
    '  vec2 dir = len > 0.0001 ? d / len : vec2(1.0, 0.0);',
    '  vec2 off = vec2(-dir.y, dir.x);',
    '  if (a_cfg.w > 0.5 && !cut) {',                                         // Knick: beide Teilstücke teilen sich die Ecke auf der Winkelhalbierenden
    '    vec4 r = u_matrix * vec4(a_adj, 1.0);',
    '    if (r.w < u_near) r = mix(r, p, (u_near - r.w) / (p.w - r.w));',
    '    vec2 d2 = (sp - r.xy / r.w * u_half) * a_cfg.y;',
    '    float l2 = length(d2);',
    '    if (l2 > 0.0001) {',
    '      vec2 t = dir + d2 / l2;',
    '      float tl = length(t);',
    '      if (tl > 0.35) off = vec2(-t.y, t.x) / tl / max(tl * 0.5, 0.5);',
    '    }',
    '  }',
    '  float core = a_style.x * u_wscale;',
    '  float total = core + a_style.y * u_wscale;',
    '  if (u_ghost > 0.5) { core *= 0.6; total = core; }',
    '  float ext = total + 1.0;',
    '  vec2 pos = sp + off * (a_style.z * u_lane + a_cfg.x * ext);',
    '  gl_Position = vec4(pos / u_half * p.w, p.z, p.w);',
    '  v_edge = vec3(a_cfg.x * ext, core, total);',
    '  v_dash = vec3(a_cfg.z, a_style.w * u_mpp, a_extra.z);',
    '  v_misc = vec2(a_extra.x, u_ghost > 0.5 ? a_extra.y : 1.0);',
    '  v_w = p.w;',
    '}'].join('\n');
  var RIB_FS = [
    '#ifdef GL_FRAGMENT_PRECISION_HIGH', 'precision highp float;', '#else', 'precision mediump float;', '#endif',
    'uniform float u_dpr; uniform float u_opacity; uniform vec2 u_fade;',
    'varying vec4 v_color; varying vec3 v_edge; varying vec3 v_dash; varying vec2 v_misc; varying float v_w;',
    'void main() {',
    '  float a = abs(v_edge.x);',
    '  float outer = clamp((v_edge.z - a) * u_dpr + 0.5, 0.0, 1.0);',
    '  float inner = clamp((v_edge.y - a) * u_dpr + 0.5, 0.0, 1.0);',
    '  if (v_dash.y > 0.0 && fract(v_dash.x / v_dash.y) > v_dash.z) inner = 0.0;',      // Lücke der gestrichelten Linie: nur der Rand bleibt
    '  float alpha = outer * v_color.a * v_misc.y * u_opacity * smoothstep(u_fade.x, u_fade.y, v_w);',      // nahe der Kamera verblassen
    '  if (alpha < 0.02) discard;',
    '  vec3 edge = v_misc.x > 0.75 ? vec3(1.0) : (v_misc.x > 0.25 ? v_color.rgb * 0.5 : vec3(0.051, 0.09, 0.153));',      // Rand: weiss, ein dunklerer Ton der Linie oder Dunkelblau
    '  vec3 rgb = mix(edge, v_color.rgb, inner);',
    '  gl_FragColor = vec4(rgb * alpha, alpha);',
    '}'].join('\n');
  var CUR_VS = [
    'precision highp float;',
    'attribute vec3 a_pos; attribute float a_h; attribute vec4 a_color; attribute vec4 a_extra;',
    'uniform mat4 u_matrix;',
    'varying vec4 v_color; varying float v_h; varying vec2 v_ab; varying float v_w;',
    'void main() { gl_Position = u_matrix * vec4(a_pos, 1.0); v_color = a_color; v_h = a_h; v_ab = a_extra.xy; v_w = gl_Position.w; }'].join('\n');
  var CUR_FS = [
    '#ifdef GL_FRAGMENT_PRECISION_HIGH', 'precision highp float;', '#else', 'precision mediump float;', '#endif',
    'uniform float u_opacity; uniform vec2 u_fade;',
    'varying vec4 v_color; varying float v_h; varying vec2 v_ab; varying float v_w;',
    'void main() {',
    '  float alpha = mix(v_ab.y, v_ab.x, clamp(v_h, 0.0, 1.0)) * v_color.a * u_opacity * smoothstep(u_fade.x, u_fade.y, v_w);',
    '  if (alpha < 0.004) discard;',
    '  gl_FragColor = vec4(v_color.rgb * alpha, alpha);',
    '}'].join('\n');

  function compile(type, src) {
    var s = gl.createShader(type);
    gl.shaderSource(s, src); gl.compileShader(s);
    if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) { var log = gl.getShaderInfoLog(s); gl.deleteShader(s); throw new Error('Shader: ' + log); }
    return s;
  }
  function program(vs, fs, attribs, uniforms) {
    var p = gl.createProgram(), a = compile(gl.VERTEX_SHADER, vs), b = compile(gl.FRAGMENT_SHADER, fs);
    gl.attachShader(p, a); gl.attachShader(p, b);
    attribs.forEach(function (name, i) { gl.bindAttribLocation(p, i, name); });
    gl.linkProgram(p);
    gl.deleteShader(a); gl.deleteShader(b);
    if (!gl.getProgramParameter(p, gl.LINK_STATUS)) { var log = gl.getProgramInfoLog(p); gl.deleteProgram(p); throw new Error('Programm: ' + log); }
    var u = {};
    uniforms.forEach(function (name) { u[name] = gl.getUniformLocation(p, name); });
    return { p: p, u: u, n: attribs.length };
  }
  function setup() {
    var vao = null;
    if (typeof gl.createVertexArray === 'function') vao = { make: function () { return gl.createVertexArray(); }, bind: function (v) { gl.bindVertexArray(v); }, drop: function (v) { gl.deleteVertexArray(v); } };
    else {
      var ext = gl.getExtension('OES_vertex_array_object');
      if (ext) vao = { make: function () { return ext.createVertexArrayOES(); }, bind: function (v) { ext.bindVertexArrayOES(v); }, drop: function (v) { ext.deleteVertexArrayOES(v); } };
    }
    var idx = new Uint16Array(MAX_QUADS * 6);
    for (var i = 0; i < MAX_QUADS; i++) { var o = i * 6, v = i * 4; idx[o] = v; idx[o + 1] = v + 1; idx[o + 2] = v + 2; idx[o + 3] = v + 2; idx[o + 4] = v + 1; idx[o + 5] = v + 3; }
    var ib = gl.createBuffer();
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, ib); gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, idx, gl.STATIC_DRAW);
    res = {
      vao: vao, ib: ib,
      rib: program(RIB_VS, RIB_FS, ['a_pos', 'a_other', 'a_adj', 'a_cfg', 'a_style', 'a_color', 'a_extra'],
        ['u_matrix', 'u_half', 'u_near', 'u_wscale', 'u_lane', 'u_ghost', 'u_mpp', 'u_dpr', 'u_opacity', 'u_fade']),
      cur: program(CUR_VS, CUR_FS, ['a_pos', 'a_h', 'a_color', 'a_extra'], ['u_matrix', 'u_opacity', 'u_fade'])
    };
    order.forEach(function (name) { groups[name].gpu = null; });
  }
  function dropGpu(g) {
    if (!g.gpu || !gl) { g.gpu = null; return; }
    g.gpu.forEach(function (b) {
      try { gl.deleteBuffer(b.f); gl.deleteBuffer(b.b); if (b.vao && res && res.vao) res.vao.drop(b.vao); } catch (e) { /* Kontext ist weg */ }
    });
    g.gpu = null;
  }

  /* ---------- Daten ---------- */
  function rgb(hex) {
    var s = String(hex || '#b5127a').replace('#', '');
    if (s.length === 3) s = s[0] + s[0] + s[1] + s[1] + s[2] + s[2];
    var n = parseInt(s, 16);
    return isFinite(n) ? [(n >> 16) & 255, (n >> 8) & 255, n & 255] : [181, 18, 122];
  }
  function byte(v) { return Math.max(0, Math.min(255, Math.round(v * 255))); }
  /* Weg in die feste Form bringen: Punkte als Zahlenreihe [x, y, Höhe, Boden], dazu laufende Distanz in Metern */
  function shape(p) {
    var src = Array.isArray(p.pts) ? p.pts : [], n = 0, xy = new Float64Array(src.length * 4), dist = new Float64Array(src.length), ll = [];
    for (var i = 0; i < src.length; i++) {
      var c = src[i];
      if (!c || !isFinite(c[0]) || !isFinite(c[1])) continue;
      var alt = isFinite(c[2]) ? +c[2] : 0, ground = (c[3] === null || c[3] === undefined || !isFinite(c[3])) ? null : +c[3];
      if (n && Math.abs(ll[n - 1][0] - c[0]) < 1e-9 && Math.abs(ll[n - 1][1] - c[1]) < 1e-9 && Math.abs(xy[(n - 1) * 4 + 2] - alt) < 0.01) continue;      // doppelter Punkt
      xy[n * 4] = L.mercX(+c[0]) - OX; xy[n * 4 + 1] = L.mercY(+c[1]) - OY; xy[n * 4 + 2] = alt; xy[n * 4 + 3] = ground === null ? NaN : ground;
      dist[n] = n ? dist[n - 1] + L.hav(ll[n - 1], c) * 1000 : 0;
      ll.push([+c[0], +c[1]]); n++;
    }
    var col = rgb(p.color);
    return { id: p.id === undefined ? '' : p.id, n: n, xy: xy, dist: dist, ll: ll, col: col, opacity: p.opacity === undefined ? 1 : +p.opacity,
      width: p.width === undefined ? 2 : +p.width, casing: p.casing === undefined ? 1.3 : +p.casing, light: p.light === 'shade' ? 0.5 : p.light ? 1 : 0, lane: +p.lane || 0,
      dash: p.dash ? [+p.dash[0] || 14, p.dash[1] === undefined ? 0.6 : +p.dash[1]] : null, ghost: +p.ghost || 0,
      curtain: p.curtain ? [+p.curtain[0] || 0, +p.curtain[1] || 0] : null, curtainColor: p.curtainColor ? rgb(p.curtainColor) : col,
      pick: p.pick !== false, proj: null, projFrame: -1 };
  }
  function pack(g) {             // Eckpunkte aller Wege der Gruppe in Pakete füllen
    var packs = [], cur = null;
    var open = function () {
      cur = { rq: 0, cq: 0, rf: [], rb: [], cf: [], cb: [] };
      packs.push(cur);
    };
    open();
    g.paths.forEach(function (p) {
      if (p.n < 2) return;
      var segs = p.n - 1;
      if (cur.rq + segs > MAX_QUADS || (p.curtain && cur.cq + segs > MAX_QUADS)) open();
      var xy = p.xy, c = p.col, cc = p.curtainColor;
      for (var i = 0; i < segs && i < MAX_QUADS; i++) {
        var a = i * 4, b = a + 4, pa = i > 0 ? a - 4 : a, nb = i < segs - 1 ? b + 4 : b;
        for (var v = 0; v < 4; v++) {
          var own = v < 2 ? a : b, oth = v < 2 ? b : a, adj = v < 2 ? pa : nb;
          cur.rf.push(xy[own], xy[own + 1], xy[own + 2], xy[oth], xy[oth + 1], xy[oth + 2], xy[adj], xy[adj + 1], xy[adj + 2],
            v % 2 ? 1 : -1, v < 2 ? 1 : -1, p.dist[v < 2 ? i : i + 1], adj !== own ? 1 : 0,
            p.width, p.casing, p.lane, p.dash ? p.dash[0] : 0);
          cur.rb.push(c[0], c[1], c[2], byte(p.opacity), byte(p.light), byte(p.ghost), byte(p.dash ? p.dash[1] : 1), 0);
        }
        cur.rq++;
        if (p.curtain) {
          for (var k = 0; k < 4; k++) {
            var e = k < 2 ? a : b, top = xy[e + 2], ground = isNaN(xy[e + 3]) ? 0 : Math.min(xy[e + 3], top - 20), low = k % 2 === 1;
            cur.cf.push(xy[e], xy[e + 1], low ? 0 : top, low ? -ground / (top - ground) : 1);
            cur.cb.push(cc[0], cc[1], cc[2], byte(p.opacity), byte(p.curtain[0]), byte(p.curtain[1]), 0, 0);
          }
          cur.cq++;
        }
      }
    });
    g.packs = packs.filter(function (k) { return k.rq > 0; }).map(function (k) {
      return { rq: k.rq, cq: k.cq, rf: new Float32Array(k.rf), rb: new Uint8Array(k.rb), cf: new Float32Array(k.cf), cb: new Uint8Array(k.cb) };
    });
    g.segs = g.packs.reduce(function (s, k) { return s + k.rq; }, 0);
    g.dirty = false; dropGpu(g);
  }
  function upload(g) {
    var bind = function (prog, fbuf, bbuf, fsize, layout) {
      var vao = res.vao ? res.vao.make() : null;
      if (vao) res.vao.bind(vao);
      attribs(prog, fbuf, bbuf, fsize, layout);
      gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, res.ib);
      if (vao) res.vao.bind(null);
      return vao;
    };
    g.gpu = g.packs.map(function (k) {
      var o = { rq: k.rq, cq: k.cq, f: gl.createBuffer(), b: gl.createBuffer(), cf: null, cb: null, vao: null, cvao: null };
      gl.bindBuffer(gl.ARRAY_BUFFER, o.f); gl.bufferData(gl.ARRAY_BUFFER, k.rf, gl.STATIC_DRAW);
      gl.bindBuffer(gl.ARRAY_BUFFER, o.b); gl.bufferData(gl.ARRAY_BUFFER, k.rb, gl.STATIC_DRAW);
      if (res.vao) o.vao = bind(res.rib, o.f, o.b, RIB_F, RIB_LAYOUT);
      if (k.cq) {
        o.cf = gl.createBuffer(); o.cb = gl.createBuffer();
        gl.bindBuffer(gl.ARRAY_BUFFER, o.cf); gl.bufferData(gl.ARRAY_BUFFER, k.cf, gl.STATIC_DRAW);
        gl.bindBuffer(gl.ARRAY_BUFFER, o.cb); gl.bufferData(gl.ARRAY_BUFFER, k.cb, gl.STATIC_DRAW);
        if (res.vao) o.cvao = bind(res.cur, o.cf, o.cb, CUR_F, CUR_LAYOUT);
      }
      return o;
    });
  }
  var RIB_LAYOUT = [[3, 0], [3, 3], [3, 6], [4, 9], [4, 13]], CUR_LAYOUT = [[3, 0], [1, 3]];          // [Anzahl Werte, Abstand] je Attribut
  function attribs(prog, fbuf, bbuf, fsize, layout) {
    gl.bindBuffer(gl.ARRAY_BUFFER, fbuf);
    layout.forEach(function (a, i) { gl.enableVertexAttribArray(i); gl.vertexAttribPointer(i, a[0], gl.FLOAT, false, fsize * 4, a[1] * 4); });
    gl.bindBuffer(gl.ARRAY_BUFFER, bbuf);
    var n = layout.length;
    gl.enableVertexAttribArray(n); gl.vertexAttribPointer(n, 4, gl.UNSIGNED_BYTE, true, 8, 0);
    gl.enableVertexAttribArray(n + 1); gl.vertexAttribPointer(n + 1, 4, gl.UNSIGNED_BYTE, true, 8, 4);
  }

  /* ---------- Zeichnen ---------- */
  function interp(table, z) {
    if (z <= table[0][0]) return table[0][1];
    for (var i = 1; i < table.length; i++) {
      if (z <= table[i][0]) { var a = table[i - 1], b = table[i]; return a[1] + (b[1] - a[1]) * (z - a[0]) / (b[0] - a[0]); }
    }
    return table[table.length - 1][1];
  }
  function exaggeration() {
    try { var t = map.getTerrain(); return t && isFinite(t.exaggeration) ? t.exaggeration : 1; } catch (e) { return 1; }
  }
  /* Abbildung von (x, y, Höhe in Metern) auf den Bildschirm. Die Karte rechnet die Höhe mit dem Massstab der Kartenmitte um, genau wie beim Gelände. */
  function matrixFrom(main) {
    var tr = map.transform, zs;
    try { zs = tr.pixelsPerMeter / tr.worldSize; } catch (e) { zs = NaN; }
    if (!isFinite(zs) || zs <= 0) zs = window.maplibregl.MercatorCoordinate.fromLngLat(map.getCenter(), 1).z;
    var k = zs * exaggeration(), m = new Float64Array(16);
    for (var i = 0; i < 4; i++) {
      m[i] = main[i]; m[4 + i] = main[4 + i]; m[8 + i] = main[8 + i] * k;
      m[12 + i] = OX * main[i] + OY * main[4 + i] + main[12 + i];
    }
    return m;
  }
  /* Nahe der Kamera verblassen Bänder, Vorhänge und Körper. Was fast auf Augenhöhe liegt, würde riesig vergrössert, weit von seinem
   * Ort weggeschoben und an der vorderen Grenze des Bildes abgeschnitten: so etwa der Deckel einer Kontrollzone, wenn man an einen
   * Flugplatz heranzoomt. Massstab ist die Höhe der Kamera über dem Blickpunkt, als Tiefe w der Abbildung in Bildpunkten: was weniger
   * als FADE[0] davon vor der Kamera liegt, ist unsichtbar, ab FADE[1] ganz da. Auf dem Boden liegt nie etwas so nahe.
   * Im Flugmodus gilt das nicht: dort sitzt die Kamera mit Absicht auf der Höhe der Bänder und fliegt an ihnen entlang. */
  var FADE = [0.3, 0.6];
  function nearFade() {
    if (flying) return [-2, -1];
    var h = NaN;
    try { h = map.transform.cameraToCenterDistance * Math.cos(map.getPitch() * Math.PI / 180); } catch (e) { /* ohne Kameradaten */ }
    return isFinite(h) && h > 0 ? [h * FADE[0], h * FADE[1]] : [-2, -1];
  }
  function remember(main, near) {
    var c = map.getCanvas();
    view.m = matrixFrom(main); view.near = near; view.fade = nearFade();
    view.w = c.clientWidth || c.width; view.h = c.clientHeight || c.height;
    view.exag = exaggeration(); view.zoom = map.getZoom(); view.frame++;
  }
  function draw(args) {
    info.draws = 0;
    if (!res) setup();
    var main = args && args.defaultProjectionData ? args.defaultProjectionData.mainMatrix : null;
    if (!main) return;
    remember(main, args.nearZ || 1);
    if (!enabled) return;
    var list = order.map(function (n) { return groups[n]; }).filter(function (g) { return g.visible && g.paths.length; });
    if (!list.length) return;
    list.forEach(function (g) { if (g.dirty) pack(g); if (!g.gpu) upload(g); });
    var m32 = new Float32Array(view.m), lat = map.getCenter().lat;
    var mpp = 40075016.686 * Math.cos(lat * Math.PI / 180) / (512 * Math.pow(2, view.zoom));
    mpp = Math.pow(2, Math.round(Math.log(mpp) / Math.LN2));                  // Strichlänge in festen Stufen, damit sie beim Zoomen nicht wandert
    var dpr = (map.getCanvas().width / view.w) || 1, fly = flying ? 0.6 : 1;
    var wscale = interp(WIDTH, view.zoom) * fly, lane = interp(LANE, view.zoom) * fly;
    var saved = res.vao ? null : keepAttribs();
    var use = function (prog) { gl.useProgram(prog.p); gl.uniformMatrix4fv(prog.u.u_matrix, false, m32); };
    var each = function (prog, curtain, fn) {
      list.forEach(function (g) {
        if (!fn(g)) return;
        gl.uniform2f(prog.u.u_fade, g.fade ? view.fade[0] : -2, g.fade ? view.fade[1] : -1);
        g.gpu.forEach(function (b) {
          var quads = curtain ? b.cq : b.rq; if (!quads) return;
          if (res.vao) res.vao.bind(curtain ? b.cvao : b.vao);
          else { if (curtain) attribs(prog, b.cf, b.cb, CUR_F, CUR_LAYOUT); else attribs(prog, b.f, b.b, RIB_F, RIB_LAYOUT); gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, res.ib); }
          gl.drawElements(gl.TRIANGLES, quads * 6, gl.UNSIGNED_SHORT, 0); info.draws++;
        });
      });
    };
    gl.enable(gl.DEPTH_TEST);
    // 1. Vorhänge: durchscheinend, vom Gelände verdeckt, ohne selber zu verdecken
    gl.depthFunc(gl.LEQUAL); gl.depthMask(false);
    use(res.cur);
    each(res.cur, true, function (g) {
      var o = g.opacity * g.curtain * (flying ? 0.45 : 1); if (o <= 0.003) return false;
      gl.uniform1f(res.cur.u.u_opacity, o); return true;
    });
    use(res.rib);
    gl.uniform2f(res.rib.u.u_half, view.w / 2, view.h / 2); gl.uniform1f(res.rib.u.u_near, view.near * 1.02);
    gl.uniform1f(res.rib.u.u_lane, lane); gl.uniform1f(res.rib.u.u_mpp, mpp); gl.uniform1f(res.rib.u.u_dpr, dpr);
    // 2. Was das Gelände verdeckt, scheint blass durch (nur Wege, die das verlangen)
    gl.depthFunc(gl.GREATER);
    gl.uniform1f(res.rib.u.u_ghost, 1);
    each(res.rib, false, function (g) {
      if (!g.ghost || g.opacity <= 0.003) return false;
      gl.uniform1f(res.rib.u.u_opacity, g.opacity); gl.uniform1f(res.rib.u.u_wscale, wscale * g.width); return true;
    });
    // 3. Bänder: deckende Gruppen verdecken einander richtig, abgeblendete liegen einfach übereinander
    gl.depthFunc(gl.LEQUAL);
    gl.uniform1f(res.rib.u.u_ghost, 0);
    each(res.rib, false, function (g) {
      if (g.opacity <= 0.003) return false;
      gl.depthMask(g.opacity > 0.98);
      gl.uniform1f(res.rib.u.u_opacity, g.opacity); gl.uniform1f(res.rib.u.u_wscale, wscale * g.width); return true;
    });
    gl.depthMask(true);
    if (res.vao) res.vao.bind(null); else restoreAttribs(saved);
  }
  function keepAttribs() {       // ohne eigene Attributsätze: merken, welche Attribute die Karte eingeschaltet hat
    var s = [];
    for (var i = 0; i < 7; i++) s.push(gl.getVertexAttrib(i, gl.VERTEX_ATTRIB_ARRAY_ENABLED));
    return s;
  }
  function restoreAttribs(s) { s.forEach(function (on, i) { if (on) gl.enableVertexAttribArray(i); else gl.disableVertexAttribArray(i); }); }

  var layer = {
    id: ID, type: 'custom', renderingMode: '3d',
    onAdd: function (m, context) { gl = context; res = null; info.error = ''; },
    onRemove: function () {
      order.forEach(function (n) { dropGpu(groups[n]); });
      if (res && gl) { try { gl.deleteProgram(res.rib.p); gl.deleteProgram(res.cur.p); gl.deleteBuffer(res.ib); } catch (e) { /* Kontext ist weg */ } }
      res = null;
    },
    render: function (context, args) {
      info.frames++;
      try { draw(args); }
      catch (e) { if (!info.error && window.console) console.warn('AlpiNav 3D-Routen:', e); info.error = String(e && e.message ? e.message : e); enabled = false; }
    }
  };

  /* ---------- Schnittstelle ---------- */
  function group(name) {
    if (!groups[name]) { groups[name] = { name: name, paths: [], packs: [], gpu: null, dirty: false, segs: 0, opacity: 1, width: 1, curtain: 1, ghost: true, visible: true, fade: true }; order.push(name); }
    return groups[name];
  }
  function repaint() { if (map && attached) map.triggerRepaint(); }
  function set(name, paths) {
    var g = group(name);
    g.paths = (paths || []).map(shape).filter(function (p) { return p.n >= 2; });
    g.dirty = true; repaint();
  }
  function style(name, o) {
    var g = group(name);
    ['opacity', 'width', 'curtain'].forEach(function (k) { if (o && typeof o[k] === 'number' && isFinite(o[k])) g[k] = Math.max(0, o[k]); });
    if (o && o.ghost !== undefined) g.ghost = !!o.ghost;
    if (o && o.visible !== undefined) g.visible = !!o.visible;
    if (o && o.fade !== undefined) g.fade = !!o.fade;           // false: verblasst auch nahe der Kamera nicht (eigene Position)
    repaint();
  }
  function ensureView() {        // Kameradaten auch ohne frisch gezeichnetes Bild (zum Beispiel direkt nach einem Sprung der Kamera)
    if (!map) return false;
    try {
      var d = map.transform.getProjectionDataForCustomLayer(false);
      if (d && d.mainMatrix) { remember(d.mainMatrix, map.transform.nearZ || view.near || 1); return true; }
    } catch (e) { /* letzter gezeichneter Stand */ }
    return !!view.m;
  }
  /* Punkt auf den Bildschirm rechnen: Höhe in Metern über Meer (wird wie das Gelände überhöht) */
  function projectRaw(x, y, alt) {
    var m = view.m, X = m[0] * x + m[4] * y + m[8] * alt + m[12], Y = m[1] * x + m[5] * y + m[9] * alt + m[13], W = m[3] * x + m[7] * y + m[11] * alt + m[15];
    return [view.w / 2 + X / W * view.w / 2, view.h / 2 - Y / W * view.h / 2, W];
  }
  function project(lon, lat, alt) {
    if (!ensureView()) return null;
    var p = projectRaw(L.mercX(lon) - OX, L.mercY(lat) - OY, alt || 0);
    return { x: p[0], y: p[1], w: p[2], front: p[2] > view.near };
  }
  /* Welcher Weg liegt unter dem Zeiger? Liefert { group, id, lane, d (Bildpunkte), km, lon, lat, alt } oder null. */
  function hit(point, opts) {
    if (!attached || !enabled || !ensureView()) return null;
    var tol = (opts && opts.tol) || 9, only = opts && opts.groups, best = null;
    var laneW = interp(LANE, view.zoom);
    order.forEach(function (name) {
      var g = groups[name];
      if (!g.visible || g.opacity <= 0.003 || (only && only.indexOf(name) < 0)) return;
      g.paths.forEach(function (p) {
        if (!p.pick) return;
        if (p.projFrame !== view.frame) {
          p.proj = p.proj && p.proj.length === p.n * 3 ? p.proj : new Float64Array(p.n * 3);
          for (var i = 0; i < p.n; i++) { var s = projectRaw(p.xy[i * 4], p.xy[i * 4 + 1], p.xy[i * 4 + 2]); p.proj[i * 3] = s[0]; p.proj[i * 3 + 1] = s[1]; p.proj[i * 3 + 2] = s[2]; }
          p.projFrame = view.frame;
        }
        var reach = tol + Math.abs(p.lane) * laneW, q = p.proj, wMin = g.fade ? (view.fade[0] + view.fade[1]) / 2 : -Infinity;          // verblasst nahe der Kamera: nicht anklickbar
        for (var k = 0; k < p.n - 1; k++) {
          var a = k * 3, b = a + 3;
          if (q[a + 2] <= view.near || q[b + 2] <= view.near) continue;
          var ax = q[a], ay = q[a + 1], dx = q[b] - ax, dy = q[b + 1] - ay, l2 = dx * dx + dy * dy;
          var t = l2 > 0 ? Math.max(0, Math.min(1, ((point.x - ax) * dx + (point.y - ay) * dy) / l2)) : 0;
          var ex = ax + dx * t - point.x, ey = ay + dy * t - point.y, d = Math.sqrt(ex * ex + ey * ey);
          var wt = q[a + 2] + (q[b + 2] - q[a + 2]) * t;
          if (d <= reach && wt >= wMin && (!best || d < best.d)) {
            best = { group: name, id: p.id, lane: p.lane, d: d, km: (p.dist[k] + (p.dist[k + 1] - p.dist[k]) * t) / 1000, w: wt,
              lon: p.ll[k][0] + (p.ll[k + 1][0] - p.ll[k][0]) * t, lat: p.ll[k][1] + (p.ll[k + 1][1] - p.ll[k][1]) * t,
              alt: p.xy[k * 4 + 2] + (p.xy[k * 4 + 6] - p.xy[k * 4 + 2]) * t };
          }
        }
      });
    });
    if (!best) return null;
    return hiddenByTerrain(best) ? null : best;          // liegt Gelände vor dem Band, ist es nicht zu sehen und darum auch nicht anklickbar
  }
  /* Standort der Kamera im eigenen Koordinatensystem [x, y, Höhe in m]: der Punkt, an dem X, Y und W der Abbildung zugleich null sind */
  function cameraPos() {
    var m = view.m; if (!m) return null;
    var r = [[m[0], m[4], m[8], m[12]], [m[1], m[5], m[9], m[13]], [m[3], m[7], m[11], m[15]]];
    var det = function (a, b, c) { return a[0] * (b[1] * c[2] - b[2] * c[1]) - a[1] * (b[0] * c[2] - b[2] * c[0]) + a[2] * (b[0] * c[1] - b[1] * c[0]); };
    var D = det(r[0], r[1], r[2]);
    if (!D || !isFinite(D)) return null;
    var swap = function (k) { return r.map(function (row) { var q = row.slice(0, 3); q[k] = -row[3]; return q; }); };
    var cx = swap(0), cy = swap(1), cz = swap(2), out = [det(cx[0], cx[1], cx[2]) / D, det(cy[0], cy[1], cy[2]) / D, det(cz[0], cz[1], cz[2]) / D];
    return isFinite(out[0]) && isFinite(out[1]) && isFinite(out[2]) ? out : null;
  }
  /* Verdeckt Gelände die Sicht von der Kamera auf einen Punkt in der Luft? Geprüft wird entlang des Sehstrahls mit den Höhen des Geländes.
   * (Die Karte selbst kennt den Ort unter dem Zeiger nach einem Kamerasprung nicht immer, darum nicht über map.unproject.) */
  function hiddenByTerrain(b) {
    var cam = cameraPos();
    if (!cam || !map.getTerrain || !map.getTerrain()) return false;
    try {
      var bx = L.mercX(b.lon) - OX, by = L.mercY(b.lat) - OY, dx = cam[0] - bx, dy = cam[1] - by, dz = cam[2] - b.alt;
      var km = Math.sqrt(dx * dx + dy * dy) * 40075 * Math.cos(b.lat * Math.PI / 180), n = Math.max(8, Math.min(120, Math.ceil(km / 0.2)));
      for (var i = 1; i < n; i++) {
        var t = i / n, h = map.queryTerrainElevation([L.unmercX(bx + dx * t + OX), L.unmercY(by + dy * t + OY)]);
        if (h === null || h === undefined || !isFinite(h)) continue;
        if (h / view.exag > b.alt + dz * t + 20 + km * t * 4) return true;          // etwas Spielraum, er wächst mit dem Abstand zum Band
      }
    } catch (e) { /* ohne Geländehöhen zählt der Treffer */ }
    return false;
  }
  function attach(m, beforeId) {
    map = m; before = beforeId || null;
    var add = function () {
      if (map.getLayer(ID)) return;
      try { map.addLayer(layer, before && map.getLayer(before) ? before : undefined); attached = true; }
      catch (e) { attached = false; info.error = String(e && e.message ? e.message : e); }
    };
    add();
    map.on('webglcontextrestored', function () { res = null; order.forEach(function (n) { groups[n].gpu = null; }); setTimeout(function () { add(); repaint(); }, 0); });
    map.on('styledata', function () { if (attached && !map.getLayer(ID)) add(); });
    L.on('flying', function (on) { flying = !!on; repaint(); });
    return attached;
  }

  window.AlpiRoute3D = {
    id: ID, attach: attach, set: set, style: style, hit: hit, project: project,
    /* Für weitere eigene Schichten (Körper in 3D): dieselbe Abbildung und derselbe Bezugspunkt */
    matrixFrom: matrixFrom, origin: [OX, OY],
    /* Tiefe [ab, bis], in der Dinge nahe der Kamera verblassen (siehe nearFade) */
    fade: function () { return map ? nearFade() : [-2, -1]; },
    clear: function (name) { set(name, []); },
    enable: function (on) { enabled = !!on && !info.error; repaint(); },
    enabled: function () { return enabled && attached; },
    ready: function () { return attached; },
    /* Standort der Kamera als { lon, lat, alt_m } und die Frage, ob Gelände einen Punkt in der Luft verdeckt */
    camera: function () { if (!ensureView()) return null; var c = cameraPos(); return c ? { lon: L.unmercX(c[0] + OX), lat: L.unmercY(c[1] + OY), alt_m: c[2] } : null; },
    hidden: function (lon, lat, alt) { return ensureView() ? hiddenByTerrain({ lon: lon, lat: lat, alt: alt }) : false; },
    stats: function () {
      var o = { attached: attached, enabled: enabled, error: info.error, frames: info.frames, draws: info.draws, exag: view.exag, fade: map ? nearFade() : [-2, -1], groups: {} };
      order.forEach(function (n) { var g = groups[n]; if (g.dirty) pack(g); o.groups[n] = { paths: g.paths.length, segs: g.segs, opacity: g.opacity, visible: g.visible }; });
      return o;
    },
    /* Zum Nachsehen und für die Tests: die Wege einer Gruppe mit Farbe, Länge und drei ihrer Punkte als [Länge, Breite, Höhe, Boden] */
    peek: function (name) {
      var g = groups[name]; if (!g) return [];
      var at = function (p, i) { return [p.ll[i][0], p.ll[i][1], p.xy[i * 4 + 2], isNaN(p.xy[i * 4 + 3]) ? null : p.xy[i * 4 + 3]]; };
      return g.paths.map(function (p) {
        return { id: p.id, color: '#' + p.col.map(function (c) { return ('0' + c.toString(16)).slice(-2); }).join(''), lane: p.lane, pick: p.pick, ghost: p.ghost, dash: !!p.dash, n: p.n, km: p.dist[p.n - 1] / 1000,
          first: at(p, 0), mid: at(p, p.n >> 1), last: at(p, p.n - 1) };
      });
    }
  };
})();
