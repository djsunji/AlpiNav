/* AlpiNav – GAFOR-Hilfen: Kategorien, Zeitfenster und ein toleranter Leser für eingefügte Bulletins.
 * Läuft im Browser (window.AlpiGafor) und unter Node (module.exports), damit der Leser getestet werden kann. */
(function (root, factory) {
  'use strict';
  var api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.AlpiGafor = api;
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  var ROUTE_IDS = ['01', '02', '11', '12', '13', '21', '22', '32', '33', '41', '42', '43', '44', '45',
    '51', '52', '53', '61', '71', '72', '73', '81', '82', '83', '91', '92', '93'];
  var GROUPS = {
    '00': ['01', '02'], '10': ['11', '12', '13'], '20': ['21', '22'], '30': ['32', '33'],
    '40': ['41', '42', '43', '44', '45'], '50': ['51', '52', '53'], '60': ['61'], '70': ['71', '72', '73'],
    '80': ['81', '82', '83'], '90': ['91', '92', '93'], '99': ROUTE_IDS.slice()
  };

  /* Kategorien gemäss GAFOR Schweiz: Sicht und Wolkenuntergrenze über der Referenzhöhe der Route. */
  var CATS = {
    O: { key: 'O', name: 'offen', en: 'open', color: '#1f9d4d', ink: '#ffffff', vis: '≥ 8 km', ceil: '≥ 2000 ft' },
    D: { key: 'D', name: 'schwierig', en: 'difficult', color: '#f2c200', ink: '#1b1f24', vis: '≥ 5 km', ceil: '≥ 1500 ft' },
    M: { key: 'M', name: 'kritisch', en: 'marginal', color: '#f07d00', ink: '#1b1f24', vis: '≥ 2 km', ceil: '≥ 1000 ft' },
    X: { key: 'X', name: 'geschlossen', en: 'closed', color: '#d9182b', ink: '#ffffff', vis: '< 2 km', ceil: '< 1000 ft' }
  };
  var ORDER = ['O', 'D', 'M', 'X'];

  var WORDS = {
    OSCAR: 'O', DELTA: 'D', MIKE: 'M', XRAY: 'X',
    OFFEN: 'O', SCHWIERIG: 'D', KRITISCH: 'M', GESCHLOSSEN: 'X',
    OPEN: 'O', DIFFICULT: 'D', MARGINAL: 'M', CLOSED: 'X',
    OUVERT: 'O', OUVERTE: 'O', DIFFICILE: 'D', CRITIQUE: 'M', FERME: 'X', FERMEE: 'X',
    APERTO: 'O', APERTA: 'O', CRITICO: 'M', CRITICA: 'M', CHIUSO: 'X', CHIUSA: 'X'
  };

  function pad2(n) { return (n < 10 ? '0' : '') + n; }

  function normalise(text) {
    return String(text || '')
      .normalize('NFD').replace(/[̀-ͯ]/g, '')      // Akzente weg (fermé -> ferme)
      .toUpperCase()
      .replace(/[‐-―−]/g, '-')
      .replace(/X[\s-]?RAY/g, 'XRAY');
  }

  /* Gültigkeitsbeginn (UTC-Stunde) aus dem Text lesen, sonst null. */
  function parseValidity(text) {
    var t = normalise(text);
    var m = t.match(/\b(\d{2})(\d{2})(\d{2})\s*\/\s*(\d{2})(\d{2})(\d{2})\b/);      // DDHHMM/DDHHMM
    if (m) {
      var a = +m[2], b = +m[5];
      if (a < 24 && b <= 24 && ((b - a + 24) % 24) === 6) return a;
    }
    var re = /(?:VALID(?:ITY|ITE|O)?|G(?:U|UE)LTIG(?:KEIT)?|VALABLE)[^0-9\n]{0,24}(\d{2})[:.H]?(?:\d{2})?\s*(?:UTC|Z)?\s*(?:-|\/|BIS|TO|UNTIL|AU|A)\s*(\d{2})[:.H]?(?:\d{2})?/;
    m = t.match(re);
    if (m && +m[1] < 24 && +m[2] <= 24 && ((+m[2] - +m[1] + 24) % 24) === 6) return +m[1];
    var g = /\b(\d{2})(?:[:.]?00)?\s*(?:-|BIS|TO)\s*(\d{2})(?:[:.]?00)?\s*(?:UTC|Z)\b/g;
    while ((m = g.exec(t))) {
      if (+m[1] < 24 && +m[2] <= 24 && ((+m[2] - +m[1] + 24) % 24) === 6) return +m[1];
    }
    return null;
  }

  /* Text eines Bulletins lesen.
   * Erkennt je Route drei Kategorien (drei Zweistunden-Fenster) oder eine einzelne (nur das gewählte Fenster).
   * Rückgabe: { cats: {id: [c1,c2,c3]}, single: {id: c}, validFrom, found: [ids], missing: [ids], unclear: [texte] } */
  function parse(text, opts) {
    opts = opts || {};
    var routeIds = opts.routeIds || ROUTE_IDS;
    var groups = opts.groups || GROUPS;
    var isRoute = {}, i;
    for (i = 0; i < routeIds.length; i++) isRoute[routeIds[i]] = true;
    var known = function (tok) { return isRoute[tok] === true || Object.prototype.hasOwnProperty.call(groups, tok); };

    var entries = [];           // {id, cats: []}
    var unclear = [];
    var pending = null;         // Routennummer ohne Kategorie; die Kategorien stehen evtl. auf der nächsten Zeile
    var lines = normalise(text).split(/\r?\n/);
    for (var li = 0; li < lines.length; li++) {
      var line = lines[li]
        .replace(/\b\d{1,2}[:.]\d{2}\b/g, ' ')                                             // Uhrzeiten 06:00
        .replace(/\b\d{2}(?:\d{2})?\s*-\s*\d{2}(?:\d{2})?\s*(?:UTC|Z|UHR|LT|H)?\b/g, ' ')    // Zeitbereiche 06-08
        .replace(/\b\d{2,4}\s*(?:UTC|Z)\b/g, ' ');                                          // 0600 UTC
      var toks = line.split(/[^A-Z0-9]+/).filter(Boolean);
      if (!toks.length) continue;
      var cur = null, lineEntries = [], other = 0;
      for (var k = 0; k < toks.length; k++) {
        var tok = toks[k];
        if (WORDS[tok]) tok = WORDS[tok];
        var nextIsCat = k + 1 < toks.length && (/^[ODMX]{1,3}$/.test(toks[k + 1]) || WORDS[toks[k + 1]]);
        if (known(tok) && (!cur || cur.cats.length === 3 || (cur.cats.length === 1 && nextIsCat) || (cur.cats.length === 0 && !other && nextIsCat))) {
          cur = { id: tok, cats: [] };
          lineEntries.push(cur);
          other = 0;
        } else if (/^[ODMX]$/.test(tok)) {
          if (cur) cur.cats.push(tok); else other++;
        } else if (/^[ODMX]{3}$/.test(tok) && cur && cur.cats.length === 0) {
          cur.cats.push(tok[0], tok[1], tok[2]);
        } else {
          other++;
        }
      }
      if (!lineEntries.length) {
        // nur Kategorien auf der Zeile? Dann gehören sie zur Routennummer der Zeile davor.
        var only = toks.map(function (t) { return WORDS[t] || t; });
        var flat = [];
        var ok = only.every(function (t) {
          if (/^[ODMX]$/.test(t)) { flat.push(t); return true; }
          if (/^[ODMX]{3}$/.test(t)) { flat.push(t[0], t[1], t[2]); return true; }
          return false;
        });
        if (pending && ok && (flat.length === 3 || flat.length === 1)) { pending.cats = flat; entries.push(pending); }
        pending = null;
        continue;
      }
      pending = null;
      for (var e = 0; e < lineEntries.length; e++) {
        var en = lineEntries[e];
        if (en.cats.length === 3 || en.cats.length === 1) entries.push(en);
        else if (en.cats.length === 0) { if (lineEntries.length === 1) pending = en; }
        else unclear.push(en.id + ' ' + en.cats.join(' '));
      }
    }

    var cats = {}, single = {};
    var apply = function (id, c) {
      if (!isRoute[id]) return;
      if (c.length === 3) { cats[id] = c.slice(); delete single[id]; }
      else if (!cats[id]) single[id] = c[0];
    };
    // zuerst Gruppen, dann einzelne Routen (die genauere Angabe gewinnt)
    for (i = 0; i < entries.length; i++) {
      if (!isRoute[entries[i].id]) {
        var members = groups[entries[i].id] || [];
        for (var j = 0; j < members.length; j++) apply(members[j], entries[i].cats);
      }
    }
    for (i = 0; i < entries.length; i++) if (isRoute[entries[i].id]) apply(entries[i].id, entries[i].cats);

    var found = routeIds.filter(function (id) { return cats[id] || single[id]; });
    var missing = routeIds.filter(function (id) { return !cats[id] && !single[id]; });
    return { cats: cats, single: single, validFrom: parseValidity(text), found: found, missing: missing, unclear: unclear };
  }

  /* Die drei Zweistunden-Fenster eines Bulletins als Texte, z. B. ['06–08', '08–10', '10–12']. */
  function periodLabels(validFrom) {
    if (validFrom === null || validFrom === undefined || isNaN(validFrom)) return ['1. Fenster', '2. Fenster', '3. Fenster'];
    var out = [];
    for (var i = 0; i < 3; i++) out.push(pad2((validFrom + 2 * i) % 24) + '–' + pad2((validFrom + 2 * i + 2) % 24));
    return out;
  }

  /* Gültigkeit einordnen. enteredAt = Zeitpunkt der Eingabe (ms), now = jetzt (ms).
   * Rückgabe: { state: 'unknown'|'future'|'valid'|'expired'|'old', start, end, period } */
  function validity(validFrom, enteredAt, now) {
    if (!enteredAt) return { state: 'unknown', period: null };
    if (validFrom === null || validFrom === undefined || isNaN(validFrom)) {
      return { state: (now - enteredAt > 6 * 3600e3) ? 'old' : 'unknown', period: null };
    }
    var d = new Date(enteredAt);
    var start = Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate(), validFrom, 0, 0);
    // Eingabe kurz nach Mitternacht UTC für ein Bulletin vom Vorabend -> Vortag
    if (start - enteredAt > 12 * 3600e3) start -= 24 * 3600e3;
    var end = start + 6 * 3600e3;
    if (now < start) return { state: 'future', start: start, end: end, period: 0 };
    if (now >= end) return { state: 'expired', start: start, end: end, period: null };
    return { state: 'valid', start: start, end: end, period: Math.min(2, Math.floor((now - start) / (2 * 3600e3))) };
  }

  /* Text für Zwischenablage/Export: eine Zeile je Route. */
  function serialise(cats, validFrom, routeIds) {
    var ids = routeIds || ROUTE_IDS, lines = [];
    if (validFrom !== null && validFrom !== undefined && !isNaN(validFrom)) {
      lines.push('GAFOR VALID ' + pad2(validFrom) + '-' + pad2((validFrom + 6) % 24) + ' UTC');
    }
    for (var i = 0; i < ids.length; i++) {
      var c = cats[ids[i]];
      if (c && (c[0] || c[1] || c[2])) lines.push(ids[i] + ' ' + [c[0] || '-', c[1] || '-', c[2] || '-'].join(' '));
    }
    return lines.join('\n');
  }

  var EXAMPLE = [
    'GAFOR BEISPIEL (KEIN ECHTES WETTER) VALID 06-12 UTC',
    '01 D D O', '02 D O O',
    '11 M D D', '12 D D O', '13 D O O',
    '21 M M D', '22 M D D',
    '32 M D D', '33 X M M',
    '41 D D O', '42 D O O', '43 O O O', '44 M D O', '45 O O O',
    '51 M M D', '52 M D D', '53 X X M',
    '61 X X M',
    '71 D D O', '72 X M M', '73 O O O',
    '81 D D O', '82 M D D', '83 X M D',
    '91 D D O', '92 X M M', '93 M D O'
  ].join('\n');

  return { ROUTE_IDS: ROUTE_IDS, GROUPS: GROUPS, CATS: CATS, ORDER: ORDER, EXAMPLE: EXAMPLE,
    parse: parse, parseValidity: parseValidity, periodLabels: periodLabels, validity: validity, serialise: serialise };
});
