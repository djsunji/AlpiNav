/* AlpiNav – Routen für andere Programme ausgeben und wieder einlesen.
 * Formate: Garmin FPL (ForeFlight, Garmin Pilot, Garmin-Geräte), GPX 1.1 (ForeFlight, SkyDemon, Air Navigation und viele mehr),
 * KML (Google Earth, Kartenebene in ForeFlight), ForeFlight-Link, Routentext und das eigene JSON.
 * Läuft im Browser (window.AlpiExport) und unter Node (module.exports). */
(function (root, factory) {
  'use strict';
  var api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.AlpiExport = api;
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  function pad(n, w) { var s = String(n); while (s.length < w) s = '0' + s; return s; }
  function esc(s) { return String(s === null || s === undefined ? '' : s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;'); }
  function unesc(s) {
    return String(s || '').replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1').replace(/&#(\d+);/g, function (m, d) { return String.fromCharCode(+d); })
      .replace(/&#x([0-9a-f]+);/gi, function (m, h) { return String.fromCharCode(parseInt(h, 16)); })
      .replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&amp;/g, '&');
  }
  /* Nur Grossbuchstaben und Ziffern, wie es Garmin-Geräte verlangen */
  function plain(s) {
    return String(s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/ß/g, 'ss').toUpperCase().replace(/[^A-Z0-9 ]+/g, ' ').replace(/\s+/g, ' ').trim();
  }
  function isIcao(id) { return /^[A-Z]{4}$/.test(id || ''); }
  function fileName(route, ext) {
    var base = String(route.name || 'Route').normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^A-Za-z0-9]+/g, '-').replace(/^-+|-+$/g, '') || 'Route';
    return 'AlpiNav-' + base.slice(0, 40) + '.' + ext;
  }
  /* Kurzkennung je Wegpunkt: Flugplätze behalten ihre ICAO-Kennung, alles andere bekommt höchstens sechs Zeichen, eindeutig */
  function idents(route) {
    var used = {}, out = [];
    route.wps.forEach(function (w, i) {
      var id;
      if (isIcao(w.id)) id = w.id;
      else {
        id = plain(w.name).replace(/ /g, '').slice(0, 6) || ('WP' + pad(i + 1, 2));
        if (isIcao(id)) id = id + 'X';                 // nicht mit einer echten Flugplatzkennung verwechseln
      }
      var base = id, k = 1;
      while (used[id] && !(isIcao(w.id) && used[id] === 'ap')) { k++; id = base.slice(0, 6 - String(k).length) + k; }
      used[id] = isIcao(w.id) ? 'ap' : 'wp';
      out.push(id);
    });
    return out;
  }
  function defaultName(route) {
    if (route.name) return route.name;
    var w = route.wps;
    return w.length ? (w[0].id || w[0].name) + (w.length > 1 ? ' – ' + (w[w.length - 1].id || w[w.length - 1].name) : '') : 'Route';
  }

  /* ---------- Garmin FPL ---------- */
  function fpl(route, now) {
    var ids = idents(route), seen = {}, table = [], pts = [];
    route.wps.forEach(function (w, i) {
      var ap = isIcao(w.id), type = ap ? 'AIRPORT' : 'USER WAYPOINT', cc = ap ? w.id.slice(0, 2) : '';
      if (!seen[ids[i]]) {
        seen[ids[i]] = true;
        table.push('    <waypoint>\n      <identifier>' + ids[i] + '</identifier>\n      <type>' + type + '</type>\n      <country-code>' + cc + '</country-code>\n' +
          '      <lat>' + w.lat.toFixed(6) + '</lat>\n      <lon>' + w.lon.toFixed(6) + '</lon>\n      <comment>' + esc(plain(w.name).slice(0, 25)) + '</comment>\n' +
          (w.elev_m !== null && w.elev_m !== undefined && isFinite(w.elev_m) ? '      <elevation>' + (+w.elev_m).toFixed(1) + '</elevation>\n' : '') + '    </waypoint>');
      }
      pts.push('    <route-point>\n      <waypoint-identifier>' + ids[i] + '</waypoint-identifier>\n      <waypoint-type>' + type + '</waypoint-type>\n' +
        '      <waypoint-country-code>' + cc + '</waypoint-country-code>\n    </route-point>');
    });
    return '<?xml version="1.0" encoding="utf-8"?>\n<flight-plan xmlns="http://www8.garmin.com/xmlschemas/FlightPlan/v1">\n' +
      '  <created>' + new Date(now || Date.now()).toISOString().replace(/\.\d+Z$/, 'Z') + '</created>\n' +
      '  <waypoint-table>\n' + table.join('\n') + '\n  </waypoint-table>\n' +
      '  <route>\n    <route-name>' + esc(plain(defaultName(route)).slice(0, 25)) + '</route-name>\n    <flight-plan-index>1</flight-plan-index>\n' + pts.join('\n') + '\n  </route>\n</flight-plan>\n';
  }

  /* ---------- GPX 1.1 ---------- */
  function gpx(route, now) {
    var ids = idents(route);
    var point = function (tag, w, i) {
      return '    <' + tag + ' lat="' + w.lat.toFixed(6) + '" lon="' + w.lon.toFixed(6) + '">' +
        (w.elev_m !== null && w.elev_m !== undefined && isFinite(w.elev_m) ? '<ele>' + (+w.elev_m).toFixed(0) + '</ele>' : '') +
        '<name>' + esc(isIcao(w.id) ? w.id : ids[i]) + '</name><desc>' + esc(w.name) + '</desc><type>' + (isIcao(w.id) ? 'AIRPORT' : 'USER WAYPOINT') + '</type></' + tag + '>';
    };
    return '<?xml version="1.0" encoding="UTF-8"?>\n<gpx version="1.1" creator="AlpiNav" xmlns="http://www.topografix.com/GPX/1/1" ' +
      'xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance" xsi:schemaLocation="http://www.topografix.com/GPX/1/1 http://www.topografix.com/GPX/1/1/gpx.xsd">\n' +
      '  <metadata><name>' + esc(defaultName(route)) + '</name><time>' + new Date(now || Date.now()).toISOString().replace(/\.\d+Z$/, 'Z') + '</time></metadata>\n' +
      '  <rte>\n    <name>' + esc(defaultName(route)) + '</name>\n' + route.wps.map(function (w, i) { return point('rtept', w, i); }).join('\n') + '\n  </rte>\n</gpx>\n';
  }

  /* Höhe je Abschnitt in Fuss: die eigene Höhe des Wegpunkts, an dem er beginnt, sonst die allgemeine Flughöhe */
  function okAlt(v) { return v !== null && v !== undefined && v !== '' && isFinite(v) && +v >= 500 && +v <= 19500; }
  function legAlts(route) {
    var out = [];
    for (var i = 0; i < route.wps.length - 1; i++) out.push(okAlt(route.wps[i].alt_ft) ? +route.wps[i].alt_ft : (okAlt(route.alt_ft) ? +route.alt_ft : null));
    return out;
  }
  /* Höchste geplante Höhe: die eine Zahl für Programme, die nur eine Reiseflughöhe kennen */
  function cruiseFt(route) {
    var top = null;
    legAlts(route).forEach(function (a) { if (a !== null && (top === null || a > top)) top = a; });
    return top === null ? (okAlt(route.alt_ft) ? +route.alt_ft : null) : top;
  }

  /* ---------- KML ---------- */
  /* Mit route.track (Knickpunkte der Flugbahn als [Länge, Breite, Höhe in m]) wird die Linie zur Flugbahn in 3D:
   * Stufen, Steig- und Sinkflug, mit einem Vorhang bis zum Boden. Sonst liegt die Kurslinie auf der Flughöhe. */
  function kml(route) {
    var alt = route.alt_ft ? route.alt_ft / 3.28084 : null, track = Array.isArray(route.track) && route.track.length >= 2 ? route.track : null;
    var coords = track ? track.map(function (p) { return (+p[0]).toFixed(6) + ',' + (+p[1]).toFixed(6) + ',' + Math.round(+p[2] || 0); }).join(' ')
      : route.wps.map(function (w) { return w.lon.toFixed(6) + ',' + w.lat.toFixed(6) + ',' + (alt === null ? 0 : alt.toFixed(0)); }).join(' ');
    return '<?xml version="1.0" encoding="UTF-8"?>\n<kml xmlns="http://www.opengis.net/kml/2.2">\n<Document>\n  <name>' + esc(defaultName(route)) + '</name>\n' +
      '  <Style id="kurs"><LineStyle><color>ff7a12b5</color><width>4</width></LineStyle><PolyStyle><color>407a12b5</color></PolyStyle></Style>\n' +
      '  <Placemark><name>' + esc(defaultName(route)) + '</name><styleUrl>#kurs</styleUrl><LineString>' + (track ? '<extrude>1</extrude>' : '<tessellate>1</tessellate>') +
      (alt === null && !track ? '' : '<altitudeMode>absolute</altitudeMode>') + '<coordinates>' + coords + '</coordinates></LineString></Placemark>\n' +
      route.wps.map(function (w) {
        return '  <Placemark><name>' + esc(isIcao(w.id) ? w.id + ' ' + w.name.replace(new RegExp('^' + w.id + '\\s*'), '') : w.name) + '</name><Point><coordinates>' +
          w.lon.toFixed(6) + ',' + w.lat.toFixed(6) + ',0</coordinates></Point></Placemark>';
      }).join('\n') + '\n</Document>\n</kml>\n';
  }

  /* ---------- Text ---------- */
  function icaoCoord(lat, lon) {         // 4624N00737E
    var f = function (v, w, pos, neg) { var a = Math.abs(v), d = Math.floor(a), m = Math.round((a - d) * 60); if (m === 60) { d++; m = 0; } return pad(d, w) + pad(m, 2) + (v >= 0 ? pos : neg); };
    return f(lat, 2, 'N', 'S') + f(lon, 3, 'E', 'W');
  }
  /* Eine Zeile, wie sie ins Routenfeld eines EFB oder in Feld 15 des Flugplans passt */
  function routeString(route) {
    return route.wps.map(function (w) { return isIcao(w.id) ? w.id : icaoCoord(w.lat, w.lon); }).join(' ');
  }
  /* Lesbare Liste mit Koordinaten */
  function listing(route) {
    var ids = idents(route);
    return defaultName(route) + '\n' + route.wps.map(function (w, i) {
      return pad(i + 1, 2) + '  ' + (ids[i] + '      ').slice(0, 7) + ' ' + icaoCoord(w.lat, w.lon) + '  ' + w.name;
    }).join('\n') + '\n';
  }
  /* Link, der die Route in ForeFlight Mobile öffnet (iPad und iPhone) */
  function foreflightUrl(route) {
    var parts = route.wps.map(function (w) { return isIcao(w.id) ? w.id : w.lat.toFixed(4) + '/' + w.lon.toFixed(4); });
    if (route.tas) parts.push(Math.round(route.tas) + 'kts');
    var top = cruiseFt(route);
    if (top) parts.push(Math.round(top) + 'ft');
    return 'foreflightmobile://maps/search?q=' + parts.map(encodeURIComponent).join('+');
  }
  /* alt_ft an einem Wegpunkt: eigene Flughöhe für den Abschnitt, der dort beginnt (Höhenstufe) */
  function json(route) {
    var last = route.wps.length - 1;
    return JSON.stringify({ format: 'alpinav-route', version: 1, name: route.name || '', tas: route.tas, burn: route.burn, alt_ft: route.alt_ft,
      climb: isFinite(route.climb) && route.climb ? +route.climb : undefined, sink: isFinite(route.sink) && route.sink ? +route.sink : undefined,
      wps: route.wps.map(function (w, i) { return { name: w.name, id: w.id || undefined, kind: w.kind || undefined, lon: +w.lon.toFixed(6), lat: +w.lat.toFixed(6), elev_m: (w.elev_m === null || w.elev_m === undefined) ? undefined : Math.round(w.elev_m),
        alt_ft: i < last && okAlt(w.alt_ft) ? Math.round(+w.alt_ft) : undefined }; }) }, null, 1);
  }

  /* ---------- Einlesen ---------- */
  function tag(block, name) { var m = block.match(new RegExp('<' + name + '(?:\\s[^>]*)?>([\\s\\S]*?)</' + name + '>', 'i')); return m ? unesc(m[1]).trim() : ''; }
  function okPoint(lat, lon) { return isFinite(lat) && isFinite(lon) && Math.abs(lat) <= 90 && Math.abs(lon) <= 180; }
  function parse(text, filename) {
    var s = String(text || '').replace(/^\uFEFF/, ''), wps = [], name = '', m, re;
    if (!s.trim()) throw new Error('Die Datei ist leer.');
    if (/^\s*\{/.test(s)) {
      var j; try { j = JSON.parse(s); } catch (e) { throw new Error('Die JSON-Datei ist nicht lesbar.'); }
      var list = j.wps || (j.route && j.route.wps);
      if (!Array.isArray(list)) throw new Error('In der JSON-Datei steht keine Route.');
      list.forEach(function (w) {
        if (!w || !okPoint(+w.lat, +w.lon)) return;
        var p = { name: String(w.name || w.id || 'Punkt'), id: w.id || undefined, kind: w.kind || undefined, lon: +w.lon, lat: +w.lat, elev_m: isFinite(w.elev_m) ? +w.elev_m : null };
        if (okAlt(w.alt_ft)) p.alt_ft = Math.round(+w.alt_ft);
        wps.push(p);
      });
      return done({ name: j.name || '', wps: wps, tas: j.tas, burn: j.burn, alt_ft: j.alt_ft, climb: j.climb, sink: j.sink }, filename);
    }
    if (/<flight-plan[\s>]/i.test(s)) {
      var table = {};
      re = /<waypoint>([\s\S]*?)<\/waypoint>/gi;
      while ((m = re.exec(s))) {
        var id = tag(m[1], 'identifier'), lat = parseFloat(tag(m[1], 'lat')), lon = parseFloat(tag(m[1], 'lon'));
        if (id && okPoint(lat, lon)) table[id] = { id: id, lat: lat, lon: lon, type: tag(m[1], 'type'), comment: tag(m[1], 'comment'), elev: parseFloat(tag(m[1], 'elevation')) };
      }
      re = /<route-point>([\s\S]*?)<\/route-point>/gi;
      while ((m = re.exec(s))) {
        var w = table[tag(m[1], 'waypoint-identifier')];
        if (w) wps.push({ name: w.type === 'AIRPORT' ? w.id + (w.comment ? ' ' + w.comment : '') : (w.comment || w.id), id: w.type === 'AIRPORT' ? w.id : undefined, kind: w.type === 'AIRPORT' ? 'airport' : undefined, lon: w.lon, lat: w.lat, elev_m: isFinite(w.elev) ? w.elev : null });
      }
      if (!wps.length) Object.keys(table).forEach(function (k) { var w = table[k]; wps.push({ name: w.comment || w.id, id: w.type === 'AIRPORT' ? w.id : undefined, lon: w.lon, lat: w.lat, elev_m: null }); });
      name = tag(s, 'route-name');
      return done({ name: name, wps: wps }, filename);
    }
    if (/<gpx[\s>]/i.test(s)) {
      var grab = function (tagName) {
        var out = [], r = new RegExp('<' + tagName + '\\b([^>]*?)(?:/>|>([\\s\\S]*?)</' + tagName + '>)', 'gi'), q;
        while ((q = r.exec(s))) {
          var la = q[1].match(/\blat\s*=\s*["']([^"']+)["']/i), lo = q[1].match(/\blon\s*=\s*["']([^"']+)["']/i);
          if (!la || !lo || !okPoint(parseFloat(la[1]), parseFloat(lo[1]))) continue;
          var body = q[2] || '', nm = tag(body, 'name'), desc = tag(body, 'desc') || tag(body, 'cmt'), ele = parseFloat(tag(body, 'ele'));
          out.push({ name: /^[A-Z]{4}$/.test(nm) ? nm + (desc && desc !== nm ? ' ' + desc.replace(new RegExp('^' + nm + '\\s*'), '') : '') : (desc || nm || 'Punkt'),
            id: /^[A-Z]{4}$/.test(nm) ? nm : undefined, kind: /^[A-Z]{4}$/.test(nm) ? 'airport' : undefined, lon: parseFloat(lo[1]), lat: parseFloat(la[1]), elev_m: isFinite(ele) ? ele : null });
        }
        return out;
      };
      var rte = s.match(/<rte\b[\s\S]*?<\/rte>/i);
      wps = grab('rtept');
      if (!wps.length) wps = grab('wpt');
      if (!wps.length) { wps = grab('trkpt'); if (wps.length > 60) { var step = Math.ceil(wps.length / 40), thin = []; wps.forEach(function (p, i) { if (i % step === 0 || i === wps.length - 1) { p.name = 'Punkt ' + (thin.length + 1); thin.push(p); } }); wps = thin; } }
      name = rte ? tag(rte[0].replace(/<rtept[\s\S]*$/i, ''), 'name') : tag((s.match(/<metadata>[\s\S]*?<\/metadata>/i) || [''])[0], 'name');
      return done({ name: name, wps: wps }, filename);
    }
    if (/<kml[\s>]/i.test(s)) {
      re = /<Placemark\b[^>]*>([\s\S]*?)<\/Placemark>/gi;
      var line = null;
      while ((m = re.exec(s))) {
        var pm = m[1], pc = pm.match(/<Point\b[^>]*>[\s\S]*?<coordinates>([\s\S]*?)<\/coordinates>/i);
        if (pc) { var c = pc[1].trim().split(','); if (okPoint(+c[1], +c[0])) wps.push({ name: tag(pm, 'name') || 'Punkt', lon: +c[0], lat: +c[1], elev_m: null }); continue; }
        var lc = pm.match(/<LineString\b[^>]*>[\s\S]*?<coordinates>([\s\S]*?)<\/coordinates>/i);
        if (lc && !line) { line = lc[1].trim().split(/\s+/).map(function (t) { var c2 = t.split(','); return { lon: +c2[0], lat: +c2[1] }; }).filter(function (p) { return okPoint(p.lat, p.lon); }); name = name || tag(pm, 'name'); }
      }
      if (!wps.length && line) wps = line.map(function (p, i) { return { name: 'Punkt ' + (i + 1), lon: p.lon, lat: p.lat, elev_m: null }; });
      name = name || tag(s.replace(/<Placemark[\s\S]*$/i, ''), 'name');
      return done({ name: name, wps: wps }, filename);
    }
    throw new Error('Dieses Format kenne ich nicht. Unterstützt sind GPX, Garmin FPL, KML und das eigene JSON.');
  }
  function done(route, filename) {
    if (!route.wps.length) throw new Error('In der Datei stehen keine Wegpunkte.');
    route.wps.forEach(function (w) {
      var id = (w.name.match(/^([A-Z]{4})\b/) || [])[1];
      if (!w.id && id && w.kind === 'airport') w.id = id;
    });
    if (!route.name && filename) route.name = String(filename).replace(/\.[^.]+$/, '').replace(/^AlpiNav-/, '').replace(/[-_]+/g, ' ');
    return route;
  }

  var FORMATS = [
    { id: 'fpl', label: 'Garmin FPL', hint: 'ForeFlight, Garmin Pilot, Garmin-Geräte', ext: 'fpl', mime: 'application/xml', make: fpl },
    { id: 'gpx', label: 'GPX', hint: 'ForeFlight, SkyDemon, Air Navigation und andere', ext: 'gpx', mime: 'application/gpx+xml', make: gpx },
    { id: 'kml', label: 'KML', hint: 'Google Earth, Kartenebene in ForeFlight', ext: 'kml', mime: 'application/vnd.google-earth.kml+xml', make: kml },
    { id: 'json', label: 'AlpiNav-Datei', hint: 'Sicherung, wieder einlesbar', ext: 'json', mime: 'application/json', make: json }
  ];

  return { FORMATS: FORMATS, fpl: fpl, gpx: gpx, kml: kml, json: json, routeString: routeString, listing: listing, foreflightUrl: foreflightUrl,
    parse: parse, fileName: fileName, idents: idents, icaoCoord: icaoCoord, defaultName: defaultName, legAlts: legAlts, cruiseFt: cruiseFt };
});
