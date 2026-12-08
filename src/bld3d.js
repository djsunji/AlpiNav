/* AlpiNav – Gebäude der Flugplätze in 3D (window.AlpiBld3D): Fassaden wie an echten Gebäuden.
 *
 * Die Karte kann Gebäude nur hochziehen und mit einem Muster bekleben, das sich in jeder Zoomstufe anders über die Wände legt.
 * Diese Schicht zeichnet die Gebäude darum selbst, mit denselben Kameradaten wie die Routen in 3D: Wände, Dächer und beim Tower
 * die Kanzel. Die Fassade rechnet der Grafikchip für jeden Bildpunkt aus, in Metern am Gebäude:
 *   übrige Gebäude   Putz in einigen Farbtönen, Fenster je Geschoss mit Rahmen, Sims und Spiegelung, Türen im Erdgeschoss,
 *                    ein dunklerer Sockel und die Abdeckung der Brüstung am Dachrand
 *   Terminal         Glasfassade mit Pfosten, Riegeln und dunklen Brüstungsbändern, Eingänge unten, helle Blende oben
 *   Hangar           Trapezblech mit Rippen, ein Lichtband unter dem Dach, das grosse Tor auf der Seite zum Flugplatz hin,
 *                    sonst einzelne Türen
 *   Tower            Betonschaft mit schmalen Fenstern, darauf die verglaste Kanzel und ein vorstehendes Dach
 *   Dächer           Kies oder Folie mit Flecken, beim Hangar Blech mit Falzen
 * Aus der Ferne gehen die Einzelheiten in ihre Mischfarbe über, so flimmert nichts.
 *
 * Die Gebäude kommen von airports3d.js (Umriss, Art, Höhe). Die Höhe des Bodens holt diese Schicht selbst aus dem Gelände und
 * gleicht sie nach, sobald feinere Kacheln da sind. Wie bei der Karte stehen die Gebäude auf dem überhöhten Gelände, sind selbst
 * aber nicht überhöht. Geht etwas schief, meldet die Schicht das, und airports3d.js zeigt die Gebäude wieder wie die Karte. */
(function () {
  'use strict';
  var L = window.AlpiLib, R = window.AlpiRoute3D, M = window.AlpiMesh3D;
  var ID = 'buildings-3d', MAX_VERTS = 65000, STRIDE = 13, RAD = Math.PI / 180;
  var K = { wall: 0, glass: 1, hangar: 2, gate: 3, shaft: 4, cab: 5, roof: 6, tin: 7, slab: 8 };
  var map = null, gl = null, res = null, attached = false, enabled = true, before = null, wired = false;
  var follow = null, minzoom = 0, onFail = null;
  var feats = [], meshes = [], gpu = null, lastKey = '';
  var info = { frames: 0, draws: 0, tris: 0, error: '', buildings: 0, pending: 0, kinds: {}, verts: 0, builds: 0 };
  // Sonne aus Südsüdwest, 40° hoch: (Ost, Nord, oben)
  var SUN = (function () { var az = 200 * RAD, el = 40 * RAD; return [Math.sin(az) * Math.cos(el), Math.cos(az) * Math.cos(el), Math.sin(el)]; })();

  var VS = [
    'precision highp float;',
    'attribute vec3 a_pos; attribute float a_hgt; attribute vec2 a_fac; attribute vec3 a_nrm; attribute vec4 a_info;',
    'uniform mat4 u_matrix; uniform float u_exag;',
    'varying vec2 v_fac; varying float v_hgt; varying vec3 v_nrm; varying vec4 v_info; varying float v_w;',
    // a_pos.z: Boden in m, a_hgt: Höhe darüber in m. Die Abbildung überhöht alles: der Boden soll es sein, das Gebäude nicht
    'void main() { vec4 p = u_matrix * vec4(a_pos.xy, a_pos.z + a_hgt / u_exag, 1.0); gl_Position = p;',
    '  v_fac = a_fac; v_hgt = a_hgt; v_nrm = a_nrm; v_info = a_info; v_w = p.w; }'].join('\n');
  var FS = [
    '#ifdef GL_FRAGMENT_PRECISION_HIGH', 'precision highp float;', '#else', 'precision mediump float;', '#endif',
    'uniform vec3 u_light; uniform float u_mppw;',
    'varying vec2 v_fac; varying float v_hgt; varying vec3 v_nrm; varying vec4 v_info; varying float v_w;',
    'float hash(vec2 p) { vec3 q = fract(vec3(p.xyx) * 0.1031); q += dot(q, q.yzx + 33.33); return fract((q.x + q.y) * q.z); }',
    'float vnoise(vec2 p) { vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);',
    '  return mix(mix(hash(i), hash(i + vec2(1.0, 0.0)), f.x), mix(hash(i + vec2(0.0, 1.0)), hash(i + vec2(1.0, 1.0)), f.x), f.y); }',
    // 1 zwischen lo und hi, mit weichen Kanten der Breite a (in Metern, etwa ein Bildpunkt)
    'float band(float x, float lo, float hi, float a) { return clamp(smoothstep(lo - a, lo + a, x) - smoothstep(hi - a, hi + a, x), 0.0, 1.0); }',
    'float rect(vec2 p, vec2 lo, vec2 hi, float a) { return band(p.x, lo.x, hi.x, a) * band(p.y, lo.y, hi.y, a); }',
    // Glas: unten dunkel, oben spiegelt der Himmel; r: Zufall je Scheibe
    'vec3 glass(float t, float r) { return mix(vec3(0.19, 0.26, 0.33), vec3(0.60, 0.70, 0.79), clamp(0.16 + 0.46 * t + 0.26 * (r - 0.5), 0.0, 1.0)); }',
    'void main() {',
    '  float kind = floor(v_info.x + 0.5), wid = floor((v_info.x - kind) * 100.0 + 0.5), h = v_info.y, seed = v_info.z, bw = max(v_info.w, 0.5);',
    '  float mpp = max(v_w * u_mppw, 0.004);',                            // Meter je Bildpunkt an dieser Stelle
    '  float a = 0.6 * mpp;',
    '  float fine = 1.0 - smoothstep(0.08, 0.25, mpp);',                  // Rippen, Fugen, Körnung
    '  float detail = 1.0 - smoothstep(0.6, 1.6, mpp);',                  // Fenster, Türen, Tore
    '  float bi = floor(v_fac.x), bx = fract(v_fac.x) * bw, um = v_fac.x * bw, z = v_hgt;',      // Feld der Fassade, Lage darin und entlang der Wand in m
    '  vec3 col = vec3(0.85);',
    '  if (kind < 0.5) {',                                                // übrige Gebäude
    '    vec3 wall = seed < 0.34 ? vec3(0.90, 0.88, 0.84) : seed < 0.67 ? vec3(0.87, 0.84, 0.79) : vec3(0.84, 0.85, 0.86);',
    '    float fh = 3.3, fl = floor(z / fh), fy = z - fl * fh, r = hash(vec2(bi + 13.0 * seed + 3.7 * wid, fl));',
    '    float ok = step(1.7, bw) * step(fl * fh + 2.6, h - 0.05) * step(0.0, z);',          // ein Fenster nur, wo es ganz unter dem Dach Platz hat
    '    float door = (fl < 0.5 && hash(vec2(bi + 7.31 * wid, 7.0 + seed * 31.0)) < 0.2) ? step(1.7, bw) : 0.0;',
    '    float x0 = 0.27 * bw, x1 = 0.73 * bw; vec2 p = vec2(bx, fy);',
    '    float outer = rect(p, vec2(x0 - 0.06, 0.88), vec2(x1 + 0.06, 2.42), a) * ok * (1.0 - door);',
    '    float inner = rect(p, vec2(x0 + 0.04, 0.95), vec2(x1 - 0.04, 2.35), a);',
    '    float sill = rect(p, vec2(x0 - 0.13, 0.79), vec2(x1 + 0.13, 0.88), a) * ok * (1.0 - door);',
    '    vec3 g = glass((fy - 0.95) / 1.4, r);',
    '    g = mix(g, vec3(0.92, 0.90, 0.85), step(0.84, r) * 0.55);',          // hinter einzelnen Scheiben ein Vorhang
    '    g *= 1.0 - 0.35 * band(fy, 2.17, 2.4, a);',                          // Schatten unter dem Sturz
    '    vec3 c = mix(wall, mix(vec3(0.95, 0.95, 0.94), g, inner), outer);',
    '    c = mix(c, vec3(0.97, 0.97, 0.96), sill);',
    '    float d = rect(p, vec2(0.5 * bw - 0.55, -2.0), vec2(0.5 * bw + 0.55, 2.25), a) * door;',
    '    c = mix(c, mix(vec3(0.33, 0.30, 0.27), vec3(0.45, 0.42, 0.38), band(fy, 1.2, 2.1, a) * band(bx, 0.5 * bw - 0.4, 0.5 * bw + 0.4, a)), d);',
    '    col = mix(mix(wall, glass(0.5, 0.5), 0.2 * step(1.7, bw)), c, detail);',
    '    col = mix(col, col * 0.82, band(z, -3.0, 0.45, a));',                 // Sockel
    '    col = mix(col, vec3(0.70, 0.72, 0.74), band(z, h - 0.02, h + 2.0, a));',          // Abdeckung der Brüstung
    '  } else if (kind < 1.5) {',                                         // Terminal: Glasfassade
    '    float fh = 4.2, fl = floor(z / fh), fy = z - fl * fh, pw = 0.5 * bw, px = fract(v_fac.x * 2.0) * pw;',
    '    float r = hash(vec2(floor(v_fac.x * 2.0) + 17.0 * seed, fl));',
    '    vec3 g = mix(vec3(0.26, 0.39, 0.47), vec3(0.62, 0.73, 0.80), clamp(0.12 + 0.55 * z / max(h, 4.0) + 0.22 * (r - 0.5), 0.0, 1.0));',
    '    vec3 frame = vec3(0.64, 0.68, 0.72);',
    '    float post = 1.0 - band(px, 0.05, pw - 0.05, a);',
    '    float slab = band(fy, -0.02, 0.75, a) * step(0.5, fl);',          // dunkles Band vor jeder Decke ausser unten
    '    float rail = band(fy, 2.95, 3.04, a);',
    '    vec3 c = mix(g, vec3(0.29, 0.33, 0.37), slab);',
    '    c = mix(c, frame, max(post, rail));',
    '    float entry = (fl < 0.5 && hash(vec2(bi + 5.3 * wid, 3.0 + seed * 17.0)) < 0.25) ? 1.0 : 0.0;',
    '    c = mix(c, vec3(0.17, 0.21, 0.25), rect(vec2(px, fy), vec2(0.12, -2.0), vec2(pw - 0.12, 2.3), a) * entry);',
    '    col = mix(mix(g, frame, 0.18), c, detail);',
    '    col = mix(col, col * 0.85, band(z, -3.0, 0.3, a));',
    '    col = mix(col, vec3(0.90, 0.91, 0.92), band(z, h - 0.85, h + 2.0, a));',          // helle Blende am Dachrand
    '  } else if (kind < 3.5) {',                                         // Hangar: Blech, Lichtband, Tor
    '    vec3 metal = seed < 0.4 ? vec3(0.80, 0.82, 0.83) : seed < 0.75 ? vec3(0.66, 0.71, 0.76) : vec3(0.83, 0.80, 0.73);',
    '    vec3 c = metal * (1.0 + 0.06 * sin(um * 10.47) * fine);',            // Rippen alle 60 cm
    '    c = mix(c, vec3(0.86, 0.90, 0.92), band(z, h - 1.9, h - 0.9, a) * step(6.0, h) * 0.85);',
    '    if (kind > 2.5) {',                                                // das grosse Tor: blaugraue Flügel mit Rippen und Fugen
    '      float len = v_fac.y, dh = clamp(h * 0.75, 3.5, max(3.5, h - 2.2)), x0 = 0.06 * len, x1 = 0.94 * len;',
    '      float inDoor = rect(vec2(um, z), vec2(x0, -3.0), vec2(x1, dh), a);',
    '      float n = max(2.0, floor((x1 - x0) / 5.0 + 0.5)), w = (x1 - x0) / n, seg = fract((um - x0) / w) * w;',
    '      vec3 dc = vec3(0.52, 0.58, 0.64) * (1.0 + 0.06 * sin(z * 10.47) * fine);',
    '      dc = mix(dc, vec3(0.30, 0.33, 0.36), 1.0 - band(seg, 0.08, w - 0.08, a));',
    '      float wy = band(z, 2.9, 3.5, a) * band(fract((um - x0) / 2.5) * 2.5, 0.6, 1.9, a) * step(4.6, dh);',          // Fensterreihe in den Flügeln
    '      dc = mix(dc, glass(0.6, 0.5), wy);',
    '      c = mix(c, dc, inDoor);',
    '      float frame = band(z, dh, dh + 0.35, a) * band(um, x0 - 0.35, x1 + 0.35, a) + (band(um, x0 - 0.35, x0, a) + band(um, x1, x1 + 0.35, a)) * step(z, dh + 0.35);',
    '      c = mix(c, vec3(0.26, 0.28, 0.30), clamp(frame, 0.0, 1.0));',          // Laufschiene oben und Pfosten
    '    } else {',
    '      float pd = hash(vec2(bi + 4.1 * wid, 5.0 + seed * 23.0)) < 0.18 ? step(1.5, bw) : 0.0;',
    '      c = mix(c, vec3(0.38, 0.42, 0.46), rect(vec2(bx, z), vec2(0.5 * bw - 0.5, -2.0), vec2(0.5 * bw + 0.5, 2.15), a) * pd);',
    '    }',
    '    col = mix(kind > 2.5 ? mix(metal, vec3(0.52, 0.58, 0.64), 0.7) : metal, c, detail);',
    '    col = mix(col, vec3(0.62, 0.62, 0.60), band(z, -3.0, 0.5, a));',          // Betonsockel
    '    col = mix(col, vec3(0.60, 0.62, 0.64), band(z, h - 0.02, h + 2.0, a));',
    '  } else if (kind < 4.5) {',                                         // Schaft des Towers
    '    vec3 conc = vec3(0.86, 0.87, 0.88);',
    '    vec3 c = conc * (1.0 - 0.06 * band(fract(z / 1.2) * 1.2, 0.0, 0.03, a) * fine);',          // Fugen der Schalung
    '    float fy = mod(z, 3.0);',
    '    float mid = floor(floor(v_fac.y / bw + 0.5) * 0.5);',
    '    float slit = rect(vec2(bx, fy), vec2(0.5 * bw - 0.22, 0.7), vec2(0.5 * bw + 0.22, 2.3), a) * step(1.0, z) * step(abs(bi - mid), 0.5);',
    '    c = mix(c, glass(fy / 3.0, hash(vec2(bi, floor(z / 3.0)))), slit);',
    '    col = mix(conc, c, detail);',
    '    col = mix(col, vec3(0.70, 0.72, 0.74), band(z, h - 0.02, h + 2.0, a));',
    '  } else if (kind < 5.5) {',                                         // Kanzel: v_fac.y Höhe in der Kanzel, h ihre ganze Höhe
    '    float cy = v_fac.y;',
    '    vec3 g = mix(vec3(0.11, 0.17, 0.23), vec3(0.42, 0.52, 0.62), clamp(cy / max(h, 1.0) * 0.8 + 0.1, 0.0, 1.0));',
    '    float post = 1.0 - band(bx, 0.05, bw - 0.05, a), sill = band(cy, -1.0, 0.9, a) + band(cy, h - 0.12, h + 1.0, a);',
    '    vec3 c = mix(g, vec3(0.22, 0.25, 0.28), clamp(max(post, sill), 0.0, 1.0));',
    '    col = mix(mix(g, vec3(0.22, 0.25, 0.28), 0.25), c, detail);',
    '  } else if (kind < 6.5) {',                                         // Flachdach: Kies oder Folie
    '    vec3 base = seed < 0.5 ? vec3(0.66, 0.67, 0.66) : vec3(0.77, 0.78, 0.79);',
    '    col = base * (0.97 + 0.05 * vnoise(v_fac / 4.0 + seed * 9.0)) * (1.0 + 0.06 * (vnoise(v_fac * 2.5) - 0.5) * fine);',
    '  } else if (kind < 7.5) {',                                         // Blechdach mit Falzen quer zur langen Seite
    '    col = vec3(0.75, 0.77, 0.79) * (1.0 - 0.12 * band(fract(v_fac.x / 0.6) * 0.6, 0.0, 0.05, a) * fine) * (0.97 + 0.06 * vnoise(v_fac / 9.0 + seed * 5.0));',
    '  } else {',                                                         // Platten: Boden und Dach der Kanzel
    '    col = vec3(0.90, 0.92, 0.94);',
    '  }',
    '  vec3 n = normalize(v_nrm);',
    '  float sun = max(dot(n, u_light), 0.0);',
    '  float lit = n.z > 0.5 ? 0.86 + 0.14 * sun : 0.60 + 0.40 * sun;',
    '  float ao = n.z > 0.5 ? 1.0 : mix(0.80, 1.0, smoothstep(-0.5, 3.0, z));',          // unten etwas dunkler, wie im Schatten des Bodens
    '  gl_FragColor = vec4(col * lit * ao, 1.0);',
    '}'].join('\n');

  /* ---------- Grafik ---------- */
  function compile(type, src) {
    var s = gl.createShader(type);
    gl.shaderSource(s, src); gl.compileShader(s);
    if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) { var log = gl.getShaderInfoLog(s); gl.deleteShader(s); throw new Error('Shader: ' + log); }
    return s;
  }
  var ATTRS = [['a_pos', 3, 0], ['a_hgt', 1, 12], ['a_fac', 2, 16], ['a_nrm', 3, 24], ['a_info', 4, 36]];
  function setup() {
    var p = gl.createProgram(), a = compile(gl.VERTEX_SHADER, VS), b = compile(gl.FRAGMENT_SHADER, FS);
    gl.attachShader(p, a); gl.attachShader(p, b);
    ATTRS.forEach(function (at, i) { gl.bindAttribLocation(p, i, at[0]); });
    gl.linkProgram(p); gl.deleteShader(a); gl.deleteShader(b);
    if (!gl.getProgramParameter(p, gl.LINK_STATUS)) { var log = gl.getProgramInfoLog(p); gl.deleteProgram(p); throw new Error('Programm: ' + log); }
    var u = {};
    ['u_matrix', 'u_exag', 'u_light', 'u_mppw'].forEach(function (n) { u[n] = gl.getUniformLocation(p, n); });
    var vao = null;
    if (typeof gl.createVertexArray === 'function') vao = { make: function () { return gl.createVertexArray(); }, bind: function (v) { gl.bindVertexArray(v); }, drop: function (v) { gl.deleteVertexArray(v); } };
    else {
      var ext = gl.getExtension('OES_vertex_array_object');
      if (ext) vao = { make: function () { return ext.createVertexArrayOES(); }, bind: function (v) { ext.bindVertexArrayOES(v); }, drop: function (v) { ext.deleteVertexArrayOES(v); } };
    }
    res = { p: p, u: u, vao: vao };
    gpu = null;
  }
  function dropGpu() {
    if (gpu && gl) gpu.forEach(function (b) { try { gl.deleteBuffer(b.f); gl.deleteBuffer(b.i); if (b.vao && res && res.vao) res.vao.drop(b.vao); } catch (e) { /* Kontext ist weg */ } });
    gpu = null;
  }
  function pointers(b) {
    gl.bindBuffer(gl.ARRAY_BUFFER, b.f);
    ATTRS.forEach(function (at, i) { gl.enableVertexAttribArray(i); gl.vertexAttribPointer(i, at[1], gl.FLOAT, false, STRIDE * 4, at[2]); });
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, b.i);
  }
  function upload() {
    gpu = meshes.map(function (m) {
      var b = { f: gl.createBuffer(), i: gl.createBuffer(), n: m.idx.length, vao: null };
      gl.bindBuffer(gl.ARRAY_BUFFER, b.f); gl.bufferData(gl.ARRAY_BUFFER, m.f, gl.STATIC_DRAW);
      if (res.vao) { b.vao = res.vao.make(); res.vao.bind(b.vao); }          // der Indexpuffer gehört zum eigenen Satz von Zeigern (siehe mesh3d.js)
      gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, b.i); gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, m.idx, gl.STATIC_DRAW);
      if (res.vao) { pointers(b); res.vao.bind(null); }
      return b;
    });
  }
  function exaggeration() {
    try { var t = map.getTerrain(); return t && isFinite(t.exaggeration) && t.exaggeration > 0 ? t.exaggeration : 1; } catch (e) { return 1; }
  }
  function mul(m, x, y, z) {
    return [0, 1, 2, 3].map(function (i) { return m[i] * x + m[4 + i] * y + m[8 + i] * z + m[12 + i]; });
  }
  /* Meter je Bildpunkt, geteilt durch die Tiefe w: in der Kartenmitte ausgemessen. Weiter hinten wächst beides gleich. */
  function mppPerW(m) {
    var c = map.getCenter(), g = groundAt(c.lng, c.lat) || 0;
    var x = L.mercX(c.lng) - R.origin[0], y = L.mercY(c.lat) - R.origin[1], d = 1 / (40075016.686 * Math.cos(c.lat * RAD));
    var p0 = mul(m, x, y, g), p1 = mul(m, x + d, y, g);
    if (!(p0[3] > 0) || !(p1[3] > 0)) return 0.001;
    var dx = (p1[0] / p1[3] - p0[0] / p0[3]) * gl.drawingBufferWidth / 2, dy = (p1[1] / p1[3] - p0[1] / p0[3]) * gl.drawingBufferHeight / 2;
    var ppm = Math.sqrt(dx * dx + dy * dy);
    return ppm > 0 && isFinite(ppm) ? 1 / (ppm * p0[3]) : 0.001;
  }
  function shown() {
    if (!map || map.getZoom() < minzoom) return false;
    try { return !follow || !map.getLayer(follow) || map.getLayoutProperty(follow, 'visibility') !== 'none'; } catch (e) { return true; }
  }
  function draw(args) {
    info.draws = 0; info.tris = 0;
    var main = args && args.defaultProjectionData ? args.defaultProjectionData.mainMatrix : null;
    if (!main || !enabled || !R || !meshes.length || !shown()) return;
    if (!res) setup();
    if (!gpu) upload();
    var m = R.matrixFrom(main);
    var saved = null;
    if (!res.vao) { saved = []; for (var i = 0; i < ATTRS.length; i++) saved.push(gl.getVertexAttrib(i, gl.VERTEX_ATTRIB_ARRAY_ENABLED)); }
    gl.useProgram(res.p);
    gl.uniformMatrix4fv(res.u.u_matrix, false, new Float32Array(m));
    gl.uniform1f(res.u.u_exag, exaggeration());
    gl.uniform3f(res.u.u_light, SUN[0], SUN[1], SUN[2]);
    gl.uniform1f(res.u.u_mppw, mppPerW(m));
    gl.enable(gl.DEPTH_TEST); gl.depthFunc(gl.LEQUAL); gl.depthMask(true);
    gl.disable(gl.CULL_FACE);
    gpu.forEach(function (b) {
      if (!b.n) return;
      if (res.vao) res.vao.bind(b.vao); else pointers(b);
      gl.drawElements(gl.TRIANGLES, b.n, gl.UNSIGNED_SHORT, 0);
      info.draws++; info.tris += b.n / 3;
    });
    if (res.vao) res.vao.bind(null);
    else saved.forEach(function (on, i) { if (on) gl.enableVertexAttribArray(i); else gl.disableVertexAttribArray(i); });
  }
  function fail(e) {
    if (!info.error && window.console) console.warn('AlpiNav Gebäude in 3D:', e);
    info.error = String(e && e.message ? e.message : e); enabled = false;
    if (onFail) setTimeout(onFail, 0);
  }
  var layer = {
    id: ID, type: 'custom', renderingMode: '3d',
    onAdd: function (m, context) { gl = context; res = null; gpu = null; },
    onRemove: function () {
      dropGpu();
      if (res && gl) { try { gl.deleteProgram(res.p); } catch (e) { /* Kontext ist weg */ } }
      res = null;
    },
    render: function (context, args) {
      info.frames++;
      try { draw(args); } catch (e) { fail(e); }
    }
  };

  /* ---------- Gebäude bauen ---------- */
  function terrainOn() { try { return !!(map && map.getTerrain && map.getTerrain()); } catch (e) { return false; } }
  /* Höhe des Bodens in m (nicht überhöht); null: dort ist das Gelände noch nicht geladen */
  function groundAt(lon, lat) {
    if (!terrainOn()) return 0;
    var A = window.AlpiNavApp, v = A && A.terrainAt ? A.terrainAt({ lng: lon, lat: lat }) : null;
    return v === null || v === undefined || !isFinite(v) ? null : v;
  }
  function writer() {
    var out = [], f = [], idx = [], n = 0, OX = R.origin[0], OY = R.origin[1];
    function flush() { if (idx.length) out.push({ f: new Float32Array(f), idx: new Uint16Array(idx), verts: n }); f = []; idx = []; n = 0; }
    return {
      room: function (k) { if (n + k > MAX_VERTS) flush(); },
      /* Eckpunkt: Ort, Boden und Höhe darüber in m, Lage in der Fassade, Richtung nach aussen, Art, Höhe des Gebäudes, Zufall, Feldbreite */
      v: function (p, g, hgt, fu, fv, nrm, kind, h, seed, bw) {
        f.push(L.mercX(p[2]) - OX, L.mercY(p[3]) - OY, g, hgt, fu, fv, nrm[0], nrm[1], nrm[2], kind, h, seed, bw);
        return n++;
      },
      tri: function (a, b, c) { idx.push(a, b, c); },
      quad: function (a, b, c, d) { idx.push(a, b, c, c, b, d); },
      done: function () { flush(); return out; }
    };
  }
  /* Umriss in Metern um seine Mitte, gegen den Uhrzeigersinn, ohne doppelte Punkte: [x, y, Länge, Breite] */
  function local(ring) {
    var pts = ring.slice(), last = pts[pts.length - 1];
    if (pts.length > 1 && last[0] === pts[0][0] && last[1] === pts[0][1]) pts.pop();
    if (pts.length < 3) return null;
    var lon0 = 0, lat0 = 0;
    pts.forEach(function (p) { lon0 += p[0]; lat0 += p[1]; });
    lon0 /= pts.length; lat0 /= pts.length;
    var kx = 111320 * Math.cos(lat0 * RAD), ky = 110540, out = [];
    pts.forEach(function (p) {
      var q = [(p[0] - lon0) * kx, (p[1] - lat0) * ky, p[0], p[1]], l = out[out.length - 1];
      if (!l || Math.hypot(q[0] - l[0], q[1] - l[1]) > 0.3) out.push(q);
    });
    while (out.length > 3 && Math.hypot(out[0][0] - out[out.length - 1][0], out[0][1] - out[out.length - 1][1]) <= 0.3) out.pop();
    if (out.length < 3) return null;
    var area = 0;
    for (var i = 0; i < out.length; i++) { var a = out[i], b = out[(i + 1) % out.length]; area += a[0] * b[1] - b[0] * a[1]; }
    if (area < 0) out.reverse();
    return { pts: out, lon0: lon0, lat0: lat0, kx: kx, ky: ky, area: Math.abs(area) / 2 };
  }
  function scaled(loc, s) {
    return loc.pts.map(function (p) { var x = p[0] * s, y = p[1] * s; return [x, y, loc.lon0 + x / loc.kx, loc.lat0 + y / loc.ky]; });
  }
  /* Richtung der längsten Seite: danach richten sich die Falze auf dem Blechdach */
  function axisOf(P) {
    var best = [1, 0], bl = 0;
    for (var i = 0; i < P.length; i++) {
      var p = P[i], q = P[(i + 1) % P.length], dx = q[0] - p[0], dy = q[1] - p[1], l = Math.hypot(dx, dy);
      if (l > bl) { bl = l; best = [dx / l, dy / l]; }
    }
    return best;
  }
  /* Seite mit dem Tor eines Hangars: eine lange Seite, möglichst zum Flugplatz hin */
  function gateOf(P, loc, pr) {
    var to = null;
    if (isFinite(pr.ax) && isFinite(pr.ay)) {
      var tx = (pr.ax - loc.lon0) * loc.kx, ty = (pr.ay - loc.lat0) * loc.ky, tl = Math.hypot(tx, ty);
      if (tl > 1) to = [tx / tl, ty / tl];
    }
    var best = -1, score = 0;
    for (var i = 0; i < P.length; i++) {
      var p = P[i], q = P[(i + 1) % P.length], dx = q[0] - p[0], dy = q[1] - p[1], l = Math.hypot(dx, dy);
      if (l < 8) continue;
      var s = l * (to ? 0.6 + 0.4 * ((dy / l) * to[0] + (-dx / l) * to[1]) : 1);
      if (s > score) { score = s; best = i; }
    }
    return best;
  }
  /* Wände entlang des Umrisses von Höhe z0 bis z1. gb: Boden je Eckpunkt unten, gc: Boden oben */
  function walls(w, P, gb, gc, z0, z1, kind, o) {
    var n = P.length;
    for (var i = 0; i < n; i++) {
      var p = P[i], q = P[(i + 1) % n], dx = q[0] - p[0], dy = q[1] - p[1], len = Math.hypot(dx, dy);
      if (len < 0.05) continue;
      var nrm = [dy / len, -dx / len, 0];                                // nach aussen (Umlauf gegen den Uhrzeigersinn)
      var bays = Math.max(1, Math.round(len / o.bay)), bw = len / bays;
      var k = (kind === K.hangar && i === o.gate ? K.gate : kind) + (i % 40) * 0.01, cab = kind === K.cab;          // Nummer der Wand im Bruchteil
      w.room(4);
      var a = w.v(p, gb[i], z0, 0, cab ? 0 : len, nrm, k, o.h, o.seed, bw);
      var b = w.v(q, gb[(i + 1) % n], z0, bays, cab ? 0 : len, nrm, k, o.h, o.seed, bw);
      var c = w.v(p, gc, z1, 0, cab ? z1 - z0 : len, nrm, k, o.h, o.seed, bw);
      var d = w.v(q, gc, z1, bays, cab ? z1 - z0 : len, nrm, k, o.h, o.seed, bw);
      w.quad(a, b, c, d);
    }
  }
  function triangles(P) {
    var ring = P.map(function (p) { return [p[0], p[1]]; });
    if (M && M.triangulate) return M.triangulate(ring);
    var out = []; for (var i = 1; i + 1 < ring.length; i++) out.push(0, i, i + 1);
    return out;
  }
  /* Deckel (Dach oder Boden) auf Höhe hgt; Lage in der Fassade: entlang und quer zur langen Seite in m */
  function cap(w, P, g, hgt, kind, o, up, ax) {
    var tris = triangles(P);
    if (!tris.length) return;
    w.room(P.length);
    var ids = P.map(function (p) { return w.v(p, g, hgt, p[0] * ax[0] + p[1] * ax[1], -p[0] * ax[1] + p[1] * ax[0], [0, 0, up ? 1 : -1], kind, o.h, o.seed, 1); });
    for (var t = 0; t + 2 < tris.length; t += 3) w.tri(ids[tris[t]], ids[tris[t + 1]], ids[tris[t + 2]]);
  }
  /* Ein Gebäude; false: der Boden darunter ist noch nicht geladen, null: kein brauchbarer Umriss */
  function building(w, f) {
    var pr = f.properties || {}, ring = f.geometry && f.geometry.coordinates && f.geometry.coordinates[0];
    var loc = ring && ring.length >= 4 ? local(ring) : null;
    if (!loc) return null;
    var P = loc.pts, h = +pr.h > 0 ? +pr.h : 8, b = +pr.b > 0 ? +pr.b : 0;
    var gc = groundAt(loc.lon0, loc.lat0);
    if (gc === null) return false;
    var gb = P.map(function (p) { var g = groundAt(p[2], p[3]); return g === null ? gc : g; });
    var s = Math.sin(loc.lon0 * 12.9898 + loc.lat0 * 78.233) * 43758.5453, seed = s - Math.floor(s);
    var kind = pr.kind === 'terminal' ? K.glass : pr.kind === 'hangar' ? K.hangar : pr.kind === 'tower' ? K.shaft : K.wall;
    var flat = P.map(function () { return gc; }), bot = b > 0 ? flat : gb, z0 = b > 0 ? b : -0.8;          // unten etwas in den Boden: keine Fuge am Hang
    var ax = axisOf(P), o = { h: h, seed: seed, bay: 3, gate: -1 };
    if (kind === K.shaft && h >= 12) {
      var cb = Math.max(b, h - 5.5), C = scaled(loc, 1.2), S = scaled(loc, 1.26);
      walls(w, P, bot, gc, z0, cb, K.shaft, { h: cb, seed: seed, bay: 2.4, gate: -1 });
      walls(w, C, flat, gc, cb, h - 0.7, K.cab, { h: h - 0.7 - cb, seed: seed, bay: 1.4, gate: -1 });
      cap(w, C, gc, cb, K.slab, o, false, ax);                              // Boden der Kanzel, von unten zu sehen
      walls(w, S, flat, gc, h - 0.7, h - 0.2, K.slab, o);
      cap(w, S, gc, h - 0.2, K.slab, o, true, ax);
    } else {
      if (kind === K.hangar) o.gate = gateOf(P, loc, pr);
      if (kind === K.shaft) o.bay = 2.4;
      walls(w, P, bot, gc, z0, h + 0.45, kind, o);                          // die Wände stehen als Brüstung etwas über das Dach
      cap(w, P, gc, h, kind === K.hangar ? K.tin : K.roof, o, true, ax);
    }
    if (b > 0) cap(w, P, gc, b, K.slab, o, false, ax);                      // Unterseite eines Teils, das nicht am Boden steht
    return true;
  }
  function groundKey() {
    return feats.map(function (f) {
      var r = f.geometry && f.geometry.coordinates && f.geometry.coordinates[0];
      if (!r || !r.length) return '';
      var g = groundAt(r[0][0], r[0][1]);
      return g === null ? 'x' : Math.round(g * 4);
    }).join(',');
  }
  function build() {
    if (!R) return;
    var w = writer(), pending = 0, n = 0, kinds = {};
    feats.forEach(function (f) {
      var ok = null;
      try { ok = building(w, f); } catch (e) { ok = null; }
      if (ok === false) pending++;
      if (!ok) return;
      n++;
      var k = (f.properties && f.properties.kind) || 'building';
      kinds[k] = (kinds[k] || 0) + 1;
    });
    dropGpu();
    meshes = w.done();
    info.buildings = n; info.pending = pending; info.kinds = kinds; info.builds++;
    info.verts = meshes.reduce(function (s, m) { return s + m.verts; }, 0);
    lastKey = map ? groundKey() : '';
    if (map && attached) map.triggerRepaint();
  }
  /* Sind feinere Kacheln des Geländes da, stimmt der Boden unter den Gebäuden vielleicht nicht mehr: dann neu bauen */
  function recheck() {
    if (!feats.length || !attached || !enabled) return;
    if (info.pending || groundKey() !== lastKey) build();
  }

  function attach(m, beforeId, opts) {
    map = m; before = beforeId || null;
    opts = opts || {};
    if (opts.follow !== undefined) follow = opts.follow;
    if (isFinite(opts.minzoom)) minzoom = +opts.minzoom;
    if (opts.onFail) onFail = opts.onFail;
    if (!R || !L) { info.error = 'ohne die Schicht für Routen in 3D'; return false; }
    if (!enabled) return false;
    var add = function () {
      if (map.getLayer(ID)) return;
      try { map.addLayer(layer, before && map.getLayer(before) ? before : undefined); attached = true; }
      catch (e) { attached = false; info.error = String(e && e.message ? e.message : e); }
    };
    add();
    if (!wired) {
      wired = true;
      map.on('webglcontextrestored', function () { res = null; gpu = null; setTimeout(function () { add(); if (map) map.triggerRepaint(); }, 0); });
      map.on('styledata', function () { if (attached && !map.getLayer(ID)) add(); });
      map.on('idle', recheck);
    }
    return attached;
  }

  window.AlpiBld3D = {
    id: ID, attach: attach,
    /* Die Gebäude als GeoJSON-Flächen mit kind ('', 'terminal', 'hangar', 'tower'), h und b in m, ax/ay: Ort des Flugplatzes */
    set: function (list) { feats = Array.isArray(list) ? list.slice() : []; build(); },
    ready: function () { return attached && enabled; },
    stats: function () {
      return { attached: attached, enabled: enabled, error: info.error, frames: info.frames, draws: info.draws, tris: info.tris,
        buildings: info.buildings, pending: info.pending, kinds: info.kinds, verts: info.verts, builds: info.builds, shown: shown() };
    }
  };
})();
