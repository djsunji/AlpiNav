/* Schnelle Sichtprüfung: node tests/shot.js [name] */
'use strict';
const path = require('path');
const { open, settle } = require('./harness');
(async () => {
  const name = process.argv[2] || 'start';
  const t0 = Date.now();
  const { browser, page, log } = await open({ mapterhorn: 'aws', swisstopo: process.argv[3] !== 'noswiss' });
  await settle(page);
  console.log('geladen nach', ((Date.now() - t0) / 1000).toFixed(1), 's', JSON.stringify(await page.evaluate(() => window.AlpiNavApp.state().dem)));
  await page.screenshot({ path: path.join(__dirname, 'out', name + '.png') });
  console.log('Fehler:', log.errors.slice(0, 12));
  console.log('Warnungen:', log.warnings.slice(0, 8));
  console.log('Anfragen:', log.requests);
  await browser.close();
})().catch(e => { console.error(e); process.exit(1); });
