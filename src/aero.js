/* AlpiNav – Rechenhilfen für Piloten: Sonne und Dämmerung, Missweisung, Dichtehöhe, Winddreieck, Seitenwind.
 * Läuft im Browser (window.AlpiAero) und unter Node (module.exports). */
(function (root, factory) {
  'use strict';
  var api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.AlpiAero = api;
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';
  var RAD = Math.PI / 180;

  /* ---------- Sonne (Verfahren des NOAA Solar Calculator, auf rund eine Minute genau) ---------- */
  function solar(jd) {
    var T = (jd - 2451545.0) / 36525;
    var L0 = (280.46646 + T * (36000.76983 + T * 0.0003032)) % 360;
    var M = 357.52911 + T * (35999.05029 - 0.0001537 * T);
    var e = 0.016708634 - T * (0.000042037 + 0.0000001267 * T);
    var C = Math.sin(M * RAD) * (1.914602 - T * (0.004817 + 0.000014 * T)) + Math.sin(2 * M * RAD) * (0.019993 - 0.000101 * T) + Math.sin(3 * M * RAD) * 0.000289;
    var omega = 125.04 - 1934.136 * T;
    var lambda = L0 + C - 0.00569 - 0.00478 * Math.sin(omega * RAD);
    var eps0 = 23 + (26 + (21.448 - T * (46.815 + T * (0.00059 - T * 0.001813))) / 60) / 60;
    var eps = eps0 + 0.00256 * Math.cos(omega * RAD);
    var decl = Math.asin(Math.sin(eps * RAD) * Math.sin(lambda * RAD)) / RAD;
    var y = Math.tan(eps * RAD / 2); y *= y;
    var eqt = 4 * (y * Math.sin(2 * L0 * RAD) - 2 * e * Math.sin(M * RAD) + 4 * e * y * Math.sin(M * RAD) * Math.cos(2 * L0 * RAD) -
      0.5 * y * y * Math.sin(4 * L0 * RAD) - 1.25 * e * e * Math.sin(2 * M * RAD)) / RAD;
    return { decl: decl, eqt: eqt };
  }
  /* Zeiten für den Kalendertag (Schweizer Zeit), in dem ms liegt. Rückgabe in ms seit 1970, null wenn das Ereignis ausbleibt. */
  function sunTimes(ms, lat, lon) {
    var d = new Date(ms + 3600000);        // MEZ: der UTC-Tag dieses Zeitpunkts ist der Schweizer Kalendertag
    var day0 = Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate());
    var jdNoon = day0 / 86400000 + 2440587.5 + 0.5;
    var event = function (zenith, rising) {
      var minutes = 720, i, s, cosH, H;
      for (i = 0; i < 3; i++) {
        s = solar(jdNoon - 0.5 + minutes / 1440);
        cosH = Math.cos(zenith * RAD) / (Math.cos(lat * RAD) * Math.cos(s.decl * RAD)) - Math.tan(lat * RAD) * Math.tan(s.decl * RAD);
        if (cosH > 1 || cosH < -1) return null;
        H = Math.acos(cosH) / RAD;
        minutes = 720 - 4 * lon - s.eqt + (rising ? -4 : 4) * H;
      }
      return day0 + minutes * 60000;
    };
    var sn = solar(jdNoon);
    return { rise: event(90.833, true), set: event(90.833, false), dawn: event(96, true), dusk: event(96, false), noon: day0 + (720 - 4 * lon - sn.eqt) * 60000 };
  }

  /* ---------- Missweisung (Deklination) ----------
   * Raster aus dem Weltmodell WMM2025 (NOAA/NCEI), erzeugt mit tools/make_declination.js: 5–11,5° Ost, 45–48,5° Nord, Schritt 0,5°.
   * base = Missweisung am 1.1.2027 in Grad Ost, rate = Änderung pro Jahr. */
  var DECL = { lon0: 5, lat0: 45, step: 0.5, nx: 14, ny: 8, epoch: 2027,
    base: [2.81, 2.92, 3.03, 3.14, 3.25, 3.35, 3.46, 3.56, 3.66, 3.76, 3.86, 3.96, 4.05, 4.15, 2.81, 2.93, 3.04, 3.15, 3.26, 3.37, 3.48, 3.58, 3.69, 3.79, 3.89, 3.99, 4.09, 4.18,
      2.82, 2.94, 3.05, 3.17, 3.28, 3.39, 3.5, 3.6, 3.71, 3.81, 3.92, 4.02, 4.12, 4.22, 2.83, 2.94, 3.06, 3.18, 3.29, 3.4, 3.52, 3.63, 3.73, 3.84, 3.95, 4.05, 4.15, 4.26,
      2.83, 2.95, 3.07, 3.19, 3.31, 3.42, 3.53, 3.65, 3.76, 3.87, 3.97, 4.08, 4.19, 4.29, 2.83, 2.96, 3.08, 3.2, 3.32, 3.44, 3.55, 3.67, 3.78, 3.89, 4, 4.11, 4.22, 4.33,
      2.84, 2.96, 3.09, 3.21, 3.33, 3.45, 3.57, 3.69, 3.8, 3.92, 4.03, 4.14, 4.25, 4.36, 2.84, 2.97, 3.09, 3.22, 3.34, 3.46, 3.59, 3.71, 3.82, 3.94, 4.06, 4.17, 4.28, 4.4],
    rate: [0.126, 0.125, 0.123, 0.121, 0.12, 0.118, 0.116, 0.115, 0.113, 0.112, 0.11, 0.109, 0.107, 0.106, 0.128, 0.127, 0.125, 0.123, 0.122, 0.12, 0.118, 0.117, 0.115, 0.114, 0.112, 0.111, 0.109, 0.108,
      0.13, 0.128, 0.127, 0.125, 0.124, 0.122, 0.12, 0.119, 0.117, 0.116, 0.114, 0.113, 0.111, 0.11, 0.132, 0.131, 0.129, 0.127, 0.126, 0.124, 0.122, 0.121, 0.119, 0.118, 0.116, 0.115, 0.113, 0.112,
      0.134, 0.133, 0.131, 0.129, 0.128, 0.126, 0.125, 0.123, 0.121, 0.12, 0.118, 0.117, 0.115, 0.114, 0.136, 0.135, 0.133, 0.131, 0.13, 0.128, 0.127, 0.125, 0.124, 0.122, 0.121, 0.119, 0.118, 0.116,
      0.138, 0.137, 0.135, 0.134, 0.132, 0.13, 0.129, 0.127, 0.126, 0.124, 0.123, 0.121, 0.12, 0.118, 0.141, 0.139, 0.137, 0.136, 0.134, 0.133, 0.131, 0.13, 0.128, 0.127, 0.125, 0.124, 0.122, 0.121] };
  function grid(arr, lon, lat) {
    var fx = Math.max(0, Math.min(DECL.nx - 1, (lon - DECL.lon0) / DECL.step)), fy = Math.max(0, Math.min(DECL.ny - 1, (lat - DECL.lat0) / DECL.step));
    var x0 = Math.min(DECL.nx - 2, Math.floor(fx)), y0 = Math.min(DECL.ny - 2, Math.floor(fy)), tx = fx - x0, ty = fy - y0;
    var v = function (x, y) { return arr[y * DECL.nx + x]; };
    return (v(x0, y0) * (1 - tx) + v(x0 + 1, y0) * tx) * (1 - ty) + (v(x0, y0 + 1) * (1 - tx) + v(x0 + 1, y0 + 1) * tx) * ty;
  }
  /* Missweisung in Grad, Ost positiv. Missweisender Kurs = rechtweisender Kurs minus Missweisung. */
  function declination(lon, lat, ms) {
    var years = ((ms === undefined ? Date.now() : ms) - Date.UTC(DECL.epoch, 0, 1)) / (365.25 * 86400000);
    return grid(DECL.base, lon, lat) + grid(DECL.rate, lon, lat) * years;
  }

  /* ---------- Atmosphäre ---------- */
  function pressureAt(ft) { return 1013.25 * Math.pow(1 - 6.87559e-6 * ft, 5.25588); }          // Normatmosphäre, hPa
  function altitudeOf(hPa) { return (1 - Math.pow(hPa / 1013.25, 0.190263)) / 6.87559e-6; }      // Druckhöhe in ft
  function isaTemp(ft) { return 15 - 1.9812 * ft / 1000; }
  /* Druckhöhe und Dichtehöhe aus Platzhöhe (ft), QNH (hPa) und Temperatur (°C) */
  function densityAltitude(elevFt, qnh, tempC) {
    var station = qnh * Math.pow(1 - 6.87559e-6 * elevFt, 5.25588);
    var pa = altitudeOf(station);
    var ratio = (station / 1013.25) / ((tempC + 273.15) / 288.15);
    var da = (1 - Math.pow(ratio, 0.234969)) / 6.87559e-6;
    return { pa: pa, da: da, isa: isaTemp(pa), isaDev: tempC - isaTemp(pa) };
  }

  /* ---------- Wind ---------- */
  /* Anteile auf der Piste: head > 0 Gegenwind, cross > 0 Wind von rechts */
  function windComponents(rwyHdg, windDir, windSpd) {
    var a = (windDir - rwyHdg) * RAD;
    return { head: windSpd * Math.cos(a), cross: windSpd * Math.sin(a) };
  }
  /* Winddreieck: Kurs über Grund tc, Eigengeschwindigkeit tas, Wind aus windDir mit windSpd.
   * Rückgabe: Luvwinkel wca, Steuerkurs hdg (rechtweisend), Geschwindigkeit über Grund gs; ok=false, wenn der Kurs nicht zu halten ist. */
  function windTriangle(tc, tas, windDir, windSpd) {
    if (!windSpd || !tas) return { wca: 0, hdg: tc, gs: tas, ok: true };
    var a = (windDir - tc) * RAD, s = windSpd / tas * Math.sin(a);
    if (Math.abs(s) >= 1) return { wca: 0, hdg: tc, gs: 0, ok: false };
    var wca = Math.asin(s), gs = tas * Math.cos(wca) - windSpd * Math.cos(a);
    return { wca: wca / RAD, hdg: ((tc + wca / RAD) % 360 + 360) % 360, gs: gs, ok: gs > 5 };
  }
  /* Druckfläche (hPa) der Vorhersage, die einer Flughöhe am nächsten liegt */
  var LEVELS = [1000, 975, 950, 925, 900, 850, 800, 700, 600, 500, 400];
  function levelFor(ft) {
    var p = pressureAt(ft), best = LEVELS[0];
    LEVELS.forEach(function (l) { if (Math.abs(l - p) < Math.abs(best - p)) best = l; });
    return best;
  }

  return { sunTimes: sunTimes, declination: declination, densityAltitude: densityAltitude, pressureAt: pressureAt, altitudeOf: altitudeOf, isaTemp: isaTemp,
    windComponents: windComponents, windTriangle: windTriangle, levelFor: levelFor, LEVELS: LEVELS };
});
