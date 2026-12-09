/* AlpiNav – durchscheinende Körper in 3D (window.AlpiMesh3D): Lufträume, Wolken und Niederschlag.
 *
 * Wie die Routen in 3D zeichnet diese Schicht selbst, mit den Kameradaten und dem Tiefenbild des Geländes: Berge verdecken,
 * was hinter ihnen liegt. Gezeichnet werden Dreiecksnetze mit Farbe je Eckpunkt. Vier Arten:
 *   0 Fläche          Farbe und Deckkraft wie angegeben
 *   1 Wolke           fleckiges Muster, die Deckkraft je Eckpunkt ist der Bedeckungsgrad; das Muster zieht leise mit dem Wind
 *                     und verändert dabei langsam seine Form
 *   2 Niederschlag    weiche Vorhänge mit feinen, langsam fallenden Fäden
 *   3 Wand            wie Fläche, mit feiner senkrechter Schraffur (Luftraumgrenzen)
 * Gruppen (zum Beispiel «airspace», «clouds», «rain») werden einzeln gesetzt, ein- und ausgeblendet.
 *
 * Die Wolken füllen in vielen Schalen den ganzen Bildschirm: ihr Muster ist darum das Teuerste an dieser Schicht. Die Zufallswerte
 * dafür kommen aus einem kleinen Bild (ein Zugriff je Rauschwert statt vier Rechnungen), und wo sicher keine Wolke liegt, hört die
 * Rechnung früh auf. */
(function () {
  'use strict';
  var L = window.AlpiLib, R = window.AlpiRoute3D;
  var ID = 'meshes-3d', MAX_VERTS = 65000;
  var map = null, gl = null, res = null, attached = false, before = null, enabled = true;
  var groups = {}, order = [];
  var info = { frames: 0, draws: 0, tris: 0, error: '' }, animate = true, timer = 0;
  /* Bewegung: eine eigene Uhr, die nur läuft, solange sich etwas bewegen darf. Die Wolken ziehen mit dem Wind (flow[0], flow[1]
   * in km nach Ost und Nord) und verformen sich dabei langsam (flow[2]). Nach einer Pause geht es ohne Sprung weiter. Keine
   * Bewegung bei «Bewegung reduzieren» im System, im Hintergrund und nach drei Minuten ohne Bedienung: das schont den Akku. */
  var clock = 0, last = 0, flow = [0, 0, 0], wind = [0, 0], idleAt = Date.now(), asleep = false;
  var IDLE_MS = 180000, EVO = 0.006;
  var calmQuery = window.matchMedia ? window.matchMedia('(prefers-reduced-motion: reduce)') : null;

  var VS = [
    'precision highp float;',
    'attribute vec3 a_pos; attribute vec2 a_uv; attribute vec4 a_color;',
    'uniform mat4 u_matrix;',
    'varying vec4 v_color; varying vec2 v_uv; varying vec2 v_pos; varying float v_alt; varying float v_w;',
    'void main() { gl_Position = u_matrix * vec4(a_pos, 1.0); v_color = a_color; v_uv = a_uv; v_pos = a_pos.xy; v_alt = a_pos.z; v_w = gl_Position.w; }'].join('\n');
  var NOISE = 256;          // Kantenlänge des Bildes mit den Zufallswerten (wiederholt sich nach so vielen Feldern)
  var FS = [
    '#ifdef GL_FRAGMENT_PRECISION_HIGH', 'precision highp float;', '#else', 'precision mediump float;', '#endif',
    'uniform float u_mode; uniform float u_opacity; uniform float u_time; uniform float u_px; uniform float u_pxw; uniform float u_camalt; uniform vec4 u_param; uniform vec3 u_flow; uniform vec2 u_fade;',
    'uniform vec3 u_cam;',
    'uniform sampler2D u_noise;',
    'varying vec4 v_color; varying vec2 v_uv; varying vec2 v_pos; varying float v_alt; varying float v_w;',
    'float hash(vec2 p) { vec3 q = fract(vec3(p.xyx) * 0.1031); q += dot(q, q.yzx + 33.33); return fract((q.x + q.y) * q.z); }',
    // Rauschen zwischen Zufallswerten auf einem Gitter: ein Bildpunkt von u_noise trägt die Werte der vier Ecken seines Feldes
    'float noise(vec2 p) { vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);',
    '  vec4 c = texture2D(u_noise, (i + 0.5) / ' + NOISE + '.0);',
    '  return mix(mix(c.r, c.g, f.x), mix(c.b, c.a, f.x), f.y); }',
    'void main() {',
    '  vec3 rgb = v_color.rgb; float alpha = v_color.a;',
    '  if (u_mode > 0.5 && u_mode < 1.5) {',                         // Wolke: u_param = (Schale 0 unten .. 1 oben, Deckkraft, Grösse der Flecken in km, Anteil am Zug)
    '    float cover = v_color.a;',                                 // Bedeckungsgrad 0..1: so viel der Fläche soll Wolke sein
    '    if (cover < 0.03) discard;',                               // wolkenlos: nichts zu rechnen
    '    vec2 q = (v_uv - u_flow.xy * u_param.w) / u_param.z;',          // das Muster zieht mit dem Wind
    '    float sw = noise(q * 0.4 + u_flow.z) * 6.2832;',               // und verformt sich dabei langsam: jede Stelle wandert ein wenig im Kreis
    '    vec2 p = q + vec2(cos(sw), sin(sw)) * 0.22;',
    '    float t = 0.47 - (cover - 0.5) * 0.40 - smoothstep(0.85, 1.0, cover) * 0.22 + u_param.x * 0.13;',     // obere Schalen sind kleiner: so wölben sich die Wolken
    '    vec2 o = p * 2.03 + vec2(17.0, 31.0);',                    // vier Lagen Rauschen, jede halb so stark und gut doppelt so fein
    '    float n = 0.5 * noise(p) + 0.25 * noise(o);',
    '    if (n + 0.2225 < t) discard;',                             // auch mit allem, was noch dazukäme (0.125 + 0.0625 + 0.035), keine Wolke: fertig
    '    o = o * 2.03 + vec2(17.0, 31.0); n += 0.125 * noise(o);',
    '    o = o * 2.03 + vec2(17.0, 31.0); n += 0.0625 * noise(o);',
    '    n += 0.07 * (noise(p * 6.0 + 3.7) - 0.5);',
    '    float a = smoothstep(t, t + 0.07, n) * smoothstep(0.03, 0.12, cover);',
    '    float core = smoothstep(t, t + 0.24, n);',                 // 0 am Rand einer Wolke, 1 in ihrem Kern
    '    float below = step(u_camalt, v_alt);',                     // 1: die Kamera ist unter dieser Schale
    '    float lit = mix(mix(0.30, 1.0, u_param.x) * (0.78 + 0.22 * core), mix(0.26, 0.06, u_param.x), below);',      // von oben: helle Kuppen, grauer Fuss und graue Ränder; von unten grau
    '    rgb = v_color.rgb * mix(vec3(0.60, 0.65, 0.74), vec3(1.0), lit);',
    '    alpha = a * u_param.y;',
    '  } else if (u_mode > 1.5 && u_mode < 2.5) {',                  // Niederschlag: v_uv = (Lage entlang der Ebene in m, ihre Richtung), u_param.x = Fallgeschwindigkeit
    '    float snow = smoothstep(0.45, 0.75, v_color.r);',              // Schnee (hell) fällt langsamer, in Flocken statt in Fäden
    // Wie schräg sieht man die Ebene? 1: quer zum Blick, 0: genau von der Kante (dann wäre sie nur ein Strich und verblasst)
    '    vec2 dir = vec2(cos(v_uv.y), -sin(v_uv.y)), view = v_pos - u_cam.xy;',
    '    float side = u_cam.z > 0.5 ? abs(dir.x * view.y - dir.y * view.x) / max(length(view), 1e-12) : 1.0;',
    // Fäden von etwa drei Bildpunkten Breite, gemessen am Ort selbst (weiter weg ist ein Bildpunkt mehr Meter, schräg gesehen
    // drängt sich die Ebene zusammen): je zwei Stufen fester Breite in Metern werden überblendet, so flimmert es in der Ferne nicht
    '    float mpp = u_pxw > 0.0 ? u_pxw * max(v_w, 1.0) : u_px;',
    '    float lp = log2(max(mpp * 3.0 / max(side, 0.25), 4.0)), o = floor(lp), k = lp - o;',
    '    float el = mix(4.0, 1.3, snow), t = u_time * u_param.x * 4.0 * (1.0 - 0.55 * snow);',
    '    float y = v_alt / (mpp * 3.0 * el);',
    '    float f0 = noise(vec2(v_uv.x / exp2(o), y + t)), f1 = noise(vec2(v_uv.x / exp2(o + 1.0) + 31.0, y + t + 17.0));',
    '    float sharp = smoothstep(mix(0.30, 0.50, snow), mix(0.85, 0.78, snow), mix(f0, f1, k));',
    // grosse, langsam ziehende Schwaden: der Vorhang ist nicht überall gleich dicht
    '    float big = noise(vec2(v_uv.x / 1800.0 + 3.0, v_alt / 1600.0 + 7.0 + u_time * 0.004));',
    '    alpha = v_color.a * mix(0.45, 1.3, smoothstep(0.2, 0.8, big)) * mix(0.5, 1.35, sharp) * 1.12 * smoothstep(0.12, 0.42, side);',
    '    rgb = v_color.rgb * mix(mix(0.93, 1.06, sharp), mix(0.9, 1.15, sharp), snow);',
    '  } else if (u_mode > 2.5) {',                                  // Wand: v_uv.x = Lage entlang der Grenze in m
    '    float w = max(u_px * 14.0, 60.0);',
    '    float s = abs(fract(v_uv.x / w) - 0.5);',
    '    alpha = v_color.a * (0.72 + 0.28 * smoothstep(0.30, 0.36, s));',
    '  }',
    '  alpha *= u_opacity * smoothstep(u_fade.x, u_fade.y, v_w);',      // nahe der Kamera verblassen (nur Gruppen mit fade)
    '  if (alpha < 0.004) discard;',
    '  gl_FragColor = vec4(rgb * alpha, alpha);',
    '}'].join('\n');

  /* Die Zufallswerte für das Rauschen als Bild: NOISE × NOISE Felder, an den Rändern nahtlos. Jeder Bildpunkt trägt die Werte der
   * vier Ecken seines Feldes (rot: die eigene, grün: rechts, blau: oben, alpha: schräg gegenüber). Immer dieselben Werte, damit das
   * Muster bei jedem Laden gleich aussieht. */
  function noiseTexture() {
    var n = NOISE, lat = new Uint8Array(n * n), px = new Uint8Array(n * n * 4), s = 0x2f6e2b1, i, j;
    for (i = 0; i < n * n; i++) {
      s = (s + 0x6D2B79F5) | 0;
      var t = Math.imul(s ^ (s >>> 15), 1 | s); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      lat[i] = ((t ^ (t >>> 14)) >>> 0) >>> 24;
    }
    for (j = 0; j < n; j++) for (i = 0; i < n; i++) {
      var i1 = (i + 1) % n, j1 = (j + 1) % n, o = (j * n + i) * 4;
      px[o] = lat[j * n + i]; px[o + 1] = lat[j * n + i1]; px[o + 2] = lat[j1 * n + i]; px[o + 3] = lat[j1 * n + i1];
    }
    // Die Karte lädt ihre Bilder mit eigenen Vorgaben (Alpha einrechnen, Zeilen wenden): hier gelten sie nicht, danach wieder wie zuvor
    var keep = [gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, gl.UNPACK_FLIP_Y_WEBGL, gl.UNPACK_ALIGNMENT].map(function (k) { return [k, gl.getParameter(k)]; });
    var tex = gl.createTexture();
    gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, tex);
    gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false); gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false); gl.pixelStorei(gl.UNPACK_ALIGNMENT, 4);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, n, n, 0, gl.RGBA, gl.UNSIGNED_BYTE, px);
    keep.forEach(function (k) { gl.pixelStorei(k[0], k[1]); });
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.REPEAT); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.REPEAT);
    return tex;
  }

  function compile(type, src) {
    var s = gl.createShader(type);
    gl.shaderSource(s, src); gl.compileShader(s);
    if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) { var log = gl.getShaderInfoLog(s); gl.deleteShader(s); throw new Error('Shader: ' + log); }
    return s;
  }
  function setup() {
    var p = gl.createProgram(), a = compile(gl.VERTEX_SHADER, VS), b = compile(gl.FRAGMENT_SHADER, FS);
    gl.attachShader(p, a); gl.attachShader(p, b);
    ['a_pos', 'a_uv', 'a_color'].forEach(function (n, i) { gl.bindAttribLocation(p, i, n); });
    gl.linkProgram(p); gl.deleteShader(a); gl.deleteShader(b);
    if (!gl.getProgramParameter(p, gl.LINK_STATUS)) { var log = gl.getProgramInfoLog(p); gl.deleteProgram(p); throw new Error('Programm: ' + log); }
    var u = {};
    ['u_matrix', 'u_mode', 'u_opacity', 'u_time', 'u_px', 'u_pxw', 'u_cam', 'u_camalt', 'u_param', 'u_flow', 'u_fade', 'u_noise'].forEach(function (n) { u[n] = gl.getUniformLocation(p, n); });
    var vao = null;
    if (typeof gl.createVertexArray === 'function') vao = { make: function () { return gl.createVertexArray(); }, bind: function (v) { gl.bindVertexArray(v); }, drop: function (v) { gl.deleteVertexArray(v); } };
    else {
      var ext = gl.getExtension('OES_vertex_array_object');
      if (ext) vao = { make: function () { return ext.createVertexArrayOES(); }, bind: function (v) { ext.bindVertexArrayOES(v); }, drop: function (v) { ext.deleteVertexArrayOES(v); } };
    }
    res = { p: p, u: u, vao: vao, noise: noiseTexture() };
    order.forEach(function (n) { groups[n].gpu = null; });
  }
  function dropGpu(g) {
    if (g.gpu && gl) g.gpu.forEach(function (b) { try { gl.deleteBuffer(b.f); gl.deleteBuffer(b.c); gl.deleteBuffer(b.i); if (b.vao && res && res.vao) res.vao.drop(b.vao); } catch (e) { /* Kontext ist weg */ } });
    g.gpu = null;
  }
  function pointers(b) {
    gl.bindBuffer(gl.ARRAY_BUFFER, b.f);
    gl.enableVertexAttribArray(0); gl.vertexAttribPointer(0, 3, gl.FLOAT, false, 20, 0);
    gl.enableVertexAttribArray(1); gl.vertexAttribPointer(1, 2, gl.FLOAT, false, 20, 12);
    gl.bindBuffer(gl.ARRAY_BUFFER, b.c);
    gl.enableVertexAttribArray(2); gl.vertexAttribPointer(2, 4, gl.UNSIGNED_BYTE, true, 4, 0);
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, b.i);
  }
  function upload(g) {
    g.gpu = g.meshes.map(function (m) {
      var b = { f: gl.createBuffer(), c: gl.createBuffer(), i: gl.createBuffer(), n: m.idx.length, mode: m.mode, param: m.param, vao: null };
      gl.bindBuffer(gl.ARRAY_BUFFER, b.f); gl.bufferData(gl.ARRAY_BUFFER, m.f, gl.STATIC_DRAW);
      gl.bindBuffer(gl.ARRAY_BUFFER, b.c); gl.bufferData(gl.ARRAY_BUFFER, m.c, gl.STATIC_DRAW);
      // Der Indexpuffer gehört zum gerade gebundenen Satz von Zeigern: darum zuerst den eigenen Satz binden. Sonst hinge er
      // am zuletzt gezeichneten Netz einer anderen Gruppe, und dieses würde danach mit den falschen Indizes gezeichnet.
      if (res.vao) { b.vao = res.vao.make(); res.vao.bind(b.vao); }
      gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, b.i); gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, m.idx, gl.STATIC_DRAW);
      if (res.vao) { pointers(b); res.vao.bind(null); }
      return b;
    });
  }

  function draw(args) {
    info.draws = 0; info.tris = 0;
    var main = args && args.defaultProjectionData ? args.defaultProjectionData.mainMatrix : null;
    if (!main || !enabled || !R) return;
    var list = order.map(function (n) { return groups[n]; }).filter(function (g) { return g.visible && g.opacity > 0.003 && g.meshes.length; });
    if (!list.length) return;
    if (!res) setup();
    list.sort(function (a, b) { return a.z - b.z; });
    var m = R.matrixFrom(main), zoom = map.getZoom(), lat = map.getCenter().lat, cam = R.camera();
    var px = 40075016.686 * Math.cos(lat * Math.PI / 180) / (512 * Math.pow(2, zoom));
    advance(px);
    // Meter je Bildpunkt pro Tiefe w (die Kartenmitte liegt in der Tiefe cameraToCenterDistance): damit rechnet der Niederschlag am Ort
    var ctc = NaN; try { ctc = map.transform.cameraToCenterDistance; } catch (e) { /* ohne Kameradaten */ }
    var pxw = isFinite(ctc) && ctc > 0 ? px / ctc : 0;
    px = Math.pow(2, Math.round(Math.log(px) / Math.LN2 * 2) / 2);                 // in halben Stufen, damit Muster beim Zoomen nicht fliessen
    var saved = null;
    if (!res.vao) { saved = []; for (var i = 0; i < 3; i++) saved.push(gl.getVertexAttrib(i, gl.VERTEX_ATTRIB_ARRAY_ENABLED)); }
    gl.useProgram(res.p);
    gl.uniformMatrix4fv(res.u.u_matrix, false, new Float32Array(m));
    gl.uniform1f(res.u.u_time, clock % 3600);
    gl.uniform3f(res.u.u_flow, flow[0], flow[1], flow[2]);
    gl.uniform1f(res.u.u_px, px);
    gl.uniform1f(res.u.u_pxw, pxw);
    // Standort der Kamera im Kartennetz (für den Niederschlag: wie schräg man eine Ebene sieht)
    if (cam && isFinite(cam.lon) && isFinite(cam.lat)) gl.uniform3f(res.u.u_cam, L.mercX(cam.lon) - R.origin[0], L.mercY(cam.lat) - R.origin[1], 1);
    else gl.uniform3f(res.u.u_cam, 0, 0, 0);
    gl.uniform1f(res.u.u_camalt, cam ? cam.alt_m : 1e9);
    gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, res.noise); gl.uniform1i(res.u.u_noise, 0);
    gl.enable(gl.DEPTH_TEST); gl.depthFunc(gl.LEQUAL); gl.depthMask(false);
    gl.disable(gl.CULL_FACE);
    if (res.vao) res.vao.bind(null);
    list.forEach(function (g) { if (!g.gpu) upload(g); });
    var fade = R.fade ? R.fade() : [-2, -1];
    list.forEach(function (g) {
      gl.uniform1f(res.u.u_opacity, g.opacity);
      gl.uniform2f(res.u.u_fade, g.fade ? fade[0] : -2, g.fade ? fade[1] : -1);
      g.gpu.forEach(function (b) {
        if (!b.n) return;
        gl.uniform1f(res.u.u_mode, b.mode);
        gl.uniform4f(res.u.u_param, b.param[0], b.param[1], b.param[2], b.param[3]);
        if (res.vao) res.vao.bind(b.vao); else pointers(b);
        gl.drawElements(gl.TRIANGLES, b.n, gl.UNSIGNED_SHORT, 0);
        info.draws++; info.tris += b.n / 3;
      });
    });
    gl.depthMask(true);
    if (res.vao) res.vao.bind(null);
    else saved.forEach(function (on, i) { if (on) gl.enableVertexAttribArray(i); else gl.disableVertexAttribArray(i); });
  }
  var layer = {
    id: ID, type: 'custom', renderingMode: '3d',
    onAdd: function (m, context) { gl = context; res = null; info.error = ''; },
    onRemove: function () {
      order.forEach(function (n) { dropGpu(groups[n]); });
      if (res && gl) { try { gl.deleteProgram(res.p); gl.deleteTexture(res.noise); } catch (e) { /* Kontext ist weg */ } }
      res = null;
    },
    render: function (context, args) {
      info.frames++;
      try { draw(args); }
      catch (e) { if (!info.error && window.console) console.warn('AlpiNav 3D-Körper:', e); info.error = String(e && e.message ? e.message : e); enabled = false; }
    }
  };

  /* ---------- Netze bauen ---------- */
  /* Sammelt Eckpunkte und Dreiecke; wird ein Netz zu gross für 16-Bit-Indizes, beginnt ein neues. */
  function builder(mode, param) {
    var out = [], f = [], c = [], idx = [], n = 0;
    var OX = R.origin[0], OY = R.origin[1];
    function flush() {
      if (idx.length) out.push({ mode: mode || 0, param: param || [0, 0, 0, 0], f: new Float32Array(f), c: new Uint8Array(c), idx: new Uint16Array(idx), verts: n });
      f = []; c = []; idx = []; n = 0;
    }
    return {
      /* Platz für ein zusammenhängendes Stück sichern (dessen Eckpunkte müssen im selben Netz liegen) */
      room: function (verts) { if (n + verts > MAX_VERTS) flush(); },
      v: function (lon, lat, alt, u, v, rgba) {
        f.push(L.mercX(lon) - OX, L.mercY(lat) - OY, alt, u || 0, v || 0);
        c.push(rgba[0], rgba[1], rgba[2], Math.max(0, Math.min(255, Math.round(rgba[3] * 255))));
        return n++;
      },
      tri: function (a, b, d) { idx.push(a, b, d); },
      quad: function (a, b, d, e) { idx.push(a, b, d, d, b, e); },
      count: function () { return n; },
      done: function () { flush(); return out; }
    };
  }
  /* Vieleck in Dreiecke teilen (Ohren abschneiden). ring: [[x, y], ...] ohne doppelten Schlusspunkt, liefert Indizes in den Ring. */
  function triangulate(ring) {
    var n = ring.length, out = [];
    if (n < 3) return out;
    var area = 0, i;
    for (i = 0; i < n; i++) { var p = ring[i], q = ring[(i + 1) % n]; area += p[0] * q[1] - q[0] * p[1]; }
    var V = [];
    for (i = 0; i < n; i++) V.push(area > 0 ? i : n - 1 - i);          // Umlauf gegen den Uhrzeigersinn
    var cross = function (a, b, c) { return (ring[b][0] - ring[a][0]) * (ring[c][1] - ring[a][1]) - (ring[b][1] - ring[a][1]) * (ring[c][0] - ring[a][0]); };
    var inside = function (a, b, c, p) { return cross(a, b, p) >= 0 && cross(b, c, p) >= 0 && cross(c, a, p) >= 0; };
    var guard = n * n + 10;
    while (V.length > 3 && guard-- > 0) {
      var cut = false;
      for (i = 0; i < V.length; i++) {
        var a = V[(i + V.length - 1) % V.length], b = V[i], c = V[(i + 1) % V.length];
        if (cross(a, b, c) <= 1e-18) continue;                          // einspringende oder gestreckte Ecke
        var ear = true;
        for (var k = 0; k < V.length; k++) {
          var p2 = V[k];
          if (p2 === a || p2 === b || p2 === c) continue;
          if (inside(a, b, c, p2)) { ear = false; break; }
        }
        if (!ear) continue;
        out.push(a, b, c); V.splice(i, 1); cut = true; break;
      }
      if (!cut) {                                                       // entartetes Vieleck: den flachsten Punkt entfernen und weiter
        var worst = 0, wv = Infinity;
        for (i = 0; i < V.length; i++) { var w = Math.abs(cross(V[(i + V.length - 1) % V.length], V[i], V[(i + 1) % V.length])); if (w < wv) { wv = w; worst = i; } }
        V.splice(worst, 1);
      }
    }
    if (V.length === 3) out.push(V[0], V[1], V[2]);
    return out;
  }

  /* ---------- Schnittstelle ---------- */
  function group(name) {
    if (!groups[name]) { groups[name] = { name: name, meshes: [], gpu: null, opacity: 1, visible: true, z: order.length, moving: 0, fade: false }; order.push(name); }
    return groups[name];
  }
  function repaint() { if (map && attached) map.triggerRepaint(); }
  /* Darf sich gerade etwas bewegen? */
  function live() { return animate && attached && enabled && !asleep && !document.hidden && !(calmQuery && calmQuery.matches); }
  /* Die Uhr der Bewegung weiterstellen, bei jedem Bild. mpp: Meter je Bildpunkt in der Mitte der Karte. */
  function advance(mpp) {
    var now = performance.now(), dt = last ? Math.min(0.25, Math.max(0, (now - last) / 1000)) : 0;
    last = now;
    if (!dt || !live()) return;
    var k = Math.max(0.4, Math.min(2.4, Math.sqrt(mpp / 100)));          // herausgezoomt etwas schneller, aus der Nähe langsamer: so bleibt der Zug überall dezent
    clock += dt; flow[0] += wind[0] * k * dt; flow[1] += wind[1] * k * dt; flow[2] += EVO * dt;
  }
  function tick() {            // bewegte Muster brauchen laufend neue Bilder: Niederschlag öfter, Wolken und Nebel seltener
    clearTimeout(timer); timer = 0;
    if (!live()) return;
    if (Date.now() - idleAt > IDLE_MS) { asleep = true; return; }          // lange keine Bedienung: anhalten
    var ms = 0;
    order.forEach(function (n) { var g = groups[n]; if (g.moving && g.visible && g.opacity > 0.003 && g.meshes.length) ms = ms ? Math.min(ms, g.moving) : g.moving; });
    if (!ms) return;
    repaint();
    timer = setTimeout(tick, ms);
  }
  function wake() {            // jemand bedient die App: die Bewegung läuft (wieder)
    idleAt = Date.now();
    if (asleep) { asleep = false; last = 0; tick(); }
  }
  function set(name, meshes, opts) {
    var g = group(name);
    dropGpu(g);
    g.meshes = (meshes || []).filter(function (m) { return m && m.idx && m.idx.length; });
    if (opts) style(name, opts); else { repaint(); tick(); }
  }
  function style(name, o) {
    var g = group(name);
    if (o && typeof o.opacity === 'number' && isFinite(o.opacity)) g.opacity = Math.max(0, Math.min(1, o.opacity));
    if (o && o.visible !== undefined) g.visible = !!o.visible;
    if (o && typeof o.z === 'number') g.z = o.z;
    if (o && o.fade !== undefined) g.fade = !!o.fade;            // true: verblasst nahe der Kamera wie die Bänder der Routen (Lufträume)
    if (o && o.moving !== undefined) g.moving = o.moving === true ? 90 : Math.max(0, +o.moving || 0);          // Abstand der Bilder in ms, 0: steht still
    repaint(); tick();
  }
  function attach(m, beforeId) {
    map = m; before = beforeId || null;
    if (!R) { info.error = 'ohne die Schicht für Routen in 3D'; return false; }
    var add = function () {
      if (map.getLayer(ID)) return;
      try { map.addLayer(layer, before && map.getLayer(before) ? before : undefined); attached = true; }
      catch (e) { attached = false; info.error = String(e && e.message ? e.message : e); }
    };
    add();
    map.on('webglcontextrestored', function () { res = null; order.forEach(function (n) { groups[n].gpu = null; }); setTimeout(function () { add(); repaint(); }, 0); });
    map.on('styledata', function () { if (attached && !map.getLayer(ID)) add(); });
    document.addEventListener('visibilitychange', function () { if (document.hidden) tick(); else wake(); });
    ['pointerdown', 'pointermove', 'wheel', 'keydown', 'touchstart'].forEach(function (t) { window.addEventListener(t, wake, { passive: true, capture: true }); });
    map.on('movestart', wake);
    if (calmQuery) { if (calmQuery.addEventListener) calmQuery.addEventListener('change', tick); else if (calmQuery.addListener) calmQuery.addListener(tick); }
    return attached;
  }

  window.AlpiMesh3D = {
    id: ID, attach: attach, set: set, style: style, builder: builder, triangulate: triangulate,
    clear: function (name) { set(name, []); },
    ready: function () { return attached && enabled; },
    /* Bewegte Muster anhalten und auf den Anfang stellen (für Bildschirmfotos und Tests) oder wieder laufen lassen */
    animate: function (on) { animate = !!on; if (!animate) { clock = 0; flow = [0, 0, 0]; } last = 0; repaint(); tick(); },
    /* Zug der Wolken in km/s nach Ost und Nord, bei rund 100 m je Bildpunkt; [0, 0]: sie ziehen nicht, verformen sich nur */
    wind: function (vx, vy) { wind = [isFinite(vx) ? +vx : 0, isFinite(vy) ? +vy : 0]; },
    stats: function () {
      var o = { attached: attached, enabled: enabled, error: info.error, frames: info.frames, draws: info.draws, tris: info.tris, animate: animate, groups: {},
        motion: { live: live(), ticking: !!timer, asleep: asleep, calm: !!(calmQuery && calmQuery.matches), clock: clock, flow: flow.slice(), wind: wind.slice() } };
      order.forEach(function (n) { var g = groups[n]; o.groups[n] = { meshes: g.meshes.length, verts: g.meshes.reduce(function (s, m) { return s + m.verts; }, 0), tris: g.meshes.reduce(function (s, m) { return s + m.idx.length / 3; }, 0), opacity: g.opacity, visible: g.visible, moving: g.moving }; });
      return o;
    }
  };
})();
