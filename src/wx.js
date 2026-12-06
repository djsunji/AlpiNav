/* AlpiNav – Wetterdaten holen und aufbereiten (window.AlpiWx). Die Anzeige dazu steht in wxui.js.
 *
 * Quellen, alle ohne Schlüssel und direkt aus dem Browser abrufbar:
 *   METAR und TAF     MET Norway (api.met.no), Ersatz für METAR: VATSIM
 *   Messwerte         MeteoSchweiz Open Data (data.geo.admin.ch), alle 10 Minuten
 *   Modelldaten       Open-Meteo: ICON-CH1 von MeteoSchweiz (Wolkenuntergrenze), ICON (Sicht, Höhenwind)
 *   Regenradar        RainViewer
 * Im Artefakt sind fremde Dienste gesperrt: dort bleibt der Wetterteil ohne Live-Daten.
 */
(function () {
  'use strict';
  var L = window.AlpiLib, M = window.AlpiMetar, A = window.AlpiAero;
  var M2FT = L.M2FT, store = L.store;
  var METAR_STATIONS = ['LSZH', 'LSGG', 'LSZB', 'LSZA', 'LSZR', 'LSGS', 'LSZG', 'LSZS', 'LSGC', 'LSZC', 'LSZL', 'LSME', 'LSMP', 'LSMM', 'LSMA', 'LSMD', 'LFSB', 'EDNY', 'LIMW'];
  var METAR_OLD = 100 * 60000, METAR_DEAD = 4 * 3600000;       // ab 100 Minuten als alt markiert, ab 4 Stunden nicht mehr verwendet
  var app = null;
  var S = {
    live: true,                 // false im Artefakt
    metar: {}, taf: {}, metarAt: 0, metarSrc: '', metarErr: '',
    obs: {}, obsAt: 0, obsTime: 0, obsErr: '',
    est: null, estAt: 0, estErr: '',
    radar: null, radarAt: 0,
    winds: null, windsAt: 0
  };

  /* ---------- METAR und TAF ---------- */
  function ingest(text, source) {
    var now = Date.now(), n = 0;
    M.split(text).forEach(function (r) {
      if (!r.icao) return;
      var o = M.parse(r.raw, now);
      if (o.error) return;
      if (o.type === 'TAF') {
        var old = S.taf[o.icao];
        if (!old || (o.issued || o.from || 0) >= (old.issued || old.from || 0)) S.taf[o.icao] = o;
      } else if (o.time && o.time <= now + 20 * 60000) {
        var cur = S.metar[o.icao];
        if (!cur || o.time >= cur.time) { S.metar[o.icao] = o; n++; }
      }
    });
    if (n) { S.metarAt = now; S.metarSrc = source; S.metarErr = ''; }
    return n;
  }
  function fetchMetar() {
    if (!S.live) return Promise.resolve(false);
    var swiss = METAR_STATIONS.filter(function (i) { return i.slice(0, 2) === 'LS'; }), other = METAR_STATIONS.filter(function (i) { return i.slice(0, 2) !== 'LS'; });
    return L.fetchText('https://api.met.no/weatherapi/tafmetar/1.0/tafmetar.txt?icao=' + METAR_STATIONS.join(','), 15000)
      .then(function (text) { if (!ingest(text, 'MET Norway')) throw new Error('leer'); })
      .catch(function () {
        return Promise.all([L.fetchText('https://metar.vatsim.net/LS', 12000), L.fetchText('https://metar.vatsim.net/' + other.join(','), 12000).catch(function () { return ''; })])
          .then(function (r) { if (!ingest(r.join('\n'), 'VATSIM')) throw new Error('leer'); void swiss; });
      })
      .then(function () { L.emit('wx-metar'); return true; })
      .catch(function (e) { S.metarErr = 'Die METAR-Dienste antworten nicht' + (e && e.message ? ' (' + e.message + ')' : '') + '.'; L.emit('wx-metar'); return false; });
  }
  /* Aktuelles METAR eines Platzes samt Alter; null wenn keines oder zu alt */
  function metarOf(icao, now) {
    var m = S.metar[icao]; if (!m) return null;
    var age = (now || Date.now()) - m.time;
    if (age > METAR_DEAD) return null;
    return { m: m, age: age, old: age > METAR_OLD };
  }
  function nearestMetar(lon, lat, maxKm) {
    var best = null, bd = maxKm || 1e9, now = Date.now();
    app.data.airports.forEach(function (a) {
      var x = metarOf(a.icao, now); if (!x) return;
      var d = L.hav([lon, lat], [a.lon, a.lat]);
      if (d < bd) { bd = d; best = { airport: a, m: x.m, age: x.age, old: x.old, km: d }; }
    });
    return best;
  }

  /* ---------- Messwerte MeteoSchweiz ---------- */
  var OBS_URL = 'https://data.geo.admin.ch/ch.meteoschweiz.messwerte-aktuell/VQHA80.csv';
  var KMH2KT = 0.539957;
  function parseObs(text) {
    var lines = String(text || '').replace(/\r/g, '').split('\n').filter(function (l) { return l.trim(); });
    if (lines.length < 2) return null;
    var head = lines[0].split(';'), col = {};
    head.forEach(function (h, i) { col[h.trim()] = i; });
    var v = function (row, name) { var i = col[name]; if (i === undefined) return null; var s = row[i]; if (s === undefined || s === '' || s === '-') return null; var f = parseFloat(s); return isFinite(f) ? f : null; };
    var out = {}, latest = 0;
    for (var k = 1; k < lines.length; k++) {
      var row = lines[k].split(';'), id = row[0], d = row[1] || '';
      if (!id || d.length < 12) continue;
      var time = Date.UTC(+d.slice(0, 4), +d.slice(4, 6) - 1, +d.slice(6, 8), +d.slice(8, 10), +d.slice(10, 12));
      var wdir = v(row, 'dkl010z0'), wspd = v(row, 'fu3010z0'), gust = v(row, 'fu3010z1');
      if (wspd === null) { wdir = v(row, 'dv1towz0'); wspd = v(row, 'fu3towz0'); gust = v(row, 'fu3towz1'); }
      var t = v(row, 'tre200s0'), td = v(row, 'tde200s0'), rh = v(row, 'ure200s0');
      if (t === null) { t = v(row, 'ta1tows0'); td = v(row, 'tdetows0'); rh = v(row, 'uretows0'); }
      out[id] = { id: id, time: time, t: t, td: td, rh: rh, rain: v(row, 'rre150z0'), sun: v(row, 'sre000z0'),
        wdir: wdir, wkt: wspd === null ? null : wspd * KMH2KT, gkt: gust === null ? null : gust * KMH2KT,
        qfe: v(row, 'prestas0'), qff: v(row, 'pp0qffs0'), qnh: v(row, 'pp0qnhs0') };
      if (time > latest) latest = time;
    }
    return { rows: out, time: latest };
  }
  function fetchObs() {
    if (!S.live) return Promise.resolve(false);
    return L.fetchText(OBS_URL, 15000).then(function (text) {
      var p = parseObs(text);
      if (!p || !Object.keys(p.rows).length) throw new Error('leer');
      S.obs = p.rows; S.obsTime = p.time; S.obsAt = Date.now(); S.obsErr = '';
      L.emit('wx-obs'); return true;
    }).catch(function () { S.obsErr = 'Die Messwerte von MeteoSchweiz sind nicht erreichbar.'; L.emit('wx-obs'); return false; });
  }
  /* Druckunterschied Lugano minus Zürich-Kloten auf Meereshöhe: Mass für den Föhn */
  function foehn() {
    var a = S.obs.LUG, b = S.obs.KLO;
    if (!a || !b || a.qff === null || b.qff === null) return null;
    var d = a.qff - b.qff;
    return { diff: d, text: d >= 8 ? 'starker Südföhn wahrscheinlich' : d >= 4 ? 'Südföhn wahrscheinlich' : d <= -8 ? 'starker Nordföhn wahrscheinlich' : d <= -4 ? 'Nordföhn wahrscheinlich' : 'kein Föhn zu erwarten',
      level: Math.abs(d) >= 8 ? 'bad' : Math.abs(d) >= 4 ? 'warn' : '' };
  }

  /* ---------- Modelldaten (Open-Meteo) ----------
   * Open-Meteo ist ohne Schlüssel frei, begrenzt aber die Abfragen je Internetanschluss: 600 je Minute, 5000 je Stunde, 10 000 je Tag.
   * Gezählt wird gewichtet: jeder Ort eines Abrufs zählt einzeln, mehr als zehn Grössen zählen anteilig mehr. Ein Abruf für die
   * ganze Schweiz zählt darum einige hundert Mal. Damit die App nicht an diese Grenzen stösst:
   *  - die Abrufe laufen nacheinander, nie gleichzeitig;
   *  - ein Buch im Browser zählt die gewichteten Abfragen der letzten 24 Stunden mit (über alle Fenster der App auf diesem Gerät)
   *    und hält knapp unter den Grenzen: notfalls wartet ein Abruf, bis wieder Platz ist;
   *  - die Ergebnisse bleiben im Browser liegen und werden erst nach rund einer Stunde neu geholt, auch über ein Neuladen hinweg;
   *  - weist Open-Meteo trotzdem ab (HTTP 429), ruht die Abfrage eine Weile, und auch das übersteht ein Neuladen der Seite. */
  var OM = 'https://api.open-meteo.com/v1/forecast';
  var OM_CAP = [[60000, 540], [3600000, 4500], [86400000, 9000]];          // Zeitfenster und Obergrenze, knapp unter den Grenzen von Open-Meteo
  var omChain = Promise.resolve();
  function omBook() {
    var now = Date.now(), b = store.get('om-book', []);
    return (Array.isArray(b) ? b : []).filter(function (x) { return Array.isArray(x) && now - x[0] < 86400000 && x[0] <= now + 60000; });
  }
  function omWeight(n, params) {          // wie Open-Meteo zählt: Orte mal Anteil der Grössen über zehn
    var m = /hourly=([^&]*)/.exec(params), v = m ? m[1].split(',').length : 1;
    return Math.round(n * Math.max(1, v / 10) * 10) / 10;
  }
  /* Wie lange warten, bis im Buch wieder Platz für das Gewicht w ist (0: sofort) */
  function omWait(book, w) {
    var now = Date.now(), until = 0;
    OM_CAP.forEach(function (c) {
      var win = book.filter(function (x) { return now - x[0] < c[0]; }).sort(function (a, b) { return a[0] - b[0]; }), used = 0;
      win.forEach(function (x) { used += x[1]; });
      var over = used + w - c[1];
      for (var i = 0; i < win.length && over > 0; i++) { over -= win[i][1]; until = Math.max(until, win[i][0] + c[0]); }
      if (over > 0) until = Math.max(until, now + c[0]);          // mehr als die ganze Grenze: ein Fenster abwarten
    });
    return until ? until - now + 1000 : 0;
  }
  function omPause() { var p = store.get('om-pause', null); return p && p.until > Date.now() ? p : null; }
  function omPauseAfter(reason) {          // Pause nach einer Abweisung: so lange, wie die Grenze gilt, die Open-Meteo nennt
    var kind = /daily/i.test(reason) ? 'day' : /hourly/i.test(reason) ? 'hour' : /minutely/i.test(reason) ? 'minute' : '';
    var prev = store.get('om-pause', null), now = Date.now();
    var ms = kind === 'minute' ? 90000 : kind === 'hour' ? 20 * 60000 : kind === 'day' ? 3 * 3600000 :
      Math.min(3600000, prev && now - prev.at < 4 * 3600000 ? (prev.ms || 300000) * 2 : 10 * 60000);
    var p = { at: now, until: now + ms, ms: ms, kind: kind };
    store.set('om-pause', p);
    return p;
  }
  function omLimit(p) { var e = new Error('HTTP 429'); e.status = 429; e.until = p.until; e.kind = p.kind; return e; }
  function openMeteo(points, params) {
    // Mehrere Orte in einem Abruf, in Paketen zu höchstens 90 Orten
    var chunks = [];
    for (var i = 0; i < points.length; i += 90) chunks.push(points.slice(i, i + 90));
    var run = function () {
      var out = [];
      return chunks.reduce(function (prev, c) {
        return prev.then(function () {
          var p = omPause(); if (p) throw omLimit(p);
          var w = omWeight(c.length, params), wait = omWait(omBook(), w);
          if (wait > 75000) throw omLimit({ until: Date.now() + wait, kind: 'book' });          // erst später wieder Platz: dann wieder versuchen
          return new Promise(function (ok) { setTimeout(ok, wait); }).then(function () {
            var book = omBook(); book.push([Date.now(), w]); store.set('om-book', book);
            var url = OM + '?latitude=' + c.map(function (p) { return p[1].toFixed(3); }).join(',') + '&longitude=' + c.map(function (p) { return p[0].toFixed(3); }).join(',') + '&' + params + '&timezone=GMT';
            return L.fetchJson(url, 25000).then(function (j) { out.push.apply(out, Array.isArray(j) ? j : [j]); }, function (e) {
              if (!e || e.status !== 429) throw e;
              var body = e.response && e.response.json ? e.response.json().catch(function () { return null; }) : Promise.resolve(null);
              return body.then(function (j) { throw omLimit(omPauseAfter(j && j.reason ? String(j.reason) : '')); });
            });
          });
        });
      }, Promise.resolve()).then(function () { return out; });
    };
    var job = omChain.then(run, run);
    omChain = job.then(null, function () {});
    return job;
  }
  /* Hinweis, wenn Open-Meteo gerade nicht abgefragt werden kann, sonst '' */
  function limitText(e) {
    if (!e || e.status !== 429) return '';
    var t = e.until ? ' Neuer Versuch um ' + L.localClock(e.until) + ' Uhr.' : '';
    if (e.kind === 'book') return 'Damit Open-Meteo nicht abweist, wartet die App mit dem nächsten Abruf der Modelldaten.' + t;
    return 'Open-Meteo, der kostenlose Dienst für die Modelldaten, nimmt von diesem Internetanschluss im Moment keine Abfragen an' +
      (e.kind === 'day' ? ' (zu viele Abfragen heute)' : e.kind === 'hour' ? ' (zu viele Abfragen in der letzten Stunde)' : ' (zu viele Abfragen)') + '.' + t;
  }
  function h0Now() { return Math.floor(new Date().getUTCHours() / 2) * 2; }
  var EST_KEEP = 50 * 60000, WIND_KEEP = 55 * 60000;
  function estFresh() { return !!S.est && Date.now() - S.estAt < EST_KEEP && S.est.h0 === h0Now() && Date.now() - S.estAt < 2 * 3600000; }
  function hourIndex(times, ms) {
    var want = new Date(ms).toISOString().slice(0, 13) + ':00';
    return times.indexOf(want);
  }
  /* Messpunkte: je GAFOR-Route drei bis sechs Punkte entlang der Linie, dazu die Flugplätze. Punkte, die näher als rund 4 km
   * beisammen liegen, zählen einmal: Open-Meteo zählt jeden Ort als eigene Abfrage. */
  function estimatePoints() {
    var pts = [], key = {}, routes = {}, airports = {};
    var add = function (lon, lat) {
      var k = Math.round(lon / 0.04) + ',' + Math.round(lat / 0.04);
      if (key[k] === undefined) { key[k] = pts.length; pts.push([lon, lat]); }
      return key[k];
    };
    app.data.routes.forEach(function (r) {
      if (r.kind !== 'gafor') return;
      var line = app.routeLine(r), n = Math.max(3, Math.min(6, Math.round(line.len / 25) + 1)), idx = [];
      for (var i = 0; i < n; i++) { var p = L.lineAt(line, line.len * i / (n - 1)).p; idx.push(add(p[0], p[1])); }
      routes[r.id] = idx;
    });
    app.data.airports.forEach(function (a) { airports[a.icao] = add(a.lon, a.lat); });
    return { pts: pts, routes: routes, airports: airports };
  }
  function fetchEstimate() {
    if (!S.live) return Promise.resolve(false);
    var P = estimatePoints(), now = Date.now();
    var h0 = Math.floor(new Date(now).getUTCHours() / 2) * 2;
    var d = new Date(now), start = Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate(), h0);
    return Promise.all([
      openMeteo(P.pts, 'hourly=cloud_base,cloud_cover_low&models=meteoswiss_icon_ch1&forecast_days=2'),
      openMeteo(P.pts, 'hourly=visibility&models=best_match&forecast_days=2')
    ]).then(function (res) {
      var cb = res[0], vi = res[1];
      if (cb.length !== P.pts.length || vi.length !== P.pts.length) throw new Error('unvollständig');
      var at = function (i, ms) {       // Sicht (m) und Wolkenuntergrenze (m ü. M., null = keine) eines Messpunkts zu einer Stunde
        var a = cb[i].hourly, b = vi[i].hourly, ka = hourIndex(a.time, ms), kb = hourIndex(b.time, ms);
        var base = ka >= 0 ? a.cloud_base[ka] : null, vis = kb >= 0 ? b.visibility[kb] : null;
        if (base === undefined) base = null; if (vis === undefined) vis = null;
        return { known: base !== null && vis !== null, base: (base === null || base >= 20000) ? null : base, vis: vis };
      };
      var routes = {}, known = 0;
      app.data.routes.forEach(function (r) {
        if (r.kind !== 'gafor') return;
        var cats = [];
        for (var p = 0; p < 3; p++) {
          var worst = '';
          for (var h = 0; h < 2; h++) {
            var ms = start + (p * 2 + h) * 3600000;
            P.routes[r.id].forEach(function (i) {
              var x = at(i, ms); if (!x.known) return;
              var ceil = x.base === null ? null : Math.max(0, x.base * M2FT - r.ref_ft);
              var c = M.category(x.vis, ceil);
              if (M.RANK[c] > M.RANK[worst]) worst = c;
            });
          }
          cats.push(worst);
        }
        if (cats[0] || cats[1] || cats[2]) { routes[r.id] = cats; known++; }
      });
      if (!known) throw new Error('keine Werte');
      var airports = {};
      app.data.airports.forEach(function (a) {
        var x = at(P.airports[a.icao], now); if (!x.known) return;
        var ceil = x.base === null ? null : Math.max(0, x.base * M2FT - a.elev_ft);
        airports[a.icao] = { cat: M.category(x.vis, ceil), vis: x.vis, ceil: ceil };
      });
      S.est = { at: now, h0: h0, routes: routes, airports: airports, note: 'ICON-CH1 von MeteoSchweiz und ICON, über Open-Meteo' };
      S.estAt = now; S.estErr = '';
      store.set('wx-est', S.est);          // bleibt für das nächste Laden der Seite liegen
      L.emit('wx-est'); return true;
    }).catch(function (e) {
      S.estErr = limitText(e) || 'Die Modelldaten sind nicht erreichbar' + (e && e.message ? ' (' + e.message + ')' : '') + '.';
      L.emit('wx-est'); return false;
    });
  }
  /* Schätzung in die GAFOR-Anzeige übernehmen, wenn nichts Besseres da ist */
  function applyEstimate(force) {
    var g = app.gafor.state();
    if (!S.est) return false;
    var mine = !g.has || g.source === 'modell' || g.validity.state === 'expired' || (g.source !== 'paste' && g.validity.state === 'old');
    if (!force && (!g.auto || !mine)) return false;
    app.gafor.setEstimate(JSON.parse(JSON.stringify(S.est.routes)), S.est.h0, S.est.note, !force);
    return true;
  }

  /* Höhenwind an beliebigen Punkten: [{dir, kt, temp}] für die Druckfläche, die der Flughöhe am nächsten liegt */
  function windsAt(points, altFt, ms) {
    if (!S.live) return Promise.reject(new Error('Im Artefakt gibt es keine Wetterdaten.'));
    var lev = A.levelFor(altFt), when = ms || Date.now();
    return openMeteo(points, 'hourly=wind_speed_' + lev + 'hPa,wind_direction_' + lev + 'hPa,temperature_' + lev + 'hPa&wind_speed_unit=kn&forecast_days=2').then(function (res) {
      return res.map(function (j) {
        var h = j.hourly, k = hourIndex(h.time, when);
        if (k < 0) return null;
        var spd = h['wind_speed_' + lev + 'hPa'][k], dir = h['wind_direction_' + lev + 'hPa'][k];
        if (spd === null || spd === undefined || dir === null || dir === undefined) return null;
        return { dir: dir, kt: spd, temp: h['temperature_' + lev + 'hPa'][k], level: lev };
      });
    });
  }
  /* Raster über der Schweiz für die Windebene auf der Karte: alle wählbaren Höhen in einem Abruf */
  var WIND_LEVELS = [{ hPa: 900, ft: 3000 }, { hPa: 850, ft: 5000 }, { hPa: 800, ft: 6500 }, { hPa: 700, ft: 10000 }, { hPa: 600, ft: 14000 }];
  function fetchWinds(force) {
    if (!S.live) return Promise.resolve(false);
    if (!force && S.winds && Date.now() - S.windsAt < WIND_KEEP) { L.emit('wx-winds'); return Promise.resolve(true); }
    var pts = [];
    for (var lat = 45.8; lat <= 47.85; lat += 0.4) for (var lon = 5.9; lon <= 10.6; lon += 0.55) pts.push([+lon.toFixed(2), +lat.toFixed(2)]);
    var vars = WIND_LEVELS.map(function (l) { return 'wind_speed_' + l.hPa + 'hPa,wind_direction_' + l.hPa + 'hPa,temperature_' + l.hPa + 'hPa'; }).join(',');
    return openMeteo(pts, 'hourly=' + vars + '&wind_speed_unit=kn&forecast_days=1').then(function (res) {
      var now = Date.now(), out = [];
      res.forEach(function (j, i) {
        var h = j.hourly, k = hourIndex(h.time, now); if (k < 0) return;
        var p = { lon: pts[i][0], lat: pts[i][1], lv: {} };
        WIND_LEVELS.forEach(function (l) {
          var spd = h['wind_speed_' + l.hPa + 'hPa'][k], dir = h['wind_direction_' + l.hPa + 'hPa'][k];
          if (spd !== null && spd !== undefined && dir !== null && dir !== undefined) p.lv[l.hPa] = { kt: spd, dir: dir, temp: h['temperature_' + l.hPa + 'hPa'][k] };
        });
        out.push(p);
      });
      if (!out.length) throw new Error('leer');
      S.winds = out; S.windsAt = now; S.windsErr = ''; store.set('wx-winds', { at: now, list: out }); L.emit('wx-winds'); return true;
    }).catch(function (e) { S.windsErr = limitText(e); L.emit('wx-winds'); return false; });
  }

  /* ---------- Regenradar ---------- */
  function fetchRadar() {
    if (!S.live) return Promise.resolve(false);
    return L.fetchJson('https://api.rainviewer.com/public/weather-maps.json', 12000).then(function (j) {
      var past = (j.radar && j.radar.past) || [], cast = (j.radar && j.radar.nowcast) || [];
      var frames = past.concat(cast).map(function (f) { return { time: f.time * 1000, path: f.path, forecast: cast.indexOf(f) >= 0 }; });
      if (!frames.length || !j.host) throw new Error('leer');
      S.radar = { host: j.host, frames: frames, last: past.length - 1 }; S.radarAt = Date.now();
      L.emit('wx-radar'); return true;
    }).catch(function () { L.emit('wx-radar'); return false; });
  }
  function radarTiles(frame) { return S.radar.host + frame.path + '/256/{z}/{x}/{y}/2/1_1.png'; }

  /* ---------- Ablauf ---------- */
  var timers = [], want = { radar: false, winds: false };
  function every(ms, fn) { timers.push(setInterval(function () { if (!document.hidden) fn(); }, ms)); }
  function refresh(all) {
    var jobs = [fetchMetar(), fetchObs()];
    // Modelldaten nur, wenn sie älter als rund eine Stunde sind: neu rechnet das Modell ohnehin nur alle drei Stunden
    if (!estFresh()) jobs.push(fetchEstimate().then(function (ok) { if (ok) applyEstimate(false); return ok; }));
    if (want.radar) jobs.push(fetchRadar());
    if (want.winds) jobs.push(fetchWinds(false));
    return Promise.all(jobs);
  }
  function restore() {          // Modelldaten vom letzten Laden der Seite, solange sie gelten
    var e = store.get('wx-est', null);
    if (e && e.at && e.routes && e.airports && Date.now() - e.at < EST_KEEP && e.h0 === h0Now()) { S.est = e; S.estAt = e.at; L.emit('wx-est'); applyEstimate(false); }
    var w = store.get('wx-winds', null);
    if (w && w.at && Array.isArray(w.list) && w.list.length && Date.now() - w.at < WIND_KEEP) { S.winds = w.list; S.windsAt = w.at; }
  }
  function start(a) {
    app = a; S.live = !a.artifact;
    if (!S.live) { L.emit('wx-metar'); return; }
    restore();
    refresh(true);
    every(5 * 60000, function () {
      var now = Date.now();
      if (now - S.metarAt > 9 * 60000) fetchMetar();
      if (now - S.obsAt > 9 * 60000) fetchObs();
      if (!estFresh()) fetchEstimate().then(function (ok) { if (ok) applyEstimate(false); });
      if (want.radar && now - S.radarAt > 4 * 60000) fetchRadar();
      if (want.winds && now - S.windsAt > WIND_KEEP) fetchWinds(true);
    });
    document.addEventListener('visibilitychange', function () { if (!document.hidden && Date.now() - S.metarAt > 12 * 60000) refresh(false); });
    window.addEventListener('online', function () { refresh(false); });
    L.on('gafor-auto', function (o) {
      var fresh = S.est && Date.now() - S.estAt < 20 * 60000;
      (fresh ? Promise.resolve(true) : fetchEstimate()).then(function (ok) {
        if (ok) applyEstimate(!!(o && o.force));
        else app.gafor.feedback('bad', S.estErr + ' Die Kategorien lassen sich weiterhin von Hand setzen oder als Bulletin einfügen.');
      });
    });
  }

  window.AlpiWx = { state: S, METAR_STATIONS: METAR_STATIONS, WIND_LEVELS: WIND_LEVELS, start: start, refresh: refresh, want: want,
    fetchMetar: fetchMetar, fetchObs: fetchObs, fetchEstimate: fetchEstimate, fetchRadar: fetchRadar, fetchWinds: fetchWinds,
    metarOf: metarOf, nearestMetar: nearestMetar, foehn: foehn, windsAt: windsAt, radarTiles: radarTiles, applyEstimate: applyEstimate, parseObs: parseObs, ingest: ingest,
    openMeteo: openMeteo, hourIndex: hourIndex, modelPause: omPause, limitText: limitText };
  L.onApp(start);
})();
