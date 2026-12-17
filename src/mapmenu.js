/* AlpiNav – Kartenmenü (window.AlpiMapMenu).
 *
 * Ein Knopf oben rechts auf der Karte öffnet die Auswahl, wie man sie von Kartendiensten kennt: zuoberst der Kartentyp mit
 * Vorschaubildern, darunter Kacheln für alles, was sich ein- und ausblenden lässt (Lufträume, Routen und Wetter in 3D, Hochnebel,
 * Regenradar, Turbulenz, Webcams, eigene Position, Wanderwege, Klettersteige, Markierungen). Am Rechner klappt die Auswahl neben dem Knopf auf, am Handy fährt sie von unten herein.
 * Das Menü schaltet nichts selber: es ruft die Schalter der zuständigen Teile auf und zeigt deren Zustand. */
(function () {
  'use strict';
  var L = window.AlpiLib, el = L.el, svgEl = L.svgEl;
  var app = null, btn = null, panel = null, shade = null, isOpen = false, built = false, tiles = [], types = [], heads = [];
  var AIR_MAPS = ['icao', 'segelflug', 'gefahr'];          // Grundkarten für die Luft

  var ICON = {
    layers: ['M12 3.500 3 8.500l9 5 9-5z', 'M3 12.500l9 5 9-5', 'M3 16.500l9 5 9-5'],
    airspace: ['M4 7.500c0-1.400 3.600-2.500 8-2.500s8 1.100 8 2.500-3.600 2.500-8 2.500-8-1.100-8-2.500z', 'M4 7.500v9c0 1.400 3.600 2.500 8 2.500s8-1.100 8-2.500v-9'],
    routes: ['M3 16.500h4l3-6h5l3-5h3', 'M3 20h18'],
    cloud: ['M7.500 18a4 4 0 0 1-.600-7.960A5.500 5.500 0 0 1 17.300 9.100 4.500 4.500 0 0 1 17 18z'],
    rain: ['M7.500 14a4 4 0 0 1-.600-7.960A5.500 5.500 0 0 1 17.300 5.100 4.500 4.500 0 0 1 17 14z', 'M8.500 17.500l-1 3', 'M12.500 17.500l-1 3', 'M16.500 17.500l-1 3'],
    wind: ['M3 9h10.500a2.500 2.500 0 1 0-2.500-2.500', 'M3 13h15a2.500 2.500 0 1 1-2.500 2.500', 'M3 17h7'],
    obs: ['M12 4a2 2 0 0 1 2 2v7.500a4 4 0 1 1-4 0V6a2 2 0 0 1 2-2z', 'M12 10v6'],
    webcam: ['M4 8h3.200l1.300-2h7l1.300 2H20v10.500H4z', 'M12 16.300a3.100 3.100 0 1 0 0-6.200 3.100 3.100 0 0 0 0 6.200z'],
    gps: ['M12 2.500v3.500', 'M12 18v3.500', 'M2.500 12H6', 'M18 12h3.500', 'M12 16.500a4.500 4.500 0 1 0 0-9 4.500 4.500 0 0 0 0 9z'],
    veil: ['M3.500 5h17v14h-17z', 'M8.500 10.200l3.200-1.700 3.300 1.300 1.500 2.700-2.300 2.800-4.200.400-2.200-2.600z'],
    airports: ['M12 18a6 6 0 1 0 0-12 6 6 0 0 0 0 12z', 'M12 3v18'],
    peaks: ['M12 5l8 14H4z'],
    passes: ['M5.500 5c3 3 3 11 0 14', 'M18.500 5c-3 3-3 11 0 14'],
    places: ['M12 17.500a5.500 5.500 0 1 0 0-11 5.500 5.500 0 0 0 0 11z', 'M12 13.500a1.500 1.500 0 1 0 0-3 1.500 1.500 0 0 0 0 3z'],
    fog: ['M3 8c2-1.600 4-1.600 6 0s4 1.600 6 0 4-1.600 6 0', 'M3 12.500c2-1.600 4-1.600 6 0s4 1.600 6 0 4-1.600 6 0', 'M3 17c2-1.600 4-1.600 6 0s4 1.600 6 0 4-1.600 6 0'],
    turb: ['M12 12.200a1.400 1.400 0 1 1 1.400-1.400 3.400 3.400 0 1 1-3.400 3.400 5.600 5.600 0 1 1 5.600 5.600', 'M3 20h7'],
    hike: ['M12 21.500V2.500', 'M5.500 5h10.200l2.300 2.300-2.300 2.300H5.500z', 'M18.500 12.500H8.300L6 14.800l2.300 2.300h10.200z'],
    hut: ['M3 11.500 12 4l9 7.500', 'M5.500 9.700V20h13V9.700', 'M10 20v-5.500h4V20'],
    ferrata: ['M8 20.500l2.200-17', 'M14 20.500l2.200-17', 'M8.500 16.500h6', 'M9 12.500h6', 'M9.500 8.500h6'],
    gafor: ['M3 16c4 0 4.500-8 9-8s5 8 9 8'],
    runway: ['M9 21 10.500 3h3L15 21z', 'M12 6v2', 'M12 11v2', 'M12 16v2'],
    heli: ['M3.500 5h17', 'M12 5v3', 'M6.500 12.500a3.500 3.500 0 0 1 3.500-3.500h4.500a3.500 3.500 0 0 1 0 7H10a3.500 3.500 0 0 1-3.500-3.500z', 'M6.500 12.500H2.800', 'M10 19.500h7', 'M12 16v3.500'],
    zone: ['M12 20.500a8.500 8.500 0 1 0 0-17 8.500 8.500 0 0 0 0 17z', 'M12 15.500a3.500 3.500 0 1 0 0-7 3.500 3.500 0 0 0 0 7z'],
    chev: ['m7 10 5 5 5-5'],
    close: ['m6.500 6.500 11 11', 'M17.500 6.500l-11 11'],
    passroutes: ['M3 16c4 0 4.500-8 9-8s5 8 9 8']
  };
  function icon(name) {
    var s = svgEl('svg', { viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor', 'stroke-width': '1.9', 'stroke-linecap': 'round', 'stroke-linejoin': 'round', 'aria-hidden': 'true' });
    (ICON[name] || []).forEach(function (d) { s.appendChild(svgEl('path', name === 'passroutes' ? { d: d, 'stroke-dasharray': '3.200 3' } : { d: d })); });
    return s;
  }

  /* ---------- was es zu schalten gibt ----------
   * Nach Themen statt nach Technik: Luftfahrt (Flugplätze, GAFOR, Routen), Lufträume, Wetter, Wandern, Karte. Jede Gruppe lässt sich
   * zuklappen, ihr Kopf zählt, was an ist. Dasselbe Ding steht nur einmal da. */
  function sections() {
    var file = !app.artifact, A3 = window.AlpiAirspace3D, X3 = window.AlpiWx3D, WU = window.AlpiWxUi, WX = window.AlpiWx, WC = window.AlpiWebcams, GP = window.AlpiGps, s = app.settings;
    var WL = window.AlpiWxLive, TR = window.AlpiTrails, AP = window.AlpiAirports3D, HU = window.AlpiHuts;
    var live = file && WU && WX && WX.state.live, air = [], space = [], wx = [], walk = [], marks = [], out = [];
    var poi = {}; app.layers.poi.forEach(function (t) { poi[t.id] = t; });
    function show(id, icon, label, hint) {
      var t = poi[id]; if (!t) return null;
      return { id: 'poi-' + id, only: t.only, icon: icon || id, label: label || t.label.replace(' (inoffiziell)', ''), hint: hint || t.label, get: function () { return s.show[id] !== false; }, set: function (on) { app.setShow(id, on); } };
    }
    function overlay(id, icon, label, sub) {
      var o = (app.layers.overlays || []).filter(function (x) { return x.id === id; })[0]; if (!o || !file) return null;
      return { id: 'ov-' + id, only: 'luft', icon: icon, label: label || o.label, sub: sub, hint: o.label + ' (BAZL)', get: function () { return !!s.overlays[id]; }, set: function (on) { app.setOverlay(id, on); } };
    }
    // Luftfahrt
    air.push(show('airports', 'airports', 'Flugplätze', 'Flugplätze mit Wetterpunkt'));
    air.push(show('gafor', 'gafor', 'GAFOR-Routen', 'Die 27 GAFOR-Routen mit ihrer Kategorie'));
    air.push(show('passroutes', 'passroutes', 'Passrouten', 'Weitere Passrouten (inoffiziell)'));
    air.push({ id: 'routes3d', only: 'luft', icon: 'routes', label: 'Routen in 3D', hint: 'GAFOR-Routen und die eigene Route als Band auf ihrer Höhe', get: function () { return s.routes3d !== false; }, set: function (on) { app.setRoutes3d(on); } });
    if (file && AP && AP.state) air.push({ id: 'ap3d', only: 'luft', icon: 'runway', label: 'Pisten in 3D', hint: 'Pisten, Rollwege, Vorfelder und Gebäude der Flugplätze in 3D (swisstopo)', get: function () { return AP.state().on; }, set: function (on) { AP.set(on); } });
    air.push(overlay('heli', 'heli', 'Heliports', 'BAZL'));
    air.push(overlay('glp', 'peaks', 'Gebirgslandeplätze', 'GLP'));
    // Lufträume
    if (file && A3) space.push({ id: 'as3d', only: 'luft', icon: 'airspace', label: 'Lufträume in 3D', hint: 'CTR, TMA und FIZ als Körper zwischen Unter- und Obergrenze', get: function () { return A3.state().on; }, set: function (on) { A3.set(on); } });
    space.push(overlay('ctr', 'zone', 'Kontrollzonen', 'CTR'));
    space.push(overlay('tma', 'zone', 'Nahkontrollbezirke', 'TMA'));
    space.push(overlay('cta', 'zone', 'Kontrollbezirke', 'CTA'));
    space.push(overlay('fiz', 'zone', 'Fluginformationszonen', 'FIZ'));
    // Wetter
    if (file && X3) wx.push({ id: 'wx3d', icon: 'cloud', label: 'Wolken in 3D', hint: 'Wolken und Niederschlag aus dem Modell ICON-CH1, dazu der gemessene Hochnebel', get: function () { return X3.state().on; }, set: function (on) { X3.set(on); } });
    if (file && X3 && X3.setFog) wx.push({ id: 'fog', icon: 'fog', label: 'Hochnebel', hint: 'Nebelmeer auf der Höhe, die aus den Messwerten der Stationen und den METAR folgt',
      get: function () { var st = X3.state(); return st.on && st.fog; }, set: function (on) { if (on && !X3.state().on) X3.set(true); X3.setFog(on); } });
    if (live) {
      [['radar', 'rain', 'Regenradar', 'Gemessener Niederschlag der letzten zwei Stunden'], ['wind', 'wind', 'Höhenwind', 'Wind aus dem Modell auf der gewählten Höhe'], ['obs', 'obs', 'Messwerte', 'Wetterstationen von MeteoSchweiz']].forEach(function (d) {
        wx.push({ id: 'wx-' + d[0], icon: d[1], label: d[2], hint: d[3], get: function () { return !!WU.ui.layers[d[0]]; }, set: function (on) { WU.setLayer(d[0], on); } });
      });
    }
    if (live && WL && WL.state) wx.push({ id: 'turb', only: 'luft', icon: 'turb', label: 'Turbulenz', hint: 'Mögliche Leeturbulenz und Rotoren, geschätzt aus dem Wind der Bergstationen und dem Gelände', get: function () { return WL.state().turb; }, set: function (on) { WL.set('turb', on); } });
    // Wandern
    if (file && TR && TR.state) {
      walk.push({ id: 'hike', only: 'fuss', icon: 'hike', label: 'Wanderwege', hint: 'Wanderwegnetz von swisstopo: gelb Wanderweg, rot Bergwanderweg, blau Alpinwanderweg', get: function () { return TR.state().hike; }, set: function (on) { TR.set('hike', on); } });
      walk.push({ id: 'ferrata', only: 'fuss', icon: 'ferrata', label: 'Klettersteige', hint: 'Klettersteige aus OpenStreetMap mit Name und Schwierigkeit', get: function () { return TR.state().ferrata; }, set: function (on) { TR.set('ferrata', on); } });
    }
    if (file && HU && HU.state) walk.push({ id: 'huts', only: 'fuss', icon: 'hut', label: 'Hütten', hint: 'SAC-Hütten, Berghütten und Biwaks aus OpenStreetMap, mit Kontakt', get: function () { return HU.state().on; }, set: function (on) { HU.set(on); } });
    // Karte
    marks.push(show('places', 'places', 'Orte'));
    marks.push(show('peaks', 'peaks', 'Gipfel', 'Berggipfel'));
    marks.push(show('passes', 'passes', 'Pässe'));
    if (file && WC && WC.state) marks.push({ id: 'webcams', icon: 'webcam', label: 'Webcams', hint: 'Kamerasymbole auf der Karte: ein Klick öffnet die Webcam', get: function () { return WC.state().on; }, set: function (on) { WC.set(on); } });
    if (file && GP && GP.state) marks.push({ id: 'gps', icon: 'gps', label: 'Eigene Position', hint: 'Eigene Position vom Gerät oder von einem GPS-Empfänger', get: function () { return GP.state().on; }, set: function (on) { if (on) GP.start(true); else GP.stop(); } });
    if (app.hasBorder) marks.push({ id: 'veil', icon: 'veil', label: 'Ausland abdunkeln', hint: 'Ab der Landesgrenze ist die Karte stark abgedunkelt', get: function () { return s.veil !== false; }, set: function (on) { app.setVeil(on); } });
    var clean = function (a) { return a.filter(Boolean); };
    [['air', 'Luftfahrt', 'airports', air], ['space', 'Lufträume', 'airspace', space], ['wx', 'Wetter', 'cloud', wx], ['walk', 'Wandern', 'hike', walk], ['marks', 'Karte', 'places', marks]].forEach(function (g) {
      var items = clean(g[3]); if (items.length) out.push({ id: g[0], title: g[1], icon: g[2], items: items });
    });
    return out;
  }

  /* ---------- Aufbau ---------- */
  var folded = L.store.get('mmfold', {}) || {};
  function build() {
    if (built) return;
    built = true;
    var body = el('div', { class: 'mm-body' });
    var maps = app.artifact ? app.layers.basemaps.filter(function (b) { return !b.layer; }) : app.layers.basemaps;
    if (maps.length > 1) {
      body.appendChild(el('h3', { class: 'mm-cap', text: 'Kartentyp' }));
      var grid = el('div', { class: 'mm-types', role: 'radiogroup', 'aria-label': 'Kartentyp' });
      maps.forEach(function (b) {
        var t = el('button', { type: 'button', class: 'mm-type', role: 'radio', 'aria-checked': 'false', 'data-bm': b.id, title: b.title || b.label },
          [el('span', { class: 'mm-thumb', style: 'background-image:' + app.layers.thumb(b) }), el('span', { class: 'mm-name', text: b.short || b.label })]);
        t.addEventListener('click', function () { app.setBasemap(b.id); refresh(); });
        types.push({ b: b, node: t }); grid.appendChild(t);
      });
      body.appendChild(grid);
    }
    sections().forEach(function (sec) {
      var count = el('span', { class: 'mm-count' });
      var hb = el('button', { type: 'button', class: 'mm-gh', 'aria-expanded': String(!folded[sec.id]), 'aria-controls': 'mm-g-' + sec.id },
        [el('span', { class: 'mm-gic' }, [icon(sec.icon)]), el('span', { class: 'mm-gt', text: sec.title }), count, el('span', { class: 'mm-chev' }, [icon('chev')])]);
      var h = el('h3', { class: 'mm-group-h', 'data-group': sec.id }, [hb]);
      var grid = el('div', { class: 'mm-grid', id: 'mm-g-' + sec.id, role: 'group', 'aria-label': sec.title });
      if (folded[sec.id]) grid.classList.add('folded');
      hb.addEventListener('click', function () {
        var open = hb.getAttribute('aria-expanded') !== 'true';
        hb.setAttribute('aria-expanded', String(open)); grid.classList.toggle('folded', !open);
        folded[sec.id] = !open; L.store.set('mmfold', folded);
      });
      heads.push({ id: sec.id, h: h, grid: grid, count: count });
      sec.items.forEach(function (it) {
        var t = el('button', { type: 'button', class: 'mm-tile', 'aria-pressed': 'false', 'data-id': it.id, title: it.hint },
          [el('span', { class: 'mm-ic' }, [icon(it.icon)]), el('span', { class: 'mm-name', text: it.label }), it.sub ? el('small', { class: 'mm-sub', text: it.sub }) : null, el('span', { class: 'mm-sw', 'aria-hidden': 'true' })]);
        t.addEventListener('click', function () { it.set(!it.get()); refresh(); });
        tiles.push({ it: it, node: t, group: sec.id }); grid.appendChild(t);
      });
      // Deckkraft der BAZL-Ebenen: der Regler aus den Einstellungen zieht hierher um, er bleibt derselbe
      if (sec.id === 'space') { var op = document.getElementById('ov-opacity'); if (op && op.closest('.slider')) { var sl = op.closest('.slider'); sl.classList.add('mm-slider'); grid.appendChild(sl); } }
      body.appendChild(h); body.appendChild(grid);
    });
    var close = el('button', { type: 'button', class: 'mm-close', 'aria-label': 'Ebenen ausblenden', title: 'Ausblenden' }, [icon('close')]);
    close.addEventListener('click', function () { setOpen(false, true); });
    var more = el('button', { type: 'button', class: 'linkbtn', text: 'Weitere Einstellungen' });
    more.addEventListener('click', function () { setOpen(false); app.setPanel(true); app.setTab('karte'); });
    panel = el('div', { class: 'mapmenu glass', id: 'mapmenu', role: 'dialog', 'aria-label': 'Kartentyp und Ebenen', tabindex: '-1', hidden: '' },
      [el('div', { class: 'mm-grab', 'aria-hidden': 'true' }), el('div', { class: 'mm-head' }, [el('strong', { text: 'Ebenen' }), close]), body, el('div', { class: 'mm-foot' }, [more])]);
    shade = el('div', { class: 'mm-shade', hidden: '' });
    shade.addEventListener('click', function () { setOpen(false); });
    document.body.appendChild(shade); document.body.appendChild(panel);
    panel.addEventListener('keydown', function (e) { if (e.key === 'Escape') { e.stopPropagation(); setOpen(false, true); } });
  }
  function refresh() {
    if (!built) return;
    var cur = app.settings.basemap, ok = app.artifact || app.swisstopo();
    types.forEach(function (t) {
      t.node.setAttribute('aria-checked', String(t.b.id === cur));
      t.node.disabled = !!t.b.layer && !ok;
      if (t.node.disabled) t.node.title = 'Die swisstopo-Karten sind im Moment nicht erreichbar.'; else t.node.title = t.b.title || t.b.label;
    });
    tiles.forEach(function (t) { var on = false; try { on = !!t.it.get(); } catch (e) { on = false; } t.node.setAttribute('aria-pressed', String(on)); });
    // je nach Modus: nur die passenden Schalter und Grundkarten
    var mok = function (only) { return !app.modeOk || app.modeOk(only); };
    tiles.forEach(function (t) { t.node.hidden = !mok(t.it.only); });
    types.forEach(function (t) { t.node.hidden = AIR_MAPS.indexOf(t.b.id) >= 0 && !mok('luft'); });
    heads.forEach(function (x) {
      var shown = tiles.filter(function (t) { return t.group === x.id && !t.node.hidden; }), on = shown.filter(function (t) { return t.node.getAttribute('aria-pressed') === 'true'; }).length;
      x.h.hidden = !shown.length; x.grid.hidden = !shown.length;
      x.count.textContent = on ? String(on) : ''; x.count.hidden = !on;
    });
    // zu Fuss kommt Wandern zuerst, in der Luft die Luftfahrt
    var order = mok('luft') && !mok('fuss') ? ['air', 'space', 'wx', 'walk', 'marks'] : ['walk', 'wx', 'marks', 'air', 'space'], body = panel.querySelector('.mm-body');
    order.forEach(function (id) { heads.forEach(function (x) { if (x.id === id) { body.appendChild(x.h); body.appendChild(x.grid); } }); });
    if (btn) { var n = tiles.filter(function (t) { return !t.node.hidden && t.node.getAttribute('aria-pressed') === 'true'; }).length; btn.setAttribute('data-on', String(n)); }
  }
  function narrow() { return window.matchMedia ? window.matchMedia('(max-width: 760px)').matches : window.innerWidth <= 760; }
  function setOpen(on, refocus) {
    on = !!on;
    if (on === isOpen) return;
    if (on) build();
    isOpen = on;
    btn.setAttribute('aria-expanded', String(on));
    if (panel) { panel.hidden = !on; shade.hidden = !on; }
    document.body.classList.toggle('mapmenu-open', on);
    if (on) { refresh(); try { panel.focus({ preventScroll: true }); } catch (e) { panel.focus(); } }
    else if (refocus) { try { btn.focus({ preventScroll: true }); } catch (e) { btn.focus(); } }
    L.emit('mapmenu', on);
  }

  function init(a) {
    app = a;
    btn = el('button', { type: 'button', class: 'mm-btn', title: 'Kartentyp und Ebenen wählen', 'aria-label': 'Kartentyp und Ebenen wählen', 'aria-haspopup': 'dialog', 'aria-expanded': 'false' }, [icon('layers')]);
    btn.addEventListener('click', function () { setOpen(!isOpen); });
    var box = el('div', { class: 'maplibregl-ctrl maplibregl-ctrl-group ctrl-layers' }, [btn]);
    app.map.addControl({ onAdd: function () { return box; }, onRemove: function () { if (box.parentNode) box.parentNode.removeChild(box); } }, 'top-right');
    document.addEventListener('pointerdown', function (e) {
      if (!isOpen || !panel) return;
      var t = e.target;
      if (panel.contains(t) || btn.contains(t) || t === shade) return;
      if (!narrow() && t.closest && t.closest('#map')) return;          // am Rechner bleibt die Auswahl offen, während man die Karte bewegt
      setOpen(false);
    }, true);
    document.addEventListener('keydown', function (e) { if (isOpen && e.key === 'Escape') setOpen(false, true); });
    ['basemap', 'overlay', 'show', 'routes3d', 'airspace3d', 'wx3d', 'wx-layer', 'webcams', 'gps', 'veil', 'trails', 'wxlive', 'mode', 'huts', 'ap3d'].forEach(function (n) { L.on(n, function () { refresh(); }); });
    L.on('flying', function () { setOpen(false); });
  }
  L.onApp(init);

  window.AlpiMapMenu = { open: function () { setOpen(true); }, close: function () { setOpen(false); }, isOpen: function () { return isOpen; }, refresh: refresh,
    items: function () { var out = []; if (app) sections().forEach(function (sec) { out = out.concat(sec.items); }); return out; } };          // dieselben Schalter für das Suchfenster
})();
