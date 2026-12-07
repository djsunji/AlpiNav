/* AlpiNav – Lufträume an einem Punkt oder entlang einer Linie abfragen (window.AlpiAirspace).
 * Quelle: Ebenen des BAZL auf geo.admin.ch (Kontrollzonen, Nahkontrollbezirke, Kontrollbezirke, Fluginformationszonen).
 * Gefahren- und Sperrgebiete sind dort nicht als abfragbare Ebene vorhanden: dafür gibt es die Grundkarte «Gefahrenzonen». */
(function () {
  'use strict';
  var L = window.AlpiLib, el = L.el, int = L.int;
  var LAYERS = 'all:ch.bazl.luftraeume-kontrollzonen,ch.bazl.luftraeume-nahkontrollbezirke,ch.bazl.luftraeume-kontrollbezirke,ch.bazl.luftraeume-fluginformationszonen';
  var ORDER = { CTR: 0, FIZ: 1, TMA: 2, CTA: 3 };
  var app = null;

  /* Grenze eines Luftraums: {v, ref, ft, text}; ft ist die Höhe über Meer in Fuss, soweit sie ohne Gelände bestimmbar ist */
  function limit(value, ref) {
    var v = +value;
    if (!isFinite(v)) return { v: null, ref: '', ft: null, text: '?' };
    if (ref === 'FL') return { v: v, ref: 'FL', ft: v * 100, text: 'FL' + (v < 100 ? '0' : '') + v };
    if (ref === 'AGL') return { v: v, ref: 'AGL', ft: v === 0 ? -1000 : null, text: v === 0 ? 'GND' : int(v) + ' ft AGL' };
    return { v: v, ref: 'AMSL', ft: v, text: int(v) + ' ft' };
  }
  function nice(name, type) {
    var s = String(name || '').replace(new RegExp('^' + type + '\\s+'), '');
    return s.toLowerCase().replace(/(^|[\s\-\/])([a-zäöü])/g, function (m, a, b) { return a + b.toUpperCase(); }).replace(/\b(\d+)([a-z])\b/g, function (m, d, c) { return d + c.toUpperCase(); });
  }
  function query(type, geometry, bbox) {
    var url = 'https://api3.geo.admin.ch/rest/services/api/MapServer/identify?geometryType=' + type + '&geometry=' + encodeURIComponent(geometry) + '&sr=4326&layers=' + LAYERS +
      '&tolerance=0&mapExtent=' + bbox.map(function (v) { return v.toFixed(4); }).join(',') + '&imageDisplay=500,500,96&returnGeometry=false&lang=de';
    return L.fetchJson(url, 15000).then(function (j) {
      var seen = {}, out = [];
      (j && j.results || []).forEach(function (r) {
        var a = r.attributes || {}, key = (a.designator || '') + '|' + (a.name || '');
        if (seen[key]) return; seen[key] = true;
        var t = String(a.type || '').toUpperCase();
        out.push({ type: t, name: nice(a.name, t), id: a.designator || '', lo: limit(a.loli_value, a.loli_type), hi: limit(a.upli_value, a.upli_type) });
      });
      out.sort(function (p, q) {
        var d = (ORDER[p.type] === undefined ? 9 : ORDER[p.type]) - (ORDER[q.type] === undefined ? 9 : ORDER[q.type]);
        return d || (p.name < q.name ? -1 : p.name > q.name ? 1 : 0);
      });
      return out;
    });
  }
  function usable() { return !!app && !app.artifact && app.swisstopo(); }
  function at(lon, lat) {
    if (!usable()) return Promise.reject(new Error('nicht erreichbar'));
    return query('esriGeometryPoint', lon.toFixed(5) + ',' + lat.toFixed(5), [lon - 0.02, lat - 0.02, lon + 0.02, lat + 0.02]);
  }
  function along(pts) {
    if (!usable()) return Promise.reject(new Error('nicht erreichbar'));
    var x0 = 180, y0 = 90, x1 = -180, y1 = -90;
    pts.forEach(function (p) { x0 = Math.min(x0, p[0]); y0 = Math.min(y0, p[1]); x1 = Math.max(x1, p[0]); y1 = Math.max(y1, p[1]); });
    var path = pts.map(function (p) { return [+p[0].toFixed(5), +p[1].toFixed(5)]; });
    return query('esriGeometryPolyline', JSON.stringify({ paths: [path] }), [x0 - 0.05, y0 - 0.05, x1 + 0.05, y1 + 0.05]);
  }
  /* Liegt eine Flughöhe (ft über Meer) im Luftraum? 'in' sicher, 'maybe' wenn die Untergrenze vom Gelände abhängt, sonst '' */
  function touches(row, altFt) {
    if (altFt === null || altFt === undefined || !isFinite(altFt)) return '';
    if (row.hi.ft !== null && altFt > row.hi.ft) return '';
    if (row.lo.ft === null) return 'maybe';
    return altFt >= row.lo.ft ? 'in' : '';
  }
  function rowNode(row, altFt) {
    var t = touches(row, altFt);
    return el('div', { class: 'as-row' + (t === 'in' ? ' hit' : ''), title: (row.type ? row.type + ' ' : '') + row.name + (row.id ? ' (' + row.id + ')' : '') +
        (t === 'in' ? ': die geplante Flughöhe liegt in diesem Luftraum' : t === 'maybe' ? ': je nach Gelände liegt die geplante Flughöhe in diesem Luftraum' : '') }, [
      el('span', { class: 'as-type', text: row.type || '–' }),
      el('span', { class: 'as-name', text: row.name }),
      el('span', { class: 'as-lim', text: row.lo.text + ' bis ' + row.hi.text })
    ]);
  }

  /* Im Fenster eines angeklickten Punkts die Lufträume darüber zeigen */
  var seq = 0;
  L.on('popup-position', function (info, node) {
    if (!usable() || !L.inSwitzerlandBox(info.lon, info.lat) || (app.mode && app.mode() !== 'luft')) return;          // zu Fuss keine Lufträume
    var box = node.querySelector('.pop-extra'); if (!box) return;
    var asp = el('div', { class: 'asp' }, [el('span', { class: 'muted', text: 'Lufträume werden abgefragt …' })]);
    box.appendChild(asp);
    var my = ++seq;
    at(info.lon, info.lat).then(function (rows) {
      if (my !== seq || !asp.isConnected) return;
      L.clear(asp);
      if (!rows.length) { asp.appendChild(el('span', { class: 'muted', text: 'Kein kontrollierter Luftraum des BAZL über diesem Punkt (Luftraum E oder G).' })); return; }
      asp.appendChild(el('div', { class: 'kind', text: 'Lufträume über diesem Punkt' }));
      rows.forEach(function (r) { asp.appendChild(rowNode(r, null)); });
    }).catch(function () { if (my === seq && asp.isConnected) { L.clear(asp); asp.appendChild(el('span', { class: 'muted', text: 'Die Lufträume sind im Moment nicht abrufbar.' })); } });
  });

  L.onApp(function (a) { app = a; });
  window.AlpiAirspace = { at: at, along: along, touches: touches, rowNode: rowNode, limit: limit, usable: usable };
})();
