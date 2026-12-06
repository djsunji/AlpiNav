/* AlpiNav – Leeturbulenz und Rotoren schätzen (window.AlpiTurb). Reine Rechnung ohne Karte, läuft auch unter Node.
 *
 * Starker Wind über einem Kamm reisst im Lee ab: hinter dem Kamm ist die Luft turbulent, an steilen Leehängen können sich Rotoren
 * bilden. Geschätzt wird das aus zwei Dingen: dem Wind an exponierten Bergstationen von MeteoSchweiz (Mittel und Böenspitze der
 * letzten zehn Minuten) und der Form des Geländes. Für jeden Punkt eines Rasters wird gegen den Wind geschaut: steht dort innerhalb
 * von acht Kilometern ein Kamm deutlich höher, liegt der Punkt in dessen Lee. Wie stark die Turbulenz sein kann, richtet sich nach
 * dem Wind auf Kammhöhe. Schichtung der Luft, Leewellen in der Höhe und Thermik sind nicht berücksichtigt: das Ergebnis ist ein
 * Hinweis, wo man genauer hinschauen sollte, keine Vorhersage.
 *
 * Wind in Knoten, Richtungen in Grad (woher der Wind kommt), Höhen in Metern über Meer. */
(function (root, factory) {
  'use strict';
  var api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.AlpiTurb = api;
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';
  var RAD = Math.PI / 180, KY = 111.32;
  /* Stationen auf Gipfeln, Graten und Pässen: nur sie messen den Wind, der über die Kämme streicht. Talstationen zeigen den Talwind. */
  var EXPOSED = {};
  'JUN COV GOR TIT DIA EGH ATT WFJ PMA SAE CMA GSB NAS GUE BEH MTR PIL MLS GRH ROE DOL CIM CHA GEN NAP CHM HOE BAN UEB LAE'.split(' ').forEach(function (id) { EXPOSED[id] = 1; });
  var LEVELS = [{ kt: 15, name: 'mässig', color: [255, 210, 63] }, { kt: 25, name: 'stark', color: [255, 140, 26] }, { kt: 38, name: 'sehr stark', color: [224, 36, 94] }];
  var LEE_SLOPE = 0.16, LEE_DROP = 150;            // im Lee: der Kamm steht mindestens 9° über dem Punkt und 150 m höher
  var ROTOR_SLOPE = 0.30, ROTOR_DROP = 300, ROTOR_KT = 22;      // Rotor möglich: steiler Leehang (17°), 300 m unter dem Kamm, kräftiger Wind
  var GUST = 0.75;                                 // Böen zählen zu drei Vierteln
  var MAX_AGE = 45 * 60000;

  function clamp(v, a, b) { return v < a ? a : v > b ? b : v; }
  function fin(v) { return v !== null && v !== undefined && isFinite(v); }
  function levelOf(kt) { return kt >= LEVELS[2].kt ? 3 : kt >= LEVELS[1].kt ? 2 : kt >= LEVELS[0].kt ? 1 : 0; }
  function eff(kt, gust) { return Math.max(kt || 0, GUST * (gust || 0)); }

  /* Die Winde der exponierten Stationen: [{ id, name, lon, lat, alt, dir, kt, gust, time }] */
  function winds(stations, obs, now, maxAge) {
    var out = [];
    (stations || []).forEach(function (s) {
      var o = obs && obs[s[0]];
      if (!EXPOSED[s[0]] || !o || !fin(o.wkt)) return;
      if (o.time && now && Math.abs(now - o.time) > (maxAge || MAX_AGE)) return;
      var kt = Math.max(0, o.wkt), dir = fin(o.wdir) ? ((o.wdir % 360) + 360) % 360 : null;
      if (dir === null && kt >= 3) return;                                   // Wind ohne Richtung taugt nicht für das Lee
      out.push({ id: s[0], name: s[1], lon: s[2], lat: s[3], alt: s[4], dir: dir === null ? 0 : dir, kt: kt, gust: fin(o.gkt) ? Math.max(kt, o.gkt) : kt, time: o.time || 0 });
    });
    return out;
  }

  /* Windfeld aus den Stationen: nach Abstand und Höhenunterschied gewichtet, auf einem groben Gitter vorgerechnet.
   * sample(lon, lat, alt, out) füllt out = [u, v, kt, Böen]; u, v zeigen, wohin der Wind weht (Ost, Nord). */
  var BOX = { x0: 5.6, x1: 10.8, y0: 45.6, y1: 48.0, z0: 800, z1: 3600 };
  function windField(list) {
    var nx = 27, ny = 18, nz = 8, n = nx * ny * nz, U = new Float32Array(n), V = new Float32Array(n), S = new Float32Array(n), G = new Float32Array(n);
    var kx = KY * Math.cos(46.8 * RAD), st = (list || []).map(function (w) {
      var a = w.dir * RAD;
      return { x: w.lon * kx, y: w.lat * KY, z: w.alt, u: -Math.sin(a) * w.kt, v: -Math.cos(a) * w.kt, kt: w.kt, gust: w.gust };
    });
    for (var c = 0; c < nz; c++) for (var b = 0; b < ny; b++) for (var a = 0; a < nx; a++) {
      var x = (BOX.x0 + (BOX.x1 - BOX.x0) * a / (nx - 1)) * kx, y = (BOX.y0 + (BOX.y1 - BOX.y0) * b / (ny - 1)) * KY, z = BOX.z0 + (BOX.z1 - BOX.z0) * c / (nz - 1);
      var su = 0, sv = 0, ss = 0, sg = 0, sw = 0;
      for (var i = 0; i < st.length; i++) {
        var dx = (st[i].x - x) / 30, dy = (st[i].y - y) / 30, dz = (st[i].z - z) / 600, w = 1 / (dx * dx + dy * dy + dz * dz + 0.03);
        su += w * st[i].u; sv += w * st[i].v; ss += w * st[i].kt; sg += w * st[i].gust; sw += w;
      }
      var k = (c * ny + b) * nx + a;
      if (sw > 0) { U[k] = su / sw; V[k] = sv / sw; S[k] = ss / sw; G[k] = sg / sw; }
    }
    function sample(lon, lat, alt, out) {
      var fx = clamp((lon - BOX.x0) / (BOX.x1 - BOX.x0), 0, 1) * (nx - 1), fy = clamp((lat - BOX.y0) / (BOX.y1 - BOX.y0), 0, 1) * (ny - 1), fz = clamp((alt - BOX.z0) / (BOX.z1 - BOX.z0), 0, 1) * (nz - 1);
      var a0 = Math.min(nx - 2, Math.floor(fx)), b0 = Math.min(ny - 2, Math.floor(fy)), c0 = Math.min(nz - 2, Math.floor(fz)), tx = fx - a0, ty = fy - b0, tz = fz - c0;
      var u = 0, v = 0, s = 0, g = 0;
      for (var q = 0; q < 8; q++) {
        var da = q & 1, db = (q >> 1) & 1, dc = (q >> 2) & 1, w = (da ? tx : 1 - tx) * (db ? ty : 1 - ty) * (dc ? tz : 1 - tz), k = ((c0 + dc) * ny + b0 + db) * nx + a0 + da;
        u += w * U[k]; v += w * V[k]; s += w * S[k]; g += w * G[k];
      }
      out[0] = u; out[1] = v; out[2] = s; out[3] = g;
      return out;
    }
    return { n: st.length, sample: sample,
      at: function (lon, lat, alt) { var o = sample(lon, lat, alt, [0, 0, 0, 0]); return { dir: (Math.atan2(-o[0], -o[1]) / RAD + 360) % 360, kt: o[2], gust: o[3] }; } };
  }

  /* Das Gelände absuchen.
   * T: { x0, y0, dx, dy, nx, ny, z }: Höhen auf einem Raster, Punkt k = j * nx + i liegt bei (x0 + i * dx, y0 + j * dy), j von Süden nach Norden.
   * Ergebnis: level je Punkt (0 nichts, 1 mässig, 2 stark, 3 sehr stark), rotor je Punkt (0/1), zones: Stellen mit möglichen Rotoren. */
  function analyse(T, field, opt) {
    opt = opt || {};
    var nx = T.nx, ny = T.ny, n = nx * ny, z = T.z, level = new Uint8Array(n), rotor = new Uint8Array(n), count = [0, 0, 0, 0], rotors = 0;
    var res = { nx: nx, ny: ny, x0: T.x0, y0: T.y0, dx: T.dx, dy: T.dy, level: level, rotor: rotor, count: count, rotors: 0, zones: [], cells: n };
    if (!field || !field.n) return res;
    var cellX = T.dx * KY * Math.cos((T.y0 + T.dy * ny / 2) * RAD), cellY = T.dy * KY, step = opt.step || Math.min(cellX, cellY), reach = opt.reach || 8, N = Math.max(2, Math.round(reach / step));
    var BIN = Math.max(2, Math.round(4.5 / Math.min(cellX, cellY))), bx = Math.ceil(nx / BIN), by = Math.ceil(ny / BIN), bins = {};
    var w = [0, 0, 0, 0], k, i, j;
    for (j = 0; j < ny; j++) for (i = 0; i < nx; i++) {
      k = j * nx + i;
      var zp = z[k];
      if (!(zp > -400)) continue;                                            // keine Höhe bekannt
      var lon = T.x0 + i * T.dx, lat = T.y0 + j * T.dy;
      field.sample(lon, lat, Math.max(zp + 400, 1200), w);                    // die Richtung: der Wind etwas über dem Punkt
      var sp = Math.sqrt(w[0] * w[0] + w[1] * w[1]);
      if (sp < 1 || Math.max(w[2], GUST * w[3]) < LEVELS[0].kt * 0.5) continue;
      var sx = -w[0] / sp * step / cellX, sy = -w[1] / sp * step / cellY, best = 0, zc = zp, at = 0;
      for (var s = 1; s <= N; s++) {
        var xi = Math.round(i + sx * s), yj = Math.round(j + sy * s);
        if (xi < 0 || yj < 0 || xi >= nx || yj >= ny) break;
        var zs = z[yj * nx + xi];
        if (!(zs > -400)) continue;
        var slope = (zs - zp) / (s * step * 1000);
        if (slope > best) best = slope;
        if (slope >= LEE_SLOPE && zs > zc) { zc = zs; at = s; }               // der Kamm: der höchste Punkt, der deutlich über dem Ort steht
      }
      if (best < LEE_SLOPE || zc - zp < LEE_DROP) continue;
      field.sample(lon + sx * at * T.dx, lat + sy * at * T.dy, zc, w);       // der Wind auf Kammhöhe
      var v = eff(w[2], w[3]), lev = levelOf(v);
      if (!lev) continue;
      level[k] = lev; count[lev]++;
      if (best >= ROTOR_SLOPE && zc - zp >= ROTOR_DROP && v >= ROTOR_KT) {
        rotor[k] = 1; rotors++;
        var bk = Math.floor(j / BIN) * bx + Math.floor(i / BIN), score = v * best, bin = bins[bk];
        if (!bin) bin = bins[bk] = { n: 0, score: -1 };
        bin.n++;
        if (score > bin.score) { bin.score = score; bin.lon = lon; bin.lat = lat; bin.alt = zp; bin.crest = zc; bin.kt = w[2]; bin.gust = w[3]; bin.dir = (Math.atan2(-w[0], -w[1]) / RAD + 360) % 360; bin.level = lev; bin.slope = best; }
      }
    }
    res.rotors = rotors;
    res.zones = Object.keys(bins).map(function (key) { return bins[key]; }).filter(function (b) { return b.n >= (opt.minRotor || 3); })
      .sort(function (a, b) { return b.level - a.level || b.score * Math.sqrt(b.n) - a.score * Math.sqrt(a.n); }).slice(0, opt.maxZones || 90)
      .map(function (b) { return { lon: +b.lon.toFixed(4), lat: +b.lat.toFixed(4), alt: Math.round(b.alt), crest: Math.round(b.crest), dir: Math.round(b.dir), kt: Math.round(b.kt), gust: Math.round(b.gust), level: b.level, n: b.n }; });
    void by;
    return res;
  }

  /* Bild der Turbulenz: RGBA je Rasterpunkt, die oberste Zeile ist der Norden. Die Stufen sind verwischt, damit ruhige Flächen entstehen,
   * und durchscheinend, damit die Karte darunter lesbar bleibt. */
  function rgba(res) {
    var nx = res.nx, ny = res.ny, n = nx * ny, out = new Uint8ClampedArray(n * 4), lv = res.level, any = false, f = new Float32Array(n), g = new Float32Array(n), top = new Uint8Array(n), i, j, k;
    for (k = 0; k < n; k++) f[k] = lv[k];
    var pass = function (src, dst) {
      for (j = 0; j < ny; j++) for (i = 0; i < nx; i++) {
        var sum = 0, cnt = 0;
        for (var dj = -1; dj <= 1; dj++) for (var di = -1; di <= 1; di++) {
          var x = i + di, y = j + dj;
          if (x < 0 || y < 0 || x >= nx || y >= ny) continue;
          var wgt = di || dj ? 1 : 2;
          sum += src[y * nx + x] * wgt; cnt += wgt;
        }
        dst[j * nx + i] = sum / cnt;
      }
    };
    pass(f, g); pass(g, f);
    for (j = 0; j < ny; j++) for (i = 0; i < nx; i++) {                     // die Farbe: die höchste Stufe in der nächsten Umgebung
      var m = 0;
      for (var b = -1; b <= 1; b++) for (var a = -1; a <= 1; a++) { var xx = i + a, yy = j + b; if (xx >= 0 && yy >= 0 && xx < nx && yy < ny && lv[yy * nx + xx] > m) m = lv[yy * nx + xx]; }
      top[j * nx + i] = m;
    }
    for (j = 0; j < ny; j++) for (i = 0; i < nx; i++) {
      k = j * nx + i;
      var t = f[k];
      if (t < 0.25) continue;
      var lev = Math.max(1, top[k] || Math.round(t)), c = LEVELS[Math.min(3, lev) - 1].color, alpha = clamp((t - 0.25) / 0.6, 0, 1) * (0.30 + 0.05 * lev), o = ((ny - 1 - j) * nx + i) * 4;
      out[o] = c[0]; out[o + 1] = c[1]; out[o + 2] = c[2]; out[o + 3] = Math.round(alpha * 255);
      any = true;
    }
    return { data: out, width: nx, height: ny, any: any };
  }

  var WORDS = ['Nord', 'Nordost', 'Ost', 'Südost', 'Süd', 'Südwest', 'West', 'Nordwest'];
  function compass(dir) { return WORDS[Math.round((((dir % 360) + 360) % 360) / 45) % 8]; }
  /* Kurzer Befund für die Übersicht: Stufe 0..3 und ein Satz */
  function summary(res, list) {
    var top = null;
    (list || []).forEach(function (w) { if (!top || eff(w.kt, w.gust) > eff(top.kt, top.gust)) top = w; });
    if (!top) return { level: 0, top: null, text: 'Von den Bergstationen liegen keine Windwerte vor.' };
    var min = Math.max(12, Math.round((res ? res.cells : 0) / 8000)), lev = 0;
    if (res) lev = res.count[3] >= min ? 3 : res.count[2] + res.count[3] >= min ? 2 : res.count[1] + res.count[2] + res.count[3] >= min ? 1 : 0;
    var wind = Math.round(top.kt) + ' kt aus ' + compass(top.dir) + (top.gust >= top.kt + 5 ? ', Böen ' + Math.round(top.gust) + ' kt' : '') + ' (' + top.name + ')';
    var text = lev === 0 ? 'Wind an den Bergstationen bis ' + wind + ': im Lee ist kaum Turbulenz zu erwarten.' :
      lev === 1 ? 'Wind an den Kämmen bis ' + wind + ': im Lee mässige Turbulenz möglich.' :
      lev === 2 ? 'Starker Wind an den Kämmen, bis ' + wind + ': im Lee starke Turbulenz, an steilen Leehängen Rotoren möglich.' :
      'Sturm an den Kämmen, bis ' + wind + ': im Lee sehr starke Turbulenz und Rotoren.';
    return { level: lev, top: top, text: text };
  }

  return { EXPOSED: EXPOSED, LEVELS: LEVELS, winds: winds, windField: windField, analyse: analyse, rgba: rgba, summary: summary, compass: compass, levelOf: levelOf, eff: eff };
});
