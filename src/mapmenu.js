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
    passroutes: ['M3 16c4 0 4.500-8 9-8s5 8 9 8']
  };
  function icon(name) {
    var s = svgEl('svg', { viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor', 'stroke-width': '1.9', 'stroke-linecap': 'round', 'stroke-linejoin': 'round', 'aria-hidden': 'true' });
    (ICON[name] || []).forEach(function (d) { s.appendChild(svgEl('path', name === 'passroutes' ? { d: d, 'stroke-dasharray': '3.200 3' } : { d: d })); });
    return s;
  }

  /* ---------- was es zu schalten gibt ---------- */
  function sections() {
    var file = !app.artifact, A3 = window.AlpiAirspace3D, X3 = window.AlpiWx3D, WU = window.AlpiWxUi, WX = window.AlpiWx, WC = window.AlpiWebcams, GP = window.AlpiGps, s = app.settings;
    var WL = window.AlpiWxLive, TR = window.AlpiTrails;
    var live = file && WU && WX && WX.state.live, out = [], in3d = [], now = [], marks = [], walk = [];
    var AP = window.AlpiAirports3D, HU = window.AlpiHuts;
    if (file && A3) in3d.push({ id: 'as3d', only: 'luft', icon: 'airspace', label: 'Lufträume', hint: 'CTR, TMA und FIZ als Körper zwischen Unter- und Obergrenze', get: function () { return A3.state().on; }, set: function (on) { A3.set(on); } });
    in3d.push({ id: 'routes3d', only: 'luft', icon: 'routes', label: 'Routen', hint: 'GAFOR-Routen und die eigene Route auf ihrer Höhe', get: function () { return s.routes3d !== false; }, set: function (on) { app.setRoutes3d(on); } });
    if (file && X3) in3d.push({ id: 'wx3d', icon: 'cloud', label: 'Wetter', hint: 'Wolken und Niederschlag aus dem Modell ICON-CH1, dazu der gemessene Hochnebel', get: function () { return X3.state().on; }, set: function (on) { X3.set(on); } });
    if (file && X3 && X3.setFog) in3d.push({ id: 'fog', icon: 'fog', label: 'Hochnebel', hint: 'Nebelmeer auf der Höhe, die aus den Messwerten der Stationen und den METAR folgt',
      get: function () { var st = X3.state(); return st.on && st.fog; }, set: function (on) { if (on && !X3.state().on) X3.set(true); X3.setFog(on); } });
    if (live) {
      [['radar', 'rain', 'Regenradar', 'Gemessener Niederschlag der letzten zwei Stunden'], ['wind', 'wind', 'Höhenwind', 'Wind aus dem Modell auf der gewählten Höhe'], ['obs', 'obs', 'Messwerte', 'Wetterstationen von MeteoSchweiz']].forEach(function (d) {
        now.push({ id: 'wx-' + d[0], icon: d[1], label: d[2], hint: d[3], get: function () { return !!WU.ui.layers[d[0]]; }, set: function (on) { WU.setLayer(d[0], on); } });
      });
    }
    if (live && WL && WL.state) now.push({ id: 'turb', only: 'luft', icon: 'turb', label: 'Turbulenz', hint: 'Mögliche Leeturbulenz und Rotoren, geschätzt aus dem Wind der Bergstationen und dem Gelände', get: function () { return WL.state().turb; }, set: function (on) { WL.set('turb', on); } });
    if (file && WC && WC.state) now.push({ id: 'webcams', icon: 'webcam', label: 'Webcams', hint: 'Kamerasymbole auf der Karte: ein Klick öffnet die Webcam', get: function () { return WC.state().on; }, set: function (on) { WC.set(on); } });
    if (file && GP && GP.state) now.push({ id: 'gps', icon: 'gps', label: 'Position', hint: 'Eigene Position vom Gerät oder von einem GPS-Empfänger', get: function () { return GP.state().on; }, set: function (on) { if (on) GP.start(true); else GP.stop(); } });
    app.layers.poi.forEach(function (t) {
      marks.push({ id: 'poi-' + t.id, only: t.only, icon: t.id, label: t.label.replace(' (inoffiziell)', ''), hint: t.label, get: function () { return s.show[t.id] !== false; }, set: function (on) { app.setShow(t.id, on); } });
    });
    if (app.hasBorder) marks.push({ id: 'veil', icon: 'veil', label: 'Ausland dunkel', hint: 'Ab der Landesgrenze ist die Karte stark abgedunkelt', get: function () { return s.veil !== false; }, set: function (on) { app.setVeil(on); } });
    if (file && TR && TR.state) {
      walk.push({ id: 'hike', only: 'fuss', icon: 'hike', label: 'Wanderwege', hint: 'Wanderwegnetz von swisstopo: gelb Wanderweg, rot Bergwanderweg, blau Alpinwanderweg', get: function () { return TR.state().hike; }, set: function (on) { TR.set('hike', on); } });
      walk.push({ id: 'ferrata', only: 'fuss', icon: 'ferrata', label: 'Klettersteige', hint: 'Klettersteige aus OpenStreetMap mit Name und Schwierigkeit', get: function () { return TR.state().ferrata; }, set: function (on) { TR.set('ferrata', on); } });
    }
    if (file && HU && HU.state) walk.push({ id: 'huts', only: 'fuss', icon: 'hut', label: 'Hütten', hint: 'SAC-Hütten, Berghütten und Biwaks aus OpenStreetMap, mit Kontakt', get: function () { return HU.state().on; }, set: function (on) { HU.set(on); } });
    if (file && AP && AP.state) in3d.push({ id: 'ap3d', only: 'luft', icon: 'airports', label: 'Flugplätze', hint: 'Pisten, Rollwege, Vorfelder und Gebäude der Flugplätze in 3D (swisstopo)', get: function () { return AP.state().on; }, set: function (on) { AP.set(on); } });
    if (in3d.length) out.push({ id: 'in3d', title: 'In 3D', items: in3d });
    if (now.length) out.push({ id: 'now', title: 'Wetter und live', items: now });
    if (walk.length) out.push({ id: 'walk', title: 'Wandern und Klettern', items: walk });
    out.push({ id: 'marks', title: 'Auf der Karte', items: marks });
    return out;
  }

  /* ---------- Aufbau ---------- */
  function build() {
    if (built) return;
    built = true;
    var body = el('div', { class: 'mm-body' });
    var maps = app.artifact ? app.layers.basemaps.filter(function (b) { return !b.layer; }) : app.layers.basemaps;
    if (maps.length > 1) {
      body.appendChild(el('h3', { text: 'Kartentyp' }));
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
      var h = el('h3', { text: sec.title });
      body.appendChild(h);
      var grid = el('div', { class: 'mm-grid' });
      heads.push({ id: sec.id, h: h, grid: grid });
      sec.items.forEach(function (it) {
        var t = el('button', { type: 'button', class: 'mm-tile', 'aria-pressed': 'false', 'data-id': it.id, title: it.hint }, [el('span', { class: 'mm-ic' }, [icon(it.icon)]), el('span', { class: 'mm-name', text: it.label })]);
        t.addEventListener('click', function () { it.set(!it.get()); refresh(); });
        tiles.push({ it: it, node: t }); grid.appendChild(t);
      });
      body.appendChild(grid);
    });
    var close = el('button', { type: 'button', class: 'mm-close', 'aria-label': 'Auswahl schliessen', title: 'Schliessen', text: '×' });
    close.addEventListener('click', function () { setOpen(false, true); });
    var more = el('button', { type: 'button', class: 'linkbtn', text: 'Alle Einstellungen im Reiter «Karte»' });
    more.addEventListener('click', function () { setOpen(false); app.setPanel(true); app.setTab('karte'); });
    panel = el('div', { class: 'mapmenu', id: 'mapmenu', role: 'dialog', 'aria-label': 'Kartentyp und Ebenen', tabindex: '-1', hidden: '' },
      [el('div', { class: 'mm-head' }, [el('strong', { text: 'Karte und Ebenen' }), close]), body, el('div', { class: 'mm-foot' }, [more])]);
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
    var ok = function (only) { return !app.modeOk || app.modeOk(only); };
    tiles.forEach(function (t) { t.node.hidden = !ok(t.it.only); });
    types.forEach(function (t) { t.node.hidden = AIR_MAPS.indexOf(t.b.id) >= 0 && !ok('luft'); });
    heads.forEach(function (x) { var any = Array.prototype.some.call(x.grid.children, function (n) { return !n.hidden; }); x.h.hidden = !any; x.grid.hidden = !any; });
    // zu Fuss kommt Wandern zuerst, in der Luft zuletzt vor den Markierungen
    var order = ok('luft') && !ok('fuss') ? ['in3d', 'now', 'walk', 'marks'] : ['walk', 'now', 'in3d', 'marks'], body = panel.querySelector('.mm-body');
    order.forEach(function (id) { heads.forEach(function (x) { if (x.id === id) { body.appendChild(x.h); body.appendChild(x.grid); } }); });
  }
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
      setOpen(false);
    }, true);
    document.addEventListener('keydown', function (e) { if (isOpen && e.key === 'Escape') setOpen(false, true); });
    ['basemap', 'overlay', 'show', 'routes3d', 'airspace3d', 'wx3d', 'wx-layer', 'webcams', 'gps', 'veil', 'trails', 'wxlive', 'mode', 'huts', 'ap3d'].forEach(function (n) { L.on(n, function () { if (isOpen) refresh(); }); });
    L.on('flying', function () { setOpen(false); });
  }
  L.onApp(init);

  window.AlpiMapMenu = { open: function () { setOpen(true); }, close: function () { setOpen(false); }, isOpen: function () { return isOpen; }, refresh: refresh,
    items: function () { var out = []; if (app) sections().forEach(function (sec) { out = out.concat(sec.items); }); return out; } };          // dieselben Schalter für das Suchfenster
})();
