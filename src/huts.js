/* AlpiNav – Hütten (window.AlpiHuts).
 *
 * Zu Fuss: Berghütten und Biwaks der Schweiz aus OpenStreetMap: Name, Höhe, Betreiber (SAC-Sektion), Hüttenwart, Schlafplätze,
 * Winterraum, Öffnungszeiten, Verpflegung, Bezahlen, Preis und der Kontakt (Telefon, E-Mail, Website, Reservation), wo er erfasst ist.
 * Die Kontaktangaben der SAC-Hütten stammen in OpenStreetMap aus der Schnittstelle des SAC (mit seiner Erlaubnis eingetragen).
 * Die Liste ist fest eingebaut (huts-data.js); ein Bot auf GitHub holt sie jede Woche neu (tools/huts_update.js). Fehlt sie, fragt
 * die App Overpass direkt und behält die Antwort eine Woche im Browser. Ein Tipp auf eine Hütte zeigt alles und plant auf Wunsch den
 * Weg dorthin. Im Reiter «Wandern» stehen die Hütten in der Nähe des Kartenausschnitts. Das Aufbereiten ist reine Rechnung und läuft
 * auch unter Node. */
(function (root, factory) {
  'use strict';
  var node = typeof module === 'object' && module.exports;
  var api = factory(root, node ? require('./lib.js') : root.AlpiLib);
  if (node) module.exports = api; else root.AlpiHuts = api;
})(typeof self !== 'undefined' ? self : this, function (root, L) {
  'use strict';
  var QUERY = '[out:json][timeout:60];area(3600051701)->.ch;(nwr["tourism"="alpine_hut"](area.ch);nwr["tourism"="wilderness_hut"](area.ch););out tags center qt;';
  var SAC = /(^|[^a-z])(sac|cas)([^a-z]|$)|schweizer alpen.?club|club alpin suisse|club alpino svizzero/i;

  function clean(v, max) { return String(v === undefined || v === null ? '' : v).replace(/\s+/g, ' ').trim().slice(0, max || 120); }
  function num(v) { var x = parseFloat(String(v === undefined || v === null ? '' : v).replace(',', '.').replace(/[^\d.\-]/g, '')); return isFinite(x) ? x : null; }
  /* Telefon: nur Ziffern, Leerzeichen und + ( ) / . - ; für den Link nur + und Ziffern */
  function phones(v) {
    return clean(v, 200).split(/\s*[;,]\s*/).map(function (p) {
      var shown = p.replace(/[^\d+()\/.\- ]/g, '').replace(/\s+/g, ' ').trim(), dial = shown.replace(/[^\d+]/g, '');
      if (dial.indexOf('+') > 0) dial = dial.replace(/\+/g, '');
      if (dial.replace(/\D/g, '').length < 9 || dial.replace(/\D/g, '').length > 15) return null;
      if (/^00/.test(dial)) dial = '+' + dial.slice(2);
      else if (/^0/.test(dial)) dial = '+41' + dial.slice(1);          // Schweizer Nummer ohne Landesvorwahl
      return { shown: shown, tel: dial };
    }).filter(Boolean).slice(0, 2);
  }
  function email(v) {
    var e = clean(v, 120).split(/\s*[;,]\s*/)[0] || '';
    e = e.replace(/^mailto:/i, '');
    return /^[^\s@<>"'()]+@[^\s@<>"'()]+\.[a-z]{2,}$/i.test(e) ? e : '';
  }
  function website(v) {
    var w = clean(v, 300).split(/\s*;\s*/)[0] || '';
    if (/^https?:\/\/[^\s<>"']+$/i.test(w)) return w;
    if (/^(www\.)?[a-z0-9-]+(\.[a-z0-9-]+)*\.[a-z]{2,}(\/[^\s<>"']*)?$/i.test(w)) return 'https://' + w;
    return '';
  }
  /* Öffnungszeiten von OpenStreetMap («Jun 15-Sep 30: 00:00-24:00; Oct off») in Worten. Unbekanntes bleibt, wie es ist. */
  var DAYS = { Mo: 'Mo', Tu: 'Di', We: 'Mi', Th: 'Do', Fr: 'Fr', Sa: 'Sa', Su: 'So' };
  var MONTHS = { Jan: 'Jan.', Feb: 'Feb.', Mar: 'März', Apr: 'April', May: 'Mai', Jun: 'Juni', Jul: 'Juli', Aug: 'Aug.', Sep: 'Sept.', Oct: 'Okt.', Nov: 'Nov.', Dec: 'Dez.' };
  function hoursText(v) {
    var s = clean(v, 120);
    if (!s) return '';
    if (/^24\/7$/.test(s)) return 'ganzjährig';
    return s.split(/\s*;\s*/).map(function (part) {
      return part
        .replace(/\b(Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)\s+(\d{1,2})\b/g, function (m, mo, d) { return parseInt(d, 10) + '. ' + MONTHS[mo]; })
        .replace(/\b(Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)\b/g, function (m) { return MONTHS[m]; })
        .replace(/\s*-\s*/g, ' bis ')
        .replace(/:?\s*00:00 bis 24:00\b/g, '')
        .replace(/\bMo bis Su\b/g, 'täglich').replace(/\bPH\b/g, 'Feiertage')
        .replace(/\b(Mo|Tu|We|Th|Fr|Sa|Su)\b/g, function (d) { return DAYS[d]; })
        .replace(/\bsunrise\b/g, 'Sonnenaufgang').replace(/\bsunset\b/g, 'Sonnenuntergang').replace(/,(?=\S)/g, ', ')
        .replace(/\s+off$/i, ': zu').replace(/\s+closed$/i, ': zu').replace(/\s+open$/i, '') || 'durchgehend';
    }).join('; ');
  }
  function yes(v) { return /^(yes|ja|only)$/i.test(clean(v, 12)); }
  function kindOf(t, sac) {
    if (t.tourism === 'wilderness_hut') return 'Biwak';
    return sac ? 'SAC-Hütte' : 'Berghütte';
  }
  /* Antwort von Overpass in Hütten verwandeln */
  function normalize(elements) {
    var out = [], seen = {};
    (elements || []).forEach(function (e) {
      if (!e || !e.tags) return;
      var t = e.tags;
      if (t.tourism !== 'alpine_hut' && t.tourism !== 'wilderness_hut') return;
      var lon = e.type === 'node' ? e.lon : e.center && e.center.lon, lat = e.type === 'node' ? e.lat : e.center && e.center.lat;
      if (!isFinite(lon) || !isFinite(lat)) return;
      var id = 'h' + String(e.type || 'n').charAt(0) + e.id;
      if (seen[id]) return;
      seen[id] = true;
      var operator = clean(t.operator, 80), owner = clean(t.owner, 80);
      var sac = SAC.test(operator) || SAC.test(owner) || SAC.test(clean(t['operator:short'], 20)) || SAC.test(clean(t.brand, 40));
      var name = clean(t.name || t['name:de'] || t['name:fr'] || t['name:it'], 80);
      var ele = num(t.ele); if (ele !== null && (ele < 200 || ele > 4900)) ele = null;
      var beds = num(t.beds !== undefined ? t.beds : t.capacity); if (beds !== null && (beds < 1 || beds > 500)) beds = null;
      var winter = t.winter_room === 'yes' || num(t['winter_room:capacity']) > 0 || num(t['capacity:winter_room']) > 0 ? (num(t['winter_room:capacity']) || num(t['capacity:winter_room']) || true) : t.winter_room === 'no' ? false : null;
      var kind = kindOf(t, sac);
      var meals = [yes(t.breakfast) ? 'Frühstück' : '', yes(t.lunch) ? 'Mittagessen' : '', yes(t.dinner) ? 'Abendessen' : ''].filter(Boolean);
      if (!meals.length && yes(t.food)) meals.push('ja');
      if (yes(t.kitchen) || yes(t.self_catering)) meals.push('Kochstelle zum Selberkochen');
      var pay = [yes(t['payment:cash']) ? 'bar' : '', yes(t['payment:credit_cards']) || yes(t['payment:debit_cards']) ? 'Karte' : '', yes(t['payment:twint']) ? 'Twint' : '', yes(t['payment:reka']) ? 'Reka' : ''].filter(Boolean);
      var price = clean(t.charge || t['charge:night'] || '', 80);
      if (!price && t.fee === 'no') price = 'kostenlos';
      out.push({ id: id, osm: String(e.type || 'node') + '/' + e.id, name: name || (kind === 'Biwak' ? 'Biwak ohne Namen' : 'Hütte ohne Namen'), named: !!name,
        alt: clean([t['name:fr'], t['name:it'], t.alt_name].filter(function (x) { return x && x !== name; }).join(' '), 120),
        kind: kind, sac: sac, operator: operator, owner: owner && owner !== operator ? owner : '', ele: ele === null ? null : Math.round(ele), beds: beds === null ? null : Math.round(beds), winter: winter,
        hours: clean(t.opening_hours, 80), open: hoursText(t.opening_hours), reservation: /^(required|yes|recommended|no)$/.test(t.reservation || '') ? t.reservation : '',
        warden: clean(t['contact:person'] || '', 80), meals: meals, pay: pay, price: price,
        water: t.drinking_water === 'yes' ? true : t.drinking_water === 'no' ? false : null, dog: /^(yes|no|leashed)$/.test(t.dog || '') ? t.dog : '',
        phones: phones(t.phone || t['contact:phone'] || t['contact:mobile'] || ''), email: email(t.email || t['contact:email'] || ''),
        web: website(t.website || t['contact:website'] || t.url || ''), book: website(t['reservation:website'] || t['booking:website'] || ''),
        lon: Math.round(lon * 1e5) / 1e5, lat: Math.round(lat * 1e5) / 1e5 });
    });
    out.sort(function (a, b) { return (b.named - a.named) || a.name.localeCompare(b.name, 'de'); });
    return out;
  }
  /* Die Merkmale, die normalize() liest: nur sie kommen in die fest eingebaute Liste (tools/huts_update.js) */
  var TAGS = ['tourism', 'name', 'name:de', 'name:fr', 'name:it', 'alt_name', 'operator', 'operator:short', 'owner', 'brand', 'ele', 'beds', 'capacity',
    'winter_room', 'winter_room:capacity', 'capacity:winter_room', 'opening_hours', 'reservation', 'phone', 'contact:phone', 'contact:mobile', 'email',
    'contact:email', 'website', 'contact:website', 'url', 'reservation:website', 'booking:website', 'contact:person', 'breakfast', 'lunch', 'dinner', 'food',
    'kitchen', 'self_catering', 'drinking_water', 'payment:cash', 'payment:credit_cards', 'payment:debit_cards', 'payment:twint', 'payment:reka', 'charge',
    'charge:night', 'fee', 'dog'];
  var api = { QUERY: QUERY, TAGS: TAGS, normalize: normalize, phones: phones, email: email, website: website, hoursText: hoursText };
  if (!root.document) return api;

  /* ================= Anzeige im Browser ================= */
  var $ = L.$, el = L.el, store = L.store;
  var ENDPOINTS = ['https://overpass-api.de/api/interpreter', 'https://overpass.private.coffee/api/interpreter', 'https://overpass.kumi.systems/api/interpreter'];
  var REG = 'KlokanTech Noto Sans Regular', KEEP_MS = 7 * 24 * 3600000, VERSION = 2, FROM = 8.5;
  var saved = store.get('huts', {}) || {};
  /* Drei Gruppen mit ihrer Farbe, auf der Karte, in der Liste und im Fenster gleich: SAC rot, andere Hütten braun, Biwaks grau */
  var CATS = [
    { id: 'sac', name: 'SAC-Hütten', one: 'SAC-Hütte', color: '#c8102e', note: 'Hütten des Schweizer Alpen-Clubs' },
    { id: 'other', name: 'Berghütten', one: 'Berghütte', color: '#8a5a2b', note: 'Hütten anderer Vereine und Private' },
    { id: 'biwak', name: 'Biwaks', one: 'Biwak', color: '#475569', note: 'Unbewartete Unterstände' }
  ];
  var CAT = {};
  CATS.forEach(function (c) { CAT[c.id] = c; });
  function catOf(h) { return h.kind === 'Biwak' ? 'biwak' : h.sac ? 'sac' : 'other'; }
  var prefs = { on: saved.on !== false, cats: {} };
  CATS.forEach(function (c) { prefs.cats[c.id] = !(saved.cats && saved.cats[c.id] === false); });
  function shown(h) { return prefs.cats[catOf(h)] !== false; }
  var app = null, map = null, ui = {}, list = [], byId = {}, state = 'idle', error = '', loadedAt = 0, failedAt = 0, loading = null, source = '';

  function usable() { return !!app && !app.artifact; }
  function foot() { return !app || !app.mode || app.mode() === 'fuss'; }
  function index() { byId = {}; list.forEach(function (h) { byId[h.id] = h; }); }
  function post(url, body, ms) {
    var ctl = typeof AbortController === 'function' ? new AbortController() : null, timer = setTimeout(function () { if (ctl) ctl.abort(); }, ms);
    return fetch(url, { method: 'POST', body: body, headers: { 'Content-Type': 'application/x-www-form-urlencoded; charset=UTF-8' }, credentials: 'omit', referrerPolicy: 'no-referrer', signal: ctl ? ctl.signal : undefined })
      .then(function (r) { if (!r.ok) throw new Error('HTTP ' + r.status); return r.json(); })
      .then(function (j) { clearTimeout(timer); return j; }, function (e) { clearTimeout(timer); throw e; });
  }
  function overpass(k) {
    k = k || 0;
    return post(ENDPOINTS[k], 'data=' + encodeURIComponent(QUERY), 70000).then(function (j) {
      if (!j || !Array.isArray(j.elements)) throw new Error('unerwartete Antwort');
      return j.elements;
    }).catch(function (e) { if (k + 1 < ENDPOINTS.length) return overpass(k + 1); throw e; });
  }
  /* Die fest eingebaute Liste (huts-data.js, vom Bot auf GitHub jede Woche neu geholt): gleich da, ohne Abfrage */
  function bundled() {
    var B = root.AlpiHutsData, at;
    if (!B || !Array.isArray(B.elements) || !B.elements.length) return null;
    at = Date.parse(B.at || '');
    return { list: normalize(B.elements), at: isFinite(at) ? at : 0 };
  }
  function load(force) {
    if (!usable()) return Promise.resolve(false);
    if (loading) return loading;
    if (!force && state === 'ready') return Promise.resolve(true);
    var b = force ? null : bundled();
    if (b && b.list.length) {
      list = b.list; loadedAt = b.at; source = 'bundle'; state = 'ready'; error = ''; index(); sync();
      return Promise.resolve(true);
    }
    var cache = force ? null : store.get('huts-data', null);
    if (cache && cache.v === VERSION && Array.isArray(cache.list) && cache.list.length && Date.now() - cache.at < KEEP_MS) {
      list = cache.list; loadedAt = cache.at; source = 'live'; state = 'ready'; error = ''; index(); sync();
      return Promise.resolve(true);
    }
    if (!force && failedAt && Date.now() - failedAt < 10 * 60000) return Promise.resolve(false);
    state = 'loading'; error = ''; renderUi();
    loading = overpass().then(normalize).then(function (all) {
      if (!all.length) throw new Error('leer');
      list = all; loadedAt = Date.now(); source = 'live'; state = 'ready'; failedAt = 0; index();
      store.set('huts-data', { v: VERSION, at: loadedAt, list: list });
      loading = null; sync(); L.emit('huts', 'loaded', true); return true;
    }).catch(function (e) {
      loading = null; failedAt = Date.now(); state = list.length ? 'ready' : 'error';
      error = 'Die Hütten sind im Moment nicht abrufbar' + (e && e.message ? ' (' + e.message + ')' : '') + '.';
      sync(); return false;
    });
    return loading;
  }

  /* ---------- Karte ---------- */
  function drawSymbols() {
    var hut = function (fill) {
      return app.drawIcon(26, 26, function (x) {
        x.beginPath(); x.arc(13, 13, 11, 0, 6.2832); x.fillStyle = '#ffffff'; x.fill();
        x.beginPath(); x.arc(13, 13, 9.6, 0, 6.2832); x.fillStyle = fill; x.fill();
        x.fillStyle = '#ffffff';          // Haus mit Giebel
        x.beginPath(); x.moveTo(7.2, 13.4); x.lineTo(13, 7.6); x.lineTo(18.8, 13.4); x.lineTo(17.2, 13.4); x.lineTo(17.2, 18.4); x.lineTo(8.8, 18.4); x.lineTo(8.8, 13.4); x.closePath(); x.fill();
        x.fillStyle = fill; x.fillRect(11.6, 14.6, 2.8, 3.8);
      });
    };
    CATS.forEach(function (c) { if (!map.hasImage('hut-' + c.id)) app.addIcon('hut-' + c.id, hut(c.color)); });
  }
  function data() {
    var out = [];
    if (prefs.on && state === 'ready') list.forEach(function (h) {
      if (!shown(h)) return;
      var c = catOf(h);
      out.push({ type: 'Feature', geometry: { type: 'Point', coordinates: [h.lon, h.lat] },
        properties: { id: h.id, cat: c, icon: 'hut-' + c, label: h.named ? h.name : '', pri: c === 'sac' ? 0 : c === 'other' ? 1 : 2 } });
    });
    return { type: 'FeatureCollection', features: out };
  }
  function addLayers() {
    if (map.getSource('huts')) return;
    drawSymbols();
    map.addSource('huts', { type: 'geojson', data: data(), attribution: 'Hütten: © <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener">OpenStreetMap</a>' });
    var under = ['lake-labels', 'places'].filter(function (l) { return map.getLayer(l); })[0];
    map.addLayer({ id: 'huts-sym', type: 'symbol', source: 'huts', minzoom: FROM,
      // die Hütte steht immer da und verdrängt nichts (Webcams, Orte): nur ihr Name weicht aus
      layout: { 'icon-image': ['get', 'icon'], 'icon-size': ['interpolate', ['linear'], ['zoom'], 8.5, 0.62, 11, 0.86, 14, 1.04], 'icon-padding': 2, 'symbol-sort-key': ['get', 'pri'],
        'icon-allow-overlap': true, 'icon-ignore-placement': true,
        'text-field': ['step', ['zoom'], '', 11, ['get', 'label']], 'text-font': [REG], 'text-size': 11.5, 'text-offset': [0, 1.15], 'text-anchor': 'top', 'text-optional': true, 'text-max-width': 9 },
      paint: { 'text-color': ['match', ['get', 'cat'], 'sac', '#8f0b21', 'biwak', '#334155', '#5b3a1a'], 'text-halo-color': 'rgba(255,255,255,0.95)', 'text-halo-width': 1.6 } }, under);
    if (app.extraHit) app.extraHit.push('huts-sym');
  }
  function sync() {
    if (!app) return;
    renderUi();
    if (!usable()) return;
    if ((prefs.on && foot()) || map.getSource('huts')) { addLayers(); map.getSource('huts').setData(data()); }
  }

  /* ---------- Auskunft ---------- */
  function link(href, text, cls) { return el('a', { class: 'btn' + (cls ? ' ' + cls : ''), href: href, target: /^https?:/.test(href) ? '_blank' : null, rel: /^https?:/.test(href) ? 'noopener' : null, text: text }); }
  function open(h, lngLat) {
    if (!h) return;
    var rows = [], meals = h.meals || [], pay = h.pay || [];
    if (h.ele) rows.push(['Höhe', app.elevBoth(h.ele)]);
    if (h.operator) rows.push(['Betreiber', h.operator]);
    if (h.owner) rows.push(['Besitzer', h.owner]);
    if (h.warden) rows.push([h.kind === 'Biwak' ? 'Ansprechperson' : 'Hüttenwart', h.warden]);
    if (h.beds) rows.push(['Schlafplätze', String(h.beds)]);
    if (h.winter !== null && h.winter !== undefined) rows.push(['Winterraum', h.winter === false ? 'nein' : h.winter === true ? 'ja' : 'ja, ' + h.winter + ' Plätze']);
    rows.push(['Offen', h.open || h.hours || (h.web || h.book ? 'nicht erfasst, siehe Website' : '')]);
    rows.push(['Preis', h.price || (h.web || h.book ? 'auf der Website der Hütte' : '')]);
    if (meals.length) rows.push(['Verpflegung', meals.join(', ')]);
    if (h.water !== null && h.water !== undefined) rows.push(['Trinkwasser', h.water ? 'ja' : 'nein']);
    if (pay.length) rows.push(['Bezahlen', pay.join(', ')]);
    if (h.dog) rows.push(['Hunde', { yes: 'erlaubt', no: 'nicht erlaubt', leashed: 'an der Leine' }[h.dog]]);
    if (h.reservation) rows.push(['Reservation', { required: 'nötig', recommended: 'empfohlen', yes: 'möglich', no: 'nicht möglich' }[h.reservation]]);
    var contact = [];
    h.phones.forEach(function (p) { rows.push(['Telefon', p.shown]); contact.push(link('tel:' + p.tel, 'Anrufen' + (h.phones.length > 1 ? ' ' + p.shown : ''), 'primary')); });
    if (h.email) { rows.push(['E-Mail', h.email]); contact.push(link('mailto:' + h.email, 'E-Mail')); }
    if (h.web) contact.push(link(h.web, 'Website'));
    if (h.book && h.book !== h.web) contact.push(link(h.book, 'Reservieren'));
    if (!h.phones.length && !h.email && !h.web) rows.push(['Kontakt', 'nicht erfasst']);
    var node = app.popNode(CAT[catOf(h)].one, h.name, rows, 'OpenStreetMap' + (loadedAt ? ', Stand ' + L.localDay(loadedAt) : ''));
    node.classList.add('pop-hut', 'hut-' + catOf(h));
    var kind = node.querySelector('.kind'); if (kind) kind.insertBefore(badge(catOf(h)), kind.firstChild);
    if (app.hintLink) node.querySelector('.src').appendChild(app.hintLink('huetten'));
    var acts = node.querySelector('.pop-actions');
    contact.forEach(function (c) { acts.appendChild(c); });
    var T = root.AlpiTrails;
    if (T && T.planEnd) {
      var go = el('button', { type: 'button', class: 'btn', text: 'Weg hierher planen' });
      go.addEventListener('click', function () { T.planEnd('b', { lng: h.lon, lat: h.lat, name: h.name }); app.closePopup(); });
      node.appendChild(el('div', { class: 'row' }, [go, el('a', { class: 'btn ghost', href: 'https://www.openstreetmap.org/' + h.osm, target: '_blank', rel: 'noopener', text: 'OpenStreetMap' })]));
    }
    L.emit('popup-hut', h, node);          // Webcams in der Nähe als Knopf (webcams.js)
    app.openPopup(lngLat || { lng: h.lon, lat: h.lat }, node, 12);
    L.emit('huts', 'open', h.id);
  }
  function show(id) {
    var go = function () {
      var h = byId[id]; if (!h) return false;
      if (app.mode && app.mode() !== 'fuss' && app.setMode) app.setMode('fuss');
      if (!prefs.on) set(true);
      app.flyToPoint(h.lon, h.lat, 13.8);
      setTimeout(function () { open(h); }, 80);
      return true;
    };
    if (state === 'ready') return Promise.resolve(go());
    return load(false).then(go);
  }

  /* ---------- Reiter «Wandern»: Hütten in der Nähe ---------- */
  function nearby(n) {
    if (!map || state !== 'ready') return [];
    var c = map.getCenter(), here = [c.lng, c.lat];
    return list.map(function (h) { return { h: h, d: L.hav(here, [h.lon, h.lat]) }; })
      .filter(function (x) { return x.d <= 25 && shown(x.h); })
      .sort(function (a, b) { return a.d - b.d; }).slice(0, n || 8);
  }
  /* Das Zeichen einer Gruppe, wie auf der Karte: Kreis in der Farbe, darin das Haus */
  function badge(cat) {
    var c = CAT[cat] || CAT.other, s = L.svgEl('svg', { viewBox: '0 0 26 26', class: 'hut-badge', 'aria-hidden': 'true' });
    s.appendChild(L.svgEl('circle', { cx: '13', cy: '13', r: '12', fill: '#ffffff' }));
    s.appendChild(L.svgEl('circle', { cx: '13', cy: '13', r: '10.4', fill: c.color }));
    s.appendChild(L.svgEl('path', { d: 'M7.2 13.4 13 7.6l5.8 5.8h-1.6v5H8.8v-5z', fill: '#ffffff' }));
    s.appendChild(L.svgEl('rect', { x: '11.6', y: '14.6', width: '2.8', height: '3.8', fill: c.color }));
    return s;
  }
  function counts() { var n = { sac: 0, other: 0, biwak: 0 }; list.forEach(function (h) { n[catOf(h)]++; }); return n; }
  function renderUi() {
    if (!ui.box) return;
    ui.on.checked = prefs.on;
    L.clear(ui.list);
    var x = $('w-huts-x'), ready = usable() && state === 'ready', n = ready ? counts() : null;
    CATS.forEach(function (c) {
      var r = ui.cats[c.id];
      r.input.checked = prefs.cats[c.id]; r.input.disabled = !prefs.on || !usable();
      r.row.classList.toggle('off', !prefs.on || !usable());
      r.count.textContent = n ? L.int(n[c.id]) : '';
    });
    if (!usable()) { ui.note.textContent = 'Im Artefakt gibt es keine Hütten.'; if (x) x.textContent = ''; return; }
    var total = n ? CATS.reduce(function (a, c) { return a + (prefs.cats[c.id] ? n[c.id] : 0); }, 0) : 0;
    if (x) x.textContent = !prefs.on ? 'aus' : ready ? L.int(total) : '';
    ui.note.className = 'small muted hut-note';
    if (!prefs.on) { ui.note.textContent = 'Die Hütten sind ausgeschaltet.'; return; }
    if (state === 'loading') { ui.note.textContent = 'Die Hütten werden geladen …'; return; }
    if (state === 'error') { ui.note.className = 'small bad hut-note'; ui.note.textContent = error; return; }
    if (!CATS.some(function (c) { return prefs.cats[c.id]; })) { ui.note.textContent = 'Alle drei Gruppen sind ausgeschaltet.'; return; }
    var near = nearby(8);
    ui.note.textContent = (near.length ? 'In der Nähe der Kartenmitte' : 'Keine Hütte bis 25 km um die Kartenmitte') + (loadedAt ? ' · Stand ' + L.localDay(loadedAt) + ' ' : ' ');
    if (app.hintLink) ui.note.appendChild(app.hintLink('huetten'));
    // nach Gruppen, in jeder Gruppe die nächste zuerst
    CATS.forEach(function (c) {
      var mine = near.filter(function (x) { return catOf(x.h) === c.id; });
      if (!mine.length) return;
      ui.list.appendChild(el('div', { class: 'hut-group hut-' + c.id }, [badge(c.id), el('span', { text: c.name })]));
      mine.forEach(function (x) {
        var h = x.h, b = el('button', { type: 'button', class: 'hut-row', 'data-id': h.id, 'data-cat': c.id }, [
          badge(c.id),
          el('span', { class: 'hut-t' }, [el('b', { text: h.name }), el('small', { text: [h.ele ? L.int(h.ele) + ' m' : '', h.beds ? h.beds + ' Plätze' : '', h.phones.length ? 'Telefon' : ''].filter(Boolean).join(' · ') || c.one })]),
          el('span', { class: 'hut-d', text: L.dec(x.d, x.d < 10 ? 1 : 0) + ' km' })]);
        b.addEventListener('click', function () { show(h.id); if (!app.wide()) app.setPanel(false); });
        ui.list.appendChild(b);
      });
    });
  }
  function buildUi() {
    var host = $('huts-box'); if (!host) return;
    ui.box = host;
    ui.on = el('input', { type: 'checkbox', id: 'huts-on' });
    host.appendChild(el('div', { class: 'checks' }, [el('label', { 'data-ic': 'hut', title: 'SAC-Hütten, Berghütten und Biwaks aus OpenStreetMap, mit Kontakt' }, [ui.on, el('span', { text: 'Hütten auf der Karte' })])]));
    // die drei Gruppen mit ihrer Farbe: Legende und Filter in einem
    ui.cats = {};
    var cats = el('div', { class: 'checks hut-cats', role: 'group', 'aria-label': 'Gruppen auf der Karte und in der Liste' });
    host.appendChild(el('p', { class: 'grp-cap', text: 'Nach Farben: auf der Karte und in der Liste' }));
    CATS.forEach(function (c) {
      var input = el('input', { type: 'checkbox', id: 'huts-cat-' + c.id }), count = el('span', { class: 'hc-n' });
      var row = el('label', { class: 'hc-row', title: c.note }, [badge(c.id), el('span', { class: 'hc-t' }, [el('b', { text: c.name }), el('small', { text: c.note })]), count, input]);
      input.addEventListener('change', function () { setCat(c.id, input.checked); });
      ui.cats[c.id] = { input: input, row: row, count: count };
      cats.appendChild(row);
    });
    host.appendChild(cats);
    ui.note = el('p', { class: 'small muted hut-note' });
    ui.list = el('div', { class: 'hut-list' });
    host.appendChild(ui.note); host.appendChild(ui.list);
    ui.on.addEventListener('change', function () { set(ui.on.checked); });
  }
  function setCat(id, on) {
    if (!CAT[id]) return;
    prefs.cats[id] = !!on; store.set('huts', prefs);
    sync();
    L.emit('huts', 'cats', prefs.cats);
  }
  function set(on) {
    prefs.on = !!on; store.set('huts', prefs);
    if (prefs.on && foot() && state !== 'ready') load(false); else sync();
    L.emit('huts', 'on', prefs.on);
  }
  function init(a) {
    app = a; map = a.map;
    buildUi();
    if (!usable()) { renderUi(); return; }
    map.on('moveend', L.debounce(function () { if (prefs.on && state === 'ready' && foot()) renderUi(); }, 350));
    L.on('map-click', function (ev) {
      if (ev.handled || ev.feature || !foot() || !prefs.on || !map.getLayer('huts-sym')) return;
      var x = ev.point.x, y = ev.point.y, f = map.queryRenderedFeatures([[x - 9, y - 9], [x + 9, y + 9]], { layers: ['huts-sym'] });
      if (f.length && byId[f[0].properties.id]) { ev.handled = true; open(byId[f[0].properties.id]); }
    });
    L.on('mode', function () { if (prefs.on && foot() && state !== 'ready') load(false); else sync(); });
    if (prefs.on && foot()) load(false); else sync();
  }
  L.onApp(init);

  api.state = function () { var c = {}; CATS.forEach(function (x) { c[x.id] = prefs.cats[x.id]; }); return { on: prefs.on, cats: c, state: state, error: error, count: list.length, at: loadedAt }; };
  api.set = set; api.setCat = setCat; api.show = show; api.open = function (id) { open(byId[id]); };
  api.CATS = CATS.map(function (c) { return { id: c.id, name: c.name, one: c.one, color: c.color }; });
  api.catOf = catOf;
  api.list = function () { return list.map(function (h) { return { id: h.id, name: h.name, alt: h.alt, kind: h.kind, cat: catOf(h), ele: h.ele, sac: h.sac, lon: h.lon, lat: h.lat }; }); };
  api.nearby = function (n) { return nearby(n).map(function (x) { return { id: x.h.id, name: x.h.name, km: Math.round(x.d * 10) / 10 }; }); };
  api.reload = function () { return load(true); };
  return api;
});
