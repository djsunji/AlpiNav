/* AlpiNav – Wetter für die Wanderung (window.AlpiHikeWx).
 *
 * Zu Fuss steht hier statt der Turbulenz die Vorhersage für die Kartenmitte: heute Stunde für Stunde bis in den Abend, dazu morgen und
 * übermorgen. Die Werte kommen aus den Modellen ICON-CH1 und ICON-CH2 von MeteoSchweiz über Open-Meteo («meteoswiss_icon_seamless»),
 * abgefragt über AlpiWx.openMeteo (sparsam, mit Buch und Pause bei Abweisung). Ein Ergebnis bleibt eine halbe Stunde je Ort (auf 0,05°
 * gerundet) im Browser.
 *
 * Gewitter liest die App aus dem Wettercode des Modells (95, 96, 99) und aus der Energie für Gewitter (CAPE) zusammen mit Niederschlag.
 * Das ist eine Modellrechnung und keine amtliche Warnung: daneben steht immer der Weg zur Warnkarte von MeteoSchweiz. Die Auswertung
 * ist reine Rechnung und läuft auch unter Node. */
(function (root, factory) {
  'use strict';
  var node = typeof module === 'object' && module.exports;
  var api = factory(root, node ? require('./lib.js') : root.AlpiLib);
  if (node) module.exports = api; else root.AlpiHikeWx = api;
})(typeof self !== 'undefined' ? self : this, function (root, L) {
  'use strict';
  var VARS = ['weather_code', 'temperature_2m', 'precipitation', 'precipitation_probability', 'cape', 'wind_gusts_10m', 'freezing_level_height'];
  var PARAMS = 'hourly=' + VARS.join(',') + '&models=meteoswiss_icon_seamless&forecast_days=3';
  var WARN_URL = 'https://www.meteoschweiz.admin.ch/wetter/gefahren/warnkarte.html';
  var CAPE_STORM = 800, KEEP_MS = 30 * 60000, MOVE_KM = 8;

  /* Wettercode der WMO in Symbol und Wort */
  function sky(code) {
    if (code === null || code === undefined || !isFinite(code)) return { ic: 'i-cloud', t: 'keine Angabe' };
    if (code >= 95) return { ic: 'i-storm', t: code > 95 ? 'Gewitter mit Hagel' : 'Gewitter' };
    if (code >= 85) return { ic: 'i-snow', t: 'Schneeschauer' };
    if (code >= 80) return { ic: 'i-rain', t: 'Regenschauer' };
    if (code >= 71 && code <= 77) return { ic: 'i-snow', t: 'Schnee' };
    if (code >= 66 && code <= 67) return { ic: 'i-rain', t: 'gefrierender Regen' };
    if (code >= 61 && code <= 65) return { ic: 'i-rain', t: 'Regen' };
    if (code >= 51 && code <= 57) return { ic: 'i-rain', t: 'Niesel' };
    if (code === 45 || code === 48) return { ic: 'i-fog', t: 'Nebel' };
    if (code === 3) return { ic: 'i-cloud', t: 'bedeckt' };
    if (code === 2) return { ic: 'i-part', t: 'teils bewölkt' };
    if (code === 1) return { ic: 'i-part', t: 'meist sonnig' };
    return { ic: 'i-sun', t: 'sonnig' };
  }
  /* Gewitter in einer Stunde: 2 Gewitter im Wettercode, 1 Gewitter möglich (viel CAPE und Niederschlag), 0 keines */
  function stormAt(h) {
    if (h.code !== null && h.code >= 95) return 2;
    if (h.cape !== null && h.cape >= CAPE_STORM && ((h.precip !== null && h.precip >= 0.3) || (h.prob !== null && h.prob >= 40))) return 1;
    return 0;
  }
  /* Antwort von Open-Meteo (Zeiten in UTC) in Stunden */
  function hours(j) {
    var H = j && j.hourly;
    if (!H || !Array.isArray(H.time)) return [];
    return H.time.map(function (t, i) {
      var v = function (k) { var a = H[k], x = a ? a[i] : null; return x === null || x === undefined || !isFinite(x) ? null : +x; };
      var h = { t: Date.parse(t + (/Z$/.test(t) ? '' : 'Z')), code: v('weather_code'), temp: v('temperature_2m'), precip: v('precipitation'), prob: v('precipitation_probability'),
        cape: v('cape'), gust: v('wind_gusts_10m'), zero: v('freezing_level_height') };
      h.storm = stormAt(h);
      return h;
    }).filter(function (h) { return isFinite(h.t); });
  }
  /* Kalendertag und Stunde in der Schweiz */
  function zurich(ms) {
    try {
      var p = new Intl.DateTimeFormat('de-CH', { year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', hour12: false, timeZone: 'Europe/Zurich' }).formatToParts(new Date(ms)), o = {};
      p.forEach(function (x) { o[x.type] = x.value; });
      return { day: o.year + '-' + o.month + '-' + o.day, hour: parseInt(o.hour, 10) % 24 };
    } catch (e) { var d = new Date(ms); return { day: d.getFullYear() + '-' + L.pad2(d.getMonth() + 1) + '-' + L.pad2(d.getDate()), hour: d.getHours() }; }
  }
  var WEEKDAYS = ['Sonntag', 'Montag', 'Dienstag', 'Mittwoch', 'Donnerstag', 'Freitag', 'Samstag'];
  /* Vorhersage auswerten: heute ab der laufenden Stunde, morgen, übermorgen; was zählt, ist Gewitter, Niederschlag, Wind und Nullgradgrenze */
  function analyse(list, now) {
    now = now || Date.now();
    var today = zurich(now).day, days = [], byDay = {}, from = now - 3600000;
    list.forEach(function (h) {
      if (h.t < from) return;
      var z = zurich(h.t);
      if (!byDay[z.day]) { if (days.length >= 3) return; byDay[z.day] = { key: z.day, hours: [] }; days.push(byDay[z.day]); }
      h.hour = z.hour;
      byDay[z.day].hours.push(h);
    });
    days.forEach(function (d, i) {
      var hs = d.hours, day = hs.filter(function (h) { return h.hour >= 8 && h.hour <= 20; }), pick = day.length ? day : hs;
      var vals = function (k, arr) { return (arr || hs).map(function (h) { return h[k]; }).filter(function (x) { return x !== null; }); };
      var temps = vals('temp'), gusts = vals('gust'), zeros = vals('zero', pick), codes = vals('code', pick), probs = vals('prob', pick);
      var storms = hs.filter(function (h) { return h.storm > 0; });
      d.label = d.key === today ? 'Heute' : i === 1 || (i === 0 && d.key !== today) ? 'Morgen' : WEEKDAYS[new Date(d.key + 'T12:00:00Z').getUTCDay()];
      d.tmin = temps.length ? Math.min.apply(null, temps) : null; d.tmax = temps.length ? Math.max.apply(null, temps) : null;
      d.precip = Math.round(hs.reduce(function (s, h) { return s + (h.precip || 0); }, 0) * 10) / 10;
      d.prob = probs.length ? Math.max.apply(null, probs) : null;
      d.gust = gusts.length ? Math.max.apply(null, gusts) : null;
      d.zero = zeros.length ? Math.min.apply(null, zeros) : null;
      d.code = codes.length ? Math.max.apply(null, codes) : null;
      d.storm = storms.reduce(function (m, h) { return Math.max(m, h.storm); }, 0);
      d.stormFrom = storms.length ? storms[0].hour : null; d.stormTo = storms.length ? storms[storms.length - 1].hour + 1 : null;
    });
    if (days[1] && days[0].label !== 'Heute') days[1].label = WEEKDAYS[new Date(days[1].key + 'T12:00:00Z').getUTCDay()];
    // Überschrift: heute zuerst, dann morgen
    var head = { level: 0, text: 'Keine Gewitter erwartet', short: 'kein Gewitter', cls: 'good' }, d0 = days[0], d1 = days[1];
    var when = function (d) { return d.stormFrom === null ? '' : d.stormTo - d.stormFrom <= 1 ? ' um ' + d.stormFrom + ' Uhr' : ' ' + d.stormFrom + ' bis ' + Math.min(24, d.stormTo) + ' Uhr'; };
    var say = function (d, i, cls) { return { level: d.storm, text: d.label + (d.storm === 2 ? ' Gewitter' : ' Gewitter möglich') + when(d), short: 'Gewitter ' + d.label.toLowerCase().replace(/^(montag|dienstag|mittwoch|donnerstag|freitag|samstag|sonntag)$/, function (w) { return w.charAt(0).toUpperCase() + w.slice(1); }), cls: cls, day: i }; };
    if (d0 && d0.storm) head = say(d0, 0, d0.label === 'Heute' ? 'bad' : 'warn');
    else if (d1 && d1.storm) head = say(d1, 1, 'warn');
    else if (days.length > 2 && days[2].storm) { head = say(days[2], 2, 'warn'); head.text = days[2].label + ' Gewitter möglich'; }
    var strip = d0 ? d0.hours.filter(function (h) { return h.t >= from && h.hour >= 6 && h.hour <= 22; }) : [];
    if (strip.length > 9) strip = strip.filter(function (h, i) { return i % 2 === 0 || h.storm; }).slice(0, 9);
    return { days: days, head: head, strip: strip };
  }
  function cellKey(lon, lat) { return (Math.round(lon * 20) / 20).toFixed(2) + ',' + (Math.round(lat * 20) / 20).toFixed(2); }

  var api = { VARS: VARS, PARAMS: PARAMS, WARN_URL: WARN_URL, sky: sky, stormAt: stormAt, hours: hours, analyse: analyse, cellKey: cellKey };
  if (!root.document) return api;

  /* ================= Anzeige im Browser ================= */
  var $ = L.$, el = L.el, store = L.store;
  var app = null, map = null, state = 'idle', error = '', res = null, at = 0, where = null, timer = 0, job = null;

  function usable() { return !!app && !app.artifact && !!root.AlpiWx && !!root.AlpiWx.openMeteo; }
  function foot() { return !!app && app.mode && app.mode() === 'fuss'; }
  function icon(id, cls) {
    var NS = 'http://www.w3.org/2000/svg', s = document.createElementNS(NS, 'svg'), u = document.createElementNS(NS, 'use');
    s.setAttribute('class', 'ic' + (cls ? ' ' + cls : '')); s.setAttribute('aria-hidden', 'true'); u.setAttribute('href', '#' + id); s.appendChild(u);
    return s;
  }
  function deg(x) { return x === null ? '–' : Math.round(x) + '°'; }
  function mm(x) { return x >= 0.05 ? L.dec(x, x < 10 ? 1 : 0) + ' mm' : 'trocken'; }

  function load(force) {
    if (!usable() || !foot() || !map) return Promise.resolve(false);
    var c = map.getCenter(), key = cellKey(c.lng, c.lat), keep = store.get('hikewx', null);
    if (!force && keep && keep.key === key && Date.now() - keep.at < KEEP_MS && keep.j) {
      res = analyse(hours(keep.j)); at = keep.at; where = { lng: c.lng, lat: c.lat, key: key }; state = 'ready'; error = ''; render();
      return Promise.resolve(true);
    }
    if (job) return job;
    state = res ? state : 'loading'; error = ''; render();
    var lon = Math.round(c.lng * 20) / 20, lat = Math.round(c.lat * 20) / 20;
    job = root.AlpiWx.openMeteo([[lon, lat]], PARAMS).then(function (out) {
      var j = out && out[0];
      if (!j || !j.hourly) throw new Error('keine Vorhersage');
      res = analyse(hours(j)); at = Date.now(); where = { lng: c.lng, lat: c.lat, key: key }; state = 'ready';
      store.set('hikewx', { key: key, at: at, j: { hourly: j.hourly } });
      job = null; render(); L.emit('hikewx', 'ready'); return true;
    }).catch(function (e) {
      job = null; state = res ? 'ready' : 'error';
      var W = root.AlpiWx;
      error = (W.limitText && W.limitText(e)) || 'Die Vorhersage ist im Moment nicht abrufbar' + (e && e.message ? ' (' + e.message + ')' : '') + '.';
      render(); return false;
    });
    return job;
  }
  function moved() {
    if (!where || !map) return true;
    var c = map.getCenter();
    return L.hav([c.lng, c.lat], [where.lng, where.lat]) > MOVE_KM;
  }

  /* ---------- Darstellung: Überschrift mit Gewitter, heute stündlich, drei Tage ---------- */
  function flag(head) {
    return el('span', { class: 'wx-flag ' + head.cls, title: head.text }, [icon(head.level ? 'i-storm' : 'i-sun'), head.short]);
  }
  function box() {
    var out = el('div', { class: 'hw' });
    if (state === 'loading' && !res) { out.appendChild(el('p', { class: 'small muted', text: 'Die Vorhersage wird geladen …' })); return out; }
    if (!res) { out.appendChild(el('p', { class: 'small bad', text: error || 'Keine Vorhersage.' })); return out; }
    var h = res.head;
    out.appendChild(el('div', { class: 'hw-head ' + h.cls }, [icon(h.level ? 'i-storm' : 'i-sun', 'hw-hic'),
      el('div', null, [el('strong', { text: h.text }), el('span', { text: h.level ? 'laut Wettermodell, keine amtliche Warnung' : 'laut Wettermodell für heute und morgen' })])]));
    out.appendChild(el('a', { class: 'btn hw-warn', href: WARN_URL, target: '_blank', rel: 'noopener' }, [icon('i-warn'), 'Amtliche Warnungen von MeteoSchweiz']));
    if (res.strip.length) {
      out.appendChild(el('h5', { class: 'hw-t', text: 'Heute' }));
      var row = el('div', { class: 'hw-strip', role: 'list', 'aria-label': 'Heute Stunde für Stunde' });
      res.strip.forEach(function (x) {
        var s = sky(x.code);
        row.appendChild(el('div', { class: 'hw-h' + (x.storm ? ' storm' + x.storm : ''), role: 'listitem', title: s.t + (x.storm ? ', Gewitter' + (x.storm === 1 ? ' möglich' : '') : '') }, [
          el('span', { class: 'hw-time', text: L.pad2(x.hour) }), icon(x.storm ? 'i-storm' : s.ic), el('b', { text: deg(x.temp) }),
          el('small', { text: x.precip >= 0.05 ? L.dec(x.precip, 1) : '' })]));
      });
      out.appendChild(row);
    }
    var list = el('div', { class: 'hw-days' });
    res.days.forEach(function (d) {
      var s = sky(d.code), facts = [];
      facts.push(d.precip >= 0.05 ? mm(d.precip) + (d.prob !== null ? ' (' + Math.round(d.prob) + ' %)' : '') : 'trocken');
      if (d.gust !== null) facts.push('Böen ' + Math.round(d.gust) + ' km/h');
      if (d.zero !== null) facts.push('0° auf ' + L.int(Math.round(d.zero / 50) * 50) + ' m');
      list.appendChild(el('div', { class: 'hw-day' + (d.storm ? ' storm' + d.storm : '') }, [
        icon(d.storm ? 'i-storm' : s.ic, 'hw-dic'),
        el('div', { class: 'hw-dt' }, [el('b', { text: d.label }), el('span', { text: d.storm ? (d.storm === 2 ? 'Gewitter' : 'Gewitter möglich') + (d.stormFrom !== null ? ' ab ' + d.stormFrom + ' Uhr' : '') : s.t }),
          el('small', { text: facts.join(' · ') })]),
        el('div', { class: 'hw-tt' }, [el('b', { text: deg(d.tmax) }), el('span', { text: deg(d.tmin) })])]));
    });
    out.appendChild(list);
    var foot = el('p', { class: 'small muted hw-foot', text: 'Für die Kartenmitte, Stand ' + L.localClock(at) + ' Uhr. ' + (error ? error + ' ' : '') });
    if (app.hintLink) foot.appendChild(app.hintLink('wetterwandern'));
    out.appendChild(foot);
    return out;
  }
  function render() {
    ['hikewx-box', 'hikewx-box2'].forEach(function (id) { var host = $(id); if (host) { L.clear(host); host.appendChild(box()); } });
    ['w-wx-x', 'wx-hike-x'].forEach(function (id) {
      var x = $(id); if (!x) return;
      L.clear(x);
      if (res) x.appendChild(flag(res.head)); else x.textContent = state === 'loading' ? 'wird geladen …' : '';
    });
  }
  function soon() {
    clearTimeout(timer);
    timer = setTimeout(function () { if (foot() && moved()) load(false); }, 1500);
  }
  function init(a) {
    app = a; map = a.map;
    if (!usable()) return;
    map.on('moveend', soon);
    L.on('mode', function () { if (foot()) load(false); });
    setInterval(function () { if (foot() && !document.hidden && Date.now() - at > KEEP_MS) load(true); }, 5 * 60000);
    if (foot()) load(false);
  }
  L.onApp(init);

  api.state = function () { return { state: state, error: error, at: at, head: res ? res.head : null, days: res ? res.days.map(function (d) { return { label: d.label, storm: d.storm, from: d.stormFrom, tmax: d.tmax, tmin: d.tmin, precip: d.precip }; }) : [], strip: res ? res.strip.length : 0 }; };
  api.reload = function () { return load(true); };
  return api;
});
