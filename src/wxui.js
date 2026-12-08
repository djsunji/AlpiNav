/* AlpiNav – Wetter anzeigen: Ebenen auf der Karte, Bereich «Wetter», Flugplatz-Fenster und Lagebild.
 * Die Daten holt wx.js, die Klartexte zu METAR und TAF macht metar.js. */
(function () {
  'use strict';
  var L = window.AlpiLib, M = window.AlpiMetar, A = window.AlpiAero, W = window.AlpiWx, G = window.AlpiGafor;
  var S = W.state;
  var $ = L.$, el = L.el, clear = L.clear, int = L.int, dec = L.dec, pad2 = L.pad2, store = L.store, clamp = L.clamp;
  var app = null, map = null;
  var BOLD = 'KlokanTech Noto Sans Bold';
  var HALO = { 'text-halo-color': 'rgba(255,255,255,0.94)', 'text-halo-width': 1.7, 'text-halo-blur': 0.2 };
  var INK = '#17242e', BLUE = '#0a5fb4', RED = '#b3261e', AMBER = '#8a5200', COLD = '#1d5a8c';
  var OBS_MODES = [['wind', 'Wind'], ['temp', 'Temperatur'], ['spread', 'Spread'], ['qnh', 'QNH']];

  var saved = store.get('wx', {}) || {}, sl = saved.layers || {};
  var ui = {
    layers: { ap: sl.ap !== false, radar: !!sl.radar, obs: !!sl.obs, wind: !!sl.wind },
    obsMode: OBS_MODES.some(function (m) { return m[0] === saved.obsMode; }) ? saved.obsMode : 'wind',
    windLevel: W.WIND_LEVELS.some(function (l) { return l.hPa === saved.windLevel; }) ? saved.windLevel : 850
  };
  function save() { store.set('wx', ui); }

  /* ---------- kleine Helfer ---------- */
  function fc(f) { return { type: 'FeatureCollection', features: f }; }
  function pt(lon, lat, props) { return { type: 'Feature', geometry: { type: 'Point', coordinates: [lon, lat] }, properties: props }; }
  function catColor() { return ['match', ['get', 'cat'], 'O', G.CATS.O.color, 'D', G.CATS.D.color, 'M', G.CATS.M.color, 'X', G.CATS.X.color, '#8a96a0']; }
  function shortAge(ms) { var m = Math.max(0, Math.round(ms / 60000)); return m < 60 ? m + ' Min.' : Math.floor(m / 60) + ' h ' + pad2(m % 60); }
  function catChip(c, est, title) {
    return el('span', { class: 'cat' + (est ? ' est' : ''), 'data-c': c || '', text: c || '–', title: title || (c ? M.CAT_NAME[c] + (est ? ' (Schätzung)' : '') : 'keine Angabe') });
  }
  function onMap(text) { return String(text).replace(/−/g, '–'); }      // die Kartenschrift kennt das Minuszeichen nicht, wohl aber den Halbgeviertstrich
  function signed(v, digits) { return (v > 0 ? '+' : v < 0 ? '−' : '') + dec(Math.abs(v), digits === undefined ? 1 : digits); }
  var WD = ['So', 'Mo', 'Di', 'Mi', 'Do', 'Fr', 'Sa'];
  function spanText(from, to) {          // «Sa 12–18 UTC», über Mitternacht «Sa 18–So 06 UTC»
    var a = new Date(from), b = new Date(to);
    var endMid = b.getUTCHours() === 0 && b.getUTCMinutes() === 0, bDay = endMid ? new Date(to - 3600000) : b;
    var same = a.getUTCDate() === bDay.getUTCDate();
    var hm = function (d) { return pad2(d.getUTCHours()) + (d.getUTCMinutes() ? ':' + pad2(d.getUTCMinutes()) : ''); };
    return WD[a.getUTCDay()] + ' ' + hm(a) + '–' + (same ? '' : WD[bDay.getUTCDay()] + ' ') + (endMid ? '24' : hm(b)) + ' UTC';
  }
  function localSpan(from, to) { return L.localClock(from) + ' bis ' + L.localClock(to) + ' Uhr Schweizer Zeit'; }

  /* ---------- Pisten und Wind ---------- */
  function rwyName(h) { var n = Math.round(h / 10) % 36; return pad2(n === 0 ? 36 : n); }
  function rwyEnds(a) {                  // beide Richtungen der längsten Piste: [{id, hdg}, {id, hdg}]
    if (!a || !a.rwy) return [];
    var h = a.rwy.hdg, ids = String(a.rwy.id || '').split('/');
    if (h === null || h === undefined) { var n = parseInt(ids[0], 10); h = isFinite(n) && n > 0 ? (n * 10) % 360 : null; }
    if (h === null) return [];
    return [{ id: ids[0] || rwyName(h), hdg: h }, { id: ids[1] || rwyName((h + 180) % 360), hdg: (h + 180) % 360 }];
  }
  /* Wind auf die günstigere Pistenrichtung umgerechnet: {text, level} */
  function crossText(ends, wind) {
    if (!ends.length || !wind || wind.spd === null || wind.spd === undefined) return null;
    if (wind.calm) return { text: 'windstill, beide Pistenrichtungen frei wählbar', level: '' };
    var top = wind.gust || wind.spd;
    if (wind.vrb || wind.dir === null) return { text: 'Wind umlaufend: bis ' + top + ' kt Seitenwind möglich', level: top >= 15 ? 'bad' : top >= 10 ? 'warn' : '' };
    var best = null;
    ends.forEach(function (e) { var c = A.windComponents(e.hdg, wind.dir, wind.spd); if (!best || c.head > best.c.head) best = { e: e, c: c }; });
    var cross = Math.abs(best.c.cross), head = best.c.head;
    var s = 'Piste ' + best.e.id + ': ' + (Math.round(head) >= 1 ? 'Gegenwind ' + Math.round(head) + ' kt' : 'kaum Längswind') +
      ', Seitenwind ' + Math.round(cross) + ' kt' + (Math.round(cross) >= 1 ? ' von ' + (best.c.cross > 0 ? 'rechts' : 'links') : '');
    var worst = cross;
    if (wind.gust) { worst = Math.abs(A.windComponents(best.e.hdg, wind.dir, wind.gust).cross); s += ', in Böen ' + Math.round(worst) + ' kt'; }
    return { text: s, level: worst >= 15 ? 'bad' : worst >= 10 ? 'warn' : '' };
  }
  function densityRow(elevFt, m) {
    if (m.temp === undefined || m.temp === null || !m.qnh) return null;
    var d = A.densityAltitude(elevFt, m.qnh, m.temp);
    return ['Dichtehöhe', int(d.da) + ' ft (Platz ' + int(elevFt) + ' ft, ISA ' + signed(Math.round(d.isaDev), 0) + ' °C)', d.da - elevFt >= 2000 ? 'warn' : ''];
  }

  /* ---------- METAR und TAF als lesbare Blöcke ---------- */
  function metarBlock(m, a) {
    if (m.error) return el('div', { class: 'feedback bad', text: m.error });
    var now = Date.now(), old = now - m.time > 100 * 60000;
    var catText = m.cat ? M.CAT_NAME[m.cat] + (m.fcat ? ' · ' + m.fcat : '') : 'Kategorie nicht bestimmbar';
    var box = el('div', { class: 'wxd' });
    box.appendChild(el('div', { class: 'wxd-head' }, [catChip(m.cat), el('div', null, [
      el('b', { text: (a ? 'METAR' : m.icao) + ': ' + catText }),
      el('small', { class: old ? 'old' : null, text: 'Beobachtung ' + L.utcClock(m.time) + ' UTC (' + L.localClock(m.time) + ' Uhr), ' + L.ago(m.time, now) + (old ? ', veraltet' : '') })
    ])]));
    var rows = M.describe(m);
    if (a) {
      var x = crossText(rwyEnds(a), m.wind); if (x) rows.push(['Piste', x.text, x.level]);
      var d = densityRow(a.elev_ft, m); if (d) rows.push(d);
    }
    var dl = el('dl');
    rows.forEach(function (r) { dl.appendChild(el('dt', { text: r[0] })); dl.appendChild(el('dd', { class: r[2] || null, text: r[1] })); });
    box.appendChild(dl);
    box.appendChild(el('div', { class: 'raw', text: m.raw }));
    return box;
  }
  function tafRows(t) {
    var list = el('div', { class: 'taf' }), now = Date.now();
    t.groups.forEach(function (g) {
      var has = g.from !== undefined && g.to !== undefined;
      list.appendChild(el('div', { class: 'taf-row' + (has && g.from <= now && now < g.to ? ' now' : '') }, [
        catChip(g.cat, false, g.cat ? M.CAT_NAME[g.cat] + (g.fcat ? ' · ' + g.fcat : '') : 'keine Angabe'),
        el('span', { class: 'taf-when', title: has ? localSpan(g.from, g.to) : null }, [M.groupTitle(g), has ? el('small', { text: spanText(g.from, g.to) }) : null]),
        el('span', { class: 'taf-text', text: M.groupText(g) })
      ]));
    });
    return list;
  }
  function tafBlock(t, a, folded) {
    if (t.error) return el('div', { class: 'feedback bad', text: t.error });
    var now = Date.now(), box = el('div', { class: 'wxd' });
    var title = 'TAF' + (a ? '' : ' ' + t.icao) + (t.amd ? ', berichtigt' : '') + (t.from ? ', gültig ' + spanText(t.from, t.to) : '');
    if (t.nil || t.cnl) { box.appendChild(el('h5', { text: title })); box.appendChild(el('p', { class: 'small muted', text: t.cnl ? 'Die Vorhersage wurde zurückgezogen.' : 'Keine Vorhersage verfügbar.' })); return box; }
    var body = [tafRows(t), el('div', { class: 'raw', text: t.raw })];
    if (folded) {
      var worst = M.tafWorst(t, now, now + 6 * 3600000);
      var sum = el('summary', null, [catChip(worst, false, worst ? 'Schlechteste Kategorie in den nächsten sechs Stunden: ' + M.CAT_NAME[worst] : 'keine Angabe'),
        el('span', null, [el('b', { text: 'TAF' }), ' nächste 6 Stunden' + (worst ? ': bis ' + M.CAT_NAME[worst] : '')])]);
      box.appendChild(el('details', { class: 'fold' }, [sum, el('h5', { text: title })].concat(body)));
    } else {
      box.appendChild(el('h5', { text: title }));
      body.forEach(function (n) { box.appendChild(n); });
    }
    return box;
  }
  function estimateBlock(e) {
    var ceil = e.ceil === null || e.ceil === undefined ? 'keine geschlossene Wolkendecke' : 'Wolkenuntergrenze rund ' + int(Math.round(e.ceil / 100) * 100) + ' ft über Platz';
    var box = el('div', { class: 'wxd' });
    box.appendChild(el('div', { class: 'wxd-head' }, [catChip(e.cat, true), el('div', null, [
      el('b', { text: 'Schätzung: ' + (M.CAT_NAME[e.cat] || 'unbekannt') }),
      el('small', { text: 'Dieser Platz meldet kein METAR. Wert aus dem Wettermodell von ' + L.utcClock(S.est.at) + ' UTC.' })
    ])]));
    box.appendChild(el('dl', null, [el('dt', { text: 'Modell' }), el('dd', { text: 'Sicht ' + M.visText(e.vis) + ', ' + ceil })]));
    return box;
  }

  /* ---------- Flugplatz-Fenster ---------- */
  var openAp = null;
  function fillAirport(a, box) {
    clear(box);
    if (!S.live) return;
    var x = W.metarOf(a.icao), taf = S.taf[a.icao], now = Date.now();
    if (x) box.appendChild(metarBlock(x.m, a));
    else {
      var e = S.est && S.est.airports[a.icao];
      if (e && e.cat) box.appendChild(estimateBlock(e));
      else if (!S.metarAt && !S.metarErr) box.appendChild(el('p', { class: 'small muted', style: 'margin:8px 0 0', text: 'Wetter wird geladen …' }));
      var near = W.nearestMetar(a.lon, a.lat, 90);
      if (near) {
        box.appendChild(el('div', { class: 'row' }, [el('button', { class: 'btn', type: 'button',
          text: 'Nächstes METAR: ' + near.airport.icao + ' (' + int(near.km) + ' km)', title: near.airport.name + ': ' + M.summary(near.m),
          onclick: function () { app.flyToPoint(near.airport.lon, near.airport.lat, 10.5); app.openAirport(near.airport); } })]));
      }
    }
    if (taf && !taf.error && taf.to > now) box.appendChild(tafBlock(taf, a, true));
  }
  L.on('popup-airport', function (a, node) {
    var box = node.querySelector('.pop-extra'); if (!box) return;
    openAp = { a: a, box: box };
    fillAirport(a, box);
  });
  function refreshPopup() { if (openAp && openAp.box.isConnected) fillAirport(openAp.a, openAp.box); else openAp = null; }

  /* ---------- Karte: Daten der Ebenen ---------- */
  function apData() {
    var now = Date.now(), feats = [];
    if (!S.live) return fc(feats);
    app.data.airports.forEach(function (a) {
      var x = W.metarOf(a.icao, now), cat = '', est = 0, old = 0;
      if (x && x.m.cat) { cat = x.m.cat; old = x.old ? 1 : 0; }
      else if (S.est && S.est.airports[a.icao] && S.est.airports[a.icao].cat) { cat = S.est.airports[a.icao].cat; est = 1; }
      if (cat) feats.push(pt(a.lon, a.lat, { icao: a.icao, cat: cat, est: est, old: old, major: a.cls === 'field' ? 0 : 1 }));
    });
    return fc(feats);
  }
  function obsData() {
    var feats = [], mode = ui.obsMode;
    (window.ALPINAV_STATIONS || []).forEach(function (s) {
      var o = S.obs[s[0]]; if (!o) return;
      var p = { id: s[0], icon: 'wx-dot', rot: 0, size: 1, col: INK, sort: 0, label: '' };
      if (mode === 'wind') {
        if (o.wkt === null) return;
        var kt = Math.round(o.wkt), g = o.gkt === null ? 0 : Math.round(o.gkt);
        var calm = kt < 1 || o.wdir === null;
        p.icon = calm ? 'wx-calm' : 'wx-arrow'; p.rot = calm ? 0 : (o.wdir + 180) % 360;
        p.size = clamp(0.72 + kt / 55, 0.72, 1.4);
        p.label = kt + (g >= kt + 5 ? 'G' + g : '');
        p.col = Math.max(kt, g) >= 25 ? RED : INK; p.sort = -Math.max(kt, g);
      } else if (mode === 'temp') {
        if (o.t === null) return;
        p.label = onMap(dec(o.t, 1)) + '°'; p.col = o.t <= 0 ? COLD : INK; p.sort = -s[4];
      } else if (mode === 'spread') {
        if (o.t === null || o.td === null) return;
        var sp = o.t - o.td;
        p.label = dec(Math.max(0, sp), 1) + '°'; p.col = sp <= 1 ? RED : sp <= 3 ? AMBER : INK; p.sort = sp;
      } else {
        if (o.qnh === null) return;
        p.label = String(Math.round(o.qnh)); p.sort = s[4];
      }
      feats.push(pt(s[2], s[3], p));
    });
    return fc(feats);
  }
  var windGround = null;            // Geländehöhe (ft) an den Rasterpunkten des Höhenwinds
  function windData() {
    var feats = [], lev = W.WIND_LEVELS.filter(function (l) { return l.hPa === ui.windLevel; })[0];
    (S.winds || []).forEach(function (p, i) {
      var v = p.lv[ui.windLevel]; if (!v) return;
      if (windGround && windGround[i] !== null && windGround[i] !== undefined && windGround[i] > lev.ft - 300) return;      // Druckfläche liegt hier im Berg
      var kt = Math.round(v.kt);
      feats.push(pt(p.lon, p.lat, { rot: (v.dir + 180) % 360, kt: String(kt), t: (v.temp === null || v.temp === undefined) ? '' : onMap(signed(Math.round(v.temp), 0)) + '°',
        size: clamp(0.8 + kt / 70, 0.8, 1.5), icon: kt < 1 ? 'wx-calm' : 'wx-arrow-b' }));
    });
    return fc(feats);
  }
  function loadWindGround() {
    if (windGround || !S.winds || !window.AlpiDem || !window.AlpiDem.ready()) return;
    windGround = [];
    window.AlpiDem.many(S.winds.map(function (p) { return [p.lon, p.lat]; })).then(function (h) {
      windGround = h.map(function (v) { return v === null || !isFinite(v) ? null : v * L.M2FT; });
      setData('wx-wind', windData());
    }).catch(function () { windGround = null; });
  }

  function makeIcons() {
    var arrow = function (col) {
      return app.drawIcon(26, 26, function (x) {
        var shape = function (stroke, w, edge) {
          x.strokeStyle = stroke; x.fillStyle = stroke; x.lineCap = 'round'; x.lineJoin = 'round';
          x.lineWidth = w; x.beginPath(); x.moveTo(13, 23); x.lineTo(13, 10); x.stroke();
          x.beginPath(); x.moveTo(13, 3); x.lineTo(18.6, 11.6); x.lineTo(7.4, 11.6); x.closePath(); x.fill();
          if (edge) { x.lineWidth = edge; x.stroke(); }
        };
        shape('#ffffff', 6.4, 3.6); shape(col, 2.8, 0);
      });
    };
    app.addIcon('wx-arrow', arrow(INK));
    app.addIcon('wx-arrow-b', arrow(BLUE));
    app.addIcon('wx-calm', app.drawIcon(16, 16, function (x) {
      x.beginPath(); x.arc(8, 8, 4.6, 0, 6.2832); x.lineWidth = 4.6; x.strokeStyle = '#ffffff'; x.stroke(); x.lineWidth = 2; x.strokeStyle = INK; x.stroke();
    }));
    app.addIcon('wx-dot', app.drawIcon(12, 12, function (x) {
      x.beginPath(); x.arc(6, 6, 3.6, 0, 6.2832); x.fillStyle = INK; x.fill(); x.lineWidth = 1.8; x.strokeStyle = '#ffffff'; x.stroke();
    }));
  }
  function addLayers() {
    makeIcons();
    map.addSource('wx-ap', { type: 'geojson', data: apData() });
    // Ganz herausgezoomt zeigen nur die grossen Plätze mit eigenem METAR ihre Farbe: die geschätzten Ringe kommen ab Zoom 6.3, die kleinen Plätze ab 7
    map.addLayer({ id: 'wx-ap', type: 'circle', source: 'wx-ap', filter: ['any', ['all', ['==', ['get', 'major'], 1], ['any', ['>=', ['zoom'], 6.3], ['!=', ['get', 'est'], 1]]], ['>=', ['zoom'], 7]], layout: { visibility: 'none' },
      paint: {
        'circle-radius': ['interpolate', ['linear'], ['zoom'], 5.4, ['case', ['==', ['get', 'major'], 1], 6, 4.6], 6.4, ['case', ['==', ['get', 'major'], 1], 7.6, 6], 7.5, ['case', ['==', ['get', 'major'], 1], 11, 9],
          10, ['case', ['==', ['get', 'major'], 1], 16, 13]],
        'circle-color': catColor(),
        'circle-opacity': ['case', ['==', ['get', 'est'], 1], 0.2, ['==', ['get', 'old'], 1], 0.5, 0.92],
        'circle-stroke-color': ['case', ['==', ['get', 'est'], 1], catColor(), '#ffffff'],
        'circle-stroke-width': ['interpolate', ['linear'], ['zoom'], 5.4, ['case', ['==', ['get', 'est'], 1], 1.8, 1.3], 7.5, ['case', ['==', ['get', 'est'], 1], 2.8, 2]],
        'circle-stroke-opacity': ['case', ['==', ['get', 'old'], 1], 0.6, 1]
      } }, map.getLayer('airports') ? 'airports' : undefined);
    map.addSource('wx-obs', { type: 'geojson', data: fc([]), attribution: 'Messwerte: © <a href="https://www.meteoschweiz.admin.ch/" target="_blank" rel="noopener">MeteoSchweiz</a>' });
    map.addLayer({ id: 'wx-obs', type: 'symbol', source: 'wx-obs',
      layout: { visibility: 'none', 'icon-image': ['get', 'icon'], 'icon-rotate': ['get', 'rot'], 'icon-rotation-alignment': 'map', 'icon-pitch-alignment': 'viewport', 'icon-size': ['get', 'size'],
        'text-field': ['get', 'label'], 'text-font': [BOLD], 'text-size': 11.6, 'text-anchor': 'top', 'text-offset': [0, 0.95],
        'symbol-sort-key': ['get', 'sort'], 'text-padding': 1, 'icon-padding': 1 },
      paint: Object.assign({ 'text-color': ['to-color', ['get', 'col'], INK] }, HALO) });
    map.addSource('wx-wind', { type: 'geojson', data: fc([]), attribution: 'Wettermodell: <a href="https://open-meteo.com/" target="_blank" rel="noopener">Open-Meteo</a>' });
    map.addLayer({ id: 'wx-wind', type: 'symbol', source: 'wx-wind',
      layout: { visibility: 'none', 'icon-image': ['get', 'icon'], 'icon-rotate': ['get', 'rot'], 'icon-rotation-alignment': 'map', 'icon-pitch-alignment': 'viewport', 'icon-size': ['get', 'size'],
        'icon-allow-overlap': true, 'text-allow-overlap': true,
        'text-field': ['format', ['get', 'kt'], {}, ' ', {}, ['get', 't'], { 'font-scale': 0.86 }], 'text-font': [BOLD], 'text-size': 11.6, 'text-anchor': 'top', 'text-offset': [0, 1.05] },
      paint: Object.assign({ 'text-color': BLUE }, HALO) });
    if (app.extraHit) app.extraHit.push('wx-obs');
  }
  function setData(id, data) { var s = map && map.getSource(id); if (s) s.setData(data); }
  function setVis(id, on) { if (map && map.getLayer(id)) map.setLayoutProperty(id, 'visibility', on ? 'visible' : 'none'); }

  /* ---------- Regenradar: je Zeitpunkt eine eigene Ebene, damit der Film ohne Nachladen läuft ---------- */
  var radar = { ids: [], idx: -1, timer: 0, hold: 0 };
  var RADAR_OPACITY = 0.72;
  function radarId(f) { return 'wx-radar-' + f.time; }
  function radarEnsure(f) {
    var id = radarId(f);
    if (map.getSource(id)) return id;
    map.addSource(id, { type: 'raster', tiles: [W.radarTiles(f)], tileSize: 256, maxzoom: 7,
      attribution: 'Radar: <a href="https://www.rainviewer.com/" target="_blank" rel="noopener">RainViewer</a>' });
    map.addLayer({ id: id, type: 'raster', source: id, paint: { 'raster-opacity': 0, 'raster-fade-duration': 0, 'raster-opacity-transition': { duration: 0, delay: 0 } } },
      map.getLayer('route-glow') ? 'route-glow' : undefined);
    radar.ids.push(id);
    return id;
  }
  function radarDrop(keep) {
    radar.ids = radar.ids.filter(function (id) {
      if (keep && keep[id]) return true;
      if (map.getLayer(id)) map.removeLayer(id);
      if (map.getSource(id)) map.removeSource(id);
      return false;
    });
  }
  function radarShow(i) {
    var out = $('wx-radar-out'), sl = $('wx-radar-t');
    if (!S.radar || !ui.layers.radar) { out.textContent = S.radarAt || !ui.layers.radar ? '–' : 'lädt …'; return; }
    var fr = S.radar.frames; i = clamp(i, 0, fr.length - 1); radar.idx = i;
    var cur = radarEnsure(fr[i]);
    radar.ids.forEach(function (id) { map.setPaintProperty(id, 'raster-opacity', id === cur ? RADAR_OPACITY : 0); });
    sl.max = String(fr.length - 1); sl.value = String(i);
    out.textContent = L.localClock(fr[i].time) + (fr[i].forecast ? ' Vorhersage' : ' Uhr');
    out.title = L.utcClock(fr[i].time) + ' UTC';
  }
  function radarSync() {             // neue Bilderliste vom Dienst: alte Ebenen entfernen, beim neuesten Bild bleiben
    if (!map) return;
    if (!S.live || !ui.layers.radar || !S.radar) { radarStop(); radarDrop(null); radarShow(0); return; }
    var keep = {}; S.radar.frames.forEach(function (f) { keep[radarId(f)] = true; });
    radarDrop(keep);
    if (radar.timer) S.radar.frames.forEach(radarEnsure);
    radarShow(radar.timer && radar.idx >= 0 ? radar.idx : S.radar.last);
  }
  function radarStop() {
    if (radar.timer) { clearInterval(radar.timer); radar.timer = 0; }
    var b = $('wx-radar-play'); clear(b); b.appendChild(L.icon('play')); b.title = 'Abspielen'; b.setAttribute('aria-label', 'Radarfilm abspielen');
  }
  function radarPlay() {
    if (!S.radar) return;
    S.radar.frames.forEach(radarEnsure);
    var b = $('wx-radar-play'); clear(b); b.appendChild(L.icon('pause')); b.title = 'Anhalten'; b.setAttribute('aria-label', 'Radarfilm anhalten');
    radar.hold = 0;
    radar.timer = setInterval(function () {
      if (!S.radar || document.hidden) return;
      var n = S.radar.frames.length;
      if (radar.idx >= n - 1) { if (radar.hold++ < 3) return; radar.hold = 0; radarShow(0); } else radarShow(radar.idx + 1);
    }, 650);
  }

  /* ---------- Ebenen ein- und ausschalten ---------- */
  var LAYERS = [
    { id: 'ap', label: 'Wetterfarbe der Flugplätze', hint: 'METAR, sonst Modell' },
    { id: 'radar', label: 'Regenradar', hint: 'RainViewer' },
    { id: 'obs', label: 'Messwerte der Wetterstationen', hint: 'MeteoSchweiz' },
    { id: 'wind', label: 'Höhenwind', hint: 'Modell ICON' }
  ];
  function applyLayers() {
    var live = S.live;
    setVis('wx-ap', live && ui.layers.ap && app.settings.show.airports !== false);
    setVis('wx-obs', live && ui.layers.obs);
    setVis('wx-wind', live && ui.layers.wind);
    $('wx-radar-ctl').hidden = !(live && ui.layers.radar);
    $('wx-obs-ctl').hidden = !(live && ui.layers.obs);
    $('wx-wind-ctl').hidden = !(live && ui.layers.wind);
    W.want.radar = live && ui.layers.radar; W.want.winds = live && ui.layers.wind;
    if (W.want.radar && (!S.radar || Date.now() - S.radarAt > 4 * 60000)) W.fetchRadar(); else radarSync();
    if (W.want.winds && (!S.winds || Date.now() - S.windsAt > 55 * 60000)) W.fetchWinds();
    if (live && ui.layers.obs) setData('wx-obs', obsData());
    if (live && ui.layers.wind) { setData('wx-wind', windData()); loadWindGround(); }
  }
  /* Eine Wetter-Ebene schalten, von hier oder aus dem Kartenmenü */
  function setLayer(id, on) {
    if (!LAYERS.some(function (d) { return d.id === id; })) return;
    ui.layers[id] = !!on; save();
    var box = $('wx-l-' + id); if (box) box.checked = S.live && !!on;
    applyLayers();
    L.emit('wx-layer', id, !!on);
  }
  function segButtons(box, items, current, pick) {
    clear(box);
    items.forEach(function (it) {
      box.appendChild(el('button', { type: 'button', 'aria-pressed': String(it[0] === current), title: it[2] || null, text: it[1], onclick: function () {
        Array.prototype.forEach.call(box.querySelectorAll('button'), function (b) { b.setAttribute('aria-pressed', 'false'); });
        this.setAttribute('aria-pressed', 'true'); pick(it[0]);
      } }));
    });
  }
  function setupLayerControls() {
    var box = $('wx-layers'); clear(box);
    LAYERS.forEach(function (d) {
      var input = el('input', { type: 'checkbox', id: 'wx-l-' + d.id });
      input.checked = S.live && !!ui.layers[d.id]; input.disabled = !S.live;
      input.addEventListener('change', function () { setLayer(d.id, input.checked); });
      box.appendChild(el('label', { class: S.live ? null : 'off', title: 'Quelle: ' + d.hint }, [input, el('span', { text: d.label })]));
    });
    segButtons($('wx-obs-seg'), OBS_MODES.map(function (m) {
      return [m[0], m[1], m[0] === 'spread' ? 'Abstand von Temperatur und Taupunkt: je kleiner, desto eher Nebel oder tiefe Wolken' : m[0] === 'wind' ? 'Wind der letzten zehn Minuten in Knoten, mit Böen' : m[0] === 'qnh' ? 'Luftdruck auf Meereshöhe nach Normatmosphäre, in hPa' : 'Lufttemperatur zwei Meter über Boden'];
    }), ui.obsMode, function (m) { ui.obsMode = m; save(); setData('wx-obs', obsData()); });
    segButtons($('wx-wind-seg'), W.WIND_LEVELS.map(function (l) { return [l.hPa, l.ft >= 10000 ? 'FL' + l.ft / 100 : String(l.ft), 'Wind und Temperatur auf rund ' + int(l.ft) + ' ft (' + l.hPa + ' hPa)']; }),
      ui.windLevel, function (h) { ui.windLevel = h; save(); setData('wx-wind', windData()); });
    $('wx-radar-play').addEventListener('click', function () { if (radar.timer) radarStop(); else radarPlay(); });
    $('wx-radar-t').addEventListener('input', function () { radarStop(); radarShow(+this.value); });
  }

  /* ---------- Bereich «Wetter» ---------- */
  function currentMetars() {
    var now = Date.now(), out = [];
    Object.keys(S.metar).forEach(function (icao) { var x = W.metarOf(icao, now); if (x) out.push(x); });
    return out;
  }
  function renderState() {
    var st = $('wx-state'), line = $('wx-line'), cell = $('st-wx'), cellBox = $('st-wx-cell'), now = Date.now();
    if (!S.live) {
      st.textContent = 'Kein Live-Wetter im Artefakt';
      line.textContent = 'Hier sind fremde Dienste gesperrt. Das Live-Wetter zeigen die Online-Fassung und die Datei AlpiNav.html. Das Entschlüsseln und die Rechner unten funktionieren auch hier.';
      cell.textContent = '–'; cell.className = 'v'; cellBox.title = 'Im Artefakt gibt es kein Live-Wetter.';
      return;
    }
    var cur = currentMetars(), newest = 0;
    cur.forEach(function (x) { if (x.m.time > newest) newest = x.m.time; });
    // kurz: was da ist und von wann; die Herkunft steht im Disclaimer, die ganze Angabe im Titel der Zelle oben
    var parts = [], full = [], stale = newest && now - newest > 100 * 60000, foot = app && app.mode && app.mode() === 'fuss';
    if (cur.length) { full.push(cur.length + ' METAR, neueste Beobachtung ' + L.utcClock(newest) + ' UTC (' + L.ago(newest, now) + ', ' + S.metarSrc + ')'); if (!foot) parts.push(cur.length + ' METAR, neueste ' + L.utcClock(newest) + ' UTC (' + L.ago(newest, now) + ')'); }
    else if (S.metarErr) { full.push(S.metarErr); if (!foot) parts.push(S.metarErr); }
    if (S.obsTime) { full.push('Messwerte von MeteoSchweiz ' + L.utcClock(S.obsTime) + ' UTC'); parts.push(foot ? 'Messwerte von ' + L.localClock(S.obsTime) + ' Uhr' : 'Messwerte ' + L.utcClock(S.obsTime) + ' UTC'); }
    else if (S.obsErr) { full.push(S.obsErr); parts.push(S.obsErr); }
    if (S.est) { full.push('Modellschätzung von ' + L.utcClock(S.est.at) + ' UTC'); if (!foot) parts.push('Schätzung ' + L.utcClock(S.est.at) + ' UTC'); }
    else if (S.estErr) { full.push(S.estErr); if (!foot) parts.push(S.estErr); }
    var loading = !cur.length && !S.metarErr && !S.obsTime && !S.obsErr;
    var dead = !cur.length && !S.obsTime && !S.est && (S.metarErr || S.obsErr);
    st.textContent = loading ? 'Wetter wird geladen …' : dead ? 'Wetter nicht erreichbar' : stale || !cur.length ? 'Wetterdaten unvollständig' : 'Live-Wetter';
    line.textContent = parts.join('. ') + (parts.length ? '. ' : '');
    if (parts.length && app && app.hintLink) line.appendChild(app.hintLink(foot ? 'wetterwandern' : 'flugwetter'));
    if (cur.length) { cell.textContent = L.utcClock(newest) + 'Z'; cell.className = 'v ' + (stale ? 'warn' : 'good'); }
    else { cell.textContent = loading ? '…' : 'aus'; cell.className = 'v' + (loading ? '' : ' bad'); }
    cellBox.title = 'Stand der Wetterdaten. ' + (full.length ? full.join('. ') + '.' : 'Noch nichts geladen.');
  }
  function renderStrip() {
    if (!map) return;
    var q = $('st-qnh'), qk = $('st-qnh-k'), qc = $('st-qnh-cell'), f = $('st-foehn'), fcl = $('st-foehn-cell');
    var c = map.getCenter(), n = S.live ? W.nearestMetar(c.lng, c.lat, 160) : null;
    if (n && n.m.qnh && !n.old) {
      q.textContent = String(n.m.qnh); qk.textContent = 'QNH ' + n.airport.icao;
      qc.title = 'QNH ' + n.m.qnh + ' hPa in ' + n.airport.name + ' (' + n.airport.icao + '), ' + int(n.km) + ' km von der Kartenmitte, Meldung von ' + L.utcClock(n.m.time) + ' UTC.';
    } else { q.textContent = '–'; qk.textContent = 'QNH'; qc.title = 'QNH des nächsten Flugplatzes mit METAR'; }
    var fo = S.live ? W.foehn() : null;
    if (fo) {
      f.textContent = signed(fo.diff, 1); f.className = 'v' + (fo.level ? ' ' + fo.level : '');
      fcl.title = 'Druckunterschied Lugano minus Zürich-Kloten auf Meereshöhe: ' + signed(fo.diff, 1) + ' hPa, ' + fo.text + '. Ab etwa 4 hPa ist mit Südföhn zu rechnen, ab −4 hPa mit Nordföhn.';
    } else { f.textContent = '–'; f.className = 'v'; }
  }
  function wxRow(o) {
    return el('button', { class: 'wx-row', type: 'button', title: o.title || null, onclick: o.go }, [
      catChip(o.cat, o.est),
      el('span', { class: 'wx-id', text: o.icao }),
      el('span', { class: 'wx-text' }, [el('span', { class: 'wx-name', text: o.name }), el('span', { class: 'wx-sum', text: o.sum })]),
      o.age ? el('span', { class: 'wx-age' + (o.old ? ' old' : ''), text: o.age }) : null
    ]);
  }
  function renderList() {
    var box = $('wx-list'), count = $('wx-count'); clear(box);
    if (!S.live) { count.textContent = ''; box.appendChild(el('p', { class: 'small muted', text: 'Ohne Live-Wetter gibt es hier keine Liste.' })); return; }
    var now = Date.now(), have = [], rest = [], known = {};
    app.data.airports.forEach(function (a) {
      known[a.icao] = true;
      var x = W.metarOf(a.icao, now);
      if (x) have.push({ a: a, x: x }); else rest.push(a);
    });
    Object.keys(S.metar).forEach(function (icao) { if (!known[icao]) { var x = W.metarOf(icao, now); if (x) have.push({ a: null, x: x }); } });
    have.sort(function (p, q) { return p.x.m.icao < q.x.m.icao ? -1 : 1; });
    count.textContent = have.length ? have.length + ' mit METAR' : '';
    if (!have.length) box.appendChild(el('p', { class: 'small muted', text: S.metarErr || 'Die Meldungen werden geladen …' }));
    have.forEach(function (h) {
      var m = h.x.m, a = h.a;
      box.appendChild(wxRow({ cat: m.cat, icao: m.icao, name: a ? a.name : 'Nachbarplatz', sum: M.summary(m), age: shortAge(h.x.age), old: h.x.old,
        title: m.raw, go: function () {
          if (a) { app.flyToPoint(a.lon, a.lat, 10.5); app.openAirport(a); }
          else { $('wx-raw').value = m.raw + (S.taf[m.icao] ? '\n' + S.taf[m.icao].raw : ''); decode(); L.reveal($('wx-decoded')); }
        } }));
    });
    var est = rest.filter(function (a) { return S.est && S.est.airports[a.icao] && S.est.airports[a.icao].cat; });
    if (est.length) {
      var inner = el('div', { class: 'wx-list' });
      est.sort(function (p, q) { return p.icao < q.icao ? -1 : 1; }).forEach(function (a) {
        var e = S.est.airports[a.icao];
        inner.appendChild(wxRow({ cat: e.cat, est: true, icao: a.icao, name: a.name,
          sum: 'Sicht ' + (e.vis >= 10000 ? '10 km+' : dec(e.vis / 1000, 1) + ' km') + ' · ' + (e.ceil === null || e.ceil === undefined ? 'keine Wolkendecke' : 'Basis ' + int(Math.round(e.ceil / 100) * 100) + ' ft'),
          go: function () { app.flyToPoint(a.lon, a.lat, 10.5); app.openAirport(a); } }));
      });
      box.appendChild(el('details', { class: 'fold wx-more' }, [el('summary', { text: est.length + ' weitere Flugplätze, geschätzt aus dem Wettermodell' }), inner]));
    }
  }
  function renderLegend() {
    var box = $('wx-legend'); clear(box);
    G.ORDER.forEach(function (c) {
      var k = G.CATS[c];
      box.appendChild(el('div', null, [el('span', { class: 'cat', 'data-c': c, text: c }), el('span', null, [k.name, el('small', { text: 'Sicht ' + k.vis }), el('small', { text: 'Basis ' + k.ceil })])]));
    });
    var hint = $('wx-legend-hint');
    if (hint) { hint.textContent = 'Voller Kreis: METAR. Ring: Schätzung für Plätze ohne METAR. '; if (app && app.hintLink) hint.appendChild(app.hintLink('flugwetter')); }
  }
  function decode() {
    var out = $('wx-decoded'), text = $('wx-raw').value; clear(out);
    var parts = M.split(text).filter(function (p) { return p.raw.length > 6; });
    if (!parts.length) { out.appendChild(el('div', { class: 'feedback bad', text: 'Bitte ein METAR oder ein TAF einfügen.' })); return; }
    parts.slice(0, 8).forEach(function (p) {
      var o = M.parse(p.raw, Date.now());
      out.appendChild(o.type === 'TAF' ? tafBlock(o, null, false) : metarBlock(o, null));
    });
  }

  /* ---------- Rechner ---------- */
  function val(id) { var v = parseFloat(String($(id).value).replace(',', '.')); return isFinite(v) ? v : null; }
  function airportOptions(sel) {
    sel.appendChild(el('option', { value: '', text: 'eigene Werte' }));
    app.data.airports.slice().sort(function (p, q) { return p.icao < q.icao ? -1 : 1; }).forEach(function (a) { sel.appendChild(el('option', { value: a.icao, text: a.icao + ' ' + a.name })); });
  }
  function airportOf(icao) { return app.data.airports.filter(function (a) { return a.icao === icao; })[0] || null; }
  function calcDensity() {
    var out = $('da-out'), e = val('da-elev'), q = val('da-qnh'), t = val('da-temp'); clear(out);
    if (e === null || q === null || t === null || q < 850 || q > 1090) { out.textContent = 'Bitte Platzhöhe, QNH und Temperatur eingeben.'; return; }
    var d = A.densityAltitude(e, q, t), high = d.da - e >= 2000;
    out.appendChild(el('div', null, ['Druckhöhe ', el('b', { text: int(d.pa) + ' ft' }), ' · Dichtehöhe ', el('b', { class: high ? 'bad' : null, text: int(d.da) + ' ft' })]));
    out.appendChild(el('div', null, ['Normtemperatur auf dieser Höhe ' + dec(d.isa, 1) + ' °C, Abweichung ' + signed(d.isaDev, 1) + ' °C.']));
    if (high) out.appendChild(el('div', { class: 'bad', text: 'Die Luft ist deutlich dünner als auf Platzhöhe: längere Startstrecke und schwächeres Steigen. Leistungstabellen im Flughandbuch prüfen.' }));
  }
  function calcCross() {
    var out = $('xw-out'), r = val('xw-rwy'), d = val('xw-dir'), s = val('xw-spd'), g = val('xw-gust'); clear(out);
    if (r === null || d === null || s === null) { out.textContent = 'Bitte Pistenrichtung und Wind eingeben.'; return; }
    var ends = [{ id: rwyName(r), hdg: ((r % 360) + 360) % 360 }, { id: rwyName((r + 180) % 360), hdg: (r + 180) % 360 }];
    var best = null;
    ends.forEach(function (e) { var c = A.windComponents(e.hdg, d, s); if (!best || c.head > best.c.head) best = { e: e, c: c }; });
    var cross = Math.abs(best.c.cross), side = best.c.cross > 0 ? 'rechts' : 'links';
    out.appendChild(el('div', null, ['Piste ' + best.e.id + ': Gegenwind ', el('b', { text: Math.round(best.c.head) + ' kt' }), ', Seitenwind ',
      el('b', { class: cross >= 15 ? 'bad' : null, text: Math.round(cross) + ' kt' }), Math.round(cross) >= 1 ? ' von ' + side : '']));
    if (g !== null && g > s) {
      var cg = A.windComponents(best.e.hdg, d, g);
      out.appendChild(el('div', null, ['In Böen: Gegenwind ', el('b', { text: Math.round(cg.head) + ' kt' }), ', Seitenwind ', el('b', { class: Math.abs(cg.cross) >= 15 ? 'bad' : null, text: Math.round(Math.abs(cg.cross)) + ' kt' })]));
    }
    var other = ends[0] === best.e ? ends[1] : ends[0];
    out.appendChild(el('div', { class: 'muted', text: 'Gegenrichtung Piste ' + other.id + ': Rückenwind ' + Math.round(best.c.head) + ' kt.' }));
  }
  function calcSun() {
    var out = $('sun-out'), v = $('sun-date').value, m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(v || ''); clear(out);
    if (!m || !map) { out.textContent = 'Bitte ein Datum wählen.'; return; }
    var c = map.getCenter(), s = A.sunTimes(Date.UTC(+m[1], +m[2] - 1, +m[3], 11), c.lat, c.lng);
    var t = function (ms) { return ms ? L.localClock(ms) : '–'; };
    out.appendChild(el('div', null, ['Aufgang ', el('b', { text: t(s.rise) }), ' · Untergang ', el('b', { text: t(s.set) }), (s.rise && s.set) ? ' · Tageslänge ' + L.hm((s.set - s.rise) / 60000) : '']));
    out.appendChild(el('div', null, ['Bürgerliche Dämmerung von ', el('b', { text: t(s.dawn) }), ' bis ', el('b', { text: t(s.dusk) }), '. Dazwischen gilt nach den Sichtflugregeln Tag.']));
    out.appendChild(el('div', { class: 'muted', text: 'Für die Kartenmitte (' + dec(c.lat, 2) + '° N, ' + dec(c.lng, 2) + '° E), Schweizer Zeit. Im Gebirge verschwindet die Sonne früher hinter den Bergen.' }));
  }
  function setupTools() {
    var daAp = $('da-ap'), xwAp = $('xw-ap');
    if (daAp) {
      airportOptions(daAp);
      daAp.addEventListener('change', function () {
        var a = airportOf(daAp.value); if (!a) return;
        $('da-elev').value = String(a.elev_ft);
        var x = W.metarOf(a.icao);
        if (x && x.m.qnh) $('da-qnh').value = String(x.m.qnh);
        if (x && x.m.temp !== undefined && x.m.temp !== null) $('da-temp').value = String(x.m.temp);
        calcDensity();
        if (!x) $('da-out').appendChild(el('div', { class: 'muted', text: 'Für ' + a.icao + ' liegt kein METAR vor: QNH und Temperatur bitte selber eintragen.' }));
      });
    }
    if (xwAp) {
      airportOptions(xwAp);
      xwAp.addEventListener('change', function () {
        var a = airportOf(xwAp.value); if (!a) return;
        var ends = rwyEnds(a); if (ends.length) $('xw-rwy').value = String(Math.round(ends[0].hdg));
        var x = W.metarOf(a.icao), w = x && x.m.wind;
        if (w && w.spd !== null && !w.vrb && w.dir !== null) { $('xw-dir').value = String(w.dir); $('xw-spd').value = String(w.spd); $('xw-gust').value = w.gust ? String(w.gust) : ''; }
        calcCross();
        if (!w || w.vrb || w.dir === null) $('xw-out').appendChild(el('div', { class: 'muted', text: w && w.vrb ? 'Der Wind in ' + a.icao + ' ist umlaufend: Richtung bitte selber eintragen.' : 'Für ' + a.icao + ' liegt kein METAR vor: Wind bitte selber eintragen.' }));
      });
    }
    ['da-elev', 'da-qnh', 'da-temp'].forEach(function (id) { $(id).addEventListener('input', function () { if (daAp) daAp.value = ''; calcDensity(); }); });
    ['xw-rwy', 'xw-dir', 'xw-spd', 'xw-gust'].forEach(function (id) { $(id).addEventListener('input', function () { if (xwAp) xwAp.value = ''; calcCross(); }); });
    var d = new Date(Date.now() + 3600000);
    $('sun-date').value = d.getUTCFullYear() + '-' + pad2(d.getUTCMonth() + 1) + '-' + pad2(d.getUTCDate());
    $('sun-date').addEventListener('input', calcSun);
    calcDensity(); calcCross(); calcSun();
  }

  /* ---------- Fenster einer Wetterstation ---------- */
  function openStation(id) {
    var s = (window.ALPINAV_STATIONS || []).filter(function (r) { return r[0] === id; })[0], o = S.obs[id];
    if (!s || !o) return;
    var kmh = function (kt) { return Math.round(kt * L.KT2KMH); };
    var wind = o.wkt === null ? '' : (Math.round(o.wkt) < 1 ? 'windstill' : (o.wdir === null ? '' : 'aus ' + L.pad3(o.wdir) + '° ') + 'mit ' + Math.round(o.wkt) + ' kt (' + kmh(o.wkt) + ' km/h)');
    var rows = [
      ['Höhe', app.elevBoth(s[4])],
      ['Temperatur', o.t === null ? '' : dec(o.t, 1) + ' °C'],
      ['Taupunkt', o.td === null ? '' : dec(o.td, 1) + ' °C' + (o.t === null ? '' : ' (Spread ' + dec(Math.max(0, o.t - o.td), 1) + ' °C)')],
      ['Feuchte', o.rh === null ? '' : Math.round(o.rh) + ' %'],
      ['Wind', wind],
      ['Böenspitze', o.gkt === null ? '' : Math.round(o.gkt) + ' kt (' + kmh(o.gkt) + ' km/h)'],
      ['QNH', o.qnh === null ? '' : dec(o.qnh, 1) + ' hPa'],
      ['QFF', o.qff === null ? '' : dec(o.qff, 1) + ' hPa'],
      ['QFE', o.qfe === null ? '' : dec(o.qfe, 1) + ' hPa'],
      ['Regen', o.rain === null ? '' : dec(o.rain, 1) + ' mm in 10 Min.'],
      ['Sonne', o.sun === null ? '' : Math.round(o.sun) + ' von 10 Min.']
    ];
    var node = app.popNode('Wetterstation', s[1], rows, 'Messung von ' + L.utcClock(o.time) + ' UTC (' + L.localClock(o.time) + ' Uhr). Quelle: MeteoSchweiz, automatische Messung.');
    app.openPopup([s[2], s[3]], node, 12);
  }
  L.on('map-click', function (ev) {
    if (ev.handled || ev.feature || !map || !map.getLayer('wx-obs') || !ui.layers.obs || !S.live) return;
    var b = [[ev.point.x - 9, ev.point.y - 9], [ev.point.x + 9, ev.point.y + 9]];
    var f = map.queryRenderedFeatures(b, { layers: ['wx-obs'] });
    if (f.length) { ev.handled = true; openStation(f[0].properties.id); }
  });

  /* ---------- Ablauf ---------- */
  var renderData = L.debounce(function () {
    if (!map) return;
    setData('wx-ap', apData());
    if (ui.layers.obs) setData('wx-obs', obsData());
    renderState(); renderStrip(); renderList(); refreshPopup();
  }, 60);
  L.on('wx-metar', renderData);
  L.on('wx-est', renderData);
  L.on('wx-obs', renderData);
  L.on('wx-radar', function () { radarSync(); });
  L.on('wx-winds', function () { windGround = windGround && S.winds && windGround.length === S.winds.length ? windGround : null; setData('wx-wind', windData()); loadWindGround(); });
  L.on('show', function (id) { if (id === 'airports' && map) applyLayers(); });

  function start(a) {
    app = a; map = a.map;
    S.live = !a.artifact;
    addLayers();
    setupLayerControls(); renderLegend(); setupTools();
    $('wx-refresh').addEventListener('click', function () {
      var b = this; if (!S.live || b.disabled) return;
      b.disabled = true; $('wx-state').textContent = 'Wetter wird geladen …';
      W.refresh(true).then(function () { b.disabled = false; renderData(); }, function () { b.disabled = false; renderData(); });
    });
    $('wx-refresh').disabled = !S.live;
    $('wx-decode').addEventListener('click', decode);
    $('wx-raw').addEventListener('keydown', function (ev) { if (ev.key === 'Enter' && (ev.ctrlKey || ev.metaKey)) { ev.preventDefault(); decode(); } });
    map.on('moveend', L.debounce(function () { renderStrip(); var t = $('sun-out'); if (t && t.parentNode && t.parentNode.open) calcSun(); }, 500));
    applyLayers();
    renderState(); renderStrip(); renderList();
    L.on('mode', renderState);
    setInterval(function () { if (!document.hidden) { renderState(); renderList(); } }, 60000);
  }
  // Vor wx.js anmelden geht nicht (wx.js lädt zuerst): darum hier warten, bis die App steht; die Daten treffen danach als Ereignisse ein
  L.onApp(start);

  window.AlpiWxUi = { ui: ui, decode: decode, metarBlock: metarBlock, tafBlock: tafBlock, rwyEnds: rwyEnds, crossText: crossText, openStation: openStation,
    radar: radar, radarShow: radarShow, applyLayers: applyLayers, setLayer: setLayer, layers: LAYERS, openAirportBox: function () { return openAp; },
    windGround: function () { return windGround; } };
})();
