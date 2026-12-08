#!/usr/bin/env node
/* Holt die Berghütten und Biwaks der Schweiz aus OpenStreetMap (Overpass API) und schreibt sie als fest eingebaute Liste nach
 * src/huts-data.js. Läuft jede Woche als Bot auf GitHub (.github/workflows/huetten.yml), lässt sich aber auch von Hand starten:
 *
 *   node tools/huts_update.js            schreibt die Datei, wenn sich etwas geändert hat
 *   node tools/huts_update.js --check    prüft nur die vorhandene Datei
 *
 * Gelesen werden nur die Merkmale, die die App braucht (TAGS in src/huts.js). Die Kontaktangaben der SAC-Hütten (Hüttenwart,
 * Telefon, E-Mail, Website, Reservation, Plätze) hat der SAC für OpenStreetMap freigegeben; sie stehen dort unter contact:person,
 * phone, email und so weiter. Preise und Öffnungszeiten gibt es nur, wo jemand sie in OpenStreetMap eingetragen hat: erfunden wird nichts.
 *
 * Damit eine kaputte oder halbe Antwort nicht die Liste ersetzt, bricht der Lauf ab, wenn deutlich weniger Hütten kommen als bisher.
 * Daten: © OpenStreetMap-Mitwirkende, Lizenz ODbL. */
'use strict';
const fs = require('fs');
const path = require('path');
const H = require('../src/huts.js');

const OUT = process.env.HUTS_OUT || path.join(__dirname, '..', 'src', 'huts-data.js');          // HUTS_OUT: anderer Ort, für Prüfungen
const ENDPOINTS = ['https://overpass-api.de/api/interpreter', 'https://overpass.private.coffee/api/interpreter', 'https://overpass.kumi.systems/api/interpreter'];
const MIN_TOTAL = 300, MIN_SAC = 100, MAX_DROP = 0.15;          // so viele müssen es mindestens sein; höchstens 15 % weniger als bisher
const HEAD = '/* AlpiNav – Berghütten und Biwaks der Schweiz aus OpenStreetMap (© OpenStreetMap-Mitwirkende, ODbL).\n' +
  ' * Geschrieben von tools/huts_update.js (Bot auf GitHub, jede Woche). Nicht von Hand ändern. */\n';

function round(x) { return Math.round(x * 1e5) / 1e5; }
/* Ein Element der Antwort auf das Nötige kürzen: Art, Nummer, Lage und die gelesenen Merkmale */
function slim(e) {
  if (!e || !e.tags || !/^(alpine_hut|wilderness_hut)$/.test(e.tags.tourism || '')) return null;
  const tags = {};
  H.TAGS.forEach(k => { if (typeof e.tags[k] === 'string' && e.tags[k].trim()) tags[k] = e.tags[k].trim().slice(0, 300); });
  const lat = e.type === 'node' ? e.lat : e.center && e.center.lat, lon = e.type === 'node' ? e.lon : e.center && e.center.lon;
  if (!isFinite(lat) || !isFinite(lon)) return null;
  const o = { type: e.type, id: e.id };
  if (e.type === 'node') { o.lat = round(lat); o.lon = round(lon); } else o.center = { lat: round(lat), lon: round(lon) };
  o.tags = tags;
  return o;
}
function read() {
  try {
    const text = fs.readFileSync(OUT, 'utf8'), m = text.match(/window\.AlpiHutsData\s*=\s*([\s\S]*?);\s*$/);
    return m ? JSON.parse(m[1]) : null;
  } catch (e) { return null; }
}
function write(elements, at) {
  const lines = elements.map(e => JSON.stringify(e));
  const body = '{"v":1,"at":' + JSON.stringify(at) + ',"n":' + elements.length + ',"elements":[\n' + lines.join(',\n') + '\n]}';
  fs.writeFileSync(OUT, HEAD + 'window.AlpiHutsData = ' + body + ';\n');
}
function check(elements, before) {
  const list = H.normalize(elements), sac = list.filter(h => h.sac).length;
  if (list.length < MIN_TOTAL) throw new Error('nur ' + list.length + ' Hütten, erwartet mindestens ' + MIN_TOTAL);
  if (sac < MIN_SAC) throw new Error('nur ' + sac + ' SAC-Hütten, erwartet mindestens ' + MIN_SAC);
  if (before && before.length && list.length < before.length * (1 - MAX_DROP)) throw new Error(list.length + ' Hütten statt bisher ' + before.length + ': zu viele verschwunden');
  return { total: list.length, sac: sac, warden: list.filter(h => h.warden).length, hours: list.filter(h => h.hours).length, price: list.filter(h => h.price).length };
}
async function overpass() {
  let last = null;
  for (const url of ENDPOINTS) {
    for (let attempt = 0; attempt < 2; attempt++) {
      try {
        const r = await fetch(url, { method: 'POST', body: 'data=' + encodeURIComponent(H.QUERY.replace('[timeout:60]', '[timeout:180]')),
          headers: { 'Content-Type': 'application/x-www-form-urlencoded; charset=UTF-8', 'User-Agent': 'Huettenbot/1.0 (weekly OpenStreetMap extract)' },
          signal: AbortSignal.timeout(200000) });
        if (!r.ok) throw new Error(url + ': HTTP ' + r.status);
        const j = await r.json();
        if (!j || !Array.isArray(j.elements)) throw new Error(url + ': unerwartete Antwort');
        if (j.remark && /error|timed out|runtime/i.test(j.remark)) throw new Error(url + ': ' + j.remark);
        return j.elements;
      } catch (e) {
        last = e; console.error('Versuch fehlgeschlagen: ' + (e && e.message));
        await new Promise(res => setTimeout(res, 15000));
      }
    }
  }
  throw last || new Error('Overpass nicht erreichbar');
}

(async () => {
  const old = read(), before = old && Array.isArray(old.elements) ? H.normalize(old.elements) : [];
  if (process.argv.includes('--check')) {
    if (!old) { console.log('Noch keine Liste in ' + path.relative(process.cwd(), OUT)); return; }
    console.log('Liste vom ' + old.at + ': ' + JSON.stringify(check(old.elements, null)));
    return;
  }
  const elements = (await overpass()).map(slim).filter(Boolean).sort((a, b) => (a.type + a.id).localeCompare(b.type + b.id));
  const stats = check(elements, before);
  const same = old && JSON.stringify(old.elements) === JSON.stringify(elements);
  const out = process.env.GITHUB_OUTPUT;
  if (same) {
    console.log('Keine Änderung seit ' + old.at + ': ' + JSON.stringify(stats));
    if (out) fs.appendFileSync(out, 'changed=0\n');
    return;
  }
  const at = new Date().toISOString().slice(0, 10);
  write(elements, at);
  console.log('Neue Liste vom ' + at + ': ' + JSON.stringify(stats) + (before.length ? ', bisher ' + before.length : ''));
  if (out) fs.appendFileSync(out, 'changed=1\n');
})().catch(e => { console.error('Abbruch: ' + (e && e.message)); process.exit(1); });
