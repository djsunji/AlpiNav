/* AlpiNav – gemeinsame Helfer für alle Teile der App (window.AlpiLib). Reine Rechenhelfer laufen auch unter Node. */
(function (root, factory) {
  'use strict';
  var api = factory(root);
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.AlpiLib = api;
})(typeof self !== 'undefined' ? self : this, function (root) {
  'use strict';

  var L = {};
  var doc = root.document || null;
  L.M2FT = 3.28084;
  L.KM2NM = 1 / 1.852;
  L.NM2KM = 1.852;
  L.KT2KMH = 1.852;
  var RAD = Math.PI / 180;

  /* ---------- Seite ---------- */
  L.$ = function (id) { return doc.getElementById(id); };
  L.el = function (tag, attrs, kids) {
    var n = doc.createElement(tag), k;
    if (attrs) {
      for (k in attrs) {
        if (!Object.prototype.hasOwnProperty.call(attrs, k) || attrs[k] === null || attrs[k] === undefined) continue;
        if (k === 'class') n.className = attrs[k];
        else if (k === 'text') n.textContent = attrs[k];
        else if (k === 'style') n.style.cssText = attrs[k];
        else if (k.slice(0, 2) === 'on') n.addEventListener(k.slice(2), attrs[k]);
        else n.setAttribute(k, attrs[k]);
      }
    }
    if (kids !== undefined && kids !== null) {
      (Array.isArray(kids) ? kids : [kids]).forEach(function (c) {
        if (c === null || c === undefined || c === false) return;
        n.appendChild(typeof c === 'string' ? doc.createTextNode(c) : c);
      });
    }
    return n;
  };
  /* Bringt ein Element in seinem rollenden Bereich in Sicht. Anders als scrollIntoView bewegt das nur diesen Bereich und nie die Seite. */
  L.reveal = function (node) {
    if (!node || !node.getBoundingClientRect) return;
    var box = node.parentNode;
    while (box && box !== doc.body && box.nodeType === 1) {
      if (box.scrollHeight > box.clientHeight + 1 && /auto|scroll/.test(root.getComputedStyle(box).overflowY)) break;
      box = box.parentNode;
    }
    if (!box || box === doc.body || box.nodeType !== 1) return;
    var n = node.getBoundingClientRect(), b = box.getBoundingClientRect();
    var top = n.top - b.top - box.clientTop, bottom = n.bottom - b.top - box.clientTop;
    if (top < 0) box.scrollTop += top;
    else if (bottom > box.clientHeight) box.scrollTop += Math.min(top, bottom - box.clientHeight);
  };
  L.svgEl = function (tag, attrs) {
    var n = doc.createElementNS('http://www.w3.org/2000/svg', tag), k;
    for (k in attrs) if (Object.prototype.hasOwnProperty.call(attrs, k)) n.setAttribute(k, attrs[k]);
    return n;
  };
  /* Symbol aus der Sammlung in index.html (<symbol id="i-name">) */
  L.icon = function (name, cls) {
    var s = L.svgEl('svg', { class: 'ic' + (cls ? ' ' + cls : ''), 'aria-hidden': 'true', focusable: 'false' });
    var u = L.svgEl('use', { href: '#i-' + name });
    s.appendChild(u);
    return s;
  };
  L.clear = function (node) { while (node.firstChild) node.removeChild(node.firstChild); };

  /* ---------- Zahlen und Text ---------- */
  L.clamp = function (v, a, b) { return Math.max(a, Math.min(b, v)); };
  L.pad2 = function (n) { return (n < 10 ? '0' : '') + n; };
  L.pad3 = function (n) { n = Math.round(n); return (n < 10 ? '00' : n < 100 ? '0' : '') + n; };
  /* Ganze Zahl mit Tausendertrennung wie in der Schweiz üblich: 12’345. Minuszeichen typografisch. */
  L.int = function (n) {
    var v = Math.round(n);
    return (v < 0 ? '−' : '') + String(Math.abs(v)).replace(/\B(?=(\d{3})+(?!\d))/g, '’');
  };
  L.dec = function (n, digits) { var v = Number(n), s = Math.abs(v).toFixed(digits === undefined ? 1 : digits); return (v < 0 && +s !== 0 ? '−' : '') + s.replace('.', ','); };
  L.debounce = function (fn, ms) {
    var t, d = function () { var a = arguments, c = this; clearTimeout(t); t = setTimeout(function () { fn.apply(c, a); }, ms); };
    d.cancel = function () { clearTimeout(t); };
    return d;
  };
  L.norm = function (s) {
    return String(s || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^a-z0-9]+/g, ' ').trim();
  };
  L.b64ToBuffer = function (b64) {
    var bin = atob(b64), u8 = new Uint8Array(bin.length);
    for (var i = 0; i < bin.length; i++) u8[i] = bin.charCodeAt(i);
    return u8.buffer;
  };
  L.uid = function () { return Date.now().toString(36) + Math.random().toString(36).slice(2, 8); };

  /* ---------- Geometrie auf der Kugel ---------- */
  L.hav = function (a, b) {      // Distanz in km zwischen [lon,lat]-Punkten
    var dLat = (b[1] - a[1]) * RAD, dLon = (b[0] - a[0]) * RAD;
    var h = Math.sin(dLat / 2) * Math.sin(dLat / 2) + Math.cos(a[1] * RAD) * Math.cos(b[1] * RAD) * Math.sin(dLon / 2) * Math.sin(dLon / 2);
    return 12742 * Math.asin(Math.sqrt(h));
  };
  L.bearing = function (a, b) {  // rechtweisender Anfangskurs von a nach b in Grad
    var p1 = a[1] * RAD, p2 = b[1] * RAD, dl = (b[0] - a[0]) * RAD;
    var y = Math.sin(dl) * Math.cos(p2), x = Math.cos(p1) * Math.sin(p2) - Math.sin(p1) * Math.cos(p2) * Math.cos(dl);
    return (Math.atan2(y, x) / RAD + 360) % 360;
  };
  L.destination = function (p, brg, km) {
    var d = km / 6371, t = brg * RAD, p1 = p[1] * RAD, l1 = p[0] * RAD;
    var p2 = Math.asin(Math.sin(p1) * Math.cos(d) + Math.cos(p1) * Math.sin(d) * Math.cos(t));
    var l2 = l1 + Math.atan2(Math.sin(t) * Math.sin(d) * Math.cos(p1), Math.cos(d) - Math.sin(p1) * Math.sin(p2));
    return [((l2 / RAD + 540) % 360) - 180, p2 / RAD];
  };
  L.mix = function (a, b, f) { return [a[0] + (b[0] - a[0]) * f, a[1] + (b[1] - a[1]) * f]; };
  L.angDiff = function (a, b) { return ((a - b + 540) % 360) - 180; };       // kleinster Winkel a-b in -180..180
  L.wrap360 = function (a) { return ((a % 360) + 360) % 360; };

  /* Linie mit laufender Distanz: {pts, cum (km), len} und Punkt bei einem Anteil 0..1 */
  L.lineOf = function (pts) {
    var cum = [0];
    for (var i = 1; i < pts.length; i++) cum.push(cum[i - 1] + L.hav(pts[i - 1], pts[i]));
    return { pts: pts, cum: cum, len: cum[cum.length - 1] || 0 };
  };
  L.lineAt = function (line, km) {
    var d = L.clamp(km, 0, line.len), lo = 0, hi = line.cum.length - 1;
    if (hi <= 0) return { p: line.pts[0], i: 0, brg: 0 };
    while (hi - lo > 1) { var mid = (lo + hi) >> 1; if (line.cum[mid] <= d) lo = mid; else hi = mid; }
    var seg = line.cum[hi] - line.cum[lo], f = seg ? (d - line.cum[lo]) / seg : 0;
    return { p: L.mix(line.pts[lo], line.pts[hi], f), i: lo, brg: L.bearing(line.pts[lo], line.pts[hi]) };
  };

  /* WGS84 <-> LV95 (Näherungsformeln swisstopo, in der Schweiz rund 1 m genau) */
  L.toLV95 = function (lon, lat) {
    var p = (lat * 3600 - 169028.66) / 10000, l = (lon * 3600 - 26782.5) / 10000;
    var e = 2600072.37 + 211455.93 * l - 10938.51 * l * p - 0.36 * l * p * p - 44.54 * l * l * l;
    var n = 1200147.07 + 308807.95 * p + 3745.25 * l * l + 76.63 * p * p - 194.56 * l * l * p + 119.79 * p * p * p;
    return [e, n];
  };
  L.fromLV95 = function (e, n) {
    var y = (e - 2600000) / 1e6, x = (n - 1200000) / 1e6;
    var lon = 2.6779094 + 4.728982 * y + 0.791484 * y * x + 0.1306 * y * x * x - 0.0436 * y * y * y;
    var lat = 16.9023892 + 3.238272 * x - 0.270978 * y * y - 0.002528 * x * x - 0.0447 * y * y * x - 0.0140 * x * x * x;
    return [lon * 100 / 36, lat * 100 / 36];
  };
  L.inSwitzerlandBox = function (lon, lat) { return lon > 5.9 && lon < 10.55 && lat > 45.78 && lat < 47.85; };
  L.dms = function (v, pos, neg, width) {
    var s = Math.round(Math.abs(v) * 3600), d = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), sec = s % 60;
    var ds = String(d); while (ds.length < width) ds = '0' + ds;
    return ds + '°' + L.pad2(m) + '′' + L.pad2(sec) + '″' + (v >= 0 ? pos : neg);
  };
  L.coordText = function (lon, lat) { return L.dms(lat, 'N', 'S', 2) + ' ' + L.dms(lon, 'E', 'W', 3); };

  /* Web-Mercator: Anteil 0..1 der Weltkarte */
  L.mercX = function (lon) { return (lon + 180) / 360; };
  L.mercY = function (lat) { var s = Math.sin(lat * RAD); return 0.5 - Math.log((1 + s) / (1 - s)) / (4 * Math.PI); };
  L.unmercX = function (x) { return x * 360 - 180; };
  L.unmercY = function (y) { return Math.atan(Math.sinh(Math.PI * (1 - 2 * y))) / RAD; };

  /* ---------- Zeit ---------- */
  function fmt(opts, ms) { return new Intl.DateTimeFormat('de-CH', opts).format(new Date(ms)); }
  L.localClock = function (ms) {
    try { return fmt({ hour: '2-digit', minute: '2-digit', hour12: false, timeZone: 'Europe/Zurich' }, ms); }
    catch (e) { var d = new Date(ms); return L.pad2(d.getHours()) + ':' + L.pad2(d.getMinutes()); }
  };
  L.localHour = function (ms) {
    try { return fmt({ hour: '2-digit', hour12: false, timeZone: 'Europe/Zurich' }, ms).replace(/\D/g, '').slice(0, 2); }
    catch (e) { return L.pad2(new Date(ms).getHours()); }
  };
  L.localDay = function (ms) {
    try { return fmt({ day: 'numeric', month: 'numeric', timeZone: 'Europe/Zurich' }, ms); }
    catch (e) { var d = new Date(ms); return d.getDate() + '.' + (d.getMonth() + 1) + '.'; }
  };
  L.utcClock = function (ms) { var d = new Date(ms); return L.pad2(d.getUTCHours()) + ':' + L.pad2(d.getUTCMinutes()); };
  L.ago = function (ms, now) {       // «vor 12 Min.»
    var m = Math.round(((now || Date.now()) - ms) / 60000);
    if (m < 1) return 'gerade eben';
    if (m < 60) return 'vor ' + m + ' Min.';
    var h = Math.floor(m / 60);
    if (h < 24) return 'vor ' + h + ' Std. ' + (m % 60 ? (m % 60) + ' Min.' : '');
    return 'vor ' + Math.floor(h / 24) + ' Tagen';
  };
  L.hm = function (minutes) {         // Dauer als «1:25»
    var m = Math.max(0, Math.round(minutes));
    return Math.floor(m / 60) + ':' + L.pad2(m % 60);
  };

  /* ---------- Speicher (übersteht das Schliessen des Browsers, falls erlaubt) ---------- */
  L.store = (function () {
    var mem = {}, ok = false;
    try { root.localStorage.setItem('alpinav.t', '1'); root.localStorage.removeItem('alpinav.t'); ok = true; } catch (e) { ok = false; }
    return {
      persistent: ok,
      get: function (key, fallback) {
        try { var v = ok ? root.localStorage.getItem('alpinav.' + key) : mem[key]; return v ? JSON.parse(v) : fallback; } catch (e) { return fallback; }
      },
      set: function (key, value) {
        try { var s = JSON.stringify(value); if (ok) root.localStorage.setItem('alpinav.' + key, s); else mem[key] = s; } catch (e) { /* voll oder gesperrt */ }
      },
      remove: function (key) {
        try { if (ok) root.localStorage.removeItem('alpinav.' + key); else delete mem[key]; } catch (e) { /* egal */ }
      }
    };
  })();

  /* ---------- Netz: Abruf mit Zeitgrenze, ohne Cookies ---------- */
  L.fetchRaw = function (url, ms, opts) {
    return new Promise(function (resolve, reject) {
      var ctl = root.AbortController ? new AbortController() : null, done = false;
      var timer = setTimeout(function () {
        if (done) return; done = true;
        if (ctl) { try { ctl.abort(); } catch (e) { /* egal */ } }
        reject(new Error('Zeitüberschreitung'));
      }, ms || 12000);
      var o = { credentials: 'omit', mode: 'cors', signal: ctl ? ctl.signal : undefined };
      if (opts) Object.keys(opts).forEach(function (k) { o[k] = opts[k]; });
      root.fetch(url, o).then(function (r) {
        if (done) return; done = true; clearTimeout(timer);
        if (!r.ok) { var e = new Error('HTTP ' + r.status); e.status = r.status; e.response = r; reject(e); } else resolve(r);
      }, function (e) { if (done) return; done = true; clearTimeout(timer); reject(e); });
    });
  };
  L.fetchText = function (url, ms, opts) { return L.fetchRaw(url, ms, opts).then(function (r) { return r.text(); }); };
  L.fetchJson = function (url, ms, opts) { return L.fetchRaw(url, ms, opts).then(function (r) { return r.json(); }); };

  /* ---------- Anmeldung der App-Teile: jeder Teil wartet, bis die Karte steht ---------- */
  var appReady = null, waiting = [];
  L.onApp = function (fn) { if (appReady) { try { fn(appReady); } catch (e) { if (root.console) console.error(e); } } else waiting.push(fn); };
  L.fireApp = function (app) {
    appReady = app;
    waiting.splice(0).forEach(function (fn) { try { fn(app); } catch (e) { if (root.console) console.error(e); } });
  };

  /* Kleines Ereignisbrett zwischen den Teilen */
  var subs = {};
  L.on = function (name, fn) { (subs[name] = subs[name] || []).push(fn); };
  L.emit = function (name, a, b) {
    (subs[name] || []).slice().forEach(function (fn) { try { fn(a, b); } catch (e) { if (root.console) console.error(e); } });
  };

  /* ZIP-Archiv ohne Kompression mit einer Datei (für Dateitypen, die ein Artefakt nicht direkt speichern darf) */
  var crcTable = null;
  function crc32(u8) {
    if (!crcTable) {
      crcTable = new Uint32Array(256);
      for (var n = 0; n < 256; n++) { var c = n; for (var k = 0; k < 8; k++) c = (c & 1) ? (0xEDB88320 ^ (c >>> 1)) : (c >>> 1); crcTable[n] = c >>> 0; }
    }
    var crc = 0xFFFFFFFF;
    for (var i = 0; i < u8.length; i++) crc = crcTable[(crc ^ u8[i]) & 0xFF] ^ (crc >>> 8);
    return (crc ^ 0xFFFFFFFF) >>> 0;
  }
  L.zipOne = function (name, text, date) {
    var enc = new TextEncoder(), nameB = enc.encode(name), data = typeof text === 'string' ? enc.encode(text) : text;
    var d = date || new Date(), crc = crc32(data);
    var time = (d.getHours() << 11) | (d.getMinutes() << 5) | (d.getSeconds() >> 1);
    var day = ((Math.max(1980, d.getFullYear()) - 1980) << 9) | ((d.getMonth() + 1) << 5) | d.getDate();
    var head = function (central) {
      var b = new Uint8Array((central ? 46 : 30) + nameB.length), v = new DataView(b.buffer), o = 0;
      var u16 = function (x) { v.setUint16(o, x, true); o += 2; }, u32 = function (x) { v.setUint32(o, x >>> 0, true); o += 4; };
      u32(central ? 0x02014b50 : 0x04034b50);
      if (central) u16(20);
      u16(20); u16(0x0800); u16(0); u16(time); u16(day); u32(crc); u32(data.length); u32(data.length); u16(nameB.length); u16(0);
      if (central) { u16(0); u16(0); u16(0); u32(0); u32(0); }
      b.set(nameB, o);
      return b;
    };
    var local = head(false), central = head(true), end = new Uint8Array(22), ev = new DataView(end.buffer);
    ev.setUint32(0, 0x06054b50, true); ev.setUint16(8, 1, true); ev.setUint16(10, 1, true);
    ev.setUint32(12, central.length, true); ev.setUint32(16, local.length + data.length, true);
    return new Blob([local, data, central, end], { type: 'application/zip' });
  };

  /* Datei zum Sichern anbieten: im Artefakt über die Freigabe «downloads», sonst als gewöhnlicher Download.
   * Liefert den Namen der gespeicherten Datei oder '' bei einem Fehlschlag. Das Artefakt lässt nur wenige Dateitypen zu,
   * alle anderen (GPX, FPL, KML) kommen dort in ein ZIP-Archiv verpackt. */
  var ARTIFACT_TYPES = /\.(txt|json|md|csv|html|svg|pdf|zip|png|jpg|jpeg|webp|gif)$/i;
  L.saveFile = function (filename, text, mime) {
    var blob = new Blob([text], { type: mime || 'application/octet-stream' });
    var viaLink = function () {
      var url = URL.createObjectURL(blob), a = L.el('a', { href: url, download: filename, style: 'display:none' });
      doc.body.appendChild(a); a.click();
      setTimeout(function () { doc.body.removeChild(a); URL.revokeObjectURL(url); }, 1500);
      return Promise.resolve(filename);
    };
    if (root.claude && typeof root.claude.use === 'function') {
      return root.claude.use('downloads').then(function (dl) {
        if (!dl) return root.ALPINAV_MODE === 'artifact' ? '' : viaLink();          // im Artefakt sind gewöhnliche Downloads gesperrt: nicht so tun, als ob
        var direct = ARTIFACT_TYPES.test(filename), name = direct ? filename : filename + '.zip';
        return dl.save({ filename: name, data: direct ? blob : L.zipOne(filename, text) }).then(function () { return name; });
      }).catch(function () { return ''; });
    }
    try { return viaLink(); } catch (e) { return Promise.resolve(''); }
  };
  L.copyText = function (text) {
    if (root.navigator && navigator.clipboard && navigator.clipboard.writeText) {
      return navigator.clipboard.writeText(text).then(function () { return true; }, function () { return legacyCopy(text); });
    }
    return Promise.resolve(legacyCopy(text));
  };
  function legacyCopy(text) {
    try {
      var ta = L.el('textarea', { style: 'position:fixed;left:-999px;top:0', 'aria-hidden': 'true' });
      ta.value = text; doc.body.appendChild(ta); ta.select();
      var ok = doc.execCommand('copy'); doc.body.removeChild(ta); return !!ok;
    } catch (e) { return false; }
  }

  return L;
});
