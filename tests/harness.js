/* Gemeinsamer Start für die Browser-Tests: Chrome ohne Fenster, Kartendienste nach Bedarf umgeleitet. */
'use strict';
const path = require('path');
const fs = require('fs');
// Playwright: zuerst das übliche Paket, sonst der Pfad aus PLAYWRIGHT_PATH oder der Ort in der Bauumgebung
let playwright;
try { playwright = require(process.env.PLAYWRIGHT_PATH || 'playwright'); } catch (e) { playwright = require('/opt/node-tools/node_modules/playwright'); }
const { chromium } = playwright;
const CHROME = process.env.CHROME_PATH || (fs.existsSync('/usr/bin/google-chrome') ? '/usr/bin/google-chrome' : undefined);

const ROOT = path.join(__dirname, '..');
const TILE_BASE = fs.readFileSync(path.join(__dirname, 'tile_base.png'));
const TILE_OVERLAY = fs.readFileSync(path.join(__dirname, 'tile_overlay.png'));

async function open(opts = {}) {
  const proxy = process.env.HTTPS_PROXY || process.env.https_proxy;
  const browser = await chromium.launch({
    executablePath: CHROME, headless: true,
    args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist', '--enable-webgl',
      '--allow-file-access-from-files'].concat(proxy ? ['--proxy-server=' + proxy] : [])
  });
  const context = await browser.newContext({ viewport: opts.viewport || { width: 1440, height: 900 }, deviceScaleFactor: opts.dpr || 1,
    colorScheme: opts.dark ? 'dark' : 'light', hasTouch: !!opts.touch });
  const page = await context.newPage();
  const log = { errors: [], warnings: [], requests: {}, external: [] };
  page.on('console', m => { const t = m.type(); if (t === 'error') log.errors.push(m.text()); else if (t === 'warning') log.warnings.push(m.text()); });
  page.on('pageerror', e => log.errors.push('PAGEERROR ' + e.message));
  const count = h => { log.requests[h] = (log.requests[h] || 0) + 1; };

  // opts.url: Seite von einem lokalen Server (Artefakt-Fassung). Dort ist alles Fremde gesperrt; jeder Versuch wird notiert.
  if (opts.url) {
    await page.addInitScript(() => { window.__csp = []; document.addEventListener('securitypolicyviolation', e => window.__csp.push(e.violatedDirective + ' ' + e.blockedURI)); });
    await context.route(u => !u.href.startsWith(opts.url) && !/^(data|blob):/.test(u.href), route => {
      // MapLibre GL JS kommt im Artefakt von cdnjs: hier aus vendor/ beantwortet, die Prüfsumme muss also stimmen
      const lib = route.request().url().match(/^https:\/\/cdnjs\.cloudflare\.com\/ajax\/libs\/maplibre-gl\/[\d.]+\/(maplibre-gl\.(js|css))$/);
      if (lib) return route.fulfill({ status: 200, contentType: lib[2] === 'js' ? 'text/javascript' : 'text/css', headers: { 'access-control-allow-origin': '*' }, body: fs.readFileSync(path.join(ROOT, 'vendor', lib[1])) });
      log.external.push(route.request().url()); return route.abort('blockedbyclient');
    });
  }
  // swisstopo: echte Kacheln sind von hier nicht erreichbar -> Testkacheln oder Abbruch
  await context.route(/https:\/\/wmts\.geo\.admin\.ch\/.*/, route => {
    count('wmts');
    if (opts.swisstopo === false) return route.abort('failed');
    const url = route.request().url();
    const overlay = /ch\.bazl\.luftraeume|sperr-gefahren|gebirgslande|flugplaetze/.test(url);
    return route.fulfill({ status: 200, contentType: 'image/png', headers: { 'access-control-allow-origin': '*' }, body: overlay ? TILE_OVERLAY : TILE_BASE });
  });
  await context.route(/https:\/\/api3\.geo\.admin\.ch\/.*/, route => {
    count('api3');
    if (opts.swisstopo === false) return route.abort('failed');
    const url = route.request().url();
    if (url.includes('/height')) return route.fulfill({ status: 200, contentType: 'application/json', headers: { 'access-control-allow-origin': '*' }, body: JSON.stringify({ height: '1234.5' }) });
    return route.fulfill({ status: 200, contentType: 'application/json', headers: { 'access-control-allow-origin': '*' },
      body: JSON.stringify({ results: [{ attrs: { label: '<i>Alp</i> <b>Testalp</b> (BE) - Grindelwald', lat: 46.62, lon: 8.03, origin: 'gazetteer' } }] }) });
  });
  // Mapterhorn: von hier nicht erreichbar -> wahlweise auf die offenen AWS-Kacheln umlenken oder abbrechen
  await context.route(/https:\/\/tiles\.mapterhorn\.com\/.*/, route => {
    count('mapterhorn');
    if (opts.mapterhorn === 'aws') {
      const m = route.request().url().match(/\/(\d+)\/(\d+)\/(\d+)\.webp/);
      if (m) return route.continue({ url: `https://s3.amazonaws.com/elevation-tiles-prod/terrarium/${m[1]}/${m[2]}/${m[3]}.png` });
    }
    return route.abort('failed');
  });
  if (opts.aws === false) await context.route(/https:\/\/s3\.amazonaws\.com\/.*/, route => { count('aws'); return route.abort('failed'); });

  // ALPINAV_FILE=dist/AlpiNav.html prüft die gebaute Einzeldatei statt der Entwicklungsseite
  const file = opts.file || (process.env.ALPINAV_FILE ? path.resolve(ROOT, process.env.ALPINAV_FILE) : path.join(ROOT, 'src', 'index.html'));
  await page.goto(opts.url ? opts.url + (opts.hash || '') : 'file://' + file + (opts.hash || ''));
  await page.waitForFunction(() => window.AlpiNavApp && window.AlpiNavApp.map, null, { timeout: 30000 });
  await page.waitForFunction(() => window.AlpiNavApp.map.loaded() && document.getElementById('splash').hidden, null, { timeout: 90000 }).catch(() => log.errors.push('TIMEOUT map.loaded'));
  return { browser, context, page, log };
}

/* Warten, bis die Karte fertig gezeichnet hat (keine Kacheln mehr unterwegs). */
async function settle(page, ms = 60000) {
  await page.evaluate(timeout => new Promise(resolve => {
    const map = window.AlpiNavApp.map; let done = false;
    const fin = () => { if (!done) { done = true; resolve(); } };
    map.once('idle', fin);          // alle Kacheln da, keine Bewegung, Beschriftung eingeblendet
    map.triggerRepaint();
    setTimeout(fin, timeout);
  }), ms);
  await page.waitForTimeout(300);
}

module.exports = { open, settle, ROOT };
