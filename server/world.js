// Island generation. Deterministic from a seed so the server and every viewer agree.
// The world is the original harbor island plus three zones that unlock over the first month:
// Farm Valley (east), West Hill (a second, richer mine) and North Beach.

import { spreadLayout } from './layout.js';

export function mulberry32(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function valueNoise(size, cell, rand) {
  const n = Math.ceil(size / cell) + 2;
  const g = Array.from({ length: n }, () => Array.from({ length: n }, rand));
  const smooth = (t) => t * t * (3 - 2 * t);
  return (x, z) => {
    const gx = Math.max(0, x) / cell, gz = Math.max(0, z) / cell;
    const x0 = Math.floor(gx), z0 = Math.floor(gz);
    const tx = smooth(gx - x0), tz = smooth(gz - z0);
    const a = g[x0][z0], b = g[x0 + 1][z0], c = g[x0][z0 + 1], d = g[x0 + 1][z0 + 1];
    return a + (b - a) * tx + (c - a) * tz + (a - b - c + d) * tx * tz;
  };
}

export const WATER_LEVEL = 1;

// Zones that open over time. `r` is the zone's radius for working out which zone a tile is in.
export const ZONE_DEFS = {
  harbor: { label: 'Harbor Town' },
  farm: { label: 'Farm Valley', cx: 69, cz: 47, r: 12, base: 2.6, amp: 1.0 },
  west: { label: 'West Hill', cx: 18, cz: 40, r: 10.5, base: 3.2, amp: 1.6 },
  north: { label: 'North Beach', cx: 43, cz: 19, r: 11, base: 1.8, amp: 0.7 },
  // Month two. New land is raised out of open sea after everything else is generated (growMonthTwo), so
  // nothing that already exists moves.
  orchard: { label: 'The Orchard', cx: 94, cz: 50, r: 11 },
  cove: { label: 'Pearl Cove', cx: 62, cz: 96, r: 10 },
};

export function generateWorld({ seed = 1337 } = {}) {
  const size = 88;
  const O = 20; // the original 48-tile island sits in the middle of the bigger map
  const rand = mulberry32(seed);
  const noiseA = valueNoise(size, 8, rand);
  const noiseB = valueNoise(size, 4, rand);
  const c = O + 23.5;
  const heights = [];
  for (let x = 0; x < size; x++) {
    heights.push([]);
    for (let z = 0; z < size; z++) {
      const n = noiseA(x, z) * 0.7 + noiseB(x, z) * 0.3;
      // Original harbor island
      const d = Math.hypot(x - c, z - c) / 24;
      let h = Math.round((1 - Math.pow(Math.min(d, 1), 2.2)) * (2 + n * 5.5) - 0.4);
      // Outer zones, blended in where they meet the main island
      for (const k of ['farm', 'west', 'north']) {
        const zd = ZONE_DEFS[k];
        const dd = Math.hypot(x - zd.cx, z - zd.cz) / zd.r;
        if (dd >= 1.15) continue;
        const f = 1 - Math.pow(Math.min(dd, 1), 2.4);
        h = Math.max(h, Math.round(f * (zd.base + n * zd.amp * 2) - 0.2));
      }
      heights[x].push(Math.max(0, h));
    }
  }

  // Market plaza
  const market = { x: Math.round(c), z: Math.round(c) };
  const plazaH = Math.max(2, heights[market.x][market.z]);
  for (let dx = -3; dx <= 3; dx++) for (let dz = -3; dz <= 3; dz++) heights[market.x + dx][market.z + dz] = plazaH;

  // Stone hills: the original mine and the bigger West Hill quarry
  const hill = (cx, cz, r, top) => {
    for (let dx = -Math.ceil(r); dx <= Math.ceil(r); dx++)
      for (let dz = -Math.ceil(r); dz <= Math.ceil(r); dz++) {
        const rr = Math.hypot(dx, dz);
        if (rr > r) continue;
        heights[cx + dx][cz + dz] = Math.max(heights[cx + dx][cz + dz], Math.round(top - rr * (top - plazaH) / r));
      }
  };
  const mine = { x: Math.round(c + 9.6), z: Math.round(c - 9.6) };
  hill(mine.x, mine.z, 4.5, plazaH + 4);
  const mine2 = { x: ZONE_DEFS.west.cx, z: ZONE_DEFS.west.cz - 1 };
  hill(mine2.x, mine2.z, 5.5, plazaH + 6);

  // Dock on the south-west shore of the main island
  let dock = null;
  for (let r = 0; r < 24 && !dock; r++) {
    const x = Math.round(c - 8.6 - r * 0.7), z = Math.round(c + 8.6 + r * 0.7);
    if (heights[x][z] <= WATER_LEVEL) dock = { x: Math.round(x + 0.7), z: Math.round(z - 0.7), waterX: x, waterZ: z };
  }
  if (!dock) dock = { x: O + 6, z: O + 41, waterX: O + 5, waterZ: O + 42 };
  heights[dock.x][dock.z] = Math.max(WATER_LEVEL + 1, heights[dock.x][dock.z]);

  // Flat ground for the farm fields and the landmark sites
  const flatten = (cx, cz, w, d, h) => {
    for (let dx = -w; dx <= w; dx++) for (let dz = -d; dz <= d; dz++) heights[cx + dx][cz + dz] = h;
  };
  const fields = { x: ZONE_DEFS.farm.cx + 1, z: ZONE_DEFS.farm.cz, w: 4, d: 3 };
  flatten(fields.x, fields.z, fields.w + 1, fields.d + 1, 3);
  const beach = { x: ZONE_DEFS.north.cx, z: ZONE_DEFS.north.cz };

  const sites = {
    townhall: { x: market.x, z: market.z - 7, w: 2, d: 2 },
    markethall: { x: market.x + 7, z: market.z + 1, w: 2, d: 2 },
    lighthouse: { x: dock.x - 1, z: dock.z - 3, w: 1, d: 1 },
    granary: { x: fields.x - 7, z: fields.z - 2, w: 1, d: 1 },
    harbor: { x: beach.x, z: beach.z - 3, w: 2, d: 1 },
    monument: { x: market.x - 6, z: market.z + 5, w: 1, d: 1 },
  };
  for (const s of Object.values(sites)) {
    const h = Math.max(WATER_LEVEL + 1, heights[s.x][s.z]);
    flatten(s.x, s.z, s.w + 1, s.d + 1, h);
    s.y = h;
  }

  // Ore spots on both hills
  const ores = [], ores2 = [];
  for (let i = 0; i < 6; i++) {
    const a = rand() * Math.PI * 2, r = 1.5 + rand() * 2.5;
    ores.push({ x: Math.round(mine.x + Math.cos(a) * r), z: Math.round(mine.z + Math.sin(a) * r) });
  }
  for (let i = 0; i < 9; i++) {
    const a = rand() * Math.PI * 2, r = 1.5 + rand() * 3.5;
    ores2.push({ x: Math.round(mine2.x + Math.cos(a) * r), z: Math.round(mine2.z + Math.sin(a) * r) });
  }

  const busy = (x, z, pad = 0) =>
    Math.hypot(x - market.x, z - market.z) < 8 + pad ||
    Math.hypot(x - mine.x, z - mine.z) < 6 + pad ||
    Math.hypot(x - mine2.x, z - mine2.z) < 7 + pad ||
    Math.hypot(x - dock.x, z - dock.z) < 3 + pad ||
    (Math.abs(x - fields.x) <= fields.w + 2 + pad && Math.abs(z - fields.z) <= fields.d + 2 + pad) ||
    Object.values(sites).some((s) => Math.abs(x - s.x) <= s.w + 2 + pad && Math.abs(z - s.z) <= s.d + 2 + pad);

  // Trees
  const trees = [];
  for (let i = 0; i < 1600 && trees.length < 36; i++) {
    const x = 2 + Math.floor(rand() * (size - 4)), z = 2 + Math.floor(rand() * (size - 4));
    if (heights[x][z] < WATER_LEVEL + 1 || busy(x, z, 2)) continue;
    if (trees.some((t) => Math.hypot(t.x - x, t.z - z) < 3.3)) continue;
    trees.push({ x, z, h: 3 + Math.floor(rand() * 2) });
  }

  const zoneOf = (x, z) => {
    for (const k of ['farm', 'west', 'north']) {
      const zd = ZONE_DEFS[k];
      if (Math.hypot(x - zd.cx, z - zd.cz) <= zd.r * 0.95) return k;
    }
    return 'harbor';
  };

  // Building plots: flat 3x3 spots, sorted so the closest to each zone's heart fill first.
  const plots = [];
  for (let x = 4; x < size - 4; x++)
    for (let z = 4; z < size - 4; z++) {
      const hs = [];
      for (let dx = -1; dx <= 1; dx++) for (let dz = -1; dz <= 1; dz++) hs.push(heights[x + dx][z + dz]);
      const lo = Math.min(...hs), hi = Math.max(...hs);
      if (lo <= WATER_LEVEL || hi - lo > 1 || busy(x, z, -1)) continue;
      if (trees.some((t) => Math.hypot(t.x - x, t.z - z) < 2.6)) continue;
      if (plots.some((p) => Math.hypot(p.x - x, p.z - z) < 4.4)) continue;
      const zone = zoneOf(x, z);
      const heart = zone === 'harbor' ? market : { x: ZONE_DEFS[zone].cx, z: ZONE_DEFS[zone].cz };
      plots.push({ x, z, y: hi, zone, d: Math.hypot(x - heart.x, z - heart.z) });
    }
  plots.sort((a, b) => a.d - b.d);

  // Everything above is the original island, generated exactly as before so saved buildings, plots and
  // trees stay where they are. The coast expansion below only turns open sea into new land and beach.
  const pier = pierLayout(heights, WATER_LEVEL, dock);
  const grown = expandCoast({ seed, heights, size, pier, sites, rand: mulberry32(seed ^ 0x51ab1e), market, trees, plots, zoneOf });

  const out = spreadLayout({
    size: grown.size,
    seed,
    waterLevel: WATER_LEVEL,
    heights: grown.heights,
    places: {
      market: { ...market, label: 'Market' },
      mine: { ...mine, label: 'Mine' },
      dock: { x: dock.x, z: dock.z, waterX: dock.waterX, waterZ: dock.waterZ, label: 'Dock', pier },
      farm: { x: fields.x, z: fields.z, label: 'Farm Valley', zone: 'farm' },
      mine2: { ...mine2, label: 'West Hill Quarry', zone: 'west' },
      beach: { ...beach, label: 'North Beach', zone: 'north' },
      meadow: { ...grown.meadow, label: 'South Meadow' },
    },
    zones: Object.fromEntries(Object.entries(ZONE_DEFS).map(([k, v]) => [k, { id: k, label: v.label, cx: v.cx ?? market.x, cz: v.cz ?? market.z, r: v.r ?? 24 }])),
    fields,
    sites,
    ores,
    ores2,
    trees,
    plots,
  }, { WATER_LEVEL, ZONE_DEFS, zoneOf });
  return growMonthTwo(out);
}

// ---------- Month two: new land ----------
// Raised out of open sea only (a tile that is already land never changes), with its own deterministic noise,
// so the first month's island, plots, trees and buildings stay exactly where they are.
function hashN(x, z, s) { let h = (x * 374761393 + z * 668265263 + s * 2147483647) >>> 0; h = Math.imul(h ^ (h >>> 13), 1274126177); return ((h ^ (h >>> 16)) >>> 0) / 4294967296; }
function noiseN(x, z, cell, s) {
  const gx = x / cell, gz = z / cell, x0 = Math.floor(gx), z0 = Math.floor(gz), tx = gx - x0, tz = gz - z0;
  const sm = (t) => t * t * (3 - 2 * t), a = hashN(x0, z0, s), b = hashN(x0 + 1, z0, s), c = hashN(x0, z0 + 1, s), d = hashN(x0 + 1, z0 + 1, s);
  const u = sm(tx), v = sm(tz);
  return a + (b - a) * u + (c - a) * v + (a - b - c + d) * u * v;
}

export function growMonthTwo(world) {
  const H = world.heights, N = world.size, WL = world.waterLevel;
  const sea = (x, z) => (H[x]?.[z] ?? 99) <= WL;
  const raise = (x, z, h) => { if (x > 2 && z > 2 && x < N - 3 && z < N - 3 && sea(x, z)) H[x][z] = Math.max(H[x][z], h); };

  // The Orchard: rolling hills east of Farm Valley, joined to its coast, with rows of fruit trees.
  const O = ZONE_DEFS.orchard;
  const seaBefore = new Set();
  for (let x = O.cx - O.r - 3; x <= O.cx + O.r + 3; x++)
    for (let z = O.cz - O.r - 3; z <= O.cz + O.r + 3; z++) if (sea(x, z)) seaBefore.add(`${x},${z}`);
  for (let x = O.cx - O.r - 3; x <= O.cx + O.r + 3; x++)
    for (let z = O.cz - O.r - 3; z <= O.cz + O.r + 3; z++) {
      const md = Math.hypot((x - O.cx) / (O.r * 0.9), (z - O.cz) / (O.r * 1.1));
      const n = noiseN(x, z, 5, 36);
      if (md < 1) raise(x, z, Math.max(2, Math.round((1 - Math.pow(md, 2)) * (1.4 + n * 1.4)) + 2));
      else if (md < 1.13) raise(x, z, 2 - (md > 1.06 ? 1 : 0));
    }
  // Smooth single-tile spikes on the new land.
  for (const k of seaBefore) {
    const [x, z] = k.split(',').map(Number);
    if (H[x][z] <= WL) continue;
    const hi = Math.max(H[x + 1][z], H[x - 1][z], H[x][z + 1], H[x][z - 1]);
    if (H[x][z] > hi) H[x][z] = hi;
  }
  // Fruit trees in loose rows, leaving a clearing in the middle and room at the shore.
  const trees = [];
  for (let x = O.cx - O.r; x <= O.cx + O.r; x += 3)
    for (let z = O.cz - O.r; z <= O.cz + O.r; z += 3) {
      const tx = x + (Math.floor(z / 3) % 2 ? 1 : 0), tz = z;
      const md = Math.hypot((tx - O.cx) / (O.r * 0.9), (tz - O.cz) / (O.r * 1.1));
      if (md > 0.78 || Math.hypot(tx - O.cx, tz - O.cz) < 3) continue;
      if (!seaBefore.has(`${tx},${tz}`) || H[tx][tz] <= WL) continue;
      const hs = [H[tx + 1][tz], H[tx - 1][tz], H[tx][tz + 1], H[tx][tz - 1]];
      if (Math.max(...hs) - Math.min(...hs) > 1) continue;
      trees.push({ x: tx, z: tz, kind: hashN(tx, tz, 7) < 0.5 ? 'apple' : 'orange' });
    }
  world.orchard = { x: O.cx, z: O.cz, trees };
  world.places.orchard = { x: O.cx, z: O.cz, label: O.label, zone: 'orchard' };
  world.zones.orchard = { id: 'orchard', label: O.label, cx: O.cx, cz: O.cz, r: O.r };

  // Pearl Cove: a horseshoe of sand and low dunes off the south shore, open to the sea on the south side, with a
  // sheltered lagoon in the middle where the pearl beds are.
  const C = ZONE_DEFS.cove;
  const coveSea = new Set();
  for (let x = C.cx - C.r - 2; x <= C.cx + C.r + 2; x++)
    for (let z = C.cz - C.r - 2; z <= C.cz + C.r + 2; z++) if (sea(x, z)) coveSea.add(`${x},${z}`);
  for (let x = C.cx - C.r - 2; x <= C.cx + C.r + 2; x++)
    for (let z = C.cz - C.r - 2; z <= C.cz + C.r + 2; z++) {
      const d = Math.hypot(x - C.cx, z - C.cz);
      const mouth = z > C.cz && Math.abs(x - C.cx) < 3.2 + (z - C.cz) * 0.25; // the opening to the sea, south
      if (mouth || d < 4.6) continue;
      const n = noiseN(x, z, 4, 41);
      // Sand beaches around the lagoon and on the outer shore, low grassy dunes between.
      if (d < 6.4 || d > C.r - 1.4) raise(x, z, 1);
      else if (d < C.r + 0.8) raise(x, z, 2 + (n > 0.6 ? 1 : 0));
    }
  // Pearl beds: lagoon tiles next to the shore; divers stand on the shore beside one and face it.
  const beds = [];
  for (const k of coveSea) {
    const [x, z] = k.split(',').map(Number);
    if (H[x][z] >= WL || Math.hypot(x - C.cx, z - C.cz) > 4.6) continue;
    const shore = [[1, 0], [-1, 0], [0, 1], [0, -1]].map(([a, b]) => [x + a, z + b]).find(([a, b]) => H[a][b] >= WL && coveSea.has(`${a},${b}`));
    if (shore) beds.push({ x, z, sx: shore[0], sz: shore[1] });
  }
  // The Civic Quay: a low terrace raised from the sea south of Farm Valley, where month two's public buildings
  // go (the old town has no room left between its houses).
  const Q = { cx: 76, cz: 66, rx: 11, rz: 7 };
  for (let x = Q.cx - Q.rx - 2; x <= Q.cx + Q.rx + 2; x++)
    for (let z = Math.floor(Q.cz - Q.rz - 2); z <= Q.cz + Q.rz + 2; z++) {
      const md = Math.hypot((x - Q.cx) / Q.rx, (z - Q.cz) / Q.rz);
      if (md < 1) raise(x, z, 2);
      else if (md < 1.15) raise(x, z, 2 - (md > 1.08 ? 1 : 0));
    }
  // The islet, east of the quay across open water: reached only by the Bridge (if the council builds it), with
  // a second, smaller fruit grove.
  const I = { cx: 101, cz: 72, r: 6 };
  for (let x = I.cx - I.r - 2; x <= I.cx + I.r + 2; x++)
    for (let z = I.cz - I.r - 2; z <= I.cz + I.r + 2; z++) {
      const d = Math.hypot(x - I.cx, z - I.cz) / I.r;
      if (d < 1) raise(x, z, Math.max(2, Math.round((1 - d * d) * (1.6 + noiseN(x, z, 3, 53))) + 2));
      else if (d < 1.15) raise(x, z, 2 - (d > 1.08 ? 1 : 0));
    }
  const grove = [];
  for (const [dx, dz] of [[-3, -2], [0, -3], [3, -2], [-3, 1], [3, 1], [-1, 3], [2, 3]]) grove.push({ x: I.cx + dx, z: I.cz + dz, kind: hashN(dx, dz, 9) < 0.5 ? 'apple' : 'orange', islet: true });
  // The Bridge's deck: straight east from the quay's shore to the islet's, at the land's height plus one.
  let x0 = Q.cx; while (H[x0 + 1][I.cz] > WL) x0++;
  let x1 = I.cx; while (H[x1 - 1][I.cz] > WL) x1--;
  world.islet = { x: I.cx, z: I.cz, r: I.r, trees: grove, bridge: { x0: x0 + 1, x1: x1 - 1, z: I.cz, y: 2 } };

  // Sites for month two's public works: three on the Civic Quay, the Observatory on the west shore under West
  // Hill, and the Bridge from the quay's east shore to the islet.
  const site = (x, z, w = 1, d = 1) => ({ x, z, w, d, y: H[x][z] });
  world.sites.courthouse = site(74, 65);
  world.sites.exchange = site(83, 65);
  world.sites.customs = site(79, 71);
  world.sites.observatory = site(8, 40);
  world.sites.bridge = { x: x0, z: I.cz, w: 0, d: 0, y: H[x0][I.cz], deck: world.islet.bridge };
  world.zones.islet = { id: 'islet', label: 'The Islet', cx: I.cx, cz: I.cz, r: I.r };
  world.places.islet = { x: I.cx, z: I.cz - 2, label: 'The Islet', zone: 'islet' };
  world.places.quay = { x: Q.cx, z: Q.cz - 3, label: 'Civic Quay' };

  world.cove = { x: C.cx, z: C.cz, beds };
  world.places.cove = { x: C.cx, z: C.cz - 6, label: C.label, zone: 'cove' };
  world.zones.cove = { id: 'cove', label: C.label, cx: C.cx, cz: C.cz, r: C.r };
  return world;
}

// Size of the map after the coast expansion. The original island used 88x88; the map grows to the east and
// south only, so every existing coordinate keeps its meaning.
export const MAP_SIZE = 100;
export const MEADOW = { cx: 52, cz: 72, r: 10.5 };

// Grows the island by about a quarter: a wider coastline all round (where there's open sea, away from the
// pier and the North Beach harbor) plus a new South Meadow, each edged with a fresh sand beach. Only tiles
// that were sea or beach change. New trees and building plots for the new land are appended to the lists.
function expandCoast({ seed, heights: old, size: oldSize, pier, sites, rand, market, trees, plots, zoneOf }) {
  const size = MAP_SIZE;
  const noise = valueNoise(size, 6, rand);
  const heights = Array.from({ length: size }, (_, x) => Array.from({ length: size }, (_, z) => old[x]?.[z] ?? 0));
  const wasLand = (x, z) => (old[x]?.[z] ?? 0) > WATER_LEVEL;
  // Distance from each tile to the nearest original land tile (brute force over the coast only).
  const coast = [];
  for (let x = 0; x < oldSize; x++) for (let z = 0; z < oldSize; z++) {
    if (!wasLand(x, z)) continue;
    if ([[1, 0], [-1, 0], [0, 1], [0, -1]].some(([a, b]) => !wasLand(x + a, z + b))) coast.push([x, z]);
  }
  const pierTiles = pier.tiles;
  const end = pierTiles[pierTiles.length - 1];
  const keepSea = (x, z) =>
    pierTiles.some(([a, b]) => Math.hypot(a - x, b - z) < 5) ||
    Math.hypot(x - end[0], z - end[1]) < 9 ||
    (Math.abs(x - sites.harbor.x) < 7 && z < sites.harbor.z + 1);
  const edge = 3; // open water kept around the map's border
  const M = MEADOW;
  for (let x = edge; x < size - edge; x++)
    for (let z = edge; z < size - edge; z++) {
      if (wasLand(x, z) || keepSea(x, z)) continue;
      const n = noise(x, z);
      let d = 99;
      for (const [cx, cz] of coast) { const dd = Math.hypot(x - cx, z - cz); if (dd < d) d = dd; }
      const R = 2.0 + n * 2.2; // how far the new shore reaches here
      const md = Math.hypot((x - M.cx) / M.r, (z - M.cz) / (M.r * (z < M.cz ? 1.45 : 1))); // South Meadow, a low lobe joined to the main island
      let h = 0;
      if (d <= R - 1.2) h = 2 + (n > 0.62 && d < R - 2.6 ? 1 : 0);
      else if (d <= R + 0.6) h = 1;
      if (md < 1) h = Math.max(h, Math.round((1 - Math.pow(md, 2.2)) * (2.2 + n * 1.6)) + 1);
      else if (md < 1.12) h = Math.max(h, 1);
      heights[x][z] = Math.max(heights[x][z], h);
    }
  // Smooth single-tile spikes and holes on the new land so it walks well.
  for (let x = edge; x < size - edge; x++)
    for (let z = edge; z < size - edge; z++) {
      if (wasLand(x, z) || heights[x][z] <= WATER_LEVEL) continue;
      const ns = [heights[x + 1][z], heights[x - 1][z], heights[x][z + 1], heights[x][z - 1]];
      const hi = Math.max(...ns);
      if (heights[x][z] > hi) heights[x][z] = hi;
    }

  // New trees and plots on the new land only, so the original ones never move.
  const isNew = (x, z) => !wasLand(x, z) && heights[x][z] > WATER_LEVEL;
  for (let i = 0; i < 900 && trees.length < 44; i++) {
    const x = edge + Math.floor(rand() * (size - 2 * edge)), z = edge + Math.floor(rand() * (size - 2 * edge));
    if (!isNew(x, z) || Math.hypot(x - market.x, z - market.z) < 10) continue;
    if (Math.hypot(x - MEADOW.cx, z - MEADOW.cz) < MEADOW.r * 0.8) continue; // the meadow stays open ground for visitors
    if (trees.some((t) => Math.hypot(t.x - x, t.z - z) < 3.3)) continue;
    trees.push({ x, z, h: 3 + Math.floor(rand() * 2) });
  }
  const meadow = { x: M.cx, z: M.cz };
  const added = [];
  for (let x = edge + 1; x < size - edge - 1; x++)
    for (let z = edge + 1; z < size - edge - 1; z++) {
      const hs = [];
      let fresh = false;
      for (let dx = -1; dx <= 1; dx++) for (let dz = -1; dz <= 1; dz++) { hs.push(heights[x + dx][z + dz]); fresh ||= isNew(x + dx, z + dz); }
      const lo = Math.min(...hs), hi = Math.max(...hs);
      if (!fresh || lo <= WATER_LEVEL || hi - lo > 1) continue;
      if (Math.hypot(x - meadow.x, z - meadow.z) < 3) continue; // keep the meadow's heart open for visitors
      if (trees.some((t) => Math.hypot(t.x - x, t.z - z) < 2.6)) continue;
      if ([...plots, ...added].some((p) => Math.hypot(p.x - x, p.z - z) < 4.4)) continue;
      const zone = zoneOf(x, z);
      added.push({ x, z, y: hi, zone, d: 100 + Math.hypot(x - market.x, z - market.z) });
    }
  added.sort((a, b) => a.d - b.d);
  plots.push(...added);
  return { size, heights, meadow };
}

export function zoneAt(world, x, z) {
  for (const k of ['farm', 'west', 'north', 'orchard', 'cove', 'islet']) {
    const zd = world.zones[k];
    if (!zd) continue;
    if (Math.hypot(x - zd.cx, z - zd.cz) <= zd.r * 0.95) return k;
  }
  return 'harbor';
}

// The pier at the dock: a 3-wide deck running straight out (along x or z) in whichever direction from the
// dock reaches open water soonest, with a 5-wide landing at the far end. Shared by the server (agents stand
// on the deck) and the site (which draws it).
export function pierLayout(heights, waterLevel, d) {
  const H = (x, z) => heights[x]?.[z] ?? 99;
  const wet = (x, z) => H(x, z) <= waterLevel;
  let best = null;
  for (const [ax, az] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
    let first = 0;
    for (let i = 1; i <= 5 && !first; i++) if (wet(d.x + ax * i, d.z + az * i)) first = i;
    if (!first) continue;
    let run = 0;
    for (let i = first; i < first + 9; i++) if (wet(d.x + ax * i, d.z + az * i)) run++;
    if (!best || run > best.run || (run === best.run && first < best.first)) best = { ax, az, first, run };
  }
  if (!best) best = { ax: Math.sign(d.waterX - d.x) || -1, az: 0, first: 1, run: 0 };
  const { ax, az, first } = best;
  const len = first + 6;
  const top = H(d.x, d.z) + 1.08;
  const tiles = [];
  for (let i = 1; i <= len; i++) {
    const wide = i >= len - 1 ? 2 : 1;
    for (let j = -wide; j <= wide; j++) tiles.push([d.x + ax * i - az * j, d.z + az * i + ax * j]);
  }
  return { ax, az, first, len, top, tiles };
}

// The North Harbor's deck (the 'harbor' public project): boards from just off the beach out over the water,
// the same tiles the site draws. Agents walk on top of it once it's built.
export function harborDeck(b) {
  const tiles = [];
  for (let z = 1; z <= 7; z++) for (let x = -2; x <= 2; x++) if (Math.abs(x) < 2 || z % 2) tiles.push([b.x + x, b.z - z]);
  return { tiles, top: b.y + 1 };
}

const pierIndex = new WeakMap();
export function groundY(world, x, z) {
  const xi = Math.min(world.size - 1, Math.max(0, Math.round(x)));
  const zi = Math.min(world.size - 1, Math.max(0, Math.round(z)));
  const north = world.northPier;
  if (north?.set.has(`${xi},${zi}`)) return Math.max(north.top, Math.max(world.heights[xi][zi], world.waterLevel) + 1);
  const br = world.bridgeOpen && world.islet?.bridge;
  if (br && zi >= br.z - 1 && zi <= br.z + 1 && xi >= br.x0 && xi <= br.x1) return br.y + 1;
  const pier = world.places?.dock?.pier;
  if (pier) {
    if (!pierIndex.has(world)) pierIndex.set(world, new Set(pier.tiles.map(([a, b]) => `${a},${b}`)));
    if (pierIndex.get(world).has(`${xi},${zi}`)) return pier.top;
  }
  return Math.max(world.heights[xi][zi], world.waterLevel) + 1;
}
