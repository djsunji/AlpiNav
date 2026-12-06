/* AlpiNav – Höhenverlauf einer geplanten Route (window.AlpiVPath). Reine Rechnung, läuft auch unter Node.
 *
 * Jeder Abschnitt hat eine Flughöhe. Sie gilt für den ganzen Abschnitt: gestiegen wird schon vor dem Wegpunkt,
 * gesunken erst danach. Zwischen den Stufen folgt die Bahn der Steig- und der Sinkrate. Beginnt oder endet die
 * Route auf einem Flugplatz, startet sie auf der Platzhöhe und sinkt am Ende wieder dorthin.
 *
 * Distanzen in km, Höhen in Metern über Meer, Raten in ft/min, Geschwindigkeiten in Knoten. */
(function (root, factory) {
  'use strict';
  var api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.AlpiVPath = api;
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';
  var FT = 0.3048, KT_KM_MIN = 1.852 / 60;

  function num(v, fallback) { return typeof v === 'number' && isFinite(v) ? v : fallback; }
  /* Steigung in Metern je Kilometer aus der Rate (ft/min) und der Geschwindigkeit über Grund (kt) */
  function gradient(fpm, kt) { return (Math.max(50, fpm) * FT) / (Math.max(30, kt) * KT_KM_MIN); }
  function interp(xs, ys, x) {
    var n = xs.length;
    if (!n) return null;
    if (x <= xs[0]) return ys[0];
    if (x >= xs[n - 1]) return ys[n - 1];
    var lo = 0, hi = n - 1;
    while (hi - lo > 1) { var mid = (lo + hi) >> 1; if (xs[mid] <= x) lo = mid; else hi = mid; }
    var span = xs[hi] - xs[lo];
    return span > 0 ? ys[lo] + (ys[hi] - ys[lo]) * (x - xs[lo]) / span : ys[hi];
  }

  /* o: { legs: [{ km, alt_m, gs_kt, set }], climb_fpm, descent_fpm, start_m, end_m }
   * start_m und end_m: Höhe des Flugplatzes am Anfang und am Ende, null wenn die Route in der Luft beginnt oder endet.
   * set: die Höhe dieses Abschnitts wurde ausdrücklich gesetzt und darf vom Sinkflug zum Ziel nicht unterschritten werden. */
  function build(o) {
    var legs = (o && o.legs || []).map(function (g) { return { km: Math.max(0, num(g.km, 0)), alt: num(g.alt_m, 0), gs: num(g.gs_kt, 100), set: !!g.set }; });
    var climb = num(o && o.climb_fpm, 500), descent = num(o && o.descent_fpm, 500);
    var start = o && o.start_m !== null && o.start_m !== undefined && isFinite(o.start_m) ? +o.start_m : null;
    var end = o && o.end_m !== null && o.end_m !== undefined && isFinite(o.end_m) ? +o.end_m : null;
    var bounds = [0];
    legs.forEach(function (g) { bounds.push(bounds[bounds.length - 1] + g.km); });
    var len = bounds[bounds.length - 1];
    var out = { len: len, bounds: bounds, x: [], alt: [], pts: [], legs: [], toc: null, tod: null, surplus_m: 0, start_m: start, end_m: end, climb_fpm: climb, descent_fpm: descent };
    out.at = function (km) { return interp(out.x, out.alt, km); };
    if (!legs.length) return out;
    if (!(len > 0)) { out.x = [0]; out.alt = [start !== null ? start : legs[0].alt]; out.pts = [{ km: 0, alt_m: out.alt[0] }]; return out; }

    // Stützstellen: gleichmässig, dazu genau die Wegpunkte
    var N = Math.max(8, Math.min(6000, Math.ceil(len / 0.05))), xs = [], i, j;
    for (i = 0; i <= N; i++) xs.push(len * i / N);
    xs = xs.concat(bounds.slice(1, -1)).sort(function (a, b) { return a - b; });
    var x = [xs[0]];
    for (i = 1; i < xs.length; i++) if (xs[i] - x[x.length - 1] > 1e-9) x.push(xs[i]);
    var n = x.length, legOf = new Array(n - 1), li = 0;
    for (j = 0; j < n - 1; j++) {
      var mid = (x[j] + x[j + 1]) / 2;
      while (li < legs.length - 1 && mid > bounds[li + 1]) li++;
      legOf[j] = li;
    }
    var last = legs.length - 1;
    var need = function (pick) {          // tiefste Bahn, die an jeder Stelle die verlangte Höhe hat und die Raten einhält
      var D = new Array(n), B = new Array(n), F = new Array(n), U = new Array(n), k;
      for (k = 0; k < n; k++) D[k] = Math.max(k > 0 ? pick(legOf[k - 1]) : -Infinity, k < n - 1 ? pick(legOf[k]) : -Infinity);
      B[n - 1] = D[n - 1];
      for (k = n - 2; k >= 0; k--) B[k] = Math.max(D[k], B[k + 1] - gradient(climb, legs[legOf[k]].gs) * (x[k + 1] - x[k]));
      F[0] = D[0];
      for (k = 1; k < n; k++) F[k] = Math.max(D[k], F[k - 1] - gradient(descent, legs[legOf[k - 1]].gs) * (x[k] - x[k - 1]));
      for (k = 0; k < n; k++) U[k] = Math.max(B[k], F[k]);
      return U;
    };
    var U = need(function (l) { return legs[l].alt; });
    var P1 = U.slice();
    if (end !== null) {
      // Sinkflug zum Zielplatz: so spät wie möglich, aber nie unter einen Abschnitt, dessen Höhe ausdrücklich gesetzt ist (der letzte ausgenommen)
      var X = need(function (l) { return legs[l].set && l < last ? legs[l].alt : -Infinity; });
      var Q = new Array(n);
      Q[n - 1] = end;
      for (j = n - 2; j >= 0; j--) Q[j] = Q[j + 1] + gradient(descent, legs[legOf[j]].gs) * (x[j + 1] - x[j]);
      for (j = 0; j < n; j++) P1[j] = Math.min(U[j], Math.max(Q[j], X[j]));
    }
    var P = new Array(n);
    P[0] = start !== null ? start : P1[0];
    for (j = 1; j < n; j++) {
      var dx = x[j] - x[j - 1], g = legs[legOf[j - 1]];
      P[j] = Math.max(P[j - 1] - gradient(descent, g.gs) * dx, Math.min(P[j - 1] + gradient(climb, g.gs) * dx, P1[j]));
    }
    out.x = x; out.alt = P;
    if (end !== null && P[n - 1] - end > 0.01) out.surplus_m = P[n - 1] - end;

    // Ende des ersten Steigflugs und Beginn des letzten Sinkflugs
    var EPS = 0.5;
    if (start !== null && P[0] < U[0] - EPS) {
      var top = 0;
      for (j = 1; j < n; j++) {
        if (P[j] >= U[j] - EPS) { out.toc = { km: x[j], alt_m: P[j] }; break; }
        if (P[j] > P[top]) top = j;
      }
      if (!out.toc) out.toc = { km: x[top], alt_m: P[top], open: true };         // die verlangte Höhe wird gar nie erreicht
    }
    if (end !== null) {
      j = n - 1;
      while (j > 0 && P[j - 1] > P[j] + 1e-6) j--;
      if (j < n - 1 && P[j] - P[n - 1] > EPS) out.tod = { km: x[j], alt_m: P[j] };
    }
    // Je Abschnitt: verlangte Höhe, tiefster und höchster Punkt der Bahn, und ab wo die Höhe erreicht ist
    legs.forEach(function (g, l) {
      var lo = Infinity, hi = -Infinity, reached = null;
      for (j = 0; j < n; j++) {
        if (x[j] < bounds[l] - 1e-9 || x[j] > bounds[l + 1] + 1e-9) continue;
        if (P[j] < lo) lo = P[j];
        if (P[j] > hi) hi = P[j];
        if (reached === null && P[j] >= g.alt - EPS) reached = x[j];
      }
      out.legs.push({ from_km: bounds[l], to_km: bounds[l + 1], alt_m: g.alt, min_m: lo, max_m: hi, reached_km: reached });
    });
    out.pts = simplify(x, P, bounds);
    return out;
  }

  /* Bahn auf ihre Knickpunkte kürzen: Wegpunkte bleiben immer, dazwischen alles, was mehr als 3 m von der Geraden abweicht */
  function simplify(x, y, keepAt) {
    var n = x.length, keep = new Uint8Array(n), k = 1, i;
    keep[0] = 1; keep[n - 1] = 1;
    for (i = 1; i < n - 1; i++) {
      while (k < keepAt.length - 1 && keepAt[k] < x[i] - 1e-9) k++;
      if (Math.abs(keepAt[k] - x[i]) < 1e-9) keep[i] = 1;
    }
    var stack = [], a = 0;
    for (i = 1; i < n; i++) if (keep[i]) { stack.push([a, i]); a = i; }
    while (stack.length) {
      var s = stack.pop(), p = s[0], q = s[1], worst = 0, at = -1;
      for (i = p + 1; i < q; i++) {
        var d = Math.abs(y[p] + (y[q] - y[p]) * (x[i] - x[p]) / (x[q] - x[p]) - y[i]);
        if (d > worst) { worst = d; at = i; }
      }
      if (at > 0 && worst > 3) { keep[at] = 1; stack.push([p, at]); stack.push([at, q]); }
    }
    var out = [];
    for (i = 0; i < n; i++) if (keep[i]) out.push({ km: x[i], alt_m: y[i] });
    return out;
  }

  /* Bereiche um Start und Ziel, in denen die Bahn bewusst tief ist: der Steigflug bis 1000 ft über dem Startplatz
   * und der Sinkflug ab 1000 ft über dem Zielplatz. Sie enden, sobald die Bahn waagrecht wird: ein tiefer Reiseflug
   * gehört nicht dazu. Ohne Platz am Anfang oder Ende gibt es den Bereich nicht. */
  function zones(path) {
    var res = { dep_km: 0, arr_km: path ? path.len : 0 }, zone = 1000 * FT, k;
    if (!path || !path.x.length) return res;
    if (path.start_m !== null) { k = 0; while (k < path.x.length - 1 && path.alt[k + 1] < path.start_m + zone && path.alt[k + 1] > path.alt[k] + 1e-6) k++; res.dep_km = path.x[k]; }
    if (path.end_m !== null) { k = path.x.length - 1; while (k > 0 && path.alt[k - 1] < path.end_m + zone && path.alt[k - 1] > path.alt[k] + 1e-6) k--; res.arr_km = path.x[k]; }
    return res;
  }

  /* Abstand der Bahn zum Gelände unter der Kurslinie.
   * terrain: { dist: [km], elev: [m oder null] }. Liefert je Stützstelle einen Zustand und zusammenhängende Bereiche:
   * 0 genug Abstand, 1 weniger als 1000 ft, 2 weniger als 500 ft, 3 das Gelände ist höher als die Bahn.
   * Kurz nach dem Start und kurz vor der Landung (weniger als 1000 ft über dem Platz) ist die Nähe zum Boden gewollt:
   * dort zählt nur Gelände, das die Bahn deutlich überragt. */
  function clearance(path, terrain, opts) {
    var dist = terrain && terrain.dist || [], elev = terrain && terrain.elev || [], n = Math.min(dist.length, elev.length);
    var tight = num(opts && opts.tight_ft, 1000) * FT, low = num(opts && opts.low_ft, 500) * FT, z = zones(path);
    var res = { state: [], gap_m: [], ranges: [], worst: 0, min_m: null, min_km: null, dep_km: z.dep_km, arr_km: z.arr_km };
    if (!path || !path.x.length || !n) return res;
    var cur = null;
    for (var i = 0; i < n; i++) {
      var h = elev[i], st = 0, gap = null;
      if (h !== null && h !== undefined && isFinite(h)) {
        gap = path.at(dist[i]) - h;
        var near = dist[i] < res.dep_km - 1e-9 || dist[i] > res.arr_km + 1e-9;
        if (near) st = gap < -15 ? 3 : 0;
        else {
          st = gap < 0 ? 3 : gap < low ? 2 : gap < tight ? 1 : 0;
          if (res.min_m === null || gap < res.min_m) { res.min_m = gap; res.min_km = dist[i]; }
        }
      }
      res.state.push(st); res.gap_m.push(gap);
      if (st > res.worst) res.worst = st;
      if (cur && cur.state === st) cur.to_km = dist[i];
      else {
        // der Wechsel liegt zwischen zwei Stützstellen: in der Mitte teilen
        var edge = i > 0 ? (dist[i - 1] + dist[i]) / 2 : dist[i];
        if (cur) cur.to_km = edge;
        cur = { from_km: edge, to_km: dist[i], state: st, min_m: gap };
        res.ranges.push(cur);
      }
      if (gap !== null && (cur.min_m === null || gap < cur.min_m)) cur.min_m = gap;
    }
    return res;
  }

  return { build: build, clearance: clearance, zones: zones, gradient: gradient, interp: interp };
});
