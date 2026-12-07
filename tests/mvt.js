/* Kleine Vektorkacheln (Mapbox Vector Tile 2.1) für die Prüfungen: schreiben, und aus einer «Welt» in Länge und Breite die Kachel z/x/y
 * schneiden, wie ein Kacheldienst es tut: Koordinaten auf das Raster der Kachel (4096) gerundet, Linien und Flächen mit einem Rand von
 * 64 Einheiten über die Kachel hinaus beschnitten. Ohne Abhängigkeiten, für Node. */
'use strict';

const EXTENT = 4096, BUFFER = 64;

function varint(out, v) { while (v >= 0x80) { out.push((v % 128) | 0x80); v = Math.floor(v / 128); } out.push(v); }
function zz(n) { return n < 0 ? -2 * n - 1 : 2 * n; }
function bytesOf(s) { return Array.from(Buffer.from(String(s), 'utf8')); }
function key(out, f, w) { varint(out, f * 8 + w); }
function block(out, f, bytes) { key(out, f, 2); varint(out, bytes.length); for (const b of bytes) out.push(b); }

function value(v) {
  const out = [];
  if (typeof v === 'string') block(out, 1, bytesOf(v));
  else if (typeof v === 'boolean') { key(out, 7, 0); varint(out, v ? 1 : 0); }
  else if (Number.isInteger(v) && v >= 0) { key(out, 5, 0); varint(out, v); }
  else if (Number.isInteger(v)) { key(out, 6, 0); varint(out, zz(v)); }
  else { key(out, 3, 1); const b = Buffer.alloc(8); b.writeDoubleLE(v); for (const x of b) out.push(x); }
  return out;
}
/* layers: [{ name, extent, features: [{ id, type: 1 Punkt | 2 Linie | 3 Fläche, props, geom: [[[x, y], ...], ...] }] }] */
function encodeTile(layers) {
  const out = [];
  for (const L of layers) {
    const lay = [], keys = [], vals = [], ki = {}, vi = {};
    key(lay, 15, 0); varint(lay, 2);
    block(lay, 1, bytesOf(L.name));
    for (const f of L.features) {
      const tags = [];
      for (const k of Object.keys(f.props || {})) {
        const v = f.props[k];
        if (v === undefined || v === null) continue;
        if (ki[k] === undefined) { ki[k] = keys.length; keys.push(k); }
        const vk = typeof v + ':' + v;
        if (vi[vk] === undefined) { vi[vk] = vals.length; vals.push(v); }
        tags.push(ki[k], vi[vk]);
      }
      const geom = []; let cx = 0, cy = 0;
      const move = p => { geom.push(zz(p[0] - cx), zz(p[1] - cy)); cx = p[0]; cy = p[1]; };
      if (f.type === 1) {
        geom.push(1 | (f.geom.length << 3)); f.geom.forEach(r => move(r[0]));
      } else for (const ring of f.geom) {
        const pts = f.type === 3 && ring.length > 1 && ring[0][0] === ring[ring.length - 1][0] && ring[0][1] === ring[ring.length - 1][1] ? ring.slice(0, -1) : ring;
        geom.push(1 | (1 << 3)); move(pts[0]);
        geom.push(2 | ((pts.length - 1) << 3)); for (let i = 1; i < pts.length; i++) move(pts[i]);
        if (f.type === 3) geom.push(7 | (1 << 3));
      }
      const fb = [];
      if (f.id !== undefined) { key(fb, 1, 0); varint(fb, f.id); }
      const tb = []; tags.forEach(t => varint(tb, t)); block(fb, 2, tb);
      key(fb, 3, 0); varint(fb, f.type);
      const gb = []; geom.forEach(g => varint(gb, g)); block(fb, 4, gb);
      block(lay, 2, fb);
    }
    keys.forEach(k => block(lay, 3, bytesOf(k)));
    vals.forEach(v => block(lay, 4, value(v)));
    key(lay, 5, 0); varint(lay, L.extent || EXTENT);
    block(out, 3, lay);
  }
  return Buffer.from(out);
}

/* ---------- aus der Welt schneiden ---------- */
const mercX = lon => (lon + 180) / 360;
const mercY = lat => { const s = Math.sin(lat * Math.PI / 180); return 0.5 - Math.log((1 + s) / (1 - s)) / (4 * Math.PI); };
function clipLine(pts, lo, hi) {          // Liang-Barsky, Stück für Stück
  const out = []; let cur = null;
  for (let i = 1; i < pts.length; i++) {
    const a = pts[i - 1], b = pts[i], dx = b[0] - a[0], dy = b[1] - a[1];
    let t0 = 0, t1 = 1, ok = true;
    const P = [-dx, dx, -dy, dy], Q = [a[0] - lo, hi - a[0], a[1] - lo, hi - a[1]];
    for (let k = 0; k < 4 && ok; k++) {
      if (P[k] === 0) { if (Q[k] < 0) ok = false; }
      else { const r = Q[k] / P[k]; if (P[k] < 0) { if (r > t1) ok = false; else if (r > t0) t0 = r; } else { if (r < t0) ok = false; else if (r < t1) t1 = r; } }
    }
    if (!ok) { if (cur) { out.push(cur); cur = null; } continue; }
    const pa = [a[0] + dx * t0, a[1] + dy * t0], pb = [a[0] + dx * t1, a[1] + dy * t1];
    if (cur && t0 > 0) { out.push(cur); cur = null; }
    if (!cur) cur = [pa];
    cur.push(pb);
    if (t1 < 1) { out.push(cur); cur = null; }
  }
  if (cur) out.push(cur);
  return out;
}
function clipPoly(ring, lo, hi) {          // Sutherland-Hodgman an den vier Seiten
  let pts = ring.slice();
  const edges = [[0, lo, 1], [0, hi, -1], [1, lo, 1], [1, hi, -1]];
  for (const [ax, v, s] of edges) {
    const inside = p => (p[ax] - v) * s >= 0, out = [];
    for (let i = 0; i < pts.length; i++) {
      const a = pts[i], b = pts[(i + 1) % pts.length], ia = inside(a), ib = inside(b);
      if (ia) out.push(a);
      if (ia !== ib) { const t = (v - a[ax]) / (b[ax] - a[ax]); out.push([a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t]); }
    }
    pts = out; if (!pts.length) break;
  }
  return pts;
}
function snap(pts) {
  const out = [];
  for (const p of pts) { const q = [Math.round(p[0]), Math.round(p[1])]; const l = out[out.length - 1]; if (!l || l[0] !== q[0] || l[1] !== q[1]) out.push(q); }
  return out;
}
/* world: { Ebene: [{ type: 'line' | 'polygon' | 'point', coords, props, id }] } -> Bytes der Kachel z/x/y, oder null wenn leer */
function tileFromWorld(world, z, x, y) {
  const n = Math.pow(2, z), lo = -BUFFER, hi = EXTENT + BUFFER, layers = [];
  const local = c => [(mercX(c[0]) * n - x) * EXTENT, (mercY(c[1]) * n - y) * EXTENT];
  for (const name of Object.keys(world)) {
    const features = [];
    for (const f of world[name]) {
      if (f.minzoom !== undefined && z < f.minzoom) continue;
      if (f.type === 'point') {
        const p = snap([local(f.coords)])[0];
        if (p[0] >= 0 && p[0] < EXTENT && p[1] >= 0 && p[1] < EXTENT) features.push({ id: f.id, type: 1, props: f.props, geom: [[p]] });
      } else if (f.type === 'line') {
        const parts = clipLine(f.coords.map(local), lo, hi).map(snap).filter(l => l.length > 1);
        if (parts.length) features.push({ id: f.id, type: 2, props: f.props, geom: parts });
      } else if (f.type === 'polygon') {
        const ring = snap(clipPoly(f.coords.map(local), lo, hi));
        if (ring.length >= 3) features.push({ id: f.id, type: 3, props: f.props, geom: [ring] });
      }
    }
    if (features.length) layers.push({ name, features });
  }
  return layers.length ? encodeTile(layers) : null;
}

module.exports = { EXTENT, BUFFER, encodeTile, tileFromWorld, mercX, mercY };
