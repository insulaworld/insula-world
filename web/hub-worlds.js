// The Insula hub: every world in one live 3D space. Built from the same voxel code as the renders.
// buildUniverse(scene, data) fills the scene and returns handles the page animates.
import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';

export async function buildUniverse(scene, DATA, LITE = false) {
let ROOT = scene;
const UNIVERSE = true;
// ---------- helpers ----------
let seed = 7;
const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
const C = (h) => new THREE.Color(h);
const vox = []; // [x,y,z,sx,sy,sz,color,emissive]
const put = (x, y, z, c, sx = 1, sy = 1, sz = 1, e = 0) => vox.push([x, y, z, sx, sy, sz, c, e]);
function flush(round = 0.12) {
  const groups = {};
  // Skip voxels buried on all six sides: nobody sees them, and they cost triangles.
  const key = (x, y, z) => x + ',' + y + ',' + z;
  const solid = new Set();
  for (const v of vox) if (v[3] === 1 && v[4] === 1 && v[5] === 1 && Number.isInteger(v[0]) && Number.isInteger(v[1]) && Number.isInteger(v[2])) solid.add(key(v[0], v[1], v[2]));
  const buried = (v) => solid.has(key(v[0], v[1], v[2])) && solid.has(key(v[0] + 1, v[1], v[2])) && solid.has(key(v[0] - 1, v[1], v[2])) && solid.has(key(v[0], v[1] + 1, v[2])) && solid.has(key(v[0], v[1] - 1, v[2])) && solid.has(key(v[0], v[1], v[2] + 1)) && solid.has(key(v[0], v[1], v[2] - 1));
  for (const v of vox) {
    if (buried(v)) continue; const k = v[7] ? 'e' + v[7] : 'n'; (groups[k] ||= []).push(v); }
  for (const [k, list] of Object.entries(groups)) {
    const geo = LITE ? new THREE.BoxGeometry(1, 1, 1) : new RoundedBoxGeometry(1, 1, 1, 1, round);
    const emis = k !== 'n';
    const mat = new THREE.MeshStandardMaterial({ roughness: 0.78, metalness: 0.02, emissive: emis ? 0xffffff : 0x000000, emissiveIntensity: emis ? +k.slice(1) : 0 });
    const m = new THREE.InstancedMesh(geo, mat, list.length);
    const M = new THREE.Matrix4(), q = new THREE.Quaternion(), p = new THREE.Vector3(), s = new THREE.Vector3();
    list.forEach((v, i) => {
      m.setMatrixAt(i, M.compose(p.set(v[0], v[1], v[2]), q, s.set(v[3], v[4], v[5])));
      const col = C(v[6]);
      m.setColorAt(i, col);
    });
    if (emis) mat.emissive = new THREE.Color(1, 1, 1), mat.emissiveMap = null;
    m.castShadow = !emis; m.receiveShadow = true;
    if (emis) { mat.emissive.set(0xffffff); mat.emissiveIntensity = +k.slice(1); mat.vertexColors = false; m.material.onBeforeCompile = (sh) => { sh.fragmentShader = sh.fragmentShader.replace('vec3 totalEmissiveRadiance = emissive;', 'vec3 totalEmissiveRadiance = emissive * vColor;'); }; }
    ROOT.add(m);
  }
  vox.length = 0;
}
function lights(o = {}) { if (UNIVERSE) return; return lights0(o); }
function lights0({ key = 0xfff1dc, keyI = 2.6, keyPos = [60, 90, 40], hemiSky = 0xbfd9ff, hemiGround = 0x3a2a1a, hemiI = 0.9, rim = 0x9fc6ff, rimI = 0.8, box = 80 } = {}) {
  ROOT.add(new THREE.HemisphereLight(hemiSky, hemiGround, hemiI));
  const d = new THREE.DirectionalLight(key, keyI);
  d.position.set(...keyPos); d.castShadow = true;
  d.shadow.mapSize.set(2048, 2048);
  Object.assign(d.shadow.camera, { left: -box, right: box, top: box, bottom: -box, near: 1, far: 400 });
  d.shadow.bias = -0.0004; d.shadow.normalBias = 0.04;
  ROOT.add(d);
  const r = new THREE.DirectionalLight(rim, rimI); r.position.set(-keyPos[0], keyPos[1] * 0.4, -keyPos[2] * 1.6); ROOT.add(r);
}
function view(dist, elev, az, target, fov = 24) {
  if (UNIVERSE) return;
  camera.fov = fov; camera.updateProjectionMatrix();
  const e = elev * Math.PI / 180, a = az * Math.PI / 180;
  camera.position.set(target[0] + dist * Math.cos(e) * Math.sin(a), target[1] + dist * Math.sin(e), target[2] + dist * Math.cos(e) * Math.cos(a));
  camera.lookAt(...target);
}
const lerpC = (a, b, t) => C(a).lerp(C(b), t).getHex();
// A floating rocky underside: shrinking voxel rings below a disc of radius R.
function underside(cx, cz, R, top, depth, cols = [0x5b4a3c, 0x4a3b30, 0x3a2f27, 0x2b2320]) {
  for (let k = 0; k < depth; k++) {
    const r = R * Math.pow(1 - k / depth, 1.35) + 1.2;
    for (let x = -Math.ceil(r); x <= r; x++) for (let z = -Math.ceil(r); z <= r; z++) {
      const d = Math.hypot(x, z) + rnd() * 1.6;
      if (d > r) continue;
      if (d < r - 2.4 && k > 0 && k < depth - 1) continue; // hollow inside, nobody sees it
      put(cx + x, top - k, cz + z, cols[Math.min(cols.length - 1, Math.floor(k / depth * cols.length + rnd() * 0.8))]);
    }
  }
}
function water(cx, cz, R, y0, y1, color = 0x3fa9d6, opacity = 0.42) {
  const g = new THREE.CylinderGeometry(R, R, y1 - y0, 96, 1, true);
  const m = new THREE.Mesh(g, new THREE.MeshPhysicalMaterial({ color, transparent: true, opacity, roughness: 0.08, metalness: 0, side: THREE.DoubleSide, depthWrite: false }));
  m.position.set(cx, (y0 + y1) / 2, cz); ROOT.add(m);
  const top = new THREE.Mesh(new THREE.CircleGeometry(R, 96), new THREE.MeshPhysicalMaterial({ color: 0x4fb8e6, transparent: true, opacity: 0.32, roughness: 0.05, clearcoat: 1, depthWrite: false }));
  top.rotation.x = -Math.PI / 2; top.position.set(cx, y1, cz); ROOT.add(top);
  const rimRing = new THREE.Mesh(new THREE.TorusGeometry(R, 0.12, 8, 128), new THREE.MeshBasicMaterial({ color: 0xcff4ff, transparent: true, opacity: 0.6 }));
  rimRing.rotation.x = Math.PI / 2; rimRing.position.set(cx, y1, cz); ROOT.add(rimRing);
}
function tree(x, y, z, kind) {
  put(x, y + 0.5, z, 0x6b4423, 0.45, 1, 0.45);
  put(x, y + 1.5, z, 0x5a3a1e, 0.45, 1, 0.45);
  const g = kind ? 0x4f8f3a : [0x2f6b35, 0x3d7d3a, 0x2a5e30][Math.floor(rnd() * 3)];
  put(x, y + 2.6, z, g, 2.4, 1.4, 2.4);
  put(x, y + 3.6, z, lerpC(g, 0x9fdc6b, 0.2), 1.6, 0.9, 1.6);
  if (kind) for (const [dx, dz] of [[0.9, 0.3], [-0.7, 0.8], [0.2, -1]]) put(x + dx, y + 2.4, z + dz, kind === 'apple' ? 0xd8382f : 0xf29a1f, 0.4, 0.4, 0.4);
}

async function island() {
  const W = DATA.world, B = DATA.buildings;
  const H = W.h, N = W.size, wl = W.wl;
  // land bounds -> centre
  let x0 = N, x1 = 0, z0 = N, z1 = 0;
  for (let x = 0; x < N; x++) for (let z = 0; z < N; z++) if (H[x][z] > wl) { x0 = Math.min(x0, x); x1 = Math.max(x1, x); z0 = Math.min(z0, z); z1 = Math.max(z1, z); }
  const cx = Math.round((x0 + x1) / 2), cz = Math.round((z0 + z1) / 2);
  let R = 0;
  for (let x = 0; x < N; x++) for (let z = 0; z < N; z++) if (H[x][z] > wl) R = Math.max(R, Math.hypot(x - cx, z - cz));
  R = Math.ceil(R + 2);
  const floor = -5;
  const fieldIn = (x, z) => x >= W.fields.x && x < W.fields.x + W.fields.w && z >= W.fields.z && z < W.fields.z + W.fields.d;
  const ore = new Set([...W.ores, ...W.ores2].map((o) => o.x + ',' + o.z));
  for (let x = 0; x < N; x++) for (let z = 0; z < N; z++) {
    if (Math.hypot(x - cx, z - cz) > R) continue;
    const h = H[x][z];
    const n2 = (Math.sin(x * 1.7 + z * 0.3) + Math.cos(z * 1.3 - x * 0.7)) * 0.04;
    if (h <= wl) {
      // sea floor, deeper away from the shore
      const d = Math.max(0, Math.min(1, (Math.hypot(x - cx, z - cz) - R * 0.55) / (R * 0.45)));
      const top = Math.round(wl - 1 - d * 4);
      for (let y = floor; y <= top; y++) put(x, y, z, y === top ? lerpC(0xd9c48f, 0x6f8f86, d) : 0x8a7350);
      continue;
    }
    const top = h;
    let topC = h <= wl + 1 ? 0xe6d199 : h >= 8 ? 0x8d8c86 : lerpC(0x6fb24a, 0x4f9440, (h - 2) / 6);
    if (fieldIn(x, z)) topC = (x + z) % 2 ? 0xe3c454 : 0xcfae3c;
    if (ore.has(x + ',' + z)) topC = 0x6c6f78;
    for (let y = floor; y <= top; y++) {
      const c = y === top ? topC : y >= top - 1 ? (h <= wl + 1 ? 0xd8c28a : 0x8a6a45) : y > 0 ? 0x7a5c3d : 0x6a5040;
      put(x, y, z, lerpC(c, 0xffffff, n2 > 0 ? n2 : 0));
    }
    if (fieldIn(x, z)) put(x, top + 0.75, z, 0xf2d56a, 0.7, 0.5, 0.7);
  }
  underside(cx, cz, R + 0.5, floor - 1, 16);
  water(cx, cz, R + 0.6, floor - 0.5, wl + 0.85, 0x1f86c2, 0.28);
  for (const t of W.trees) tree(t.x, H[t.x][t.z] + 0.5, t.z);
  for (const t of W.orchard.trees) tree(t.x, H[t.x][t.z] + 0.5, t.z, t.kind);
  for (const t of W.islet.trees) tree(t.x, H[t.x][t.z] + 0.5, t.z, t.kind);
  // buildings (live, from the island)
  for (const [bx, bz, by, lvl, type, owner] of B.b) {
    const y0 = H[bx]?.[bz] ?? by;
    const roof = B.colors[owner] ? lerpC(B.colors[owner], 0x000000, 0.12) : 0xc0583b;
    if (type === 'h' || type === 'w') {
      const stone = type === 'w';
      const walls = stone ? [0x8e939a, 0x767b83] : [0xc9955a, 0xb5824a];
      const fl = lvl * 2;
      for (let y = 0; y < fl; y++) for (let x = -1; x <= 1; x++) for (let z = -1; z <= 1; z++) {
        if (Math.abs(x) < 1 && Math.abs(z) < 1) continue;
        const win = y % 2 === 1 && (x === 0 || z === 0);
        put(bx + x, y0 + 1 + y, bz + z, win ? 0xffd27a : walls[(x + z + y) & 1], 1, 1, 1, win ? 1.6 : 0);
      }
      for (let x = -1; x <= 1; x++) for (let z = -1; z <= 1; z++) put(bx + x, y0 + 1 + fl, bz + z, stone ? 0x5f646c : roof);
      put(bx, y0 + 2 + fl, bz, stone ? 0x5f646c : roof);
      if (stone) { put(bx + 1, y0 + 2 + fl, bz - 1, 0x4e5259); put(bx + 1, y0 + 3 + fl, bz - 1, 0x4e5259); }
      continue;
    }
    const big = { townhall: [2, 7, 0xd9d3c7, 0x3d6fb5], markethall: [2, 4, 0xe7ddc9, 0xc0453a], granary: [1, 5, 0xd8b36a, 0x8b5a2b], harbor: [1, 3, 0x8b6a45, 0x5b4632], monument: [0, 6, 0xe8c547, 0xe8c547], customs: [1, 5, 0xcfc6b6, 0x2f8f6b], lighthouse: [0, 12, 0xf2f0ea, 0xd23b32] }[type] || [1, 4, 0xd0c8b8, 0x777777];
    const [r, hgt, wall, top] = big;
    for (let y = 0; y < hgt; y++) for (let x = -r; x <= r; x++) for (let z = -r; z <= r; z++) {
      const c = type === 'lighthouse' ? (Math.floor(y / 2) % 2 ? 0xd23b32 : 0xf2f0ea) : (y % 2 && (x === 0 || z === 0) && r > 0 ? 0xffd27a : wall);
      put(bx + x, y0 + 1 + y, bz + z, c, 1, 1, 1, c === 0xffd27a ? 1.4 : 0);
    }
    for (let x = -r - (r ? 1 : 0); x <= r + (r ? 1 : 0); x++) for (let z = -r - (r ? 1 : 0); z <= r + (r ? 1 : 0); z++) put(bx + x, y0 + 1 + hgt, bz + z, top);
    if (type === 'lighthouse') put(bx, y0 + 2 + hgt, bz, 0xfff3b0, 1, 1, 1, 3);
    if (type === 'townhall') { put(bx, y0 + 2 + hgt, bz, top); put(bx, y0 + 3 + hgt, bz, 0xe8c547, 0.6, 0.6, 0.6); }
  }
  // the pier and the Lift's head-frame at its end
  const d = W.places.dock;
  for (const [px, pz] of d.pier?.tiles || []) put(px, wl + 1.1, pz, 0x9b7148, 1, 0.3, 1);
  const end = (d.pier?.tiles || []).at(-1);
  if (end) { for (const [ox, oz] of [[-0.8, -0.8], [0.8, -0.8], [-0.8, 0.8], [0.8, 0.8]]) put(end[0] + ox, wl + 2.5, end[1] + oz, 0x8a96a3, 0.25, 3.2, 0.25); put(end[0], wl + 4.2, end[1], 0x2c3440, 2.1, 0.3, 2.1); put(end[0], wl + 4.7, end[1], 0xc4f4ff, 0.6, 0.6, 0.6, 2.5); }
  // market stalls
  const mk = W.places.market;
  [[0xc0453a, -3, -2], [0x3d6fb5, 3, -2], [0xe8c547, -3, 3], [0x2f8f6b, 3, 3]].forEach(([c, dx, dz]) => { const y = H[mk.x + dx][mk.z + dz]; put(mk.x + dx, y + 1, mk.z + dz, 0x8b6a45, 1.6, 1, 1.2); put(mk.x + dx, y + 2.1, mk.z + dz, c, 2, 0.3, 1.6); });
  flush(0.14);
  lights({ keyPos: [70, 110, 50], box: R + 12 });
  view(R * 5.3, 36, 38, [cx, -3, cz]);
}

function seabed(x, z, P) {
  let y = Math.sin(x * 0.21) * 0.7 + Math.cos(z * 0.17) * 0.6 + Math.sin((x + z) * 0.09) * 0.9;
  const t = Math.hypot(x - P.trench[0], z - P.trench[1]); y -= 5 * Math.exp(-(t * t) / 60);
  const r = Math.hypot(x - P.reef[0], z - P.reef[1]); y += 3.2 * Math.exp(-(r * r) / 40);
  return Math.round(y);
}
function deep() {
  const P = { lift: [0, 0], kelp: [-10, -13], reef: [-7, 14], trench: [-19, 1] };
  const cx = -8, cz = 0, R = 26;
  for (let x = -R; x <= R; x++) for (let z = -R; z <= R; z++) {
    if (Math.hypot(x, z) > R) continue;
    const X = cx + x, Z = cz + z, top = seabed(X, Z, P);
    const dark = Math.max(0, Math.min(1, -top / 5));
    for (let y = -8; y <= top; y++) put(X, y, Z, y === top ? lerpC(lerpC(0xc8b27e, 0x5f7a72, Math.hypot(x, z) / R), 0x1d2a33, dark) : 0x4d4036);
  }
  underside(cx, cz, R + 0.5, -9, 14, [0x4a3d35, 0x3a302a, 0x2b2420]);
  // kelp
  const stalk = (x, z, n) => { const b = seabed(x, z, P); for (let j = 0; j < n; j++) { const sw = Math.sin(j * 0.5 + x) * 0.25 * j / n; put(x + sw, b + 1 + j * 0.95, z, lerpC(0x24562c, 0x5fb86a, j / n), 0.36, 0.95, 0.18, j === n - 1 && rnd() < 0.4 ? 1.2 : 0); } };
  for (let i = 0; i < 70; i++) { const a = rnd() * 6.28, r = Math.sqrt(rnd()) * 8; stalk(P.kelp[0] + Math.round(Math.cos(a) * r), P.kelp[1] + Math.round(Math.sin(a) * r), 7 + Math.floor(rnd() * 9)); }
  for (let i = 0; i < 14; i++) { const a = rnd() * 6.28, r = Math.sqrt(rnd()) * 5; stalk(P.trench[0] + Math.round(Math.cos(a) * r), P.trench[1] + Math.round(Math.sin(a) * r), 6 + Math.floor(rnd() * 6)); }
  // coral
  const hues = [0xff5d8f, 0xff9f43, 0xa66bff, 0x4fd1ff, 0xffd166];
  for (let i = 0; i < 60; i++) { const a = rnd() * 6.28, r = Math.sqrt(rnd()) * 8; const x = P.reef[0] + Math.cos(a) * r, z = P.reef[1] + Math.sin(a) * r, b = seabed(Math.round(x), Math.round(z), P); const c = hues[i % 5]; const n = 2 + Math.floor(rnd() * 4); for (let j = 0; j < n; j++) put(x + (rnd() - 0.5) * 0.6, b + 0.9 + j * 0.6, z + (rnd() - 0.5) * 0.6, c, 0.7 - j * 0.08, 0.6, 0.7 - j * 0.08, 0.25); }
  // vents
  for (let i = 0; i < 4; i++) { const x = P.trench[0] + (i - 1.5) * 2.4, z = P.trench[1] + Math.sin(i * 2) * 2; put(x, seabed(Math.round(x), Math.round(z), P) + 0.6, z, 0xff7a2a, 0.8, 0.3, 0.8, 3); const l = new THREE.PointLight(0xff8a3a, 30, 12, 1.6); l.position.set(x, seabed(Math.round(x), Math.round(z), P) + 1.5, z); ROOT.add(l); }
  // the Lift, rising out of the water
  const lb = seabed(0, 0, P);
  for (const [ox, oz] of [[-0.8, -0.8], [0.8, -0.8], [-0.8, 0.8], [0.8, 0.8]]) put(ox, lb + 9, oz, 0x8a96a3, 0.22, 18, 0.22);
  for (let y = lb + 2; y < lb + 18; y += 3) put(0, y, 0, 0x8a96a3, 1.8, 0.1, 1.8);
  put(0, lb + 18, 0, 0x2c3440, 2.2, 0.3, 2.2); put(0, lb + 18.6, 0, 0xc4f4ff, 0.6, 0.6, 0.6, 2.5);
  put(0, lb + 6, 0, 0xd9a441, 1.5, 0.15, 1.5); put(0, lb + 8.2, 0, 0xd9a441, 1.5, 0.12, 1.5);
  // sea agents
  const oct = (x, y, z) => { put(x, y + 1.4, z, 0xc8557a, 1.1, 1.2, 1.1); put(x - 0.25, y + 1.3, z + 0.56, 0xffffff, 0.22, 0.22, 0.05); put(x + 0.25, y + 1.3, z + 0.56, 0xffffff, 0.22, 0.22, 0.05); for (let i = 0; i < 8; i++) { const a = i / 8 * 6.28; put(x + Math.sin(a) * 0.55, y + 0.5, z + Math.cos(a) * 0.55, 0x9c3e5e, 0.22, 0.8, 0.22); } };
  const angler = (x, y, z) => { put(x, y + 1, z, 0x3e4a63, 1.3, 1.1, 1.4); for (let i = 0; i < 4; i++) put(x - 0.36 + i * 0.24, y + 0.7, z + 0.72, 0xf4f0e0, 0.1, 0.18, 0.05); put(x, y + 1.9, z + 0.5, 0x2a3346, 0.1, 0.8, 0.1); put(x, y + 2.35, z + 0.85, 0xffe27a, 0.35, 0.35, 0.35, 4); const l = new THREE.PointLight(0xffe27a, 25, 9, 1.5); l.position.set(x, y + 2.4, z + 0.9); ROOT.add(l); };
  const manta = (x, y, z) => { put(x, y, z, 0x2f6e8e, 1.2, 0.35, 1.6); put(x - 1.3, y + 0.15, z - 0.1, 0x2f6e8e, 1.6, 0.2, 1.1); put(x + 1.3, y + 0.15, z - 0.1, 0x2f6e8e, 1.6, 0.2, 1.1); put(x, y, z - 1.6, 0x1f4a60, 0.12, 0.12, 1.8); };
  oct(P.reef[0] + 3, seabed(P.reef[0] + 3, P.reef[1] - 3, P), P.reef[1] - 3);
  angler(-6, seabed(-6, -3, P) + 0.4, -3);
  manta(-3, lb + 6.4, 4);
  // fish
  for (let i = 0; i < 26; i++) { const a = i / 26 * 6.28; put(P.kelp[0] + Math.cos(a) * 6, 8 + Math.sin(a * 3) * 0.6, P.kelp[1] + Math.sin(a) * 6, 0xe8f4ff, 0.18, 0.14, 0.4, 0.4); }
  flush(0.1);
  water(cx, cz, R + 0.6, -8.5, 13, 0x1f7fb0, 0.3);
  // light shafts
  for (let i = 0; i < 6; i++) { const m = new THREE.Mesh(new THREE.CylinderGeometry(0.8, 2.6, 22, 12, 1, true), new THREE.MeshBasicMaterial({ color: 0x9fdcff, transparent: true, opacity: 0.07, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide })); m.position.set(cx + (rnd() - 0.5) * 30, 2, cz + (rnd() - 0.5) * 30); ROOT.add(m); }
  lights({ key: 0xcfefff, keyI: 2.0, keyPos: [30, 90, 30], hemiSky: 0x6fc4ff, hemiGround: 0x0b2a3a, hemiI: 1.0, rim: 0x7fe0ff, rimI: 1.0, box: 40 });
  view(R * 6.4, 30, 40, [cx, 0, cz]);
}

function shipyard() {
  // central spindle
  for (let y = -10; y <= 10; y++) { const r = y > 7 || y < -7 ? 1 : 2; for (let x = -r; x <= r; x++) for (let z = -r; z <= r; z++) { const edge = Math.abs(x) === r || Math.abs(z) === r; const win = edge && y % 3 === 0 && (x === 0 || z === 0); put(x, y, z, win ? 0xcff6ff : (x + z + y) & 1 ? 0xd7dde4 : 0xbfc7d0, 1, 1, 1, win ? 2.2 : 0); } }
  put(0, 12, 0, 0x8a96a3, 0.3, 4, 0.3); put(0, 14.5, 0, 0x99ff00, 0.6, 0.6, 0.6, 1.6);
  // ring of modules
  const R = 15;
  for (let i = 0; i < 72; i++) { const a = i / 72 * 6.28; const x = Math.cos(a) * R, z = Math.sin(a) * R; put(x, 0, z, i % 6 === 0 ? 0x2c3440 : 0xe3e8ee, 2.1, 2.1, 2.1); if (i % 3 === 0) put(x * 1.07, 0.5, z * 1.07, 0xcff6ff, 0.5, 0.5, 0.5, 2); }
  // spokes
  for (const a of [0, 1.57, 3.14, 4.71]) for (let r = 3; r < R - 1; r++) put(Math.cos(a) * r, 0, Math.sin(a) * r, 0x9aa5b1, 0.7, 0.7, 0.7);
  // solar wings
  for (const s of [-1, 1]) for (let i = 0; i < 6; i++) for (let j = 0; j < 3; j++) put(s * (4 + i * 1.9), 8, -2 + j * 1.9, 0x1d3a6e, 1.8, 0.15, 1.8, 0.15);
  for (const s of [-1, 1]) put(s * 8.8, 8, 0, 0x8a96a3, 10, 0.2, 0.2);
  // two docking gantries with agents being built
  const bot = (x, y, z, c) => { put(x, y, z, c, 1.2, 1.4, 1.2); put(x, y + 1.1, z, 0xe8edf2, 1.1, 0.9, 1.0); put(x, y + 1.15, z + 0.52, 0x99ff00, 0.8, 0.25, 0.08, 1.5); put(x, y + 1.85, z, 0x8a96a3, 0.1, 0.5, 0.1); };
  for (const [a, c] of [[0.6, 0xe8742a], [2.4, 0x6e9f5c], [4.1, 0x3d6fb5]]) {
    const x = Math.cos(a) * (R + 4), z = Math.sin(a) * (R + 4);
    for (let k = -2; k <= 3; k++) put(x - Math.cos(a) * 1.6, k, z - Math.sin(a) * 1.6, 0x5f6a78, 0.3, 1, 0.3);
    put(x, -1.2, z, 0x2c3440, 3, 0.3, 3);
    bot(x, -0.2, z, c);
    put(x, 2.6, z, 0xcff6ff, 2.6, 0.12, 2.6, 0.6);
  }
  // pods leaving for the worlds, with engine trails
  for (const [x, y, z] of [[22, 6, 14], [26, 10, -4]]) { put(x, y, z, 0xe8edf2, 1.6, 1.2, 1.2); put(x + 0.2, y + 0.1, z + 0.62, 0x99ff00, 0.9, 0.3, 0.06, 1.5); for (let t = 1; t < 9; t++) put(x - t * 1.1, y - t * 0.35, z - t * 0.55, 0x99ff00, 0.5 - t * 0.04, 0.5 - t * 0.04, 0.5 - t * 0.04, 1.6 - t * 0.15); }
  flush(0.12);
  const l = new THREE.PointLight(0xccff00, 60, 30, 1.6); l.position.set(0, 14, 0); ROOT.add(l);
  lights({ key: 0xffffff, keyI: 2.4, keyPos: [50, 70, 60], hemiSky: 0xbcd0ff, hemiGround: 0x1a1430, hemiI: 0.7, rim: 0xb59cff, rimI: 1.4, box: 40 });
  view(128, 24, 30, [1, 1, 0]);
}

function planet() {
  const R = 15;
  const noise = (x, y, z) => Math.sin(x * 0.35 + y * 0.2) + Math.cos(z * 0.31 - x * 0.17) + Math.sin(y * 0.4 + z * 0.23) * 0.8;
  const pads = [[0.3, 0.9, 0.3], [-0.6, 0.7, 0.4], [0.75, 0.55, -0.3], [-0.2, 0.75, -0.62]].map((v) => new THREE.Vector3(...v).normalize());
  for (let x = -R; x <= R; x++) for (let y = -R; y <= R; y++) for (let z = -R; z <= R; z++) {
    const d = Math.hypot(x, y, z);
    if (d > R + 0.5 || d < R - 1.3) continue;
    const n = noise(x, y, z);
    let c = n > 1.2 ? 0x7a2f1d : n > 0.3 ? 0xd9733a : n > -0.6 ? 0xe8a15e : 0xf2c98f;
    if (Math.abs(y) > R - 3) c = 0xf6e7d0;
    const v = new THREE.Vector3(x, y, z).normalize();
    if (pads.some((p) => p.angleTo(v) < 0.12)) c = 0x2a2f36;
    put(x, y, z, c);
  }
  // launch pads, and tokens lifting off from them
  pads.forEach((p, i) => {
    const s = p.clone().multiplyScalar(R + 0.7);
    put(s.x, s.y, s.z, 0x99ff00, 1.2, 1.2, 1.2, 1.4);
    if (i < 3) { const r = p.clone().multiplyScalar(R + 4 + i * 3); put(r.x, r.y, r.z, 0xf2f0ea, 0.9, 0.9, 0.9); put(r.x, r.y, r.z, 0xffb36b, 1.0, 1.0, 1.0, 0); for (let t = 1; t < 7; t++) { const q = p.clone().multiplyScalar(R + 4 + i * 3 - t * 0.9); put(q.x, q.y, q.z, t < 3 ? 0xffd27a : 0xff6a1a, 0.7 - t * 0.07, 0.7 - t * 0.07, 0.7 - t * 0.07, 1.8 - t * 0.2); } }
  });
  // ring
  for (let i = 0; i < 260; i++) { const a = rnd() * 6.28, r = R + 6 + rnd() * 7; put(Math.cos(a) * r, (rnd() - 0.5) * 0.6, Math.sin(a) * r, [0xf2c98f, 0xe8a15e, 0xd9733a, 0xf6e7d0][i % 4], 0.5 + rnd() * 0.6, 0.4, 0.5 + rnd() * 0.6); }
  flush(0.1);
  ROOT.children.filter((o) => o.isInstancedMesh).forEach((m) => { m.rotation.z = 0.32; m.rotation.x = 0.18; });
  const atm = new THREE.Mesh(new THREE.SphereGeometry(R + 1.6, 64, 32), new THREE.MeshBasicMaterial({ color: 0xffb36b, transparent: true, opacity: 0.08, side: THREE.BackSide, blending: THREE.AdditiveBlending, depthWrite: false }));
  ROOT.add(atm);
  lights({ key: 0xfff0dc, keyI: 3.4, keyPos: [-70, 45, 30], hemiSky: 0x6a4a3a, hemiGround: 0x0a0505, hemiI: 0.35, rim: 0xff9a5a, rimI: 2.2, box: 40 });
  view(150, 14, 20, [0, 0, 0]);
}


// ---------- the universe: every world in one space ----------
function noiseTex(size, hue, seed0, power = 1.6) {
  const c = document.createElement('canvas'); c.width = c.height = size;
  const g = c.getContext('2d'); const img = g.createImageData(size, size);
  let sd = seed0; const R = () => ((sd = (sd * 16807) % 2147483647) / 2147483647);
  const grid = (n) => { const a = []; for (let i = 0; i < (n + 1) * (n + 1); i++) a.push(R()); return a; };
  const oct = [4, 8, 16, 32, 64].map((n) => ({ n, g: grid(n) }));
  const sm = (t) => t * t * (3 - 2 * t);
  const val = (o, x, y) => { const n = o.n, gx = x * n, gy = y * n, i = Math.floor(gx), j = Math.floor(gy), fx = sm(gx - i), fy = sm(gy - j), G = (a, b) => o.g[(b % (n + 1)) * (n + 1) + (a % (n + 1))]; return (G(i, j) * (1 - fx) + G(i + 1, j) * fx) * (1 - fy) + (G(i, j + 1) * (1 - fx) + G(i + 1, j + 1) * fx) * fy; };
  const col = new THREE.Color(hue);
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
    let v = 0, amp = 0.55; for (const o of oct) { v += val(o, x / size, y / size) * amp; amp *= 0.5; }
    const d = Math.hypot(x / size - 0.5, y / size - 0.5) * 2; const fall = Math.max(0, 1 - d * d);
    const k = Math.pow(Math.max(0, v - 0.35) * 1.9, power) * fall;
    const i4 = (y * size + x) * 4; img.data[i4] = col.r * 255; img.data[i4 + 1] = col.g * 255; img.data[i4 + 2] = col.b * 255; img.data[i4 + 3] = Math.min(255, k * 255);
  }
  g.putImageData(img, 0, 0);
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; return t;
}
function glowTex(inner = 1) {
  const c = document.createElement('canvas'); c.width = c.height = 256; const g = c.getContext('2d');
  const gr = g.createRadialGradient(128, 128, 0, 128, 128, 128);
  gr.addColorStop(0, `rgba(255,255,255,${inner})`); gr.addColorStop(0.25, 'rgba(255,255,255,0.35)'); gr.addColorStop(0.6, 'rgba(255,255,255,0.08)'); gr.addColorStop(1, 'rgba(255,255,255,0)');
  g.fillStyle = gr; g.fillRect(0, 0, 256, 256); const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; return t;
}
async function place(fn, pos, scale, rotY = 0, tilt = 0) {
  const inner = new THREE.Group(); ROOT = inner; seed = 7; await fn(); ROOT = scene;
  const box = new THREE.Box3().setFromObject(inner); const c = box.getCenter(new THREE.Vector3());
  inner.position.set(-c.x, -c.y, -c.z);
  const outer = new THREE.Group(); outer.add(inner); outer.position.set(...pos); outer.scale.setScalar(scale); outer.rotation.set(tilt, rotY, 0);
  scene.add(outer);
  outer.traverse((o) => { if (o.isInstancedMesh) { o.castShadow = true; o.receiveShadow = true; } });
  return { outer, size: box.getSize(new THREE.Vector3()).length() * scale };
}
async function universe() {
  scene.background = new THREE.Color(0x02040a);
  // stars
  const N = 4000, pos = new Float32Array(N * 3), colr = new Float32Array(N * 3);
  for (let i = 0; i < N; i++) {
    const u = rnd() * 2 - 1, th = rnd() * 6.283, r = 900 + rnd() * 300, q = Math.sqrt(1 - u * u);
    pos.set([Math.cos(th) * q * r, u * r * 0.7, Math.sin(th) * q * r - 200], i * 3);
    const c = new THREE.Color([0xffffff, 0xcfe3ff, 0xfff1d6, 0xbfd6ff][i % 4]).multiplyScalar(0.4 + rnd() * 0.8);
    colr.set([c.r, c.g, c.b], i * 3);
  }
  const sg = new THREE.BufferGeometry(); sg.setAttribute('position', new THREE.BufferAttribute(pos, 3)); sg.setAttribute('color', new THREE.BufferAttribute(colr, 3));
  scene.add(new THREE.Points(sg, new THREE.PointsMaterial({ size: 1.5, vertexColors: true, sizeAttenuation: false, transparent: true, opacity: 0.9, depthWrite: false })));
  const gt = glowTex(1);
  for (let i = 0; i < 26; i++) { const sp = new THREE.Sprite(new THREE.SpriteMaterial({ map: gt, color: [0xbfd6ff, 0xffffff, 0xffe2b0][i % 3], transparent: true, depthWrite: false, blending: THREE.AdditiveBlending })); const s = 6 + rnd() * 10; sp.scale.set(s, s, 1); sp.position.set((rnd() - 0.5) * 1500, (rnd() - 0.5) * 800, -600 - rnd() * 200); scene.add(sp); }
  // nebula clouds, far behind, colour-matched to the worlds in front of them
  const neb = [[0x2a3f9e, -260, 120, 900, 11], [0x5b2a8f, 260, 200, 800, 23], [0x0f6f7f, -320, -180, 700, 37], [0xb2532a, 380, -120, 650, 51], [0x1b2a6e, 0, 40, 1200, 67], [0x7a3a9a, -40, -260, 600, 83]];
  for (const [h, x, y, sz, sd] of neb) {
    const m = new THREE.Mesh(new THREE.PlaneGeometry(sz, sz), new THREE.MeshBasicMaterial({ map: noiseTex(256, h, sd), transparent: true, opacity: 0.5, depthWrite: false, blending: THREE.AdditiveBlending }));
    m.position.set(x, y, -520); scene.add(m);
  }
  // the worlds
  const W = [];
  W.push(await place(island, [-104, 10, 14], 1.15, 0.35, 0.05));
  W.push(await place(deep, [-36, -66, 44], 0.9, 0.5, 0.02));
  W.push(await place(shipyard, [92, 58, -60], 1.6, -0.4, 0.12));
  W.push(await place(planet, [116, -30, 10], 1.5, 0.2, 0));
  window.__worldGroups = W.map((w) => w.outer);
  // halos behind each world
  const halo = [[0x5fd3a0, 0.32], [0x3fb0ff, 0.38], [0x9b7bff, 0.35], [0xff8a3a, 0.38]];
  W.forEach((w, i) => { const sp = new THREE.Sprite(new THREE.SpriteMaterial({ map: glowTex(0.9), color: halo[i][0], transparent: true, opacity: halo[i][1], depthWrite: false, blending: THREE.AdditiveBlending })); const s = w.size * 1.25; sp.scale.set(s, s, 1); sp.position.copy(w.outer.position).add(new THREE.Vector3(0, 0, -60)); scene.add(sp); });
  // the Lift: a beam from the island down to the Deep
  const a = W[0].outer.position.clone().add(new THREE.Vector3(18, -20, 10)), b = W[1].outer.position.clone().add(new THREE.Vector3(6, 18, 0));
  for (let t = 0; t <= 1; t += 0.03) { const p = a.clone().lerp(b, t); const m = new THREE.Mesh(new THREE.SphereGeometry(0.45, 8, 6), new THREE.MeshBasicMaterial({ color: 0x9fe8ff })); m.position.copy(p); scene.add(m); }
  // the core: INSULA at the centre
  const core = new THREE.Group();
  const face = (cols, k) => { for (let x = 0; x < 4; x++) for (let y = 0; y < 4; y++) for (let z = 0; z < 4; z++) { const e = x === 3 || y === 3 || z === 3; if (!e) continue; const c = y === 3 ? cols[0] : x === 3 ? cols[1] : cols[2]; const m = new THREE.Mesh(new RoundedBoxGeometry(0.94, 0.94, 0.94, 2, 0.12), new THREE.MeshStandardMaterial({ color: c, emissive: c, emissiveIntensity: k })); m.position.set(x - 1.5, y - 1.5, z - 1.5); core.add(m); } };
  face([0xccff00, 0x9ccc00, 0x5d7a00], 1.1);
  core.scale.setScalar(4.2); core.rotation.set(0.55, 0.78, 0); core.position.set(8, 10, -40); scene.add(core);
  const cs = new THREE.Sprite(new THREE.SpriteMaterial({ map: glowTex(1), color: 0xd8ff6a, transparent: true, opacity: 0.28, depthWrite: false, blending: THREE.AdditiveBlending })); cs.scale.set(110, 110, 1); cs.position.copy(core.position); scene.add(cs);
  // orbits through the worlds
  for (const [r, tilt, o] of [[150, 1.38, 0.07], [215, 1.44, 0.05], [95, 1.3, 0.06]]) { const t = new THREE.Mesh(new THREE.TorusGeometry(r, 0.25, 6, 240), new THREE.MeshBasicMaterial({ color: 0xbfd6ff, transparent: true, opacity: o, depthWrite: false })); t.rotation.x = tilt; t.position.copy(core.position); scene.add(t); }
  // light
  const hemi = new THREE.HemisphereLight(0x8fb0ff, 0x120a18, 0.55); scene.add(hemi);
  const key = new THREE.DirectionalLight(0xfff0dc, 2.6); key.position.set(-160, 220, 200); key.castShadow = true; key.shadow.mapSize.set(LITE ? 1024 : 2048, LITE ? 1024 : 2048);
  Object.assign(key.shadow.camera, { left: -260, right: 260, top: 200, bottom: -200, near: 10, far: 800 }); key.shadow.bias = -0.0005; key.shadow.normalBias = 0.05; scene.add(key);
  const pl = new THREE.PointLight(0xe4ff9a, 1400, 380, 1.8); pl.position.copy(core.position); scene.add(pl);
  const rim = new THREE.DirectionalLight(0x9fc6ff, 1.4); rim.position.set(200, 60, -300); scene.add(rim);
  // The island's lit windows and lamps, so the page can dim them by day and brighten them at night.
  const glows = [];
  W[0].outer.traverse((o) => { if (o.isInstancedMesh && o.material.emissiveIntensity > 0) glows.push({ m: o.material, base: o.material.emissiveIntensity }); });
  return { W, core, coreSprite: cs, coreLight: pl, liftA: a, liftB: b, key, hemi, glows };
}

return await universe();
}
