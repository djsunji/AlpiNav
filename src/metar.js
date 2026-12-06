/* AlpiNav – METAR und TAF lesen und in Klartext übersetzen.
 * Läuft im Browser (window.AlpiMetar) und unter Node (module.exports), damit der Leser getestet werden kann. */
(function (root, factory) {
  'use strict';
  var api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.AlpiMetar = api;
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  var KT = { KT: 1, MPS: 1.94384, KMH: 0.539957 };
  var PHEN = { DZ: 'Sprühregen', RA: 'Regen', SN: 'Schnee', SG: 'Schneegriesel', IC: 'Eisnadeln', PL: 'Eiskörner', GR: 'Hagel', GS: 'Graupel', UP: 'Niederschlag unbekannter Art',
    BR: 'feuchter Dunst', FG: 'Nebel', FU: 'Rauch', VA: 'Vulkanasche', DU: 'Staub', SA: 'Sand', HZ: 'trockener Dunst',
    PO: 'Staubwirbel', SQ: 'Sturmböen', FC: 'Trombe', SS: 'Sandsturm', DS: 'Staubsturm' };
  var FIXED = { FG: 'Nebel', MIFG: 'flacher Bodennebel', BCFG: 'Nebelbänke', PRFG: 'Nebel über Teilen des Platzes', FZFG: 'gefrierender Nebel',
    BR: 'feuchter Dunst', HZ: 'trockener Dunst', TS: 'Gewitter', SH: 'Schauer', DRSN: 'Schneefegen', BLSN: 'Schneetreiben', DRSA: 'Sandfegen', BLSA: 'Sandtreiben',
    DRDU: 'Staubfegen', BLDU: 'Staubtreiben', RASN: 'Schneeregen', SNRA: 'Schneeregen', SHRA: 'Regenschauer', SHSN: 'Schneeschauer', SHGR: 'Hagelschauer',
    SHGS: 'Graupelschauer', SHRASN: 'Schneeregenschauer', SHSNRA: 'Schneeregenschauer', FZRA: 'gefrierender Regen', FZDZ: 'gefrierender Sprühregen',
    TSRA: 'Gewitter mit Regen', TSSN: 'Gewitter mit Schnee', TSGR: 'Gewitter mit Hagel', TSGS: 'Gewitter mit Graupel', TSRAGR: 'Gewitter mit Regen und Hagel' };
  var AMOUNT = { FEW: '1–2 Achtel', SCT: '3–4 Achtel', BKN: '5–7 Achtel', OVC: 'bedeckt' };
  var CAT_NAME = { O: 'offen', D: 'schwierig', M: 'kritisch', X: 'geschlossen' };
  var WX_RE = /^(RE)?([-+]|VC)?((?:MI|BC|PR|DR|BL|SH|TS|FZ)?)((?:DZ|RA|SN|SG|IC|PL|GR|GS|UP|BR|FG|FU|VA|DU|SA|HZ|PO|SQ|FC|SS|DS)*)$/;

  function pad2(n) { return (n < 10 ? '0' : '') + n; }
  function list(a) { return a.length <= 1 ? a.join('') : a.slice(0, -1).join(', ') + ' und ' + a[a.length - 1]; }
  function num(n) { return String(Math.round(n)).replace(/\B(?=(\d{3})+(?!\d))/g, '’'); }

  /* Tag, Stunde und Minute einer Meldung auf den Kalender legen: der Monat, der am nächsten bei ref liegt */
  function resolve(day, hour, min, ref) {
    var d = new Date(ref), best = null;
    for (var k = -1; k <= 1; k++) {
      var t = Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + k, day, hour, min || 0);
      if (new Date(t).getUTCDate() !== (hour === 24 ? new Date(t - 3600000).getUTCDate() : day) && hour !== 24) continue;      // Tag gibt es in diesem Monat nicht
      if (best === null || Math.abs(t - ref) < Math.abs(best - ref)) best = t;
    }
    return best;
  }

  /* ---------- einzelne Gruppen ---------- */
  function wxText(code) {
    if (code === 'NSW') return 'kein signifikantes Wetter mehr';
    var m = code.match(WX_RE);
    if (!m || !(m[3] || m[4])) return null;
    var recent = !!m[1], inten = m[2] || '', desc = m[3], ph = m[4];
    var key = desc + ph, text = FIXED[key];
    if (!text) {
      var names = [];
      for (var i = 0; i < ph.length; i += 2) names.push(PHEN[ph.substr(i, 2)]);
      if (desc === 'SH') text = 'Schauer mit ' + list(names);
      else if (desc === 'TS') text = 'Gewitter mit ' + list(names);
      else if (desc === 'FZ') text = 'gefrierender Niederschlag: ' + list(names);
      else if (desc === 'BL') text = list(names) + ', treibend';
      else if (desc === 'DR') text = list(names) + ', fegend';
      else if (desc === 'MI') text = list(names) + ', flach';
      else if (desc === 'BC') text = list(names) + ' in Bänken';
      else if (desc === 'PR') text = list(names) + ' über Teilen des Platzes';
      else text = list(names);
    }
    if (inten === '-') text += ' (leicht)';
    else if (inten === '+') text += ' (stark)';
    else if (inten === 'VC') text += ' in der Umgebung';
    if (recent) text += ' in der letzten Stunde';
    return text;
  }
  function severeWx(code) { return /TS|FZ|GR|\+|FC|SQ|SS|DS|VA/.test(code) && code !== 'NSW'; }

  /* Ein Element (Wind, Sicht, Wetter, Wolken) in cond eintragen. Rückgabe true, wenn die Gruppe erkannt wurde. */
  function element(tok, next, cond) {
    var m;
    if ((m = tok.match(/^(\d{3}|VRB|\/\/\/)(\d{2,3}|\/\/)(?:G(\d{2,3}))?(KT|MPS|KMH)$/))) {
      var f = KT[m[4]];
      cond.wind = { dir: /^\d/.test(m[1]) ? +m[1] : null, vrb: m[1] === 'VRB', spd: m[2] === '//' ? null : Math.round(+m[2] * f), gust: m[3] ? Math.round(+m[3] * f) : null };
      cond.wind.calm = cond.wind.spd === 0 && !cond.wind.gust;
      return 1;
    }
    if ((m = tok.match(/^(\d{3})V(\d{3})$/))) { if (cond.wind) { cond.wind.from = +m[1]; cond.wind.to = +m[2]; } return 1; }
    if (tok === 'CAVOK') { cond.cavok = true; cond.vis = 10000; cond.clouds = []; cond.wx = []; cond.nsc = true; cond.vv = undefined; return 1; }
    if ((m = tok.match(/^(\d{4})(NDV)?$/))) { cond.vis = +m[1] >= 9999 ? 10000 : +m[1]; cond.cavok = false; return 1; }
    if ((m = tok.match(/^(\d{4})(N|NE|E|SE|S|SW|W|NW)$/))) { (cond.visDir = cond.visDir || []).push({ m: +m[1], dir: m[2] }); return 1; }
    if (tok === '////') { cond.vis = null; return 1; }
    if ((m = tok.match(/^(\d{1,2})SM$/))) { cond.vis = Math.min(10000, Math.round(+m[1] * 1609.34)); cond.cavok = false; return 1; }
    if ((m = tok.match(/^M?(\d)\/(\d{1,2})SM$/))) { cond.vis = Math.round(+m[1] / +m[2] * 1609.34); cond.cavok = false; return 1; }
    if (/^\d$/.test(tok) && next && (m = next.match(/^(\d)\/(\d{1,2})SM$/))) { cond.vis = Math.round((+tok + +m[1] / +m[2]) * 1609.34); cond.cavok = false; return 2; }
    if (tok === 'NSW') { cond.wx = []; cond.nsw = true; return 1; }
    if ((m = tok.match(/^(FEW|SCT|BKN|OVC)(\d{3}|\/\/\/)(CB|TCU|\/\/\/)?$/))) {
      if (!cond.cloudsSet) { cond.clouds = []; cond.cloudsSet = true; cond.nsc = false; cond.vv = undefined; }
      cond.clouds.push({ amt: m[1], base: m[2] === '///' ? null : +m[2] * 100, type: (m[3] && m[3] !== '///') ? m[3] : '' });
      cond.cavok = false;
      return 1;
    }
    if ((m = tok.match(/^VV(\d{3}|\/\/\/)$/))) { cond.vv = m[1] === '///' ? 0 : +m[1] * 100; cond.clouds = []; cond.cloudsSet = true; cond.nsc = false; cond.cavok = false; return 1; }
    if (tok === 'NSC' || tok === 'NCD' || tok === 'SKC' || tok === 'CLR') { cond.clouds = []; cond.cloudsSet = true; cond.nsc = true; cond.ncd = tok === 'NCD'; cond.vv = undefined; return 1; }
    if ((m = tok.match(/^\/{6}(CB|TCU)?$/))) { if (m[1]) { (cond.clouds = cond.clouds || []).push({ amt: '', base: null, type: m[1] }); } return 1; }
    if (tok === '//' || tok === '///') return 1;
    if (WX_RE.test(tok) && wxText(tok)) {
      if (!cond.wxSet) { cond.wx = []; cond.wxSet = true; }
      cond.wx.push(tok); cond.cavok = false;
      return 1;
    }
    return 0;
  }
  function ceilingOf(cond) {
    if (cond.vv !== undefined && cond.vv !== null) return cond.vv;
    var c = null;
    (cond.clouds || []).forEach(function (l) { if ((l.amt === 'BKN' || l.amt === 'OVC') && l.base !== null && (c === null || l.base < c)) c = l.base; });
    return c;
  }
  /* Kategorie nach den Schwellen des GAFOR, auf den Platz bezogen: Sicht in m, Hauptwolkenuntergrenze in ft über Platz (null = keine) */
  function category(vis, ceil) {
    if (vis === null || vis === undefined) return '';
    var c = (ceil === null || ceil === undefined) ? Infinity : ceil;
    if (vis >= 8000 && c >= 2000) return 'O';
    if (vis >= 5000 && c >= 1500) return 'D';
    if (vis >= 2000 && c >= 1000) return 'M';
    return 'X';
  }
  /* Übliche Einteilung VFR, MVFR, IFR, LIFR */
  function flightCategory(vis, ceil) {
    if (vis === null || vis === undefined) return '';
    var c = (ceil === null || ceil === undefined) ? Infinity : ceil;
    if (c < 500 || vis < 1600) return 'LIFR';
    if (c < 1000 || vis < 4800) return 'IFR';
    if (c <= 3000 || vis <= 8000) return 'MVFR';
    return 'VFR';
  }
  function finish(cond) {
    cond.ceiling = ceilingOf(cond);
    cond.cat = category(cond.vis === undefined ? null : cond.vis, cond.ceiling);
    cond.fcat = flightCategory(cond.vis === undefined ? null : cond.vis, cond.ceiling);
    return cond;
  }

  /* ---------- METAR ---------- */
  function parseMetar(text, ref) {
    ref = ref || Date.now();
    var raw = String(text || '').replace(/\s+/g, ' ').replace(/=+\s*$/, '').trim();
    var t = raw.split(' '), i = 0, m;
    var out = { type: 'METAR', raw: raw, icao: '', time: null, auto: false, cor: false, nil: false, wx: [], clouds: [], trend: [], unknown: [] };
    if (t[i] === 'METAR' || t[i] === 'SPECI') { out.speci = t[i] === 'SPECI'; i++; }
    if (t[i] === 'COR') { out.cor = true; i++; }
    if (/^[A-Z][A-Z0-9]{3}$/.test(t[i] || '')) out.icao = t[i++];
    if ((m = (t[i] || '').match(/^(\d{2})(\d{2})(\d{2})Z$/))) { out.day = +m[1]; out.hour = +m[2]; out.min = +m[3]; out.time = resolve(out.day, out.hour, out.min, ref); i++; }
    if (!out.icao || out.time === null) { out.error = 'Kein METAR erkannt: es fehlen Kennung oder Zeit.'; return out; }
    for (; i < t.length; i++) {
      var tok = t[i];
      if (tok === 'NIL') { out.nil = true; continue; }
      if (tok === 'AUTO') { out.auto = true; continue; }
      if (tok === 'COR') { out.cor = true; continue; }
      if (tok === 'RMK') { out.remarks = t.slice(i + 1).join(' '); break; }
      if (tok === 'NOSIG') { out.trend.push({ kind: 'NOSIG' }); continue; }
      if (tok === 'BECMG' || tok === 'TEMPO') {
        var g = { kind: tok, wx: [], clouds: [], raw: [tok] };
        for (i++; i < t.length; i++) {
          var u = t[i];
          if (u === 'BECMG' || u === 'TEMPO' || u === 'RMK' || u === 'NOSIG') { i--; break; }
          g.raw.push(u);
          if ((m = u.match(/^(FM|TL|AT)(\d{2})(\d{2})$/))) { g[m[1].toLowerCase()] = pad2(+m[2]) + ':' + m[3]; continue; }
          var used = element(u, t[i + 1], g);
          if (used === 2) { g.raw.push(t[i + 1]); i++; }
        }
        g.raw = g.raw.join(' ');
        out.trend.push(g);
        continue;
      }
      if ((m = tok.match(/^(M?\d{2}|\/\/)\/(M?\d{2}|\/\/)$/))) {
        var deg = function (s) { return s === '//' ? null : (s.charAt(0) === 'M' ? -1 : 1) * +s.replace('M', ''); };
        out.temp = deg(m[1]); out.dew = deg(m[2]); continue;
      }
      if ((m = tok.match(/^Q(\d{4})$/))) { out.qnh = +m[1]; continue; }
      if ((m = tok.match(/^A(\d{4})$/))) { out.qnh = Math.round(+m[1] / 100 * 33.8639); out.altim = +m[1] / 100; continue; }
      if (/^Q\/+$/.test(tok)) continue;
      if ((m = tok.match(/^R(\d{2}[LCR]?)\/([PM]?)(\d{4})(?:V([PM]?)(\d{4}))?([UDN]?)$/))) {
        (out.rvr = out.rvr || []).push({ rwy: m[1], text: (m[2] === 'P' ? 'über ' : m[2] === 'M' ? 'unter ' : '') + +m[3] + ' m' + (m[5] ? ' bis ' + (+m[5]) + ' m' : '') +
          (m[6] === 'U' ? ', zunehmend' : m[6] === 'D' ? ', abnehmend' : '') });
        continue;
      }
      if (/^R\d{2}[LCR]?\/[\dC\/]{4,6}$/.test(tok) || /^R\/SNOCLO$/.test(tok) || /^\d{8}$/.test(tok)) { (out.rwyState = out.rwyState || []).push(tok); continue; }
      if (tok === 'WS') {
        var ws = [];
        while (i + 1 < t.length && /^(ALL|RWY|R\d{2}[LCR]?|RWY\d{2}[LCR]?)$/.test(t[i + 1])) ws.push(t[++i]);
        out.windshear = ws.join(' ') || 'gemeldet';
        continue;
      }
      var n = element(tok, t[i + 1], out);
      if (n === 2) i++;
      else if (!n) out.unknown.push(tok);
    }
    return finish(out);
  }

  /* ---------- TAF ---------- */
  function parseTaf(text, ref) {
    ref = ref || Date.now();
    var raw = String(text || '').replace(/\s+/g, ' ').replace(/=+\s*$/, '').trim();
    var t = raw.split(' '), i = 0, m;
    var out = { type: 'TAF', raw: raw, icao: '', issued: null, from: null, to: null, amd: false, cor: false, cnl: false, nil: false, groups: [], unknown: [] };
    if (t[i] === 'TAF') i++;
    while (t[i] === 'AMD' || t[i] === 'COR') { if (t[i] === 'AMD') out.amd = true; else out.cor = true; i++; }
    if (/^[A-Z][A-Z0-9]{3}$/.test(t[i] || '')) out.icao = t[i++];
    if ((m = (t[i] || '').match(/^(\d{2})(\d{2})(\d{2})Z$/))) { out.issued = resolve(+m[1], +m[2], +m[3], ref); i++; }
    if (t[i] === 'NIL') { out.nil = true; return out; }
    var period = function (s, base) {
      var q = s.match(/^(\d{2})(\d{2})\/(\d{2})(\d{2})$/);
      if (!q) return null;
      var a = resolve(+q[1], +q[2], 0, base), b = resolve(+q[3], +q[4], 0, a);
      if (b <= a) b = resolve(+q[3], +q[4], 0, a + 20 * 86400000);
      return [a, b];
    };
    var p = period(t[i] || '', out.issued || ref);
    if (!out.icao || !p) { out.error = 'Kein TAF erkannt: es fehlen Kennung oder Gültigkeit.'; return out; }
    out.from = p[0]; out.to = p[1]; i++;
    if (t[i] === 'CNL') { out.cnl = true; return out; }
    var cur = { kind: 'BASE', from: out.from, to: out.to, wx: [], clouds: [], raw: [] };
    out.groups.push(cur);
    for (; i < t.length; i++) {
      var tok = t[i];
      if (tok === 'RMK') break;
      if ((m = tok.match(/^T([XN])(M?\d{2})\/(\d{2})(\d{2})Z$/))) {
        var v = (m[2].charAt(0) === 'M' ? -1 : 1) * +m[2].replace('M', '');
        out[m[1] === 'X' ? 'tx' : 'tn'] = { temp: v, time: resolve(+m[3], +m[4], 0, out.from) };
        continue;
      }
      if (tok === 'BECMG' || tok === 'TEMPO' || /^PROB\d{2}$/.test(tok)) {
        cur = { kind: tok, wx: [], clouds: [], raw: [tok] };
        if (/^PROB/.test(tok)) { cur.kind = 'PROB'; cur.prob = +tok.slice(4); if (t[i + 1] === 'TEMPO') { cur.tempo = true; cur.raw.push(t[++i]); } }
        var q = period(t[i + 1] || '', out.from);
        if (q) { cur.from = q[0]; cur.to = q[1]; cur.raw.push(t[++i]); }
        out.groups.push(cur);
        continue;
      }
      if ((m = tok.match(/^FM(\d{2})(\d{2})(\d{2})$/))) {
        cur = { kind: 'FM', from: resolve(+m[1], +m[2], +m[3], out.from), to: out.to, wx: [], clouds: [], raw: [tok] };
        out.groups.push(cur);
        continue;
      }
      cur.raw.push(tok);
      var n = element(tok, t[i + 1], cur);
      if (n === 2) { cur.raw.push(t[i + 1]); i++; }
      else if (!n) out.unknown.push(tok);
    }
    // Jede Gruppe nennt nur, was sich ändert: mit dem zusammenlegen, was vorher galt
    var prevailing = null;
    out.groups.forEach(function (g) {
      g.raw = g.raw.join(' ');
      var full = merge(prevailing, g);
      g.full = finish(full);
      g.cat = g.full.cat; g.fcat = g.full.fcat;
      if (g.kind === 'BASE' || g.kind === 'FM' || g.kind === 'BECMG') prevailing = full;
    });
    return out;
  }
  function merge(base, g) {
    var o = {};
    if (base && g.kind !== 'FM' && g.kind !== 'BASE') {
      o.wind = base.wind; o.vis = base.vis; o.wx = (base.wx || []).slice(); o.clouds = (base.clouds || []).slice(); o.vv = base.vv; o.nsc = base.nsc; o.cavok = base.cavok;
    } else { o.wx = []; o.clouds = []; }
    if (g.wind) o.wind = g.wind;
    if (g.cavok) { o.cavok = true; o.vis = 10000; o.wx = []; o.clouds = []; o.vv = undefined; o.nsc = true; }
    else {
      if (g.vis !== undefined) { o.vis = g.vis; o.cavok = false; }
      if (g.wxSet || g.nsw) o.wx = (g.wx || []).slice();
      if (g.cloudsSet) { o.clouds = (g.clouds || []).slice(); o.vv = g.vv; o.nsc = !!g.nsc; o.cavok = false; }
    }
    return o;
  }

  /* ---------- Klartext ---------- */
  function windText(w) {
    if (!w) return '';
    if (w.calm) return 'windstill';
    var s = (w.vrb ? 'umlaufend' : (w.dir === null ? 'Richtung unbekannt' : 'aus ' + ('00' + w.dir).slice(-3) + '°')) + (w.spd === null ? '' : ' mit ' + w.spd + ' kt');
    if (w.gust) s += ', Böen ' + w.gust + ' kt';
    if (w.from !== undefined) s += ', dreht zwischen ' + ('00' + w.from).slice(-3) + '° und ' + ('00' + w.to).slice(-3) + '°';
    return s;
  }
  function visText(v) {
    if (v === null || v === undefined) return '';
    if (v >= 10000) return '10 km oder mehr';
    if (v >= 5000) return String(v / 1000).replace('.', ',') + ' km';
    return num(v) + ' m';
  }
  function cloudText(c) {
    if (c.vv !== undefined && c.vv !== null) return 'Himmel nicht erkennbar, Vertikalsicht ' + (c.vv ? num(c.vv) + ' ft' : 'unbekannt');
    if (!c.clouds || !c.clouds.length) return c.ncd ? 'keine Wolken erfasst' : (c.nsc ? 'keine Wolken unter 5000 ft' : '');
    return c.clouds.map(function (l) {
      var kind = l.type === 'CB' ? ' Gewitterwolken (CB)' : l.type === 'TCU' ? ' türmende Quellwolken (TCU)' : '';
      if (!l.amt) return (l.type === 'CB' ? 'Gewitterwolken (CB)' : 'türmende Quellwolken (TCU)') + ' erfasst';
      return AMOUNT[l.amt] + kind + (l.base === null ? '' : ' in ' + num(l.base) + ' ft');
    }).join(', ');
  }
  function condRows(c) {
    var rows = [];
    if (c.wind) rows.push(['Wind', windText(c.wind), (c.wind.gust && c.wind.gust >= 25) || (c.wind.spd && c.wind.spd >= 25) ? 'warn' : '']);
    if (c.cavok) rows.push(['Sicht und Wolken', 'CAVOK: Sicht 10 km oder mehr, keine Wolken unter 5000 ft, kein signifikantes Wetter', '']);
    else {
      if (c.vis !== undefined && c.vis !== null) rows.push(['Sicht', visText(c.vis) + ((c.visDir || []).length ? ', ' + c.visDir.map(function (d) { return 'nach ' + d.dir + ' ' + visText(d.m); }).join(', ') : ''),
        c.vis < 2000 ? 'bad' : c.vis < 5000 ? 'warn' : '']);
      if (c.wx && c.wx.length) rows.push(['Wetter', c.wx.map(wxText).join(', '), c.wx.some(severeWx) ? 'bad' : '']);
      else if (c.nsw) rows.push(['Wetter', 'kein signifikantes Wetter mehr', '']);
      var ct = cloudText(c);
      if (ct) rows.push(['Wolken', ct, (c.ceiling !== null && c.ceiling !== undefined) ? (c.ceiling < 1000 ? 'bad' : c.ceiling < 2000 ? 'warn' : '') : '']);
    }
    return rows;
  }
  /* Zeilen [Bezeichnung, Text, Stufe] für ein METAR; Stufe '' | 'warn' | 'bad' */
  function describe(m) {
    if (m.error) return [['Fehler', m.error, 'bad']];
    if (m.nil) return [['Meldung', 'keine Beobachtung verfügbar (NIL)', '']];
    var rows = condRows(m);
    if (m.ceiling !== null && m.ceiling !== undefined && !m.cavok) rows.push(['Ceiling', 'Hauptwolkenuntergrenze ' + num(m.ceiling) + ' ft über Platz', m.ceiling < 1000 ? 'bad' : m.ceiling < 2000 ? 'warn' : '']);
    if (m.rvr) rows.push(['Pistensicht', m.rvr.map(function (r) { return 'Piste ' + r.rwy + ': ' + r.text; }).join('; '), 'warn']);
    if (m.temp !== undefined && m.temp !== null) {
      var s = m.temp + ' °C';
      if (m.dew !== undefined && m.dew !== null) { var spread = m.temp - m.dew; s += ', Taupunkt ' + m.dew + ' °C (Spread ' + spread + ' °C)'; }
      rows.push(['Temperatur', s, (m.dew !== null && m.dew !== undefined && m.temp - m.dew <= 1) ? 'warn' : '']);
    }
    if (m.qnh) rows.push(['QNH', m.qnh + ' hPa', '']);
    if (m.windshear) rows.push(['Windscherung', m.windshear, 'bad']);
    m.trend.forEach(function (g) {
      if (g.kind === 'NOSIG') { rows.push(['Trend', 'keine wesentliche Änderung in den nächsten zwei Stunden', '']); return; }
      var when = (g.fm ? ' ab ' + g.fm : '') + (g.tl ? ' bis ' + g.tl : '') + (g.at ? ' um ' + g.at : '');
      var parts = condRows(finish(merge(null, g))).map(function (r) { return r[1]; });
      rows.push(['Trend', (g.kind === 'TEMPO' ? 'zeitweise' : 'Übergang') + (when ? when + ' UTC' : '') + ': ' + (parts.join('; ') || g.raw), '']);
    });
    if (m.auto) rows.push(['Hinweis', 'automatische Meldung ohne Beobachter', '']);
    return rows;
  }
  /* Kurzform für Listen */
  function summary(m) {
    if (m.error || m.nil) return m.nil ? 'keine Beobachtung' : 'nicht lesbar';
    var p = [];
    if (m.wind) p.push(m.wind.calm ? 'windstill' : (m.wind.vrb ? 'VRB' : ('00' + (m.wind.dir === null ? 0 : m.wind.dir)).slice(-3) + '°') + ' ' + (m.wind.spd === null ? '?' : m.wind.spd) + (m.wind.gust ? 'G' + m.wind.gust : '') + ' kt');
    if (m.cavok) p.push('CAVOK');
    else {
      if (m.vis !== undefined && m.vis !== null) p.push(m.vis >= 10000 ? '10 km+' : m.vis >= 5000 ? (m.vis / 1000) + ' km' : m.vis + ' m');
      if (m.wx && m.wx.length) p.push(m.wx.join(' '));
      if (m.ceiling !== null && m.ceiling !== undefined) p.push('Basis ' + m.ceiling + ' ft');
      else if (m.clouds && m.clouds.length) p.push(m.clouds[0].amt + ' ' + (m.clouds[0].base === null ? '' : m.clouds[0].base + ' ft'));
    }
    if (m.temp !== undefined && m.temp !== null) p.push(m.temp + '°/' + (m.dew === null || m.dew === undefined ? '–' : m.dew + '°'));
    if (m.qnh) p.push('Q' + m.qnh);
    return p.join(' · ');
  }
  /* Text einer TAF-Gruppe: nur was in der Gruppe steht */
  function groupText(g) {
    var rows = condRows(finish(merge(null, g)));
    return rows.map(function (r) { return r[1]; }).join('; ') || g.raw;
  }
  function groupTitle(g) {
    if (g.kind === 'BASE') return 'Grundzustand';
    if (g.kind === 'FM') return 'Ab dann';
    if (g.kind === 'BECMG') return 'Übergang zu';
    if (g.kind === 'TEMPO') return 'Zeitweise';
    return 'Mit ' + g.prob + ' % Wahrscheinlichkeit' + (g.tempo ? ' zeitweise' : '');
  }
  /* Schlechteste Kategorie eines TAF in einem Zeitraum (ohne PROB-Gruppen, wenn strict fehlt) */
  var RANK = { '': -1, O: 0, D: 1, M: 2, X: 3 };
  function tafWorst(taf, from, to) {
    var worst = '';
    (taf.groups || []).forEach(function (g) {
      if (g.from === undefined || g.to === undefined) return;
      if (g.to <= from || g.from >= to) return;
      if (RANK[g.cat] > RANK[worst]) worst = g.cat;
    });
    return worst;
  }

  /* Text mit mehreren Meldungen zerlegen. Mit «=» endet eine Meldung sicher; sonst beginnt eine neue Meldung mit TAF, METAR, SPECI
   * oder mit Kennung und Zeit, alles andere ist eine Fortsetzungszeile. */
  function split(text) {
    var out = [], src = String(text || '').replace(/\r/g, ''), parts = [];
    if (src.indexOf('=') >= 0) parts = src.split('=');
    else {
      src.split('\n').forEach(function (line) {
        if (!line.trim()) return;
        var fresh = /^(TAF|METAR|SPECI)\b/.test(line) || /^[A-Z][A-Z0-9]{3} \d{6}Z\b/.test(line);
        if (fresh || !parts.length) parts.push(line); else parts[parts.length - 1] += ' ' + line;
      });
    }
    parts.forEach(function (p) {
      var s = p.replace(/\s+/g, ' ').trim();
      if (!s) return;
      var isTaf = /^TAF\b/.test(s) || /^[A-Z]{4} \d{6}Z \d{4}\/\d{4}\b/.test(s);
      var m = s.match(/^(?:TAF |METAR |SPECI )?(?:AMD |COR )*([A-Z][A-Z0-9]{3})\b/);
      out.push({ type: isTaf ? 'TAF' : 'METAR', icao: m ? m[1] : '', raw: s });
    });
    return out;
  }
  function parse(text, ref) {
    var s = String(text || '').replace(/\s+/g, ' ').trim();
    return (/^TAF\b/.test(s) || /^[A-Z]{4} \d{6}Z \d{4}\/\d{4}\b/.test(s) || /^[A-Z]{4} \d{4}\/\d{4}\b/.test(s)) ? parseTaf(s, ref) : parseMetar(s, ref);
  }

  return { parse: parse, parseMetar: parseMetar, parseTaf: parseTaf, split: split, describe: describe, summary: summary, groupText: groupText, groupTitle: groupTitle,
    category: category, flightCategory: flightCategory, tafWorst: tafWorst, wxText: wxText, windText: windText, visText: visText, CAT_NAME: CAT_NAME, RANK: RANK, resolve: resolve };
});
