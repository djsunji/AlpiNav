/* AlpiNav – VFR-Karte Schweiz in 3D. Kartenlogik und Oberfläche. */
(function () {
  'use strict';

  var DATA = window.ALPINAV_DATA;
  var G = window.AlpiGafor;
  var maplibregl = window.maplibregl;

  // Als Artefakt auf claude.ai sind fremde Kartendienste gesperrt: dann Relief mit mitgeliefertem Gelände, ohne swisstopo-Kacheln
  var ARTIFACT = window.ALPINAV_MODE === 'artifact';
  if (ARTIFACT) document.documentElement.classList.add('mode-artifact');
  var M2FT = 3.28084, KM2NM = 1 / 1.852;
  var REG = 'KlokanTech Noto Sans Regular', BOLD = 'KlokanTech Noto Sans Bold';
  // Umriss des Rechtecks der Landesvermessung (LV95 2'420'000–2'900'000 / 1'030'000–1'350'000) in Länge und Breite
  var SWISS_BOUNDS = [5.0135, 45.3555, 11.478, 48.2755];
  var CH_VIEW = [[5.96, 45.82], [10.49, 47.81]];
  var ATTR_SWISSTOPO = '© <a href="https://www.swisstopo.admin.ch/" target="_blank" rel="noopener">swisstopo</a>';
  var ATTR_BAZL = '© <a href="https://www.bazl.admin.ch/" target="_blank" rel="noopener">BAZL</a>';
  var COLOR = { O: G.CATS.O.color, D: G.CATS.D.color, M: G.CATS.M.color, X: G.CATS.X.color, route: '#b5179e', pass: '#6d3fd6', ink: '#0f1c2e' };

  function wmts(layer, ext) {
    return 'https://wmts.geo.admin.ch/1.0.0/' + layer + '/default/current/3857/{z}/{x}/{y}.' + ext;
  }
  var THUMB = '10/534/361';        // Kachel Thunersee/Interlaken als Vorschaubild
  var BASEMAPS = [
    { id: 'karte', label: 'Landeskarte', layer: 'ch.swisstopo.pixelkarte-farbe', ext: 'jpeg', maxzoom: 19, grad: 'linear-gradient(135deg,#e9efd9,#cfe0b8 55%,#bcd3e6)' },
    { id: 'luftbild', label: 'Luftbild', layer: 'ch.swisstopo.swissimage', ext: 'jpeg', maxzoom: 20, grad: 'linear-gradient(135deg,#31452c,#5b6f48 55%,#8a8f7a)' },
    { id: 'icao', label: 'ICAO-Karte', layer: 'ch.bazl.luftfahrtkarten-icao', ext: 'png', maxzoom: 12, attr: ATTR_BAZL, grad: 'linear-gradient(135deg,#f3ecc9,#d9e6c3 55%,#c3d6ee)' },
    { id: 'segelflug', label: 'Segelflugkarte', short: 'Segelflug', layer: 'ch.bazl.segelflugkarte', ext: 'png', maxzoom: 12, attr: ATTR_BAZL, grad: 'linear-gradient(135deg,#f6f1dc,#e4e9cf 55%,#d2def0)' },
    { id: 'gefahr', label: 'Gefahrenzonen', short: 'Gefahren', title: 'Sperr- und Gefahrenzonenkarte (VBS)', layer: 'ch.vbs.sperr-gefahrenzonenkarte', ext: 'png', maxzoom: 12, attr: '© VBS', grad: 'linear-gradient(135deg,#f1ead0,#dfe6c6 55%,#e9c6c6)' },
    { id: 'grau', label: 'Karte grau', layer: 'ch.swisstopo.pixelkarte-grau', ext: 'jpeg', maxzoom: 19, grad: 'linear-gradient(135deg,#f3f3f3,#d2d2d2)' },
    { id: 'relief', label: 'Relief', layer: null, grad: 'linear-gradient(135deg,#b7d3a8,#e6e2b5 45%,#c2a98a 75%,#ffffff)' }
  ];
  var OVERLAYS = [
    { id: 'ctr', label: 'Kontrollzonen', hint: 'CTR', layer: 'ch.bazl.luftraeume-kontrollzonen', maxzoom: 18 },
    { id: 'tma', label: 'Nahkontrollbezirke', hint: 'TMA', layer: 'ch.bazl.luftraeume-nahkontrollbezirke', maxzoom: 18 },
    { id: 'cta', label: 'Kontrollbezirke', hint: 'CTA', layer: 'ch.bazl.luftraeume-kontrollbezirke', maxzoom: 18 },
    { id: 'fiz', label: 'Fluginformationszonen', hint: 'FIZ', layer: 'ch.bazl.luftraeume-fluginformationszonen', maxzoom: 18 },
    { id: 'glp', label: 'Gebirgslandeplätze', hint: 'BAZL', layer: 'ch.bazl.gebirgslandeplaetze', maxzoom: 18 },
    { id: 'heli', label: 'Flugplätze und Heliports', hint: 'BAZL', layer: 'ch.bazl.flugplaetze-heliports', maxzoom: 18 }
  ];
  var POI_TOGGLES = [
    { id: 'airports', label: 'Flugplätze', icon: 'ap-major', layers: ['airports'], only: 'luft' },
    { id: 'peaks', label: 'Berggipfel', icon: 'peak', layers: ['peaks'] },
    { id: 'passes', label: 'Pässe', icon: 'pass', layers: ['passes'] },
    { id: 'places', label: 'Orte', icon: 'place-1', layers: ['places', 'places-major'] },
    { id: 'gafor', label: 'GAFOR-Routen', swatch: COLOR.route, layers: ['route-shadow', 'route-casing-gafor', 'route-line-gafor', 'route-shield-gafor'], only: 'luft' },
    { id: 'passroutes', label: 'Passrouten (inoffiziell)', swatch: COLOR.pass, dashed: true, layers: ['route-casing-pass', 'route-line-pass', 'route-shield-pass'], only: 'luft' }
  ];
  var AIRPORT_CLASS = { intl: 'Landesflughafen', regional: 'Regionalflugplatz', mil: 'Militärflugplatz', field: 'Flugfeld' };

  /* ---------- kleine Helfer (aus lib.js) ---------- */
  var L = window.AlpiLib;
  var $ = L.$, el = L.el, svgEl = L.svgEl, clear = L.clear, clamp = L.clamp, pad2 = L.pad2, int = L.int, debounce = L.debounce;
  var hav = L.hav, norm = L.norm, b64ToBuffer = L.b64ToBuffer, toLV95 = L.toLV95, inSwitzerlandBox = L.inSwitzerlandBox, coordText = L.coordText;
  var store = L.store;

  var saved = store.get('settings', {}) || {};
  var settings = {
    basemap: saved.basemap || 'karte',
    overlays: saved.overlays || {},
    ovOpacity: typeof saved.ovOpacity === 'number' ? saved.ovOpacity : 0.75,
    show: Object.assign({ airports: true, peaks: true, passes: true, places: true, gafor: true, passroutes: true }, saved.show || {}),
    exag: typeof saved.exag === 'number' ? saved.exag : 1.3,
    unit: saved.unit === 'ft' ? 'ft' : 'm',
    panel: saved.panel !== false,
    tab: saved.tab || 'gafor',
    gaforAuto: saved.gaforAuto !== false,
    routes3d: saved.routes3d !== false,
    veil: saved.veil !== false,
    cam: saved.cam === 'normal' || saved.cam === 'schnell' ? saved.cam : 'ruhig',
    // 'schieben' (Vorgabe): linke Taste verschiebt, rechte dreht und neigt; 'drehen' umgekehrt. Bis zum 7.12.2026 war 'drehen' die Vorgabe
    // und steht darum in vielen Browsern gespeichert: es gilt nur noch, wenn es seither gewählt wurde (mouseV 2).
    mouse: saved.mouseV === 2 && saved.mouse === 'drehen' ? 'drehen' : 'schieben',
    mouseV: 2
  };
  if (!BASEMAPS.some(function (b) { return b.id === settings.basemap; })) settings.basemap = 'karte';
  var basemapWanted = null;      // gespeicherte Grundkarte, solange wegen fehlender swisstopo-Verbindung das Relief gezeigt wird
  function saveSettings() {
    var out = settings;
    if (basemapWanted) { out = {}; Object.keys(settings).forEach(function (k) { out[k] = settings[k]; }); out.basemap = basemapWanted; }
    store.set('settings', out);
  }

  /* ---------- Unterwegs in der Luft oder zu Fuss ----------
   * Die Startseite fragt, wie man unterwegs ist. In der Luft zeigt die App GAFOR- und Passrouten, Lufträume, Flugplätze, Flugwetter,
   * Routenplaner, Flugmodus und Flugschulen, zu Fuss Wanderwege, Klettersteige und Hütten. Gipfel, Pässe, Orte, Wetter, Webcams und
   * die eigene Position gehören beiden. Jede Ebene der Karte gehört über ihren Namen zu einem Modus oder zu beiden: was ein Teil der
   * App mit setLayoutProperty(…, 'visibility') will, bleibt sein Wunsch (wish), sichtbar ist die Ebene nur im passenden Modus. So muss
   * kein Teil der App den Modus selber kennen, nur Teile mit eigenen Zeichen neben der Karte (Lufträume in 3D) hören auf «mode». */
  var MODES = { luft: 'In der Luft', fuss: 'Zu Fuss' };
  var modeSaved = store.get('mode', {}) || {};
  // Wer einen Link zu einem Live-Standort öffnet (share.js) und noch keinen Modus gewählt hat, ist zu Fuss unterwegs
  var liveLink = /^#live=/.test(window.location.hash || '');
  try { liveLink = liveLink || !!window.sessionStorage.getItem('alpinav.live'); } catch (e) { /* ohne Speicher */ }
  settings.mode = modeSaved.mode === 'fuss' || (liveLink && !modeSaved.mode) ? 'fuss' : 'luft';
  var ONLY = { luft: /^(route-|airports$|ov-|wx-ap$|turb|plan-|airspace-|ap3d-)/, fuss: /^(trails-|ferrata-|hike-|huts-)/ };
  var TAB_MODE = { gafor: 'luft', plan: 'luft', flug: 'luft', schulen: 'luft', wandern: 'fuss' };          // die übrigen Reiter gehören beiden
  var AIR_BASEMAPS = ['icao', 'segelflug', 'gefahr'];
  function modeOk(only) { return !only || only === settings.mode; }
  function layerOk(id) { return !(settings.mode === 'fuss' ? ONLY.luft : ONLY.fuss).test(id); }
  function tabOk(id) { return modeOk(TAB_MODE[id]); }
  function defaultTab() { return settings.mode === 'fuss' ? 'wandern' : 'gafor'; }
  function saveMode(ask) {
    modeSaved = { mode: settings.mode, ask: ask === undefined ? modeSaved.ask !== false : !!ask };
    store.set('mode', modeSaved);
  }

  var gsaved = store.get('gafor', {}) || {};
  var gafor = {
    cats: gsaved.cats && typeof gsaved.cats === 'object' ? gsaved.cats : {},
    validFrom: typeof gsaved.validFrom === 'number' ? gsaved.validFrom : null,
    enteredAt: gsaved.enteredAt || null,
    source: gsaved.source || null,
    note: gsaved.note || ''
  };
  var period = clamp(gsaved.period | 0, 0, 2), periodManual = false;
  function saveGafor() { store.set('gafor', { cats: gafor.cats, validFrom: gafor.validFrom, enteredAt: gafor.enteredAt, source: gafor.source, note: gafor.note, period: period }); }
  function hasGafor() { return Object.keys(gafor.cats).some(function (id) { var c = gafor.cats[id]; return c && (c[0] || c[1] || c[2]); }); }
  function statusOf(id) { var c = gafor.cats[id]; return (c && c[period]) || ''; }

  /* ---------- Routenlinien glätten ----------
   * Die Linien der Routen sind Tallinien aus dem Höhenmodell, Stück für Stück von Wegpunkt zu Wegpunkt gesucht: an den Wegpunkten
   * knicken sie, dazwischen bleiben kleine Zacken, und manche laufen als Sackgasse zu einem Ort und denselben Weg zurück.
   * Beim Start wird jede Route einmal geglättet: Bögen statt Knicke, keine Sackgassen. Das Geländeprofil wandert mit, die Punkte der
   * Wegpunkte rücken auf die Linie. Karte, Bänder in 3D, Höhenprofil und Flug brauchen alle diese eine Linie. */
  function smoothRoute(r) {
    if (!r || r.smooth || !r.parts || !r.parts.length) return;
    var all = [], cuts = [];
    r.parts.forEach(function (p) { p.c.forEach(function (c, i) { if (!(i === 0 && all.length)) all.push(c); }); cuts.push(all.length - 1); });
    if (all.length < 3) return;
    var len0 = L.lineOf(all).len, res = L.smoothLine(all, { keep: cuts.slice(0, -1) });
    if (res.pts.length < 2) return;
    var line = L.lineOf(res.pts), from = 0, parts = [];
    r.parts.forEach(function (p, k) {          // dieselben Teilstücke (Spuren) wie vorher, an den neuen Punkten geteilt
      var to = k < r.parts.length - 1 ? Math.min(res.at[k], res.pts.length - 1) : res.pts.length - 1;
      if (to > from) { parts.push({ lane: p.lane || 0, c: res.pts.slice(from, to + 1) }); from = to; }
    });
    if (!parts.length) return;
    if (from < res.pts.length - 1) parts[parts.length - 1].c = parts[parts.length - 1].c.concat(res.pts.slice(from + 1));
    // Geländeprofil: jeder Wert gehört zu einem Ort auf der alten Linie; auf die neue umlegen
    if (r.prof && r.prof.length > 1 && len0 > 0 && line.len > 0) {
      var n = r.prof.length, prof = [], seg = 0;
      for (var j = 0; j < n; j++) {
        var d = line.len * j / (n - 1);
        while (seg < line.cum.length - 2 && line.cum[seg + 1] < d) seg++;
        var span = line.cum[seg + 1] - line.cum[seg], t = span > 0 ? clamp((d - line.cum[seg]) / span, 0, 1) : 0;
        var f = clamp((res.along[seg] + (res.along[seg + 1] - res.along[seg]) * t) / len0, 0, 1) * (n - 1), i0 = Math.min(n - 2, Math.floor(f));
        prof.push(Math.round(r.prof[i0] + (r.prof[i0 + 1] - r.prof[i0]) * (f - i0)));
      }
      r.prof = prof;
    }
    r.parts = parts;
    r.len_km = Math.round(line.len * 10) / 10;
    var mid = L.lineAt(line, line.len / 2).p;
    r.mid = [Math.round(mid[0] * 1e5) / 1e5, Math.round(mid[1] * 1e5) / 1e5];
    // Wegpunkte: wo die Linie nah vorbeiführt, sitzt der Punkt auf ihr; ein Ort abseits (entfernte Sackgasse) bleibt, wo er ist
    r.wpsAt = (r.wps || []).map(function (w) {
      var q = L.nearestOnLine(line, w);
      return { name: w[2], frac: q && line.len ? q.at / line.len : 0, off: q ? q.km : 0, show: q && q.km < 0.6 ? [Math.round(q.p[0] * 1e5) / 1e5, Math.round(q.p[1] * 1e5) / 1e5] : [w[0], w[1]] };
    });
    r.smooth = true;
  }
  DATA.routes.forEach(smoothRoute);

  var routeById = {};
  DATA.routes.forEach(function (r) { routeById[r.id] = r; });
  var groupOf = {};
  DATA.groups.forEach(function (g) { g.routes.forEach(function (id) { groupOf[id] = g; }); });

  var map = null, dem = null, swisstopoOk = true;
  var selectedRoute = null, popup = null, searchMarker = null, profileMarker = null;

  /* ---------- Höhenangaben ---------- */
  function elevLabel(m) { return settings.unit === 'ft' ? Math.round(m * M2FT) + ' ft' : Math.round(m) + ' m'; }
  function elevBoth(m) {
    var a = int(m) + ' m', b = int(m * M2FT) + ' ft';
    return settings.unit === 'ft' ? b + ' (' + a + ')' : a + ' (' + b + ')';
  }
  function ftBoth(ft) { return int(ft) + ' ft (' + int(ft / M2FT) + ' m)'; }

  /* ---------- Erreichbarkeit der Dienste prüfen ---------- */
  function probe(url, ms) {
    return new Promise(function (resolve) {
      var done = false, ctl = window.AbortController ? new AbortController() : null;
      var finish = function (v) { if (!done) { done = true; clearTimeout(timer); resolve(v); } };
      var timer = setTimeout(function () { if (ctl) { try { ctl.abort(); } catch (e) { /* egal */ } } finish(false); }, ms);
      try {
        fetch(url, { mode: 'cors', credentials: 'omit', signal: ctl ? ctl.signal : undefined })
          .then(function (r) { finish(!!r.ok); }, function () { finish(false); });
      } catch (e) { finish(false); }
    });
  }

  var DEMS = [
    { id: 'mapterhorn', name: 'Mapterhorn, in der Schweiz aus swissALTI3D (swisstopo)',
      link: ['https://mapterhorn.com/attribution', 'Mapterhorn'], note: ', in der Schweiz aus swissALTI3D',
      probe: 'https://tiles.mapterhorn.com/7/66/45.webp',
      spec: { type: 'raster-dem', tiles: ['https://tiles.mapterhorn.com/{z}/{x}/{y}.webp'], encoding: 'terrarium', tileSize: 512, maxzoom: 13,
        attribution: 'Gelände: <a href="https://mapterhorn.com/attribution" target="_blank" rel="noopener">© Mapterhorn</a>' } },
    { id: 'aws', name: 'Terrain Tiles (Mapzen, AWS Open Data)',
      link: ['https://github.com/tilezen/joerd/blob/master/docs/attribution.md', 'Mapzen Terrain Tiles'], note: ' (AWS Open Data)',
      probe: 'https://s3.amazonaws.com/elevation-tiles-prod/terrarium/7/66/45.png',
      spec: { type: 'raster-dem', tiles: ['https://s3.amazonaws.com/elevation-tiles-prod/terrarium/{z}/{x}/{y}.png'], encoding: 'terrarium', tileSize: 256, maxzoom: 13,
        attribution: 'Gelände: <a href="https://github.com/tilezen/joerd/blob/master/docs/attribution.md" target="_blank" rel="noopener">Mapzen Terrain Tiles</a>' } }
  ];
  var OWN_DEM = window.ALPINAV_DEM && window.ALPINAV_DEM.ranges ? window.ALPINAV_DEM : null;
  if (OWN_DEM) {
    DEMS.push({ id: 'eigen', name: 'mitgeliefertes Gelände aus Terrain Tiles (Mapzen, AWS Open Data), rund 50 m je Bildpunkt', embedded: true,
      link: ['https://github.com/tilezen/joerd/blob/master/docs/attribution.md', 'Mapzen Terrain Tiles'], note: ' (AWS Open Data), mit der App mitgeliefert',
      spec: { type: 'raster-dem', tiles: ['alpinav-dem://{z}/{x}/{y}'], encoding: 'terrarium', tileSize: OWN_DEM.tileSize || 512,
        minzoom: OWN_DEM.minzoom, maxzoom: OWN_DEM.maxzoom, bounds: OWN_DEM.bounds,
        attribution: 'Gelände: <a href="https://github.com/tilezen/joerd/blob/master/docs/attribution.md" target="_blank" rel="noopener">Mapzen Terrain Tiles</a>' } });
  }
  function pickDem() {
    if (ARTIFACT) return Promise.resolve(DEMS.filter(function (d) { return d.embedded; })[0] || null);
    var online = DEMS.filter(function (d) { return !d.embedded; });
    var probes = online.map(function (d) { return probe(d.probe, 8000); });
    var i = 0;
    var next = function () {
      if (i >= online.length) return Promise.resolve(DEMS.filter(function (d) { return d.embedded; })[0] || null);
      return probes[i].then(function (ok) { if (ok) return online[i]; i++; return next(); });
    };
    return next();
  }

  /* ---------- Kartenstil ---------- */
  function rasterSource(def) {
    // JPEG-Kacheln sind ausserhalb der Daten weiss: sie laufen über das Zuschneide-Protokoll aus tiles.js
    var clipped = def.ext === 'jpeg' && window.AlpiTiles && window.AlpiTiles.usable();
    return { type: 'raster', tiles: [clipped ? window.AlpiTiles.url(def.layer, def.ext) : wmts(def.layer, def.ext || 'png')], tileSize: 256, bounds: SWISS_BOUNDS, maxzoom: def.maxzoom,
      attribution: def.attr || (def.layer.indexOf('ch.bazl') === 0 ? ATTR_BAZL : ATTR_SWISSTOPO) };
  }
  /* ---------- Ausland: ab der Landesgrenze liegt ein fast schwarzer Schleier über der Karte, die Grenze selbst ist eine helle Linie ---------- */
  var BORDER = (function () {      // Ringe [[Länge, Breite], ...]: zuerst die Schweiz, dann die Enklaven im Landesinnern
    var B = window.ALPINAV_BORDER;
    if (!B || !Array.isArray(B.rings) || !B.rings.length || !(B.scale > 0)) return null;
    var rings = B.rings.map(function (r) {
      var x = 0, y = 0, out = [];
      for (var i = 0; i + 1 < r.length; i += 2) { x += r[i]; y += r[i + 1]; out.push([x / B.scale, y / B.scale]); }
      if (out.length) out.push(out[0]);
      return out;
    }).filter(function (r) { return r.length > 3; });
    return rings.length ? rings : null;
  })();
  var veilDim = false;             // im Flugmodus zählt das Gelände, der Schleier tritt zurück
  function veilData() {
    var world = [[-40, 20], [70, 20], [70, 70], [-40, 70], [-40, 20]];
    return fc([{ type: 'Feature', geometry: { type: 'Polygon', coordinates: [world, BORDER[0]] }, properties: {} }].concat(BORDER.slice(1).map(function (r) {
      return { type: 'Feature', geometry: { type: 'Polygon', coordinates: [r] }, properties: {} };
    })));
  }
  /* Das Ausland ist stark abgedunkelt: die Schweiz steht hell davor. Nah an der Grenze bleibt die Karte dahinter noch lesbar. */
  var VEIL_COLOR = '#070c12', VEIL_EDGE = '#f4f7fa';
  function veilOpacity() {
    var k = veilDim ? 0.45 : 1;
    return ['interpolate', ['linear'], ['zoom'], 6, 0.86 * k, 9, 0.82 * k, 12, 0.74 * k, 15, 0.64 * k];
  }
  function setVeil(on) {
    settings.veil = !!on; saveSettings();
    var box = $('veil'); if (box) box.checked = settings.veil;
    if (map) ['veil', 'veil-edge'].forEach(function (l) { if (map.getLayer(l)) map.setLayoutProperty(l, 'visibility', settings.veil ? 'visible' : 'none'); });
    L.emit('veil', settings.veil);
  }

  function buildStyle() {
    var sources = {}, layers = [];
    layers.push({ id: 'bg', type: 'background', paint: { 'background-color': '#dbe4ec' } });
    if (dem) {
      sources.dem = dem.spec;
      sources['dem-shade'] = JSON.parse(JSON.stringify(dem.spec));
      layers.push({ id: 'relief-color', type: 'color-relief', source: 'dem-shade', paint: {
        'color-relief-opacity': 1,
        'color-relief-color': ['interpolate', ['linear'], ['elevation'],
          150, '#a9c99b', 400, '#bfd7a6', 700, '#d6e0ae', 1100, '#e7e1b3', 1600, '#dccb9f', 2100, '#c9b08f',
          2600, '#bca896', 3000, '#c9c4c0', 3400, '#e9e9ec', 4200, '#ffffff']
      } });
      layers.push({ id: 'relief-shade', type: 'hillshade', source: 'dem-shade', paint: {
        'hillshade-exaggeration': 0.5, 'hillshade-illumination-direction': 315,
        'hillshade-shadow-color': '#39485a', 'hillshade-highlight-color': '#ffffff', 'hillshade-accent-color': '#5d6b78'
      } });
    }
    if (DATA.lakes && DATA.lakes.length) {
      sources.lakes = { type: 'geojson', data: lakeData(), tolerance: 0.2, attribution: 'Namen und Seen: ' + ATTR_SWISSTOPO };
      layers.push({ id: 'lakes', type: 'fill', source: 'lakes', paint: { 'fill-color': '#a6cbe7', 'fill-outline-color': '#6c9cc4' } });
    }
    BASEMAPS.forEach(function (b) {
      if (!b.layer || ARTIFACT) return;
      sources['bm-' + b.id] = rasterSource(b);
      layers.push({ id: 'bm-' + b.id, type: 'raster', source: 'bm-' + b.id,
        layout: { visibility: b.id === settings.basemap ? 'visible' : 'none' }, paint: { 'raster-fade-duration': 180 } });
    });
    if (BORDER) {       // über Relief und Grundkarte, unter den Luftfahrt-Ebenen, Routen und Markierungen
      var veilVis = settings.veil ? 'visible' : 'none';
      sources.veil = { type: 'geojson', data: veilData(), tolerance: 0.2 };
      sources['veil-edge'] = { type: 'geojson', tolerance: 0.2,
        data: fc(BORDER.map(function (r) { return { type: 'Feature', geometry: { type: 'LineString', coordinates: r }, properties: {} }; })) };
      layers.push({ id: 'veil', type: 'fill', source: 'veil', layout: { visibility: veilVis },
        paint: { 'fill-color': VEIL_COLOR, 'fill-opacity': veilOpacity(), 'fill-antialias': false } });
      layers.push({ id: 'veil-edge', type: 'line', source: 'veil-edge', layout: { visibility: veilVis, 'line-join': 'round', 'line-cap': 'round' },
        paint: { 'line-color': VEIL_EDGE, 'line-width': ['interpolate', ['linear'], ['zoom'], 6, 1, 10, 1.4, 14, 2],
          'line-opacity': ['interpolate', ['linear'], ['zoom'], 6, 0.7, 11, 0.6, 14, 0.35] } });
    }
    OVERLAYS.forEach(function (o) {
      if (ARTIFACT) return;
      sources['ov-' + o.id] = rasterSource(o);
      layers.push({ id: 'ov-' + o.id, type: 'raster', source: 'ov-' + o.id,
        layout: { visibility: settings.overlays[o.id] ? 'visible' : 'none' }, paint: { 'raster-opacity': settings.ovOpacity, 'raster-fade-duration': 180 } });
    });
    var style = { version: 8, name: 'AlpiNav', glyphs: 'alpinav-glyphs://{fontstack}/{range}', sources: sources, layers: layers,
      sky: { 'sky-color': '#6ea6dd', 'horizon-color': '#e4eef7', 'fog-color': '#e7edf2', 'sky-horizon-blend': 0.65,
        'horizon-fog-blend': 0.7, 'fog-ground-blend': 0.6, 'atmosphere-blend': 0 } };
    if (dem) style.terrain = { source: 'dem', exaggeration: settings.exag };
    layers.forEach(function (l) {          // Wunsch merken, Ebenen des anderen Modus aus (siehe maskMap)
      wish[l.id] = l.layout && l.layout.visibility === 'none' ? 'none' : 'visible';
      if (!layerOk(l.id)) l.layout = Object.assign({}, l.layout, { visibility: 'none' });
    });
    return style;
  }

  /* Vektordaten der Basiskarte von swisstopo: Wanderwege mit ihrer Kategorie, Pisten, Rollwege, Vorfelder und Gebäude mit Höhe.
   * Eine Quelle für alle Teile, die sie brauchen (Wanderwege zu Fuss, Flugplätze in 3D in der Luft); geladen wird erst, wenn eine
   * sichtbare Ebene sie braucht. Gezählt wird, ob Kacheln kommen: antwortet der Dienst gar nicht, fallen die Teile zurück. */
  var VT_ID = 'swisstopo-vt', vtState = { ok: false, errors: 0 };
  function swisstopoVt() {
    if (!map || ARTIFACT) return null;
    if (!map.getSource(VT_ID)) {
      map.addSource(VT_ID, { type: 'vector', minzoom: 0, maxzoom: 14, bounds: [5.8, 45.7, 10.6, 47.9],
        tiles: [0, 1, 2, 3, 4].map(function (i) { return 'https://vectortiles' + i + '.geo.admin.ch/tiles/ch.swisstopo.base.vt/v1.0.0/{z}/{x}/{y}.pbf'; }),
        attribution: '© <a href="https://www.swisstopo.admin.ch/" target="_blank" rel="noopener">swisstopo</a>' });
      map.on('sourcedata', function (e) { if (e && e.sourceId === VT_ID && e.tile && e.tile.state === 'loaded' && !vtState.ok) { vtState.ok = true; L.emit('swisstopo-vt', true); } });
      map.on('error', function (e) { if (e && e.sourceId === VT_ID && !vtState.ok && ++vtState.errors === 6) L.emit('swisstopo-vt', false); });
    }
    return VT_ID;
  }

  /* Die Karte zeigt eine Ebene nur, wenn ihr Teil der App sie will und der Modus sie zulässt */
  var wish = {}, setLayout = null;
  function maskMap() {
    setLayout = map.setLayoutProperty.bind(map);
    var addLayer = map.addLayer.bind(map);
    map.setLayoutProperty = function (id, name, value, opt) {
      if (name === 'visibility') { wish[id] = value === 'none' ? 'none' : 'visible'; if (!layerOk(id)) value = 'none'; }
      return setLayout(id, name, value, opt);
    };
    map.addLayer = function (layer, before) {
      if (layer && layer.id && layer.type !== 'custom') {
        wish[layer.id] = layer.layout && layer.layout.visibility === 'none' ? 'none' : 'visible';
        if (!layerOk(layer.id)) layer = Object.assign({}, layer, { layout: Object.assign({}, layer.layout, { visibility: 'none' }) });
      }
      return addLayer(layer, before);
    };
  }
  function applyModeLayers() {
    if (!map || !setLayout) return;
    map.getLayersOrder().forEach(function (id) {
      var l = map.getLayer(id); if (!l || l.type === 'custom') return;
      var cur = map.getLayoutProperty(id, 'visibility') === 'none' ? 'none' : 'visible';
      if (!(id in wish)) wish[id] = cur;
      var want = layerOk(id) ? wish[id] : 'none';
      if (want !== cur) setLayout(id, 'visibility', want);
    });
  }
  /* Bänder und Körper in 3D, die nur in die Luft gehören: die eigene Route und die Lufträume (GAFOR-Bänder siehe sync3d) */
  function applyMode3d() {
    var air = settings.mode === 'luft';
    if (R3 && R3.ready()) ['plan', 'airspace'].forEach(function (g) { R3.style(g, { visible: air }); });
    if (window.AlpiMesh3D && window.AlpiMesh3D.style) window.AlpiMesh3D.style('airspace', { visible: air });
  }
  function markModeTabs() {
    Array.prototype.forEach.call(document.querySelectorAll('.tabs [data-tab], #more-menu [data-go]'), function (b) {
      b.hidden = !tabOk(b.getAttribute('data-tab') || b.getAttribute('data-go'));
    });
  }
  function markModeChip() {
    var b = $('mode-btn'); if (!b) return;
    b.setAttribute('data-mode', settings.mode);
    var t = $('mode-btn-text'); if (t) t.textContent = MODES[settings.mode];
    b.title = MODES[settings.mode] + ': Modus wechseln';
  }
  function setMode(m, opts) {
    m = m === 'fuss' ? 'fuss' : 'luft';
    if (map && document.body.classList.contains('flying')) return;          // im Flugmodus bleibt alles, wie es ist
    var changed = m !== settings.mode;
    settings.mode = m; saveMode(opts && opts.ask);
    document.documentElement.setAttribute('data-mode', m);
    markModeTabs(); markModeChip();
    if (!map) return;          // die Karte übernimmt den Modus beim Laden
    if (changed) {
      closePopup();
      if (m === 'fuss') {
        if (selectedRoute) selectRoute(null);
        if (AIR_BASEMAPS.indexOf(settings.basemap) >= 0) { settings.airBasemap = settings.basemap; setBasemap('karte'); }
      } else if (settings.airBasemap) { var b = settings.airBasemap; delete settings.airBasemap; setBasemap(b); }
    }
    applyModeLayers(); sync3d(); applyMode3d();
    if (!tabOk(settings.tab)) setTab(defaultTab(), { keep: true });
    else if ($('panel-title')) $('panel-title').textContent = tabTitle(settings.tab);
    if (changed) L.emit('mode', m);
  }

  /* ---------- Startseite ----------
   * Erscheint beim Start (das Skript im Kopf der Seite zeigt sie schon vor dem ersten Bild, siehe data-start), solange man nicht
   * «Nicht mehr fragen» gewählt hat, und über den Knopf mit dem Modus jederzeit wieder. Die Karte lädt dahinter. */
  function startOpen() { return document.documentElement.getAttribute('data-start') === 'open'; }
  function showStart(on) {
    var page = $('start'); if (!page) return;
    var was = startOpen();
    if (on) {
      document.documentElement.setAttribute('data-start', 'open');
      Array.prototype.forEach.call(page.querySelectorAll('[data-pick]'), function (b) { b.setAttribute('aria-pressed', String(b.getAttribute('data-pick') === settings.mode)); });
      var skip = $('start-skip'); if (skip) skip.checked = modeSaved.ask === false;
      var mine = page.querySelector('[data-pick="' + settings.mode + '"]');
      setTimeout(function () { if (mine && startOpen()) mine.focus(); }, 30);
    } else {
      document.documentElement.removeAttribute('data-start');
      if (was) { var mb = $('mode-btn'); if (mb && document.activeElement && page.contains(document.activeElement)) mb.focus(); }
    }
  }
  function setupStart() {
    var page = $('start'); if (!page) return;
    Array.prototype.forEach.call(page.querySelectorAll('[data-pick]'), function (b) {
      b.addEventListener('click', function () {
        var skip = $('start-skip');
        setMode(b.getAttribute('data-pick'), { ask: !(skip && skip.checked) });
        showStart(false);
      });
    });
    page.addEventListener('keydown', function (ev) {
      if (ev.key === 'Escape') { ev.preventDefault(); ev.stopPropagation(); setMode(settings.mode); showStart(false); return; }
      if (ev.key !== 'Tab') return;          // der Fokus bleibt auf der Startseite
      var f = Array.prototype.filter.call(page.querySelectorAll('button, input, a[href]'), function (n) { return !n.disabled && n.offsetParent !== null; });
      if (!f.length) return;
      var i = f.indexOf(document.activeElement);
      if (ev.shiftKey && i <= 0) { ev.preventDefault(); f[f.length - 1].focus(); } else if (!ev.shiftKey && i === f.length - 1) { ev.preventDefault(); f[0].focus(); }
    });
    var mb = $('mode-btn'); if (mb) mb.addEventListener('click', function () { showStart(true); });
    document.documentElement.setAttribute('data-mode', settings.mode);
    markModeTabs(); markModeChip();
    if (startOpen()) showStart(true);
  }

  /* ---------- Symbole zeichnen ---------- */
  var ICON_URL = {};
  function drawIcon(w, h, draw) {
    var c = document.createElement('canvas'); c.width = w * 2; c.height = h * 2;
    var x = c.getContext('2d'); x.scale(2, 2); draw(x, w, h);
    return c;
  }
  function addIcon(name, canvas, opts) {
    var x = canvas.getContext('2d');
    map.addImage(name, x.getImageData(0, 0, canvas.width, canvas.height), Object.assign({ pixelRatio: 2 }, opts || {}));
    try { ICON_URL[name] = canvas.toDataURL('image/png'); } catch (e) { /* nur für die Legende */ }
  }
  function rounded(x, px, py, w, h, r) {
    x.beginPath(); x.moveTo(px + r, py); x.arcTo(px + w, py, px + w, py + h, r); x.arcTo(px + w, py + h, px, py + h, r);
    x.arcTo(px, py + h, px, py, r); x.arcTo(px, py, px + w, py, r); x.closePath();
  }
  function makeIcons() {
    addIcon('peak', drawIcon(20, 20, function (x) {
      x.beginPath(); x.moveTo(10, 3); x.lineTo(17.6, 16.6); x.lineTo(2.4, 16.6); x.closePath();
      x.lineJoin = 'round'; x.lineWidth = 3.2; x.strokeStyle = '#ffffff'; x.stroke();
      x.fillStyle = '#4b2e19'; x.fill();
    }));
    addIcon('pass', drawIcon(22, 22, function (x) {
      var arcs = function (col, lw) {
        x.lineWidth = lw; x.strokeStyle = col; x.lineCap = 'round';
        x.beginPath(); x.arc(1.5, 11, 8, -0.95, 0.95); x.stroke();
        x.beginPath(); x.arc(20.5, 11, 8, Math.PI - 0.95, Math.PI + 0.95); x.stroke();
      };
      arcs('#ffffff', 5.4); arcs('#1e3f66', 2.6);
    }));
    addIcon('place-1', drawIcon(14, 14, function (x) {
      x.beginPath(); x.arc(7, 7, 4.4, 0, 6.2832); x.fillStyle = '#ffffff'; x.fill(); x.lineWidth = 2; x.strokeStyle = '#111a27'; x.stroke();
      x.beginPath(); x.arc(7, 7, 1.5, 0, 6.2832); x.fillStyle = '#111a27'; x.fill();
    }));
    addIcon('place-2', drawIcon(10, 10, function (x) {
      x.beginPath(); x.arc(5, 5, 3, 0, 6.2832); x.fillStyle = '#ffffff'; x.fill(); x.lineWidth = 1.6; x.strokeStyle = '#111a27'; x.stroke();
    }));
    var airport = function (col, r, lw, bar) {
      return drawIcon(30, 30, function (x) {
        var shape = function (stroke, extra) {
          x.strokeStyle = stroke; x.fillStyle = stroke; x.lineCap = 'round';
          if (bar) { x.lineWidth = bar + extra; x.beginPath(); x.moveTo(15, 15 - r - 4); x.lineTo(15, 15 + r + 4); x.stroke(); }
          x.lineWidth = lw + extra; x.beginPath(); x.arc(15, 15, r, 0, 6.2832); x.stroke();
        };
        shape('#ffffff', 3);
        x.beginPath(); x.arc(15, 15, r, 0, 6.2832); x.fillStyle = '#ffffff'; x.fill();
        shape(col, 0);
      });
    };
    addIcon('ap-major', airport('#0b3d91', 7.6, 2.8, 4.2));
    addIcon('ap-field', airport('#0b3d91', 5.6, 2.2, 3));
    addIcon('ap-grass', airport('#0b3d91', 5.6, 2.2, 0));
    addIcon('ap-mil', airport('#8c1d40', 7, 2.6, 3.8));
  }
  /* Routenschilder: kleine weisse Kästchen wie auf der GAFOR-Karte. Links die Nummer der Route, daneben die Kategorie als farbiges Feld:
   * herausgezoomt nur die der gewählten Zeit, aus der Nähe alle drei Zeiten und die Referenzhöhe. Jedes Schild ist ein eigenes Bild,
   * sein Name beschreibt den Inhalt («rs|52|OMM|0|s»); die Karte fragt danach, sobald sie es braucht. */
  var SHIELD_FONT = '"Helvetica Neue", Arial, "Segoe UI", Roboto, "Noto Sans", system-ui, sans-serif', SHIELD_SCALE = 3;
  function shieldName(r, size) {          // size: 't' winzig (nur die Nummer), 's' klein (Nummer und Kategorie), 'l' gross (alle drei Zeiten und die Referenzhöhe)
    if (r.kind !== 'gafor') return 'rs|' + r.id + '|p|0|' + size;
    var c = gafor.cats[r.id] || [];
    return 'rs|' + r.id + '|' + [0, 1, 2].map(function (i) { return /^[ODMX]$/.test(c[i] || '') ? c[i] : '-'; }).join('') + '|' + period + '|' + size;
  }
  function shieldTiny(r, isPass, cat) {      // ganz herausgezoomt: nur die Nummer, unten ein Strich in der Farbe der Kategorie
    var S = SHIELD_SCALE, M = 2, H = 14, c = document.createElement('canvas'), x = c.getContext('2d'), font = '700 9.5px ' + SHIELD_FONT;
    x.font = font; var w = Math.ceil(x.measureText(r.id).width) + 7;
    c.width = (w + 2 * M) * S; c.height = (H + 2 * M) * S;
    x = c.getContext('2d'); x.scale(S, S); x.translate(M, M);
    x.save(); x.shadowColor = 'rgba(10, 20, 35, .3)'; x.shadowBlur = 1.8 * S; x.shadowOffsetY = 0.5 * S; rounded(x, 0.5, 0.5, w - 1, H - 1, 3.5); x.fillStyle = '#ffffff'; x.fill(); x.restore();
    x.save(); rounded(x, 0.5, 0.5, w - 1, H - 1, 3.5); x.clip(); x.fillStyle = COLOR[cat] || (isPass ? COLOR.pass : COLOR.route); x.fillRect(0, H - 3.2, w, 3.2); x.restore();
    rounded(x, 0.5, 0.5, w - 1, H - 1, 3.5); x.lineWidth = 1; x.strokeStyle = 'rgba(15, 28, 46, .55)'; x.stroke();
    x.font = font; x.textBaseline = 'middle'; x.textAlign = 'center'; x.fillStyle = isPass ? COLOR.pass : COLOR.ink; x.fillText(r.id, w / 2, (H - 3) / 2 + 0.7);
    return x.getImageData(0, 0, c.width, c.height);
  }
  function shieldImage(name) {
    var p = String(name).split('|'), r = routeById[p[1]];
    if (!r || p.length !== 5) return null;
    var isPass = r.kind !== 'gafor', cats = isPass ? '---' : p[2], per = clamp(+p[3] || 0, 0, 2), large = p[4] === 'l', has = /[ODMX]/.test(cats);
    if (p[4] === 't') return shieldTiny(r, isPass, cats.charAt(per));
    var S = SHIELD_SCALE, M = 3, H = 18, c = document.createElement('canvas'), x = c.getContext('2d');
    var numFont = '700 11px ' + SHIELD_FONT, altFont = '600 9px ' + SHIELD_FONT, catFont = '800 8.5px ' + SHIELD_FONT;
    x.font = numFont; var numW = Math.ceil(x.measureText(r.id).width);
    var alt = large ? String(routeAltFt(r)) : '', altW = 0;
    if (alt) { x.font = altFont; altW = Math.ceil(x.measureText(alt).width) + 5; }
    var cells = has ? (large ? [0, 1, 2] : [per]) : [], BIG = 11, SMALL = 7.5, cellW = 0;
    cells.forEach(function (i, k) { cellW += (i === per ? BIG : SMALL) + (k ? 2 : 0); });
    var bar = has ? 0 : 3.5, w = Math.ceil(bar + 5 + numW + (cells.length ? 4 + cellW : 0) + altW + (cells.length && !altW ? 3.5 : 5));
    c.width = (w + 2 * M) * S; c.height = (H + 2 * M) * S;
    x = c.getContext('2d'); x.scale(S, S); x.translate(M, M);
    // Kästchen mit feinem Rand und Schlagschatten, damit es sich von jedem Kartenbild abhebt
    x.save(); x.shadowColor = 'rgba(10, 20, 35, .34)'; x.shadowBlur = 2.6 * S; x.shadowOffsetY = 0.7 * S;
    rounded(x, 0.5, 0.5, w - 1, H - 1, 4.5); x.fillStyle = '#ffffff'; x.fill(); x.restore();
    rounded(x, 0.5, 0.5, w - 1, H - 1, 4.5); x.lineWidth = 1; x.strokeStyle = 'rgba(15, 28, 46, .58)'; x.stroke();
    var ink = isPass ? COLOR.pass : COLOR.ink, cx = 5;
    if (bar) {        // ohne Kategorie: ein Farbstreifen in der Farbe der Linie
      x.save(); rounded(x, 0.5, 0.5, w - 1, H - 1, 4.5); x.clip(); x.fillStyle = isPass ? COLOR.pass : COLOR.route; x.fillRect(0, 0, bar + 0.5, H); x.restore();
      cx += bar;
    }
    x.textBaseline = 'middle'; x.textAlign = 'left';
    x.font = numFont; x.fillStyle = ink; x.fillText(r.id, cx, H / 2 + 0.6); cx += numW + 4;
    cells.forEach(function (i) {
      var k = cats.charAt(i), cur = i === per, size = cur ? BIG : SMALL, y = (H - size) / 2;
      rounded(x, cx, y, size, size, cur ? 2.4 : 1.8);
      x.fillStyle = COLOR[k] || '#c9d0d8'; x.globalAlpha = cur ? 1 : 0.78; x.fill(); x.globalAlpha = 1;
      if (cur && COLOR[k]) { x.font = catFont; x.textAlign = 'center'; x.fillStyle = k === 'D' || k === 'M' ? '#1b1f24' : '#ffffff'; x.fillText(k, cx + size / 2, H / 2 + 0.6); x.textAlign = 'left'; }
      cx += size + 2;
    });
    if (alt) { x.font = altFont; x.fillStyle = 'rgba(15, 28, 46, .66)'; x.fillText(alt, cx + (cells.length ? 2 : 0), H / 2 + 0.6); }
    return x.getImageData(0, 0, c.width, c.height);
  }
  function needShield(e) {
    var id = e && e.id;
    if (!map || typeof id !== 'string' || id.indexOf('rs|') !== 0 || map.hasImage(id)) return;
    try { var im = shieldImage(id); if (im) map.addImage(id, im, { pixelRatio: SHIELD_SCALE }); } catch (err) { /* ohne Schild bleibt die Linie */ }
  }
  var shieldSweep = 0;
  function sweepShields() {      // Schilder früherer Wetterlagen wegräumen, sobald die neuen gezeichnet sind
    clearTimeout(shieldSweep);
    shieldSweep = setTimeout(function () {
      if (!map || !map.listImages) return;
      var keep = {};
      DATA.routes.forEach(function (r) { ['t', 's', 'l'].forEach(function (k) { keep[shieldName(r, k)] = 1; }); });
      try { map.listImages().forEach(function (id) { if (id.indexOf('rs|') === 0 && !keep[id]) map.removeImage(id); }); } catch (e) { /* bleibt liegen */ }
    }, 6000);
  }

  /* ---------- Daten als GeoJSON ---------- */
  function fc(features) { return { type: 'FeatureCollection', features: features }; }
  function pt(lon, lat, props) { return { type: 'Feature', geometry: { type: 'Point', coordinates: [lon, lat] }, properties: props }; }
  function poiData(list, kind) {
    return fc(list.map(function (p, i) {
      var props = { kind: kind, idx: i, name: p.name, rank: p.rank || 2, foreign: p.foreign ? 1 : 0 };
      if (p.elev_m !== null && p.elev_m !== undefined) {
        props.elev_m = p.elev_m; props.em = Math.round(p.elev_m) + ' m'; props.ef = Math.round(p.elev_m * M2FT) + ' ft';
      } else { props.em = ''; props.ef = ''; }
      return pt(p.lon, p.lat, props);
    }));
  }
  function airportData() {
    var order = { intl: 0, regional: 1, mil: 2, field: 3 };
    return fc(DATA.airports.map(function (a, i) {
      var hdg = 0;
      if (a.rwy) hdg = (a.rwy.hdg !== null && a.rwy.hdg !== undefined) ? a.rwy.hdg : (parseInt(String(a.rwy.id).slice(0, 2), 10) * 10 || 0);
      var paved = a.rwy && /Asphalt|Beton/.test(a.rwy.surface || '') ? 1 : 0;
      return pt(a.lon, a.lat, { kind: 'airport', idx: i, icao: a.icao, name: a.name, cls: a.cls, major: a.cls === 'field' ? 0 : 1, paved: paved, sort: order[a.cls], hdg: hdg });
    }));
  }
  function routeLineData() {
    var feats = [];
    DATA.routes.forEach(function (r) {
      var st = r.kind === 'gafor' ? statusOf(r.id) : '';
      r.parts.forEach(function (p) {
        feats.push({ type: 'Feature', geometry: { type: 'LineString', coordinates: p.c }, properties: { id: r.id, kind: r.kind, lane: p.lane || 0, status: st } });
      });
    });
    return fc(feats);
  }
  function routeLabelData() {
    return fc(DATA.routes.map(function (r) {
      var st = r.kind === 'gafor' ? statusOf(r.id) : '';
      return pt(r.mid[0], r.mid[1], { id: r.id, kind: r.kind, status: st, label: st ? r.id + ' ' + st : r.id, imgT: shieldName(r, 't'), img: shieldName(r, 's'), imgL: shieldName(r, 'l') });
    }));
  }
  function lakeData() {
    return fc((DATA.lakes || []).map(function (l) {
      return { type: 'Feature', geometry: { type: 'Polygon', coordinates: [l.ring] }, properties: { name: l.name, area: l.area } };
    }));
  }
  function lakeLabelData() {
    return fc((DATA.lakes || []).map(function (l) { return pt(l.label[0], l.label[1], { name: l.name, area: l.area }); }));
  }
  // Seenamen nur dort, wo das Kartenbild selber keine Namen trägt
  function lakeLabelVis() { return (settings.basemap === 'relief' || settings.basemap === 'luftbild' || !swisstopoOk) ? 'visible' : 'none'; }
  function waypointData(r) {
    return fc(r ? r.wps.map(function (w, i) { var at = r.wpsAt && r.wpsAt[i] ? r.wpsAt[i].show : w; return pt(at[0], at[1], { name: w[2] }); }) : []);
  }

  /* ---------- Kartenebenen ---------- */
  function elevField() {
    return ['format', ['get', 'name'], {}, '\n', {}, ['get', settings.unit === 'ft' ? 'ef' : 'em'], { 'font-scale': 0.86 }];
  }
  function addDataLayers() {
    map.addSource('routes', { type: 'geojson', data: routeLineData(), tolerance: 0.25 });
    map.addSource('route-labels', { type: 'geojson', data: routeLabelData() });
    map.addSource('route-wps', { type: 'geojson', data: waypointData(null) });
    map.addSource('places', { type: 'geojson', data: poiData(DATA.places, 'place') });
    map.addSource('passes', { type: 'geojson', data: poiData(DATA.passes, 'pass') });
    map.addSource('peaks', { type: 'geojson', data: poiData(DATA.peaks, 'peak') });
    map.addSource('airports', { type: 'geojson', data: airportData() });

    var W = ['interpolate', ['linear'], ['zoom'], 5.5, 1.7, 7, 2.5, 9, 3.6, 12, 5.4, 15, 8];
    var WP = ['interpolate', ['linear'], ['zoom'], 6, 1.6, 9, 2.6, 12, 4.2, 15, 6];
    var WC = ['interpolate', ['linear'], ['zoom'], 5.5, 2.9, 7, 4, 9, 5.4, 12, 7.6, 15, 10.6];
    var WS = ['interpolate', ['linear'], ['zoom'], 5.5, 5, 7, 7, 9, 9.5, 12, 13, 15, 17];
    // Rand in einem dunkleren Ton der Linie statt in Dunkelblau: die Farbe der Kategorie bleibt klar, die Linie wirkt ruhiger
    var EDGE = ['match', ['get', 'status'], 'O', '#0e5a2a', 'D', '#8a6600', 'M', '#8c4300', 'X', '#7c0b18', '#6b0d5d'];
    var WCP = ['interpolate', ['linear'], ['zoom'], 6, 3.2, 9, 4.6, 12, 6.8, 15, 9];
    var WG = ['interpolate', ['linear'], ['zoom'], 6, 11, 9, 14, 12, 18, 15, 22];
    var OFF = ['interpolate', ['linear'], ['zoom'], 6, ['*', ['get', 'lane'], 5.2], 9, ['*', ['get', 'lane'], 7], 12, ['*', ['get', 'lane'], 9.2], 15, ['*', ['get', 'lane'], 12]];
    var vis = function (id) { return settings.show[id] ? 'visible' : 'none'; };
    var lineLayout = function (id) { return { 'line-join': 'round', 'line-cap': 'round', visibility: vis(id) }; };

    map.addLayer({ id: 'route-glow', type: 'line', source: 'routes', filter: ['==', ['get', 'id'], ''],
      layout: { 'line-join': 'round', 'line-cap': 'round' },
      paint: { 'line-color': '#ffffff', 'line-width': WG, 'line-opacity': 0.95, 'line-blur': 2, 'line-offset': OFF } });
    // weicher Schatten unter den Linien des amtlichen Netzes: hebt sie leicht vom Kartenbild ab
    map.addLayer({ id: 'route-shadow', type: 'line', source: 'routes', filter: ['==', ['get', 'kind'], 'gafor'], layout: lineLayout('gafor'),
      paint: { 'line-color': '#0a1320', 'line-width': WS, 'line-opacity': 0.2, 'line-blur': 3.5, 'line-offset': OFF, 'line-translate': [0, 1.5] } });
    map.addLayer({ id: 'route-casing-pass', type: 'line', source: 'routes', minzoom: PASS_FROM, filter: ['==', ['get', 'kind'], 'pass'], layout: lineLayout('passroutes'),
      paint: { 'line-color': '#ffffff', 'line-width': WCP, 'line-opacity': 0.92, 'line-offset': OFF } });
    map.addLayer({ id: 'route-casing-gafor', type: 'line', source: 'routes', filter: ['==', ['get', 'kind'], 'gafor'], layout: lineLayout('gafor'),
      paint: { 'line-color': EDGE, 'line-width': WC, 'line-opacity': 0.95, 'line-offset': OFF } });
    map.addLayer({ id: 'route-line-pass', type: 'line', source: 'routes', minzoom: PASS_FROM, filter: ['==', ['get', 'kind'], 'pass'],
      layout: { 'line-join': 'round', 'line-cap': 'butt', visibility: vis('passroutes') },
      paint: { 'line-color': COLOR.pass, 'line-width': WP, 'line-dasharray': [2.2, 1.3], 'line-offset': OFF } });
    map.addLayer({ id: 'route-line-gafor', type: 'line', source: 'routes', filter: ['==', ['get', 'kind'], 'gafor'], layout: lineLayout('gafor'),
      paint: { 'line-color': ['match', ['get', 'status'], 'O', COLOR.O, 'D', COLOR.D, 'M', COLOR.M, 'X', COLOR.X, COLOR.route], 'line-width': W, 'line-offset': OFF } });

    map.addLayer({ id: 'route-wps', type: 'circle', source: 'route-wps',
      paint: { 'circle-radius': ['interpolate', ['linear'], ['zoom'], 7, 3, 12, 5], 'circle-color': '#ffffff', 'circle-stroke-color': '#0d1727', 'circle-stroke-width': 1.8 } });

    // Seenamen: über den Routenlinien lesbar, aber mit dem kleinsten Vorrang aller Beschriftungen
    if (DATA.lakes && DATA.lakes.length) {
      map.addSource('lake-labels', { type: 'geojson', data: lakeLabelData() });
      map.addLayer({ id: 'lake-labels', type: 'symbol', source: 'lake-labels',
        filter: ['>=', ['get', 'area'], ['step', ['zoom'], 100, 7.6, 35, 8.6, 12, 9.6, 4, 10.6, 0]],
        layout: { visibility: lakeLabelVis(), 'text-field': ['get', 'name'], 'text-font': [REG],
          'text-size': ['case', ['>=', ['get', 'area'], 100], 12.6, ['>=', ['get', 'area'], 20], 11.8, 11],
          'text-letter-spacing': 0.06, 'text-max-width': 7, 'text-padding': 4, 'symbol-sort-key': ['-', 0, ['get', 'area']] },
        paint: { 'text-color': '#1d5a8c', 'text-halo-color': 'rgba(255,255,255,0.85)', 'text-halo-width': 1.4 } });
    }
    var halo = { 'text-halo-color': 'rgba(255,255,255,0.94)', 'text-halo-width': 1.7, 'text-halo-blur': 0.2 };
    var placeLayer = function (id, filter, major) {
      return { id: id, type: 'symbol', source: 'places', filter: filter,
        layout: {
          visibility: vis('places'),
          'icon-image': major ? 'place-1' : 'place-2',
          'text-field': ['get', 'name'],
          'text-font': [major ? BOLD : REG],
          'text-size': major ? ['interpolate', ['linear'], ['zoom'], 5.6, 11.6, 7.2, 13.5] : ['case', ['==', ['get', 'rank'], 2], 12.2, 11.6],
          'text-variable-anchor': ['top', 'bottom', 'left', 'right', 'top-left', 'top-right'], 'text-radial-offset': 0.6, 'text-justify': 'auto',
          'text-max-width': 8, 'symbol-sort-key': ['get', 'rank'], 'text-padding': major ? 2 : 3,
          'icon-allow-overlap': !!major, 'icon-ignore-placement': !!major
        },
        paint: Object.assign({ 'text-color': '#111a27' }, halo) };
    };
    map.addLayer(placeLayer('places', ['all', ['>', ['get', 'rank'], 1], ['<=', ['get', 'rank'], ['step', ['zoom'], 1, 8, 2, 10, 3]]], false));
    map.addLayer({ id: 'route-wps-label', type: 'symbol', source: 'route-wps',
      layout: { 'text-field': ['get', 'name'], 'text-font': [REG], 'text-size': 11.5, 'text-variable-anchor': ['top', 'bottom', 'left', 'right'],
        'text-radial-offset': 0.7, 'text-justify': 'auto', 'text-padding': 2 },
      paint: Object.assign({ 'text-color': '#0d1727' }, halo) });
    map.addLayer({ id: 'passes', type: 'symbol', source: 'passes', minzoom: DETAIL_FROM,
      filter: ['<=', ['get', 'rank'], ['step', ['zoom'], 1, 9, 2]],
      layout: {
        visibility: vis('passes'),
        'icon-image': 'pass', 'icon-size': ['case', ['==', ['get', 'rank'], 1], 1, 0.85],
        'text-field': elevField(), 'text-font': [REG], 'text-size': ['case', ['==', ['get', 'rank'], 1], 12, 11.2],
        'text-anchor': 'top', 'text-offset': [0, 0.75], 'text-max-width': 9, 'text-line-height': 1.1,
        'symbol-sort-key': ['get', 'rank'], 'text-optional': true, 'text-padding': 3
      },
      paint: Object.assign({ 'text-color': '#173a63' }, halo) });
    map.addLayer({ id: 'peaks', type: 'symbol', source: 'peaks', minzoom: DETAIL_FROM,
      filter: ['<=', ['get', 'rank'], ['step', ['zoom'], 1, 9, 2]],
      layout: {
        visibility: vis('peaks'),
        'icon-image': 'peak', 'icon-size': ['case', ['==', ['get', 'rank'], 1], 1.05, 0.85],
        'text-field': elevField(), 'text-font': ['case', ['==', ['get', 'rank'], 1], ['literal', [BOLD]], ['literal', [REG]]],
        'text-size': ['case', ['==', ['get', 'rank'], 1], 12.4, 11.4],
        'text-anchor': 'top', 'text-offset': [0, 0.7], 'text-max-width': 9, 'text-line-height': 1.1,
        'symbol-sort-key': ['get', 'rank'], 'text-optional': true, 'text-padding': 3
      },
      paint: Object.assign({ 'text-color': '#3d2413' }, halo) });
    map.addLayer({ id: 'airports', type: 'symbol', source: 'airports', minzoom: DETAIL_FROM,
      filter: ['any', ['==', ['get', 'major'], 1], ['>=', ['zoom'], 7]],
      layout: {
        visibility: vis('airports'),
        'icon-image': ['case', ['==', ['get', 'cls'], 'mil'], 'ap-mil', ['==', ['get', 'major'], 1], 'ap-major', ['==', ['get', 'paved'], 1], 'ap-field', 'ap-grass'],
        'icon-size': ['interpolate', ['linear'], ['zoom'], 5.4, 0.5, 6.4, 0.62, 7.5, 0.8, 10, 1],
        'icon-rotate': ['get', 'hdg'], 'icon-rotation-alignment': 'map', 'icon-pitch-alignment': 'viewport',
        'icon-allow-overlap': true,
        'text-field': ['step', ['zoom'], ['case', ['==', ['get', 'major'], 1], ['get', 'icao'], ''], 8.6, ['get', 'icao'],
          10.5, ['format', ['get', 'icao'], {}, '\n', {}, ['get', 'name'], { 'font-scale': 0.88 }]],
        'text-font': [BOLD], 'text-size': 11.8, 'text-anchor': 'top', 'text-offset': [0, 1.05], 'text-max-width': 9, 'text-line-height': 1.1,
        'text-optional': true, 'symbol-sort-key': ['get', 'sort'], 'text-padding': 2
      },
      paint: Object.assign({ 'text-color': '#0b3d91' }, halo) });

    map.addLayer(placeLayer('places-major', ['==', ['get', 'rank'], 1], true));

    var shieldLayout = function (toggle) {
      return {
        visibility: vis(toggle),
        'icon-image': ['step', ['zoom'], ['get', 'imgT'], SHIELD_SMALL, ['get', 'img'], SHIELD_LARGE, ['get', 'imgL']],
        'icon-size': ['interpolate', ['linear'], ['zoom'], 5.4, 0.92, 6.4, 1, 6.6, 0.86, 7.6, 1, 12, 1.12],
        'icon-allow-overlap': true          // die Schilder stehen immer; Namen von Orten und Flugplätzen weichen ihnen aus
      };
    };
    map.addLayer({ id: 'route-shield-pass', type: 'symbol', source: 'route-labels', minzoom: 7.6, filter: ['==', ['get', 'kind'], 'pass'], layout: shieldLayout('passroutes') });
    map.addLayer({ id: 'route-shield-gafor', type: 'symbol', source: 'route-labels', minzoom: DETAIL_FROM, filter: ['==', ['get', 'kind'], 'gafor'], layout: shieldLayout('gafor') });
  }
  var SHIELD_SMALL = 6.5, SHIELD_LARGE = 8.7;          // ab diesen Zoomstufen zeigen die Schilder die Kategorie, dann alle drei Zeiten und die Referenzhöhe
  /* Übersicht ohne Kleinkram: unter DETAIL_FROM stehen nur die farbigen Routenlinien, die Wetterpunkte der Flugplätze und die grossen Orte.
   * Am Handy beginnt die Karte bei etwa 5,7, am grossen Bildschirm bei etwa 7,1: dort ist alles da. */
  var DETAIL_FROM = 6.3, PASS_FROM = 6.6;

  function refreshRouteStatus() {
    if (!map || !map.getSource('routes')) return;
    map.getSource('routes').setData(routeLineData());
    map.getSource('route-labels').setData(routeLabelData());
    sweepShields();
    sync3d();
  }

  /* ---------- Routen in 3D: Band auf der Höhe der Route, darunter ein Vorhang bis zum Boden ---------- */
  var R3 = window.AlpiRoute3D || null;
  /* Ebenen, die MapLibre auf das Gelände legt (Flächen, Linien, Rasterbilder), müssen alle vor der ersten anderen Ebene stehen. Nur dann
   * kommen sie in ein einziges Bild je Geländekachel, das von Bild zu Bild stehen bleibt. Eine Kreis-, Symbol- oder eigene Ebene dazwischen
   * teilt den Stapel, und jede Geländekachel wird in jedem Bild neu gezeichnet: die Karte ruckelt. Wer eine solche Ebene hinzufügt,
   * setzt sie darum vor die Ebene, die diese Funktion nennt. */
  var DRAPED = { background: 1, fill: 1, line: 1, raster: 1, hillshade: 1, 'color-relief': 1 };
  function drapeBefore() {
    var order = map && map.getLayersOrder ? map.getLayersOrder() : [];
    for (var i = 0; i < order.length; i++) { var l = map.getLayer(order[i]); if (l && !DRAPED[l.type]) return order[i]; }
    return undefined;
  }
  /* Zahl der Stapel, wie MapLibre sie bildet: 1 ist richtig */
  function drapeStacks() {
    var order = map && map.getLayersOrder ? map.getLayersOrder() : [], n = 0, prev = false;
    order.forEach(function (id) { var l = map.getLayer(id); if (!l) return; var d = !!DRAPED[l.type]; if (d && !prev) n++; prev = d; });
    return n;
  }
  function in3d() { return !!(R3 && R3.ready() && dem && settings.routes3d && settings.mode === 'luft'); }
  /* Höhe des Bands in Fuss: die amtliche Referenzhöhe, bei den inoffiziellen Passrouten der höchste Punkt, auf volle 100 ft gerundet */
  function routeAltFt(r) {
    return r.kind === 'gafor' ? r.ref_ft : Math.ceil(Math.max(r.max_m, r.top ? r.top.elev_m : 0) * M2FT / 100) * 100;
  }
  var geo3d = {};
  function route3dGeometry(r) {       // je Teilstück Punkte [Länge, Breite, Höhe, Boden], höchstens 600 m auseinander
    if (geo3d[r.id]) return geo3d[r.id];
    var alt = routeAltFt(r) / M2FT, prof = r.prof, n = prof.length, len = routeLine(r).len || 1, km = 0, parts = [];
    var ground = function (d) { var f = clamp(d / len, 0, 1) * (n - 1), i = Math.floor(f), t = f - i; return i >= n - 1 ? prof[n - 1] : prof[i] * (1 - t) + prof[i + 1] * t; };
    // Wo das Gelände an die Referenzhöhe heranreicht, bleibt das Band knapp darüber, damit es nicht im Boden verschwindet
    var point = function (c, d) { var g = ground(d); return [c[0], c[1], Math.max(alt, g + 45), g]; };
    r.parts.forEach(function (p) {
      var pts = [];
      p.c.forEach(function (c, i) {
        if (i > 0) {
          var a = p.c[i - 1], d = hav(a, c), steps = Math.ceil(d / 0.6);
          for (var s = 1; s < steps; s++) pts.push(point([a[0] + (c[0] - a[0]) * s / steps, a[1] + (c[1] - a[1]) * s / steps], km + d * s / steps));
          km += d;
        }
        pts.push(point(c, km));
      });
      parts.push({ pts: pts, lane: p.lane || 0 });
    });
    geo3d[r.id] = { parts: parts, point: point, len: len };
    return geo3d[r.id];
  }
  function route3dPaths(r, selected) {
    var isG = r.kind === 'gafor', st = isG ? statusOf(r.id) : '', geo = route3dGeometry(r), out = [];
    var base = { id: r.id, color: isG ? (COLOR[st] || COLOR.route) : COLOR.pass, width: isG ? 1.9 : 1.4, casing: isG ? 1.05 : 1.1, light: isG ? 'shade' : true, dash: isG ? null : [15, 0.63], curtain: [0.2, 0.03] };
    if (selected) {
      // Stangen von den Wegpunkten am Boden hinauf zum Band
      waypointFractions(r).forEach(function (w) {
        var top = geo.point(pointAt(r, w.frac), w.frac * geo.len);
        out.push({ id: r.id, pts: [[top[0], top[1], top[3]], [top[0], top[1], top[2]]], color: '#ffffff', width: 0.75, casing: 0.7, pick: false });
      });
      base.width *= 1.3; base.casing = 2.3; base.light = true; base.ghost = 0.45; base.curtain = [0.34, 0.1];
    }
    geo.parts.forEach(function (g) { out.push(Object.assign({ pts: g.pts, lane: g.lane }, base)); });
    return out;
  }
  function sync3d() {
    if (!R3 || !R3.ready()) return;
    var on = in3d();
    R3.enable(!!dem);               // die Ebene selbst bleibt an: auch die eigene Position und die Lufträume zeichnen damit
    applyRouteOpacity();
    if (!on) { R3.set('gafor', []); R3.set('sel', []); return; }
    var paths = [];
    passHidden = !!map && map.getZoom() < PASS_FROM;
    DATA.routes.forEach(function (r) {
      if (r.kind !== 'gafor' && passHidden) return;          // in der Übersicht nur das amtliche Netz
      if (settings.show[r.kind === 'gafor' ? 'gafor' : 'passroutes']) paths = paths.concat(route3dPaths(r, false));
    });
    R3.set('gafor', paths);
    sync3dSelection();
  }
  var passHidden = false;
  function passZoom() { if (map && (map.getZoom() < PASS_FROM) !== passHidden) sync3d(); netZoom(); }
  /* Nahe am Boden (ab Zoomstufe 14.6, nicht im Flug) blenden die Bänder des ganzen Netzes aus: sie schweben dort nur ein paar hundert
   * Meter über dem Gelände, stehen weit neben ihrer Linie am Boden und verdecken Flugplatz und Gelände. Die Linie am Boden kommt dafür
   * wieder ganz, und die gewählte Route behält ihr Band. 1: Bänder ganz da, 0: weg. */
  var NET_FADE = [14.6, 15.4], netShown = -1;
  function netFade() {          // in Vierteln, damit beim Zoomen nicht jedes Bild die Linien neu einfärbt
    if (!map || document.body.classList.contains('flying')) return 1;
    return Math.round(clamp((NET_FADE[1] - map.getZoom()) / (NET_FADE[1] - NET_FADE[0]), 0, 1) * 4) / 4;
  }
  function netStyle() { var sel = selectedRoute && routeById[selectedRoute] && settings.show[routeById[selectedRoute].kind === 'gafor' ? 'gafor' : 'passroutes']; R3.style('gafor', { opacity: (sel ? 0.42 : 1) * netFade(), curtain: sel ? 0.45 : 1 }); }
  function netZoom() {
    var f = netFade();
    if (f === netShown) return;
    netShown = f;
    if (in3d()) { applyRouteOpacity(); netStyle(); }
  }
  function sync3dSelection() {
    if (!in3d()) return;
    var r = selectedRoute ? routeById[selectedRoute] : null;
    if (r && !settings.show[r.kind === 'gafor' ? 'gafor' : 'passroutes']) r = null;
    R3.set('sel', r ? route3dPaths(r, true) : []);
    netStyle();
  }
  /* Linien am Boden: mit den Bändern in 3D bleiben sie als blasse Spur stehen. Die gewählte Route tritt hervor. */
  function applyRouteOpacity() {
    if (!map || !map.getLayer('route-glow')) return;
    var a = in3d() ? netFade() : 0, air = a > 0.5, isSel = ['==', ['get', 'id'], selectedRoute || ''];
    var mix = function (flat, high) { return flat.map(function (v, i) { return Math.round((v + (high[i] - v) * a) * 100) / 100; }); };
    var line = mix([1, 0.4, 1], [0.8, 0.26, 0.5]), casing = mix([0.95, 0.28, 0.92], [0.6, 0.14, 0.34]);      // gewählt, übrige, ohne Auswahl: am Boden allein, mit den Bändern in 3D
    ['route-line-gafor', 'route-line-pass'].forEach(function (l) { map.setPaintProperty(l, 'line-opacity', selectedRoute ? ['case', isSel, line[0], line[1]] : line[2]); });
    ['route-casing-gafor', 'route-casing-pass'].forEach(function (l) { map.setPaintProperty(l, 'line-opacity', selectedRoute ? ['case', isSel, casing[0], casing[1]] : casing[2]); });
    if (map.getLayer('route-shadow')) map.setPaintProperty('route-shadow', 'line-opacity', selectedRoute ? ['case', isSel, 0, 0.07] : air ? 0.16 : 0.2);          // die gewählte Route trägt statt des Schattens ihren hellen Saum
    map.setPaintProperty('route-glow', 'line-opacity', air ? 0.6 : 0.95);
    ['route-shield-gafor', 'route-shield-pass'].forEach(function (l) { map.setPaintProperty(l, 'icon-opacity', selectedRoute ? ['case', isSel, 1, 0.62] : 1); });
  }

  /* ---------- Ansicht ---------- */
  function wide() { return window.innerWidth > 760; }
  function panelPadding() {       // der Kartenmittelpunkt liegt in der Mitte der sichtbaren Fläche neben dem Bedienfeld (oder der Leiste)
    if (!wide()) return { top: 0, right: 0, bottom: 0, left: 0 };
    var n = $(settings.panel ? 'panel' : 'rail');          // Lage ohne die Verschiebung beim Auf- und Zuklappen
    var right = n && n.offsetWidth ? n.offsetLeft + n.offsetWidth : settings.panel ? 466 : 84;
    return { top: 0, right: 0, bottom: 0, left: Math.round(right) };
  }
  /* Schärfe der Karte: mehr als zwei Bildpunkte je Punkt des Bildschirms sieht man kaum, sie kosten auf Handys mit sehr dichtem Bildschirm
   * (dreifach) aber mehr als das Doppelte an Rechenarbeit je Bild. undefined: die Karte folgt dem Bildschirm. */
  var MAX_RATIO = 2;
  function mapRatio() { return (window.devicePixelRatio || 1) > MAX_RATIO ? MAX_RATIO : undefined; }
  /* ---------- Kameraführung: jede Fahrt der Kamera läuft über diese Helfer, ruhig und mit weichem Anfahren und Abbremsen ---------- */
  var CAM_PACE = { ruhig: 1.5, normal: 1, schnell: 0.65 };          // Faktor auf die Dauer aller Fahrten
  var WHEEL = { ruhig: [1 / 640, 1 / 140], normal: [1 / 450, 1 / 100], schnell: [1 / 330, 1 / 80] };      // Zoom je Schritt am Mausrad und am Trackpad
  function easeInOut(t) { return t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2; }
  function calm() { return !!(window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches); }
  function camMs(ms) { return calm() ? 0 : Math.round(ms * (CAM_PACE[settings.cam] || CAM_PACE.ruhig)); }
  /* Dauer einer Fahrt zu einem Ort: wächst mit der Strecke (in Bildschirmbreiten) und mit dem Unterschied im Zoom */
  function travelMs(center, zoom) {
    var c = map.getCenter(), z = map.getZoom(), zt = (zoom === undefined || zoom === null) ? z : zoom;
    var kmPerScreen = 40075 * Math.cos(c.lat * Math.PI / 180) / Math.pow(2, Math.min(z, zt)) * (map.getContainer().clientWidth || 1000) / 512;
    var screens = center ? hav([c.lng, c.lat], center) / Math.max(1, kmPerScreen) : 0;
    return clamp(1100 + 700 * Math.min(4, screens) + 380 * Math.abs(zt - z), 1200, 3800);
  }
  function camOpts(o, ms) { return Object.assign({ duration: camMs(ms), easing: easeInOut, essential: true }, o); }
  var kam = {
    fly: function (o, ms) {          // ohne Dauer: nach Strecke bemessen
      var c = o.center ? (Array.isArray(o.center) ? o.center : [o.center.lng, o.center.lat]) : null;
      var opts = Object.assign({ curve: 1.2 }, camOpts(o, ms === undefined ? travelMs(c, o.zoom) : ms));
      map.flyTo(opts);
      if (c) glideTo(c, o.zoom, opts.duration);
    },
    ease: function (o, ms) { var opts = camOpts(o, ms === undefined ? 1100 : ms); map.easeTo(opts); if (o.center) glideTo(o.center, o.zoom, opts.duration); },
    fit: function (bounds, o, ms) {
      // wie fitBounds (Ansicht berechnen, dann fliegen), nur mit bekanntem Ziel: dessen Höhe kommt gleich mit (siehe glideTo)
      var opts = Object.assign({ curve: 1.2 }, camOpts(o, ms === undefined ? 1900 : ms)), cam = null;
      try { cam = map.cameraForBounds(bounds, opts); } catch (e) { cam = null; }
      if (!cam || !cam.center) { map.fitBounds(bounds, opts); return; }
      var go = Object.assign({}, cam, opts); delete go.padding;
      map.flyTo(go);
      glideTo(go.center, go.zoom, go.duration);
    },
    frame: function (pts, o, ms) { framePoints(pts, o, ms); }, framing: function () { return !!frameBusy && frameBusy === frameSeq; },
    ms: camMs, easing: easeInOut, pace: function () { return settings.cam; }
  };
  function applyPace() {
    if (!map) return;
    var w = WHEEL[settings.cam] || WHEEL.ruhig;
    try {
      map.scrollZoom.setWheelZoomRate(w[0]); map.scrollZoom.setZoomRate(w[1]);
      // Nachlauf beim Loslassen: weniger Schwung, damit die Karte nicht davonschiesst
      map.dragPan.enable({ linearity: 0.2, maxSpeed: settings.cam === 'schnell' ? 1400 : settings.cam === 'normal' ? 1100 : 850, deceleration: 2200 });
    } catch (e) { /* Vorgaben der Karte bleiben */ }
  }
  function setCamPace(p) {
    settings.cam = CAM_PACE[p] ? p : 'ruhig'; saveSettings(); applyPace();
    var seg = $('cam-seg');
    if (seg) Array.prototype.forEach.call(seg.querySelectorAll('button'), function (b) { b.setAttribute('aria-pressed', String(b.getAttribute('data-cam') === settings.cam)); });
    L.emit('cam-pace', settings.cam);
  }

  var CH_EXTREMES = [[5.956, 46.13], [6.87, 47.5], [7.56, 47.6], [8.57, 47.808], [9.67, 47.55], [10.492, 46.61], [10.13, 46.22], [9.02, 45.818], [7.04, 45.87], [6.14, 46.2]];
  var TILT = 50;          // Schrägansicht («3D»); beim Start zeigt die Karte die Schweiz von oben, wie eine gewöhnliche Karte
  function homeCamera(pitch) {
    // Ansicht, in der die ganze Schweiz neben dem Bedienfeld Platz hat: Zoom und Mitte schrittweise anpassen.
    var pad = panelPadding(), box = map.getContainer();
    var w = box.clientWidth, h = box.clientHeight;
    var area = { l: pad.left + 22, r: w - 58, t: 70, b: h - 70 };
    if (!wide()) {       // am Handy: unter den Knöpfen am rechten Rand, dafür über die ganze Breite
      var col = box.querySelector('.maplibregl-ctrl-top-right'), colBottom = col ? col.getBoundingClientRect().bottom - box.getBoundingClientRect().top : 104;
      area = { l: 8, r: w - 8, t: clamp(colBottom - 70, 104, h * 0.5), b: h - 152 };          // die Knöpfe stehen rechts oben: dort liegt nur Ausland, die Schweiz darf darum etwas unter ihre Unterkante reichen
      if (area.b - area.t < 150) area.t = Math.max(104, area.b - 150);
    }
    var keep = { center: map.getCenter(), zoom: map.getZoom(), pitch: map.getPitch(), bearing: map.getBearing(), padding: map.getPadding() };
    var cam = { center: [8.22, 46.8], zoom: 9, pitch: pitch === undefined ? 0 : pitch, bearing: 0, padding: pad };
    for (var i = 0; i < 160; i++) {
      map.jumpTo(cam);
      var xs = [], ys = [];
      CH_EXTREMES.forEach(function (c) { var p = map.project(c); xs.push(p.x); ys.push(p.y); });
      var minX = Math.min.apply(null, xs), maxX = Math.max.apply(null, xs), minY = Math.min.apply(null, ys), maxY = Math.max.apply(null, ys);
      if (maxX - minX > area.r - area.l || maxY - minY > area.b - area.t) { cam.zoom -= 0.03; continue; }
      var dx = (area.l + area.r) / 2 - (minX + maxX) / 2, dy = (area.t + area.b) / 2 - (minY + maxY) / 2;
      if (Math.abs(dx) < 2 && Math.abs(dy) < 2) break;
      var c0 = map.project(cam.center), c1 = map.unproject([c0.x - dx, c0.y - dy]);
      cam.center = [c1.lng, c1.lat];
    }
    map.jumpTo(keep);
    return cam;
  }
  function goHome(animate) {
    var cam = homeCamera(map.getPitch() > 5 ? TILT : 0);          // von oben bleibt von oben, schräg bleibt schräg
    if (animate === false) map.jumpTo(cam); else kam.fly(cam, 2000);
  }

  /* ---------- Höhe am Ziel einer Fahrt ----------
   * Die Karte führt die Höhe der Kartenmitte während einer Fahrt nicht nach (MapLibre 5.24 überschreibt sie in jedem Bild wieder mit
   * der Höhe am Start): die Kamera landete zu hoch oder zu tief, und groundCenter musste sie danach nachführen, je feinere Höhenkacheln
   * kamen, desto öfter; die Kamera pendelte sich ein. Darum liest die App die Höhe am Ziel gleich beim Start aus derselben Stufe, mit der
   * die Karte das Gelände dort zeichnen wird, und führt die Höhe im Takt der Fahrt selber vom Start zum Ziel (transformCameraUpdate). */
  var glide = null, landed = null;          // { t0, ms, from, to, k, ll, h }: die laufende Fahrt mit ihrem Ziel; landed: die letzte, bis die Karte anderswohin geht
  function exagNow() { var t = map && map.getTerrain && map.getTerrain(); return t && isFinite(t.exaggeration) ? t.exaggeration : 1; }
  function glideTo(center, zoom, ms) {          // gleich nach dem Start der Fahrt (flyTo, easeTo) aufrufen
    glide = null;
    var D = window.AlpiDem;
    if (!(ms > 0) || !map || !map.isMoving() || !dem || !D || !D.sampleAt || !D.ready() || !center || !map.getTerrain() || document.body.classList.contains('flying')) return;
    var ll = maplibregl.LngLat.convert(center), g = { t0: performance.now(), ms: Math.max(1, ms || 0), from: map.getCenterElevation(), to: NaN, k: 0, h: NaN, ll: ll };
    glide = landed = g;
    D.sampleAt(ll.lng, ll.lat, Math.floor(zoom === undefined || zoom === null ? map.getZoom() : zoom) - 1).then(function (h) {
      if (h === null || !isFinite(h)) return;
      g.h = h;
      if (glide !== g && landed === g) groundCenter();          // die Fahrt ist schon zu Ende: einmal nachführen
    }, function () { /* ohne Höhe rechnet die Karte selber */ });
  }
  /* Bis die genaue Höhe da ist, gilt die der Karte am Ziel: aus den Kacheln, die sie dort schon hat (zuerst grobe, dann feinere) */
  function roughAt(ll) {
    var v = NaN;
    try { v = map.terrain && map.terrain.getElevationForLngLatZoom ? map.terrain.getElevationForLngLatZoom(ll, map.transform.tileZoom) : map.queryTerrainElevation(ll); } catch (e) { v = NaN; }
    return v > 0 ? v : NaN;          // 0: dort ist noch gar nichts geladen
  }
  function glideFrame() {
    var g = glide; if (!g || !isFinite(g.from)) return {};
    var to = isFinite(g.h) ? g.h * exagNow() : roughAt(g.ll);
    if (!isFinite(to)) return {};
    var k = easeInOut(clamp((performance.now() - g.t0) / g.ms, 0, 1));
    if (to !== g.to) {          // das Ziel ist eben erst bekannt (oder neu): ohne Sprung von der jetzigen Höhe aus weiter
      var now = isFinite(g.to) ? g.from + (g.to - g.from) * g.k : g.from;
      g.from = g.k < 0.999 ? (now - to * g.k) / (1 - g.k) : now; g.to = to;
    }
    g.k = k;
    return { elevation: g.from + (g.to - g.from) * k };
  }
  function glideEnd() { glide = null; }

  /* ---------- Kamera auf dem Gelände ----------
   * Nach einer Fahrt der Kamera (flyTo, easeTo) hält MapLibre die Höhe der Kartenmitte fest, auf dem Stand am Ende der Fahrt. Waren die
   * Höhenkacheln am Ziel da noch nicht geladen, bleibt die Kamera zu tief oder zu hoch: ein Ort in den Bergen steht dann am oberen
   * Bildrand statt in der Mitte, bis man die Karte von Hand bewegt. Darum wird die Höhe der Mitte nachgeführt, sobald die Karte steht
   * und wenn neue Höhenkacheln eintreffen, bei grossen Sprüngen in einer kurzen, weichen Bewegung. */
  var lifting = 0, lifts = 0, groundWait = 0, LIFT = { alpiLift: true };          // lifts: Nachführungen seit der letzten Fahrt der Kamera
  // Jede Nachführung ist für MapLibre ein Sprung der Kamera, und ein Sprung bricht eine Geste ab, die eben erst beginnt: wer die Karte
  // gerade anfasst (Maustaste oder Finger unten, die Bewegung noch nicht erkannt), verlöre sie. Solange bleibt die Höhe, wie sie ist.
  var grabbed = 0;
  var groundSoon = debounce(groundCenter, 120);
  function groundCenter() {
    if (!map || !dem || lifting || grabbed || map.isMoving() || !map.getCenterClampedToGround() || document.body.classList.contains('flying')) return;
    // In der Übersicht spielt die Höhe der Mitte keine Rolle, und die groben Höhenkacheln liefern dort je nach Höhe der Kamera einen
    // anderen Wert: die Kamera pendelte sonst endlos auf und ab. Darum erst ab Zoom 7 und je Fahrt der Kamera höchstens einmal, und erst
    // wenn die Höhenkacheln im Bild geladen sind (sonst folgte jeder feineren Stufe eine weitere kleine Bewegung).
    if (map.getZoom() < 7 || lifts >= 1) return;
    // Höhe der Mitte: nach einer Fahrt die am Ziel gelesene (dieselbe, die die Karte zeigen wird, siehe glideTo), sonst die der Karte,
    // sobald deren Höhenkacheln geladen sind
    var c = map.getCenter(), p = landed, want = null, have = map.getCenterElevation();
    if (p && isFinite(p.h) && Math.abs(c.lng - p.ll.lng) < 2e-6 && Math.abs(c.lat - p.ll.lat) < 2e-6) want = p.h * exagNow();
    else {
      try { if (!map.isSourceLoaded('dem')) { if (groundWait++ < 30) setTimeout(groundSoon, 200); return; } } catch (e) { /* ohne Auskunft: gleich */ }
      want = map.queryTerrainElevation(c);
    }
    if (want === null || !isFinite(want) || !isFinite(have)) return;
    // nur was man sieht: um so viele Bildpunkte stünde die Mitte daneben (Schrägansicht), so stark änderte sich der Massstab (von oben)
    var mpp = 40075016.686 * Math.cos(c.lat * Math.PI / 180) / (512 * Math.pow(2, map.getZoom())), d = Math.abs(want - have);
    var px = d / mpp * Math.sin(map.getPitch() * Math.PI / 180), far = ((map.transform && map.transform.cameraToCenterDistance) || 800) * mpp;
    if (px < 6 && d / far < 0.05) return;
    var t0 = 0, ms = camMs(clamp(320 + px * 2, 380, 700));
    var step = function (now) {
      if (!t0) t0 = now;
      if (!map || grabbed || map.isMoving() || document.body.classList.contains('flying')) { lifting = 0; return; }          // jemand bewegt die Karte: der lässt die Karte selber nachziehen
      var k = ms ? Math.min(1, (now - t0) / ms) : 1;
      map.setCenterElevation(have + (want - have) * easeInOut(k), LIFT);
      if (k < 1) { lifting = requestAnimationFrame(step); return; }
      lifting = 0; lifts++;
      if (popup && !popupUser) fitPopup();          // das Fenster ist mit der Kamera gewandert (eines, das zurückgeblieben ist, bleibt, wo es ist)
    };
    lifting = requestAnimationFrame(step);
  }

  /* ---------- Popups ---------- */
  var fitTimer = 0, fitTries = 0, popupWatch = null, popupUser = false, popupSeen = false;          // ob die Karte seit dem Öffnen des Fensters von Hand oder anderswohin bewegt wurde; ob es schon im Bild stand
  function closePopup() {
    if (popup) { popup.remove(); popup = null; }
    if (card) { var c = card; card = null; frameSeq++; if (c.box.parentNode) c.box.parentNode.removeChild(c.box); if (c.onClose) c.onClose(); }
  }
  function popupInView() {          // steht die Spitze des Fensters im Bild?
    if (!popup || !map) return false;
    var q = map.project(popup.getLngLat()), c = map.getContainer();
    return q.x >= 0 && q.y >= 0 && q.x <= c.clientWidth && q.y <= c.clientHeight;
  }
  /* Die Karte so weit schieben, dass das Fenster ganz zu sehen ist (neben dem Bedienfeld, unter dem Lagebild) */
  function fitPopup() {
    clearTimeout(fitTimer);
    fitTimer = setTimeout(function () {
      if (!popup || !map || document.body.classList.contains('flying') || popupUser) return;          // nachdem die Karte von Hand bewegt wurde, nicht mehr eingreifen
      // erst wenn die Karte steht und die Kamera auf der Höhe des Geländes ist (siehe groundCenter)
      if (map.isMoving() || lifting) { map.once('moveend', fitPopup); return; }
      var node = popup.getElement(); if (!node) return;
      var r = node.getBoundingClientRect(), box = map.getContainer().getBoundingClientRect(), pad = panelPadding();
      var left = box.left + pad.left + 8, right = box.right - (wide() ? 54 : 8);
      var top = box.top + (wide() ? 60 : 100), bottom = box.bottom - (wide() ? 46 : 128);
      var dx = r.left < left ? r.left - left : r.right > right ? r.right - right : 0;
      var dy = r.top < top ? r.top - top : r.bottom > bottom ? r.bottom - bottom : 0;
      if (r.height > bottom - top) dy = r.top - top;         // höher als der Platz: oben bündig
      if (r.width > right - left) dx = r.left - left;
      if (Math.abs(dx) > 8 || Math.abs(dy) > 8) {
        // über dem Gelände landet ein weiter Schwenk nicht ganz genau (die Höhe der Kartenmitte ändert sich unterwegs): danach einmal nachmessen
        if (fitTries++ < 1) map.once('moveend', fitPopup);
        map.panBy([dx, dy], { duration: camMs(420), easing: easeInOut });
      } else fitTries = 0;
    }, 140);
  }
  function openPopup(lngLat, node, offset) {
    closePopup();
    popup = new maplibregl.Popup({ offset: offset || 14, maxWidth: '340px', closeButton: true, focusAfterOpen: false })
      .setLngLat(lngLat).setDOMContent(node).addTo(map);
    var mine = popup;
    popupUser = false; popupSeen = popupInView(); fitTries = 0;
    popup.on('close', function () { if (popup === mine) popup = null; if (popupWatch) { popupWatch.disconnect(); popupWatch = null; } });
    if (popupWatch) { popupWatch.disconnect(); popupWatch = null; }
    if (window.ResizeObserver) { popupWatch = new ResizeObserver(fitPopup); popupWatch.observe(node); }      // Inhalt, der nachgeladen wird, zählt mit
    fitPopup();
  }
  function popNode(kind, title, rows, src) {
    var dl = el('dl');
    rows.forEach(function (r) { if (r && r[1]) { dl.appendChild(el('dt', { text: r[0] })); dl.appendChild(el('dd', { text: r[1] })); } });
    return el('div', { class: 'pop' }, [el('div', { class: 'kind', text: kind }), el('h4', { text: title }), dl, src ? el('div', { class: 'src', text: src }) : null,
      el('div', { class: 'pop-extra' }), el('div', { class: 'row pop-actions' })]);
  }
  /* ---------- Karte am Rand: Auskunft zu einer Strecke ----------
   * Ein Wanderweg ist kein Punkt: ein Fenster am Ort des Klicks würde ihn verdecken. Die Auskunft steht darum am Rand (wo, sagt das
   * Stylesheet mit --dock: «side» neben der Karte, «low» unten), und die Strecke rückt in das freie Feld daneben oder darüber. */
  var card = null;
  function openCard(node, o) {
    closePopup();
    // Kennzeile und Titel stehen oben fest, die Knöpfe unten, dazwischen rollt die Auskunft
    var kind = node.querySelector(':scope > .kind'), h4 = node.querySelector(':scope > h4'), sub = node.querySelector(':scope > .pop-sub'), acts = node.querySelector(':scope > .pop-actions');
    var head = el('div', { class: 'pop-head' }, [kind, h4, sub].filter(Boolean)), roll = el('div', { class: 'pop-scroll' });
    while (node.firstChild && node.firstChild !== acts) roll.appendChild(node.firstChild);
    node.insertBefore(roll, acts || null); node.insertBefore(head, roll);
    var x = el('button', { type: 'button', class: 'mapcard-x', 'aria-label': 'Schliessen', text: '×' });
    var box = el('section', { class: 'mapcard', 'aria-label': (o && o.label) || 'Auskunft' }, [x, node]);
    x.addEventListener('click', closePopup);
    var dock = $('dock'); dock.parentNode.insertBefore(box, dock);
    card = { box: box, onClose: o && o.onClose };
  }
  /* Das freie Feld der Karte neben der Karte am Rand, in Bildpunkten der Karte. Die Karte am Rand wächst, während Auskünfte eintreffen:
   * gerechnet wird mit ihrer grössten Höhe, damit die Strecke nicht ein zweites Mal rücken muss. */
  function cardFree() {
    var c = map.getContainer(), W = c.clientWidth, H = c.clientHeight, w = wide(), pad = panelPadding();
    var R = { x0: (pad.left || 0) + (w ? 56 : 36), x1: W - (w ? 76 : 60), y0: w ? 96 : 112, y1: H - (w ? 76 : 150) };
    if (card) {          // Lage ohne die Bewegung beim Einblenden: offsetLeft und offsetTop statt des gezeichneten Rechtecks
      var b = card.box, cs = window.getComputedStyle(b), mh = parseFloat(cs.maxHeight), h = b.offsetHeight;
      if (cs.getPropertyValue('--dock').trim() === 'low') R.y1 = Math.min(R.y1, b.offsetTop - c.offsetTop + h - (isFinite(mh) ? Math.max(mh, h) : h) - 28);
      else R.x1 = Math.min(R.x1, b.offsetLeft - c.offsetLeft - 36);
    }
    // bleibt daneben kaum Platz (schmales Fenster), zählt das ganze Feld: lieber halb verdeckt als winzig
    if (R.x1 - R.x0 < 120) { R.x0 = (pad.left || 0) + 24; R.x1 = W - 24; }
    if (R.y1 - R.y0 < 120) { R.y0 = w ? 96 : 112; R.y1 = H - (w ? 76 : 150); }
    return R;
  }
  /* Punkte in ein Feld des Bilds rücken, am Bild gemessen. fitBounds kennt die Höhe der Punkte nicht und rechnet ohne Perspektive: über
   * Gelände und in geneigter Ansicht träfe es daneben. Darum: rechnen, fahren, nachmessen und höchstens zweimal nachbessern.
   * o.rect(): das Feld {x0, y0, x1, y1}; o.maxZoom: so weit hinein höchstens (hinein geht es nur bei der ersten Fahrt). Blickrichtung
   * und Neigung bleiben. Jede andere Fahrt der Kamera (von Hand oder vom Programm) bricht das Einpassen ab. */
  var frameSeq = 0, frameBusy = 0;
  function frameBox(pts) {
    var x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    for (var i = 0; i < pts.length; i++) {
      var q = map.project(pts[i]); if (!isFinite(q.x) || !isFinite(q.y)) continue;
      if (q.x < x0) x0 = q.x; if (q.x > x1) x1 = q.x; if (q.y < y0) y0 = q.y; if (q.y > y1) y1 = q.y;
    }
    return isFinite(x0) ? { x0: x0, y0: y0, x1: x1, y1: y1 } : null;
  }
  /* Das Ziel einer Einpassung schon vor der Fahrt nachmessen: mit einer Kopie der Kamera am Ziel, die Karte selber bewegt sich dabei
   * nicht. Der einfache Ansatz (der Zoom streckt das Bild um die Mitte) stimmt über Gelände und in der Perspektive nur ungefähr: danach
   * musste die Kamera ein zweites Mal rücken. null: so geht es nicht, es bleibt beim einfachen Ansatz. */
  function aimFrame(pts, R, center, zt, cx, cy, maxZ) {
    var tr, T = map.terrain, LL = maplibregl.LngLat, P, ll;
    try { tr = map.transform.clone(); P = map.project(map.getCenter()).constructor; ll = pts.map(function (p) { return LL.convert(p); }); } catch (e) { return null; }
    if (!tr.screenPointToMercatorCoordinateAtZ || !tr.locationToScreenPoint) return null;
    var fx = (R.x0 + R.x1) / 2, fy = (R.y0 + R.y1) / 2;
    for (var i = 0; i < 5; i++) {
      var c = LL.convert(center), e = roughAt(c), x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
      try {
        tr.setZoom(zt); tr.setCenter(c); if (isFinite(e)) tr.setElevation(e);
        for (var k = 0; k < ll.length; k++) {
          var q = tr.locationToScreenPoint(ll[k], T);
          if (!isFinite(q.x) || !isFinite(q.y)) continue;
          if (q.x < x0) x0 = q.x; if (q.x > x1) x1 = q.x; if (q.y < y0) y0 = q.y; if (q.y > y1) y1 = q.y;
        }
      } catch (err) { return null; }
      if (!isFinite(x0)) return null;
      var z2 = clamp(Math.min(zt + Math.log(Math.min((R.x1 - R.x0) / Math.max(1, x1 - x0), (R.y1 - R.y0) / Math.max(1, y1 - y0))) / Math.LN2, maxZ), map.getMinZoom(), map.getMaxZoom());
      var s = Math.pow(2, z2 - zt), bx = (x0 + x1) / 2, by = (y0 + y1) / 2;
      if (Math.abs(z2 - zt) < 0.015 && Math.abs(bx - fx) < 3 && Math.abs(by - fy) < 3) break;
      var nc = null;
      try {
        var mz = maplibregl.MercatorCoordinate.fromLngLat(c, isFinite(e) ? e : 0).z;
        nc = tr.screenPointToMercatorCoordinateAtZ(new P(bx - (fx - cx) / s, by - (fy - cy) / s), mz).toLngLat();
      } catch (err) { return null; }
      if (!nc || !isFinite(nc.lng) || !isFinite(nc.lat)) return null;
      center = nc; zt = z2;
    }
    return { center: center, zoom: zt };
  }
  function framePoints(pts, o, ms) {
    var my = ++frameSeq, moves = 0;
    frameBusy = my;
    var end = function () { if (frameBusy === my) frameBusy = 0; };
    var later = function () { setTimeout(step, 200); };          // erst wenn auch die Höhe der Kartenmitte nachgeführt ist (siehe groundCenter)
    var step = function () {
      if (my !== frameSeq || !map) return end();
      if (map.isMoving() || lifting) { map.once('moveend', later); return; }
      var R = o.rect(), b = frameBox(pts); if (!R || !b) return end();
      // die Kartenmitte steht in der Mitte der freien Fläche neben dem Bedienfeld (siehe panelPadding): um diesen Punkt streckt der Zoom das Bild
      var c = map.getContainer(), pd = map.getPadding(), cx = ((pd.left || 0) + c.clientWidth - (pd.right || 0)) / 2, cy = ((pd.top || 0) + c.clientHeight - (pd.bottom || 0)) / 2;
      var z = map.getZoom(), zt = z + Math.log(Math.min((R.x1 - R.x0) / Math.max(1, b.x1 - b.x0), (R.y1 - R.y0) / Math.max(1, b.y1 - b.y0))) / Math.LN2;
      zt = clamp(Math.min(zt, moves ? z : (o.maxZoom === undefined ? 22 : o.maxZoom)), map.getMinZoom(), map.getMaxZoom());
      if (Math.abs(zt - z) < 0.04) zt = z;
      var s = Math.pow(2, zt - z), bx = (b.x0 + b.x1) / 2, by = (b.y0 + b.y1) / 2, fx = (R.x0 + R.x1) / 2, fy = (R.y0 + R.y1) / 2;
      var sx = (R.x1 - R.x0) * 0.06, sy = (R.y1 - R.y0) * 0.06;          // was um so wenig übersteht oder daneben liegt, bleibt: lieber eine Bewegung weniger
      var inside = b.x0 >= R.x0 - sx && b.x1 <= R.x1 + sx && b.y0 >= R.y0 - sy && b.y1 <= R.y1 + sy;
      if ((zt === z || moves) && inside && Math.abs(bx - fx) < Math.max(28, sx * 2) && Math.abs(by - fy) < Math.max(28, sy * 2)) return end();          // steht schon
      if (moves >= 2) return end();
      // der Punkt, der nach dem Strecken in der Mitte des Felds stehen soll, gibt die neue Kartenmitte
      var center = map.unproject([bx - (fx - cx) / s, by - (fy - cy) / s]);
      var fine = aimFrame(pts, R, center, zt, cx, cy, moves ? z : (o.maxZoom === undefined ? 22 : o.maxZoom));
      if (fine) { center = fine.center; zt = fine.zoom; }
      map.once('moveend', later);
      var opts = camOpts({ center: center, zoom: zt }, moves++ ? 520 : (ms === undefined ? 1300 : ms));
      map.easeTo(opts, { alpiFrame: my });
      glideTo(center, zt, opts.duration);
    };
    step();
  }
  function openAirport(a) {
    var rows = [['Höhe', ftBoth(a.elev_ft)]];
    if (a.rwy) {
      rows.push(['Piste', a.rwy.id + (a.rwy.len_m ? ', ' + int(a.rwy.len_m) + ' m' : '') + (a.rwy.surface ? ', ' + a.rwy.surface : '')]);
    }
    rows.push(['Lage', coordText(a.lon, a.lat)]);
    var node = popNode(AIRPORT_CLASS[a.cls] || 'Flugplatz', a.icao + '  ' + a.name, rows,
      'Längste Piste gemäss OurAirports. Verbindlich ist das VFR Manual.');
    L.emit('popup-airport', a, node);
    openPopup([a.lon, a.lat], node, 16);
  }
  function openPoi(kind, p) {
    var label = kind === 'peak' ? 'Gipfel' : kind === 'pass' ? 'Pass' : 'Ort';
    var rows = [];
    if (p.elev_m !== null && p.elev_m !== undefined) rows.push(['Höhe', elevBoth(p.elev_m)]);
    rows.push(['Lage', coordText(p.lon, p.lat)]);
    var src = p.foreign ? 'Ausserhalb der Schweiz, Höhe gemäss Literatur.' : (kind === 'place' ? 'Lage und Höhe des Ortskerns: swisstopo.' : 'Lage und Höhe: swisstopo (swissNAMES3D, swissALTI3D).');
    var node = popNode(label, p.name, rows, src);
    L.emit('popup-poi', { kind: kind, p: p }, node);
    openPopup([p.lon, p.lat], node, 14);
  }
  var heightReq = 0;
  function openPosition(lngLat, title, kind) {
    var lon = lngLat.lng, lat = lngLat.lat;
    var rows = [['WGS84', coordText(lon, lat)], ['Dezimal', lat.toFixed(5) + ', ' + lon.toFixed(5)]];
    var inCH = inSwitzerlandBox(lon, lat), lv = toLV95(lon, lat);
    if (inCH) rows.push(['LV95', int(lv[0]) + ' / ' + int(lv[1])]);
    var node = popNode(kind || 'Position', title || 'Punkt im Gelände', rows, null);
    var dl = node.querySelector('dl');
    var dt = el('dt', { text: 'Höhe' }), dd = el('dd', { text: '…' });
    dl.insertBefore(dd, dl.firstChild); dl.insertBefore(dt, dd);
    var src = el('div', { class: 'src' }); node.insertBefore(src, node.querySelector('.pop-extra'));
    var approx = terrainAt(lngLat);
    var showApprox = function () {
      if (approx === null) { dd.textContent = 'unbekannt'; src.textContent = ''; }
      else { dd.textContent = 'ca. ' + elevBoth(approx); src.textContent = 'Höhe aus dem 3D-Gelände der Karte.'; }
    };
    showApprox();
    L.emit('popup-position', { lon: lon, lat: lat, title: title || null, elev: approx }, node);
    openPopup(lngLat, node, 10);
    if (inCH && swisstopoOk) {
      var my = ++heightReq;
      fetch('https://api3.geo.admin.ch/rest/services/height?sr=2056&easting=' + lv[0].toFixed(1) + '&northing=' + lv[1].toFixed(1), { credentials: 'omit' })
        .then(function (r) { return r.ok ? r.json() : null; })
        .then(function (j) {
          if (my !== heightReq || !j || j.height === undefined || j.height === null || isNaN(parseFloat(j.height))) return;
          dd.textContent = elevBoth(parseFloat(j.height));
          src.textContent = 'Höhe: swisstopo (swissALTI3D).';
        }).catch(function () { /* Näherung bleibt stehen */ });
    }
  }
  function terrainAt(lngLat) {
    if (!map || !dem) return null;
    try {
      var t = map.getTerrain(); if (!t) return null;
      var v = map.queryTerrainElevation(lngLat);
      if (v === null || v === undefined || isNaN(v)) return null;
      return v / (t.exaggeration || 1);
    } catch (e) { return null; }
  }

  /* ---------- Routen: Auswahl, Karte und Höhenprofil ---------- */
  var lineCache = {};
  function routeLine(r) {       // ganze Linie mit laufender Distanz
    if (lineCache[r.id]) return lineCache[r.id];
    var pts = [];
    r.parts.forEach(function (p) { p.c.forEach(function (c, i) { if (!(i === 0 && pts.length)) pts.push(c); }); });
    var cum = [0];
    for (var i = 1; i < pts.length; i++) cum.push(cum[i - 1] + hav(pts[i - 1], pts[i]));
    lineCache[r.id] = { pts: pts, cum: cum, len: cum[cum.length - 1] };
    return lineCache[r.id];
  }
  function pointAt(r, frac) {
    var L = routeLine(r), d = clamp(frac, 0, 1) * L.len, lo = 0, hi = L.cum.length - 1;
    while (hi - lo > 1) { var mid = (lo + hi) >> 1; if (L.cum[mid] <= d) lo = mid; else hi = mid; }
    var seg = L.cum[hi] - L.cum[lo], f = seg ? (d - L.cum[lo]) / seg : 0;
    return [L.pts[lo][0] + (L.pts[hi][0] - L.pts[lo][0]) * f, L.pts[lo][1] + (L.pts[hi][1] - L.pts[lo][1]) * f];
  }
  function waypointFractions(r) {          // wo auf der Linie die Wegpunkte liegen (nächster Punkt der Linie, auch mitten in einem Teilstück)
    if (r.wpsAt) return r.wpsAt.map(function (w) { return { name: w.name, frac: w.frac }; });
    var line = routeLine(r);
    return r.wps.map(function (w) { var q = L.nearestOnLine(line, w); return { name: w[2], frac: q && line.len ? q.at / line.len : 0 }; });
  }

  function selectRoute(id, opts) {
    opts = opts || {};
    var r = id ? routeById[id] : null;
    selectedRoute = r ? r.id : null;
    if (map && map.getLayer('route-glow')) {
      map.setFilter('route-glow', ['==', ['get', 'id'], selectedRoute || '']);
      map.getSource('route-wps').setData(waypointData(r));
      applyRouteOpacity();
      sync3dSelection();
    }
    Array.prototype.forEach.call(document.querySelectorAll('.route-row'), function (row) {
      row.classList.toggle('selected', row.getAttribute('data-id') === selectedRoute);
    });
    if (profileMarker) { profileMarker.remove(); profileMarker = null; }
    renderRouteCard();
    L.emit('route-selected', r);
    if (r && opts.fly !== false && map) {
      closePopup();
      kam.fit([[r.bbox[0], r.bbox[1]], [r.bbox[2], r.bbox[3]]],
        { padding: { top: wide() ? 90 : 110, right: 70, bottom: wide() ? 340 : 330, left: 40 }, pitch: 42, bearing: 0, maxZoom: 11.5 }, 1900);
    }
    if (r && opts.reveal) {
      var row = document.querySelector('.route-row[data-id="' + r.id + '"]');
      if (row) L.reveal(row);
    }
  }

  function renderRouteCard() {
    var card = $('route-card');
    clear(card);
    var r = selectedRoute ? routeById[selectedRoute] : null;
    if (!r) { card.hidden = true; return; }
    card.hidden = false;
    var isG = r.kind === 'gafor';
    card.appendChild(el('div', { class: 'rc-head' }, [
      el('span', { class: 'shield' + (isG ? '' : ' pass'), text: r.id }),
      el('h3', { text: r.name, title: r.name }),
      el('button', { class: 'icon-btn', type: 'button', 'aria-label': 'Route schliessen', title: 'Schliessen', onclick: function () { selectRoute(null); } }, '×')
    ]));
    var facts = el('div', { class: 'rc-facts' });
    var fact = function (label, value) { facts.appendChild(el('span', null, [label + ' ', el('b', { text: value })])); };
    if (isG) fact('Referenzhöhe', ftBoth(r.ref_ft));
    else if (r.top) fact('Höchster Pass', r.top.name + ' ' + elevBoth(r.top.elev_m));
    if (!isG && in3d()) fact('Band in 3D auf', ftBoth(routeAltFt(r)));
    fact('Länge', int(r.len_km) + ' km (' + int(r.len_km * KM2NM) + ' NM)');
    fact('Gelände bis', elevBoth(r.max_m));
    card.appendChild(facts);
    if (isG) {
      var labels = G.periodLabels(gafor.validFrom), row = el('div', { class: 'rc-gafor' }, [el('span', { text: 'GAFOR' })]);
      var c = gafor.cats[r.id] || [];
      for (var i = 0; i < 3; i++) {
        row.appendChild(el('span', { class: 'p' }, [
          el('span', { class: 'cat', 'data-c': c[i] || '', text: c[i] || '–', title: c[i] ? G.CATS[c[i]].name : 'keine Angabe' }),
          el('span', { class: 'num', text: labels[i] + (gafor.validFrom !== null ? ' UTC' : ''), style: i === period ? 'font-weight:700;color:var(--ink)' : '' })
        ]));
      }
      card.appendChild(row);
    } else {
      card.appendChild(el('div', { class: 'rc-warn', text: 'Inoffizielle Route zur Orientierung, nicht Teil des GAFOR.' }));
    }
    var prof = el('div', { class: 'profile' });
    card.appendChild(prof);
    card.appendChild(el('div', { class: 'profile-cap' }, [
      el('span', { text: r.wps.length ? r.wps[0][2] : '' }),
      el('span', { text: 'Geländeprofil unter der Linie (Näherung)' }),
      el('span', { text: r.wps.length ? r.wps[r.wps.length - 1][2] : '' })
    ]));
    card.appendChild(el('div', { class: 'rc-actions' }, [
      el('button', { class: 'btn', type: 'button', text: 'Abfliegen', title: 'Diese Route im Flugmodus abfliegen', onclick: function () { L.emit('route-fly', r); } }),
      el('button', { class: 'btn', type: 'button', text: 'In den Routenplaner', title: 'Wegpunkte dieser Route in den Routenplaner übernehmen', onclick: function () { L.emit('route-to-plan', r); } })
    ]));
    drawProfile(prof, r);
  }

  function drawProfile(box, r) {
    clear(box);
    var W = Math.max(260, Math.round(box.clientWidth || 560)), H = 118;
    var mL = 40, mR = 8, mT = 14, mB = 6, iw = W - mL - mR, ih = H - mT - mB;
    var ft = settings.unit === 'ft', k = ft ? M2FT : 1;
    var prof = r.prof, n = prof.length;
    var ref = r.ref_ft ? r.ref_ft / M2FT : null;
    var lo = Math.min.apply(null, prof), hi = Math.max.apply(null, prof);
    if (ref !== null) hi = Math.max(hi, ref);
    var span = Math.max(300, hi - lo);
    var y0 = Math.max(0, lo - span * 0.08), y1 = hi + span * 0.16;
    var X = function (i) { return mL + (n > 1 ? i / (n - 1) : 0) * iw; };
    var Y = function (m) { return mT + (1 - (m - y0) / (y1 - y0)) * ih; };
    var svg = svgEl('svg', { viewBox: '0 0 ' + W + ' ' + H, width: W, height: H, role: 'img', 'aria-label': 'Höhenprofil der Route ' + r.name });
    // Hilfslinien
    var stepU = niceStep((y1 - y0) * k / 3.2), u0 = Math.ceil(y0 * k / stepU) * stepU;
    for (var u = u0; u <= y1 * k; u += stepU) {
      var gy = Y(u / k);
      svg.appendChild(svgEl('line', { class: 'p-grid', x1: mL, x2: W - mR, y1: gy, y2: gy }));
      var t = svgEl('text', { x: mL - 5, y: gy + 3.5, 'text-anchor': 'end' }); t.textContent = String(Math.round(u)); svg.appendChild(t);
    }
    var unitT = svgEl('text', { x: 2, y: 9 }); unitT.textContent = ft ? 'ft' : 'm ü. M.'; svg.appendChild(unitT);
    // Gelände
    var d = 'M' + X(0).toFixed(1) + ' ' + Y(prof[0]).toFixed(1);
    for (var i = 1; i < n; i++) d += 'L' + X(i).toFixed(1) + ' ' + Y(prof[i]).toFixed(1);
    svg.appendChild(svgEl('path', { class: 'p-area', d: d + 'L' + X(n - 1).toFixed(1) + ' ' + (mT + ih) + 'L' + X(0).toFixed(1) + ' ' + (mT + ih) + 'Z' }));
    svg.appendChild(svgEl('path', { class: 'p-line', d: d }));
    // Wegpunkte
    var wf = waypointFractions(r);
    wf.forEach(function (w) {
      var wx = mL + w.frac * iw;
      var tick = svgEl('line', { class: 'p-grid', x1: wx, x2: wx, y1: mT + ih - 5, y2: mT + ih });
      var title = svgEl('title', {}); title.textContent = w.name; tick.appendChild(title); svg.appendChild(tick);
    });
    if (r.top) {
      var tw = wf.filter(function (w) { return w.name === r.top.name; })[0];
      if (tw) {
        var tx = clamp(mL + tw.frac * iw, mL + 30, W - mR - 30);
        var tl = svgEl('text', { x: tx, y: Math.max(9, Y(r.top.elev_m) - 5), 'text-anchor': 'middle' }); tl.textContent = r.top.name; svg.appendChild(tl);
      }
    }
    // Referenzhöhe
    if (ref !== null) {
      var ry = Y(ref);
      svg.appendChild(svgEl('line', { class: 'p-ref', x1: mL, x2: W - mR, y1: ry, y2: ry }));
      var topRight = r.top && wf.some(function (w) { return w.name === r.top.name && w.frac > 0.5; });
      var rt = svgEl('text', { class: 'p-reftext', x: topRight ? mL + 4 : W - mR - 2, y: ry - 4, 'text-anchor': topRight ? 'start' : 'end' });
      rt.textContent = 'Referenzhöhe ' + int(r.ref_ft) + ' ft'; svg.appendChild(rt);
    }
    var cur = svgEl('line', { class: 'p-cursor', x1: 0, x2: 0, y1: mT, y2: mT + ih, visibility: 'hidden' });
    svg.appendChild(cur);
    box.appendChild(svg);
    var tip = el('div', { class: 'p-tip', hidden: '' }); box.appendChild(tip);
    var L = routeLine(r);
    var move = function (ev) {
      var rect = svg.getBoundingClientRect(), px = (ev.touches ? ev.touches[0].clientX : ev.clientX) - rect.left;
      var frac = clamp((px * (W / rect.width) - mL) / iw, 0, 1), idx = Math.round(frac * (n - 1));
      var cx = X(idx);
      cur.setAttribute('x1', cx); cur.setAttribute('x2', cx); cur.setAttribute('visibility', 'visible');
      tip.hidden = false; tip.style.left = clamp(cx / W * rect.width, 60, rect.width - 60) + 'px';
      tip.textContent = 'km ' + (frac * L.len).toFixed(1).replace('.', ',') + '  ·  ' + elevBoth(prof[idx]);
      if (map) {
        var p = pointAt(r, frac);
        if (!profileMarker) profileMarker = new maplibregl.Marker({ element: el('div', { class: 'dot-marker' }) }).setLngLat(p).addTo(map);
        else profileMarker.setLngLat(p);
      }
    };
    var leave = function () {
      cur.setAttribute('visibility', 'hidden'); tip.hidden = true;
      if (profileMarker) { profileMarker.remove(); profileMarker = null; }
    };
    svg.addEventListener('mousemove', move); svg.addEventListener('mouseleave', leave);
    svg.addEventListener('touchstart', move, { passive: true }); svg.addEventListener('touchmove', move, { passive: true }); svg.addEventListener('touchend', leave);
  }
  function niceStep(raw) {
    var p = Math.pow(10, Math.floor(Math.log(raw) / Math.LN10)), f = raw / p;
    return (f <= 1 ? 1 : f <= 2 ? 2 : f <= 5 ? 5 : 10) * p;
  }

  /* ---------- GAFOR-Bereich ---------- */
  function localHour(ms) {
    try { return new Intl.DateTimeFormat('de-CH', { hour: '2-digit', hour12: false, timeZone: 'Europe/Zurich' }).format(new Date(ms)).replace(/\D/g, '').slice(0, 2); }
    catch (e) { return pad2(new Date(ms).getHours()); }
  }
  function localClock(ms) {
    try { return new Intl.DateTimeFormat('de-CH', { hour: '2-digit', minute: '2-digit', hour12: false, timeZone: 'Europe/Zurich' }).format(new Date(ms)); }
    catch (e) { var d = new Date(ms); return pad2(d.getHours()) + ':' + pad2(d.getMinutes()); }
  }
  function localDay(ms) {
    try { return new Intl.DateTimeFormat('de-CH', { day: 'numeric', month: 'numeric', timeZone: 'Europe/Zurich' }).format(new Date(ms)); }
    catch (e) { var d = new Date(ms); return d.getDate() + '.' + (d.getMonth() + 1) + '.'; }
  }
  function sameLocalDay(a, b) { return localDay(a) === localDay(b); }

  function renderGafor() {
    var now = Date.now(), has = hasGafor();
    var v = G.validity(gafor.validFrom, has ? gafor.enteredAt : null, now);
    var badge = $('g-badge'), line = $('g-line');
    var labels = G.periodLabels(gafor.validFrom);
    var cls = '', text = 'keine Daten', info = 'Noch nichts eingegeben. Die Routen sind neutral eingefärbt.';
    if (has) {
      var when = gafor.enteredAt ? (sameLocalDay(gafor.enteredAt, now) ? 'heute ' : 'am ' + localDay(gafor.enteredAt) + ' ') + 'um ' + localClock(gafor.enteredAt) + ' Uhr' : '';
      var span = gafor.validFrom !== null ? 'Gültig ' + pad2(gafor.validFrom) + '–' + pad2((gafor.validFrom + 6) % 24) + ' UTC' +
        (v.start ? ' (' + localHour(v.start) + '–' + localHour(v.end) + ' Uhr Schweizer Zeit)' : '') + '. ' : 'Gültigkeit nicht angegeben. ';
      info = span + (when ? 'Eingegeben ' + when + '.' : '');
      if (gafor.source === 'beispiel') { cls = 'warn'; text = 'Beispiel'; info = 'Beispieldaten zum Ausprobieren, kein echtes Wetter. ' + span; }
      else if (gafor.source === 'modell') {
        cls = v.state === 'expired' ? 'bad' : 'warn'; text = v.state === 'expired' ? 'Schätzung veraltet' : 'Schätzung';
        info = 'Schätzung aus Modelldaten' + (gafor.note ? ' (' + gafor.note + ')' : '') + ', kein amtlicher GAFOR. ' + span + (when ? 'Gerechnet ' + when + '.' : '');
      }
      else if (v.state === 'valid') { cls = 'good'; text = 'gültig'; }
      else if (v.state === 'future') { cls = ''; text = 'gültig ab ' + pad2(gafor.validFrom) + ' UTC'; }
      else if (v.state === 'expired') { cls = 'bad'; text = 'abgelaufen'; info += ' Bitte ein aktuelles Bulletin einfügen.'; }
      else if (v.state === 'old') { cls = 'warn'; text = 'evtl. veraltet'; }
      else { cls = ''; text = 'von Hand'; if (gafor.source === 'paste') text = 'eingefügt'; }
    }
    badge.className = 'badge' + (cls ? ' ' + cls : ''); badge.textContent = text; line.textContent = info;

    // Zeitfenster
    var seg = $('g-periods'); clear(seg);
    for (var i = 0; i < 3; i++) {
      (function (i) {
        var sub = (v.start && gafor.source !== 'beispiel') ? localHour(v.start + i * 7200e3) + '–' + localHour(v.start + (i + 1) * 7200e3) + ' Uhr' : (gafor.validFrom !== null ? 'UTC' : '');
        var b = el('button', { type: 'button', 'aria-pressed': String(i === period), title: 'Zeitfenster ' + labels[i] + (gafor.validFrom !== null ? ' UTC' : ''),
          onclick: function () { period = i; periodManual = true; saveGafor(); renderGafor(); renderRouteList(); refreshRouteStatus(); renderRouteCard(); } },
          [el('b', { text: labels[i] }), sub ? el('span', { text: sub }) : null]);
        seg.appendChild(b);
      })(i);
    }
    // Anzeige unten in der Karte
    var ro = $('ro-gafor'), sep = $('ro-gafor-sep');
    if (has) {
      ro.hidden = false; sep.hidden = false;
      var t = 'GAFOR ' + labels[period] + (gafor.validFrom !== null ? ' UTC' : '');
      if (gafor.source === 'beispiel') t += ' (Beispiel)'; else if (gafor.source === 'modell') t += ' (Schätzung)'; else if (v.state === 'expired') t += ' abgelaufen'; else if (v.state === 'old') t += ', evtl. veraltet';
      ro.textContent = t; ro.className = (v.state === 'expired' && gafor.source !== 'beispiel') ? 'warn' : '';
    } else { ro.hidden = true; sep.hidden = true; }
    var sel = $('g-valid'); if (sel) sel.value = gafor.validFrom === null ? '' : String(gafor.validFrom);
  }

  function setCat(id, i, c) {
    var cur = gafor.cats[id] ? gafor.cats[id].slice() : ['', '', ''];
    cur[i] = c;
    if (cur[0] || cur[1] || cur[2]) gafor.cats[id] = cur; else delete gafor.cats[id];
    gafor.enteredAt = Date.now();
    if (gafor.source !== 'paste') gafor.source = 'manuell';
    if (gafor.source === 'paste') gafor.source = 'paste';
    saveGafor();
  }
  function renderRouteList() {
    var box = $('route-list'); clear(box);
    var labels = G.periodLabels(gafor.validFrom), lastGroup = null;
    DATA.routes.filter(function (r) { return r.kind === 'gafor'; }).forEach(function (r) {
      var g = groupOf[r.id] || null;
      if (g !== lastGroup || (!g && lastGroup === null && box.childNodes.length === 0)) {
        if (g) box.appendChild(el('div', { class: 'group-title' }, [el('b', { text: g.id }), el('span', { text: g.name })]));
        else box.appendChild(el('div', { class: 'group-title' }, [el('span', { text: 'Einzelroute' })]));
        lastGroup = g;
      } else if (!g) {
        box.appendChild(el('div', { class: 'group-title' }, [el('span', { text: 'Einzelroute' })]));
      }
      var cells = el('div', { class: 'cells' });
      var c = gafor.cats[r.id] || [];
      for (var i = 0; i < 3; i++) {
        (function (i) {
          var cur = c[i] || '';
          cells.appendChild(el('button', { class: 'cat' + (i === period ? ' now' : ''), type: 'button', 'data-c': cur, text: cur || '–',
            title: 'Route ' + r.id + ', ' + labels[i] + ': ' + (cur ? G.CATS[cur].name : 'keine Angabe') + '. Klicken zum Ändern.',
            'aria-label': 'Route ' + r.id + ', ' + labels[i] + ': ' + (cur ? G.CATS[cur].name : 'keine Angabe') + '. Klicken zum Ändern.',
            onclick: function (ev) {
              var order = [''].concat(G.ORDER), k = order.indexOf(cur);
              var nextC = order[(k + (ev.shiftKey ? order.length - 1 : 1)) % order.length];
              setCat(r.id, i, nextC);
              renderGafor(); renderRouteList(); refreshRouteStatus(); renderRouteCard();
              var again = document.querySelector('.route-row[data-id="' + r.id + '"] .cells button:nth-child(' + (i + 1) + ')');
              if (again) again.focus();
            } }));
        })(i);
      }
      box.appendChild(el('div', { class: 'route-row' + (selectedRoute === r.id ? ' selected' : ''), 'data-id': r.id }, [
        el('button', { class: 'pick', type: 'button', title: r.name + ', Referenzhöhe ' + r.ref_ft + ' ft', onclick: function () { if (!wide()) setPanel(false); selectRoute(r.id); } }, [
          el('span', { class: 'shield', text: r.id }),
          el('span', { class: 'r-text' }, [el('span', { class: 'r-title', text: r.name }),
            el('span', { class: 'r-ref', text: 'Ref. ' + r.ref_ft + ' ft · ' + int(r.len_km) + ' km' })])
        ]),
        cells
      ]));
    });
    box.appendChild(el('div', { class: 'group-title', style: 'margin-top:18px' }, [el('span', { text: 'Weitere Passrouten (inoffiziell, ohne GAFOR)' })]));
    DATA.routes.filter(function (r) { return r.kind === 'pass'; }).forEach(function (r) {
      box.appendChild(el('div', { class: 'route-row' + (selectedRoute === r.id ? ' selected' : ''), 'data-id': r.id }, [
        el('button', { class: 'pick', type: 'button', title: r.name, onclick: function () { if (!wide()) setPanel(false); selectRoute(r.id); } }, [
          el('span', { class: 'shield pass', text: r.id }),
          el('span', { class: 'r-text' }, [el('span', { class: 'r-title', text: r.name }),
            el('span', { class: 'r-ref', text: (r.top ? 'bis ' + elevLabel(r.top.elev_m) : 'Talroute') + ' · ' + int(r.len_km) + ' km' })])
        ])
      ]));
    });
  }
  function renderLegend() {
    var box = $('g-legend'); clear(box);
    G.ORDER.forEach(function (c) {
      var k = G.CATS[c];
      box.appendChild(el('div', null, [el('span', { class: 'cat', 'data-c': c, text: c }),
        el('span', null, [k.name, el('small', { text: 'Sicht ' + k.vis }), el('small', { text: 'Basis ' + k.ceil })])]));
    });
  }
  function feedback(kind, text) {
    var f = $('g-feedback');
    if (!text) { f.hidden = true; return; }
    f.hidden = false; f.className = 'feedback' + (kind ? ' ' + kind : ''); f.textContent = text;
  }
  function applyBulletin(text, source) {
    var res = G.parse(text, { routeIds: G.ROUTE_IDS });
    var n = res.found.length;
    if (!n) {
      feedback('bad', 'Keine Routen erkannt. Erwartet wird je Route die Nummer und die Kategorien, zum Beispiel «72 X M M».');
      return false;
    }
    var selValid = $('g-valid').value;
    var cats = {};
    Object.keys(res.cats).forEach(function (id) { cats[id] = res.cats[id]; });
    Object.keys(res.single).forEach(function (id) {
      var cur = (gafor.cats[id] || ['', '', '']).slice(); cur[period] = res.single[id]; cats[id] = cur;
    });
    var onlySingles = Object.keys(res.cats).length === 0;
    if (onlySingles) { Object.keys(gafor.cats).forEach(function (id) { if (!cats[id]) cats[id] = gafor.cats[id]; }); }
    gafor.cats = cats;
    gafor.validFrom = res.validFrom !== null ? res.validFrom : (selValid === '' ? null : +selValid);
    gafor.enteredAt = Date.now();
    gafor.source = source;
    periodManual = false;
    var v = G.validity(gafor.validFrom, gafor.enteredAt, Date.now());
    if (!onlySingles) period = v.period !== null && v.period !== undefined ? v.period : 0;
    saveGafor();
    var msg = n + ' von ' + G.ROUTE_IDS.length + ' Routen übernommen.';
    if (res.missing.length && res.missing.length <= 12) msg += ' Ohne Angabe: ' + res.missing.join(', ') + '.';
    else if (res.missing.length) msg += ' ' + res.missing.length + ' Routen ohne Angabe.';
    if (res.unclear.length) msg += ' Unklar und übersprungen: ' + res.unclear.join('; ') + '.';
    if (onlySingles) msg += ' Je Route wurde nur eine Kategorie gefunden, sie gilt für das gewählte Zeitfenster.';
    if (gafor.validFrom === null) msg += ' Die Gültigkeit stand nicht im Text, sie lässt sich unten wählen.';
    feedback(source === 'beispiel' ? 'warn' : (res.missing.length || res.unclear.length ? 'warn' : 'good'),
      source === 'beispiel' ? 'Beispieldaten geladen, kein echtes Wetter. ' + msg : msg);
    renderGafor(); renderRouteList(); refreshRouteStatus(); renderRouteCard();
    return true;
  }
  /* Schnittstelle für den Wetterteil: geschätzte Kategorien übernehmen */
  var gaforApi = {
    state: function () {
      var has = hasGafor();
      return { cats: gafor.cats, validFrom: gafor.validFrom, enteredAt: gafor.enteredAt, source: gafor.source, period: period, has: has,
        auto: settings.gaforAuto !== false, validity: G.validity(gafor.validFrom, has ? gafor.enteredAt : null, Date.now()) };
    },
    setEstimate: function (cats, validFrom, note, quiet) {
      gafor.cats = cats; gafor.validFrom = validFrom; gafor.enteredAt = Date.now(); gafor.source = 'modell'; gafor.note = note || '';
      periodManual = false; period = 0; saveGafor();
      if (!quiet) feedback('good', Object.keys(cats).length + ' Routen aus Modelldaten geschätzt.');
      renderGafor(); renderRouteList(); refreshRouteStatus(); renderRouteCard();
    },
    feedback: function (kind, text) { feedback(kind, text); }
  };
  function setupGafor() {
    var sel = $('g-valid');
    sel.appendChild(el('option', { value: '', text: 'nicht angegeben' }));
    [4, 6, 8, 10, 12, 14, 16].forEach(function (h) { sel.appendChild(el('option', { value: String(h), text: pad2(h) + '–' + pad2(h + 6) })); });
    sel.addEventListener('change', function () {
      gafor.validFrom = sel.value === '' ? null : +sel.value;
      if (hasGafor()) { saveGafor(); renderGafor(); renderRouteList(); renderRouteCard(); }
    });
    $('g-paste-btn').addEventListener('click', function () {
      var p = $('g-paste'); p.hidden = !p.hidden; feedback('', '');
      if (!p.hidden) $('g-text').focus();
    });
    $('g-cancel').addEventListener('click', function () { $('g-paste').hidden = true; });
    $('g-apply').addEventListener('click', function () {
      if (applyBulletin($('g-text').value, 'paste')) { $('g-paste').hidden = true; $('g-text').value = ''; }
    });
    $('g-example').addEventListener('click', function () { $('g-paste').hidden = true; applyBulletin(G.EXAMPLE, 'beispiel'); });
    $('g-clear').addEventListener('click', function () {
      gafor.cats = {}; gafor.validFrom = null; gafor.enteredAt = null; gafor.source = null; gafor.note = ''; period = 0; periodManual = false;
      settings.gaforAuto = false; saveSettings();
      saveGafor(); feedback('', ''); renderGafor(); renderRouteList(); refreshRouteStatus(); renderRouteCard();
    });
    $('g-auto').addEventListener('click', function () {
      $('g-paste').hidden = true;
      settings.gaforAuto = true; saveSettings();
      if (ARTIFACT) { feedback('warn', 'Im Artefakt gibt es kein Live-Wetter, weil dort fremde Dienste gesperrt sind. Die Schätzung rechnet die Datei AlpiNav.html oder die Online-Fassung.'); return; }
      feedback('', 'Die Schätzung wird gerechnet …');
      L.emit('gafor-auto', { force: true });
    });
    renderLegend(); renderGafor(); renderRouteList();
    setInterval(function () {
      if (!hasGafor()) return;
      var v = G.validity(gafor.validFrom, gafor.enteredAt, Date.now());
      if (!periodManual && gafor.source !== 'beispiel' && v.state === 'valid' && v.period !== period) {
        period = v.period; saveGafor(); renderRouteList(); refreshRouteStatus(); renderRouteCard();
      }
      renderGafor();
    }, 60000);
  }

  /* ---------- Karte-Tab ---------- */
  function setBasemap(id) {
    if (!BASEMAPS.some(function (b) { return b.id === id; })) return;
    basemapWanted = null;
    settings.basemap = id; saveSettings();
    var radio = document.querySelector('#basemaps input[value="' + id + '"]'); if (radio) radio.checked = true;
    if (!map) return;
    BASEMAPS.forEach(function (b) { if (b.layer && map.getLayer('bm-' + b.id)) map.setLayoutProperty('bm-' + b.id, 'visibility', b.id === id ? 'visible' : 'none'); });
    if (map.getLayer('lake-labels')) map.setLayoutProperty('lake-labels', 'visibility', lakeLabelVis());
    L.emit('basemap', id);
  }
  function setOverlay(id, on) {
    if (!OVERLAYS.some(function (o) { return o.id === id; })) return;
    settings.overlays[id] = !!on; saveSettings();
    if (map && map.getLayer('ov-' + id)) map.setLayoutProperty('ov-' + id, 'visibility', on ? 'visible' : 'none');
    var box = document.querySelector('#overlays input[data-ov="' + id + '"]'); if (box) box.checked = !!on;
    L.emit('overlay', id, !!on);
  }
  function setShow(id, on) {
    var t = POI_TOGGLES.filter(function (x) { return x.id === id; })[0]; if (!t) return;
    settings.show[id] = !!on; saveSettings();
    if (map) t.layers.forEach(function (l) { if (map.getLayer(l)) map.setLayoutProperty(l, 'visibility', on ? 'visible' : 'none'); });
    if (id === 'gafor' || id === 'passroutes') sync3d();
    var box = document.querySelector('#poi-toggles input[data-poi="' + id + '"]'); if (box) box.checked = !!on;
    L.emit('show', id, !!on);
  }
  function setRoutes3d(on) {
    settings.routes3d = !!on; saveSettings(); sync3d(); renderRouteCard();
    var box = $('routes3d'); if (box) box.checked = settings.routes3d;
    L.emit('routes3d', in3d());
  }
  /* Vorschaubild einer Grundkarte: eine Kachel am Thunersee, darunter ein Farbverlauf für den Fall, dass sie nicht lädt */
  function basemapThumb(b) {
    var own = window.AlpiThumbs && window.AlpiThumbs[b.id];          // echtes Kartenbild, mitgeliefert (tools/make_thumbs.py)
    if (own) return 'url("' + own + '"), ' + b.grad;
    return (b.layer && !ARTIFACT ? 'url("https://wmts.geo.admin.ch/1.0.0/' + b.layer + '/default/current/3857/' + THUMB + '.' + b.ext + '"), ' : '') + b.grad;
  }
  function setupMapTab() {
    var bm = $('basemaps');
    (ARTIFACT ? [] : BASEMAPS).forEach(function (b) {
      var input = el('input', { type: 'radio', name: 'basemap', value: b.id });
      if (b.id === settings.basemap) input.checked = true;
      if (b.id === 'relief' && !dem) input.disabled = true;
      input.addEventListener('change', function () { if (input.checked) setBasemap(b.id); });
      bm.appendChild(el('label', { title: b.title || b.label, 'data-only': AIR_BASEMAPS.indexOf(b.id) >= 0 ? 'luft' : null }, [input, el('span', { class: 'sw', style: 'background-image:' + basemapThumb(b) }), el('span', { class: 'nm', text: b.label })]));
    });
    var ov = $('overlays');
    (ARTIFACT ? [] : OVERLAYS).forEach(function (o) {
      var input = el('input', { type: 'checkbox', 'data-ov': o.id });
      input.checked = !!settings.overlays[o.id];
      input.addEventListener('change', function () { setOverlay(o.id, input.checked); });
      ov.appendChild(el('label', null, [input, el('span', { text: o.label }), el('small', { text: o.hint })]));
    });
    var op = $('ov-opacity'), opOut = $('ov-opacity-out');
    op.value = String(Math.round(settings.ovOpacity * 100)); opOut.textContent = op.value + ' %';
    op.addEventListener('input', function () {
      settings.ovOpacity = (+op.value) / 100; opOut.textContent = op.value + ' %'; saveSettings();
      if (map) OVERLAYS.forEach(function (o) { if (map.getLayer('ov-' + o.id)) map.setPaintProperty('ov-' + o.id, 'raster-opacity', settings.ovOpacity); });
    });
    var ex = $('exag'), exOut = $('exag-out');
    var showEx = function () { exOut.textContent = (+ex.value).toFixed(1).replace('.', ',') + '×'; };
    ex.value = String(settings.exag); showEx();
    if (!dem) ex.disabled = true;
    ex.addEventListener('input', function () {
      settings.exag = +ex.value; showEx(); saveSettings();
      if (map && dem) map.setTerrain({ source: 'dem', exaggeration: settings.exag });
    });
    Array.prototype.forEach.call($('unit-seg').querySelectorAll('button'), function (b) {
      b.setAttribute('aria-pressed', String(b.getAttribute('data-unit') === settings.unit));
      b.addEventListener('click', function () { setUnit(b.getAttribute('data-unit')); });
    });
    $('dem-info').textContent = dem ? '' : 'Das 3D-Gelände ist im Moment nicht erreichbar, die Karte ist flach.';          // die Quelle steht im Disclaimer
    $('dem-info').hidden = !!dem;
    var src = $('src-dem');
    if (src && dem && dem.id !== 'mapterhorn') {
      clear(src); src.appendChild(document.createTextNode('Gelände in 3D: '));
      src.appendChild(el('a', { href: dem.link[0], target: '_blank', rel: 'noopener', text: dem.link[1] }));
      src.appendChild(document.createTextNode(dem.note));
    } else if (src && !dem) { src.hidden = true; }
    var veilBox = $('veil');
    if (veilBox) {
      veilBox.checked = !!settings.veil; veilBox.disabled = !BORDER;
      veilBox.addEventListener('change', function () { setVeil(veilBox.checked); });
    }
    $('view-home').addEventListener('click', function () { goHome(true); });
    $('view-top').addEventListener('click', function () { kam.ease({ pitch: 0, bearing: 0 }, 1100); });
    $('view-tilt').addEventListener('click', function () { kam.ease({ pitch: 62 }, 1100); });
    var camSeg = $('cam-seg');
    if (camSeg) Array.prototype.forEach.call(camSeg.querySelectorAll('button'), function (b) {
      b.setAttribute('aria-pressed', String(b.getAttribute('data-cam') === settings.cam));
      b.addEventListener('click', function () { setCamPace(b.getAttribute('data-cam')); });
    });
    var mouseSeg = $('mouse-seg');
    if (mouseSeg) Array.prototype.forEach.call(mouseSeg.querySelectorAll('button'), function (b) {
      b.addEventListener('click', function () { setMouse(b.getAttribute('data-mouse')); });
    });
    markMouse();
  }
  function setupPoiToggles() {
    var box = $('poi-toggles'); clear(box);
    POI_TOGGLES.forEach(function (t) {
      var input = el('input', { type: 'checkbox', 'data-poi': t.id });
      input.checked = !!settings.show[t.id];
      input.addEventListener('change', function () { setShow(t.id, input.checked); });
      var ico;
      if (t.icon && ICON_URL[t.icon]) ico = el('span', { class: 'ico' }, [el('img', { src: ICON_URL[t.icon], alt: '', width: '20', height: '20', style: 'object-fit:contain' })]);
      else ico = el('span', { class: 'ico' }, [el('span', { style: 'display:block;width:18px;height:0;border-top:4px ' + (t.dashed ? 'dashed ' : 'solid ') + t.swatch + ';border-radius:2px' })]);
      box.appendChild(el('label', t.only ? { 'data-only': t.only } : null, [input, ico, el('span', { text: t.label })]));
    });
    // Routen auf ihrer Höhe in der Luft statt nur als Linie am Boden
    var air = el('input', { type: 'checkbox', id: 'routes3d' });
    air.checked = !!settings.routes3d; air.disabled = !dem || !R3;
    air.addEventListener('change', function () { setRoutes3d(air.checked); });
    box.appendChild(el('label', { 'data-only': 'luft', title: 'GAFOR-Routen auf ihrer Referenzhöhe und die geplante Route auf ihrer Flughöhe zeigen, mit einem Vorhang bis zum Boden' }, [air,
      el('span', { class: 'ico' }, [el('span', { style: 'display:block;width:18px;height:11px;border-top:4px solid ' + COLOR.route + ';border-radius:2px;background:linear-gradient(' + COLOR.route + '55,' + COLOR.route + '08)' })]),
      el('span', { text: 'Routen in 3D auf ihrer Höhe' })]));
  }
  function setUnit(u) {
    settings.unit = u === 'ft' ? 'ft' : 'm'; saveSettings();
    Array.prototype.forEach.call($('unit-seg').querySelectorAll('button'), function (b) { b.setAttribute('aria-pressed', String(b.getAttribute('data-unit') === settings.unit)); });
    if (map) ['peaks', 'passes'].forEach(function (l) { if (map.getLayer(l)) map.setLayoutProperty(l, 'text-field', elevField()); });
    renderRouteList(); renderRouteCard(); closePopup();
    L.emit('unit', settings.unit);
  }

  /* ---------- Bedienfeld, Bereiche, Darstellung, Hinweis ---------- */
  var MORE_TABS = ['schulen', 'karte', 'konto', 'info'];          // hinter «Mehr»: die Leiste zeigt nur, was man unterwegs braucht
  var TABS = { gafor: 'GAFOR-Routen', wandern: 'Wandern', wetter: 'Flugwetter', plan: 'Routenplaner', flug: 'Flugmodus', schulen: 'Flugschulen', karte: 'Einstellungen', konto: 'Konto', info: 'Info und Quellen' };
  function tabTitle(id) { return id === 'wetter' && settings.mode === 'fuss' ? 'Wetter' : TABS[id]; }
  function markTabs() {
    Array.prototype.forEach.call(document.querySelectorAll('.tabs button'), function (b) {
      var on = b.getAttribute('data-tab') === settings.tab;
      b.setAttribute('aria-selected', String(on && settings.panel)); b.tabIndex = on ? 0 : -1;
    });
    var more = $('tab-more'), inMore = MORE_TABS.indexOf(settings.tab) >= 0;
    if (more) more.classList.toggle('on', inMore && settings.panel);
    Array.prototype.forEach.call(document.querySelectorAll('#more-menu [data-go]'), function (b) {
      if (b.getAttribute('data-go') === settings.tab && settings.panel) b.setAttribute('aria-current', 'true'); else b.removeAttribute('aria-current');
    });
  }
  function setPanel(open) {
    settings.panel = !!open; saveSettings();
    $('panel').classList.toggle('closed', !open);
    $('panel-open').hidden = !!open;
    markTabs();
    if (map) { var want = panelPadding(), cur = map.getPadding() || {}; if ((cur.left || 0) !== want.left) map.easeTo({ padding: want, duration: 250 }); }
    setTimeout(function () { if (selectedRoute) renderRouteCard(); L.emit('layout'); }, 260);
  }
  function setTab(id, opts) {
    if (!TABS[id] || !tabOk(id)) id = defaultTab();
    var same = settings.tab === id;
    settings.tab = id; saveSettings();
    Object.keys(TABS).forEach(function (t) { var sec = $('tab-' + t); if (sec) sec.hidden = t !== id; });
    $('panel-title').textContent = tabTitle(id);
    if (!(opts && opts.keep) && !settings.panel) setPanel(true);
    markTabs();
    if (!same || (opts && opts.keep)) L.emit('tab', id);
  }
  function isDark() {
    var t = document.documentElement.getAttribute('data-theme');
    if (t) return t === 'dark';
    return !!(window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches);
  }
  function setTheme(t) {
    var root = document.documentElement;
    if (t === 'light' || t === 'dark') { root.setAttribute('data-theme', t); store.set('theme', t); }
    else { root.removeAttribute('data-theme'); store.remove('theme'); t = 'auto'; }
    Array.prototype.forEach.call($('theme-seg').querySelectorAll('button'), function (b) { b.setAttribute('aria-pressed', String(b.getAttribute('data-theme-set') === t)); });
    L.emit('theme', isDark() ? 'dark' : 'light');
  }
  var noticeKind = '';
  function notice(text, kind) {
    $('notice-text').textContent = text; $('notice').hidden = !text; noticeKind = text ? (kind || '') : '';
  }
  /* Lagebild: Uhren und Sonnenzeiten (QNH, Föhn und Wetterstand füllt der Wetterteil) */
  function tickStrip() {
    var now = Date.now();
    $('st-utc').textContent = L.utcClock(now) + 'Z';
    var mini = $('st-utc-mini'); if (mini) mini.textContent = L.utcClock(now) + 'Z';
    $('st-lt').textContent = L.localClock(now);
  }
  function sunStrip() {
    var A = window.AlpiAero; if (!A || !map) return;
    var c = map.getCenter(), s = A.sunTimes(Date.now(), c.lat, c.lng);
    var t = function (ms) { return ms ? L.localClock(ms) : '–'; };
    $('st-sun').textContent = (s.rise && s.set) ? t(s.rise) + '–' + t(s.set) : '–';
    $('st-sun-cell').title = 'Kartenmitte, Schweizer Zeit: Sonnenaufgang ' + t(s.rise) + ', Sonnenuntergang ' + t(s.set) +
      '. Bürgerliche Dämmerung von ' + t(s.dawn) + ' bis ' + t(s.dusk) + ' (Tag im Sinn der Sichtflugregeln).';
  }
  /* ---------- Aufklappbare Bereiche: beim Start sind alle zu, so bleibt jede Seite kurz und übersichtlich. Was man aufklappt, bleibt offen,
   * bis man die Seite neu lädt. ('*' im Speicher: alle offen, für Prüfungen.) ---------- */
  var secState = store.get('sections', {}) || {};
  function secNote(d) {          // Kurzangabe rechts im Titel: wie viele Schalter des Bereichs an sind
    var x = d.querySelector('summary .sec-x[id]'); if (!x || x.getAttribute('data-own')) return;
    if (x.id === 'plan-ac-x') { x.textContent = (+$('plan-tas').value || 0) + ' kt · ' + int(+$('plan-alt').value || 0) + ' ft'; return; }
    var boxes = d.querySelectorAll('.sec-b input[type="checkbox"]'), n = 0, tops = 0;
    Array.prototype.forEach.call(boxes, function (b) {          // Unterpunkte (label.sub) zählen nicht: sie gelten nur, wenn ihr Hauptschalter an ist
      if (b.closest && b.closest('label.sub')) return;
      tops++; if (b.checked && !b.disabled) n++;
    });
    x.textContent = !tops ? '' : tops === 1 ? (n ? 'ein' : 'aus') : (n ? n + ' an' : 'aus');
  }
  var secNotes = debounce(function () { Array.prototype.forEach.call(document.querySelectorAll('details.sec[data-sec]'), secNote); }, 60);
  function setupSections() {
    var all = secState['*'] === true;          // alle offen und nichts merken
    Array.prototype.forEach.call(document.querySelectorAll('details.sec[data-sec]'), function (d) {
      var id = d.getAttribute('data-sec');
      d.open = all;
      d.addEventListener('toggle', function () { L.emit('section', id, d.open); });
      d.addEventListener('change', secNotes); d.addEventListener('input', secNotes);
    });
    ['overlay', 'show', 'routes3d', 'airspace3d', 'wx3d', 'wx-layer', 'webcams', 'gps', 'veil', 'trails', 'wxlive'].forEach(function (n) { L.on(n, secNotes); });
    L.onApp(function () { setTimeout(secNotes, 0); setTimeout(secNotes, 1500); watchRows(); });
  }
  function openSection(id) {
    var d = document.querySelector('details.sec[data-sec="' + id + '"]');
    if (d && !d.open) d.open = true;
    return d;
  }
  /* ---------- Jede Schalterzeile mit ihrem Zeichen: aus data-ic an der Zeile, sonst nach dem Schalter. Zeilen, die schon ein
   * Zeichen der Karte tragen (Markierungen, Farben der Lufträume, Hütten, Wegkategorien), bleiben, wie sie sind. ---------- */
  var ROW_IC = { 'trails-hike': 'sign', 'trails-ferrata': 'ladder', 'huts-on': 'hut', 'gps-on': 'nav', 'gps-trail': 'track', 'webcams-on': 'cam',
    'wx3d-on': 'cube', 'wx3d-fog': 'fog', 'wx3d-clouds': 'cloud', 'wx3d-rain': 'rain', 'wxlive-turb': 'turb', 'as3d-on': 'cyl',
    'wx-l-ap': 'sock', 'wx-l-radar': 'radar', 'wx-l-obs': 'thermo', 'wx-l-wind': 'wind', 'plan-wind': 'wind', veil: 'globe' };
  var OV_IC = { ctr: 'cyl', tma: 'cyl', cta: 'cyl', fiz: 'cyl', glp: 'peak', heli: 'heli' };
  function rowIcons() {
    Array.prototype.forEach.call(document.querySelectorAll('.checks > label:not([data-rk])'), function (lb) {
      lb.setAttribute('data-rk', '1');
      var input = lb.querySelector('input[type="checkbox"]');
      if (!input || lb.querySelector('.ico, .swatch, .hut-badge, .hk-sw, .rk')) return;
      var name = lb.getAttribute('data-ic') || ROW_IC[input.id] || OV_IC[input.getAttribute('data-ov')] || '';
      if (name) lb.insertBefore(el('span', { class: 'rk', 'aria-hidden': 'true' }, [L.icon(name)]), input.nextSibling);
    });
  }
  function watchRows() {
    rowIcons();
    var panel = $('panel'), t = null;
    if (!panel || typeof MutationObserver !== 'function') return;
    new MutationObserver(function () { if (!t) t = setTimeout(function () { t = null; rowIcons(); }, 30); }).observe(panel, { childList: true, subtree: true });
  }
  /* ---------- Disclaimer: Herkunft und Grenzen aller Angaben an einem Ort, nach Thema sortiert ----------
   * In der Oberfläche stehen keine langen Erklärungen zu Modellen und Quellen mehr, nur ein Knopf «Hinweise» (hintLink). Jedes Element
   * mit data-disc öffnet den Disclaimer beim genannten Thema (leer: von oben). */
  function openDisc(topic) {
    var d = $('disc'); if (!d) return false;
    closeMenus(false);
    if (!d.open) { try { d.showModal(); } catch (e) { d.setAttribute('open', ''); } }
    Array.prototype.forEach.call(d.querySelectorAll('.hit'), function (x) { x.classList.remove('hit'); });
    var t = topic ? $('disc-' + topic) : null, body = d.querySelector('.disc-body');
    if (t) { t.classList.add('hit'); body.scrollTop = Math.max(0, t.offsetTop - 6); } else body.scrollTop = 0;
    L.emit('disc', topic || '');
    return true;
  }
  function closeDisc() { var d = $('disc'); if (d && d.open) { if (d.close) d.close(); else d.removeAttribute('open'); } }
  function hintLink(topic, text) {
    return el('button', { type: 'button', class: 'hint-link', 'data-disc': topic || '', title: 'Herkunft und Grenzen der Angabe im Disclaimer', text: text || 'Hinweise' });
  }
  function setupDisc() {
    document.addEventListener('click', function (ev) {
      var b = ev.target && ev.target.closest ? ev.target.closest('[data-disc]') : null;
      if (!b) return;
      ev.preventDefault(); ev.stopPropagation();
      openDisc(b.getAttribute('data-disc'));
    });
    var d = $('disc'); if (!d) return;
    $('disc-close').addEventListener('click', closeDisc);
    d.addEventListener('click', function (ev) { if (ev.target === d) closeDisc(); });          // ein Klick neben die Karte schliesst
    $('disc-src').addEventListener('click', function () {
      closeDisc(); setPanel(true); setTab('info');
      var sec = openSection('i-src'); if (sec) setTimeout(function () { sec.scrollIntoView({ block: 'start' }); }, 50);
    });
  }
  /* ---------- Auswahlmenüs: ein Knopf mit aria-haspopup="menu" öffnet das Menü, das aria-controls nennt ---------- */
  function menuOf(btn) { var id = btn.getAttribute('aria-controls'); return id ? $(id) : null; }
  function closeMenus(refocus) {
    var any = false;
    Array.prototype.forEach.call(document.querySelectorAll('[aria-haspopup="menu"][aria-expanded="true"]'), function (b) {
      var m = menuOf(b); if (m) m.hidden = true;
      b.setAttribute('aria-expanded', 'false'); any = true;
      if (refocus) { try { b.focus({ preventScroll: true }); } catch (e) { b.focus(); } }
    });
    return any;
  }
  function setStrip(open) {
    var strip = $('strip'), t = $('strip-toggle'); if (!strip || !t) return false;
    var was = strip.classList.contains('open');
    strip.classList.toggle('open', !!open); t.setAttribute('aria-expanded', String(!!open));
    return was;
  }
  function setupMenus() {
    Array.prototype.forEach.call(document.querySelectorAll('[aria-haspopup="menu"][aria-controls]'), function (b) {
      var m = menuOf(b); if (!m) return;
      b.addEventListener('click', function (ev) {
        var open = b.getAttribute('aria-expanded') === 'true';
        closeMenus(false);
        if (open) return;
        m.hidden = false; b.setAttribute('aria-expanded', 'true');
        var first = m.querySelector('[role="menuitem"]:not([disabled])');
        if (first && ev.detail === 0) first.focus();          // mit der Tastatur geöffnet: gleich im Menü weiter
      });
      m.addEventListener('click', function (ev) { if (ev.target.closest && ev.target.closest('[role="menuitem"]')) closeMenus(false); });
      m.addEventListener('keydown', function (ev) {
        var items = Array.prototype.slice.call(m.querySelectorAll('[role="menuitem"]:not([disabled])')), i = items.indexOf(document.activeElement);
        if (ev.key === 'ArrowDown' || ev.key === 'ArrowUp') {
          ev.preventDefault();
          var n = items[(i + (ev.key === 'ArrowDown' ? 1 : items.length - 1)) % items.length]; if (n) n.focus();
        } else if (ev.key === 'Escape') { ev.stopPropagation(); closeMenus(true); }
      });
    });
    document.addEventListener('pointerdown', function (ev) {
      var t = ev.target; if (!t || !t.closest) return;
      if (!t.closest('.menu') && !t.closest('[aria-haspopup="menu"]')) closeMenus(false);
      if (!t.closest('#strip') && !t.closest('#strip-toggle')) setStrip(false);
    }, true);
    // «Mehr» am Handy: die drei selteneren Bereiche und die Darstellung
    Array.prototype.forEach.call(document.querySelectorAll('#more-menu [data-go]'), function (b) {
      b.addEventListener('click', function () {
        var id = b.getAttribute('data-go');
        if (settings.tab === id && settings.panel) setPanel(false); else setTab(id);
      });
    });
    var mt = $('more-theme'); if (mt) mt.addEventListener('click', function () { setTheme(isDark() ? 'light' : 'dark'); });
    // Einstellungen: der Weg zu den Ebenen, die jetzt alle im Kartenmenü stehen
    var kl = $('k-layers'); if (kl) kl.addEventListener('click', function () { if (window.AlpiMapMenu) { if (!wide()) setPanel(false); window.AlpiMapMenu.open(); } });
    // Lagebild: am Handy klappt es unter dem Suchfeld auf
    var st = $('strip-toggle');
    if (st) st.addEventListener('click', function () { setStrip(!$('strip').classList.contains('open')); });
  }
  /* ---------- Maustasten auf der Karte ----------
   * Vorgabe wie bei MapLibre und den meisten Karten: links verschiebt, rechts (oder Ctrl + links) dreht und neigt. Wer es umgekehrt
   * will, stellt im Reiter «Karte» bei «Maus» auf «Links dreht»: dann dreht und neigt links, rechts (oder Ctrl + links) verschiebt.
   * Dazu wird nur die Frage ausgetauscht, mit welcher Taste eine Bewegung beginnen darf; Umschalt + links bleibt das Zoomfenster,
   * der Touchscreen ist nicht betroffen. */
  var MOUSE_SWAP = {
    mousePan: function (e) { return (e.button === 2 && !e.ctrlKey) || (e.button === 0 && e.ctrlKey && !e.shiftKey); },
    mouseRotate: function (e) { return e.button === 0 && !e.ctrlKey && !e.shiftKey; },
    mousePitch: function (e) { return e.button === 0 && !e.ctrlKey && !e.shiftKey; }
  };
  function applyMouse() {
    var h = map && map.handlers && map.handlers._handlersById, n = 0; if (!h) return false;
    var swap = settings.mouse !== 'schieben';
    Object.keys(MOUSE_SWAP).forEach(function (id) {
      var m = h[id] && h[id]._moveStateManager;
      if (!m || typeof m._correctEvent !== 'function') return;
      if (!m._alpiOrig) m._alpiOrig = m._correctEvent;
      m._correctEvent = swap ? MOUSE_SWAP[id] : m._alpiOrig; n++;
    });
    return n === 3;
  }
  function markMouse() {
    var seg = $('mouse-seg');
    if (seg) Array.prototype.forEach.call(seg.querySelectorAll('button'), function (b) { b.setAttribute('aria-pressed', String(b.getAttribute('data-mouse') === settings.mouse)); });
  }
  function setMouse(mode) {
    settings.mouse = mode === 'schieben' ? 'schieben' : 'drehen'; saveSettings();
    applyMouse(); markMouse();
    L.emit('mouse', settings.mouse);
  }

  function setupChrome() {
    setupSections(); setupMenus(); setupDisc();
    $('panel-close').addEventListener('click', function () { setPanel(false); });
    $('panel-open').addEventListener('click', function () { setPanel(true); });
    $('rail-home').addEventListener('click', function () { goHome(true); });
    $('notice-close').addEventListener('click', function () { if (noticeKind === 'artifact') store.set('hint-artifact', true); notice(''); });
    var tabs = Array.prototype.slice.call(document.querySelectorAll('.tabs button'));
    tabs.forEach(function (b, i) {
      b.addEventListener('click', function () {
        var id = b.getAttribute('data-tab');
        if (settings.tab === id && settings.panel) setPanel(false); else setTab(id);
      });
      b.addEventListener('keydown', function (ev) {
        var fwd = ev.key === 'ArrowRight' || ev.key === 'ArrowDown', back = ev.key === 'ArrowLeft' || ev.key === 'ArrowUp';
        if (!fwd && !back) return;
        ev.preventDefault();
        var shown = tabs.filter(function (t) { return !t.hidden; }), k = shown.indexOf(b);
        var n = shown[(k + (fwd ? 1 : shown.length - 1)) % shown.length];
        setTab(n.getAttribute('data-tab')); n.focus();
      });
    });
    if (!wide()) settings.panel = false;
    setTab(settings.tab, { keep: true });
    $('panel').classList.toggle('closed', !settings.panel);
    $('panel-open').hidden = settings.panel;
    markTabs();
    // Darstellung
    var savedTheme = store.get('theme', null);
    Array.prototype.forEach.call($('theme-seg').querySelectorAll('button'), function (b) {
      b.setAttribute('aria-pressed', String(b.getAttribute('data-theme-set') === (savedTheme || 'auto')));
      b.addEventListener('click', function () { setTheme(b.getAttribute('data-theme-set')); });
    });
    $('theme-btn').addEventListener('click', function () { setTheme(isDark() ? 'light' : 'dark'); });
    // Lagebild
    tickStrip(); setInterval(tickStrip, 5000);
    ['st-qnh-cell', 'st-foehn-cell', 'st-wx-cell'].forEach(function (id) { $(id).addEventListener('click', function () { setStrip(false); setTab('wetter'); }); });
    $('about-version').textContent = 'Datenstand der Markierungen und Routen: ' + DATA.generated.split('-').reverse().join('.') + '. ' +
      DATA.airports.length + ' Flugplätze, ' + DATA.peaks.length + ' Gipfel, ' + DATA.passes.length + ' Pässe, ' +
      DATA.places.filter(function (p) { return p.rank; }).length + ' Orte, ' + (DATA.lakes || []).length + ' Seen, ' + DATA.routes.length + ' Routen.';
    document.addEventListener('keydown', function (ev) {
      if (ev.key === 'Escape') {
        if (document.body.classList.contains('flying')) return;        // der Flugmodus fängt Esc selber ab
        if (closeMenus(true)) return;
        if (setStrip(false)) return;
        var esc = { handled: false }; L.emit('escape', esc); if (esc.handled) return;          // Suchfenster, Kartenauswahl, Routenplaner
        if (popup || card) { closePopup(); return; }
        if (selectedRoute) selectRoute(null);
      }
    });
    window.addEventListener('resize', debounce(function () { if (selectedRoute) renderRouteCard(); L.emit('layout'); }, 150));
  }

  /* ---------- Suche ---------- */
  var index = [];          // das Suchfenster selbst baut search.js
  function buildIndex() {
    DATA.airports.forEach(function (a) {
      index.push({ kind: 'Flugplatz', name: a.icao + '  ' + a.name, extra: int(a.elev_ft) + ' ft', n: norm(a.icao + ' ' + a.name), w: 0, go: function () { flyToPoint(a.lon, a.lat, 12); openAirport(a); },
        pt: { lon: a.lon, lat: a.lat, name: a.icao + ' ' + a.name, id: a.icao, kind: 'airport', elev_m: a.elev_ft / M2FT } });
    });
    DATA.routes.forEach(function (r) {
      index.push({ kind: r.kind === 'gafor' ? 'GAFOR-Route' : 'Passroute', name: r.id + '  ' + r.name, extra: '', n: norm(r.id + ' ' + r.name + ' ' + r.via.join(' ')), w: 1,
        go: function () { setTab('gafor'); selectRoute(r.id, { reveal: true }); } });
    });
    var ptOf = function (p, kind) { return { lon: p.lon, lat: p.lat, name: p.name, kind: kind, elev_m: (p.elev_m === null || p.elev_m === undefined) ? null : p.elev_m }; };
    DATA.peaks.forEach(function (p) { index.push({ kind: 'Gipfel', name: p.name, extra: elevLabel(p.elev_m), elev: p.elev_m, n: norm(p.name), w: 2, pt: ptOf(p, 'peak'), go: function () { flyToPoint(p.lon, p.lat, 12.2); openPoi('peak', p); } }); });
    DATA.passes.forEach(function (p) { index.push({ kind: 'Pass', name: p.name, extra: elevLabel(p.elev_m), elev: p.elev_m, n: norm(p.name), w: 2, pt: ptOf(p, 'pass'), go: function () { flyToPoint(p.lon, p.lat, 12.2); openPoi('pass', p); } }); });
    DATA.places.forEach(function (p) { index.push({ kind: 'Ort', name: p.name, extra: '', n: norm(p.name), w: 3 + (p.rank || 3) / 10, pt: ptOf(p, 'place'), go: function () { flyToPoint(p.lon, p.lat, 11.5); openPoi('place', p); } }); });
    (DATA.lakes || []).forEach(function (l) {
      index.push({ kind: 'See', name: l.name, extra: (l.area >= 10 ? Math.round(l.area) : String(l.area).replace('.', ',')) + ' km²', n: norm(l.name), w: 4, go: function () { flyToLake(l); } });
    });
  }
  function flyToLake(l) {
    if (!wide()) setPanel(false);
    var x0 = 180, y0 = 90, x1 = -180, y1 = -90;
    l.ring.forEach(function (c) { x0 = Math.min(x0, c[0]); y0 = Math.min(y0, c[1]); x1 = Math.max(x1, c[0]); y1 = Math.max(y1, c[1]); });
    closePopup();
    kam.fit([[x0, y0], [x1, y1]], { padding: { top: 90, right: 70, bottom: 90, left: 70 }, pitch: 45, bearing: 0, maxZoom: 12.5 }, 1900);
  }
  function flyToPoint(lon, lat, zoom) {
    if (!wide()) setPanel(false);
    kam.fly({ center: [lon, lat], zoom: Math.max(map.getZoom(), zoom), pitch: Math.max(map.getPitch(), 55) });
  }
  function localSearch(q, onlyPoints, limit) {
    var n = norm(q); if (!n) return [];
    var out = [];
    index.forEach(function (it) {
      if (onlyPoints && !it.pt) return;
      var pos = it.n.indexOf(n); if (pos < 0) return;
      var score = (it.n === n ? 0 : pos === 0 ? 1 : it.n.indexOf(' ' + n) >= 0 ? 2 : 3) * 10 + it.w;
      out.push({ it: it, score: score });
    });
    out.sort(function (a, b) { return a.score - b.score || a.it.name.localeCompare(b.it.name, 'de'); });
    return out.slice(0, limit || 7).map(function (o) { return o.it; });
  }
  /* Ortssuche bei swisstopo: liefert Treffer mit Koordinaten */
  function swisstopoSearch(q, signal) {
    if (!swisstopoOk || q.length < 3) return Promise.resolve([]);
    return fetch('https://api3.geo.admin.ch/rest/services/api/SearchServer?type=locations&origins=gazetteer,gg25&sr=4326&limit=8&lang=de&searchText=' + encodeURIComponent(q),
      { credentials: 'omit', signal: signal })
      .then(function (r) { return r.ok ? r.json() : null; })
      .then(function (j) {
        if (!j || !Array.isArray(j.results)) return [];
        var out = [];
        j.results.forEach(function (res) {
          var a = res.attrs || {}; if (typeof a.lat !== 'number' || typeof a.lon !== 'number') return;
          var label = String(a.label || '');
          var mk = label.match(/<i>([^<]*)<\/i>/), mn = label.match(/<b>([^<]*)<\/b>/);
          var plain = label.replace(/<[^>]*>/g, '').replace(/\s+/g, ' ').trim();
          var name = (mn ? mn[1] : plain).trim(); if (!name) return;
          var rest = plain.replace(mk ? mk[1] : '', '').replace(name, '').replace(/^[\s\-–]+|[\s\-–]+$/g, '').trim();
          var kind = mk ? mk[1].trim() : (a.origin === 'gg25' ? 'Gemeinde' : 'Ort');
          out.push({ kind: kind.length > 12 ? kind.slice(0, 11) + '.' : kind, fullKind: kind, name: name, extra: rest.length > 22 ? rest.slice(0, 21) + '…' : rest, rest: rest,
            n: norm(name), w: 9, pt: { lon: a.lon, lat: a.lat, name: name, kind: 'place', elev_m: null } });
        });
        return out;
      });
  }
  /* Stecknadel für einen Treffer, der keine eigene Markierung auf der Karte hat */
  function searchPin(lon, lat) {
    if (searchMarker) { searchMarker.remove(); searchMarker = null; }
    if (lon === null || lon === undefined) return;
    searchMarker = new maplibregl.Marker({ element: el('div', { class: 'pin' }), anchor: 'bottom-left', offset: [0, 0] }).setLngLat([lon, lat]).addTo(map);
  }

  /* ---------- Karte: Bedienelemente und Ereignisse ---------- */
  function ButtonControl(defs, cls) { this.defs = defs; this.cls = cls || ''; }
  ButtonControl.prototype.onAdd = function () {
    var box = el('div', { class: 'maplibregl-ctrl maplibregl-ctrl-group' + (this.cls ? ' ' + this.cls : '') });
    this.defs.forEach(function (d) {
      var b = el('button', { type: 'button', title: d.title, 'aria-label': d.title, class: d.text ? 'txt' : '' });
      if (d.text) b.textContent = d.text;
      if (d.svg) { b.appendChild(d.svg()); }
      b.addEventListener('click', function () { d.run(b); });
      if (d.init) d.init(b);
      box.appendChild(b);
    });
    this.box = box; return box;
  };
  ButtonControl.prototype.onRemove = function () { if (this.box && this.box.parentNode) this.box.parentNode.removeChild(this.box); };
  function iconHome() {
    var s = svgEl('svg', { viewBox: '0 0 24 24', fill: 'none', stroke: '#0f1c2e', 'stroke-width': '2', 'stroke-linecap': 'round', 'stroke-linejoin': 'round' });
    s.appendChild(svgEl('path', { d: 'M4 11.5 12 5l8 6.5' })); s.appendChild(svgEl('path', { d: 'M6.5 10v9h11v-9' }));
    return s;
  }

  var HIT = ['airports', 'peaks', 'passes', 'places-major', 'places', 'route-shield-gafor', 'route-shield-pass', 'route-line-gafor', 'route-line-pass'];
  var EXTRA_HIT = [];          // Ebenen anderer Teile (Wetterstationen, Wegpunkte), über denen der Zeiger zur Hand wird
  var EXTRA_TEST = [];         // dasselbe für Dinge, die keine Kartenebene sind (Lufträume in der Luft): Funktionen (Bildpunkt) -> wahr oder falsch
  /* Liegt unter dem Zeiger etwas Anklickbares? Eine einzige Suche über alle Ebenen (jede weitere kostete wieder Abfragen der Grafikkarte),
   * erst danach die Bänder und Körper in der Luft. */
  function hoverAt(point) {
    var layers = HIT.filter(function (l) { return map.getLayer(l); })
      .concat(EXTRA_HIT.filter(function (l) { return map.getLayer(l) && map.getLayoutProperty(l, 'visibility') !== 'none'; }));
    if (layers.length && map.queryRenderedFeatures([[point.x - 7, point.y - 7], [point.x + 7, point.y + 7]], { layers: layers }).length) return true;
    var air = in3d() ? R3.hit(point, { groups: ['sel', 'gafor'] }) : null;
    if (air && routeById[air.id]) return true;
    return EXTRA_TEST.some(function (fn) { try { return !!fn(point); } catch (e) { return false; } });
  }
  function hitAt(point) {
    var layers = HIT.filter(function (l) { return map.getLayer(l); });
    var box = [[point.x - 6, point.y - 6], [point.x + 6, point.y + 6]];
    var feats = map.queryRenderedFeatures(box, { layers: layers });
    feats.sort(function (a, b) { return HIT.indexOf(a.layer.id) - HIT.indexOf(b.layer.id); });
    var top = feats[0] || null;
    if (top && HIT.indexOf(top.layer.id) < 7) return top;          // Markierungen und Routenschilder liegen zuoberst
    var air = in3d() ? R3.hit(point, { groups: ['sel', 'gafor'] }) : null;      // Band einer Route in der Luft
    if (air && routeById[air.id]) return { layer: { id: 'route-3d' }, properties: { id: air.id } };
    return top;
  }
  /* Ort im Gelände unter einem Bildpunkt. MapLibre liest ihn aus einem Hilfsbild des Geländes. Nach einem Kamerasprung (Suche, Route wählen,
   * Flug) gehört dieses Bild manchmal noch zum alten Ausschnitt: dann läge der Ort auf Meereshöhe hinter dem Hang statt am Hang.
   * Darum das Hilfsbild als veraltet melden, bevor gelesen wird. */
  function stalePick() { var f = map && map.painter && map.painter.terrainFacilitator; if (dem && f && map.terrain) { f.depthDirty = true; return true; } return false; }
  function groundAt(point, fallback) {
    try { if (stalePick()) return map.unproject(point); } catch (e) { /* dann der Ort, den MapLibre geliefert hat */ }
    return fallback;
  }
  /* Ort unter einem Bildpunkt: MapLibre liest ihn aus einem Hilfsbild des Geländes, Bildpunkt für Bildpunkt, und jede dieser Abfragen wartet
   * auf die Grafikkarte. Eine einzige Suche unter dem Zeiger (queryRenderedFeatures) fragt dieselben vier Ecken für jede Datenquelle neu ab:
   * das waren rund fünfzig Abfragen je Mausbewegung, und die Karte stockte, sobald sich der Zeiger über ihr bewegte. Darum merkt sich die
   * Karte die Antworten, solange das Hilfsbild dasselbe ist. Jedes Neuzeichnen des Hilfsbilds (andere Kamera, neue Geländekacheln, als
   * veraltet gemeldet) zählt den Stand hoch und leert das Gedächtnis: die Antworten sind dieselben wie ohne. */
  var pickStats = { read: 0, memo: 0, tests: 0, flat: 0 }, flatPick = 0;
  /* Der Ort unter einem Bildpunkt auf der Ebene durch die Kartenmitte: gerechnet, ohne die Grafikkarte auszulesen */
  function flatCoord(pt) {
    var tr = map.transform;
    if (!tr || typeof tr.screenPointToMercatorCoordinateAtZ !== 'function') return null;
    try { return tr.screenPointToMercatorCoordinateAtZ(pt, maplibregl.MercatorCoordinate.fromLngLat(tr.center, tr.elevation || 0).z); } catch (e) { return null; }
  }
  /* Die Massstabsbalken messen bei jedem Bild einer Bewegung die Strecke zwischen zwei Bildpunkten neben der Kartenmitte. Mit Gelände las die
   * Karte dafür jedes Mal zweimal die Grafikkarte aus und zeichnete vorher das Hilfsbild neu: bei jedem Schieben, Drehen, Zoomen und jeder
   * Fahrt der Kamera. Für den Massstab genügt die Ebene durch die Kartenmitte, sie liegt dort auf dem Gelände. */
  function flatScale(ctl) {
    var orig = ctl && ctl._onMove;
    if (typeof orig !== 'function') return ctl;
    ctl._onMove = function () { flatPick++; try { return orig.apply(this, arguments); } finally { flatPick--; } };
    return ctl;
  }
  function cachePicks() {
    var P = map && map.painter, T = map && map.terrain;
    if (!P || !P.drawFunctions || typeof P.drawFunctions.terrainCoords !== 'function' || typeof P.maybeDrawDepth !== 'function' || typeof P.maybeDrawCoords !== 'function') return;
    if (!P.__alpiGen) {
      var df = P.drawFunctions, gen = { n: 0 };
      P.__alpiGen = gen;
      P.drawFunctions = Object.assign({}, df, { terrainCoords: function () { gen.n++; return df.terrainCoords.apply(df, arguments); } });
    }
    if (!T || T.__alpiPick || typeof T.pointCoordinate !== 'function') return;
    var orig = T.pointCoordinate, memo = {}, at = -1, held = 0;
    T.__alpiPick = true;
    T.pointCoordinate = function (pt) {
      if (flatPick) { var fc = flatCoord(pt); if (fc) { pickStats.flat++; return fc; } }
      var painter = this.painter;
      painter.maybeDrawDepth(true); painter.maybeDrawCoords();          // das Hilfsbild auf den Stand bringen, wie es das Original als Erstes tut
      if (P.__alpiGen.n !== at || held > 3000) { at = P.__alpiGen.n; memo = {}; held = 0; }
      var k = Math.round(pt.x * painter.pixelRatio / devicePixelRatio) + ':' + Math.round(pt.y * painter.pixelRatio / devicePixelRatio), c = memo[k];
      if (c === undefined) { c = memo[k] = orig.call(this, pt) || null; held++; pickStats.read++; } else pickStats.memo++;
      return c ? new c.constructor(c.x, c.y, c.z) : c;          // eine eigene Kopie: wer sie verändert, verändert das Gedächtnis nicht
    };
  }
  function setupMapEvents() {
    cachePicks(); map.on('terrain', cachePicks);          // jedes neue Gelände (auch nach dem Regler «Überhöhung») bekommt das Gedächtnis
    map.on('moveend', function () { if (stalePick()) map.triggerRepaint(); });          // auch die Anzeige unter dem Zeiger liest dann wieder das richtige Gelände
    map.on('click', function (e) {
      if (document.body.classList.contains('flying')) return;
      var f = hitAt(e.point), here = groundAt(e.point, e.lngLat);
      var oe = e.originalEvent, touch = !!(oe && (oe.pointerType === 'touch' || /^touch/.test(oe.type || '') || (oe.sourceCapabilities && oe.sourceCapabilities.firesTouchEvents)));
      var ev = { lngLat: here, point: e.point, feature: f, handled: false, target: oe ? oe.target : null, touch: touch };
      L.emit('map-click', ev); if (ev.handled) return;
      if (!f) { openPosition(here); return; }
      var p = f.properties, id = f.layer.id;
      if (id === 'airports') openAirport(DATA.airports[p.idx]);
      else if (id === 'peaks') openPoi('peak', DATA.peaks[p.idx]);
      else if (id === 'passes') openPoi('pass', DATA.passes[p.idx]);
      else if (id === 'places' || id === 'places-major') openPoi('place', DATA.places[p.idx]);
      else { closePopup(); setTab('gafor'); selectRoute(p.id, { fly: false, reveal: true }); }
    });
    /* Unter dem Zeiger: die Anzeige (Ort und Höhe) folgt jedem Bild, die Suche nach etwas Anklickbarem läuft höchstens alle 90 ms und noch
     * einmal, wenn der Zeiger steht. Solange eine Maustaste gedrückt ist oder die Karte fährt, sucht niemand: dann wird geschoben oder gedreht. */
    var pending = null, raf = 0, lastTest = 0, testTimer = 0, HOVER_MS = 90;
    var test = function () {
      clearTimeout(testTimer); testTimer = 0;
      var e = pending; if (!e || !map) return;
      if (map.isMoving() || (e.originalEvent && e.originalEvent.buttons)) return;
      lastTest = Date.now(); pickStats.tests++;
      map.getCanvas().style.cursor = hoverAt(e.point) ? 'pointer' : '';
    };
    var update = function () {
      raf = 0; if (!pending) return;
      var e = pending, down = !!(e.originalEvent && e.originalEvent.buttons);
      if (!down) showReadout(e.lngLat);
      if (down || map.isMoving()) return;
      var wait = HOVER_MS - (Date.now() - lastTest);
      if (wait <= 0) test(); else if (!testTimer) testTimer = setTimeout(test, wait);
    };
    map.on('mousemove', function (e) { pending = e; if (!raf) raf = window.requestAnimationFrame(update); });
    map.on('moveend', function () { if (pending && !testTimer) testTimer = setTimeout(test, HOVER_MS); });          // nach einer Fahrt liegt unter dem Zeiger etwas anderes
    map.on('moveend', debounce(sunStrip, 400)); sunStrip(); setInterval(sunStrip, 600000);
    map.on('mouseout', function () { map.getCanvas().style.cursor = ''; });
    /* Die Karte rechnet die Lage eines Auskunftsfensters nur während einer Bewegung neu. Lädt das Gelände erst danach, hebt sich die Kamera
     * auf die Höhe des Geländes, ohne dass sich die Karte bewegt: das Fenster stünde dann in geneigter Ansicht neben seinem Punkt.
     * Darum folgt es bei jedem Bild, solange die Karte still steht. */
    map.on('render', function () { if (popup && popup.isOpen() && !map.isMoving()) popup.setLngLat(popup.getLngLat()); });
    map.on('movestart', function (e) { if (e && e.originalEvent) popupUser = true; });
    map.on('movestart', function (e) { if (!e || (!e.alpiLift && e.alpiFrame !== frameSeq)) frameSeq++; });          // eine andere Fahrt: das Einpassen einer Strecke endet
    // ist die Karte anderswohin gefahren (Suche, Sprung, Route einpassen), bleibt ein Fenster, das schon im Bild stand, zurück und holt
    // die Karte nicht wieder zu sich. Ein Fenster, das abseits aufgeht, rückt fitPopup erst ins Bild.
    map.on('moveend', function () { if (!popup || popupUser || lifting) return; if (popupInView()) popupSeen = true; else if (popupSeen) popupUser = true; });
    map.on('movestart', function (e) { if (!e || !e.alpiLift) lifts = 0; });          // eine neue Fahrt: die Höhe darf wieder nachgeführt werden
    map.on('movestart', function (e) { if (e && e.originalEvent) { glideEnd(); landed = null; } });          // von Hand bewegt: die Fahrt ist vorbei
    map.on('moveend', function () { glideEnd(); groundWait = 0; });
    map.on('moveend', groundSoon);
    map.on('idle', groundSoon);          // alles geladen: spätestens jetzt stimmt die Höhe der Karte
    map.transformCameraUpdate = glideFrame;
    // Finger oder Maustaste auf der Karte: siehe grabbed. Losgelassen ohne Bewegung (ein Klick) holt die Nachführung nach.
    var pointers = {};
    map.getCanvasContainer().addEventListener('pointerdown', function (ev) { pointers[ev.pointerId] = 1; grabbed = Object.keys(pointers).length; }, true);
    ['pointerup', 'pointercancel'].forEach(function (t) {
      window.addEventListener(t, function (ev) { if (!pointers[ev.pointerId]) return; delete pointers[ev.pointerId]; grabbed = Object.keys(pointers).length; if (!grabbed) groundSoon(); }, true);
    });
    window.addEventListener('blur', function () { if (grabbed) { pointers = {}; grabbed = 0; groundSoon(); } });
    map.on('sourcedata', function (e) { if (e && e.sourceId === 'dem' && e.tile) groundSoon(); });
    map.on('error', function (e) {
      // Kacheln ausserhalb der Abdeckung oder ein Dienst, der gerade nicht antwortet: kein Abbruch
      if (window.console && e && e.error && !/AJAXError|Failed to fetch|NetworkError|aborted|404|400|Load failed|tile/i.test(String(e.error.message || e.error))) console.warn('AlpiNav:', e.error);
    });
  }
  function showReadout(lngLat) {
    $('ro-pos').textContent = coordText(lngLat.lng, lngLat.lat);
    var h = terrainAt(lngLat), box = $('ro-elev'); clear(box);
    if (h === null) box.appendChild(el('b', { text: '–' }));
    else { box.appendChild(document.createTextNode('Gelände ca. ')); box.appendChild(el('b', { text: elevBoth(h) })); }
  }

  /* ---------- Start ---------- */
  function registerProtocols() {
    if (window.AlpiTiles && window.AlpiTiles.usable()) window.AlpiTiles.register(maplibregl);
    maplibregl.addProtocol('alpinav-glyphs', function (params) {
      var key = params.url.replace('alpinav-glyphs://', '');
      try { key = decodeURIComponent(key); } catch (e) { /* unverändert */ }
      var b64 = (window.ALPINAV_GLYPHS || {})[key];
      return Promise.resolve({ data: b64 ? b64ToBuffer(b64) : new ArrayBuffer(0) });
    });
    if (OWN_DEM) {
      // Kacheln liegen als eigene Dateien neben der Seite. Was ausserhalb der Abdeckung einer Zoomstufe liegt, wird abgelehnt;
      // die Karte nimmt dort von selbst die gröbere Stufe darüber.
      var demBase = OWN_DEM.base;
      try { demBase = new URL(OWN_DEM.base, document.baseURI).href; } catch (e) { /* relativer Pfad bleibt */ }
      maplibregl.addProtocol('alpinav-dem', function (params, abortController) {
        var key = params.url.replace('alpinav-dem://', ''), p = key.split('/');
        var r = OWN_DEM.ranges[p[0]], x = +p[1], y = +p[2];
        if (!r || x < r[0] || x > r[2] || y < r[1] || y > r[3]) {
          var miss = new Error('Kachel nicht vorhanden'); miss.status = 404;      // 404: die Karte meldet keinen Fehler und lädt die Stufe darüber
          return Promise.reject(miss);
        }
        return fetch(demBase + key + '.' + (OWN_DEM.ext || 'webp'), { signal: abortController ? abortController.signal : undefined })
          .then(function (res) {
            if (!res.ok) { var bad = new Error('Kachel ' + key + ': ' + res.status); bad.status = res.status; throw bad; }
            return res.arrayBuffer();
          })
          .then(function (buf) { return { data: buf }; });
      });
    }
  }

  /* ---------- Dienste, die beim Start nicht geantwortet haben, später nochmals prüfen ---------- */
  var SWISSTOPO_PROBE = 'https://wmts.geo.admin.ch/1.0.0/ch.swisstopo.pixelkarte-farbe/default/current/3857/7/66/45.jpeg';
  var NO_DEM_TEXT = 'Das 3D-Gelände ist im Moment nicht erreichbar, die Karte wird flach gezeigt.';
  function swisstopoBack() {
    swisstopoOk = true;
    BASEMAPS.forEach(function (b) { if (b.layer && map.getSource('bm-' + b.id)) { try { map.refreshTiles('bm-' + b.id); } catch (e) { /* noch nichts geladen */ } } });
    OVERLAYS.forEach(function (o) { if (map.getSource('ov-' + o.id)) { try { map.refreshTiles('ov-' + o.id); } catch (e) { /* noch nichts geladen */ } } });
    var want = basemapWanted;
    if (want) {
      setBasemap(want);
      var input = document.querySelector('#basemaps input[value="' + want + '"]');
      if (input) input.checked = true;
    } else if (map.getLayer('lake-labels')) {
      map.setLayoutProperty('lake-labels', 'visibility', lakeLabelVis());
    }
    if (noticeKind === 'swisstopo') { if (dem) notice(''); else notice(NO_DEM_TEXT, 'dem'); }
  }
  function recheckServices() {
    if (swisstopoOk && dem) return;
    var tries = 0, timer = 0, demHint = false;
    var again = function () {
      clearTimeout(timer);
      if ((swisstopoOk && (dem || demHint)) || tries++ >= 10) return;
      var jobs = [];
      if (!swisstopoOk) jobs.push(probe(SWISSTOPO_PROBE, 8000).then(function (ok) { if (ok && !swisstopoOk) swisstopoBack(); }));
      if (!dem && !demHint) {
        jobs.push(pickDem().then(function (d) {
          if (!d || d.embedded || demHint) return;
          demHint = true;
          notice('Das 3D-Gelände ist jetzt erreichbar. Bitte die Seite neu laden, dann erscheint die Karte in 3D.', 'dem');
        }));
      }
      Promise.all(jobs).then(function () { timer = setTimeout(again, 15000 + tries * 5000); });
    };
    timer = setTimeout(again, 12000);
    window.addEventListener('online', function () { tries = 0; again(); });
  }

  function start(pickedDem, swisstopoReachable) {
    dem = pickedDem; swisstopoOk = swisstopoReachable && !ARTIFACT;
    if (!swisstopoOk && dem && settings.basemap !== 'relief') { basemapWanted = settings.basemap; settings.basemap = 'relief'; }
    registerProtocols();
    setupChrome(); setupGafor(); setupMapTab(); buildIndex();

    var hasHash = /^#\d/.test(window.location.hash || '');
    var useHash = false;
    try { useHash = window.top === window.self; } catch (e) { useHash = false; }
    map = new maplibregl.Map({
      container: 'map', style: buildStyle(),
      center: [8.23, 46.62], zoom: 7.2, pitch: 0, bearing: 0,
      minZoom: 5.6, maxZoom: ARTIFACT ? 13.4 : 17, maxPitch: 80,
      maxBounds: ARTIFACT ? [[2.2, 42.4], [14.3, 51.0]] : [[0.8, 41.6], [15.9, 51.6]],          // in der Höhe grosszügig: auf einem hohen Handybildschirm hat sonst nicht die ganze Schweiz Platz
      hash: useHash, attributionControl: false, fadeDuration: 150, cancelPendingTileRequestsWhileZooming: true, pixelRatio: mapRatio()
    });
    var ratioNow = mapRatio();
    window.addEventListener('resize', function () { var r = mapRatio(); if (r !== ratioNow) { ratioNow = r; try { map.setPixelRatio(r); } catch (e) { /* bleibt wie es ist */ } } });
    maskMap();
    var attrib = new maplibregl.AttributionControl({ compact: true }), scaleKm = flatScale(new maplibregl.ScaleControl({ unit: 'metric', maxWidth: 110 }));
    map.addControl(attrib, 'bottom-right');          // Quellen hinter dem Knopf «i»: am grossen Bildschirm beim Start offen, nach der ersten Bewegung der Karte eingeklappt
    map.addControl(scaleKm, 'bottom-right');
    map.addControl(flatScale(new maplibregl.ScaleControl({ unit: 'nautical', maxWidth: 110 })), 'bottom-right');
    if (scaleKm._container) scaleKm._container.classList.add('scale-km');          // am Handy genügt der Balken in nautischen Meilen
    if (!wide() && attrib._container) {          // am Handy von Anfang an eingeklappt: die Karte gehört dem Gelände
      var foldAttrib = function () { attrib._container.classList.remove('maplibregl-compact-show'); attrib._container.removeAttribute('open'); };
      foldAttrib(); map.once('load', foldAttrib); map.once('idle', foldAttrib);
    }
    map.addControl(new maplibregl.NavigationControl({ visualizePitch: true }), 'top-right');
    map.addControl(new ButtonControl([
      { title: 'Ganze Schweiz zeigen', svg: iconHome, run: function () { goHome(true); } },
      { title: 'Zwischen Ansicht von oben und Schrägansicht wechseln', text: '3D',
        init: function (b) { var mark = function () { b.setAttribute('aria-pressed', String(map.getPitch() > 5)); }; map.on('pitchend', mark); map.on('moveend', mark); mark(); },
        run: function () { kam.ease({ pitch: map.getPitch() > 5 ? 0 : 60 }, 1100); } }
    ], 'ctrl-view'), 'top-right');
    if (document.fullscreenEnabled) map.addControl(new maplibregl.FullscreenControl(), 'top-right');
    // Die eigene Position (gps.js) und die Kartenauswahl (mapmenu.js) hängen ihre Knöpfe selber ein; die Reihenfolge regelt das Stylesheet
    [['.maplibregl-ctrl-zoom-in', 'ctrl-nav'], ['.maplibregl-ctrl-fullscreen', 'ctrl-full']].forEach(function (c) {
      var b = map.getContainer().querySelector(c[0]); if (b && b.parentNode) b.parentNode.classList.add(c[1]);
    });
    applyPace();
    if (!applyMouse()) { var mouseRow = $('mouse-seg'); if (mouseRow && mouseRow.parentNode) mouseRow.parentNode.hidden = true; }
    // Kompass: am Handy nur, solange die Karte gedreht ist (das Stylesheet blendet ihn sonst aus)
    var navBox = map.getContainer().querySelector('.ctrl-nav');
    var markTurned = function () { if (navBox) navBox.classList.toggle('turned', Math.abs(map.getBearing()) > 0.5); };
    map.on('rotate', markTurned); markTurned();
    map.on('zoom', passZoom);

    if (!hasHash || !useHash) { try { map.jumpTo(homeCamera()); } catch (e) { /* Startansicht bleibt */ } }

    map.on('styleimagemissing', needShield);
    map.on('load', function () {
      makeIcons();
      addDataLayers();
      setupPoiToggles();
      setupMapEvents();
      L.fireApp(window.AlpiNavApp);          // Wetter, Routenplaner, Flugmodus und Konto hängen sich hier ein
      if ((!hasHash || !useHash) && !wide()) { try { map.jumpTo(homeCamera()); } catch (e) { /* Startansicht bleibt */ } }      // am Handy: jetzt stehen alle Knöpfe am Rand, die Startansicht richtet sich danach
      if (R3 && window.AlpiMesh3D) window.AlpiMesh3D.attach(map, 'route-wps');      // Körper (Lufträume, Wolken) unter den Bändern der Routen
      if (R3) { R3.attach(map, 'route-wps'); sync3d(); L.emit('routes3d', in3d()); }      // über allen Linien am Boden, unter den Beschriftungen
      applyModeLayers(); applyMode3d();
      L.on('flying', function (on) { veilDim = !!on; if (map.getLayer('veil')) map.setPaintProperty('veil', 'fill-opacity', veilOpacity()); setTimeout(netZoom, 0); });
      $('splash').classList.add('done');
      setTimeout(function () { $('splash').hidden = true; }, 500);
      if (ARTIFACT) {
        if (!store.get('hint-artifact', false)) {
          notice('Im Artefakt zeigt AlpiNav das Relief mit mitgeliefertem Gelände. Landeskarte, Luftbild, ICAO-Karte und Live-Wetter gibt es in der Online-Fassung (Link im Reiter «Karte») und in der Datei AlpiNav.html.', 'artifact');
        }
      } else if (!swisstopoOk) {
        notice(dem ? 'Die swisstopo-Karten sind im Moment nicht erreichbar, darum wird nur das Relief gezeigt. Sobald die Verbindung steht, lädt die App Landeskarte, Luftbild und ICAO-Karte von selbst.'
          : 'Weder die swisstopo-Karten noch das 3D-Gelände sind erreichbar. Bitte die Internetverbindung prüfen.', 'swisstopo');
      } else if (!dem) {
        notice(NO_DEM_TEXT, 'dem');
      } else if (dem.embedded) {
        notice('Das hochaufgelöste 3D-Gelände ist im Moment nicht erreichbar, darum wird ein grobes Übersichtsgelände verwendet.');
      }
    });
    if (!ARTIFACT) recheckServices();
    // Sicherheitsnetz: Ladeanzeige nie stehen lassen
    setTimeout(function () { $('splash').classList.add('done'); setTimeout(function () { $('splash').hidden = true; }, 500); }, 9000);

    window.AlpiNavApp = { map: map, data: DATA, artifact: ARTIFACT, settings: settings,
      selectRoute: selectRoute, setBasemap: setBasemap, setVeil: setVeil, setOverlay: setOverlay, setShow: setShow, setRoutes3d: setRoutes3d, setCamPace: setCamPace, setTab: setTab, setPanel: setPanel, setTheme: setTheme, applyBulletin: applyBulletin, notice: notice,
      openPopup: openPopup, closePopup: closePopup, popNode: popNode, openCard: openCard, cardFree: cardFree, openAirport: openAirport, openPoi: openPoi, openPosition: openPosition,
      flyToPoint: flyToPoint, goHome: goHome, terrainAt: terrainAt, wide: wide, isDark: isDark, panelPadding: panelPadding,
      elevBoth: elevBoth, elevLabel: elevLabel, ftBoth: ftBoth, drawIcon: drawIcon, addIcon: addIcon,
      routeById: routeById, routeLine: routeLine, selectedRoute: function () { return selectedRoute ? routeById[selectedRoute] : null; },
      search: { local: localSearch, remote: swisstopoSearch, pin: searchPin, lake: flyToLake },
      setMouse: setMouse, openSection: openSection, closeMenus: closeMenus, openDisc: openDisc, closeDisc: closeDisc, hintLink: hintLink,
      swisstopoVt: swisstopoVt, vtState: function () { return { ok: vtState.ok, failed: !vtState.ok && vtState.errors >= 6, errors: vtState.errors }; },
      mode: function () { return settings.mode; }, setMode: setMode, modeOk: modeOk, tabOk: tabOk, showStart: showStart, startOpen: startOpen, layerWish: function (id) { return wish[id]; },
      extraHit: EXTRA_HIT, extraTest: EXTRA_TEST, pickStats: function () { return pickStats; }, noticeKind: function () { return noticeKind; }, cam: kam, ButtonControl: ButtonControl, hasBorder: !!BORDER, drapeBefore: drapeBefore, drapeStacks: drapeStacks,
      layers: { basemaps: BASEMAPS, overlays: OVERLAYS, poi: POI_TOGGLES, thumb: basemapThumb, iconUrl: ICON_URL },
      gafor: gaforApi, in3d: in3d, routeAltFt: routeAltFt, dem: function () { return dem; }, grabbed: function () { return grabbed > 0; }, ownDem: OWN_DEM, swisstopo: function () { return swisstopoOk; },
      state: function () { return { dem: dem ? dem.id : null, swisstopo: swisstopoOk, period: period, gafor: gafor, settings: settings, selectedRoute: selectedRoute }; } };
  }

  function boot() {
    setupStart();
    if (!maplibregl || !DATA || !G) {
      $('splash-text').textContent = 'Die App konnte nicht geladen werden (Dateien fehlen).';
      return;
    }
    var forced = null;
    Promise.all([pickDem(), ARTIFACT ? Promise.resolve(false) : probe(SWISSTOPO_PROBE, 8000)])
      .then(function (res) { start(forced || res[0], res[1]); })
      .catch(function (err) {
        $('splash-text').textContent = 'Die Karte konnte nicht gestartet werden: ' + (err && err.message ? err.message : err);
        if (window.console) console.error(err);
      });
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot); else boot();
})();
