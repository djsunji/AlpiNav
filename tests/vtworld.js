/* Testwelt für die Vektorkacheln von swisstopo: ein kleines Wanderwegnetz oberhalb von Grindelwald, ein Flugplatz mit Pisten,
 * Rollwegen und Gebäuden (Bern-Belp) und ein paar Strassen ohne Wanderweg. Die Wege liegen auf echtem Gelände: die Höhen kommen in der
 * Browser-Prüfung aus dem Geländemodell, Länge und Netz aus diesen Linien.
 *
 *   Grindelwald --A (gelb)--- F-Abzweig --- J1 Bort --B (rot)-- First --D (blau)-- Grat (Ende)
 *                                 |           \                  /
 *                                 F (gelb)     C (gelb) -- G-Kreuzung -- J2 --E (gelb)
 *                                                           |
 *                                                           G (gelb, kreuzt C an einem gemeinsamen Punkt)
 * F endet mitten auf A, ohne gemeinsamen Punkt (die Kachel rundet ihn weg): das Netz muss ihn anschliessen. */
'use strict';

const P = {
  grindelwald: [8.0340, 46.6245], a1: [8.0420, 46.6300], a2: [8.0500, 46.6345], j1: [8.0580, 46.6390],
  b1: [8.0570, 46.6460], b2: [8.0555, 46.6530], first: [8.0545, 46.6590],
  c1: [8.0660, 46.6420], j2: [8.0720, 46.6445], waldspitz: [8.0790, 46.6490],
  d1: [8.0560, 46.6640], grat: [8.0590, 46.6700],
  e1: [8.0680, 46.6520],
  f0: [8.0450, 46.6260], g0: [8.0640, 46.6380], g1: [8.0680, 46.6460]
};
P.fEnd = [(P.a1[0] + P.a2[0]) / 2, (P.a1[1] + P.a2[1]) / 2];          // mitten auf der Strecke a1-a2 von A

const path = (id, kind, coords) => ({ type: 'line', id, coords, props: { class: 'path', sac_scale: kind } });
const TRAILS = {
  A: path(101, 'hiking', [P.grindelwald, P.a1, P.a2, P.j1]),
  B: path(102, 'mountain_hiking', [P.j1, P.b1, P.b2, P.first]),
  C: path(103, 'hiking', [P.j1, P.c1, P.j2, P.waldspitz]),
  D: path(104, 'alpine_hiking', [P.first, P.d1, P.grat]),
  E: path(105, 'hiking', [P.j2, P.e1, P.first]),
  F: path(106, 'hiking', [P.f0, P.fEnd]),
  G: path(107, 'hiking', [P.g0, P.c1, P.g1])
};

/* Flugplatz Bern-Belp (LSZB), vereinfacht: Piste 14/32 und Graspiste, ein Rollweg, ein Vorfeld, drei Gebäude der Anlage mit Höhe und
 * ein Wohnhaus daneben */
const rect = (cx, cy, w, h, ang) => {          // Rechteck um cx/cy, Breite/Länge in m, Drehung in Grad (0 = Nord)
  const kx = 111320 * Math.cos(cy * Math.PI / 180), ky = 110574, a = ang * Math.PI / 180, out = [];
  [[-w / 2, -h / 2], [w / 2, -h / 2], [w / 2, h / 2], [-w / 2, h / 2]].forEach(([x, y]) => {
    const rx = x * Math.cos(a) + y * Math.sin(a), ry = -x * Math.sin(a) + y * Math.cos(a);
    out.push([cx + rx / kx, cy + ry / ky]);
  });
  out.push(out[0]);
  return out;
};
const AIRPORT = {
  runway: { type: 'polygon', id: 201, coords: rect(7.4995, 46.9140, 40, 1730, 138), props: { class: 'runway' } },
  grass: { type: 'polygon', id: 202, coords: rect(7.4950, 46.9160, 30, 650, 138), props: { class: 'runway_grass' } },
  taxi: { type: 'polygon', id: 203, coords: rect(7.5040, 46.9150, 18, 900, 138), props: { class: 'taxiway' } },
  apron: { type: 'polygon', id: 204, coords: rect(7.5065, 46.9128, 180, 120, 48), props: { class: 'apron' } },
  terminal: { type: 'polygon', id: 301, coords: rect(7.5080, 46.9120, 70, 30, 48), props: { class: 'building', render_height: 14, render_min_height: 0 } },
  hangar: { type: 'polygon', id: 302, coords: rect(7.50268, 46.91662, 50, 40, 48), props: { class: 'building', render_height: 11, render_min_height: 0 } },          // am Rollweg
  tower: { type: 'polygon', id: 303, coords: rect(7.5092, 46.9133, 8, 8, 48), props: { class: 'tower', render_height: 26, render_min_height: 0 } },
  house: { type: 'polygon', id: 304, coords: rect(7.4905, 46.9100, 14, 10, 20), props: { class: 'building', render_height: 7, render_min_height: 0 } }          // Wohnhaus weit weg von Vorfeld und Rollweg
};

/* Ein Klettersteig von swisstopo neben der First (die Karte zeigt ihn nur, wenn OpenStreetMap nicht antwortet) */
const FERRATA = [[8.0610, 46.6650], [8.0626, 46.6672], [8.0642, 46.6692]];

function world() {
  return {
    transportation: Object.values(TRAILS).concat([
      { type: 'line', id: 150, coords: [[8.0300, 46.6200], [8.0550, 46.6300], [8.0800, 46.6400]], props: { class: 'minor' } },          // Strasse, kein Wanderweg
      { type: 'line', id: 151, coords: [[7.4900, 46.9050], [7.5150, 46.9200]], props: { class: 'secondary' } },
      { type: 'line', id: 160, coords: FERRATA, props: { class: 'via_ferrata' } }
    ]),
    // Namen längs der Linien: nur wenige Wege haben einen, der Klettersteig hat seinen
    transportation_name: [
      { type: 'line', id: 401, coords: TRAILS.B.coords, props: { class: 'path', name: 'Bortweg' } },
      { type: 'line', id: 402, coords: TRAILS.E.coords, props: { class: 'path', name: 'Bachläger-Weg' } },
      { type: 'line', id: 403, coords: [[8.0300, 46.6200], [8.0550, 46.6300], [8.0800, 46.6400]], props: { class: 'minor', name: 'Terrassenweg' } },          // Strasse: keine Wegbeschriftung
      { type: 'line', id: 460, coords: FERRATA, props: { class: 'via_ferrata', name: 'Klettersteig Schreckfeld' } }
    ],
    aeroway: [AIRPORT.runway, AIRPORT.grass, AIRPORT.taxi, AIRPORT.apron].map(f => Object.assign({ minzoom: 11 }, f)),
    building: [AIRPORT.terminal, AIRPORT.hangar, AIRPORT.tower, AIRPORT.house].map(f => Object.assign({ minzoom: 13 }, f))
  };
}

module.exports = { P, TRAILS, AIRPORT, FERRATA, world };
