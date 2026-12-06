/* AlpiNav – Suchfenster (window.AlpiSearch).
 *
 * Ein Feld für alles: Orte, Flugplätze, Gipfel, Pässe, Seen, GAFOR- und Passrouten, eigene gespeicherte Routen, Koordinaten,
 * Ebenen und Funktionen der App und Webcams. Online kommen die Ortsnamen von swisstopo, die Wanderrouten von Wanderland Schweiz
 * und die Klettersteige dazu. Die Treffer stehen nach Art gruppiert, die Knöpfe darüber schränken auf eine Art ein.
 * Am Rechner klappt das Fenster unter dem Suchfeld auf, am Handy füllt es den Bildschirm. */
(function () {
  'use strict';
  var L = window.AlpiLib; if (!L || !L.onApp) return;
  var $ = L.$, el = L.el, svgEl = L.svgEl, clear = L.clear, norm = L.norm, store = L.store, debounce = L.debounce;

  var CATS = [
    { id: 'all', label: 'Alles' },
    { id: 'ort', label: 'Orte', title: 'Orte' },
    { id: 'ap', label: 'Flugplätze', title: 'Flugplätze', only: 'luft' },
    { id: 'berg', label: 'Gipfel, Pässe, Seen', title: 'Gipfel, Pässe und Seen' },
    { id: 'route', label: 'Flugrouten', title: 'Flugrouten', only: 'luft' },
    { id: 'weg', label: 'Wandern', title: 'Wanderrouten, Klettersteige und Hütten', file: true, only: 'fuss' },
    { id: 'cam', label: 'Webcams', title: 'Webcams', file: true },
    { id: 'app', label: 'Karte und App', title: 'Karte und App' }
  ];
  var ICON = {
    pin: ['M12 21s-6.500-5.700-6.500-11a6.500 6.500 0 0 1 13 0c0 5.300-6.500 11-6.500 11z', 'M12 12.300a2.300 2.300 0 1 0 0-4.600 2.300 2.300 0 0 0 0 4.600z'],
    ap: ['M12 3c.9 0 1.400 1.100 1.400 2.400v3.800l7.100 4.300v1.900l-7.100-2.100v3.900l2.100 1.600v1.400L12 19.200l-3.500 1V18.800l2.100-1.600v-3.900l-7.100 2.100v-1.900l7.100-4.300V5.400C10.600 4.100 11.100 3 12 3z'],
    peak: ['M3 19 9.500 7l3.500 6 2.500-3.500L21 19z'],
    pass: ['M5.500 5c3 3 3 11 0 14', 'M18.500 5c-3 3-3 11 0 14'],
    lake: ['M3 9c2-2 4-2 6 0s4 2 6 0 4-2 6 0', 'M3 15c2-2 4-2 6 0s4 2 6 0 4-2 6 0'],
    route: ['M5 17.500 9.500 8l5 7 4.500-9', 'M5 19.400a1.900 1.900 0 1 0 0-3.800 1.900 1.900 0 0 0 0 3.800z', 'M19 7.900a1.900 1.900 0 1 0 0-3.800 1.900 1.900 0 0 0 0 3.800z'],
    star: ['M12 4l2.400 5 5.400.700-4 3.800 1 5.400L12 16.300 7.200 18.900l1-5.400-4-3.800 5.400-.700z'],
    hike: ['M13 4.800a1.600 1.600 0 1 0 0-3.200 1.600 1.600 0 0 0 0 3.200z', 'M9 21l2-6-2.500-2.500L10 7l3 1 2 3 3 1', 'M13 21l-.500-5', 'M7.500 11 10 7'],
    hut: ['M3 11.500 12 4l9 7.500', 'M5.500 9.700V20h13V9.700', 'M10 20v-5.500h4V20'],
    ferrata: ['M4 21 9 4', 'M14 21 19 4', 'M5.700 15h9.800', 'M7.200 10h9.800', 'M8.500 5.500h9.900'],
    cam: ['M4 8h3.200l1.300-2h7l1.300 2H20v10.500H4z', 'M12 16.300a3.100 3.100 0 1 0 0-6.200 3.100 3.100 0 0 0 0 6.200z'],
    layers: ['M12 4 3 9l9 5 9-5z', 'm3 13.500 9 5 9-5'],
    coord: ['M12 18a6 6 0 1 0 0-12 6 6 0 0 0 0 12z', 'M12 2.500V6', 'M12 18v3.500', 'M2.500 12H6', 'M18 12h3.500'],
    clock: ['M12 20.500a8.500 8.500 0 1 0 0-17 8.500 8.500 0 0 0 0 17z', 'M12 7.500V12l3 2'],
    tab: ['M4 5.500h16v13H4z', 'M9 5.500v13'],
    find: ['M11 17.500a6.500 6.500 0 1 0 0-13 6.500 6.500 0 0 0 0 13z', 'm20 20-4.200-4.200']
  };
  function icon(name) {
    var s = svgEl('svg', { viewBox: '0 0 24 24', 'aria-hidden': 'true' });
    (ICON[name] || ICON.pin).forEach(function (d) { s.appendChild(svgEl('path', { d: d })); });
    return s;
  }
  /* Güte eines Treffers: 0 genau, 10 am Anfang, 20 am Anfang eines Worts, 30 irgendwo; null, wenn der Text nicht vorkommt */
  function scoreOf(hay, n) {
    var pos = hay.indexOf(n); if (pos < 0) return null;
    return hay === n ? 0 : pos === 0 ? 10 : hay.indexOf(' ' + n) >= 0 ? 20 : 30;
  }
  function scoreOr(hay, n) { var v = scoreOf(hay, n); return v === null ? 30 : v; }          // Treffer, die der Dienst geliefert hat, auch wenn der Text anders geschrieben ist

  L.onApp(function (app) {
    var input = $('search'), box = $('searchbox'), win = $('search-win'), list = $('search-results'), catBox = $('search-cats'), foot = $('search-foot');
    var back = $('search-back'), clearBtn = $('search-clear');
    if (!input || !win || !list) return;
    var file = !app.artifact;
    var S = { open: false, cat: 'all', q: '', items: [], opts: [], active: -1, pending: 0, seq: 0, abort: null };
    var recent = store.get('search-recent', []); if (!Array.isArray(recent)) recent = [];
    var cats = CATS.filter(function (c) { return file || !c.file; });
    /* Je nach Modus: in der Luft keine Wanderrouten, Klettersteige und Hütten, zu Fuss keine Flugplätze und Flugrouten */
    var CAT_ONLY = {}; CATS.forEach(function (c) { if (c.only) CAT_ONLY[c.id] = c.only; });
    function catOk(id) { return !app.modeOk || app.modeOk(CAT_ONLY[id]); }
    function hikeMode() { return !!app.mode && app.mode() === 'fuss'; }

    /* ---------- was es zu finden gibt ---------- */
    var KIND = { 'Flugplatz': ['ap', 'ap'], 'GAFOR-Route': ['route', 'route'], 'Passroute': ['route', 'route'], 'Ort': ['ort', 'pin'], 'Gipfel': ['berg', 'peak'], 'Pass': ['berg', 'pass'], 'See': ['berg', 'lake'] };
    function fromIndex(q, n) {
      return app.search.local(q, false, 80).map(function (it) {
        var k = KIND[it.kind] || ['ort', 'pin'], extra = it.elev !== undefined ? app.elevLabel(it.elev) : (it.extra || '');
        return { cat: k[0], icon: k[1], name: it.name, sub: it.kind + (extra ? ' · ' + extra : ''), score: scoreOr(it.n, n) + it.w / 10, go: it.go, key: it.kind + '|' + it.name };
      });
    }
    function fromSaved(n) {
      var A = window.AlpiAccount, P = window.AlpiPlan, out = [];
      if (!A || !A.routes || !P) return out;
      (A.routes.list() || []).forEach(function (r) {
        var hay = norm((r.name || '') + ' ' + (r.wps || []).map(function (w) { return w.name || ''; }).join(' ')), sc = scoreOf(hay, n);
        if (sc === null) return;
        out.push({ cat: 'route', icon: 'star', name: r.name || 'Route', sub: 'Eigene Route · ' + (r.wps ? r.wps.length : 0) + ' Punkte' + (r.nm ? ' · ' + L.int(r.nm) + ' NM' : ''), score: sc + 0.05,
          go: function () { app.setTab('plan'); P.set(r); if (!app.wide()) app.setPanel(false); }, key: 'saved|' + r.id });
      });
      return out;
    }
    function fromCoord(q) {
      var P = window.AlpiPlan, c = P && P.parseCoord ? P.parseCoord(q) : null;
      if (!c || !isFinite(c.lon) || !isFinite(c.lat)) return [];
      var lv = L.inSwitzerlandBox(c.lon, c.lat) ? L.toLV95(c.lon, c.lat) : null;
      return [{ cat: 'ort', icon: 'coord', name: L.coordText(c.lon, c.lat), sub: 'Koordinaten' + (lv ? ' · LV95 ' + Math.round(lv[0]) + ' / ' + Math.round(lv[1]) : ''), score: -5, key: 'coord',
        go: function () { app.flyToPoint(c.lon, c.lat, 12.5); app.search.pin(c.lon, c.lat); app.openPosition({ lng: c.lon, lat: c.lat }, 'Koordinaten', 'Gesuchter Punkt'); } }];
    }
    /* Ebenen und Funktionen: die Schalter der Kartenauswahl, die Grundkarten und Wege zu den Werkzeugen */
    var appItems = null;
    function buildAppItems() {
      var out = [], MM = window.AlpiMapMenu, s = app.settings;
      var words = { as3d: 'luftraum ctr tma fiz 3d sektor', routes3d: 'routen 3d höhe band', wx3d: 'wolken niederschlag regen schnee 3d wetter', fog: 'hochnebel nebel nebelmeer', turb: 'turbulenz rotor rotoren lee wind berg föhn',
        'wx-radar': 'regen radar niederschlag', 'wx-wind': 'wind höhenwind', 'wx-obs': 'messwerte stationen temperatur wind', webcams: 'webcam kamera', gps: 'gps standort position', hike: 'wanderwege wandern bergweg', ferrata: 'klettersteig via ferrata klettern', huts: 'hütte hütten sac biwak übernachten cabane capanna', ap3d: 'flugplatz flughafen piste 3d gebäude hangar',
        veil: 'ausland schleier grenze abdunkeln dunkel' };
      (MM && MM.items ? MM.items() : []).forEach(function (it) {
        out.push({ name: it.label, sub: it.hint, n: norm(it.label + ' ' + it.hint + ' ' + (words[it.id] || '')), toggle: true, state: it.get, icon: 'layers', only: it.only, go: function () { it.set(!it.get()); if (MM.refresh) MM.refresh(); } });
      });
      (app.artifact ? [] : app.layers.basemaps).forEach(function (b) {
        out.push({ only: ['icao', 'segelflug', 'gefahr'].indexOf(b.id) >= 0 ? 'luft' : undefined, name: 'Karte: ' + b.label, sub: b.title || 'Grundkarte', n: norm('karte grundkarte ' + b.label + ' ' + (b.title || '')), state: function () { return s.basemap === b.id; }, icon: 'layers', go: function () { app.setBasemap(b.id); } });
      });
      (app.artifact ? [] : app.layers.overlays).forEach(function (o) {
        out.push({ only: 'luft', name: o.label, sub: 'Luftfahrt-Ebene' + (o.hint ? ' · ' + o.hint : ''), n: norm(o.label + ' ' + (o.hint || '') + ' ebene luftfahrt'), toggle: true, state: function () { return !!s.overlays[o.id]; }, icon: 'layers', go: function () { app.setOverlay(o.id, !s.overlays[o.id]); } });
      });
      var tab = function (name, sub, kw, id, sec) {
        out.push({ name: name, sub: sub, n: norm(name + ' ' + sub + ' ' + kw), icon: 'tab', tab: id, go: function () { app.setTab(id); if (sec) { var d = app.openSection(sec); if (d && d.scrollIntoView) setTimeout(function () { try { d.scrollIntoView({ block: 'start' }); } catch (e) { /* ohne Rollen */ } }, 60); } } });
      };
      tab('GAFOR-Routen', 'Kategorien der Routen, Bulletin einfügen', 'gafor bulletin schätzen', 'gafor');
      tab('Flugwetter', 'METAR, TAF, Wetter auf der Karte', 'wetter metar taf', 'wetter');
      tab('METAR und TAF entschlüsseln', 'Eine Meldung einfügen und im Klartext lesen', 'decode dekodieren', 'wetter', 'wx-decode');
      tab('Dichtehöhe', 'Rechner im Reiter «Wetter»', 'density altitude rechner', 'wetter', 'wx-tools');
      tab('Seitenwind', 'Rechner im Reiter «Wetter»', 'crosswind querwind rechner', 'wetter', 'wx-tools');
      tab('Sonne und Dämmerung', 'Sonnenaufgang, Sonnenuntergang, bürgerliche Dämmerung', 'sonnenaufgang sonnenuntergang nacht', 'wetter', 'wx-tools');
      tab('Routenplaner', 'Start, Ziel und Punkte dazwischen', 'route planen flugplan navlog', 'plan');
      tab('Route exportieren', 'GPX, Garmin FPL, KML, ForeFlight', 'export foreflight garmin gpx fpl kml skydemon', 'plan', 'plan-export');
      tab('Gespeicherte Routen', 'Eigene Routen laden', 'meine routen', 'plan', 'plan-saved');
      tab('Flugmodus', 'Virtuell über das Gelände fliegen', 'fliegen flug simulator virtuell', 'flug');
      tab('Karte und Ebenen', 'Grundkarte, Ebenen, Gelände und Ansicht', 'einstellungen ebenen', 'karte');
      tab('Maustasten und Ansicht', 'Welche Taste dreht, Überhöhung, Kamera, Einheiten', 'maus rechtsklick linksklick überhöhung einheit meter fuss kamera', 'karte', 'k-view');
      tab('Konto', 'Anmelden und Routen abgleichen', 'login anmelden registrieren passwort', 'konto');
      tab('Info und Quellen', 'Bedienung, Datenquellen, Lizenzen', 'hilfe anleitung quellen', 'info');
      out.push({ name: 'Ganze Schweiz zeigen', sub: 'Zurück zur Übersicht', n: norm('ganze schweiz übersicht home start'), icon: 'find', go: function () { app.goHome(true); } });
      out.push({ name: 'Dunkle Darstellung', sub: 'Zwischen hell und dunkel wechseln', n: norm('dunkel hell darstellung nachtmodus dark mode theme'), toggle: true, state: function () { return app.isDark(); }, icon: 'tab', go: function () { app.setTheme(app.isDark() ? 'light' : 'dark'); } });
      return out;
    }
    function fromApp(n) {
      if (!appItems) appItems = buildAppItems();
      var out = [];
      appItems.forEach(function (it, i) {
        if (it.tab && app.tabOk && !app.tabOk(it.tab)) return;          // Reiter des anderen Modus
        if (it.only && app.modeOk && !app.modeOk(it.only)) return;
        var sc = scoreOf(it.n, n); if (sc === null) return;
        out.push({ cat: 'app', icon: it.icon, name: it.name, sub: it.sub, score: sc + (norm(it.name).indexOf(n) === 0 ? -5 : 0) + i / 1000, state: it.state || null, toggle: !!it.toggle, go: it.go, key: 'app|' + it.name });
      });
      return out;
    }
    function fromCams(n) {
      var W = window.AlpiWebcams, out = [];
      if (!file || !W || !W.list || n.length < 2) return out;
      var rs = /^(roundshot|panorama|360)/.test(n);          // «Roundshot» listet alle Panoramakameras
      W.list().forEach(function (c) {
        var sc = rs && c.rs ? 25 : scoreOf(norm(c.name || ''), n); if (sc === null) return;
        out.push({ cat: 'cam', icon: 'cam', name: c.name || 'Webcam', sub: c.rs ? 'Roundshot · 360°-Panorama' : 'Webcam' + (c.kind && c.kind !== 'Webcam' ? ' · ' + c.kind : ''), score: sc + (c.rs ? 0.3 : 0.4), key: 'cam|' + c.id,
          go: function () { if (W.state && !W.state().on) W.set(true); app.flyToPoint(c.lon, c.lat, 12); setTimeout(function () { W.open(c.id); }, 60); } });
      });
      return out;
    }
    function fromFerratas(n) {
      var T = window.AlpiTrails, out = [];
      if (!file || !T || !T.ferratas || n.length < 2 || !hikeMode()) return out;
      var all = /^(klettersteig|kletter|ferrata|via ferrata)/.test(n);
      T.ferratas().forEach(function (f) {
        if (!f.name) return;
        var sc = all ? 25 : scoreOf(norm(f.name), n); if (sc === null) return;
        out.push({ cat: 'weg', icon: 'ferrata', name: f.name, sub: 'Klettersteig' + (f.scale ? ' · Schwierigkeit ' + f.scale : '') + (f.km ? ' · ' + L.dec(f.km, 1) + ' km' : ''), score: sc + 0.3, key: 'vf|' + f.id, go: function () { T.showFerrata(f.id); } });
      });
      return out;
    }
    function fromHuts(n) {
      var H = window.AlpiHuts, out = [];
      if (!file || !H || !H.list || n.length < 2 || !hikeMode()) return out;
      var all = /^(hütte|huette|hutte|sac|cabane|capanna|biwak|bivacco)/.test(n);
      H.list().forEach(function (h) {
        var sc = all ? 25 : scoreOf(norm(h.name + ' ' + (h.alt || '')), n); if (sc === null) return;
        out.push({ cat: 'weg', icon: 'hut', name: h.name, sub: h.kind + (h.ele ? ' · ' + app.elevLabel(h.ele) : '') + (h.sac ? ' · SAC' : ''), score: sc + 0.35, key: 'hut|' + h.id,
          go: function () { H.show(h.id); } });
      });
      return out;
    }
    function localItems(q) {
      var n = norm(q); if (!n) return [];
      return fromCoord(q).concat(fromIndex(q, n), fromSaved(n), fromApp(n), fromCams(n), fromFerratas(n), fromHuts(n)).filter(function (it) { return catOk(it.cat); });
    }

    /* ---------- online: Ortsnamen, Wanderrouten, Klettersteige ---------- */
    function online(q, my) {
      if (!file || q.length < 3) return;
      if (S.abort) { try { S.abort.abort(); } catch (e) { /* egal */ } }
      S.abort = window.AbortController ? new AbortController() : null;
      var signal = S.abort ? S.abort.signal : undefined, T = window.AlpiTrails, n = norm(q);
      var done = function () { if (my !== S.seq) return; S.pending = Math.max(0, S.pending - 1); render(); };
      var add = function (items) {
        if (my !== S.seq || !items || !items.length) return;
        var seen = {}; S.items.forEach(function (it) { seen[it.key] = true; if (it.cat === 'ort') seen['n|' + norm(it.name)] = true; });
        items.forEach(function (it) { if (seen[it.key] || (it.dedupe && seen[it.dedupe])) return; seen[it.key] = true; S.items.push(it); });
      };
      S.pending++;
      app.search.remote(q, signal).then(function (found) {
        add((found || []).map(function (it, i) {
          return { cat: 'ort', icon: 'pin', name: it.name, sub: (it.fullKind || it.kind) + (it.rest ? ' · ' + it.rest : '') + ' · swisstopo', score: scoreOr(it.n, n) + 2 + i / 100,
            key: 'st|' + it.n + '|' + (it.rest || ''), dedupe: 'n|' + it.n,
            go: function () { app.flyToPoint(it.pt.lon, it.pt.lat, 12.5); app.search.pin(it.pt.lon, it.pt.lat); app.openPosition({ lng: it.pt.lon, lat: it.pt.lat }, it.name, (it.fullKind || it.kind) + ' (swisstopo)'); } };
        }));
      }).catch(function () { /* ohne Ortsnamen von swisstopo */ }).then(done);
      if (T && T.findRoutes && hikeMode()) {
        S.pending++;
        T.findRoutes(q, signal).then(function (found) {
          add((found || []).map(function (r, i) {
            return { cat: 'weg', icon: 'hike', name: r.title, sub: 'Wanderroute' + (r.nr ? ' ' + r.nr : '') + ' · Wanderland Schweiz', score: scoreOr(norm(r.title), n) + i / 100, key: 'wl|' + r.id, go: function () { T.showRoute(r.id, r.title, r.nr); } };
          }));
        }).catch(function () { /* ohne Wanderrouten */ }).then(done);
      }
      if (T && T.loadFerratas && !T.ferratasReady() && hikeMode()) {
        S.pending++;
        T.loadFerratas().then(function () { add(fromFerratas(n)); }).catch(function () { /* ohne Klettersteige */ }).then(done);
      }
    }

    /* ---------- Anzeige ---------- */
    function option(it) {
      var i = S.opts.length, st = null;
      if (it.state) { var on = false; try { on = !!it.state(); } catch (e) { on = false; } st = el('span', { class: 'r-state' + (on ? ' on' : ''), text: it.toggle ? (on ? 'ein' : 'aus') : (on ? 'aktiv' : '') }); if (!it.toggle && !on) st = null; }
      var li = el('li', { role: 'option', id: 'sr-' + i, 'aria-selected': 'false', 'data-cat': it.cat || '' }, [
        el('span', { class: 'r-ic' }, [icon(it.icon)]),
        el('span', { class: 'r-text' }, [el('span', { class: 'r-name', text: it.name }), it.sub ? el('span', { class: 'r-sub', text: it.sub }) : null]),
        st]);
      li.addEventListener('mousedown', function (ev) { ev.preventDefault(); });          // das Suchfeld behält den Fokus
      li.addEventListener('click', function () { choose(i); });
      S.opts.push(it); list.appendChild(li);
    }
    function head(text) { list.appendChild(el('li', { class: 'r-head', role: 'presentation', text: text })); }
    function render() {
      clear(list); S.opts = []; S.active = -1; input.removeAttribute('aria-activedescendant');
      var q = S.q;
      if (!q) {          // noch nichts getippt: die letzten Treffer und ein paar Anregungen
        if (recent.length) { head('Zuletzt gesucht'); recent.forEach(function (r) { option({ icon: 'clock', name: r.name, sub: r.sub || '', fill: r.q || r.name }); }); }
        head('Zum Ausprobieren');
        var tips = hikeMode() ? [['Säntis', 'Gipfel mit Höhe', 'peak'], ['Gotthard', 'Pass oder Ort', 'pass']] : [['LSZB', 'Flugplatz nach Kennung oder Name', 'ap'], ['Gotthard', 'Pass, Route oder Ort', 'pass'], ['Säntis', 'Gipfel mit Höhe', 'peak']];
        if (file && hikeMode()) tips.push(['Via Alpina', 'Wanderroute von Wanderland Schweiz', 'hike'], ['Hütte', 'SAC-Hütten und Biwaks mit Kontakt', 'hut'], ['Klettersteig', 'Alle Klettersteige der Schweiz', 'ferrata']);
        tips.push(['Luftbild', 'Karte und Ebenen umschalten', 'layers'], ['46.5 8.2', 'Koordinaten, auch LV95', 'coord']);
        tips.forEach(function (t) { option({ icon: t[2], name: t[0], sub: t[1], fill: t[0] }); });
        foot.textContent = '';
        return;
      }
      var groups = {};
      S.items.forEach(function (it) { (groups[it.cat] = groups[it.cat] || []).push(it); });
      Object.keys(groups).forEach(function (k) { groups[k].sort(function (a, b) { return a.score - b.score || a.name.localeCompare(b.name, 'de'); }); });
      var order = cats.filter(function (c) { return c.id !== 'all' && groups[c.id] && catOk(c.id); });
      if (S.cat === 'all') order.sort(function (a, b) { return Math.floor(groups[a.id][0].score / 10) - Math.floor(groups[b.id][0].score / 10); });          // die Gruppe mit dem besten Treffer zuerst
      else order = order.filter(function (c) { return c.id === S.cat; });
      order.forEach(function (c) {
        var g = groups[c.id], lim = S.cat === 'all' ? 4 : 60;
        if (S.cat === 'all') head(c.title + (g.length > lim ? ' · ' + g.length : ''));
        g.slice(0, lim).forEach(option);
        if (S.cat === 'all' && g.length > lim) option({ icon: 'find', name: 'Alle ' + g.length + ' Treffer in «' + c.label + '»', sub: '', more: c.id });
      });
      if (!S.opts.length) {
        var other = S.cat !== 'all' && S.items.length;
        list.appendChild(el('li', { class: 'r-wait r-empty', role: 'presentation', text: S.pending ? 'Suche online …' : other ? 'Hier nichts gefunden. Unter «Alles» gibt es ' + S.items.length + ' Treffer.' : 'Nichts gefunden.' }));
      } else if (S.pending) {
        list.appendChild(el('li', { class: 'r-wait', role: 'presentation', text: 'Suche online …' }));
      }
      foot.textContent = !file ? '' : hikeMode() ? 'Online dabei: Ortsnamen von swisstopo, Wanderrouten von Wanderland Schweiz, Klettersteige und Hütten aus OpenStreetMap.' : 'Online dabei: Ortsnamen von swisstopo.';
    }
    function markCats() {
      Array.prototype.forEach.call(catBox.querySelectorAll('button'), function (b) { b.setAttribute('aria-pressed', String(b.getAttribute('data-cat') === S.cat)); });
    }
    function setCat(id) { S.cat = id; markCats(); render(); try { list.scrollTop = 0; } catch (e) { /* egal */ } }
    function setActive(i) {
      var items = list.querySelectorAll('li[role="option"]'); if (!items.length) return;
      S.active = (i + items.length) % items.length;
      Array.prototype.forEach.call(items, function (li, k) { li.setAttribute('aria-selected', String(k === S.active)); });
      L.reveal(items[S.active]);
      input.setAttribute('aria-activedescendant', 'sr-' + S.active);
    }

    /* ---------- Ablauf ---------- */
    var stale = false;
    function search() {
      stale = false;
      var q = input.value.trim();
      S.q = q; S.seq++; S.pending = 0;
      clearBtn.hidden = !input.value;
      if (S.abort) { try { S.abort.abort(); } catch (e) { /* egal */ } S.abort = null; }
      S.items = q ? localItems(q) : [];
      if (q) online(q, S.seq);
      render();
    }
    var run = debounce(search, 170);
    function markModeCats() {
      Array.prototype.forEach.call(catBox.querySelectorAll('button'), function (b) { b.hidden = !catOk(b.getAttribute('data-cat')); });
      if (!catOk(S.cat)) { S.cat = 'all'; markCats(); }
    }
    function openWin() {
      if (S.open) return;
      S.open = true; appItems = null; markModeCats();
      win.hidden = false; list.hidden = false; input.setAttribute('aria-expanded', 'true');
      document.body.classList.add('search-open');
      if (!app.wide()) { box.classList.add('open'); back.hidden = false; }
      if (app.closeMenus) app.closeMenus(false);
      search();
      L.emit('search', true);
    }
    function closeWin(blur) {
      if (!S.open) return;
      S.open = false; run.cancel();
      win.hidden = true; list.hidden = true; input.setAttribute('aria-expanded', 'false'); input.removeAttribute('aria-activedescendant');
      document.body.classList.remove('search-open');
      box.classList.remove('open'); back.hidden = true;
      if (blur !== false) input.blur();
      L.emit('search', false);
    }
    function remember(it, q) {
      if (it.fill || it.more || it.toggle) return;
      recent = [{ q: it.name.replace(/\s{2,}/g, ' '), name: it.name, sub: it.sub || '' }].concat(recent.filter(function (r) { return r.name !== it.name; })).slice(0, 5);
      store.set('search-recent', recent);
    }
    function choose(i) {
      var it = S.opts[i]; if (!it) return;
      if (it.more) { setCat(it.more); return; }
      if (it.fill) { input.value = it.fill; try { input.focus(); } catch (e) { /* egal */ } search(); return; }
      remember(it, S.q);
      if (it.toggle) { try { it.go(); } catch (e) { if (window.console) console.error(e); } render(); return; }          // Schalter: das Fenster bleibt, der Stand steht daneben
      closeWin(true);
      try { it.go(); } catch (e) { if (window.console) console.error(e); }
    }

    cats.forEach(function (c) {
      var b = el('button', { type: 'button', 'data-cat': c.id, 'aria-pressed': String(c.id === 'all'), text: c.label });
      b.addEventListener('mousedown', function (ev) { ev.preventDefault(); });
      b.addEventListener('click', function () { setCat(c.id); });
      catBox.appendChild(b);
    });
    input.addEventListener('focus', openWin);
    input.addEventListener('click', openWin);
    input.addEventListener('input', function () { stale = true; clearBtn.hidden = !input.value; openWin(); run(); });
    input.addEventListener('keydown', function (ev) {
      if (ev.key === 'ArrowDown') { ev.preventDefault(); openWin(); setActive(S.active + 1); }
      else if (ev.key === 'ArrowUp') { ev.preventDefault(); setActive(S.active - 1); }
      else if (ev.key === 'Enter') {
        ev.preventDefault();
        if (stale) { run.cancel(); search(); }          // schnell getippt und gleich Enter: zuerst zum jetzigen Text suchen
        choose(S.active >= 0 ? S.active : 0);
      } else if (ev.key === 'Escape') { ev.preventDefault(); ev.stopPropagation(); closeWin(true); }
    });
    clearBtn.addEventListener('mousedown', function (ev) { ev.preventDefault(); });
    clearBtn.addEventListener('click', function () { input.value = ''; clearBtn.hidden = true; app.search.pin(null); try { input.focus(); } catch (e) { /* egal */ } openWin(); search(); });
    back.addEventListener('click', function () { closeWin(true); });
    box.addEventListener('focusout', function (ev) { if (S.open && ev.relatedTarget && !box.contains(ev.relatedTarget)) closeWin(false); });
    document.addEventListener('pointerdown', function (ev) { if (S.open && !box.contains(ev.target)) closeWin(true); }, true);
    L.on('escape', function (esc) { if (S.open) { closeWin(true); esc.handled = true; } });
    L.on('flying', function (on) { if (on) closeWin(true); });
    L.on('mode', function () { appItems = null; markModeCats(); if (S.open) search(); });
    window.addEventListener('resize', debounce(function () { if (S.open) { var phone = !app.wide(); box.classList.toggle('open', phone); back.hidden = !phone; } }, 150));
    // «/» oder Ctrl + K: von überall ins Suchfeld
    document.addEventListener('keydown', function (ev) {
      if (document.body.classList.contains('flying')) return;
      var t = ev.target, typing = t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.tagName === 'SELECT' || t.isContentEditable);
      var slash = ev.key === '/' && !typing && !ev.ctrlKey && !ev.metaKey && !ev.altKey, k = (ev.key === 'k' || ev.key === 'K') && (ev.ctrlKey || ev.metaKey) && !ev.altKey;
      if (!slash && !k) return;
      ev.preventDefault();
      try { input.focus(); input.select(); } catch (e) { /* egal */ }
    });
    clearBtn.hidden = !input.value;

    window.AlpiSearch = {
      open: function () { try { input.focus(); } catch (e) { /* egal */ } openWin(); }, close: function () { closeWin(true); },
      query: function (q, cat) { input.value = q; openWin(); if (cat) S.cat = cat; markCats(); search(); return S.items.length; },
      state: function () { return { open: S.open, cat: S.cat, q: S.q, pending: S.pending, items: S.items.length, options: S.opts.map(function (o) { return { cat: o.cat || '', name: o.name, sub: o.sub || '' }; }) }; },
      choose: choose
    };
  });
})();
