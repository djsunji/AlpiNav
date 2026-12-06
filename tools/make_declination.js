#!/usr/bin/env node
/* Missweisung für die Schweiz als kleines Raster aus dem Weltmodell WMM (Paket «geomagnetism», Apache-2.0).
 * Aufruf: node tools/make_declination.js [Pfad zu node_modules]   -> gibt die Tabelle für src/aero.js aus.
 * Das Raster deckt 5–11,5° Ost und 45–48,5° Nord in Schritten von 0,5° ab: Wert für den 1.1.2027 und Änderung pro Jahr. */
'use strict';
const path = require('path');
const geomagnetism = require(path.join(process.argv[2] || 'node_modules', 'geomagnetism'));
const at = (date, lat, lon) => geomagnetism.model(new Date(date)).point([lat, lon]).decl;
const LON0 = 5, LAT0 = 45, STEP = 0.5, NX = 14, NY = 8;
const base = [], rate = [];
for (let j = 0; j < NY; j++) {
  for (let i = 0; i < NX; i++) {
    const lat = LAT0 + j * STEP, lon = LON0 + i * STEP;
    const d0 = at('2027-01-01T00:00:00Z', lat, lon), a = at('2026-01-01T00:00:00Z', lat, lon), b = at('2028-01-01T00:00:00Z', lat, lon);
    base.push(+d0.toFixed(2)); rate.push(+((b - a) / 2).toFixed(3));
  }
}
const model = geomagnetism.model(new Date('2027-01-01T00:00:00Z'));
console.log(JSON.stringify({ model: 'WMM' + model.epoch, lon0: LON0, lat0: LAT0, step: STEP, nx: NX, ny: NY, epoch: 2027, base, rate }));
