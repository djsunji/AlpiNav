/* AlpiNav – Rubrik «Flugschulen» (window.AlpiSchools).
 * In der Luft: Flugschulen pro Flugplatz mit Angebot, Flugzeugen und Preisen, wie die Schulen sie veröffentlichen (schools-data.js).
 * Den Flugplatz wählt man in der Rubrik oder im Fenster eines Flugplatzes auf der Karte («Flugschulen»). */
(function () {
  'use strict';
  var L = window.AlpiLib, $ = L.$, el = L.el, store = L.store;
  var DATA = window.ALPINAV_SCHOOLS || { schools: [], checked: '' };
  var app = null, ui = {}, current = '';
  var chosen = (store.get('schools', {}) || {}).icao || '';          // selbst gewählt; sonst der Flugplatz mit Schulen, der der Kartenmitte am nächsten liegt

  function byIcao() {
    var out = {};
    DATA.schools.forEach(function (s) { s.icao.forEach(function (i) { (out[i] = out[i] || []).push(s); }); });
    return out;
  }
  var BY = byIcao();
  function airport(icao) { return ((app && app.data && app.data.airports) || []).filter(function (a) { return a.icao === icao; })[0] || null; }
  function airports() {          // Flugplätze mit Schulen, die nächsten zur Kartenmitte zuerst
    var c = app && app.map ? app.map.getCenter() : { lng: 8.2, lat: 46.8 };
    return Object.keys(BY).map(function (i) { var a = airport(i); return a ? { a: a, d: L.hav([c.lng, c.lat], [a.lon, a.lat]), n: BY[i].length } : null; })
      .filter(Boolean).sort(function (x, y) { return x.d - y.d; });
  }
  function dayText(iso) { var p = String(iso || '').split('-'); return p.length === 3 ? (+p[2]) + '.' + (+p[1]) + '.' + p[0] : ''; }
  function safeUrl(u) { return /^https:\/\/[^\s<>"']+$/i.test(u || '') ? u : ''; }

  function card(s) {
    var head = el('div', { class: 'school-head' }, [el('h3', { text: s.name }), el('span', { class: 'school-kind small', text: s.kind })]);
    var links = el('div', { class: 'row school-links' });
    if (safeUrl(s.web)) links.appendChild(el('a', { class: 'btn', href: s.web, target: '_blank', rel: 'noopener', text: 'Website' }));
    if (s.phone) links.appendChild(el('a', { class: 'btn', href: 'tel:' + s.phone.replace(/[^\d+]/g, '').replace(/^0(?=\d)/, '+41'), text: 'Anrufen' }));
    if (s.email) links.appendChild(el('a', { class: 'btn', href: 'mailto:' + s.email, text: 'E-Mail' }));
    var body = [head];
    if (s.offers && s.offers.length) body.push(el('p', { class: 'school-offers small' }, [el('b', { text: 'Ausbildung: ' }), document.createTextNode(s.offers.join(', '))]));
    if (s.fleet.length) {
      var priced = s.fleet.some(function (f) { return f.price; });
      var tb = el('tbody');
      s.fleet.forEach(function (f) {
        tb.appendChild(el('tr', {}, [
          el('td', {}, [el('span', { class: 'sf-type', text: f.type }), f.reg ? el('span', { class: 'sf-reg', text: f.reg }) : null, f.note ? el('span', { class: 'sf-note', text: f.note }) : null]),
          priced ? el('td', { class: 'sf-price', text: f.price || '–' }) : null
        ]));
      });
      body.push(el('table', { class: 'school-fleet' }, [
        el('caption', { class: 'small', text: 'Flugzeuge' + (priced ? ' und Preise' : '') }),
        el('thead', {}, [el('tr', {}, [el('th', { scope: 'col', text: 'Flugzeug' }), priced ? el('th', { scope: 'col', text: 'Preis' }) : null])]), tb]));
    }
    if (s.prices && s.prices.length) {
      var dl = el('dl', { class: 'school-prices' });
      s.prices.forEach(function (p) { dl.appendChild(el('div', {}, [el('dt', { text: p[0] }), el('dd', { text: p[1] })])); });
      body.push(dl);
    }
    if (s.terms) body.push(el('p', { class: 'small muted school-terms', text: s.terms }));
    var src = el('p', { class: 'small muted school-src' }, [document.createTextNode('Quelle: ')]);
    s.source.forEach(function (q, i) {
      if (i) src.appendChild(document.createTextNode(', '));
      var u = safeUrl(q[0]);
      src.appendChild(u ? el('a', { href: u, target: '_blank', rel: 'noopener', text: q[1] }) : document.createTextNode(q[1]));
    });
    src.appendChild(document.createTextNode('. Abgerufen am ' + dayText(DATA.checked) + '.'));
    body.push(src);
    if (links.childNodes.length) body.push(links);
    return el('article', { class: 'school', 'data-id': s.id }, body);
  }
  function render() {
    if (!ui.box) return;
    var list = airports();
    current = chosen && BY[chosen] ? chosen : list.length ? list[0].a.icao : '';
    L.clear(ui.chips);
    list.forEach(function (x) {
      var b = el('button', { type: 'button', class: 'chip', 'aria-pressed': String(x.a.icao === current), 'data-icao': x.a.icao, title: x.a.name + ': ' + x.n + (x.n === 1 ? ' Schule' : ' Schulen') },
        [el('b', { text: x.a.icao }), document.createTextNode(' ' + x.a.name)]);
      b.addEventListener('click', function () { show(x.a.icao, { keep: true }); });
      ui.chips.appendChild(b);
    });
    L.clear(ui.list);
    var a = airport(current), schools = BY[current] || [];
    ui.title.textContent = a ? a.icao + '  ' + a.name : '';
    ui.count.textContent = schools.length ? schools.length + (schools.length === 1 ? ' Schule' : ' Schulen') : '';
    ui.go.hidden = !a;
    schools.forEach(function (s) { ui.list.appendChild(card(s)); });
    var x = $('schools-x'); if (x) x.textContent = String(DATA.schools.length);
  }
  function show(icao, opts) {
    if (!BY[icao]) return false;
    chosen = icao; store.set('schools', { icao: icao });
    if (app) {
      if (app.mode && app.mode() !== 'luft' && app.setMode) app.setMode('luft');
      if (!(opts && opts.keep)) { app.setTab('schulen'); if (app.setPanel) app.setPanel(true); }
    }
    render();
    if (ui.list && !(opts && opts.keep)) ui.box.scrollTop = 0;
    L.emit('schools', icao);
    return true;
  }
  function build() {
    var host = $('schools-box'); if (!host) return;
    ui.box = host;
    host.appendChild(el('p', { class: 'small' , text: 'Flugschulen an Schweizer Flugplätzen mit Ausbildung, Flugzeugen und Preisen, wie die Schulen sie veröffentlichen. Verbindlich ist die Preisliste der Schule.' }));
    ui.chips = el('div', { class: 'chips school-airports', role: 'group', 'aria-label': 'Flugplatz wählen' });
    host.appendChild(ui.chips);
    ui.title = el('h2', { class: 'school-ap' }); ui.count = el('span', { class: 'badge' });
    ui.go = el('button', { type: 'button', class: 'btn ghost', text: 'Auf der Karte' });
    ui.go.addEventListener('click', function () { var a = airport(current); if (a) { if (!app.wide()) app.setPanel(false); app.flyToPoint(a.lon, a.lat, 12.5); } });
    host.appendChild(el('div', { class: 'school-ap-head' }, [ui.title, ui.count, ui.go]));
    ui.list = el('div', { class: 'school-list' });
    host.appendChild(ui.list);
  }
  L.onApp(function (a) {
    app = a;
    build(); render();
    // im Fenster eines Flugplatzes: «Flugschulen (n)»
    L.on('popup-airport', function (ap, node) {
      var n = (BY[ap.icao] || []).length; if (!n) return;
      var b = el('button', { type: 'button', class: 'btn', text: 'Flugschulen (' + n + ')' });
      b.addEventListener('click', function () { app.closePopup(); show(ap.icao); });
      var row = node.querySelector('.pop-actions'); if (row) row.appendChild(b);
    });
    L.on('tab', function (id) { if (id === 'schulen') render(); });          // die Flugplätze nach der Kartenmitte ordnen, wenn die Rubrik aufgeht
  });
  window.AlpiSchools = { show: show, list: function (icao) { return (BY[icao] || []).map(function (s) { return { id: s.id, name: s.name, fleet: s.fleet.length }; }); }, airports: function () { return Object.keys(BY).sort(); }, current: function () { return current; }, checked: DATA.checked };
})();
