/* Sichtprüfung der Relief-Ansicht mit Seen: node tests/relief.js */
'use strict';
const path = require('path');
const { open, settle } = require('./harness');
(async () => {
  const { browser, page, log } = await open({ mapterhorn: 'aws', swisstopo: false });
  await settle(page);
  await page.screenshot({ path: path.join(__dirname, 'out', 'relief-ch.png') });
  const views = { zentral: [[8.45, 46.95], 9.6, 50], tessin: [[8.95, 46.05], 9.4, 45], west: [[6.75, 46.6], 8.6, 40], top: [[8.3, 46.8], 7.6, 0] };
  for (const k of Object.keys(views)) {
    const v = views[k];
    await page.evaluate(v => window.AlpiNavApp.map.jumpTo({ center: v[0], zoom: v[1], pitch: v[2], bearing: 0, padding: { left: 0, top: 0, right: 0, bottom: 0 } }), v);
    await page.evaluate(() => window.AlpiNavApp.setPanel(false));
    await settle(page);
    await page.screenshot({ path: path.join(__dirname, 'out', 'relief-' + k + '.png') });
  }
  console.log('Fehler:', log.errors.filter(e => !/Failed to load resource/.test(e)).slice(0, 10));
  console.log('Seenamen sichtbar:', await page.evaluate(() => window.AlpiNavApp.map.queryRenderedFeatures({ layers: ['lake-labels'] }).map(f => f.properties.name)));
  await browser.close();
})().catch(e => { console.error(e); process.exit(1); });
