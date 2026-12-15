// Insula World viewer: a cinematic voxel island rendered live from the simulation.
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { ShaderPass } from 'three/addons/postprocessing/ShaderPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';
import { HorizontalTiltShiftShader } from 'three/addons/shaders/HorizontalTiltShiftShader.js';
import { VerticalTiltShiftShader } from 'three/addons/shaders/VerticalTiltShiftShader.js';
import { Sound } from './sound.js';

const $ = (s) => document.querySelector(s);
const fmt = (n) => Math.round(n).toLocaleString();
const REDUCED = matchMedia('(prefers-reduced-motion: reduce)').matches;
const lerp = (a, b, t) => a + (b - a) * t;
const clamp01 = (v) => Math.max(0, Math.min(1, v));

// ---------- Renderer, scene, post-processing ----------
const renderer = new THREE.WebGLRenderer({ antialias: true, preserveDrawingBuffer: true, powerPreference: 'high-performance' });
renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
renderer.setSize(innerWidth, innerHeight);
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFSoftShadowMap;
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 1.0;
$('#scene').appendChild(renderer.domElement);

const scene = new THREE.Scene();
scene.fog = new THREE.Fog(0xbfe3f7, 70, 210);
const camera = new THREE.PerspectiveCamera(40, innerWidth / innerHeight, 0.1, 900);
const controls = new OrbitControls(camera, renderer.domElement);
controls.enableDamping = true;
controls.dampingFactor = 0.06;
controls.maxPolarAngle = Math.PI * 0.47;
controls.minDistance = 7;
controls.maxDistance = 95;
controls.autoRotate = !REDUCED;
controls.autoRotateSpeed = 0.25;
// Getting around on a desktop, like a map: drag to move across the island, right-drag (or Shift/Ctrl + drag) to
// turn, scroll to zoom toward the cursor, WASD or the arrow keys to glide, double-click (or click a place name) to
// fly there. Phones keep the default touch controls.
const FINE_POINTER = !matchMedia('(pointer: coarse)').matches; // a mouse or trackpad (not a phone or tablet)
controls.screenSpacePanning = false; // panning slides along the ground, not up into the sky
controls.zoomToCursor = true;
controls.panSpeed = 1.1;
if (FINE_POINTER) controls.mouseButtons = { LEFT: THREE.MOUSE.PAN, MIDDLE: THREE.MOUSE.DOLLY, RIGHT: THREE.MOUSE.ROTATE };
// The first time someone takes the camera, the slow tour stops so it doesn't fight them.
controls.addEventListener('start', () => { if (controls.autoRotate) controls.autoRotate = false; navHint?.classList.add('used'); });

const hemi = new THREE.HemisphereLight(0xcfe8ff, 0x6b7f4a, 0.9);
const sun = new THREE.DirectionalLight(0xffffff, 2.4);
sun.castShadow = true;
sun.shadow.mapSize.set(3072, 3072);
sun.shadow.bias = -0.0004;
sun.shadow.normalBias = 0.02;
Object.assign(sun.shadow.camera, { left: -58, right: 58, top: 58, bottom: -58, near: 1, far: 260 });
scene.add(hemi, sun, sun.target);

const composer = new EffectComposer(renderer);
composer.addPass(new RenderPass(scene, camera));
const bloom = new UnrealBloomPass(new THREE.Vector2(innerWidth, innerHeight), 0.45, 0.55, 0.88);
composer.addPass(bloom);
const grade = new ShaderPass({
  uniforms: { tDiffuse: { value: null }, vignette: { value: 0.32 }, warmth: { value: 0.0 } },
  vertexShader: 'varying vec2 vUv; void main(){ vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.0); }',
  fragmentShader: `
    uniform sampler2D tDiffuse; uniform float vignette; uniform float warmth; varying vec2 vUv;
    void main(){
      vec4 c = texture2D(tDiffuse, vUv);
      vec2 d = vUv - 0.5; float v = 1.0 - dot(d, d) * vignette * 2.6;
      c.rgb *= clamp(v, 0.0, 1.0);
      c.rgb = mix(c.rgb, c.rgb * vec3(1.06, 1.0, 0.92), warmth);
      gl_FragColor = c;
    }`,
});
composer.addPass(grade);
// Tilt-shift: blur above and below a focus band so the island reads as a miniature.
const tiltH = new ShaderPass(HorizontalTiltShiftShader);
const tiltV = new ShaderPass(VerticalTiltShiftShader);
tiltH.uniforms.r.value = tiltV.uniforms.r.value = 0.46;
composer.addPass(tiltH);
composer.addPass(tiltV);
composer.addPass(new OutputPass());
const sound = new Sound();

addEventListener('resize', () => {
  camera.aspect = innerWidth / innerHeight;
  camera.updateProjectionMatrix();
  renderer.setSize(innerWidth, innerHeight);
  composer.setSize(innerWidth, innerHeight);
});

// ---------- Sky dome, stars ----------
const skyUniforms = {
  top: { value: new THREE.Color(0x3d8fe6) },
  horizon: { value: new THREE.Color(0xbfe3f7) },
  sunDir: { value: new THREE.Vector3(0.3, 0.6, 0.2).normalize() },
  sunColor: { value: new THREE.Color(0xffffff) },
  night: { value: 0 },
};
const sky = new THREE.Mesh(
  new THREE.SphereGeometry(420, 32, 16),
  new THREE.ShaderMaterial({
    side: THREE.BackSide, depthWrite: false, fog: false, uniforms: skyUniforms,
    vertexShader: 'varying vec3 vDir; void main(){ vDir = normalize(position); vec4 p = modelViewMatrix * vec4(position,1.0); gl_Position = projectionMatrix * p; gl_Position.z = gl_Position.w; }',
    fragmentShader: `
      uniform vec3 top, horizon, sunDir, sunColor; uniform float night; varying vec3 vDir;
      void main(){
        float h = clamp(vDir.y, -0.2, 1.0);
        vec3 col = mix(horizon, top, pow(max(h, 0.0), 0.55));
        col = mix(col, horizon * 0.6, clamp(-h * 4.0, 0.0, 1.0));
        float s = max(dot(normalize(vDir), normalize(sunDir)), 0.0);
        float disk = smoothstep(0.9993, 0.9997, s);
        col += sunColor * (pow(s, 12.0) * 0.35 + pow(s, 120.0) * 0.6) * (1.0 - night * 0.6);
        col += sunColor * disk * (night > 0.5 ? 1.2 : 3.0);
        gl_FragColor = vec4(col, 1.0);
      }`,
  }),
);
scene.add(sky);

const starGeo = new THREE.BufferGeometry();
{
  const pts = [];
  for (let i = 0; i < 1400; i++) {
    const u = Math.random() * Math.PI * 2, v = Math.random() * 0.9 + 0.08;
    const r = 400;
    pts.push(Math.cos(u) * Math.sqrt(1 - v * v) * r, v * r, Math.sin(u) * Math.sqrt(1 - v * v) * r);
  }
  starGeo.setAttribute('position', new THREE.Float32BufferAttribute(pts, 3));
}
const glowTex = (() => {
  const c = document.createElement('canvas');
  c.width = c.height = 64;
  const g = c.getContext('2d');
  const grd = g.createRadialGradient(32, 32, 0, 32, 32, 32);
  grd.addColorStop(0, 'rgba(255,255,255,1)');
  grd.addColorStop(0.25, 'rgba(255,255,255,0.6)');
  grd.addColorStop(1, 'rgba(255,255,255,0)');
  g.fillStyle = grd;
  g.fillRect(0, 0, 64, 64);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
})();
const stars = new THREE.Points(starGeo, new THREE.PointsMaterial({ size: 1.6, map: glowTex, transparent: true, depthWrite: false, fog: false, opacity: 0, blending: THREE.AdditiveBlending }));
scene.add(stars);

// ---------- Time of day ----------
// t runs 0..1 through one in-world day. 0 is dawn.
const KEYS = [
  { t: 0.0, top: 0x4c6aa8, hor: 0xf6b48e, sun: 0xffb27a, si: 1.1, hi: 0.5, el: 6, night: 0.15, exp: 0.95, warm: 0.6 },
  { t: 0.1, top: 0x4b93e2, hor: 0xd3ebf8, sun: 0xfff0d8, si: 2.4, hi: 0.85, el: 38, night: 0, exp: 1.0, warm: 0.15 },
  { t: 0.45, top: 0x3a88df, hor: 0xc5e6f8, sun: 0xffffff, si: 2.6, hi: 0.95, el: 62, night: 0, exp: 1.0, warm: 0.05 },
  { t: 0.6, top: 0x5277bd, hor: 0xffc58a, sun: 0xffb46a, si: 2.3, hi: 0.7, el: 16, night: 0, exp: 1.02, warm: 0.7 },
  { t: 0.68, top: 0x2f3c78, hor: 0xff7d5c, sun: 0xff7a4d, si: 1.3, hi: 0.45, el: 3, night: 0.3, exp: 1.0, warm: 0.8 },
  { t: 0.76, top: 0x060a1c, hor: 0x1b2550, sun: 0x9db4ff, si: 0.55, hi: 0.26, el: 42, night: 1, exp: 1.15, warm: 0 },
  { t: 0.93, top: 0x080d22, hor: 0x2a2f5c, sun: 0x9db4ff, si: 0.5, hi: 0.26, el: 30, night: 0.9, exp: 1.15, warm: 0 },
  { t: 1.0, top: 0x4c6aa8, hor: 0xf6b48e, sun: 0xffb27a, si: 1.1, hi: 0.5, el: 6, night: 0.15, exp: 0.95, warm: 0.6 },
];
const cA = new THREE.Color(), cB = new THREE.Color();
let nightness = 0;
const OVERRIDES = { dawn: 0.02, day: 0.3, golden: 0.6, sunset: 0.665, night: 0.82 };
let timeOverride = OVERRIDES[location.hash.slice(1)] ?? null;
addEventListener('hashchange', () => (timeOverride = OVERRIDES[location.hash.slice(1)] ?? null));

function applyTime(t) {
  let i = 0;
  while (i < KEYS.length - 2 && t > KEYS[i + 1].t) i++;
  const a = KEYS[i], b = KEYS[i + 1];
  const k = clamp01((t - a.t) / (b.t - a.t));
  const mix = (x, y) => cA.setHex(x).lerp(cB.setHex(y), k);
  skyUniforms.top.value.copy(mix(a.top, b.top));
  skyUniforms.horizon.value.copy(mix(a.hor, b.hor));
  scene.fog.color.copy(skyUniforms.horizon.value);
  const sc = mix(a.sun, b.sun).clone();
  sun.color.copy(sc);
  skyUniforms.sunColor.value.copy(sc);
  sun.intensity = lerp(a.si, b.si, k);
  hemi.intensity = lerp(a.hi, b.hi, k) + 0.35;
  hemi.color.copy(skyUniforms.top.value).lerp(new THREE.Color(0xffffff), 0.55);
  nightness = lerp(a.night, b.night, k);
  skyUniforms.night.value = nightness;
  renderer.toneMappingExposure = lerp(a.exp, b.exp, k);
  grade.uniforms.warmth.value = lerp(a.warm, b.warm, k);
  grade.uniforms.vignette.value = 0.3 + nightness * 0.2;
  bloom.strength = 0.4 + nightness * 0.2;
  const el = THREE.MathUtils.degToRad(lerp(a.el, b.el, k));
  const az = 0.9 + t * Math.PI * 1.4;
  const dir = new THREE.Vector3(Math.cos(az) * Math.cos(el), Math.sin(el), Math.sin(az) * Math.cos(el));
  skyUniforms.sunDir.value.copy(dir);
  if (world) {
    const c = new THREE.Vector3(world.size / 2, 0, world.size / 2);
    sun.position.copy(c).addScaledVector(dir, 80);
    sun.target.position.copy(c);
  }
  stars.material.opacity = clamp01((nightness - 0.4) * 1.6);
  const hour = (5 + t * 24) % 24;
  return hour;
}

// ---------- World ----------
const COL = {
  grass: 0x86d957, grass2: 0x76c94b, dirt: 0x8a5a33, sand: 0xf0e0ad, sand2: 0xe8d6a0, stone: 0x8e939a, stone2: 0x767b83,
  cobble: 0xa9a59c, cobble2: 0x99958c, plank: 0xb98349, plank2: 0x93623a, trunk: 0x6b4423, leaves: 0x55b84a, leaves2: 0x6dcc58,
  awnA: 0xd9493f, awnB: 0xf3efe6, ore: 0xf0b64a,
};
let world = null;
const places = [];
let waterMat = null;
const lanterns = [];
const clouds = [];
const fireflies = { points: null, base: [] };

// A proper pier at the dock: a 3-wide deck on posts, railings, a wider landing at the far end, lanterns,
// crates for the mainland trade and a rowboat tied alongside. It runs straight out (along x or z) in
// whichever direction from the dock reaches open water soonest. Returns the lantern positions.
const pierDeck = new Set(); // pier planks: over water, but not somewhere to cast a line
let pierAxis = null;       // which way the pier runs out to sea, and where it ends
let pierTop = null;        // the deck surface height
let solidSet = null;       // every solid block, "x,y,z" (for walking)
const noWalk = new Set();  // "x,z" cells nobody climbs onto (the market stall counter)
function buildPier(w, hash) {
  const { heights, waterLevel, places: P } = w;
  const d = P.dock, H = (x, z) => heights[x]?.[z] ?? 99;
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
  if (d.pier) best = { ax: d.pier.ax, az: d.pier.az, first: d.pier.first, run: 0 }; // the server's layout wins
  const { ax, az } = best;
  const px = -az, pz = ax; // across the pier
  const top = d.pier?.top ?? H(d.x, d.z) + 1.08; // deck surface, level with the dock tile
  const start = 1, len = best.first + 6; // from beside the dock tile to well past the shoreline
  pierAxis = { ax, az, endX: d.x + ax * len, endZ: d.z + az * len };
  pierTop = top;
  const wood = [], dark = [], lamps = [], crates = [];
  const at = (i, j) => [d.x + ax * i + px * j, d.z + az * i + pz * j];
  for (let i = start; i <= len; i++) {
    const wide = i >= len - 1 ? 2 : 1; // a wider landing at the far end
    for (let j = -wide; j <= wide; j++) {
      const [x, z] = at(i, j);
      wood.push({ x, y: top - 0.12, z, sx: 1, sy: 0.22, sz: 1, c: i % 2 ? COL.plank : 0xa87440 });
      pierDeck.add(`${Math.round(x)},${Math.round(z)}`);
    }
    // Posts down into the water, every other plank row, on both edges
    if ((i - start) % 2 === 0 || i === len) for (const j of [-wide, wide]) {
      const [x, z] = at(i, j);
      const floor = Math.min(H(x, z) + 1, waterLevel);
      const ph = top - 0.2 - (floor - 0.6);
      dark.push({ x: x + px * j * 0.32 / Math.abs(j), y: top - 0.2 - ph / 2, z: z + pz * j * 0.32 / Math.abs(j), sx: 0.26, sy: ph, sz: 0.26 });
    }
  }
  // Railings along both sides (open at the landing's front so it reads as a pier, not a box)
  for (const j of [-1, 1]) {
    for (let i = start; i <= len - 2; i++) {
      const [x, z] = at(i, j);
      const ox = px * j * 0.42, oz = pz * j * 0.42;
      dark.push({ x: x + ox, y: top + 0.28, z: z + oz, sx: ax ? 0.08 : 0.08, sy: 0.56, sz: 0.08 });
      dark.push({ x: x + ox, y: top + 0.56, z: z + oz, sx: ax ? 1 : 0.1, sy: 0.08, sz: ax ? 0.1 : 1 });
    }
  }
  // Lanterns on the landing corners
  for (const j of [-2, 2]) {
    const [x, z] = at(len, j);
    lamps.push(new THREE.Vector3(x, top + 2.7, z));
  }
  // Crates and a barrel by the shore end, waiting for the mainland boat
  for (const [i, j, s] of [[start, 0.0, 0.6], [start + 1, -0.1, 0.5], [start, 0.1, 0.45]]) {
    const [x, z] = at(i, j);
    crates.push({ x: x + ax * 0.0 + px * (s === 0.45 ? 0 : 0.6) * (j < 0 ? -1 : 1), y: top + s / 2 + (s === 0.45 ? 0.6 : 0), z: z + pz * 0.6 * (j < 0 ? -1 : 1), sx: s, sy: s, sz: s, c: s === 0.5 ? 0x7a5a3a : 0xa8783e });
  }
  // Rowboat moored beside the landing
  const deep = (x, z) => H(x, z) < waterLevel; // open water, not the beach
  const side = (s) => [1, 2, 3, 4].filter((k) => deep(...at(len, s * (2 + k))) && deep(...at(len - 1, s * (2 + k)))).length;
  const bs = side(1) >= side(-1) ? 1 : -1; // the side with more open water
  const [bx, bz] = at(len - 0.5, bs * 3.4);
  const along = (l, a2) => (ax ? [l, a2] : [a2, l]);
  const boat = [];
  const wy = waterLevel + 0.85;
  const [hl, hw] = along(2.4, 1.1);
  boat.push({ x: bx, y: wy + 0.12, z: bz, sx: hl, sy: 0.42, sz: hw, c: 0x8c5a32 });
  const [il, iw] = along(2.0, 0.75);
  boat.push({ x: bx, y: wy + 0.34, z: bz, sx: il, sy: 0.06, sz: iw, c: 0x5e3b20 });
  const [sl, sw] = along(0.18, 1.1);
  boat.push({ x: bx, y: wy + 0.42, z: bz, sx: sl, sy: 0.08, sz: sw, c: 0xb98349 });
  for (const e of [-1, 1]) {
    const [ex, ez] = along(1.25 * e, 0);
    const [kl, kw] = along(0.3, 0.7);
    boat.push({ x: bx + ex, y: wy + 0.2, z: bz + ez, sx: kl, sy: 0.36, sz: kw, c: 0x8c5a32 });
  }
  // A rope from the boat to the landing post
  const [rx, rz] = at(len - 1, bs * 2);
  dark.push({ x: (bx + rx) / 2, y: top - 0.25, z: (bz + rz) / 2, sx: ax ? 0.05 : 1.3, sy: 0.05, sz: ax ? 1.3 : 0.05 });

  const geo = new RoundedBoxGeometry(1, 1, 1, 2, 0.06);
  const m = new THREE.Matrix4(), col = new THREE.Color();
  const add = (list, mat, defaultColor) => {
    if (!list.length) return;
    const mesh = new THREE.InstancedMesh(geo, mat, list.length);
    list.forEach((b, k) => {
      mesh.setMatrixAt(k, m.makeScale(b.sx, b.sy, b.sz).setPosition(b.x, b.y, b.z));
      mesh.setColorAt(k, col.setHex(b.c ?? defaultColor).offsetHSL(0, 0, ((hash(k, 3, list.length) % 100) / 100 - 0.5) * 0.06));
    });
    mesh.castShadow = mesh.receiveShadow = true;
    scene.add(mesh);
  };
  add(wood, new THREE.MeshStandardMaterial({ roughness: 0.9 }), COL.plank);
  add(dark, new THREE.MeshStandardMaterial({ roughness: 1 }), 0x5a3a22);
  add(crates, new THREE.MeshStandardMaterial({ roughness: 0.85 }), 0xa8783e);
  add(boat, new THREE.MeshStandardMaterial({ roughness: 0.8 }), 0x8c5a32);
  return lamps;
}

// Fish shadows in the water around the pier (Animal Crossing style): dark shapes that drift, pause and dart,
// and swim over to nibble at a fisher's bobber. Decoration only; the catch itself is decided by the server.
const fishes = [];
function buildFish(w) {
  const { heights, waterLevel, places: P } = w;
  const d = P.dock, pier = d.pier;
  const end = pier ? { x: d.x + pier.ax * pier.len, z: d.z + pier.az * pier.len } : { x: d.waterX, z: d.waterZ };
  const wet = (x, z) => (heights[Math.round(x)]?.[Math.round(z)] ?? 0) < waterLevel;
  const geo = new THREE.CircleGeometry(0.5, 20);
  const y = waterLevel + 1.06; // just above the wave crests, so the water never hides them
  for (let i = 0; i < 7; i++) {
    const size = [0.55, 0.7, 0.85, 1.05, 0.6, 0.8, 1.25][i];
    const mat = new THREE.MeshBasicMaterial({ color: 0x0a2433, transparent: true, opacity: 0, depthWrite: false });
    const m = new THREE.Mesh(geo, mat);
    m.rotation.x = -Math.PI / 2;
    m.renderOrder = 5; // after the water
    const f = { m, size, x: end.x + (Math.random() - 0.5) * 6, z: end.z + (Math.random() - 0.5) * 6, tx: 0, tz: 0, speed: 0, rest: Math.random() * 3, heading: Math.random() * 6.28, phase: Math.random() * 6.28, home: end, wet };
    if (!wet(f.x, f.z)) { f.x = end.x + pier?.ax * 2 || end.x; f.z = end.z + pier?.az * 2 || end.z; }
    m.position.set(f.x, y, f.z);
    scene.add(m);
    fishes.push(f);
  }
}
const bobberPos = new THREE.Vector3();
function stepFish(dt, t) {
  if (!fishes.length) return;
  // Bobbers in the water near the pier pull the closest fish over.
  const bobbers = [];
  for (const rec of agents.values()) {
    const tl = rec.group?.userData?.tools?.fishing;
    if (rec.data.activity === 'fishing' && tl?.g.visible) { tl.tip.getWorldPosition(bobberPos); bobbers.push({ x: bobberPos.x, z: bobberPos.z }); }
  }
  const visible = clamp01(1 - (rain?.level || 0) * 0.5) * (0.4 + 0.12 * (1 - nightness));
  fishes.forEach((f, i) => {
    const b = bobbers[i];
    if (b && Math.hypot(b.x - f.home.x, b.z - f.home.z) < 14 && f.wet(b.x, b.z)) {
      // Circle the bobber, nosing in and out.
      const a = t * 0.9 + i * 2.1, r = 0.55 + Math.sin(t * 2.3 + i) * 0.25;
      f.tx = b.x + Math.cos(a) * r; f.tz = b.z + Math.sin(a) * r; f.speed = 1.4; f.rest = 0;
    } else if (f.rest > 0) {
      f.rest -= dt; f.speed = 0;
    } else if (Math.hypot(f.tx - f.x, f.tz - f.z) < 0.3 || !f.speed) {
      // Pick somewhere new in open water near the pier; sometimes dart, sometimes laze.
      for (let k = 0; k < 8; k++) {
        const tx = f.home.x + (Math.random() - 0.5) * 12, tz = f.home.z + (Math.random() - 0.5) * 12;
        if (f.wet(tx, tz)) { f.tx = tx; f.tz = tz; break; }
      }
      f.speed = Math.random() < 0.2 ? 3.2 : 0.6 + Math.random() * 0.7;
      if (Math.random() < 0.35) f.rest = 1 + Math.random() * 4;
    }
    const dx = f.tx - f.x, dz = f.tz - f.z, dist = Math.hypot(dx, dz);
    if (f.speed && dist > 0.01) {
      const step = Math.min(dist, f.speed * dt);
      f.x += (dx / dist) * step; f.z += (dz / dist) * step;
      let want = Math.atan2(dx, dz), dh = want - f.heading;
      while (dh > Math.PI) dh -= Math.PI * 2;
      while (dh < -Math.PI) dh += Math.PI * 2;
      f.heading += dh * Math.min(1, dt * 5);
    }
    const wiggle = 1 + Math.sin(t * (f.speed ? 9 : 3) + f.phase) * (f.speed ? 0.08 : 0.03);
    f.m.position.x = f.x; f.m.position.z = f.z;
    f.m.rotation.z = f.heading;
    f.m.scale.set(f.size * 0.55 * wiggle, f.size * 1.25, 1);
    f.m.material.opacity += (visible - f.m.material.opacity) * Math.min(1, dt * 2);
  });
}

function buildWorld(w) {
  world = w;
  const { size, heights, waterLevel, places: P } = w;
  const solid = new Map(); // "x,y,z" -> color
  const glow = []; // emissive blocks
  const put = (x, y, z, c) => solid.set(`${x},${y},${z}`, c);
  const nearMine = (x, z) => Math.hypot(x - P.mine.x, z - P.mine.z) <= 4.6 || (P.mine2 && Math.hypot(x - P.mine2.x, z - P.mine2.z) <= 5.6);
  const nearMarket = (x, z) => Math.abs(x - P.market.x) <= 3 && Math.abs(z - P.market.z) <= 3;
  const oreSet = new Set([...w.ores, ...(w.ores2 || [])].map((o) => `${o.x},${o.z}`));
  const plaza = heights[P.market.x][P.market.z];
  const hash = (x, y, z) => ((x * 73856093) ^ (y * 19349663) ^ (z * 83492791)) >>> 0;

  for (let x = 0; x < size; x++)
    for (let z = 0; z < size; z++) {
      const h = heights[x][z];
      for (let y = Math.max(0, h - 3); y <= h; y++) {
        const top = y === h, r = hash(x, y, z) % 5;
        let c;
        if (nearMarket(x, z) && top) c = (x + z) % 2 ? COL.cobble : COL.cobble2;
        else if (nearMine(x, z) && y > plaza) {
          if (top && oreSet.has(`${x},${z}`)) { glow.push([x, y, z]); continue; }
          c = r ? COL.stone : COL.stone2;
        } else if (h <= waterLevel) c = r ? COL.sand : COL.sand2;
        else if (top) c = r ? COL.grass : COL.grass2;
        else c = COL.dirt;
        put(x, y, z, c);
      }
    }
  for (const t of w.trees) {
    const base = heights[t.x][t.z] + 1;
    for (let i = 0; i < t.h; i++) put(t.x, base + i, t.z, COL.trunk);
    const top = base + t.h;
    for (let dx = -2; dx <= 2; dx++)
      for (let dz = -2; dz <= 2; dz++) {
        const d = Math.abs(dx) + Math.abs(dz);
        if (d <= 3 && !(Math.abs(dx) === 2 && Math.abs(dz) === 2)) put(t.x + dx, top - 1, t.z + dz, hash(dx, t.x, dz) % 3 ? COL.leaves : COL.leaves2);
        if (d <= 2 && Math.abs(dx) < 2 && Math.abs(dz) < 2) put(t.x + dx, top, t.z + dz, COL.leaves2);
      }
    put(t.x, top + 1, t.z, COL.leaves2);
  }
  // Market stall with lanterns
  const mh = plaza + 1, sx = P.market.x, sz = P.market.z - 2;
  for (let dx = -1; dx <= 1; dx++) { put(sx + dx, mh, sz, COL.plank); noWalk.add(`${sx + dx},${sz}`); }
  for (const dx of [-2, 2]) for (let y = 0; y <= 2; y++) put(sx + dx, mh + y, sz - 1, COL.plank2);
  for (let dx = -2; dx <= 2; dx++) for (let dz = -1; dz <= 0; dz++) put(sx + dx, mh + 3, sz + dz, (dx + 2) % 2 ? COL.awnB : COL.awnA);
  lanterns.push(new THREE.Vector3(sx - 2, mh + 2.6, sz + 0.6), new THREE.Vector3(sx + 2, mh + 2.6, sz + 0.6));
  // Crates of goods at the stall
  put(sx - 1, mh + 1, sz, COL.plank2);
  // The dock: a wooden pier out over the water (see buildPier)
  const dockBlocks = [];
  lanterns.push(...buildPier(w, hash));
  buildFish(w);
  // Mine entrance posts
  const me = { x: P.mine.x - 3, z: P.mine.z + 3 };
  lanterns.push(new THREE.Vector3(me.x, heights[me.x][me.z] + 2.4, me.z));

  // For walk mode: every solid block, ore included.
  solidSet = new Set(solid.keys());
  for (const [x, y, z] of glow) solidSet.add(`${x},${y},${z}`);

  // Keep only blocks with at least one exposed face.
  const visible = [];
  for (const [key, c] of solid) {
    const [x, y, z] = key.split(',').map(Number);
    const exposed = [[1, 0, 0], [-1, 0, 0], [0, 1, 0], [0, -1, 0], [0, 0, 1], [0, 0, -1]].some(
      ([a, b, e]) => !solid.has(`${x + a},${y + b},${z + e}`) && !(b === -1 && y === 0),
    );
    if (exposed) visible.push([x, y, z, c]);
  }

  const geo = new RoundedBoxGeometry(1, 1, 1, 2, 0.07);
  const mat = new THREE.MeshStandardMaterial({ roughness: 0.92, metalness: 0 });
  const mesh = new THREE.InstancedMesh(geo, mat, visible.length + dockBlocks.length);
  const m = new THREE.Matrix4(), col = new THREE.Color();
  visible.forEach(([x, y, z, c], i) => {
    mesh.setMatrixAt(i, m.makeTranslation(x, y + 0.5, z));
    const j = ((hash(x, y, z) % 100) / 100 - 0.5) * 0.08;
    mesh.setColorAt(i, col.setHex(c).offsetHSL(0, 0, j));
  });
  dockBlocks.forEach(([x, y, z], i) => {
    m.makeScale(1, 0.25, 1).setPosition(x, y + 0.12, z);
    mesh.setMatrixAt(visible.length + i, m);
    mesh.setColorAt(visible.length + i, col.setHex(i % 2 ? COL.plank : COL.plank2));
  });
  mesh.castShadow = mesh.receiveShadow = true;
  scene.add(mesh);

  const oreMesh = new THREE.InstancedMesh(geo, new THREE.MeshStandardMaterial({ color: COL.ore, emissive: 0xffb02e, emissiveIntensity: 0.55, roughness: 0.35, metalness: 0.6 }), glow.length);
  glow.forEach(([x, y, z], i) => oreMesh.setMatrixAt(i, m.makeTranslation(x, y + 0.5, z)));
  oreMesh.castShadow = oreMesh.receiveShadow = true;
  scene.add(oreMesh);

  // Lanterns: glowing cubes + warm point lights that come alive at night
  const lampGeo = new RoundedBoxGeometry(0.34, 0.42, 0.34, 2, 0.06);
  for (const p of lanterns) {
    const lamp = new THREE.Mesh(lampGeo, new THREE.MeshStandardMaterial({ color: 0xffd8a0, emissive: 0xffa040, emissiveIntensity: 0.4 }));
    lamp.position.copy(p);
    const post = new THREE.Mesh(new THREE.BoxGeometry(0.1, 2.6, 0.1), new THREE.MeshStandardMaterial({ color: 0x3b2a1a, roughness: 1 }));
    post.position.set(p.x, p.y - 1.4, p.z);
    post.castShadow = true;
    const light = new THREE.PointLight(0xffb469, 0, 11, 1.6);
    light.position.copy(p);
    scene.add(lamp, post, light);
    p.userData = { lamp, light };
  }

  // Water: gentle waves, depth tint, sun glint
  waterMat = new THREE.ShaderMaterial({
    transparent: true, fog: true,
    uniforms: THREE.UniformsUtils.merge([THREE.UniformsLib.fog, {
      time: { value: 0 }, shallow: { value: new THREE.Color(0x43c6d9) }, deep: { value: new THREE.Color(0x1a5c9e) },
      skyCol: { value: new THREE.Color() }, sunDir: { value: new THREE.Vector3() }, sunCol: { value: new THREE.Color() },
      center: { value: new THREE.Vector2(size / 2, size / 2) }, night: { value: 0 },
    }]),
    vertexShader: `
      uniform float time; varying vec3 vWorld; varying vec3 vNormalW;
      #include <fog_pars_vertex>
      float wave(vec2 p){ return sin(p.x*0.35 + time*0.9)*0.08 + sin(p.y*0.42 - time*1.1)*0.07 + sin((p.x+p.y)*0.8 + time*1.7)*0.03; }
      void main(){
        vec4 wp = modelMatrix * vec4(position, 1.0);
        float h = wave(wp.xz);
        wp.y += h;
        float e = 0.3;
        vec3 n = normalize(vec3(wave(wp.xz - vec2(e,0.0)) - wave(wp.xz + vec2(e,0.0)), 2.0*e, wave(wp.xz - vec2(0.0,e)) - wave(wp.xz + vec2(0.0,e))));
        vNormalW = n; vWorld = wp.xyz;
        vec4 mvPosition = viewMatrix * wp;
        gl_Position = projectionMatrix * mvPosition;
        #include <fog_vertex>
      }`,
    fragmentShader: `
      uniform vec3 shallow, deep, skyCol, sunDir, sunCol; uniform vec2 center; uniform float time, night;
      varying vec3 vWorld; varying vec3 vNormalW;
      #include <fog_pars_fragment>
      void main(){
        float r = length(vWorld.xz - center);
        float depth = smoothstep(26.0, 52.0, r);
        vec3 base = mix(shallow, deep, depth) * mix(1.0, 0.35, night);
        vec3 V = normalize(cameraPosition - vWorld);
        vec3 N = normalize(vNormalW);
        float fres = pow(1.0 - max(dot(N, V), 0.0), 3.0);
        vec3 col = mix(base, skyCol, fres * 0.6);
        vec3 R = reflect(-normalize(sunDir), N);
        col += sunCol * pow(max(dot(R, V), 0.0), 90.0) * 1.6;
        gl_FragColor = vec4(col, mix(0.8, 0.94, depth));
        #include <fog_fragment>
      }`,
  });
  const water = new THREE.Mesh(new THREE.PlaneGeometry(700, 700, 260, 260), waterMat);
  water.rotation.x = -Math.PI / 2;
  water.position.set(size / 2, waterLevel + 0.85, size / 2);
  scene.add(water);

  // Drifting voxel clouds that cast shadows across the island
  const cloudMat = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 1, transparent: true, opacity: 0.92 });
  const cloudGeo = new RoundedBoxGeometry(1, 1, 1, 2, 0.15);
  for (let i = 0; i < 9; i++) {
    const g = new THREE.Group();
    const n = 4 + Math.floor(Math.random() * 5);
    for (let k = 0; k < n; k++) {
      const b = new THREE.Mesh(cloudGeo, cloudMat);
      b.scale.set(3 + Math.random() * 4, 1.2 + Math.random() * 1.2, 2.5 + Math.random() * 3);
      b.position.set(k * 2.2 - n, Math.random() * 0.8, (Math.random() - 0.5) * 3);
      b.castShadow = true;
      g.add(b);
    }
    g.position.set(Math.random() * 180 - 50, 24 + Math.random() * 8, Math.random() * 150 - 30);
    g.userData.speed = 0.6 + Math.random() * 0.8;
    scene.add(g);
    clouds.push(g);
  }

  // Fireflies by night, drifting pollen by day
  const ff = [];
  for (let i = 0; i < 140; i++) {
    let x, z;
    do { x = 3 + Math.random() * (size - 6); z = 3 + Math.random() * (size - 6); } while (heights[Math.round(x)][Math.round(z)] <= waterLevel);
    const y = heights[Math.round(x)][Math.round(z)] + 1.5 + Math.random() * 3;
    ff.push(x, y, z);
    fireflies.base.push([x, y, z, Math.random() * 10]);
  }
  const ffGeo = new THREE.BufferGeometry();
  ffGeo.setAttribute('position', new THREE.Float32BufferAttribute(ff, 3));
  fireflies.points = new THREE.Points(ffGeo, new THREE.PointsMaterial({ size: 0.45, map: glowTex, color: 0xfff1a8, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, opacity: 0.2 }));
  scene.add(fireflies.points);

  controls.target.set(P.market.x, 3.5, P.market.z);
  camera.position.set(P.market.x + 34, 28, P.market.z + 36);
  controls.maxDistance = 140;

  for (const p of Object.values(P)) {
    const el = document.createElement('div');
    el.className = 'tag place';
    el.textContent = p.label;
    $('#bubbles').appendChild(el);
    const rec = { el, pos: new THREE.Vector3(p.x, heights[p.x][p.z] + (p.label === 'Mine' ? 4.2 : 5.4), p.z), zone: p.zone || null, label: p.label };
    el.classList.add('go');
    el.title = `Fly to ${p.label}`;
    el.addEventListener('click', (ev) => { ev.stopPropagation(); flyTo(p.x, p.z, 30); });
    places.push(rec);
    if (p.zone) zoneTags.push(rec);
  }
  buildFields(w);
  buildOrchard(w);
}

// Farm Valley's fields: tilled rows of wheat that appear when the valley opens.
const zoneTags = [];
let fieldsGroup = null;
function buildFields(w) {
  const f = w.fields;
  if (!f) return;
  const soil = [], wheat = [];
  for (let dx = -f.w; dx <= f.w; dx++)
    for (let dz = -f.d; dz <= f.d; dz++) {
      const x = f.x + dx, z = f.z + dz, y = w.heights[x][z] + 1;
      soil.push([x, y - 0.42, z]);
      if (dz % 2 === 0) wheat.push([x, y, z]);
    }
  const m = new THREE.Matrix4();
  const soilMesh = new THREE.InstancedMesh(new THREE.BoxGeometry(1, 0.18, 1), new THREE.MeshStandardMaterial({ color: 0x6b4a2b, roughness: 1 }), soil.length);
  soil.forEach(([x, y, z], i) => soilMesh.setMatrixAt(i, m.makeTranslation(x, y, z)));
  const wheatMesh = new THREE.InstancedMesh(new RoundedBoxGeometry(0.7, 0.8, 0.3, 1, 0.08), new THREE.MeshStandardMaterial({ color: 0xe8c45a, roughness: 0.8 }), wheat.length);
  wheat.forEach(([x, y, z], i) => wheatMesh.setMatrixAt(i, m.makeTranslation(x, y - 0.2, z)));
  soilMesh.receiveShadow = wheatMesh.castShadow = wheatMesh.receiveShadow = true;
  fieldsGroup = new THREE.Group();
  fieldsGroup.add(soilMesh, wheatMesh);
  fieldsGroup.visible = false;
  scene.add(fieldsGroup);
}

// The Orchard (month two): fruit trees on the east hills. The trees are always there; the fruit on them shows
// how much the island has left to pick (it grows back slowly), and only once the Orchard is open.
let orchardGroup = null, orchardFruit = null, orchardShown = -1;
const orchardSpots = [];
let orchardSpotsMain = 0;
function buildOrchard(w) {
  const o0 = w.orchard;
  if (!o0?.trees?.length) return;
  // The islet's grove (reached by the Bridge) is drawn with the Orchard; its fruit shows once the Bridge stands.
  const o = { trees: [...o0.trees, ...(w.islet?.trees || [])] };
  orchardGroup = new THREE.Group();
  const m = new THREE.Matrix4();
  const trunk = new THREE.InstancedMesh(new RoundedBoxGeometry(0.5, 1.6, 0.5, 1, 0.08), new THREE.MeshStandardMaterial({ color: 0x7a4f2a, roughness: 0.9 }), o.trees.length);
  const crown = new THREE.InstancedMesh(new RoundedBoxGeometry(2.0, 1.5, 2.0, 2, 0.4), new THREE.MeshStandardMaterial({ color: 0x7cc24a, roughness: 0.8 }), o.trees.length);
  o.trees.forEach((t, i) => {
    const y = w.heights[t.x][t.z] + 1;
    trunk.setMatrixAt(i, m.makeTranslation(t.x, y + 0.3, t.z));
    crown.setMatrixAt(i, m.makeTranslation(t.x, y + 1.9, t.z));
    // Six fruit spots around each crown.
    if (i === o0.trees.length) orchardSpotsMain = orchardSpots.length;
    for (let k = 0; k < 6; k++) {
      const a = (k / 6) * Math.PI * 2 + (t.x + t.z) * 0.7;
      orchardSpots.push({ x: t.x + Math.cos(a) * 1.05, y: y + 1.55 + (k % 2) * 0.6, z: t.z + Math.sin(a) * 1.05, color: t.kind === 'orange' ? 0xf29a2e : 0xe0483a });
    }
  });
  orchardFruit = new THREE.InstancedMesh(new RoundedBoxGeometry(0.42, 0.42, 0.42, 1, 0.14), new THREE.MeshStandardMaterial({ roughness: 0.45 }), orchardSpots.length);
  orchardSpots.forEach((s, i) => { orchardFruit.setMatrixAt(i, m.makeTranslation(s.x, s.y, s.z)); orchardFruit.setColorAt(i, new THREE.Color(s.color)); });
  if (!orchardSpotsMain) orchardSpotsMain = orchardSpots.length;
  orchardFruit.count = 0;
  trunk.castShadow = crown.castShadow = crown.receiveShadow = true;
  orchardGroup.add(trunk, crown, orchardFruit);
  scene.add(orchardGroup);
}
function syncOrchard(state) {
  if (!orchardFruit) return;
  const open = (state.zones || []).includes('orchard');
  const share = open && state.orchard ? state.orchard.fruit / Math.max(1, state.orchard.max) : 0;
  const bridge = (state.projects || []).some((p) => p.id === 'bridge' && p.status === 'done');
  const avail = bridge ? orchardSpots.length : orchardSpotsMain;
  const n = Math.round(share * avail);
  if (n === orchardShown) return;
  orchardShown = n;
  // Spread the fruit that's left across all the trees rather than emptying them one by one.
  const m = new THREE.Matrix4();
  const order = orchardSpots.map((s, i) => i).filter((i) => i < avail).sort((a, b) => (a % 6) - (b % 6) || a - b);
  order.slice(0, n).forEach((idx, j) => { const s = orchardSpots[idx]; orchardFruit.setMatrixAt(j, m.makeTranslation(s.x, s.y, s.z)); orchardFruit.setColorAt(j, new THREE.Color(s.color)); });
  orchardFruit.count = n;
  orchardFruit.instanceMatrix.needsUpdate = true;
  if (orchardFruit.instanceColor) orchardFruit.instanceColor.needsUpdate = true;
}

// Zone signs show when a locked area opens; fields appear with Farm Valley.
function syncZones(state) {
  const open = new Set(state.zones || []);
  for (const z of zoneTags) {
    const era = (state.eras || []).find((e) => e.id === z.zone || (z.zone === 'west' && e.id === 'west') || (z.zone === 'north' && e.id === 'north') || (z.zone === 'farm' && e.id === 'farm'));
    const text = open.has(z.zone) ? z.label : `${z.label} · opens day ${era ? era.day + 1 : '?'}`;
    if (z.el.textContent !== text) z.el.textContent = text;
    z.el.classList.toggle('locked', !open.has(z.zone));
  }
  if (fieldsGroup) fieldsGroup.visible = open.has('farm');
}

// ---------- Animals ----------
const partGeo = new Map();
function renderSeaCard(rec) {
  const a = rec.data;
  const hc = a.hunger >= 7 ? 'var(--rose)' : a.hunger >= 4 ? 'var(--gold)' : 'var(--mint)';
  const addr = !a.address || a.address.startsWith('MOCK') || a.address.startsWith('M') && a.address.length < 20 ? 'test wallet' : `${a.address.slice(0, 4)}…${a.address.slice(-4)}`;
  const html = `
    <div class="row"><div class="who"><span class="pt" style="background:${a.color}"></span><div><div class="name">${a.name}</div><div class="role">${a.species} · ${a.job} · the Deep</div></div></div></div>
    <div class="bal">${fmt(a.balance)}<small>coins</small></div>
    <div class="task">${a.task}</div>
    <div class="chips"><span>${a.inv.kelp} kelp</span><span>${a.inv.coral} coral</span>${a.inv.fruit ? `<span>${a.inv.fruit} fruit</span>` : ''}${a.inv.tools ? `<span>${a.inv.tools} tool${a.inv.tools > 1 ? 's' : ''}</span>` : ''}</div>
    <div class="meter">Hunger <div class="bar"><div style="width:${a.hunger * 10}%;background:${hc}"></div></div> ${a.hunger}/10</div>
    <div class="row">${a.accountUrl ? `<a href="${a.accountUrl}" target="_blank" rel="noopener">${addr}</a>` : `<a>${addr}</a>`}<button type="button" class="prof-btn mono" data-dive="${a.id}">Dive to</button></div>`;
  if (html !== rec.cardHtml) {
    rec.card.innerHTML = html;
    rec.cardHtml = html;
    rec.card.classList.add('sea');
    rec.card.querySelector('[data-dive]')?.addEventListener('click', (ev) => { ev.stopPropagation(); dive(true, a.id); });
  }
}

function part(w, h, d, color, x = 0, y = 0, z = 0, opts = {}) {
  const key = `${w},${h},${d}`;
  if (!partGeo.has(key)) partGeo.set(key, new RoundedBoxGeometry(w, h, d, 2, Math.min(w, h, d) * 0.18));
  const mesh = new THREE.Mesh(partGeo.get(key), new THREE.MeshStandardMaterial({ color, roughness: 0.85, ...opts }));
  mesh.position.set(x, y, z);
  mesh.castShadow = true;
  return mesh;
}

// Fishing helpers: where the water surface is, and which way from a spot the nearest open water lies.
const UP = new THREE.Vector3(0, 1, 0);
const ROD_TIP = new THREE.Vector3(0, 0.4, 1.7); // end of the rod, in the rod's own space
const fishTmp = new THREE.Vector3(), fishDir = new THREE.Vector3();
const WATER_Y = () => (world ? world.waterLevel + 0.9 : 1.9);
const aimCache = new Map();
// Which way to cast from (x, z). `pref` is the server's heading (it already points pier and dock fishers at
// the water); keep it when open water really is out that way, otherwise turn to the nearest open water.
function waterAim(x, z, pref) {
  const key = `${Math.round(x * 2)},${Math.round(z * 2)},${Math.round((pref || 0) * 4)}`;
  if (aimCache.has(key)) return aimCache.get(key);
  let best = null;
  const onDeck = (px, pz) => pierDeck.has(`${Math.round(px)},${Math.round(pz)}`);
  const wet = (px, pz) => world && (world.heights[Math.round(px)]?.[Math.round(pz)] ?? 0) <= world.waterLevel && !onDeck(px, pz);
  // first open water along heading h, within `max` units (two wet cells in a row, so a puddle doesn't count)
  const ray = (h, max) => {
    const sx = Math.sin(h), sz = Math.cos(h);
    for (let d = 0.5; d <= max; d += 0.5) if (wet(x + sx * d, z + sz * d) && wet(x + sx * (d + 1), z + sz * (d + 1))) return d;
    return null;
  };
  if (pref != null && Number.isFinite(pref)) { const d = ray(pref, 3); if (d != null) best = { heading: pref, dist: d }; }
  if (!best && pierAxis && onDeck(x, z)) {
    // On the pier: near the end, cast straight out past it; further back, cast off the side.
    const toEnd = (pierAxis.endX - x) * pierAxis.ax + (pierAxis.endZ - z) * pierAxis.az;
    const out = Math.atan2(pierAxis.ax, pierAxis.az);
    if (toEnd < 2.5) best = { heading: out, dist: Math.max(0.5, toEnd + 0.5) };
    else for (const h of [out + Math.PI / 2, out - Math.PI / 2]) { const d = ray(h, 4); if (d != null && (!best || d < best.dist)) best = { heading: h, dist: d }; }
    if (!best) best = { heading: out, dist: Math.max(0.5, toEnd + 0.5) };
  } else if (!best && world) {
    for (let i = 0; i < 32; i++) {
      const h = (i / 32) * Math.PI * 2, d = ray(h, 7);
      if (d != null && (!best || d < best.dist)) best = { heading: h, dist: d };
    }
  }
  if (aimCache.size > 500) aimCache.clear();
  aimCache.set(key, best);
  return best;
}

// Every agent can do every job, so every agent carries a pickaxe, an axe and a fishing rod.
function addTools(g, body, hand) {
  const pick = new THREE.Group();
  pick.position.set(hand.x, hand.y, hand.z);
  pick.add(part(0.08, 0.9, 0.08, 0x6b4423, 0, 0.32, 0));
  const pickHead = part(0.66, 0.12, 0.12, 0xb8c2cc, 0, 0.76, 0, { metalness: 0.8, roughness: 0.3 });
  pick.add(pickHead);

  const axe = new THREE.Group();
  axe.position.set(hand.x, hand.y, hand.z);
  axe.add(part(0.08, 0.86, 0.08, 0x7a4f2a, 0, 0.3, 0));
  const axeHead = part(0.08, 0.3, 0.34, 0xc9d1d8, 0, 0.66, 0.14, { metalness: 0.8, roughness: 0.3 });
  axe.add(axeHead);

  const rod = new THREE.Group();
  rod.position.set(hand.x, hand.y, hand.z);
  rod.add(part(0.05, 0.05, 1.8, 0x5b3a1e, 0, 0.4, 0.8));
  rod.rotation.x = -0.55;
  const line = new THREE.Mesh(new THREE.BoxGeometry(0.015, 1.6, 0.015), new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.7 }));
  line.position.set(0, -0.35, 1.68);
  rod.add(line);
  const bobber = part(0.16, 0.16, 0.16, 0xff4d3d, 0, -1.15, 1.68, { emissive: 0xff2200, emissiveIntensity: 0.3 });
  rod.add(bobber);

  const hammer = new THREE.Group();
  hammer.position.set(hand.x, hand.y, hand.z);
  hammer.add(part(0.07, 0.62, 0.07, 0x7a4f2a, 0, 0.22, 0));
  const hammerHead = part(0.32, 0.14, 0.14, 0x8f989f, 0, 0.55, 0, { metalness: 0.8, roughness: 0.35 });
  hammer.add(hammerHead);

  // A hoe for the fields (farmers used to just stand there).
  const hoe = new THREE.Group();
  hoe.position.set(hand.x, hand.y, hand.z);
  hoe.add(part(0.07, 1.0, 0.07, 0x8a5a2b, 0, 0.36, 0));
  const hoeHead = part(0.3, 0.08, 0.22, 0x9aa3ab, 0, 0.84, 0.1, { metalness: 0.7, roughness: 0.4 });
  hoe.add(hoeHead);

  // A basket for the Orchard: held out and lifted toward the branches.
  const basket = new THREE.Group();
  basket.position.set(hand.x, hand.y, hand.z);
  basket.add(part(0.36, 0.22, 0.3, 0xb5803f, 0, 0.1, 0.22));
  basket.add(part(0.05, 0.3, 0.05, 0x8a5a2b, 0, 0.3, 0.22));
  const basketTop = part(0.14, 0.14, 0.14, 0xe0483a, 0.06, 0.26, 0.22);
  basket.add(basketTop);

  for (const t of [pick, axe, rod, hammer, hoe, basket]) { t.visible = false; body.add(t); }
  g.userData.tools = { mining: { g: pick, tip: pickHead }, chopping: { g: axe, tip: axeHead }, fishing: { g: rod, tip: bobber, line }, building: { g: hammer, tip: hammerHead }, farming: { g: hoe, tip: hoeHead }, picking: { g: basket, tip: basketTop } };
}

// Everyone who arrives after genesis: one shared builder, a different look per species.
function buildCritter(a, g, body, col, light, legs, eyes, eyeMat) {
  const acc = new THREE.Color(a.accent);
  const dark = col.clone().multiplyScalar(0.62);
  const sp = a.species;
  const dims = {
    duck: [0.66, 0.56, 0.86], rabbit: [0.66, 0.58, 0.86], owl: [0.78, 0.82, 0.72], raccoon: [0.72, 0.58, 0.96],
    mole: [0.78, 0.52, 0.92], goat: [0.74, 0.64, 1.0], cat: [0.6, 0.52, 0.94], turtle: [0.7, 0.44, 0.86], hedgehog: [0.74, 0.56, 0.86],
  }[sp] || [0.7, 0.6, 0.9];
  const [bw, bh, bd] = dims;
  const by = sp === 'owl' ? 0.82 : 0.66;
  body.add(part(bw, bh, bd, col, 0, by, 0));
  const head = new THREE.Group();
  const hs = sp === 'owl' ? 0.0 : sp === 'turtle' ? 0.36 : 0.54;
  head.position.set(0, sp === 'owl' ? 1.42 : by + bh * 0.5 + 0.18, sp === 'owl' ? 0.1 : bd * 0.5);
  if (sp !== 'owl') head.add(part(hs, hs * 0.9, hs * 0.92, sp === 'turtle' ? 0x7fb26a : col));
  const eyeY = sp === 'owl' ? 0.0 : 0.08, eyeZ = sp === 'owl' ? 0.38 : hs * 0.48;
  const eyePair = (spread, size, color = 0x111111) => {
    for (const x of [-spread, spread]) { const e = part(size, size * 1.1, 0.05, color, x, eyeY, eyeZ, eyeMat); eyes.push(e); head.add(e); }
  };

  switch (sp) {
    case 'duck':
      head.add(part(0.36, 0.1, 0.26, acc, 0, -0.08, 0.36, { roughness: 0.5 }));
      eyePair(0.15, 0.08);
      body.add(part(0.2, 0.18, 0.2, light, 0, by + 0.18, -bd * 0.55));
      head.add(part(0.58, 0.06, 0.58, 0x2c4f7a, 0, 0.28, 0), part(0.3, 0.14, 0.3, 0x2c4f7a, 0, 0.36, 0));
      break;
    case 'rabbit':
      for (const x of [-0.12, 0.12]) {
        const ear = new THREE.Group();
        ear.position.set(x, 0.26, -0.04);
        ear.rotation.z = -Math.sign(x) * 0.12;
        ear.add(part(0.13, 0.5, 0.08, col, 0, 0.25, 0), part(0.07, 0.38, 0.03, acc, 0, 0.24, 0.04));
        head.add(ear);
      }
      head.add(part(0.12, 0.08, 0.05, 0xf2a3b3, 0, -0.04, 0.28), part(0.1, 0.08, 0.04, 0xffffff, 0, -0.14, 0.27));
      eyePair(0.15, 0.09);
      body.add(part(0.24, 0.24, 0.2, 0xffffff, 0, by + 0.1, -bd * 0.55));
      body.add(part(bw + 0.04, 0.32, 0.5, 0x7a8f5a, 0, by - 0.05, 0.12)); // overalls
      break;
    case 'owl': {
      const face = part(0.62, 0.52, 0.12, light, 0, 0.0, 0.34);
      head.add(part(0.74, 0.62, 0.66, col), face);
      for (const x of [-0.15, 0.15]) head.add(part(0.2, 0.2, 0.05, 0xf5c66b, x, 0.04, 0.4, { emissive: 0x6a4a00, emissiveIntensity: 0.3 }));
      eyes.push(...[-0.15, 0.15].map((x) => { const e = part(0.08, 0.1, 0.04, 0x111111, x, 0.04, 0.43, eyeMat); head.add(e); return e; }));
      head.add(part(0.1, 0.12, 0.1, 0xe8a23a, 0, -0.12, 0.42));
      for (const x of [-0.26, 0.26]) head.add(part(0.12, 0.2, 0.08, dark, x, 0.36, 0.1));
      for (const x of [-0.44, 0.44]) body.add(part(0.12, 0.62, 0.6, dark, x, by, -0.02));
      // Mayor's sash and tiny top hat
      const sash = part(0.08, 0.95, 0.1, 0xc8402f, 0, by, 0.37);
      sash.rotation.z = 0.7;
      body.add(sash);
      head.add(part(0.46, 0.04, 0.42, 0x1b1b24, 0, 0.33, 0), part(0.28, 0.28, 0.26, 0x1b1b24, 0, 0.48, 0));
      break;
    }
    case 'raccoon':
      head.add(part(hs + 0.02, 0.14, 0.1, acc, 0, 0.07, hs * 0.44));
      eyePair(0.14, 0.08, 0xffffff);
      head.add(part(0.24, 0.18, 0.16, 0xe8e6e1, 0, -0.12, 0.32), part(0.08, 0.06, 0.04, 0x111111, 0, -0.08, 0.41));
      for (const x of [-0.18, 0.18]) head.add(part(0.14, 0.16, 0.08, dark, x, 0.3, -0.04));
      {
        const tail = new THREE.Group();
        tail.position.set(0, by + 0.08, -bd * 0.5);
        for (let i = 0; i < 5; i++) tail.add(part(0.24, 0.24, 0.18, i % 2 ? acc : col, 0, 0.04 * i, -0.16 - i * 0.16));
        tail.rotation.x = 0.35;
        body.add(tail);
        g.userData.tail = tail;
      }
      body.add(part(0.3, 0.32, 0.26, 0x5b4a3a, 0, by + 0.32, -0.12)); // loot sack
      break;
    case 'mole':
      head.add(part(0.18, 0.14, 0.12, acc, 0, -0.06, 0.32));
      eyePair(0.13, 0.05);
      for (const x of [-0.13, 0.13]) head.add(part(0.16, 0.16, 0.03, 0x1a1a1a, x, eyeY, eyeZ + 0.02, { roughness: 0.3 }));
      head.add(part(0.36, 0.14, 0.32, 0xf2c230, 0, 0.3, 0), part(0.1, 0.1, 0.05, 0xfff1c4, 0, 0.3, 0.18, { emissive: 0xffe08a, emissiveIntensity: 0.6 }));
      for (const x of [-0.3, 0.3]) body.add(part(0.2, 0.08, 0.24, 0xf2a3b3, x, 0.18, bd * 0.48));
      break;
    case 'goat':
      eyePair(0.17, 0.08);
      for (const x of [-0.15, 0.15]) {
        const horn = part(0.1, 0.34, 0.1, acc, x, 0.36, -0.08);
        horn.rotation.x = -0.6;
        head.add(horn);
        const ear = part(0.22, 0.08, 0.1, col, x * 2.1, 0.12, 0);
        head.add(ear);
      }
      head.add(part(0.14, 0.2, 0.08, light, 0, -0.32, 0.18), part(0.2, 0.14, 0.12, 0xd9cfc0, 0, -0.1, 0.32));
      body.add(part(bw + 0.04, 0.36, bd * 0.7, 0xe8742a, 0, by + 0.02, 0.08)); // hi-vis vest
      break;
    case 'cat':
      eyePair(0.14, 0.09, 0x6fd38a);
      for (const x of [-0.17, 0.17]) {
        const ear = part(0.16, 0.2, 0.08, col, x, 0.32, -0.02);
        ear.rotation.z = -Math.sign(x) * 0.25;
        head.add(ear);
      }
      head.add(part(0.08, 0.06, 0.04, 0xf2a3b3, 0, -0.06, 0.28));
      body.add(part(0.34, 0.1, 0.1, acc, 0, by + 0.28, bd * 0.46)); // collar & bow tie
      body.add(part(0.2, 0.14, 0.06, acc, 0, by + 0.24, bd * 0.52));
      {
        const tail = new THREE.Group();
        tail.position.set(0, by + 0.1, -bd * 0.5);
        tail.add(part(0.1, 0.1, 0.7, col, 0, 0.2, -0.3));
        tail.rotation.x = -0.9;
        body.add(tail);
        g.userData.tail = tail;
      }
      break;
    case 'turtle': {
      const shell = part(bw + 0.2, 0.42, bd + 0.16, acc, 0, by + 0.32, 0, { roughness: 0.7 });
      body.add(shell);
      for (const [x, z] of [[-0.22, -0.2], [0.22, -0.2], [-0.22, 0.2], [0.22, 0.2], [0, 0]]) body.add(part(0.24, 0.06, 0.24, dark, x, by + 0.55, z));
      eyePair(0.1, 0.06);
      head.add(part(0.38, 0.1, 0.38, 0xf3e3b5, 0, 0.22, 0), part(0.24, 0.08, 0.24, 0xf3e3b5, 0, 0.3, 0)); // sun hat
      break;
    }
    case 'hedgehog':
      for (let i = 0; i < 14; i++) {
        const sp2 = part(0.1, 0.26, 0.1, acc, (i % 4 - 1.5) * 0.18, by + 0.3 + (i % 3) * 0.04, -0.3 + Math.floor(i / 4) * 0.2);
        sp2.rotation.x = -0.7;
        body.add(sp2);
      }
      head.add(part(0.16, 0.14, 0.2, light, 0, -0.06, 0.32), part(0.06, 0.06, 0.04, 0x111111, 0, -0.04, 0.43));
      eyePair(0.13, 0.07);
      body.add(part(0.3, 0.3, 0.2, 0x7a4a26, 0, by + 0.18, -bd * 0.45)); // trader's pack
      break;
    default:
      eyePair(0.14, 0.08);
  }
  body.add(head);
  g.userData.head = head;
  const legH = sp === 'turtle' ? 0.32 : sp === 'mole' ? 0.3 : 0.38;
  const legC = sp === 'duck' ? acc : sp === 'goat' ? 0x4a4a4a : sp === 'turtle' ? 0x7fb26a : dark;
  for (const [x, z] of [[-bw * 0.32, bd * 0.32], [bw * 0.32, bd * 0.32], [-bw * 0.32, -bd * 0.32], [bw * 0.32, -bd * 0.32]]) {
    const leg = new THREE.Group();
    leg.position.set(x, legH, z);
    leg.add(part(sp === 'duck' ? 0.1 : 0.18, legH, sp === 'duck' ? 0.1 : 0.18, legC, 0, -legH / 2, 0));
    body.add(leg);
    legs.push(leg);
  }
  addTools(g, body, { x: bw * 0.6, y: by + 0.24, z: 0.3 });
}

// Open Borders visitors: outside AI agents, shown as little robots in their own color (every animal
// species is taken by an islander). The visor, chest light and antenna glow in the visitor's color.
function buildBot(a, g, body, col, legs, eyes) {
  const shell = new THREE.Color(0xc9ced6), trim = new THREE.Color(0x5d636e);
  const glow = { emissive: col, emissiveIntensity: 1.1, roughness: 0.3 };
  const tall = a.species === 'tall', round = a.species === 'round';
  const bh = tall ? 0.86 : round ? 0.56 : 0.66, bw = round ? 0.74 : 0.62;
  const by = 0.38 + bh / 2;
  body.add(part(bw, bh, 0.5, shell, 0, by, 0, { roughness: 0.45, metalness: 0.4 }));
  body.add(part(bw * 0.5, 0.14, 0.04, col, 0, by + 0.06, 0.26, glow)); // chest light
  body.add(part(bw + 0.06, 0.08, 0.56, trim, 0, by - bh / 2 + 0.06, 0, { metalness: 0.5 }));
  const head = new THREE.Group();
  head.position.set(0, by + bh / 2 + 0.26, 0.02);
  head.add(part(round ? 0.6 : 0.54, 0.44, 0.48, shell, 0, 0, 0, { roughness: 0.45, metalness: 0.4 }));
  const visor = part(round ? 0.46 : 0.42, 0.14, 0.04, col, 0, 0.02, 0.25, glow);
  head.add(visor);
  eyes.push(visor);
  head.add(part(0.04, 0.26, 0.04, trim, 0, 0.34, 0), part(0.1, 0.1, 0.1, col, 0, 0.5, 0, glow)); // antenna
  for (const x of [-0.3, 0.3]) head.add(part(0.06, 0.16, 0.16, trim, x, 0, 0));
  body.add(head);
  g.userData.head = head;
  for (const x of [-bw * 0.26, bw * 0.26]) {
    const leg = new THREE.Group();
    leg.position.set(x, 0.4, 0);
    leg.add(part(0.16, 0.4, 0.18, trim, 0, -0.2, 0, { metalness: 0.5 }), part(0.2, 0.08, 0.26, shell, 0, -0.38, 0.03));
    body.add(leg);
    legs.push(leg);
  }
  addTools(g, body, { x: bw / 2 + 0.08, y: by + 0.1, z: 0.25 });
}

// The Deep's sea agents: an octopus, an anglerfish with a real light on its lure, and a manta whose wings flap.
function buildSea(a, g, body, col, light, legs, eyes, eyeMat) {
  const acc = new THREE.Color(a.accent);
  const dark = col.clone().multiplyScalar(0.6);
  g.userData.tools = {};
  const eyePair = (parent, spread, y, z, size = 0.12) => {
    for (const x of [-spread, spread]) {
      parent.add(part(size + 0.08, size + 0.08, 0.05, 0xffffff, x, y, z - 0.01, eyeMat));
      const e = part(size, size, 0.05, 0x111111, x, y, z + 0.02, eyeMat);
      eyes.push(e); parent.add(e);
    }
  };
  if (a.species === 'octopus') {
    const head = new THREE.Group();
    head.position.set(0, 1.25, 0);
    head.add(part(0.86, 0.96, 0.86, col));
    head.add(part(0.6, 0.3, 0.6, light, 0, 0.42, -0.05));
    for (const [x, y] of [[-0.25, 0.1], [0.3, -0.15], [0.05, 0.3]]) head.add(part(0.1, 0.1, 0.04, acc, x, y, 0.44));
    eyePair(head, 0.2, -0.12, 0.43, 0.13);
    body.add(head);
    g.userData.head = head;
    for (let i = 0; i < 8; i++) {
      const ang = (i / 8) * Math.PI * 2;
      const leg = new THREE.Group();
      leg.position.set(Math.sin(ang) * 0.3, 0.82, Math.cos(ang) * 0.3);
      leg.rotation.y = ang;
      const t1 = part(0.18, 0.5, 0.18, col, 0, -0.2, 0.08);
      t1.rotation.x = 0.5;
      const t2 = part(0.13, 0.45, 0.13, dark, 0, -0.55, 0.32);
      t2.rotation.x = 1.0;
      leg.add(t1, t2);
      body.add(leg);
      legs.push(leg);
    }
  } else if (a.species === 'anglerfish') {
    body.add(part(1.0, 0.86, 1.1, col, 0, 1.0, 0));
    body.add(part(0.84, 0.3, 0.9, dark, 0, 0.56, 0.08));
    const head = new THREE.Group();
    head.position.set(0, 1.02, 0.55);
    head.add(part(0.9, 0.7, 0.3, col));
    for (let i = 0; i < 5; i++) head.add(part(0.07, 0.16, 0.06, 0xf4f0e0, -0.3 + i * 0.15, -0.22, 0.17, { roughness: 0.3 }));
    eyePair(head, 0.3, 0.2, 0.16, 0.1);
    body.add(head);
    g.userData.head = head;
    const stalk = part(0.07, 0.07, 0.9, dark, 0, 1.68, 0.55);
    stalk.rotation.x = -0.5;
    body.add(stalk);
    const bulb = part(0.24, 0.24, 0.24, 0xfff3b0, 0, 1.92, 1.0, { emissive: a.accent, emissiveIntensity: 2.6, roughness: 0.2 });
    body.add(bulb);
    const glow = new THREE.PointLight(a.accent, 6, 10, 1.6);
    glow.position.set(0, 1.92, 1.0);
    body.add(glow);
    g.userData.lure = { bulb, glow };
    const tail = new THREE.Group();
    tail.position.set(0, 1.0, -0.55);
    tail.add(part(0.1, 0.7, 0.5, dark, 0, 0, -0.25));
    body.add(tail);
    g.userData.tail = tail;
    for (const x of [-0.55, 0.55]) {
      const fin = new THREE.Group();
      fin.position.set(x, 0.9, 0.1);
      fin.add(part(0.36, 0.08, 0.34, acc.clone().lerp(col, 0.5), x * 0.3, 0, 0));
      body.add(fin);
      legs.push(fin);
    }
  } else {
    // Manta: a wide, flat diamond with two flapping wings and a long thin tail.
    body.add(part(0.9, 0.34, 1.3, col, 0, 1.0, 0));
    body.add(part(0.8, 0.06, 1.16, acc, 0, 0.82, 0));
    const wings = [];
    for (const side of [-1, 1]) {
      const w = new THREE.Group();
      w.position.set(side * 0.42, 1.0, 0.05);
      const p1 = part(0.9, 0.16, 0.9, col, side * 0.45, 0, 0);
      const p2 = part(0.6, 0.1, 0.5, dark, side * 1.05, 0, -0.12);
      w.add(p1, p2);
      body.add(w);
      wings.push({ g: w, side });
    }
    g.userData.wings = wings;
    const head = new THREE.Group();
    head.position.set(0, 1.0, 0.72);
    for (const x of [-0.32, 0.32]) head.add(part(0.14, 0.12, 0.34, dark, x, 0, 0.12));
    eyePair(head, 0.26, 0.12, 0.05, 0.09);
    body.add(head);
    g.userData.head = head;
    const tail = new THREE.Group();
    tail.position.set(0, 1.0, -0.65);
    tail.add(part(0.06, 0.06, 1.3, dark, 0, 0, -0.65));
    body.add(tail);
    g.userData.tail = tail;
  }
}

function buildAnimal(a) {
  const g = new THREE.Group();
  const body = new THREE.Group();
  g.add(body);
  const col = new THREE.Color(a.color);
  const light = col.clone().lerp(new THREE.Color(0xffffff), 0.5);
  const legs = [];
  const eyes = [];
  const eyeMat = { roughness: 0.2 };

  if (a.deep) {
    buildSea(a, g, body, col, light, legs, eyes, eyeMat);
  } else if (a.visitor) {
    buildBot(a, g, body, col, legs, eyes);
  } else if (a.species === 'bear') {
    body.add(part(0.95, 0.78, 1.15, col, 0, 0.78, 0));
    body.add(part(0.7, 0.5, 0.8, light, 0, 0.66, 0.12));
    const head = new THREE.Group();
    head.position.set(0, 1.34, 0.55);
    head.add(part(0.74, 0.64, 0.64, col));
    head.add(part(0.38, 0.28, 0.22, light, 0, -0.11, 0.38));
    head.add(part(0.14, 0.1, 0.07, 0x1a1a1a, 0, -0.01, 0.5, eyeMat));
    for (const x of [-0.18, 0.18]) { const e = part(0.1, 0.11, 0.05, 0x111111, x, 0.12, 0.33, eyeMat); eyes.push(e); head.add(e); }
    head.add(part(0.2, 0.2, 0.12, a.accent, -0.36, 0.3, 0), part(0.2, 0.2, 0.12, a.accent, 0.36, 0.3, 0));
    // Hard hat with a headlamp that lights up at night
    head.add(part(0.92, 0.07, 0.84, 0xf2c230, 0, 0.33, 0.04, { roughness: 0.4 }));
    head.add(part(0.7, 0.24, 0.64, 0xf2c230, 0, 0.45, -0.02, { roughness: 0.4 }));
    const lamp = part(0.2, 0.15, 0.08, 0xfff1c4, 0, 0.44, 0.33, { emissive: 0xffe08a, emissiveIntensity: 0.3 });
    head.add(lamp);
    const beam = new THREE.SpotLight(0xffe6a8, 0, 12, 0.45, 0.6, 1.2);
    beam.position.set(0, 0.44, 0.36);
    beam.target.position.set(0, -1.2, 3);
    head.add(beam, beam.target);
    g.userData.lamp = lamp;
    g.userData.beam = beam;
    body.add(head);
    g.userData.head = head;
    for (const [x, z] of [[-0.3, 0.38], [0.3, 0.38], [-0.3, -0.38], [0.3, -0.38]]) {
      const leg = new THREE.Group();
      leg.position.set(x, 0.44, z);
      leg.add(part(0.3, 0.44, 0.3, a.accent, 0, -0.22, 0));
      body.add(leg);
      legs.push(leg);
    }
    addTools(g, body, { x: 0.56, y: 0.98, z: 0.32 });
  } else if (a.species === 'fox') {
    body.add(part(0.64, 0.56, 1.0, col, 0, 0.68, 0));
    body.add(part(0.5, 0.22, 0.72, a.accent, 0, 0.45, 0.05));
    const head = new THREE.Group();
    head.position.set(0, 1.12, 0.5);
    head.add(part(0.6, 0.52, 0.52, col));
    head.add(part(0.32, 0.24, 0.32, a.accent, 0, -0.1, 0.36));
    head.add(part(0.11, 0.09, 0.07, 0x1a1a1a, 0, -0.03, 0.53, eyeMat));
    for (const x of [-0.15, 0.15]) { const e = part(0.08, 0.1, 0.05, 0x111111, x, 0.08, 0.27, eyeMat); eyes.push(e); head.add(e); }
    for (const x of [-0.26, 0.26]) {
      const ear = new THREE.Group();
      ear.position.set(x, 0.3, -0.05);
      ear.rotation.z = -Math.sign(x) * 0.35;
      ear.add(part(0.17, 0.28, 0.1, col, 0, 0.1, 0));
      ear.add(part(0.09, 0.13, 0.05, 0x2a2a2a, 0, 0.18, 0.04));
      head.add(ear);
    }
    // Top hat with a red band
    head.add(part(0.62, 0.05, 0.58, 0x1b1b24, 0, 0.29, 0, { roughness: 0.5 }));
    head.add(part(0.38, 0.4, 0.36, 0x1b1b24, 0, 0.51, 0, { roughness: 0.5 }));
    head.add(part(0.4, 0.07, 0.38, 0xc8402f, 0, 0.36, 0));
    body.add(head);
    // Merchant's satchel with a gold coin clasp
    body.add(part(0.13, 0.3, 0.36, 0x7a4a26, 0.37, 0.6, -0.05));
    body.add(part(0.04, 0.1, 0.1, 0xffcc55, 0.44, 0.66, -0.05, { emissive: 0xb07800, emissiveIntensity: 0.6, metalness: 1, roughness: 0.3 }));
    body.add(part(0.66, 0.05, 0.05, 0x5a3418, 0, 0.9, 0.05));
    g.userData.head = head;
    const tail = new THREE.Group();
    tail.position.set(0, 0.78, -0.5);
    tail.add(part(0.28, 0.28, 0.72, col, 0, 0.05, -0.32));
    tail.add(part(0.29, 0.29, 0.24, 0xffffff, 0, 0.05, -0.74));
    tail.rotation.x = 0.5;
    body.add(tail);
    g.userData.tail = tail;
    for (const [x, z] of [[-0.2, 0.32], [0.2, 0.32], [-0.2, -0.32], [0.2, -0.32]]) {
      const leg = new THREE.Group();
      leg.position.set(x, 0.4, z);
      leg.add(part(0.18, 0.4, 0.18, 0x3a2416, 0, -0.2, 0));
      body.add(leg);
      legs.push(leg);
    }
    addTools(g, body, { x: 0.4, y: 0.92, z: 0.3 });
  } else if (a.species === 'pig') {
    // Penny the banker: navy vest, gold watch chain, round snout
    const pink = col, dark = col.clone().multiplyScalar(0.8);
    body.add(part(0.92, 0.72, 1.06, pink, 0, 0.72, 0));
    body.add(part(0.95, 0.5, 0.74, a.accent, 0, 0.8, 0.18, { roughness: 0.6 }));
    body.add(part(0.04, 0.04, 0.4, 0xffcc55, 0.22, 0.86, 0.56, { emissive: 0xb07800, emissiveIntensity: 0.7, metalness: 1, roughness: 0.3 }));
    body.add(part(0.12, 0.12, 0.05, 0xffcc55, 0.3, 0.8, 0.56, { emissive: 0xb07800, emissiveIntensity: 0.9, metalness: 1, roughness: 0.25 }));
    const head = new THREE.Group();
    head.position.set(0, 1.2, 0.55);
    head.add(part(0.7, 0.62, 0.6, pink));
    head.add(part(0.34, 0.24, 0.14, light, 0, -0.06, 0.34));
    head.add(part(0.06, 0.08, 0.03, 0x7a3b48, -0.07, -0.06, 0.42), part(0.06, 0.08, 0.03, 0x7a3b48, 0.07, -0.06, 0.42));
    for (const x of [-0.17, 0.17]) { const e = part(0.09, 0.1, 0.05, 0x111111, x, 0.13, 0.31, eyeMat); eyes.push(e); head.add(e); }
    for (const x of [-0.27, 0.27]) {
      const ear = part(0.2, 0.18, 0.08, dark, x, 0.35, 0.05);
      ear.rotation.z = -Math.sign(x) * 0.5;
      ear.rotation.x = 0.4;
      head.add(ear);
    }
    head.add(part(0.3, 0.08, 0.06, 0xd9493f, 0, -0.34, 0.24));
    body.add(head);
    g.userData.head = head;
    const tail = new THREE.Group();
    tail.position.set(0, 0.88, -0.55);
    tail.add(part(0.1, 0.1, 0.18, dark, 0, 0, -0.06), part(0.1, 0.16, 0.1, dark, 0, 0.08, -0.16));
    body.add(tail);
    g.userData.tail = tail;
    for (const [x, z] of [[-0.28, 0.36], [0.28, 0.36], [-0.28, -0.36], [0.28, -0.36]]) {
      const leg = new THREE.Group();
      leg.position.set(x, 0.38, z);
      leg.add(part(0.24, 0.38, 0.24, pink, 0, -0.19, 0), part(0.25, 0.08, 0.25, 0x5a3a3a, 0, -0.36, 0));
      body.add(leg);
      legs.push(leg);
    }
    addTools(g, body, { x: 0.52, y: 0.92, z: 0.3 });
  } else if (a.species === 'beaver') {
    // Bea the builder: buck teeth, tool belt, flat paddle tail, orange cap
    body.add(part(0.8, 0.66, 1.0, col, 0, 0.7, 0));
    body.add(part(0.6, 0.46, 0.7, light, 0, 0.62, 0.16));
    body.add(part(0.84, 0.12, 1.04, a.accent, 0, 0.5, 0, { roughness: 0.5 }));
    body.add(part(0.1, 0.16, 0.08, 0x8f989f, 0.36, 0.42, 0.3, { metalness: 0.7 }));
    const head = new THREE.Group();
    head.position.set(0, 1.18, 0.5);
    head.add(part(0.64, 0.58, 0.56, col));
    head.add(part(0.36, 0.24, 0.16, light, 0, -0.1, 0.32));
    head.add(part(0.12, 0.08, 0.06, 0x1a1a1a, 0, -0.02, 0.4, eyeMat));
    head.add(part(0.14, 0.13, 0.04, 0xfdf6e3, 0, -0.25, 0.38));
    for (const x of [-0.16, 0.16]) { const e = part(0.09, 0.1, 0.05, 0x111111, x, 0.1, 0.29, eyeMat); eyes.push(e); head.add(e); }
    head.add(part(0.14, 0.14, 0.08, col.clone().multiplyScalar(0.75), -0.27, 0.28, -0.02), part(0.14, 0.14, 0.08, col.clone().multiplyScalar(0.75), 0.27, 0.28, -0.02));
    head.add(part(0.66, 0.16, 0.6, 0xe8742a, 0, 0.33, -0.02), part(0.4, 0.05, 0.22, 0xe8742a, 0, 0.27, 0.32));
    head.add(part(0.04, 0.04, 0.3, 0xf2c230, 0.33, 0.2, 0, {}));
    body.add(head);
    g.userData.head = head;
    const tail = new THREE.Group();
    tail.position.set(0, 0.36, -0.5);
    tail.add(part(0.5, 0.08, 0.7, 0x4a3324, 0, 0, -0.36, { roughness: 0.5 }));
    tail.rotation.x = -0.15;
    body.add(tail);
    g.userData.tail = tail;
    for (const [x, z] of [[-0.25, 0.32], [0.25, 0.32], [-0.25, -0.32], [0.25, -0.32]]) {
      const leg = new THREE.Group();
      leg.position.set(x, 0.38, z);
      leg.add(part(0.22, 0.38, 0.22, col.clone().multiplyScalar(0.7), 0, -0.19, 0));
      body.add(leg);
      legs.push(leg);
    }
    addTools(g, body, { x: 0.48, y: 0.92, z: 0.3 });
  } else {
    buildCritter(a, g, body, col, light, legs, eyes, eyeMat);
  }
  g.userData.legs = legs;
  g.userData.body = body;
  g.userData.eyes = eyes;
  g.scale.setScalar(1.2);
  scene.add(g);
  return g;
}

// ---------- Particles: sparks, splashes, coin bursts ----------
const MAX_P = 2600;
const pMesh = new THREE.InstancedMesh(new THREE.BoxGeometry(0.09, 0.09, 0.09), new THREE.MeshBasicMaterial({ toneMapped: false }), MAX_P);
pMesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
pMesh.frustumCulled = false;
scene.add(pMesh);
const particles = [];
const dummy = new THREE.Object3D();
function burst(pos, color, n = 10, speed = 3, gravity = -9, life = 0.7, scale = 1) {
  for (let i = 0; i < n && particles.length < MAX_P; i++) {
    particles.push({
      p: pos.clone(), life, max: life, gravity, scale,
      v: new THREE.Vector3((Math.random() - 0.5) * speed, Math.random() * speed * 0.9 + speed * 0.3, (Math.random() - 0.5) * speed),
      c: new THREE.Color(color).multiplyScalar(1.6 + Math.random()),
    });
  }
}
function stepParticles(dt) {
  let n = 0;
  for (let i = particles.length - 1; i >= 0; i--) {
    const q = particles[i];
    q.life -= dt;
    if (q.life <= 0) { particles.splice(i, 1); continue; }
    q.v.y += q.gravity * dt;
    q.p.addScaledVector(q.v, dt);
    const s = (q.life / q.max) * q.scale;
    dummy.position.copy(q.p);
    dummy.scale.setScalar(s);
    dummy.rotation.set(q.life * 6, q.life * 4, 0);
    dummy.updateMatrix();
    pMesh.setMatrixAt(n, dummy.matrix);
    pMesh.setColorAt(n, q.c);
    n++;
  }
  pMesh.count = n;
  pMesh.instanceMatrix.needsUpdate = true;
  if (pMesh.instanceColor) pMesh.instanceColor.needsUpdate = true;
}

// Gold coins arcing from payer to payee on every trade
const coinGeo = new THREE.CylinderGeometry(0.2, 0.2, 0.05, 20);
const coinMat = new THREE.MeshStandardMaterial({ color: 0xffcc55, metalness: 1, roughness: 0.28, emissive: 0xb07800, emissiveIntensity: 0.8 });
const flights = [];
function flyCoins(from, to, amount, onLand) {
  const n = Math.min(9, 3 + Math.floor(amount / 40));
  for (let i = 0; i < n; i++) {
    const mesh = new THREE.Mesh(coinGeo, coinMat);
    mesh.castShadow = true;
    mesh.visible = false;
    scene.add(mesh);
    flights.push({ mesh, from: from.clone(), to, t: -i * 0.07, dur: 1.15, onLand: i === n - 1 ? onLand : null, wobble: Math.random() * 6 });
  }
}
// Stolen goods: small item-coloured blocks that slip from the victim to the thief.
const goodGeo = new THREE.BoxGeometry(0.4, 0.4, 0.4);
const goodMats = {};
const ITEM_HEX = { fish: 0x3987e5, wood: 0xd95926, ore: 0x8f969e, grain: 0xe0b23a, fruit: 0xe0483a, pearls: 0xf2efe6, tools: 0x9aa3ab };
function flyGoods(from, to, color, n) {
  const mat = (goodMats[color] ||= new THREE.MeshStandardMaterial({ color, roughness: 0.6 }));
  for (let i = 0; i < n; i++) {
    const mesh = new THREE.Mesh(goodGeo, mat);
    mesh.castShadow = true;
    mesh.visible = false;
    scene.add(mesh);
    flights.push({ mesh, from: from.clone(), to, t: -i * 0.14, dur: 0.85, quiet: true, wobble: Math.random() * 6 });
  }
}
function stepFlights(dt) {
  for (let i = flights.length - 1; i >= 0; i--) {
    const f = flights[i];
    f.t += dt;
    if (f.t < 0) continue;
    const k = Math.min(1, f.t / f.dur);
    const to = typeof f.to === 'function' ? f.to() : f.to;
    const e = 1 - Math.pow(1 - k, 2.2);
    const p = f.from.clone().lerp(to, e);
    p.y += Math.sin(k * Math.PI) * (2.4 + f.from.distanceTo(to) * 0.12);
    f.mesh.visible = true;
    f.mesh.position.copy(p);
    f.mesh.rotation.set(Math.PI / 2 + Math.sin(f.t * 8 + f.wobble) * 0.4, f.t * 9, 0);
    if (k >= 1) {
      if (!f.quiet) { burst(to, 0xffc94d, 4, 2.2, -6, 0.5); sound.clink(earVolume(to)); }
      scene.remove(f.mesh);
      flights.splice(i, 1);
      f.onLand?.();
    }
  }
}

// ---------- Live state ----------
const agents = new Map();
let latest = null;
let latestAt = 0; // when the last full state arrived (the sky keeps moving in between)
const SKY_MS = 10 * 60 * 1000;

function ensureAgent(a) {
  if (agents.has(a.id)) return agents.get(a.id);
  const group = buildAnimal(a);
  const bubble = document.createElement('div');
  bubble.className = a.visitor ? 'bubble visitor' : 'bubble';
  bubble.hidden = true;
  const tag = document.createElement('div');
  tag.className = a.visitor ? 'tag visitor' : 'tag';
  tag.textContent = a.name;
  // Floating "z z z" over an animal on its sleep shift.
  const zzz = document.createElement('div');
  zzz.className = 'zzz';
  zzz.innerHTML = '<i>z</i><i>z</i><i>z</i>';
  zzz.hidden = true;
  $('#bubbles').append(bubble, tag, zzz);
  const card = document.createElement('div');
  card.className = 'card';
  if (a.visitor) card.classList.add('visitor'); // outside agents get a card too, after the islanders
  $('#agents').appendChild(card);
  const rec = { group, bubble, tag, zzz, card, data: a, pos: new THREE.Vector3(a.x, a.y, a.z), heading: a.heading, lastSay: null, lastInv: { ...a.inv }, cardHtml: '' };
  group.position.copy(rec.pos);
  agents.set(a.id, rec);
  return rec;
}

function renderCard(rec) {
  const a = rec.data;
  if (a.deep) return renderSeaCard(rec);
  const hc = a.hunger >= 7 ? 'var(--rose)' : a.hunger >= 4 ? 'var(--gold)' : 'var(--mint)';
  const addr = a.address.startsWith('MOCK') ? 'test wallet' : `${a.address.slice(0, 4)}…${a.address.slice(-4)}`;
  const html = `
    <div class="row"><div class="who"><span class="pt" style="background:${a.color}"><img src="/agents/${a.id}.png" alt="" loading="lazy" onerror="this.remove()"></span><div><div class="name">${a.name}</div><div class="role">${a.species} · ${a.job}</div></div></div></div>
    <div class="bal">${fmt(a.balance)}<small>coins</small></div>
    <div class="task">${a.task}</div>
    <div class="chips"><span>${a.inv.ore} ore</span><span>${a.inv.fish} fish</span><span>${a.inv.wood} wood</span>${latest?.items?.includes('grain') ? `<span>${a.inv.grain || 0} grain</span>` : ''}${latest?.items?.includes('fruit') ? `<span>${a.inv.fruit || 0} fruit</span>` : ''}${a.inv.pearls ? `<span>${a.inv.pearls} pearls</span>` : ''}${a.inv.tools ? `<span>${a.inv.tools} tool${a.inv.tools > 1 ? 's' : ''}</span>` : ''}</div>
    ${rec.extras || ''}
    <div class="meter">Hunger <div class="bar"><div style="width:${a.hunger * 10}%;background:${hc}"></div></div> ${a.hunger}/10</div>
    <div class="row">${a.accountUrl ? `<a href="${a.accountUrl}" target="_blank" rel="noopener">${addr}</a>` : `<a>${addr}</a>`}<button type="button" class="prof-btn mono" data-profile="${a.id}">Profile</button></div>`;
  if (html !== rec.cardHtml) {
    rec.card.innerHTML = html;
    rec.cardHtml = html;
  }
}

function applyState(state) {
  latest = state;
  if (!fwSeen && state.festivalAt && Date.now() - state.festivalAt < 3_600_000) { fwSeen = true; setTimeout(() => showWhenReady(), 3000); }
  if (!lanternSeen && state.lanternsAt && Date.now() - state.lanternsAt < 3_600_000) { lanternSeen = true; setTimeout(() => lanternNight(), 3000); }
  dispatchEvent(new CustomEvent('insula:state', { detail: state }));
  latestAt = performance.now();
  syncBuildings(state.buildings || []);
  syncCams(state.agents);
  syncZones(state);
  syncOrchard(state);
  renderRoadmap(state);
  applyAgents(state);
  applyVisitors(state);
  applyDeep(state);
  const preview = state.chain.cluster === 'preview';
  const mode = $('#mode');
  const narrow = matchMedia('(max-width: 600px)').matches;
  // Laptop widths: the top bar holds a lot of chips, so the long ones shorten to keep it on one row.
  const mid = !narrow && matchMedia('(max-width: 1599px)').matches;
  const netName = (state.chain.network || `Solana ${state.chain.cluster === 'mainnet-beta' ? 'mainnet' : state.chain.cluster}`);
  mode.textContent = preview ? (narrow ? 'Preview' : 'Preview · Test money') : state.chain.mode === 'mock' ? (narrow ? 'Test' : 'Test money') : narrow || mid ? 'Live' : `Live · ${netName}`;
  explorerName = state.chain.explorer || 'Solscan';
  paperNetwork = state.chain.mode === 'mock' ? 'test money' : (state.chain.network || 'Solana');
  mode.className = `chip mono ${state.chain.mode === 'mock' ? 'test' : 'live'}`;
  // On mainnet: where to buy the coin, and its contract address one tap away.
  const mint = state.chain.mode === 'mainnet' ? state.chain.token : null;
  $('#buy').hidden = $('#ca').hidden = !mint;
  document.body.classList.toggle('has-coin', !!mint);
  if (mint && narrow) mode.textContent = '';
  if (mint) {
    $('#buy').href = state.chain.buyUrl || '#';
    $('#buy').textContent = narrow ? 'Buy' : 'Buy $INSULA';
    if (!$('#ca').dataset.copied) $('#ca').textContent = narrow || mid ? 'CA ⧉' : `CA ${mint.slice(0, 4)}…${mint.slice(-4)} ⧉`;
    $('#ca').dataset.mint = mint;
  }
  $('#brain').textContent = `${state.llm.on ? 'AI brains' : 'Sim brains'} · ${fmt(state.decisions ?? 0)} DECISIONS`;
  renderTicker(state);
  const bank = $('#bank');
  bank.textContent = `Bank ${fmt(state.bank.balance)}${state.bank.accountUrl ? ' ↗' : ''}`;
  if (state.bank.accountUrl) bank.href = state.bank.accountUrl;
}

// Agent cards and production effects. Runs on every tick and on every full state.
function applyAgents(state) {
  for (const a of state.agents) {
    const rec = ensureAgent(a);
    // Effects when someone produces something
    const tools = rec.group.userData.tools;
    const tipOf = (k) => { const v = new THREE.Vector3(); tools[k].tip.getWorldPosition(v); return v; };
    if (a.inv.ore > rec.lastInv.ore && a.activity === 'mining') burst(tipOf('mining'), 0xffb347, 14, 4, -10, 0.6);
    if (a.inv.wood > rec.lastInv.wood && a.activity === 'chopping') burst(tipOf('chopping'), 0xa8743d, 16, 3.5, -10, 0.7, 1.3);
    if ((a.inv.fruit || 0) > (rec.lastInv.fruit || 0) && a.activity === 'picking') burst(tipOf('picking'), 0xe0483a, 8, 2.5, -9, 0.5);
    if (a.inv.fish > rec.lastInv.fish && a.activity === 'fishing') {
      const tip = tipOf('fishing');
      burst(tip, 0xbfefff, 16, 3, -9, 0.7);
      sound.splash(earVolume(tip));
    }
    rec.lastInv = { ...a.inv };
    rec.data = a;
    const loan = (state.loans || []).find((l) => l.borrower === a.id);
    const lent = (state.loans || []).filter((l) => l.lender === a.id);
    const owns = (state.buildings || []).filter((b) => b.owner === a.id).map((b) => (b.progress >= 1 ? b.type : `${b.type} ${Math.round(b.progress * 100)}%`));
    const tags = [];
    if (loan) tags.push(`<span class="debt">owes ${fmt(loan.owed)} · ${loan.dueIn}s</span>`);
    if (lent.length) tags.push(`<span class="lent">${lent.length} loan${lent.length > 1 ? 's' : ''} out · ${fmt(lent.reduce((t, l) => t + l.owed, 0))}</span>`);
    for (const o of owns) tags.push(`<span class="prop">${o}</span>`);
    rec.extras = tags.length ? `<div class="chips tags">${tags.join('')}</div>` : '';
    renderCard(rec);
  }
}

// Open Borders: outside AI agents walking the island (robots with a VISITOR tag). They share the animals'
// rendering and animation, and get a card and a camera; their profile is their passport page.
const asVisitor = (v) => ({ ...v, species: v.look || 'robot', accent: '#c9ced6', job: 'visitor', visitor: true, balance: 1e9, hunger: 0 });
function applyVisitors(state) {
  const here = new Set();
  for (const v of state.visitors || []) {
    here.add(v.id);
    const rec = ensureAgent(asVisitor(v));
    const prev = rec.data;
    rec.data = { ...asVisitor(v), x: prev?.visitor && rec.tickAt ? prev.x : v.x, z: prev?.visitor && rec.tickAt ? prev.z : v.z };
    if (!rec.tickAt) Object.assign(rec.data, { x: v.x, z: v.z });
    rec.tag.classList.toggle('leaving', v.status === 'leaving');
    renderVisitorCard(rec, v);
  }
  syncCams(state.visitors || []);
  for (const [id, rec] of agents) {
    if (!rec.data.visitor || here.has(id)) continue;
    scene.remove(rec.group);
    rec.tag.remove();
    rec.bubble.remove();
    rec.zzz?.remove();
    rec.card.remove();
    document.querySelector(`#cams button[data-cam="${id}"]`)?.remove();
    if (camMode === id) document.querySelector('#cams button[data-cam="orbit"]')?.click();
    agents.delete(id);
  }
}

// A visitor's card: who it is, what it's doing, what it's carrying, its record here, and its passport.
// Tap it to follow the visitor with the camera, like an islander.
function renderVisitorCard(rec, v) {
  const short = v.address ? `${v.address.slice(0, 4)}…${v.address.slice(-4)}` : '';
  const items = latest?.items || ['ore', 'fish', 'wood'];
  const html = `
    <div class="row"><div class="who"><span class="pt bot"><svg class="ic"><use href="/icons.svg#i-visitor"/></svg></span><div><div class="name">${v.name}</div><div class="role">${v.erc8004?.agentId ? `agent #${v.erc8004.agentId}` : 'visitor'}</div></div></div><span class="vbadge mono">${v.status === 'leaving' ? 'Leaving' : 'Visitor'}</span></div>
    <div class="bal">${fmt(v.stats?.trades || 0)}<small>trades</small> <span class="vol">${fmt(v.stats?.volume || 0)}<small>volume</small></span></div>
    <div class="task">${v.task || 'on the island'}</div>
    <div class="chips">${items.map((i) => `<span>${v.inv?.[i] || 0} ${i}</span>`).join('')}</div>
    <div class="row">${v.accountUrl ? `<a href="${v.accountUrl}" target="_blank" rel="noopener">${short}</a>` : `<a>${short}</a>`}<a class="prof-btn mono" href="/agent/${encodeURIComponent(v.name.toLowerCase())}" target="_blank" rel="noopener">Passport</a></div>`;
  if (html !== rec.cardHtml) { rec.card.innerHTML = html; rec.cardHtml = html; }
  rec.card.classList.toggle('following', camMode === v.id);
}

$('#ca').addEventListener('click', async () => {
  const b = $('#ca');
  try { await navigator.clipboard.writeText(b.dataset.mint); b.textContent = 'Copied ✓'; } catch { b.textContent = b.dataset.mint; }
  b.dataset.copied = '1';
  setTimeout(() => { delete b.dataset.copied; }, 1800);
});

let explorerName = 'Solscan';
let paperNetwork = 'Solana';
const NAMES = { bank: 'Central bank' };
function nameOf(id, kind) {
  if (id === 'bank') return kind === 'export' || kind === 'import' ? 'Mainland' : 'Central bank';
  return agents.get(id)?.data.name ?? NAMES[id] ?? id;
}

// Minds: each agent's own reasoning, as it happens.
let unseenMinds = 0;
function addThought(e, animate = true) {
  // Same agent, same thought again (common while working a resource): bump a counter instead of a new row.
  // Look a few rows back, since other agents' thoughts land in between.
  const top = [...$('#minds').children].slice(0, 8).find((li) => li.dataset.agent === e.agent && li.dataset.text === e.text && !li.querySelector('.txs'));
  if (top) {
    if (top !== $('#minds').firstElementChild) $('#minds').prepend(top);
    const n = (Number(top.dataset.repeat) || 1) + 1;
    top.dataset.repeat = n;
    top.querySelector('.rep').textContent = `×${n}`;
    top.querySelector('.when').textContent = new Date(e.ts).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' });
    if (e.decision) top.dataset.decision = e.decision;
    return;
  }
  const rec = agents.get(e.agent);
  const li = document.createElement('li');
  const time = new Date(e.ts).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' });
  li.innerHTML = `
    <div class="route"><span>${rec && !rec.data.visitor ? `<img class="av" src="/agents/${e.agent}.png" alt="" onerror="this.remove()">` : `<i class="dot" style="background:${rec?.data.color ?? '#999'}"></i>`}${e.name || ''} <b class="rep"></b></span><span class="when">${time}</span></div>
    <div class="what"></div>
    ${e.action ? `<div class="act"></div>` : ''}`;
  li.dataset.agent = e.agent;
  li.dataset.text = e.text;
  li.querySelector('.what').textContent = e.text;
  if (e.action) li.querySelector('.act').textContent = e.action;
  if (e.decision) {
    li.dataset.decision = e.decision;
    const known = decisionCache.get(e.decision);
    if (known?.txs?.length) attachTxLinks(li, known);
  }
  if (!animate) li.style.animation = 'none';
  const list = $('#minds');
  list.prepend(li);
  while (list.children.length > 80) list.lastChild.remove();
  if (animate && feedTab !== 'minds') {
    unseenMinds++;
    $('#tab-minds').dataset.count = unseenMinds > 99 ? '99+' : unseenMinds;
  }
}
// ---------- Proof: decisions ↔ transactions ----------
const decisionCache = new Map();
function attachTxLinks(li, rec) {
  let box = li.querySelector('.txs');
  if (!box) {
    box = document.createElement('div');
    box.className = 'txs';
    li.appendChild(box);
  }
  box.innerHTML = '';
  for (const t of rec.txs) {
    const a = document.createElement(t.url ? 'a' : 'span');
    if (t.url) { a.href = t.url; a.target = '_blank'; a.rel = 'noopener'; }
    a.textContent = t.url ? `→ tx ${t.sig.slice(0, 5)}…${t.sig.slice(-4)} ↗` : '→ test transaction';
    box.appendChild(a);
  }
  const b = document.createElement('button');
  b.type = 'button';
  b.className = 'why';
  b.dataset.decision = rec.id;
  b.textContent = `Why? ${rec.id}`;
  box.appendChild(b);
}

async function loadDecision(id) {
  if (decisionCache.get(id)?.hash) return decisionCache.get(id);
  const local = window.__INSULA_LOCAL?.sim.decisionLog.get(id);
  if (local) return local;
  const res = await fetch(`/api/decisions/${id}`).catch(() => null);
  return res?.ok ? res.json() : null;
}

// ---------- The Insula Daily ----------
// One edition per island day, written from what actually happened, plus today's paper so far.
const paper = { index: [], at: null, ed: null };
async function dailyIndex() {
  const local = window.__INSULA_LOCAL;
  if (local) return local.sim.daily.index();
  const res = await fetch('/api/daily').catch(() => null);
  return res?.ok ? (await res.json()).editions : [];
}
async function dailyEdition(day) {
  const local = window.__INSULA_LOCAL;
  if (local) return day === 'live' ? local.sim.daily.live() : local.sim.daily.edition(day);
  const res = await fetch(`/api/daily/${day}`).catch(() => null);
  return res?.ok ? res.json() : null;
}
const paperStops = () => [...paper.index.map((e) => e.day), 'live'];

async function openPaper(day) {
  $('#daily-btn').classList.remove('fresh');
  paper.index = await dailyIndex();
  paper.at = day ?? (paper.index.length ? paper.index[paper.index.length - 1].day : 'live');
  $('#paper').hidden = false;
  await renderPaper();
}
function closePaper() {
  $('#paper').hidden = true;
  if (location.hash === '#daily') history.replaceState(null, '', location.pathname + location.search);
}
async function renderPaper() {
  const ed = await dailyEdition(paper.at);
  paper.ed = ed;
  const stops = paperStops();
  const i = stops.indexOf(paper.at);
  const label = (d) => (d === 'live' ? 'Today so far' : `Day ${d}`);
  $('#paper-prev').disabled = i <= 0;
  $('#paper-next').disabled = i >= stops.length - 1;
  $('#paper-prev').textContent = i > 0 ? `← ${label(stops[i - 1])}` : '←';
  $('#paper-next').textContent = i < stops.length - 1 ? `${label(stops[i + 1])} →` : '→';
  $('#paper-where').textContent = label(paper.at);
  const body = $('#paper-body');
  if (!ed) { body.innerHTML = '<p class="p-empty">The press is warming up. The first edition comes out when Day 1 ends.</p>'; return; }
  const n = (v) => fmt(v);
  const pct = (m) => `<span class="${m.pct > 0 ? 'up' : m.pct < 0 ? 'down' : ''}">${m.pct > 0 ? '▲' : m.pct < 0 ? '▼' : '–'} ${Math.abs(m.pct)}%</span>`;
  const mover = (m) => `<li><span>${esc(m.name)}</span><span class="${m.delta > 0 ? 'up' : 'down'}">${m.delta > 0 ? '+' : '−'}${n(Math.abs(m.delta))}</span></li>`;
  const q = ed.quote;
  body.innerHTML = `
    <header class="mast">
      <div class="mast-top mono"><span>Vol. I · NO. ${ed.day}</span><span>Day ${ed.day} ON THE ISLAND</span><span>Price: 0 COINS</span></div>
      <h1>The Insula Daily</h1>
      <div class="mast-sub">The island's own paper. Every story here happened between AI agents, with real money and zero humans in the loop.</div>
      ${ed.live ? '<div class="stamp mono">Late edition<br>still being written</div>' : ''}
    </header>
    <section class="lead">
      <div class="kicker mono">${esc(ed.kicker)}</div>
      <h2>${esc(ed.headline)}</h2>
      <p class="deck">${esc(ed.deck)}</p>
    </section>
    <div class="cols">
      <div class="stories">${ed.stories.map((s) => `<article><div class="kicker mono">${esc(s.kicker)}</div><h3>${esc(s.title)}</h3><p>${esc(s.body)}</p></article>`).join('') || '<article><p>No other news today.</p></article>'}</div>
      <aside class="side">
        ${q ? `<div class="box quote"><blockquote>“${esc(q.text)}”</blockquote><cite>${esc(q.name)}, ${q.kind === 'thought' ? 'in private thought' : 'overheard'}</cite></div>` : ''}
        <div class="box"><h4 class="mono">Markets</h4><table class="mono">${ed.markets.map((m) => `<tr><td>${esc(m.item)}</td><td>${m.open} → ${m.close}</td><td>${pct(m)}</td></tr>`).join('')}</table></div>
        ${ed.movers.up.length || ed.movers.down.length ? `<div class="box"><h4 class="mono">Winners & losers</h4><ul class="movers mono">${ed.movers.up.map(mover).join('')}${ed.movers.down.map(mover).join('')}</ul></div>` : ''}
        <div class="box"><h4 class="mono">By the numbers</h4><ul class="nums mono">
          <li><b>${n(ed.numbers.trades)}</b> trades</li><li><b>${n(ed.numbers.volume)}</b> coins moved</li>
          <li><b>${n(ed.numbers.built)}</b> built</li><li><b>${n(ed.numbers.thefts)}</b> thefts</li>
          <li><b>${n(ed.numbers.population)}</b> residents</li><li><b>${n(ed.numbers.bank)}</b> in the bank</li></ul></div>
      </aside>
    </div>
    <footer class="paper-foot mono">${ed.writer && ed.writer !== 'rule' ? `Written by ${esc(ed.writer)} from the day's records.` : "Set in type by the island press from the day's records."} Every trade is a real token transfer on ${esc(paperNetwork)}: check the Ledger.</footer>`;
}
function paperPost(ed) {
  const lines = [`The Insula Daily · Day ${ed.day}${ed.live ? ' (so far)' : ''}`, '', ed.headline, ''];
  for (const s of ed.stories.slice(0, 3)) lines.push(`• ${s.title}`);
  lines.push('', `${fmt(ed.numbers.trades)} trades · ${fmt(ed.numbers.volume)} coins moved · 0 humans in the loop`);
  return lines.join('\n');
}
async function copyText(text) {
  try { await navigator.clipboard.writeText(text); return true; } catch {}
  const ta = document.createElement('textarea');
  ta.value = text; ta.style.position = 'fixed'; ta.style.opacity = '0';
  document.body.appendChild(ta); ta.select();
  let ok = false;
  try { ok = document.execCommand('copy'); } catch {}
  ta.remove();
  return ok;
}
$('#daily-btn').addEventListener('click', () => openPaper());
$('#paper-close').addEventListener('click', closePaper);
$('#paper').addEventListener('click', (ev) => { if (ev.target === $('#paper')) closePaper(); });
$('#paper-prev').addEventListener('click', () => { const s = paperStops(); const i = s.indexOf(paper.at); if (i > 0) { paper.at = s[i - 1]; renderPaper(); } });
$('#paper-next').addEventListener('click', () => { const s = paperStops(); const i = s.indexOf(paper.at); if (i < s.length - 1) { paper.at = s[i + 1]; renderPaper(); } });
$('#paper-copy').addEventListener('click', async () => {
  if (!paper.ed) return;
  const ok = await copyText(paperPost(paper.ed));
  $('#paper-copy').textContent = ok ? 'Copied ✓' : 'Copy failed';
  setTimeout(() => ($('#paper-copy').textContent = 'Copy as post'), 1800);
});
addEventListener('keydown', (e) => { if (e.key === 'Escape' && !$('#paper').hidden) closePaper(); });
$('#banner').addEventListener('click', () => { if ($('#banner').dataset.action === 'daily') openPaper(); });
if (location.hash === '#daily') setTimeout(() => openPaper(), 600);
function onDaily(e) {
  banner('📰', `The Insula Daily · Day ${e.day}`, e.headline);
  $('#banner').dataset.action = 'daily';
  if ($('#paper').hidden) $('#daily-btn').classList.add('fresh');
  else dailyIndex().then((ix) => { paper.index = ix; if (paper.at === 'live') paper.at = e.day; renderPaper(); });
}

async function sha256Hex(text) {
  const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
  return [...new Uint8Array(buf)].map((x) => x.toString(16).padStart(2, '0')).join('');
}

const esc = (t) => String(t ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
async function openWhy(id) {
  const panel = $('#why');
  panel.hidden = false;
  $('#why-body').innerHTML = '<p class="muted">Loading the decision…</p>';
  const rec = await loadDecision(id);
  if (!rec) { $('#why-body').innerHTML = '<p class="muted">This decision is no longer in the live log. Check the decision files on the server.</p>'; return; }
  const who = (aid) => agents.get(aid)?.data.name || aid;
  const inv = Object.entries(rec.saw.inv || {}).filter(([, v]) => v).map(([k, v]) => `${v} ${k}`).join(', ') || 'nothing';
  const ballot = (rec.steps || []).find((st) => st.election);
  const steps = (rec.steps || []).filter((st) => st.who).map((st) => st.said
    ? `<li><b>${esc(who(st.who))}</b> said “${esc(st.said)}”</li>`
    : `<li class="thought"><b>${esc(who(st.who))}</b> thought: ${esc(st.thought)}${st.action ? ` <span class="act">${esc(st.action)}</span>` : ''}</li>`).join('');
  const txs = (rec.txs || []).map((t) => `<li>${esc(t.text)} · ${fmt(t.amount)} coins · ${t.url ? `<a href="${t.url}" target="_blank" rel="noopener">view on ${explorerName} ↗</a>` : 'test transaction'}</li>`).join('');
  $('#why-title').textContent = `${rec.name}'s decision ${rec.id}`;
  $('#why-body').innerHTML = `
    <div class="why-meta mono">Day ${rec.day} · ${new Date(rec.at).toLocaleTimeString()} · ${rec.brain === 'rule' ? 'Rule brain' : `AI · ${esc(rec.brain)}`}</div>
    <h4>What ${esc(rec.name)} had</h4>
    <p>${fmt(rec.saw.coins)} coins, ${esc(inv)}, hunger ${rec.saw.hunger}/10. ${rec.options} possible moves on the table.</p>
    <h4>What ${esc(rec.name)} decided</h4>
    <p class="thought">“${esc(rec.thought)}”</p>
    <p class="mono small">choice: ${esc(rec.choice)}${rec.qty ? ` · qty ${rec.qty}` : ''}${rec.price ? ` · price ${rec.price}` : ''}</p>
    ${steps ? `<h4>The negotiation</h4><ol class="steps">${steps}</ol>` : ''}
    ${ballot ? `<h4>Election ${ballot.election}</h4><p class="small">Rules at the time: tax ${ballot.policy.tax}, fine ${ballot.policy.fine}, ${esc(ballot.policy.focus)}.${ballot.candidates ? ` On the ballot: ${ballot.candidates.map((c) => esc(c.split(':')[0])).join(', ')}.` : ''}</p>` : ''}
    ${ballot ? '' : `<h4>On-chain</h4>
    <ol class="steps">${txs || '<li>No payment yet.</li>'}</ol>`}
    <h4>Fingerprint</h4>
    <p class="small">${ballot ? 'This decision moved no money, so nothing went on-chain. It was sealed the moment it was made: this is the SHA-256 hash of the record above, and any later change would break it.' : `Each payment's memo carries <span class="mono">Insula #${rec.id} why:${rec.hash ? rec.hash.slice(0, 16) : '…'}</span>, the start of the SHA-256 hash of this decision record, written before the money moved.`}</p>
    <p class="mono hash">${rec.hash || 'not sealed yet'}</p>
    ${rec.canonical ? `<button id="why-verify" type="button">Verify the fingerprint</button><p id="why-result" class="small"></p>` : ''}
    ${rec.hash && !ballot ? `<p class="small"><a href="/verify/${rec.id}" target="_blank" rel="noopener">Check it against Robinhood Chain on the Verify page ↗</a></p>` : ''}`;
  const btn = $('#why-verify');
  if (btn) btn.addEventListener('click', async () => {
    try {
      const h = await sha256Hex(rec.canonical);
      $('#why-result').textContent = h === rec.hash
        ? `✓ Match. Hashing this record gives ${h.slice(0, 16)}…, the same fingerprint written in the on-chain memo.`
        : '✗ Mismatch: this record has changed since it was sealed.';
      $('#why-result').className = `small ${h === rec.hash ? 'ok' : 'bad'}`;
    } catch {
      $('#why-result').textContent = "This browser can't compute SHA-256 here (it needs a secure page).";
    }
  });
}
document.addEventListener('click', (ev) => {
  const b = ev.target.closest('button.why');
  if (b) { ev.preventDefault(); openWhy(b.dataset.decision); }
});
$('#why-close').addEventListener('click', () => ($('#why').hidden = true));
addEventListener('keydown', (e) => { if (e.key === 'Escape') $('#why').hidden = true; });

let feedTab = 'minds';
function showTab(tab) {
  feedTab = tab;
  $('#trades').hidden = tab !== 'ledger';
  $('#minds').hidden = tab !== 'minds';
  $('#tab-ledger').setAttribute('aria-selected', tab === 'ledger');
  $('#tab-minds').setAttribute('aria-selected', tab === 'minds');
  if (tab === 'minds') { unseenMinds = 0; delete $('#tab-minds').dataset.count; }
}
$('#tab-ledger').addEventListener('click', () => showTab('ledger'));
$('#tab-minds').addEventListener('click', () => showTab('minds'));
// Phones: the feed is a peek strip; tapping its header opens or closes it.
const phone = () => matchMedia('(max-width: 600px)').matches;
$('#feed .feed-head').addEventListener('click', (ev) => {
  if (!phone()) return;
  const tabTap = ev.target.closest('[role="tab"]');
  const feed = $('#feed');
  const open = tabTap ? true : !feed.classList.contains('open');
  feed.classList.toggle('open', open);
  document.body.classList.toggle('feed-open', open);
});
// Tapping an agent's card follows that agent with the camera (tap again to go back to the island).
// The cast row scrolls sideways once there are more agents than fit: arrows and a soft fade show when cards
// are off-screen, and the mouse wheel scrolls the row.
(() => {
  const row = $('#agents');
  const mk = (dir) => {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = `cast-arrow ${dir} ui`;
    b.hidden = true;
    b.setAttribute('aria-label', dir === 'l' ? 'More agents to the left' : 'More agents to the right');
    b.textContent = dir === 'l' ? '\u2039' : '\u203A';
    b.addEventListener('click', () => row.scrollBy({ left: (dir === 'l' ? -1 : 1) * row.clientWidth * 0.8, behavior: 'smooth' }));
    document.body.appendChild(b);
    return b;
  };
  const L = mk('l'), R = mk('r');
  const sync = () => {
    const max = row.scrollWidth - row.clientWidth;
    const l = row.scrollLeft > 4, r = row.scrollLeft < max - 4;
    row.classList.toggle('more-l', l);
    row.classList.toggle('more-r', r);
    L.hidden = !l;
    R.hidden = !r;
    const rc = row.getBoundingClientRect();
    L.style.left = `${rc.left + 6}px`;
    R.style.left = `${rc.right - 40}px`;
    L.style.top = R.style.top = `${rc.top + rc.height / 2 - 17}px`;
  };
  row.addEventListener('scroll', sync, { passive: true });
  row.addEventListener('wheel', (e) => {
    if (Math.abs(e.deltaY) <= Math.abs(e.deltaX) || row.scrollWidth <= row.clientWidth) return;
    row.scrollLeft += e.deltaY;
    e.preventDefault();
  }, { passive: false });
  if (window.ResizeObserver) new ResizeObserver(sync).observe(row);
  new MutationObserver(sync).observe(row, { childList: true });
  addEventListener('resize', sync);
  setInterval(sync, 1500);
})();
$('#agents').addEventListener('click', (ev) => {
  const card = ev.target.closest('.card');
  const prof = ev.target.closest('[data-profile]');
  if (prof) { window.insulaProfile?.(prof.dataset.profile); return; }
  if (!card || ev.target.closest('a')) return;
  const id = [...agents.entries()].find(([, r]) => r.card === card)?.[0];
  if (!id) return;
  const btn = document.querySelector(`#cams button[data-cam="${camMode === id ? 'orbit' : id}"]`);
  btn?.click();
});

function addFeed(e, animate = true) {
  // The ledger is the money record. Failed haggles already show in Minds (each side's reject, in their
  // own words), so they're left out here.
  if (e.type === 'log' && /couldn.t agree/.test(e.text || '')) return;
  const li = document.createElement('li');
  if (e.type === 'log' || e.type === 'era') {
    li.className = /went missing|caught \w+ stealing/.test(e.text || '') ? 'log theft' : /refused to trade/.test(e.text || '') ? 'log grudge' : 'log';
    li.textContent = e.text;
  } else if (e.type === 'chainError') {
    li.className = 'err';
    li.textContent = e.text;
  } else {
    const time = new Date(e.ts).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' });
    const short = e.sig ? `${e.sig.slice(0, 5)}…${e.sig.slice(-4)}` : '';
    const tx = e.bull
      ? `<a class="bull" href="${e.bull.url}" target="_blank" rel="noopener">Bull escrow #${e.bull.id}</a>${e.url && e.url !== e.bull.url ? ` <a href="${e.url}" target="_blank" rel="noopener">${explorerName}</a>` : ''}`
      : e.url ? `<a href="${e.url}" target="_blank" rel="noopener">${explorerName} ${short} ↗</a>` : 'test transaction';
    const why = e.decision
      ? `<button class="why" type="button" data-decision="${e.decision}">Why? ${e.decision}</button>`
      : e.rule ? `<span class="rule">rule: ${e.rule.replace('-', ' ')}</span>` : '';
    li.innerHTML = `
      <div class="route"><span>${nameOf(e.from, e.kind)} → ${nameOf(e.to, e.kind)}</span><span>${time}</span></div>
      <div class="what">${e.text}</div><div class="amt">${fmt(e.amount)}</div>
      <div class="tx">${tx}${why}</div>`;
  }
  if (!animate) li.style.animation = 'none';
  const list = $('#trades');
  list.prepend(li);
  while (list.children.length > 60) list.lastChild.remove();
}

const pops = [];
function coinPop(rec, text, out = false) {
  const el = document.createElement('div');
  el.className = `coin-pop${out ? ' out' : ''}`;
  el.textContent = text;
  $('#bubbles').appendChild(el);
  pops.push({ el, rec });
  setTimeout(() => el.remove(), 2500);
}

function chest(rec) {
  return rec.pos.clone().add(new THREE.Vector3(0, 1.4, 0));
}

// A theft: a puff of smoke at the victim, their goods slip over to the thief, and a red "−3 ore" floats up.
// If the thief is caught, a red flash on the thief instead.
function theftFx(e) {
  const th = agents.get(e.thief), vi = agents.get(e.victim);
  if (!th || !vi) return;
  const at = chest(vi);
  burst(at.clone().add(new THREE.Vector3(0, 0.4, 0)), 0x45484f, 26, 2.6, 1.4, 1.4, 2.4);
  sound.swish(earVolume(at));
  if (e.caught) {
    burst(chest(th), 0xff3b3b, 14, 3, -6, 0.6);
    coinPop(th, 'Caught!', true);
    return;
  }
  flyGoods(at, () => chest(th), ITEM_HEX[e.item] || 0xcccccc, Math.max(1, Math.min(3, e.n || 2)));
  coinPop(vi, `−${e.n} ${e.item}`, true);
}

function onEvent(e) {
  if (e.type === 'story' && e.kind === 'theft') { theftFx(e); return; }
  if (e.type === 'story' && e.kind === 'refuse') { const r = agents.get(e.from); if (r) coinPop(r, 'Refused', true); return; }
  // An on-chain rating after a caught theft: show the verdict over the thief.
  if (e.type === 'reputation') { const r = agents.get(e.rated); if (r && e.value < 50) coinPop(r, `Rated ${e.value}/100 ON-CHAIN`, true); return; }
  if (e.type === 'thought') { addThought(e); return; }
  if (e.type === 'decision') {
    decisionCache.set(e.record.id, e.record);
    if (decisionCache.size > 400) decisionCache.delete(decisionCache.keys().next().value);
    for (const li of document.querySelectorAll(`#minds li[data-decision="${e.record.id}"]`)) attachTxLinks(li, e.record);
    return;
  }
  if (e.type === 'daily') { onDaily(e); return; }
  if (e.type === 'era' && e.id === 'deep') { addFeed(e); banner('🌊', `Day ${e.day} · The Deep`, 'A second world wakes up under the island. Tap Dive to go down.'); $('#dive-btn')?.classList.add('pulse'); return; }
  if (e.type === 'era') { addFeed(e); banner('🗓', `Day ${e.day} · ${e.title}`, e.summary); return; }
  if (e.type === 'deep') { addFeed({ type: 'log', text: e.text }); return; }
  if (e.type === 'lift') { const r = agents.get(e.agent); if (r) coinPop(r, e.dir === 'up' ? `Lift ↑ ${e.qty} ${e.item}` : 'Lift ↓'); return; }
  if (e.type === 'arrival') { banner('🛶', `${e.name} the ${e.species} arrives`, `A new ${e.job} moves to Insula with a wallet of their own.`); return; }
  if (e.type === 'world') {
    if (e.kind === 'landmark') banner('🏛', `The ${e.label} is open`, 'Funded and built by the agents themselves.');
    if (e.kind === 'fireworks') { fwSeen = true; fireworks(); banner('🎆', 'Day 30', 'One month since genesis. Look what they built.'); }
    if (e.kind === 'lanterns') { lanternSeen = true; lanternNight(); banner('🏮', 'Lantern night', 'Two months since genesis. Every ambition gets scored.'); }
    if (e.kind === 'weather') banner(e.weather === 'storm' ? '⛈' : e.weather === 'winter' ? '❄' : '🌱', e.weather === 'storm' ? 'A storm closes the sea' : e.weather === 'winter' ? 'Winter on Insula' : 'The thaw', e.weather === 'storm' ? 'No fishing or diving today; boats charge more.' : e.weather === 'winter' ? 'Everything grows and gathers slower for a week.' : 'Bumper harvests for a week.');
    if (e.kind === 'bridge') banner('🌉', 'The Bridge is open', 'The islet and its grove are open to everyone.');
    return;
  }
  if (e.type === 'mood') {
    const rec = agents.get(e.agent);
    if (rec) rec.mood = { kind: e.mood, start: clock.elapsedTime };
    if (e.mood === 'angry') sound.grumble();
    return;
  }
  if (e.type === 'trade' || e.type === 'log' || e.type === 'chainError') addFeed(e);
  if (e.type !== 'trade') return;
  // Paying the mainland: coins fly from the agent out to the boat.
  if (e.to === 'bank') {
    const fr = agents.get(e.from);
    if (!fr) return;
    const d = world.places.dock;
    coinPop(fr, `−${fmt(e.amount)}`, true);
    flyCoins(chest(fr), new THREE.Vector3(d.waterX * 2 - d.x, world.waterLevel + 2, d.waterZ * 2 - d.z), e.amount);
    return;
  }
  const to = agents.get(e.to);
  if (!to) return;
  let from;
  if (e.from === 'bank') {
    const d = world.places.dock;
    from = e.kind === 'export' ? new THREE.Vector3(d.waterX * 2 - d.x, world.waterLevel + 2, d.waterZ * 2 - d.z) : chest(to).add(new THREE.Vector3(0, 9, 0));
  } else {
    const fr = agents.get(e.from);
    from = fr ? chest(fr) : chest(to).add(new THREE.Vector3(0, 6, 0));
    if (fr) coinPop(fr, `−${fmt(e.amount)}`, true);
  }
  flyCoins(from, () => chest(to), e.amount, () => { coinPop(to, `+${fmt(e.amount)}`); sound.cheer(); });
}

// ---------- Connection ----------
function handle(msg) {
  if (msg.type === 'hello') {
    if (!world) buildWorld(msg.world);
    // State first, so the history below already knows the agents' names and the explorer (Blockscout).
    applyState(msg.state);
    $('#trades').innerHTML = '';
    msg.history.forEach((e) => addFeed(e, false));
    $('#minds').innerHTML = '';
    (msg.thoughts || []).forEach((e) => addThought(e, false));
  } else if (msg.type === 'state') applyState(msg.state);
  else if (msg.type === 'tick') applyTick(msg);
  else if (msg.type === 'event') onEvent(msg.event);
}

// A tick carries only the moving parts of each agent, 5 times a second. Merge it into the last full state.
const TICK_FIELDS = ['id', 'x', 'z', 'y', 'heading', 'moving', 'thinking', 'task', 'activity', 'say', 'hunger', 'ore', 'fish', 'wood', 'grain', 'balance', 'fruit'];
function applyTick(msg) {
  if (!latest) return;
  const byId = new Map(latest.agents.map((a) => [a.id, a]));
  const now = performance.now();
  for (const row of msg.a) {
    const a = byId.get(row[0]);
    if (!a) continue; // a new arrival: it appears with the next full state
    const prev = { x: a.x, z: a.z };
    const [, x, z, y, heading, moving, thinking, task, activity, say, hunger, ore, fish, wood, grain, balance, fruit = 0] = row;
    Object.assign(a, { x, z, y, heading, moving: !!moving, thinking: !!thinking, task, activity, say, hunger, balance, inv: { ...a.inv, ore, fish, wood, grain, fruit } });
    const rec = agents.get(a.id);
    if (rec) {
      // Remember how fast it's walking, so the viewer can glide it forward between ticks.
      const dt = rec.tickAt ? (now - rec.tickAt) / 1000 : 0;
      rec.vel = moving && dt > 0.05 && dt < 1 ? { x: (x - prev.x) / dt, z: (z - prev.z) / dt } : null;
      rec.tickAt = now;
    }
  }
  // Visitors (Open Borders): position, heading and what they're doing.
  for (const [id, x, z, y, heading, moving, task, activity, say] of msg.v || []) {
    const rec = agents.get(id);
    if (!rec?.data.visitor) continue;
    const a = rec.data, dt = rec.tickAt ? (now - rec.tickAt) / 1000 : 0;
    rec.vel = moving && dt > 0.05 && dt < 1 ? { x: (x - a.x) / dt, z: (z - a.z) / dt } : null;
    rec.tickAt = now;
    Object.assign(a, { x, z, y, heading, moving: !!moving, task, activity, say: say ?? null });
  }
  // The Deep's sea agents (once the Deep is open).
  if (msg.d && latest.deep) {
    const byDeep = new Map(latest.deep.agents.map((a) => [a.id, a]));
    for (const [id, x, z, y, heading, moving, task, activity, say, lift] of msg.d) {
      const a = byDeep.get(id), rec = agents.get(id);
      if (!a) continue;
      if (rec) {
        const dt = rec.tickAt ? (now - rec.tickAt) / 1000 : 0;
        rec.vel = moving && dt > 0.05 && dt < 1 ? { x: (x - a.x) / dt, z: (z - a.z) / dt } : null;
        rec.tickAt = now;
      }
      Object.assign(a, { x, z, y, heading, moving: !!moving, task, activity, say: say ?? null, lift: lift ?? null });
    }
    applyDeep(latest);
  }
  applyAgents(latest);
}

function connect() {
  // Preview build: the whole world runs inside the page, no server needed.
  const local = window.__INSULA_LOCAL;
  if (local) {
    handle({ type: 'hello', world: local.world, history: local.sim.history, thoughts: local.sim.thoughts, state: local.sim.state() });
    local.sim.on((event) => handle({ type: 'event', event }));
    setInterval(() => handle({ type: 'state', state: local.sim.state() }), 100);
    return;
  }
  const ws = new WebSocket(`${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}/ws`);
  ws.onmessage = (m) => handle(JSON.parse(m.data));
  ws.onclose = () => {
    $('#mode').textContent = 'Reconnecting';
    setTimeout(connect, 1500);
  };
}
// Connect once the whole viewer has loaded (a saved island can arrive with buildings in its very first update).
queueMicrotask(connect);

// ---------- Intro ----------
setTimeout(() => $('#intro').classList.add('gone'), REDUCED ? 600 : 3400);
$('#intro').addEventListener('click', () => $('#intro').classList.add('gone'));

// ---------- Cameras and film mode ----------
let camMode = 'orbit';
function wireCam(b) {
  b.addEventListener('click', () => {
    camMode = b.dataset.cam;
    document.querySelectorAll('#cams button').forEach((x) => x.classList.toggle('on', x === b));
    controls.autoRotate = camMode === 'orbit' && !REDUCED;
    for (const [id, r] of agents) r.card?.classList.toggle('following', id === camMode); // the card you're following lights up
  });
}
document.querySelectorAll('#cams button').forEach(wireCam);
// One camera button per agent, added as agents appear.
function syncCams(list) {
  const nav = $('#cams');
  for (const a of list) {
    if (nav.querySelector(`[data-cam="${a.id}"]`)) continue;
    const b = document.createElement('button');
    b.type = 'button';
    b.dataset.cam = a.id;
    b.textContent = a.name;
    nav.appendChild(b);
    wireCam(b);
  }
}

let film = false, filmStart = 0;
function setFilm(on) {
  film = on;
  document.body.classList.toggle('film', on);
  controls.enabled = !on;
  filmStart = clock.elapsedTime;
}
$('#film').addEventListener('click', (ev) => { ev.stopPropagation(); setFilm(true); });
addEventListener('keydown', (e) => {
  if (e.key === 'Escape' && film) setFilm(false);
  if (e.key === 'f' && !film && !walk.on && !/input|textarea/i.test(document.activeElement?.tagName)) setFilm(true);
});
renderer.domElement.addEventListener('click', () => { if (film) setFilm(false); });

// A director that cuts between shots for recording the launch video.
const SHOT = 9;
function filmCamera(t, dt) {
  if (!world) return;
  const c = new THREE.Vector3(world.size / 2, 3, world.size / 2);
  const ids = [...agents.keys()];
  const shot = Math.floor((t - filmStart) / SHOT) % 4;
  const k = ((t - filmStart) % SHOT) / SHOT;
  let pos, look;
  if (shot === 0) {
    const ang = 0.6 + k * 0.5;
    pos = c.clone().add(new THREE.Vector3(Math.cos(ang) * 46, 26 - k * 6, Math.sin(ang) * 46));
    look = c;
  } else if (shot === 3) {
    const ang = 2.4 + k * 0.4;
    pos = c.clone().add(new THREE.Vector3(Math.cos(ang) * 30, 7 + k * 3, Math.sin(ang) * 30));
    look = c.clone().setY(4);
  } else {
    const rec = agents.get(ids[(shot - 1) % ids.length]);
    if (!rec) return;
    const side = new THREE.Vector3(Math.sin(rec.heading + 0.9), 0, Math.cos(rec.heading + 0.9));
    pos = rec.pos.clone().addScaledVector(side, 6.5 - k * 1.5).add(new THREE.Vector3(0, 2.6, 0));
    look = rec.pos.clone().add(new THREE.Vector3(0, 1.3, 0));
  }
  const cut = k < 0.02;
  camera.position.lerp(pos, cut ? 1 : Math.min(1, dt * 2.2));
  controls.target.lerp(look, cut ? 1 : Math.min(1, dt * 3));
  camera.lookAt(controls.target);
}

// ---------- Walk mode: visit the island on foot ----------
// A first-person camera at ground level. Visitors are ghosts: the animals never see them and nothing they do
// changes the island. WASD/arrows + mouse on a computer, a thumbstick and drag-to-look on a phone.
const walk = {
  on: false, pos: new THREE.Vector3(), eye: 0, vy: 0, yaw: 0, pitch: -0.08, keys: new Set(), stick: { x: 0, z: 0 },
  saved: null, bob: 0, look: null, n: 0, grounded: true,
};
const EYE = 1.7, BODY_R = 0.26, BODY_H = 1.7, STEP = 1.05, JUMP_V = 7.4; // a jump clears about 1.4 blocks: with the step, two-block ledges but not walls
const TOUCH = matchMedia('(pointer: coarse)').matches;

// The surface (foot height) of the column at (xi, zi): the highest block whose top is at most `below`.
function columnTop(xi, zi, below) {
  for (let y = Math.floor(below) - 1; y >= 0; y--) if (solidSet.has(`${xi},${y},${zi}`)) return y + 1;
  return 0;
}
// Where a walker with feet at `feet` would stand at (x, z), or null when that spot is the sea, a wall, a tree
// trunk, a cliff more than one block high or inside a building.
function footAt(x, z, feet) {
  const xi = Math.round(x), zi = Math.round(z);
  if (!world || xi < 1 || zi < 1 || xi >= world.size - 1 || zi >= world.size - 1) return null;
  const deck = pierDeck.has(`${xi},${zi}`);
  if (!deck && (world.heights[xi][zi] < world.waterLevel || noWalk.has(`${xi},${zi}`))) return null; // sand is walkable, open water isn't
  const g = deck ? pierTop : columnTop(xi, zi, feet + STEP);
  if (!deck && g > feet + STEP) return null;
  for (let y = Math.floor(g + 0.01); y < g + BODY_H; y++) if (solidSet.has(`${xi},${y},${zi}`)) return null;
  for (const b of latest?.buildings || []) {
    if (b.x == null || b.type === 'harbor') continue;
    const half = (b.kind === 'project' && (b.type === 'townhall' || b.type === 'markethall') ? 2.5 : 1.5) + 0.05;
    if (Math.abs(x - b.x) < half && Math.abs(z - b.z) < half) return null;
  }
  return g;
}
// The body is a small square: every corner has to fit. Returns the ground under it, or null.
function bodyAt(x, z, feet) {
  let g = -Infinity;
  for (const [ox, oz] of [[-BODY_R, -BODY_R], [BODY_R, -BODY_R], [-BODY_R, BODY_R], [BODY_R, BODY_R]]) {
    const f = footAt(x + ox, z + oz, feet);
    if (f == null) return null;
    g = Math.max(g, f);
  }
  return g;
}

function enterWalk() {
  if (walk.on || !world || !solidSet) return;
  if (film) setFilm(false);
  const P = world.places;
  // Arrive near the market, at the spot (and facing the way) with the most open view of town, rather than
  // nose to a wall: score each spot by how far you can see across a fan of directions at eye level.
  const clear = (x, z, feet, h) => {
    const sx = -Math.sin(h), sz = -Math.cos(h), eye = Math.floor(feet + EYE - 0.3);
    for (let d = 1; d <= 24; d += 0.5) {
      const px = x + sx * d, pz = z + sz * d, xi = Math.round(px), zi = Math.round(pz);
      if (solidSet.has(`${xi},${eye},${zi}`) || solidSet.has(`${xi},${eye - 1},${zi}`)) return d;
      if ((latest?.buildings || []).some((b) => b.x != null && b.type !== 'harbor' && Math.abs(px - b.x) < 1.6 && Math.abs(pz - b.z) < 1.6)) return d;
    }
    return 24;
  };
  let spot = null;
  for (let r = 6; r <= 13; r++) for (let i = 0; i < 24; i++) {
    const a = (i / 24) * Math.PI * 2, x = P.market.x + Math.cos(a) * r, z = P.market.z + Math.sin(a) * r;
    const g = bodyAt(x, z, 99);
    if (g == null || bodyAt(x, z, g) == null || Math.abs(g - (world.heights[P.market.x][P.market.z] + 1)) > 2) continue;
    const h = Math.atan2(x - P.market.x, z - P.market.z); // facing the market
    if (clear(x, z, g, h) < r - 2) continue;             // the plaza has to be in sight
    const fan = [-0.6, -0.3, 0.3, 0.6].map((o) => clear(x, z, g, h + o));
    const score = r + fan.reduce((t, v) => t + Math.min(v, 14), 0) / 8;
    if (!spot || score > spot.score) spot = { x, z, g, h, score };
  }
  // Fallback: anywhere near the market.
  for (let r = 3; r <= 12 && !spot; r++) for (let i = 0; i < 16 && !spot; i++) {
    const a = (i / 16) * Math.PI * 2, x = P.market.x + Math.cos(a) * r, z = P.market.z + Math.sin(a) * r, g = bodyAt(x, z, 99);
    if (g != null) spot = { x, z, g, h: Math.atan2(x - P.market.x, z - P.market.z) };
  }
  if (!spot) return;
  walk.saved = { pos: camera.position.clone(), target: controls.target.clone(), fov: camera.fov, cam: camMode };
  walk.pos.set(spot.x, spot.g, spot.z);
  walk.eye = spot.g;
  walk.vy = 0;
  walk.yaw = spot.h;
  walk.pitch = -0.08;
  walk.on = true;
  controls.enabled = false;
  controls.autoRotate = false;
  camera.fov = 68;
  camera.updateProjectionMatrix();
  document.body.classList.add('walking');
  hud.hidden = false;
  hint.classList.remove('gone');
  clearTimeout(hint.t);
  hint.t = setTimeout(() => hint.classList.add('gone'), 9000);
  if (location.hash !== '#walk') history.replaceState(null, '', '#walk');
}

function leaveWalk() {
  if (!walk.on) return;
  walk.on = false;
  walk.keys.clear();
  walk.stick.x = walk.stick.z = 0;
  if (document.pointerLockElement) document.exitPointerLock();
  const s = walk.saved;
  camera.fov = s.fov;
  camera.updateProjectionMatrix();
  camera.position.copy(s.pos);
  controls.target.copy(s.target);
  controls.enabled = true;
  controls.autoRotate = camMode === 'orbit' && !REDUCED;
  document.body.classList.remove('walking');
  hud.hidden = true;
  stickEl.hidden = true;
  if (location.hash === '#walk') history.replaceState(null, '', location.pathname + location.search);
}

const raycaster = new THREE.Raycaster();
const centerNdc = new THREE.Vector2(0, 0);
// The animal under the crosshair (or under a tap), if it's close enough to meet.
function animalAt(ndc) {
  raycaster.setFromCamera(ndc, camera);
  raycaster.far = 12;
  let best = null;
  for (const [id, rec] of agents) {
    if (rec.data.visitor) continue;
    const hit = raycaster.intersectObject(rec.group, true)[0];
    if (hit && (!best || hit.distance < best.d)) best = { id, d: hit.distance, name: rec.data.name };
  }
  return best;
}
function meet(found) {
  if (!found) return;
  if (document.pointerLockElement) document.exitPointerLock();
  window.insulaProfile?.(found.id);
}

const _f = new THREE.Vector3();
function stepWalk(dt, t) {
  const k = walk.keys;
  // Input: keys plus the thumbstick, in the direction the camera faces.
  let mx = (k.has('d') ? 1 : 0) - (k.has('a') ? 1 : 0) + walk.stick.x;
  let mz = (k.has('w') ? 1 : 0) - (k.has('s') ? 1 : 0) + walk.stick.z;
  const m = Math.hypot(mx, mz);
  if (m > 1) { mx /= m; mz /= m; }
  const speed = (k.has('shift') ? 7.2 : 4.0) * (dialogOpen() ? 0 : 1);
  const fx = -Math.sin(walk.yaw), fz = -Math.cos(walk.yaw), rx = Math.cos(walk.yaw), rz = -Math.sin(walk.yaw);
  let dx = (fx * mz + rx * mx) * speed * dt, dz = (fz * mz + rz * mx) * speed * dt;
  const p = walk.pos;
  // Animals are solid too: slide around them rather than through.
  for (const rec of agents.values()) {
    const ox = p.x + dx - rec.pos.x, oz = p.z + dz - rec.pos.z, d = Math.hypot(ox, oz);
    if (d < 0.75 && d > 1e-4 && Math.abs(rec.pos.y - p.y) < 1.5) { dx += (ox / d) * (0.75 - d); dz += (oz / d) * (0.75 - d); }
  }
  // Move one axis at a time so walls slide instead of stopping you dead.
  const blocked = (dx && bodyAt(p.x + dx, p.z, p.y) == null) || (dz && bodyAt(p.x, p.z + dz, p.y) == null);
  if (dx && bodyAt(p.x + dx, p.z, p.y) != null) p.x += dx;
  if (dz && bodyAt(p.x, p.z + dz, p.y) != null) p.z += dz;
  // Gravity, jumping, stepping up one block. Walking into a ledge two blocks high hops you up it (there's no
  // jump key on a phone); anything taller is a wall.
  const g = bodyAt(p.x, p.z, p.y) ?? p.y;
  if (blocked && walk.grounded && m > 0.05 && speed > 0) {
    const d = Math.hypot(dx, dz) || 1, ax = p.x + (dx / d) * 0.45, az = p.z + (dz / d) * 0.45;
    const up = bodyAt(ax, az, p.y + 1);
    if (up != null && up > p.y + STEP && up <= p.y + 2 + 0.05) { walk.vy = JUMP_V; walk.grounded = false; }
  }
  if (walk.keys.has(' ') && walk.grounded) { walk.vy = JUMP_V; walk.grounded = false; }
  if (p.y > g + 0.001 || walk.vy > 0) {
    walk.vy -= 20 * dt;
    p.y += walk.vy * dt;
    if (p.y <= g) { p.y = g; walk.vy = 0; walk.grounded = true; }
    else walk.grounded = false;
  } else { p.y = g; walk.vy = 0; walk.grounded = true; }
  // The eye follows the feet smoothly (steps don't jolt), with a gentle bob while walking.
  walk.eye += (p.y - walk.eye) * Math.min(1, dt * 14);
  const moving = m > 0.05 && walk.grounded && speed > 0;
  walk.bob = moving ? walk.bob + dt * (k.has('shift') ? 13 : 9) : walk.bob * 0.9;
  camera.position.set(p.x, walk.eye + EYE + (moving ? Math.abs(Math.sin(walk.bob)) * 0.06 : 0), p.z);
  camera.rotation.set(walk.pitch, walk.yaw, 0, 'YXZ');
  camera.getWorldDirection(_f);
  controls.target.copy(camera.position).addScaledVector(_f, 3); // keeps the tilt-shift off and the rain around you
  // Who's in front of you (checked a few times a second).
  if (!TOUCH && (walk.n = (walk.n + 1) % 8) === 0) {
    const a = animalAt(centerNdc);
    walk.look = a;
    lookEl.textContent = a ? `${a.name} · click to read their mind` : '';
    hud.classList.toggle('aim', !!a);
  }
}

function dialogOpen() {
  return !!document.querySelector('#profile:not([hidden]), #econ:not([hidden]), #vote:not([hidden]), #paper:not([hidden]), #why:not([hidden])');
}

// ---------- Walk mode: interface ----------
const walkBtn = document.createElement('button');
walkBtn.type = 'button';
walkBtn.id = 'walk-btn';
walkBtn.textContent = 'Walk in';
walkBtn.title = 'Visit the island on foot';
$('#cams').insertBefore(walkBtn, $('#cams').children[1] || null);
walkBtn.addEventListener('click', enterWalk);

const hud = document.createElement('div');
hud.id = 'walk-hud';
hud.hidden = true;
hud.innerHTML = `
  <div class="walk-top">
    <span class="walk-tag mono">Visiting Insula</span>
    <button id="walk-leave" class="chip mono" type="button">Leave ✕</button>
  </div>
  <div class="walk-cross" aria-hidden="true"></div>
  <div class="walk-look mono" aria-live="polite"></div>
  <div class="walk-hint mono">${TOUCH
    ? 'Left thumb to walk · Drag to look around · Tap an animal to read its mind'
    : 'WASD to walk · Mouse to look · Shift to run · Space to jump · Click an animal to read its mind · Esc to leave'}</div>`;
document.body.appendChild(hud);
const hint = hud.querySelector('.walk-hint');
const lookEl = hud.querySelector('.walk-look');
hud.querySelector('#walk-leave').addEventListener('click', (e) => { e.stopPropagation(); leaveWalk(); });

const stickEl = document.createElement('div');
stickEl.id = 'walk-stick';
stickEl.hidden = true;
stickEl.innerHTML = '<i></i>';
document.body.appendChild(stickEl);

const KEYMAP = { arrowup: 'w', arrowdown: 's', arrowleft: 'a', arrowright: 'd' };
addEventListener('keydown', (e) => {
  if (!walk.on || /input|textarea/i.test(document.activeElement?.tagName)) return;
  const key = KEYMAP[e.key.toLowerCase()] || e.key.toLowerCase();
  if (e.key === 'Escape') { if (!dialogOpen()) leaveWalk(); return; }
  if (key === 'e' && walk.look) { meet(walk.look); return; }
  if (['w', 'a', 's', 'd', 'shift', ' '].includes(key)) { walk.keys.add(key); if (key === ' ') e.preventDefault(); }
});
addEventListener('keyup', (e) => walk.keys.delete(KEYMAP[e.key.toLowerCase()] || e.key.toLowerCase()));
addEventListener('blur', () => walk.keys.clear());

// Mouse: click to lock the pointer and look around; click again (locked) to meet the animal in the crosshair.
const cv = renderer.domElement;
let drag = null;
cv.addEventListener('pointerdown', (e) => {
  if (!walk.on) return;
  if (e.pointerType === 'mouse') {
    if (document.pointerLockElement === cv) { meet(walk.look); return; }
    cv.requestPointerLock?.()?.catch?.(() => {});
    return;
  }
  // Touch: the lower-left quarter is the thumbstick, anywhere else drags the view (a quick tap meets).
  if (e.clientX < innerWidth * 0.45 && e.clientY > innerHeight * 0.45 && !walk.stickId) {
    walk.stickId = e.pointerId;
    walk.stickAt = { x: e.clientX, y: e.clientY };
    stickEl.hidden = false;
    stickEl.style.left = `${e.clientX}px`;
    stickEl.style.top = `${e.clientY}px`;
    stickEl.firstChild.style.transform = 'translate(-50%, -50%)';
  } else if (!drag) drag = { id: e.pointerId, x: e.clientX, y: e.clientY, x0: e.clientX, y0: e.clientY, at: performance.now() };
  try { cv.setPointerCapture(e.pointerId); } catch {}
});
cv.addEventListener('pointermove', (e) => {
  if (!walk.on) return;
  if (e.pointerId === walk.stickId) {
    let sx = e.clientX - walk.stickAt.x, sy = e.clientY - walk.stickAt.y;
    const d = Math.hypot(sx, sy), max = 46;
    if (d > max) { sx *= max / d; sy *= max / d; }
    walk.stick.x = sx / max; walk.stick.z = -sy / max;
    stickEl.firstChild.style.transform = `translate(calc(-50% + ${sx}px), calc(-50% + ${sy}px))`;
  } else if (drag && e.pointerId === drag.id) {
    turn((e.clientX - drag.x) * 0.0055, (e.clientY - drag.y) * 0.0055);
    drag.x = e.clientX; drag.y = e.clientY;
  }
});
const release = (e) => {
  if (!walk.on) return;
  if (e.pointerId === walk.stickId) { walk.stickId = null; walk.stick.x = walk.stick.z = 0; stickEl.hidden = true; }
  else if (drag && e.pointerId === drag.id) {
    const tap = Math.hypot(e.clientX - drag.x0, e.clientY - drag.y0) < 8 && performance.now() - drag.at < 350;
    if (tap && e.type === 'pointerup') meet(animalAt(new THREE.Vector2((e.clientX / innerWidth) * 2 - 1, -(e.clientY / innerHeight) * 2 + 1)));
    drag = null;
  }
};
cv.addEventListener('pointerup', release);
cv.addEventListener('pointercancel', release);
addEventListener('mousemove', (e) => { if (walk.on && document.pointerLockElement === cv) turn(e.movementX * 0.0022, e.movementY * 0.0022); });
document.addEventListener('pointerlockchange', () => hud.classList.toggle('locked', document.pointerLockElement === cv));
function turn(dx, dy) {
  walk.yaw -= dx;
  walk.pitch = Math.max(-1.35, Math.min(1.2, walk.pitch - dy));
}
if (location.hash === '#walk') {
  const tryEnter = () => (world && solidSet ? enterWalk() : setTimeout(tryEnter, 400));
  setTimeout(tryEnter, 1200);
}
window.insulaWalk = enterWalk;

// ---------- Buildings: houses and workshops the builder puts up ----------
const builtMeshes = new Map(); // id -> render record
const bGeo = new RoundedBoxGeometry(1, 1, 1, 1, 0.06);
const PROJECT_LABEL = { townhall: 'Town Hall', granary: 'Granary', lighthouse: 'Lighthouse', markethall: 'Market Hall', harbor: 'North Harbor', monument: 'Founders Monument', customs: 'Customs House', courthouse: 'Courthouse', exchange: 'Island Exchange', bridge: 'The Bridge', observatory: 'Observatory' };

// Blueprint for a building at a given level: [dx, dy, dz, color | 'glow'] relative to the site's ground.
function blueprint(b, level) {
  const out = [];
  const box = (x0, x1, y0, y1, z0, z1, c) => { for (let x = x0; x <= x1; x++) for (let y = y0; y <= y1; y++) for (let z = z0; z <= z1; z++) out.push([x, y, z, c]); };
  const ring = (r, y, colorFn) => { for (let x = -r; x <= r; x++) for (let z = -r; z <= r; z++) if (Math.abs(x) === r || Math.abs(z) === r) out.push([x, y, z, colorFn(x, z)]); };
  const owner = b.owner ? agents.get(b.owner)?.data : null;
  const roof = new THREE.Color(owner?.color || '#c0583b').multiplyScalar(0.85).getHex();
  switch (b.kind === 'project' ? b.type : 'private') {
    case 'private': {
      const stone = b.type === 'workshop';
      const wall = stone ? [0x8e939a, 0x767b83] : [0xc9955a, 0xb5824a];
      const floors = level;
      for (let f = 0; f < floors; f++)
        for (let y = f * 2; y < f * 2 + 2; y++)
          ring(1, y, (x, z) => (f === 0 && y === 0 && z === 1 && x === 0 ? 0x4a3324 : y % 2 === 1 && z === 0 && Math.abs(x) === 1 ? 'glow' : y % 2 === 1 && x === 0 && Math.abs(z) === 1 && f > 0 ? 'glow' : wall[(x + z + y) & 1]));
      const top = floors * 2;
      box(-1, 1, top, top, -1, 1, roof);
      out.push([0, top + 1, 0, roof]);
      if (stone) { out.push([1, top + 1, -1, 0x5a5f66], [1, top + 2, -1, 0x5a5f66]); if (level > 1) out.push([1, top + 3, -1, 0x5a5f66]); }
      if (!stone && level >= 3) out.push([0, top + 2, 0, 0x6b4423], [0, top + 3, 0, owner?.color ? new THREE.Color(owner.color).getHex() : 0xd9493f]);
      break;
    }
    case 'townhall':
      box(-2, 2, 0, 0, -2, 2, 0xa9a59c);
      for (let y = 1; y <= 3; y++) ring(2, y, (x, z) => (z === 2 && x === 0 && y <= 2 ? 0x4a3324 : y === 2 && (Math.abs(x) === 2 || z === -2) && (x + z) % 2 === 0 ? 'glow' : (x + y + z) % 2 ? 0xe9e4da : 0xd9d3c7));
      for (const x of [-2, 2]) for (let y = 1; y <= 3; y++) out.push([x, y, 3, 0xf3efe6]);
      box(-2, 2, 4, 4, -2, 3, 0x2c3e66);
      box(-1, 1, 5, 5, -1, 2, 0x2c3e66);
      out.push([0, 6, 0, 0x8f989f], [0, 7, 0, 0x8f989f], [0, 8, 0, 0xc8402f], [0, 3, 3, 'glow']);
      break;
    case 'granary':
      for (let y = 0; y < 6; y++) ring(1, y, (x, z) => (y === 0 && z === 1 && x === 0 ? 0x4a3324 : (y % 2 ? 0xc9955a : 0xb5824a)));
      box(-1, 1, 6, 6, -1, 1, 0xd9493f);
      out.push([0, 7, 0, 0xd9493f], [0, 8, 0, 0xe8c45a]);
      break;
    case 'lighthouse':
      for (let y = 0; y < 9; y++) ring(1, y, () => (Math.floor(y / 2) % 2 ? 0xd9493f : 0xf3efe6));
      box(-1, 1, 9, 9, -1, 1, 0x2c3e66);
      out.push([0, 10, 0, 'glow'], [0, 11, 0, 0x2c3e66]);
      break;
    case 'markethall':
      box(-2, 2, 0, 0, -2, 2, 0xa9a59c);
      for (const x of [-2, 2]) for (const z of [-2, 2]) for (let y = 1; y <= 3; y++) out.push([x, y, z, 0x8a5a33]);
      for (let x = -2; x <= 2; x++) for (let z = -2; z <= 2; z++) out.push([x, 4, z, (x + 2) % 2 ? 0xf3efe6 : 0x2f8f6a]);
      box(-1, 1, 5, 5, -1, 1, 0x2f8f6a);
      out.push([-1, 1, 0, 0xb98349], [1, 1, 0, 0xb98349], [0, 1, -1, 0xe8c45a], [0, 1, 1, 'glow']);
      break;
    case 'harbor':
      // Boards only where there's no land at deck height (the coast grew under the inner end): no doubled faces.
      for (let z = 1; z <= 7; z++) for (let x = -2; x <= 2; x++) if ((Math.abs(x) < 2 || z % 2) && (world.heights[b.x + x]?.[b.z - z] ?? 0) < b.y) out.push([x, -1, -z, z % 2 ? 0xb98349 : 0x93623a]);
      for (let y = 0; y < 6; y++) out.push([2, y, -2, 0xf2c230]);
      for (let z = 2; z <= 5; z++) out.push([2, 6, -z, 0xf2c230]);
      out.push([2, 5, -5, 0x2a2a2a], [-1, 0, -2, 0x7a4a26], [-1, 1, -2, 0x7a4a26], [0, 0, -3, 0x8a5a33], [-2, 0, 0, 'glow']);
      break;
    // ---------- Month two ----------
    case 'customs':
      // A harbor office: stone ground floor, white upper floor, blue roof and a flag.
      for (let y = 0; y < 2; y++) ring(1, y, (x, z) => (y === 0 && z === 1 && x === 0 ? 0x4a3324 : y === 1 && z === 1 && x !== 0 ? 'glow' : (x + z + y) % 2 ? 0x8e939a : 0x767b83));
      for (let y = 2; y < 4; y++) ring(1, y, (x, z) => (y === 3 && z !== 0 && x === 0 ? 'glow' : (x + y) % 2 ? 0xf3efe6 : 0xe9e4da));
      box(-1, 1, 4, 4, -1, 1, 0x2c5f9e);
      out.push([0, 5, 0, 0x2c5f9e], [1, 5, -1, 0x8f989f], [1, 6, -1, 0x8f989f], [1, 7, -1, 0x8f989f], [1, 7, 0, 0xf3efe6]);
      break;
    case 'courthouse':
      // Columns under a stone pediment, steps in front, a lit doorway.
      box(-1, 1, 0, 0, -1, 1, 0xd9d3c7);
      for (const x of [-1, 1]) for (const z of [-1, 1]) for (let y = 1; y <= 3; y++) out.push([x, y, z, 0xf3efe6]);
      out.push([0, 1, -1, 0xc9c3b6], [0, 2, -1, 0xc9c3b6], [0, 3, -1, 0xc9c3b6], [0, 1, 0, 'glow'], [0, 2, 0, 0xe9e4da]);
      box(-1, 1, 4, 4, -1, 1, 0xa9a59c);
      box(-1, 1, 5, 5, 0, 0, 0xa9a59c);
      out.push([0, 6, 0, 0xa9a59c], [0, 1, 2, 0xd9d3c7]);
      break;
    case 'exchange':
      // A trading hall: timber frame, a lit price board and a green copper roof.
      for (let y = 0; y < 3; y++) ring(1, y, (x, z) => (y === 0 && z === 1 && x === 0 ? 0x4a3324 : y === 1 && z === 1 ? 'glow' : (x + y + z) % 2 ? 0x9c6b3f : 0x8a5a33));
      box(-1, 1, 3, 3, -1, 1, 0x3f9a7a);
      box(-1, 1, 4, 4, 0, 0, 0x3f9a7a);
      out.push([0, 5, 0, 0xe8c45a]);
      break;
    case 'observatory':
      // A round white tower with a dark dome and a lit viewing slit.
      for (let y = 0; y < 5; y++) ring(1, y, (x, z) => (y === 4 && z === -1 && x === 0 ? 'glow' : Math.abs(x) === 1 && Math.abs(z) === 1 ? (y < 2 ? 0x8e939a : 0xe9e4da) : (y + x) % 2 ? 0xf3efe6 : 0xe9e4da));
      box(-1, 1, 5, 5, -1, 1, 0x2c3e66);
      out.push([0, 6, 0, 0x2c3e66], [0, 6, -1, 0x8f989f], [0, 7, -1, 0x8f989f], [0, 5, 2, 'glow']);
      break;
    case 'bridge': {
      // A timber deck straight out over the water to the islet, with rails and stone piers.
      const d = world.islet?.bridge;
      if (!d) break;
      for (let X = d.x0; X <= d.x1; X++) {
        const dx = X - b.x;
        for (const dz of [-1, 0, 1]) out.push([dx, -1, d.z - b.z + dz, (X + dz) % 2 ? 0xb98349 : 0x93623a]);
        for (const dz of [-1, 1]) out.push([dx, 0, d.z - b.z + dz, X % 3 === 0 ? 0x6b4423 : 0x8a5a33]);
        if (X % 3 === 0) for (let y = -2; y >= -3; y--) out.push([dx, y, d.z - b.z, 0x8e939a]);
      }
      for (const X of [d.x0, d.x1]) for (const dz of [-1, 1]) out.push([X - b.x, 1, d.z - b.z + dz, 0x6b4423], [X - b.x, 2, d.z - b.z + dz, 'glow']);
      break;
    }
    case 'monument': {
      box(-1, 1, 0, 1, -1, 1, 0xa9a59c);
      box(-1, 1, 2, 2, -1, 1, 0xd9d3c7);
      const founders = [['bruno', -1, -1], ['felix', 1, -1], ['penny', -1, 1], ['bea', 1, 1]];
      for (const [id, x, z] of founders) {
        const c = new THREE.Color(agents.get(id)?.data.color || '#c9a24a').getHex();
        out.push([x, 3, z, c], [x, 4, z, c]);
      }
      out.push([0, 3, 0, 'glow'], [0, 4, 0, 0xf5c66b], [0, 5, 0, 0xf5c66b]);
      break;
    }
  }
  return out.sort((p, q) => p[1] - q[1]);
}

function makeBuildingMesh(b, level) {
  const blocks = blueprint(b, level);
  const solid = blocks.filter((k) => k[3] !== 'glow');
  const glowBlocks = blocks.filter((k) => k[3] === 'glow');
  // Foundation down to the ground, so buildings on uneven plots never float
  const found = [];
  const r = b.kind === 'project' && ['townhall', 'markethall'].includes(b.type) ? 2 : 1;
  if (b.type !== 'harbor' && b.type !== 'bridge')
    for (let dx = -r; dx <= r; dx++)
      for (let dz = -r; dz <= r; dz++) {
        const h = world.heights[b.x + dx]?.[b.z + dz] ?? b.y;
        for (let y = h + 1; y <= b.y; y++) found.push([dx, y - b.y - 1, dz, 0x8e939a]);
      }
  const all = [...found, ...solid];
  const mesh = new THREE.InstancedMesh(bGeo, new THREE.MeshStandardMaterial({ roughness: 0.85 }), Math.max(1, all.length));
  const m = new THREE.Matrix4(), c = new THREE.Color();
  all.forEach(([dx, dy, dz, col], i) => {
    mesh.setMatrixAt(i, m.makeTranslation(b.x + dx, b.y + 1 + dy + 0.5, b.z + dz));
    mesh.setColorAt(i, c.setHex(col));
  });
  mesh.castShadow = mesh.receiveShadow = true;
  const glow = new THREE.InstancedMesh(bGeo, new THREE.MeshStandardMaterial({ color: 0xffe2a8, emissive: 0xffb050, emissiveIntensity: 0.4 }), Math.max(1, glowBlocks.length));
  glowBlocks.forEach(([dx, dy, dz], i) => glow.setMatrixAt(i, m.makeTranslation(b.x + dx, b.y + 1 + dy + 0.5, b.z + dz)));
  glow.count = 0;
  // Blocks below this level's new floors are already standing
  const prevTop = b.kind === 'private' ? (level - 1) * 2 : -99;
  const nBase = found.length + solid.filter((k) => k[1] < prevTop).length;
  return { mesh, glow, n: all.length, nBase, ng: glowBlocks.length, top: Math.max(...blocks.map((k) => k[1]), 2) };
}

function syncBuildings(list) {
  if (!world) return;
  for (const b of list) {
    let rec = builtMeshes.get(b.id);
    if (rec && rec.level !== b.level) {
      scene.remove(rec.mesh, rec.glow);
      rec.mesh.dispose?.();
      rec.glow.dispose?.();
      Object.assign(rec, makeBuildingMesh(b, b.level), { level: b.level, shown: 0, done: false });
      scene.add(rec.mesh, rec.glow);
    }
    if (!rec) {
      rec = { ...makeBuildingMesh(b, b.level), level: b.level, shown: 0 };
      const sign = document.createElement('div');
      sign.className = 'tag place';
      $('#bubbles').appendChild(sign);
      rec.sign = sign;
      rec.pos = new THREE.Vector3(b.x, b.y + 4, b.z);
      scene.add(rec.mesh, rec.glow);
      builtMeshes.set(b.id, rec);
      places.push({ el: sign, pos: rec.pos, maxDist: b.kind === 'project' ? 80 : 30 });
      if (b.type === 'lighthouse') {
        rec.beam = new THREE.SpotLight(0xfff1c4, 0, 70, 0.22, 0.5, 1);
        rec.beam.position.set(b.x, b.y + 11.6, b.z);
        rec.beam.target.position.set(b.x + 30, b.y, b.z);
        scene.add(rec.beam, rec.beam.target);
      }
    }
    rec.b = b;
    const owner = b.owner ? agents.get(b.owner)?.data.name ?? b.owner : null;
    const label = b.kind === 'project' ? PROJECT_LABEL[b.type] : `${owner}'s ${b.type}${b.level > 1 ? ` L${b.level}` : ''}`;
    if (rec.sign.textContent !== label) rec.sign.textContent = label;
    rec.pos.y = b.y + rec.top + 2.6;
    const shown = Math.ceil(rec.nBase + (rec.n - rec.nBase) * b.progress);
    if (shown > rec.shown) {
      if (rec.shown) burst(new THREE.Vector3(b.x, b.y + 1.5 + b.progress * rec.top, b.z), 0xd9b07a, 6, 2.5, -8, 0.6);
      rec.shown = shown;
    }
    rec.mesh.count = shown;
    rec.glow.count = b.progress >= 0.6 ? rec.ng : 0;
    if (b.progress >= 1 && !rec.done) {
      rec.done = true;
      if (rec.everSeen) {
        burst(new THREE.Vector3(b.x, b.y + rec.top, b.z), 0xffd36b, 40, 6, -7, 1.2, 1.2);
        sound.cheer();
      }
    }
    rec.everSeen = true;
  }
}
function stepBuildings(t) {
  const nightGlow = clamp01((nightness - 0.15) * 1.5);
  for (const rec of builtMeshes.values()) {
    rec.glow.material.emissiveIntensity = 0.4 + nightGlow * 1.3;
    if (rec.done && rec.b.type === 'workshop' && Math.random() < 0.15) {
      burst(new THREE.Vector3(rec.b.x + 1, rec.b.y + rec.top + 2.2, rec.b.z - 1), 0xb8bcc2, 1, 0.5, 1.5, 2.2, 2.6);
    }
    if (rec.beam) {
      rec.beam.intensity = rec.done ? nightGlow * 60 : 0;
      const a = t * 0.8;
      rec.beam.target.position.set(rec.b.x + Math.cos(a) * 30, rec.b.y, rec.b.z + Math.sin(a) * 30);
    }
  }
}

// ---------- Roadmap ----------
let rmCache = '';
function until(days, dayMs) {
  const ms = Math.max(0, days * dayMs);
  const h = ms / 3_600_000;
  if (h >= 48) return `in ${Math.round(h / 24)} days`;
  if (h >= 1) return `in ${Math.floor(h)}h ${Math.round((h % 1) * 60)}m`;
  if (ms >= 60_000) return `in ${Math.round(ms / 60_000)} min`;
  return `in ${Math.max(1, Math.round(ms / 1000))}s`;
}
function renderRoadmap(state) {
  if (!state.eras) return;
  const now = state.day - 1 + (state.dayProgress || 0);
  const next = state.eras.find((e) => !e.unlocked);
  $('#rm-day').textContent = `Day ${state.day}`;
  // An earned unlock shows how far the economy has got (GDP, buildings, a project's funding).
  const pr = next?.progress;
  const bar = pr && pr.pct < 100 ? `<div class="rm-progress"><div class="row"><span>${pr.kind === 'gdp' ? `GDP ${fmt(pr.have)} of ${fmt(pr.need)}` : pr.kind === 'buildings' ? `${pr.have} of ${pr.need} buildings` : 'Waiting on a project'}</span><span>${pr.pct}%</span></div><div class="bar"><div style="width:${pr.pct}%"></div></div></div>` : '';
  const vote = (state.council || []).find((v) => v.open);
  const voteHtml = vote ? `<div class="rm-vote"><b>The council is voting</b>${vote.options.map((o) => `${PROJECT_LABEL[o] || o} ${vote.ballots.filter((b) => b.for === o).length}`).join(' · ')}</div>` : '';
  const nextHtml = (next
    ? `<b>Next · day ${next.day + 1}${next.after ? '+' : ''} · ${next.at && Date.parse(next.at) > Date.now() ? `opens ${new Date(next.at).toLocaleString([], { weekday: 'short', hour: 'numeric', minute: '2-digit' })}` : next.day > now ? until(next.day - now, state.dayMs) : next.after ? 'once it\'s ready' : 'waiting on the economy'}</b>${next.title}: ${next.summary}${bar}`
    : '<b>The city stands</b>Two months told. The economy keeps running on its own.') + voteHtml;
  // Two tabs: this month's story (with a progress bar on every unlock the economy still has to earn), and
  // month one's, kept short and out of the way.
  const month = rmMonth;
  const bar2 = (e) => {
    const p = e.progress;
    if (!p || e.unlocked) return '';
    if (p.pct >= 100) return '<div class="rm-ready">Earned · opens on its day</div>';
    const what = p.kind === 'gdp' ? `GDP ${fmt(p.have)} / ${fmt(p.need)}` : p.kind === 'buildings' ? `${p.have} / ${p.need} buildings` : 'project under way';
    return `<div class="rm-progress"><div class="row"><span>${what}</span><span>${p.pct}%</span></div><div class="bar"><div style="width:${p.pct}%"></div></div></div>`;
  };
  const shown = state.eras.filter((e) => e.id !== 'genesis' && (month === 1 ? e.day < 31 : e.day >= 31));
  const list = shown.map((e) =>
    `<li class="${e.unlocked ? 'done' : e === next ? 'next' : ''}"><span class="d">D${e.day + 1}${e.after ? '+' : ''}</span><span>${e.title}${month === 2 ? bar2(e) : ''}</span></li>`).join('') +
    (month === 2 ? '<li class="more"><span class="d">D61+</span><span>To be continued…</span></li>' : '');
  const M1 = ['townhall', 'granary', 'lighthouse', 'markethall', 'harbor', 'monument'];
  const projects = (state.projects || []).filter((p) => (month === 1) === M1.includes(p.id)).map((p) => {
    const pct = p.status === 'done' ? 100 : Math.min(100, Math.round((p.funded / p.need) * 100));
    const status = p.status === 'done' ? 'built' : p.status === 'funding' ? `${fmt(p.funded)} / ${fmt(p.need)}` : 'funded · building';
    return `<div class="proj ${p.status === 'done' ? 'done' : ''}"><div class="row"><span>${p.label}</span><span>${status}</span></div><div class="bar"><div style="width:${pct}%"></div></div></div>`;
  }).join('');
  const html = nextHtml + '|' + list + '|' + projects;
  if (html === rmCache) return;
  rmCache = html;
  $('#rm-next').innerHTML = nextHtml;
  $('#rm-list').innerHTML = list;
  $('#rm-projects').innerHTML = projects;
}
let rmMonth = 2;
try { if (localStorage.getItem('insula-rm-month') === '1') rmMonth = 1; } catch {}
for (const b of document.querySelectorAll('#rm-tabs button')) {
  b.classList.toggle('on', Number(b.dataset.m) === rmMonth);
  b.addEventListener('click', () => {
    rmMonth = Number(b.dataset.m);
    try { localStorage.setItem('insula-rm-month', String(rmMonth)); } catch {}
    for (const x of document.querySelectorAll('#rm-tabs button')) x.classList.toggle('on', x === b);
    rmCache = '';
    if (latest) renderRoadmap(latest);
  });
}
$('#rm-toggle').addEventListener('click', () => {
  const r = $('#roadmap');
  const mobile = matchMedia('(max-width: 900px)').matches;
  r.classList.toggle(mobile ? 'open-mobile' : 'collapsed');
  $('#rm-toggle').setAttribute('aria-expanded', mobile ? r.classList.contains('open-mobile') : !r.classList.contains('collapsed'));
});

let bannerTimer = null;
function banner(icon, title, sub) {
  const el = $('#banner');
  delete el.dataset.action;
  el.innerHTML = `<span class="b-icon">${icon}</span><div><div class="b-title"></div><div class="b-sub"></div></div>`;
  el.querySelector('.b-title').textContent = title;
  el.querySelector('.b-sub').textContent = sub;
  el.classList.remove('show');
  void el.offsetWidth;
  el.classList.add('show');
  clearTimeout(bannerTimer);
  bannerTimer = setTimeout(() => el.classList.remove('show'), 6500);
}

// The festival fireworks: a 90-second show over the market and the Founders Monument, rockets rising on
// spark trails, bursting in colour with crackle, building to a finale. The sky dims to night while it runs.
const FW_COLORS = [0xff5a5a, 0xffd34a, 0xccff00, 0x5ab8ff, 0xd77bff, 0xffffff, 0xff9a3c, 0x7affd6];
let fwShow = null; // { start, end }
// A round firework burst: sparks fly out evenly in every direction (burst() above sprays upward, for dust).
function fwBurst(pos, color, n, speed, life, scale) {
  for (let i = 0; i < n && particles.length < MAX_P; i++) {
    const u = Math.random() * 2 - 1, th = Math.random() * Math.PI * 2, r = Math.sqrt(1 - u * u);
    const sp = speed * (0.8 + Math.random() * 0.25);
    particles.push({
      p: pos.clone(), life: life * (0.8 + Math.random() * 0.3), max: life, gravity: -1.6, scale,
      v: new THREE.Vector3(r * Math.cos(th) * sp, u * sp, r * Math.sin(th) * sp),
      c: new THREE.Color(color).multiplyScalar(1.0 + Math.random() * 0.5),
    });
  }
}
let fwSeen = false;
// Pages opened within an hour of the festival unlock (or with #fireworks in the address) get the show too.
function showWhenReady(tries = 0) {
  if (world) { fireworks(); return; }
  if (tries < 40) setTimeout(() => showWhenReady(tries + 1), 500);
}
if (location.hash === '#fireworks') { fwSeen = true; setTimeout(() => showWhenReady(), 2500); }
window.__insulaFireworks = (ms) => fireworks(ms); // for recording clips
function rocket(center, spread, big = false) {
  const from = new THREE.Vector3(center.x + (Math.random() - 0.5) * spread, 2, center.z + (Math.random() - 0.5) * spread);
  const top = 15 + Math.random() * 9 + (big ? 4 : 0);
  const color = FW_COLORS[Math.floor(Math.random() * FW_COLORS.length)];
  const color2 = Math.random() < 0.35 ? FW_COLORS[Math.floor(Math.random() * FW_COLORS.length)] : color;
  const rise = 900 + Math.random() * 300;
  const steps = 6;
  for (let k = 0; k < steps; k++) {
    setTimeout(() => {
      const p = from.clone(); p.y = 2 + (top - 2) * ((k + 1) / steps);
      burst(p, 0xffc070, 2, 0.3, -1, 0.22, 2.4);
    }, (rise * k) / steps);
  }
  setTimeout(() => {
    const p = from.clone(); p.y = top;
    const n = big ? 190 : 130;
    fwBurst(p, color, Math.round(n * 0.8), big ? 12 : 9, 2.0, big ? 3.6 : 3.2);
    fwBurst(p, color2, Math.round(n * 0.45), big ? 6.5 : 5, 2.3, 2.8);
    sound.thunk(big ? 0.9 : 0.55);
    setTimeout(() => { fwBurst(p, 0xfff4d0, 30, 4, 0.5, 1.8); sound.swish(0.4); }, 450 + Math.random() * 300);
  }, rise);
}
function fireworks(durationMs = 90_000) {
  if (!world) return;
  const m = world.places.market;
  const mon = world.places.monument || world.places.plaza || m;
  const centers = [new THREE.Vector3(m.x, 0, m.z), new THREE.Vector3(mon.x, 0, mon.z)];
  const start = performance.now();
  fwShow = { start, end: start + durationMs };
  sound.cheer();
  let t = 0;
  while (t < durationMs) {
    const finale = t > durationMs - 15_000;
    const at = t;
    const n = finale ? 3 + Math.floor(Math.random() * 3) : (Math.random() < 0.25 ? 2 : 1);
    for (let i = 0; i < n; i++) setTimeout(() => rocket(centers[Math.floor(Math.random() * 2)], finale ? 34 : 26, finale && Math.random() < 0.5), at + i * 140);
    if (finale && Math.random() < 0.3) setTimeout(() => sound.cheer(), at);
    t += finale ? 420 : 700 + Math.random() * 900;
  }
  setTimeout(() => { for (let i = 0; i < 7; i++) setTimeout(() => rocket(centers[i % 2], 20, true), i * 90); sound.cheer(); }, durationMs);
}
// Lantern night (Day 60): paper lanterns lifted off the water around the Civic Quay and the islet, drifting up
// and away over two minutes. Reuses the fireworks' night-sky override.
const LANTERN_N = 220;
let lanternMesh = null, lanternSeeds = null, lanternShow = null, lanternSeen = false;
function lanternNight(durationMs = 120_000) {
  if (!world) return;
  if (!lanternMesh) {
    lanternMesh = new THREE.InstancedMesh(new RoundedBoxGeometry(0.75, 0.95, 0.75, 1, 0.14), new THREE.MeshStandardMaterial({ color: 0xffb35c, emissive: 0xff8a2a, emissiveIntensity: 1.6, roughness: 0.6 }), LANTERN_N);
    lanternMesh.frustumCulled = false;
    scene.add(lanternMesh);
  }
  const q = world.places.quay || world.places.market, isle = world.islet || q;
  lanternSeeds = Array.from({ length: LANTERN_N }, (_, i) => {
    const c = i % 3 === 0 ? isle : q;
    return { x: c.x + (Math.random() - 0.5) * 22, z: c.z + (Math.random() - 0.5) * 16, at: Math.random() * durationMs * 0.75, rise: 0.9 + Math.random() * 0.8, sway: Math.random() * 6.28, drift: (Math.random() - 0.3) * 0.6 };
  });
  const start = performance.now();
  lanternShow = { start, end: start + durationMs };
  fwShow = { start, end: start + durationMs }; // night sky while they rise
  sound.cheer();
}
function stepLanterns(t) {
  if (!lanternShow || !lanternMesh) return;
  const now = performance.now(), since = now - lanternShow.start;
  if (now > lanternShow.end + 30_000) { lanternMesh.count = 0; lanternShow = null; return; }
  const m = new THREE.Matrix4();
  let n = 0;
  for (const s of lanternSeeds) {
    const age = (since - s.at) / 1000;
    if (age < 0) continue;
    const y = world.waterLevel + 1.2 + age * s.rise;
    if (y > 60) continue;
    m.makeTranslation(s.x + Math.sin(t * 0.6 + s.sway) * 0.4 + age * s.drift, y, s.z + Math.cos(t * 0.5 + s.sway) * 0.4 + age * 0.15);
    lanternMesh.setMatrixAt(n++, m);
  }
  lanternMesh.count = n;
  lanternMesh.instanceMatrix.needsUpdate = true;
  lanternMesh.material.emissiveIntensity = 1.4 + Math.sin(t * 3) * 0.15;
}
if (location.hash === '#lanterns') { lanternSeen = true; setTimeout(function go(k = 0) { if (world) lanternNight(); else if (k < 40) setTimeout(() => go(k + 1), 500); }, 2500); }
window.__insulaLanterns = (ms) => lanternNight(ms);
window.__insulaFly = (x, z, d) => flyTo(x, z, d);
window.__insulaView = () => ({ target: controls.target.toArray().map((v) => +v.toFixed(1)), camera: camera.position.toArray().map((v) => +v.toFixed(1)), autoRotate: controls.autoRotate }); // for testing the controls

// Sky override while the show runs: eases to night over 4 seconds, back after the show.
function fireworksSky(dayT) {
  if (!fwShow) return dayT;
  const now = performance.now();
  if (now > fwShow.end + 9000) { fwShow = null; return dayT; }
  const k = Math.min(1, (now - fwShow.start) / 4000) * Math.min(1, Math.max(0, (fwShow.end + 9000 - now) / 4000));
  const target = 0.86;
  if (dayT > 0.7 && dayT < 0.97) return dayT;
  const from = dayT < 0.5 ? dayT : dayT;
  return from + (target - from) * k;
}

// ---------- Market ticker ----------
let tickerHtml = '';
function change(item) {
  const pct = item.prev ? ((item.last - item.prev) / item.prev) * 100 : 0;
  if (Math.abs(pct) < 0.05) return '<i class="flat">— 0.0%</i>';
  return pct > 0 ? `<i class="up">▲ ${pct.toFixed(1)}%</i>` : `<i class="down">▼ ${Math.abs(pct).toFixed(1)}%</i>`;
}
function renderTicker(state) {
  const m = state.market;
  if (!m) return;
  const ranked = [...state.agents].sort((x, y) => y.balance - x.balance);
  const items = [
    `<b>Ore</b> ${m.ore.last} ${change(m.ore)}`,
    `<b>Fish</b> ${m.fish.last} ${change(m.fish)}`,
    `<b>Wood</b> ${m.wood.last} ${change(m.wood)}`,
    `<b>Decisions</b> ${fmt(state.decisions ?? 0)}`,
    `<b>Humans in the loop</b> 0`,
    `<b>Loan book</b> ${fmt(state.economy?.loanBook ?? 0)}`,
    `<b>Thefts</b> ${state.economy?.thefts ?? 0}`,
    `<b>Taxes</b> ${fmt(state.economy?.taxes ?? 0)}`,
    `<b>Defaults</b> ${state.economy?.defaults ?? 0}`,
    `<b>Buildings</b> ${state.economy?.built ?? 0}`,
    `<b>GDP</b> ${fmt(m.gdp)}`,
    `<b>Trades</b> ${fmt(m.trades)}`,
    `<b>Richest</b> ${ranked[0].name} ${fmt(ranked[0].balance)}`,
    `<b>Poorest</b> ${ranked[ranked.length - 1].name} ${fmt(ranked[ranked.length - 1].balance)}`,
    `<b>Bank reserve</b> ${fmt(state.bank.balance)}`,
    `<b>Population</b> ${state.agents.length}`,
  ].map((x) => `<span>${x}</span>`).join('');
  if (items === tickerHtml) return;
  tickerHtml = items;
  $('#ticker .track').innerHTML = items + items;
}

// How loud a sound at this spot should be, given where the camera is.
function earVolume(p) {
  const d = camera.position.distanceTo(p);
  return Math.max(0, Math.min(1, 1.4 - d / 45));
}

$('#sound').addEventListener('click', async (ev) => {
  ev.stopPropagation();
  const on = await sound.toggle();
  $('#sound').textContent = on ? 'Sound on' : 'Sound off';
  $('#sound').classList.toggle('active', on);
});

// ---------- Render loop ----------
const tmp = new THREE.Vector3();
// Labels only show when the camera is close enough to read them, so a busy town doesn't turn into a word cloud.
function project(v, el, dy = 0, maxDist = Infinity) {
  const near = camera.position.distanceTo(v) < maxDist;
  tmp.copy(v);
  tmp.y += dy;
  tmp.project(camera);
  const visible = near && tmp.z < 1 && Math.abs(tmp.x) < 1.1 && Math.abs(tmp.y) < 1.1;
  el.style.visibility = visible ? 'visible' : 'hidden';
  el.style.left = `${(tmp.x * 0.5 + 0.5) * innerWidth}px`;
  el.style.top = `${(-tmp.y * 0.5 + 0.5) * innerHeight}px`;
}

// Place labels give way to the animals' name tags (and to each other) instead of printing on top of them.
let declutterN = 0;
function declutter() {
  const taken = [];
  const rect = (el) => {
    const x = parseFloat(el.style.left), y = parseFloat(el.style.top), w = el.offsetWidth, h = el.offsetHeight;
    return { l: x - w / 2 - 4, r: x + w / 2 + 4, t: y - h - 2, b: y + 2 };
  };
  const hits = (q) => taken.some((o) => q.l < o.r && q.r > o.l && q.t < o.b && q.b > o.t);
  for (const rec of agents.values()) if (rec.tag.style.visibility === 'visible') taken.push(rect(rec.tag));
  for (const p of places) {
    if (p.el.style.visibility !== 'visible') continue;
    const q = rect(p.el);
    // only the text line at the bottom matters (the thin pointer line above it can cross things)
    q.t = q.b - 18;
    const clash = hits(q);
    p.el.classList.toggle('clash', clash);
    if (!clash) taken.push(q);
  }
}

// ---------- Rain ----------
// Showers come and go on a shared schedule (from the clock, so every viewer sees the same weather): the day is
// cut into 12-minute windows and about one in five is rainy, fading in and out over a minute. #rain forces it on.
const RAIN_WINDOW = 12 * 60 * 1000;
// The island's own weather (month two: the storm, then winter) overrides the passing showers.
function weatherKind() {
  if (location.hash === '#snow') return 'winter';
  const w = latest?.weather;
  return w && w.until > Date.now() ? w.kind : null;
}
function rainAmount() {
  if (location.hash === '#rain') return 1;
  if (location.hash === '#dry') return 0;
  const wk = weatherKind();
  if (wk === 'storm') return 1;
  if (wk === 'winter') return 0.7;
  const now = Date.now(), w = Math.floor(now / RAIN_WINDOW);
  const h = (Math.imul(w ^ 0x5bd1e995, 2654435761) >>> 0) % 100;
  if (h >= 20) return 0;
  const into = (now % RAIN_WINDOW) / 60000, left = RAIN_WINDOW / 60000 - into;
  return clamp01(Math.min(into, left)); // ramps over the first and last minute
}
const RAIN_N = 4500, RAIN_BOX = { w: 60, h: 30 };
const rain = (() => {
  const pos = new Float32Array(RAIN_N * 6), seeds = [];
  for (let i = 0; i < RAIN_N; i++) seeds.push([Math.random() - 0.5, Math.random(), Math.random() - 0.5, 0.8 + Math.random() * 0.5]);
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  const mat = new THREE.LineBasicMaterial({ color: 0xb9d3ea, transparent: true, opacity: 0, depthWrite: false });
  const lines = new THREE.LineSegments(geo, mat);
  lines.frustumCulled = false;
  lines.visible = false;
  scene.add(lines);
  return { lines, pos, seeds, t: 0, level: 0 };
})();
const RAIN_GREY = new THREE.Color(0x8d99a6);
function applyRain(target, dt) {
  rain.level += (target - rain.level) * Math.min(1, dt * 0.8);
  const r = rain.level;
  rain.lines.visible = r > 0.02;
  scene.fog.near = 70 - 40 * r;
  scene.fog.far = 210 - 95 * r;
  if (r < 0.005) return;
  // The weather: dimmer sun, greyer sky and fog, shorter view.
  sun.intensity *= 1 - 0.78 * r;
  hemi.intensity *= 1 - 0.3 * r;
  renderer.toneMappingExposure *= 1 - 0.12 * r;
  skyUniforms.top.value.lerp(RAIN_GREY, 0.55 * r);
  skyUniforms.horizon.value.lerp(RAIN_GREY, 0.6 * r);
  scene.fog.color.copy(skyUniforms.horizon.value);
  // The drops: slanted streaks falling through a box that follows the camera's focus.
  rain.t += dt;
  // Winter falls as slow, drifting snow; the storm as heavy, wind-blown rain.
  const wk = weatherKind();
  const snow = wk === 'winter';
  rain.lines.material.color.setHex(snow ? 0xffffff : 0xb9d3ea);
  const c = controls.target, p = rain.pos, fall = snow ? 4.5 : wk === 'storm' ? 34 : 28, len = snow ? 0.45 : 1.3, wind = snow ? 0.9 : wk === 'storm' ? 0.6 : 0.25;
  rain.seeds.forEach(([sx, sy, sz, sp], i) => {
    const y = (((sy - rain.t * fall * sp / RAIN_BOX.h) % 1) + 1) % 1;
    const x = c.x + sx * RAIN_BOX.w + (1 - y) * wind * 6, z = c.z + sz * RAIN_BOX.w, top = c.y - 4 + y * RAIN_BOX.h;
    p.set([x, top, z, x - wind * len, top - len, z], i * 6);
  });
  rain.lines.geometry.attributes.position.needsUpdate = true;
  rain.lines.material.opacity = (snow ? 0.95 : 0.6) * r;
}

// ---------- Desktop navigation helpers ----------
const navKeys = new Set();
const NAV = { w: [0, 1], arrowup: [0, 1], s: [0, -1], arrowdown: [0, -1], a: [-1, 0], arrowleft: [-1, 0], d: [1, 0], arrowright: [1, 0] };
addEventListener('keydown', (e) => {
  if (walk.on || film || /input|textarea|select/i.test(document.activeElement?.tagName) || e.metaKey || e.ctrlKey || e.altKey) return;
  const k = e.key.toLowerCase();
  if (NAV[k]) { navKeys.add(k); controls.autoRotate = false; navHint?.classList.add('used'); if (k.startsWith('arrow')) e.preventDefault(); }
});
addEventListener('keyup', (e) => navKeys.delete(e.key.toLowerCase()));
addEventListener('blur', () => navKeys.clear());
let flight = null; // { from, to, t0, ms }: a smooth glide of the view's focus to a point
function flyTo(x, z, dist) {
  if (!world || walk.on || film) return;
  if (camMode !== 'orbit') document.querySelector('#cams button[data-cam="orbit"]')?.click();
  controls.autoRotate = false;
  const to = new THREE.Vector3(x, Math.max(world.waterLevel + 1, world.heights[Math.round(x)]?.[Math.round(z)] ?? 3) + 1.5, z);
  flight = { from: controls.target.clone(), to, offFrom: camera.position.clone().sub(controls.target), dist, t0: performance.now(), ms: 900 };
}
function stepNav(dt) {
  if (!world || walk.on || film) return;
  if (flight) {
    const k = Math.min(1, (performance.now() - flight.t0) / flight.ms), e = k < 0.5 ? 2 * k * k : 1 - (-2 * k + 2) ** 2 / 2;
    const off = flight.offFrom.clone();
    if (flight.dist) off.setLength(THREE.MathUtils.lerp(flight.offFrom.length(), flight.dist, e));
    controls.target.lerpVectors(flight.from, flight.to, e);
    camera.position.copy(controls.target).add(off);
    if (k >= 1) flight = null;
  }
  if (navKeys.size) {
    // Glide relative to where the camera faces, faster when zoomed out.
    const fwd = new THREE.Vector3().subVectors(controls.target, camera.position).setY(0).normalize();
    const right = new THREE.Vector3(-fwd.z, 0, fwd.x);
    let mx = 0, mz = 0;
    for (const k of navKeys) { mx += NAV[k][0]; mz += NAV[k][1]; }
    const speed = (6 + camera.position.distanceTo(controls.target) * 0.35) * dt;
    const move = right.multiplyScalar(mx).add(fwd.multiplyScalar(mz)).normalize().multiplyScalar(speed);
    if (move.lengthSq()) { controls.target.add(move); camera.position.add(move); }
  }
  // Keep the view's focus over the map.
  const lim = world.size - 4, cx = THREE.MathUtils.clamp(controls.target.x, 4, lim), cz = THREE.MathUtils.clamp(controls.target.z, 4, lim);
  if (cx !== controls.target.x || cz !== controls.target.z) {
    camera.position.x += cx - controls.target.x; camera.position.z += cz - controls.target.z;
    controls.target.x = cx; controls.target.z = cz;
  }
}
// Double-click the island to fly there.
const navRay = new THREE.Raycaster(), navPlane = new THREE.Plane(new THREE.Vector3(0, 1, 0), -3), navHit = new THREE.Vector3();
renderer.domElement.addEventListener('dblclick', (e) => {
  if (walk.on || film || !world) return;
  const r = renderer.domElement.getBoundingClientRect();
  navRay.setFromCamera(new THREE.Vector2(((e.clientX - r.left) / r.width) * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1), camera);
  if (navRay.ray.intersectPlane(navPlane, navHit)) flyTo(navHit.x, navHit.z, Math.min(40, camera.position.distanceTo(controls.target)));
});
// A small how-to for mouse users, until they've used it once.
const navHint = FINE_POINTER ? document.createElement('div') : null;
if (navHint) {
  navHint.id = 'nav-hint';
  navHint.innerHTML = '<b>Drag</b> to move · <b>Right-drag</b> to turn · <b>Scroll</b> to zoom · <b>WASD</b> to glide · <b>Double-click</b> to fly there';
  document.body.appendChild(navHint);
  setTimeout(() => navHint.classList.add('used'), 45_000);
}

// ---------- The Deep: the seabed under the island, and the dive down to it ----------
// A second world about 25 units under the water: voxel seabed, a kelp forest that sways, a coral shelf, a dark
// trench with glowing vents, light shafts from the surface, drifting marine snow, and the Lift (a column from the
// end of the pier down to the seabed) that the sea agents ride up to trade. The look follows the camera: as it
// sinks below the waterline the fog closes in and turns deep blue, the sky goes away and the lights cool.
const DEEP_COL = new THREE.Color(0x062a42), DEEP_FOG_NEAR = 3, DEEP_FOG_FAR = 62, SURFACE_FROM_BELOW = new THREE.Color(0x2f8fb8);
const deepView = { built: false, open: false, P: null, y: -24, group: null, kelp: null, kelpBase: [], snow: null, shafts: [], vents: [], cab: null, fish: null, fishBase: [], anim: null, saved: null, inside: false, u: 0 };
function seabedYc(x, z, P) {
  let y = deepView.y + Math.sin(x * 0.21) * 0.7 + Math.cos(z * 0.17) * 0.6 + Math.sin((x + z) * 0.09) * 0.9;
  const t = Math.hypot(x - P.trench.x, z - P.trench.z);
  y -= 5 * Math.exp(-(t * t) / 60);
  const r = Math.hypot(x - P.reef.x, z - P.reef.z);
  y += 3.2 * Math.exp(-(r * r) / 40);
  return y;
}
function buildDeep(view) {
  const P = view.places;
  deepView.P = P;
  deepView.y = view.y;
  const g = new THREE.Group();
  deepView.group = g;
  scene.add(g);
  const cx = P.lift.x - 8, cz = P.lift.z, R = 36;
  // Seabed: one voxel column per tile, sand to silt to the trench's black rock.
  const cols = [];
  for (let x = Math.floor(cx - R); x <= cx + R; x++) for (let z = Math.floor(cz - R); z <= cz + R; z++) {
    const d = Math.hypot(x - cx, z - cz);
    if (d > R + Math.sin(x * 1.7 + z) * 2) continue;
    cols.push([x, z, Math.round(seabedYc(x, z, P) * 2) / 2]);
  }
  const bed = new THREE.InstancedMesh(new THREE.BoxGeometry(1, 6, 1), new THREE.MeshStandardMaterial({ roughness: 0.95 }), cols.length);
  const m4 = new THREE.Matrix4(), c = new THREE.Color();
  const sand = new THREE.Color(0xb9a57a), silt = new THREE.Color(0x5f7a72), rock = new THREE.Color(0x1d2a33);
  cols.forEach(([x, z, y], i) => {
    m4.makeTranslation(x, y - 3, z);
    bed.setMatrixAt(i, m4);
    const depth = clamp01((deepView.y - 1.5 - y) / 4);
    c.copy(sand).lerp(silt, clamp01(Math.hypot(x - P.lift.x, z - P.lift.z) / 30) * 0.6 + ((x * 7 + z * 13) % 5) * 0.04).lerp(rock, depth);
    bed.setColorAt(i, c);
  });
  bed.receiveShadow = true;
  g.add(bed);
  // Kelp: tall swaying stalks of green voxels; some tips glow.
  const stalks = [];
  const plant = (cx2, cz2, n, spread, tall) => {
    for (let i = 0; i < n; i++) {
      const a = Math.random() * Math.PI * 2, r = Math.sqrt(Math.random()) * spread;
      const x = cx2 + Math.cos(a) * r, z = cz2 + Math.sin(a) * r;
      stalks.push({ x, z, y: seabedYc(x, z, P), n: Math.round(tall * (0.6 + Math.random() * 0.6)), ph: Math.random() * 6 });
    }
  };
  plant(P.kelp.x, P.kelp.z, 60, 8, 12);
  plant(P.trench.x, P.trench.z, 18, 6, 9);
  plant(P.lift.x - 4, P.lift.z + 2, 8, 4, 7);
  const segs = stalks.reduce((t, s) => t + s.n, 0);
  const kelp = new THREE.InstancedMesh(new THREE.BoxGeometry(0.34, 0.9, 0.14), new THREE.MeshStandardMaterial({ roughness: 0.7, emissive: 0x0c3a14, emissiveIntensity: 0.6 }), segs);
  let k = 0;
  for (const s of stalks) for (let j = 0; j < s.n; j++) {
    c.setHSL(0.27 + Math.random() * 0.06, 0.55, 0.22 + j / s.n * 0.18);
    if (j === s.n - 1 && Math.random() < 0.3) c.setHex(0x9dffb0);
    kelp.setColorAt(k++, c);
  }
  kelp.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
  g.add(kelp);
  deepView.kelp = kelp;
  deepView.kelpBase = stalks;
  // The coral shelf: clusters of branching coral in reef colours, gently glowing at night.
  const corals = [];
  for (let i = 0; i < 46; i++) {
    const a = Math.random() * Math.PI * 2, r = Math.sqrt(Math.random()) * 8;
    const x = P.reef.x + Math.cos(a) * r, z = P.reef.z + Math.sin(a) * r;
    const base = seabedYc(x, z, P);
    const hue = [0.95, 0.04, 0.08, 0.8, 0.52][i % 5];
    const n = 2 + Math.floor(Math.random() * 4);
    for (let j = 0; j < n; j++) corals.push({ x: x + (Math.random() - 0.5) * 0.9, z: z + (Math.random() - 0.5) * 0.9, y: base + 0.3 + j * 0.42, s: 0.5 - j * 0.07, hue });
  }
  const coral = new THREE.InstancedMesh(new RoundedBoxGeometry(1, 1, 1, 2, 0.18), new THREE.MeshStandardMaterial({ roughness: 0.5 }), corals.length);
  corals.forEach((q, i) => {
    m4.compose(new THREE.Vector3(q.x, q.y, q.z), new THREE.Quaternion().setFromEuler(new THREE.Euler(0, Math.random() * 3, (Math.random() - 0.5) * 0.5)), new THREE.Vector3(q.s, 0.5, q.s));
    coral.setMatrixAt(i, m4);
    coral.setColorAt(i, c.setHSL(q.hue, 0.9, 0.5));
  });
  g.add(coral);
  // Trench vents: glowing cracks with a light each, and bubbles rising out of them.
  for (let i = 0; i < 4; i++) {
    const x = P.trench.x + (i - 1.5) * 2.6, z = P.trench.z + Math.sin(i * 2) * 2;
    const y = seabedYc(x, z, P) + 0.15;
    const vent = part(0.7, 0.2, 0.7, 0x331100, x, y, z, { emissive: 0xff7a2a, emissiveIntensity: 2.2 });
    g.add(vent);
    const light = new THREE.PointLight(0xff8a3a, 5, 11, 1.8);
    light.position.set(x, y + 1, z);
    g.add(light);
    deepView.vents.push({ x, y, z, light, ph: i });
  }
  // The Lift: four posts and cross-braces from the pier's end down to the seabed, a cabin that rides it, and a
  // little head-frame above the water so you can see it from the island.
  const top = world.waterLevel + 4.2, bot = seabedYc(P.lift.x, P.lift.z, P);
  const postMat = { color: 0x8a96a3, metalness: 0.6, roughness: 0.4 };
  const L = new THREE.Group();
  L.position.set(P.lift.x, 0, P.lift.z);
  for (const [x, z] of [[-0.8, -0.8], [0.8, -0.8], [-0.8, 0.8], [0.8, 0.8]]) {
    const post = new THREE.Mesh(new THREE.BoxGeometry(0.16, top - bot, 0.16), new THREE.MeshStandardMaterial(postMat));
    post.position.set(x, (top + bot) / 2, z);
    L.add(post);
  }
  for (let y = bot + 1.5; y < top; y += 3) {
    for (const [x, z, w, d] of [[0, -0.8, 1.7, 0.1], [0, 0.8, 1.7, 0.1], [-0.8, 0, 0.1, 1.7], [0.8, 0, 0.1, 1.7]]) {
      const b = new THREE.Mesh(new THREE.BoxGeometry(w, 0.1, d), new THREE.MeshStandardMaterial(postMat));
      b.position.set(x, y, z);
      L.add(b);
    }
  }
  L.add(part(2.1, 0.3, 2.1, 0x2c3440, 0, top, 0, { metalness: 0.5 }));
  L.add(part(0.5, 0.5, 0.5, 0xc4d4e0, 0, top + 0.45, 0, { emissive: 0x7fe0ff, emissiveIntensity: 1.6 }));
  const cab = new THREE.Group();
  cab.add(part(1.4, 0.14, 1.4, 0xd9a441, 0, 0, 0, { metalness: 0.3 }));
  cab.add(part(1.4, 0.08, 1.4, 0xd9a441, 0, 2.2, 0, { metalness: 0.3 }));
  const lamp = part(0.3, 0.3, 0.3, 0xffffff, 0, 2.0, 0, { emissive: 0x9fe8ff, emissiveIntensity: 2 });
  cab.add(lamp);
  cab.position.y = bot + 0.2;
  L.add(cab);
  deepView.cab = cab;
  deepView.liftTop = top - 1.6;
  deepView.liftBot = bot + 0.2;
  scene.add(L); // the Lift stands in both worlds, so it isn't hidden with the seabed
  // Light shafts from the surface, swaying slowly.
  const shaftMat = new THREE.MeshBasicMaterial({ color: 0x9fdcff, transparent: true, opacity: 0.06, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide, fog: false });
  for (let i = 0; i < 9; i++) {
    const h = 30;
    const sh = new THREE.Mesh(new THREE.CylinderGeometry(0.6 + Math.random(), 2.4 + Math.random() * 2, h, 8, 1, true), shaftMat);
    const x = cx + (Math.random() - 0.5) * 44, z = cz + (Math.random() - 0.5) * 44;
    sh.position.set(x, deepView.y + h / 2 - 1, z);
    sh.rotation.z = (Math.random() - 0.5) * 0.3;
    g.add(sh);
    deepView.shafts.push({ m: sh, ph: Math.random() * 6 });
  }
  // Marine snow: slow drifting specks (and bubbles up from the vents).
  const N = 700, arr = new Float32Array(N * 3);
  for (let i = 0; i < N; i++) { arr[i * 3] = cx + (Math.random() - 0.5) * 70; arr[i * 3 + 1] = deepView.y + Math.random() * 24; arr[i * 3 + 2] = cz + (Math.random() - 0.5) * 70; }
  const sg = new THREE.BufferGeometry();
  sg.setAttribute('position', new THREE.BufferAttribute(arr, 3));
  deepView.snow = new THREE.Points(sg, new THREE.PointsMaterial({ size: 0.22, map: glowTex, color: 0xcff3ff, transparent: true, opacity: 0.55, depthWrite: false, blending: THREE.AdditiveBlending }));
  g.add(deepView.snow);
  // A school of little fish circling the kelp.
  const F = 40;
  deepView.fish = new THREE.InstancedMesh(new THREE.BoxGeometry(0.16, 0.14, 0.42), new THREE.MeshStandardMaterial({ color: 0xe8f4ff, metalness: 0.6, roughness: 0.3, emissive: 0x3a6a8a, emissiveIntensity: 0.5 }), F);
  deepView.fish.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
  for (let i = 0; i < F; i++) deepView.fishBase.push({ r: 5 + Math.random() * 4, y: 4 + Math.random() * 4, ph: Math.random() * 6.28, sp: 0.35 + Math.random() * 0.15, o: (Math.random() - 0.5) * 1.5 });
  g.add(deepView.fish);
  // Place names down here, like the island's.
  for (const k2 of ['lift', 'kelp', 'reef', 'trench']) {
    const p = P[k2];
    const el = document.createElement('div');
    el.className = 'tag place deep-place';
    el.textContent = p.label;
    $('#bubbles').appendChild(el);
    const rec = { el, pos: new THREE.Vector3(p.x, seabedYc(p.x, p.z, P) + (k2 === 'kelp' ? 12 : 4.5), p.z), label: p.label, deep: true, maxDist: 70 };
    el.classList.add('go');
    el.addEventListener('click', (ev) => { ev.stopPropagation(); diveTo(p.x, p.z); });
    places.push(rec);
  }
  deepView.built = true;
}

// The Dive button sits with the camera buttons (but isn't one: it moves the camera between the two worlds).
{
  const b = document.createElement('button');
  b.type = 'button';
  b.id = 'dive-btn';
  b.textContent = 'Dive ↓';
  b.hidden = true;
  b.title = 'Dive under the island, to the Deep';
  b.addEventListener('click', (ev) => { ev.stopPropagation(); dive(!deepView.inside); });
  $('#cams').insertBefore(b, $('#cams').children[1] || null);
}

// Fold the Deep's state into the scene: build it once, and keep the sea agents in the agents map.
function applyDeep(state) {
  const v = state.deep;
  const btn = $('#dive-btn');
  if (!v) { if (btn) btn.hidden = true; return; }
  const forced = /[?&]deep=1/.test(location.search); // preview the seabed before the era opens
  deepView.open = v.open;
  if ((v.open || forced) && !deepView.built && world) buildDeep(v);
  if (btn) btn.hidden = !(v.open || forced);
  if (!v.open) return;
  // Arriving from the hub's Dive button (/?dive): go straight down once the seabed is built.
  if (!deepView.autoDived && /[?&]dive/.test(location.search) && deepView.built) { deepView.autoDived = true; setTimeout(() => dive(true), 1200); }
  for (const a of v.agents) {
    const rec = ensureAgent(a);
    rec.data = Object.assign(rec.data, a);
    renderCard(rec);
  }
  syncCams(v.agents);
}

// The dive: the camera sinks straight down through the water to the seabed (and back up again).
function dive(down, followId) {
  if (!deepView.built) return;
  const P = deepView.P;
  $('#dive-btn')?.classList.remove('pulse');
  controls.autoRotate = false;
  if (down) {
    if (!deepView.inside) deepView.saved = { pos: camera.position.clone(), target: controls.target.clone() };
    const at = followId && agents.get(followId) ? agents.get(followId).pos : new THREE.Vector3(P.lift.x - 10, seabedYc(P.lift.x - 10, P.lift.z + 4, P) + 1.5, P.lift.z + 4);
    const tgt = new THREE.Vector3(at.x, at.y + 1.5, at.z);
    deepView.anim = diveFlight(tgt, tgt.clone().add(followId ? new THREE.Vector3(7, 3.5, 7) : new THREE.Vector3(13, 6, 9)), 4.2, true);
    if (followId) setTimeout(() => document.querySelector(`#cams [data-cam="${followId}"]`)?.click(), 4300);
  } else {
    const s = deepView.saved || { target: new THREE.Vector3(world.places.market.x, 3.5, world.places.market.z), pos: new THREE.Vector3(world.places.market.x + 34, 28, world.places.market.z + 36) };
    deepView.anim = diveFlight(s.target, s.pos, 3.6, false);
    document.querySelector('#cams [data-cam="orbit"]')?.click();
  }
  deepView.inside = down;
  const btn = $('#dive-btn');
  if (btn) btn.textContent = down ? 'Surface ↑' : 'Dive ↓';
  document.body.classList.toggle('deep', down);
}
function diveTo(x, z) {
  const P = deepView.P;
  const tgt = new THREE.Vector3(x, seabedYc(x, z, P) + 2, z);
  deepView.anim = diveFlight(tgt, tgt.clone().add(new THREE.Vector3(9, 5, 10)), 2.2, false);
}
// A camera move: straight down over the target first (so you go through the surface), then settle at the view.
function diveFlight(target, pos, secs, plunge) {
  const p0 = camera.position.clone(), t0 = controls.target.clone();
  const mid = plunge ? new THREE.Vector3(target.x + 6, world.waterLevel + 6, target.z + 8) : null;
  return { p0, t0, target, pos, mid, start: performance.now(), ms: secs * 1000 };
}

function stepDeep(dt, t) {
  if (!deepView.built) return;
  const P = deepView.P;
  // Camera flight.
  const an = deepView.anim;
  if (an) {
    const k = clamp01((performance.now() - an.start) / an.ms);
    const e = k < 0.5 ? 4 * k * k * k : 1 - Math.pow(-2 * k + 2, 3) / 2;
    if (an.mid) {
      // Two legs: over the water above the target, then down through it.
      if (e < 0.4) { const u = e / 0.4; camera.position.lerpVectors(an.p0, an.mid, u); controls.target.lerpVectors(an.t0, new THREE.Vector3(an.target.x, world.waterLevel, an.target.z), u); }
      else { const u = (e - 0.4) / 0.6; camera.position.lerpVectors(an.mid, an.pos, u); controls.target.lerpVectors(new THREE.Vector3(an.target.x, world.waterLevel, an.target.z), an.target, u); }
    } else { camera.position.lerpVectors(an.p0, an.pos, e); controls.target.lerpVectors(an.t0, an.target, e); }
    camera.lookAt(controls.target);
    if (k >= 1) deepView.anim = null;
  }
  // How far under the water the camera is: 0 above, 1 well below.
  const u = clamp01((world.waterLevel + 0.9 - camera.position.y) / 5);
  deepView.u = u;
  if (u > 0) {
    scene.fog.color.lerp(DEEP_COL, u);
    scene.fog.near = lerp(scene.fog.near, DEEP_FOG_NEAR, u);
    scene.fog.far = lerp(scene.fog.far, DEEP_FOG_FAR, u);
    hemi.color.lerp(new THREE.Color(0x6fc4ff), u);
    hemi.groundColor.setHex(0x0b2a3a);
    hemi.intensity = lerp(hemi.intensity, 1.05 * (1 - nightness * 0.75), u); // the deep goes dark at night (the lures and vents carry it)
    sun.intensity *= 1 - u * 0.7;
    if (waterMat) { waterMat.uniforms.skyCol.value.lerp(SURFACE_FROM_BELOW, u); waterMat.uniforms.night.value = Math.max(waterMat.uniforms.night.value, u * 0.5); }
  } else hemi.groundColor.setHex(0x6b7f4a);
  const under = u > 0.5;
  sky.visible = stars.visible = !under;
  if (under) rain.lines.visible = false; // no rain falling through the sea
  for (const cl of clouds) cl.visible = !under;
  if (fireflies.points) fireflies.points.visible = !under;
  scene.background = under ? scene.fog.color : null;
  controls.minDistance = under ? 4 : 7;
  controls.maxPolarAngle = Math.PI * (under ? 0.9 : 0.47); // under the water you can look up at the island
  if (waterMat) waterMat.side = u > 0 ? THREE.DoubleSide : THREE.FrontSide;
  deepView.group.visible = u > 0 || !!deepView.anim || camera.position.y < world.waterLevel + 8; // above the water it can't be seen anyway
  for (const p of places) if (p.el) p.el.classList.toggle('below', !!p.deep !== under);
  // Name tags and speech: only for whoever is on the same side of the waterline as the camera.
  for (const rec of agents.values()) {
    const hide = (rec.pos.y < world.waterLevel - 2) !== under;
    rec.tag.classList.toggle('below', hide);
    rec.bubble.classList.toggle('below', hide);
  }
  for (const a of latest?.deep?.agents || []) { const l = agents.get(a.id)?.group.userData.lure; if (l) l.glow.visible = under; } // lights cost every pixel: only where seen
  if (!deepView.group.visible) return;
  // Kelp sway.
  const m4 = new THREE.Matrix4(), q = new THREE.Quaternion(), e3 = new THREE.Euler(), v = new THREE.Vector3(), one = new THREE.Vector3(1, 1, 1);
  let i = 0;
  for (const s of deepView.kelpBase) {
    let x = s.x, y = s.y + 0.45, z = s.z;
    for (let j = 0; j < s.n; j++) {
      const bend = Math.sin(t * 0.7 + s.ph + j * 0.35) * 0.09 * (j + 1) / s.n;
      e3.set(bend * 2.2, s.ph, bend * 3);
      q.setFromEuler(e3);
      m4.compose(v.set(x, y, z), q, one);
      deepView.kelp.setMatrixAt(i++, m4);
      x += Math.sin(bend * 3) * 0.85; z += Math.sin(bend * 2.2) * 0.4; y += 0.85;
    }
  }
  deepView.kelp.instanceMatrix.needsUpdate = true;
  // Fish school.
  deepView.fishBase.forEach((f, k2) => {
    const a = t * f.sp + f.ph;
    const x = P.kelp.x + Math.cos(a) * f.r + f.o, z = P.kelp.z + Math.sin(a) * f.r, y = seabedYc(P.kelp.x, P.kelp.z, P) + f.y + Math.sin(a * 3) * 0.4;
    q.setFromEuler(e3.set(0, -a, 0));
    m4.compose(v.set(x, y, z), q, one);
    deepView.fish.setMatrixAt(k2, m4);
  });
  deepView.fish.instanceMatrix.needsUpdate = true;
  // Snow drifts down and wraps.
  const arr = deepView.snow.geometry.attributes.position.array;
  for (let k2 = 0; k2 < arr.length; k2 += 3) {
    arr[k2 + 1] -= dt * 0.25;
    arr[k2] += Math.sin(t * 0.3 + k2) * dt * 0.1;
    if (arr[k2 + 1] < deepView.y - 2) arr[k2 + 1] = deepView.y + 22;
  }
  deepView.snow.geometry.attributes.position.needsUpdate = true;
  for (const s of deepView.shafts) { s.m.material.opacity = 0.012 + (1 - nightness) * 0.022; s.m.rotation.x = Math.sin(t * 0.2 + s.ph) * 0.06; }
  for (const vnt of deepView.vents) {
    vnt.light.intensity = 4 + Math.sin(t * 3 + vnt.ph * 2) * 1.5;
    if (Math.random() < dt * 3) burst(new THREE.Vector3(vnt.x, vnt.y + 0.3, vnt.z), 0xbfefff, 1, 0.6, 3.5, 2.2, 0.8);
  }
  // The Lift's cabin follows whoever is riding it; otherwise it waits at the bottom.
  const rider = (latest?.deep?.agents || []).find((a) => a.lift);
  const rr = rider && agents.get(rider.id);
  const goal = rr ? rr.pos.y - 1.1 : deepView.liftBot;
  deepView.cab.position.y = lerp(deepView.cab.position.y, Math.max(deepView.liftBot, Math.min(deepView.liftTop, goal)), Math.min(1, dt * 4));
  // Sea agents: wings flap, lures pulse, a slow sway even when still.
  for (const a of latest?.deep?.agents || []) {
    const rec = agents.get(a.id);
    if (!rec) continue;
    const ud = rec.group.userData;
    if (ud.wings) for (const w of ud.wings) w.g.rotation.z = w.side * Math.sin(t * (a.moving ? 3.2 : 1.4)) * 0.45;
    if (ud.lure) { const p2 = 0.75 + Math.sin(t * 2.4) * 0.25; ud.lure.glow.intensity = 6 * p2; ud.lure.bulb.material.emissiveIntensity = 2.6 * p2; }
    ud.body.position.y += Math.sin(t * 1.6 + rec.pos.x) * 0.12;
    if (ud.legs && !a.moving && a.species === 'octopus') ud.legs.forEach((leg, k2) => (leg.rotation.x = Math.sin(t * 1.8 + k2) * 0.18));
  }
}

const clock = new THREE.Clock();
function frame() {
  const dt = Math.min(0.05, clock.getDelta());
  const t = clock.elapsedTime;
  const dayT = fireworksSky(timeOverride ?? (latest ? (latest.time + (performance.now() - latestAt) / SKY_MS) % 1 : 0.3));
  const hour = applyTime(dayT);
  applyRain(rainAmount(), dt);
  stepLanterns(t);
  stepNav(dt);
  if (latest) {
    const hh = Math.floor(hour), mm = Math.floor((hour - hh) * 60);
    $('#clock').textContent = `Day ${latest.day} · ${String(hh).padStart(2, '0')}:${String(mm).padStart(2, '0')}`;
  }

  for (const rec of agents.values()) {
    const a = rec.data;
    // Between ticks, keep a walking agent moving along its path instead of waiting for the next update.
    const ahead = rec.vel && a.moving ? Math.min(0.3, (performance.now() - rec.tickAt) / 1000) : 0;
    tmp.set(a.x + (ahead ? rec.vel.x * ahead : 0), a.y, a.z + (ahead ? rec.vel.z * ahead : 0));
    rec.pos.lerp(tmp, Math.min(1, dt * 8));
    // Fishing: face the nearest open water (the server's heading is just the last walking direction).
    const fishAim = a.activity === 'fishing' && !a.moving ? waterAim(a.x, a.z, a.heading) : null;
    let dh = (fishAim ? fishAim.heading : a.heading) - rec.heading;
    while (dh > Math.PI) dh -= Math.PI * 2;
    while (dh < -Math.PI) dh += Math.PI * 2;
    rec.heading += dh * Math.min(1, dt * 7);
    const g = rec.group;
    g.position.copy(rec.pos);
    g.rotation.y = rec.heading;
    const { legs, body, tail, head, eyes } = g.userData;
    const swing = a.moving ? Math.sin(t * 12) * 0.65 : 0;
    legs.forEach((leg, i) => (leg.rotation.x = i % 3 === 0 ? swing : -swing));
    body.position.y = a.moving ? Math.abs(Math.sin(t * 12)) * 0.09 : Math.sin(t * 2.2) * 0.025;
    // Moods: happy hops, angry steam and head shakes, slumped when broke or starving
    const mood = rec.mood && t - rec.mood.start < 1.6 ? rec.mood : null;
    const low = a.balance < 120 || a.hunger >= 7;
    body.rotation.y = 0;
    if (mood?.kind === 'happy') {
      const k = (t - mood.start) / 0.55;
      if (k < 2) body.position.y += Math.abs(Math.sin(k * Math.PI)) * 0.55;
      if (k < 1) body.rotation.y = k * Math.PI * 2 * (a.species === 'fox' ? 1 : 0);
      if (Math.random() < 0.25) burst(rec.pos.clone().add(new THREE.Vector3(0, 2.9, 0)), 0xffd36b, 1, 1.4, 1, 0.8, 0.8);
    }
    if (head) {
      head.rotation.z = a.say ? Math.sin(t * 7) * 0.08 : Math.sin(t * 0.8) * 0.04;
      head.rotation.y = mood?.kind === 'angry' ? Math.sin(t * 22) * 0.35 : 0;
      head.rotation.x = THREE.MathUtils.lerp(head.rotation.x, low ? 0.38 : 0, Math.min(1, dt * 3));
    }
    if (mood?.kind === 'angry' && Math.random() < 0.5) {
      const top = rec.pos.clone().add(new THREE.Vector3((Math.random() - 0.5) * 0.4, 2.6, (Math.random() - 0.5) * 0.4));
      burst(top, 0x9aa0a6, 1, 0.8, 2.5, 0.9, 2.2);
    }
    if (g.userData.beam) {
      const on = clamp01((nightness - 0.2) * 1.6);
      g.userData.beam.intensity = on * 14;
      g.userData.lamp.material.emissiveIntensity = 0.3 + on * 1.6;
    }
    // Asleep: curled low, eyes shut, slow breathing, head down.
    const asleep = a.task === 'sleeping' && !a.moving;
    rec.sleepK = THREE.MathUtils.lerp(rec.sleepK || 0, asleep ? 1 : 0, Math.min(1, dt * 2.5));
    if (rec.sleepK > 0.01) {
      body.position.y = -0.22 * rec.sleepK + Math.sin(t * 1.1 + rec.pos.x) * 0.03 * rec.sleepK;
      if (head) { head.rotation.x = THREE.MathUtils.lerp(head.rotation.x, 0.5, rec.sleepK); head.rotation.z = Math.sin(t * 0.5) * 0.03; }
    }
    const blink = (t + rec.pos.x) % 4 < 0.12;
    eyes.forEach((e) => (e.scale.y = rec.sleepK > 0.5 ? 0.08 : blink ? 0.15 : 1));
    if (tail) tail.rotation.y = Math.sin(t * 3) * 0.4;
    const tools = g.userData.tools;
    for (const [k, tl] of Object.entries(tools)) tl.g.visible = a.activity === k;
    if (a.activity === 'diving') {
      // Under the lagoon's surface, bobbing up for air now and then.
      const s = Math.sin(t * 1.3 + rec.pos.x);
      body.position.y = -0.95 + Math.max(0, s) * 0.8;
    } else if (a.activity === 'picking' && tools.picking) {
      // Reach up into the tree, then lower the basket.
      const s = Math.sin(t * 2.2 + rec.pos.x);
      tools.picking.g.rotation.x = -0.4 - Math.max(0, s) * 1.1;
      body.position.y += Math.max(0, s) * 0.06;
    } else if ((a.activity === 'mining' || a.activity === 'chopping' || a.activity === 'building' || a.activity === 'farming') && tools[a.activity]) {
      const tl = tools[a.activity];
      const s = Math.sin(t * (a.activity === 'mining' ? 5 : a.activity === 'building' ? 7 : a.activity === 'farming' ? 3.5 : 6) + rec.pos.x);
      tl.g.rotation.x = -Math.abs(s) * 1.5;
      const hit = s > 0.97;
      if (hit && !rec.swung) {
        const tip = new THREE.Vector3();
        tl.tip.getWorldPosition(tip);
        burst(tip, a.activity === 'mining' ? 0xffa63d : a.activity === 'building' ? 0xd9b07a : a.activity === 'farming' ? 0x7a5a32 : 0xc08850, 6, 3, -11, 0.45, 0.8);
        if (a.activity !== 'farming') sound.thunk(earVolume(tip));
      }
      rec.swung = hit;
    } else if (a.activity === 'fishing') {
      const rod = tools.fishing;
      rod.g.rotation.x = -0.55 + Math.sin(t * 1.5) * 0.06;
      // The bobber floats on the water surface out in front, and the line runs from the rod tip to it.
      if (!fishAim) { rod.tip.position.set(0, -1.15 + Math.sin(t * 3) * 0.05, 1.68); rod.line.position.set(0, -0.35, 1.68); rod.line.scale.set(1, 1, 1); rod.line.quaternion.identity(); }
      else {
      const reach = Math.min(fishAim.dist + 2.5, Math.max(2.4, fishAim.dist + 1.2));
      const fw = rec.heading;
      fishTmp.set(rec.pos.x + Math.sin(fw) * reach, WATER_Y() + Math.sin(t * 3 + rec.pos.x) * 0.05, rec.pos.z + Math.cos(fw) * reach);
      g.updateMatrixWorld(true);
      rod.g.worldToLocal(fishTmp);
      rod.tip.position.copy(fishTmp);
      const line = rod.line;
      fishDir.subVectors(fishTmp, ROD_TIP);
      const len = fishDir.length();
      line.position.copy(ROD_TIP).addScaledVector(fishDir, 0.5);
      line.scale.set(1, len / 1.6, 1);
      line.quaternion.setFromUnitVectors(UP, fishDir.normalize());
      }
    }
    rec.tag.classList.toggle('thinking', !!a.thinking);
    rec.tag.classList.toggle('asleep', asleep);
    rec.card.classList.toggle('asleep', a.task === 'sleeping');
    project(rec.pos, rec.tag, 2.5, 60);
    rec.zzz.hidden = !asleep || !!a.say;
    if (!rec.zzz.hidden) project(rec.pos, rec.zzz, 2.9, 60);
    if (a.say) {
      if (rec.lastSay !== a.say) {
        rec.bubble.innerHTML = `<b>${a.name}</b>`;
        rec.bubble.append(document.createTextNode(a.say));
        rec.bubble.style.animation = 'none';
        void rec.bubble.offsetWidth;
        rec.bubble.style.animation = '';
        rec.lastSay = a.say;
        sound.blip();
      }
      rec.bubble.hidden = false;
      project(rec.pos, rec.bubble, 3.15, 70);
    } else {
      rec.bubble.hidden = true;
      rec.lastSay = null;
    }
  }
  for (const p of pops) if (p.el.isConnected) project(p.rec.pos, p.el, 3.5);
  for (let i = pops.length - 1; i >= 0; i--) if (!pops[i].el.isConnected) pops.splice(i, 1);
  for (const p of places) project(p.pos, p.el, 0, walk.on ? Math.min(p.maxDist ?? 110, 24) : p.maxDist ?? 110); // on foot, only nearby signs
  if ((declutterN = (declutterN + 1) % 6) === 0) declutter();
  stepBuildings(t);

  // Atmosphere
  if (waterMat) {
    waterMat.uniforms.time.value = t;
    waterMat.uniforms.skyCol.value.copy(skyUniforms.horizon.value);
    waterMat.uniforms.sunDir.value.copy(skyUniforms.sunDir.value);
    waterMat.uniforms.sunCol.value.copy(sun.color).multiplyScalar(sun.intensity / 2.4);
    waterMat.uniforms.night.value = nightness;
  }
  for (const cl of clouds) {
    cl.position.x += cl.userData.speed * dt;
    if (cl.position.x > 140) cl.position.x = -60;
  }
  for (const p of lanterns) {
    const on = clamp01((nightness - 0.15) * 1.5);
    p.userData.light.intensity = on * 7;
    p.userData.lamp.material.emissiveIntensity = 0.4 + on * 1.6 + Math.sin(t * 9 + p.x) * 0.06 * on;
  }
  if (fireflies.points) {
    const arr = fireflies.points.geometry.attributes.position.array;
    fireflies.base.forEach(([x, y, z, ph], i) => {
      arr[i * 3] = x + Math.sin(t * 0.4 + ph) * 1.2;
      arr[i * 3 + 1] = y + Math.sin(t * 0.7 + ph * 2) * 0.5;
      arr[i * 3 + 2] = z + Math.cos(t * 0.35 + ph) * 1.2;
    });
    fireflies.points.geometry.attributes.position.needsUpdate = true;
    const m = fireflies.points.material;
    m.opacity = 0.15 + nightness * 0.85 * (0.75 + Math.sin(t * 3) * 0.25);
    m.size = (0.25 + nightness * 0.35) * (walk.on ? 0.3 : 1); // up close on foot they'd be huge blobs
    m.color.setHex(nightness > 0.4 ? 0xfff1a8 : 0xffffff);
  }
  stepFish(dt, t);
  stepParticles(dt);
  stepFlights(dt);
  sound.setNight(nightness);
  const camDist = camera.position.distanceTo(controls.target);
  const tilt = clamp01((camDist - 10) / 26) * (REDUCED ? 0.6 : 1);
  tiltH.uniforms.h.value = (tilt * 2.4) / innerWidth;
  tiltV.uniforms.v.value = (tilt * 2.4) / innerHeight;

  // A recording script can take over the camera (used to film the trailers).
  if (window.__cineCam) window.__cineCam({ camera, controls, agents, world, THREE, t, dt });
  else if (walk.on) stepWalk(dt, t);
  else if (film) filmCamera(t, dt);
  else if (camMode !== 'orbit' && agents.has(camMode)) {
    const rec = agents.get(camMode);
    controls.target.lerp(tmp.copy(rec.pos).setY(rec.pos.y + 1.2), Math.min(1, dt * 3));
    camera.position.lerp(rec.pos.clone().add(new THREE.Vector3(8, 6.5, 8)), Math.min(1, dt * 1.5));
  }
  if (!film && !walk.on && !deepView.anim) controls.update();
  stepDeep(dt, t);
  composer.render();
  requestAnimationFrame(frame);
}
frame();

// Outside validation: once an independent validator (Hey Research) has answered Insula's ERC-8004 validation
// request on-chain, a badge in the header links to the details on /verify. Read by the server from the chain.
async function loadValidation() {
  try {
    const v = await fetch('/api/validation').then((r) => r.json());
    const best = (v.validations || []).find((x) => x.response >= 50);
    const el = document.getElementById('valid-link');
    if (!best || !el) return;
    const narrow = window.innerWidth < 600;
    const when = (t) => new Date(t * 1000).toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' });
    el.textContent = narrow ? `✓ ${best.response}` : `✓ VALIDATED ${best.response}/100`;
    el.title = `${best.name || 'An outside validator'} checked on-chain that Insula shipped${best.since ? ` (${when(best.since)} to ${when(best.until)})` : ''}: ${best.response}/100. ERC-8004 validation on Robinhood Chain.`;
    el.hidden = false;
  } catch { /* the badge is optional */ }
}
loadValidation();
setInterval(loadValidation, 30 * 60_000);

// Dev-only gas alert. Turn on with insulaworld.com/?dev=1 (remembered in this browser), off with ?dev=0.
// Visitors never see it. Shows a small gas chip, and a red bar when the island's ETH for gas is running low.
(function gasWatch() {
  const q = new URLSearchParams(location.search);
  try {
    if (q.has('dev')) {
      if (q.get('dev') === '0') localStorage.removeItem('insula-dev'); else localStorage.setItem('insula-dev', '1');
      q.delete('dev');
      history.replaceState(null, '', location.pathname + (q.toString() ? `?${q}` : '') + location.hash);
    }
    if (localStorage.getItem('insula-dev') !== '1') return;
  } catch { return; }
  const el = document.createElement('div');
  el.id = 'gaswatch';
  el.hidden = true;
  document.body.appendChild(el);
  const left = (h) => (h === null ? 'measuring' : h >= 48 ? `~${Math.round(h / 24)} days left` : `~${Math.round(h)}h left`);
  async function check() {
    try {
      const g = await fetch('/api/gas', { cache: 'no-store' }).then((r) => r.json());
      if (g.status === 'n/a') { el.hidden = true; return; }
      el.className = g.status;
      const addr = `${g.bank.slice(0, 6)}…${g.bank.slice(-4)}`;
      el.innerHTML = g.status === 'ok'
        ? `<b>Gas OK</b> · ${left(g.hoursLeft)} · ${g.islandEth.toFixed(4)} ETH`
        : `<b>${g.status === 'critical' ? 'Gas critical' : 'Gas low'}</b> · ${left(g.hoursLeft)} · ${g.islandEth.toFixed(4)} ETH on the island (bank ${g.bankEth.toFixed(4)})${g.bankStuck ? ' · bank can\'t top up animals' : ''} · send ETH to the bank <a href="${g.bankUrl || '#'}" target="_blank" rel="noopener">${addr} ↗</a>`;
      el.title = g.burnPerDay ? `Burning ~${g.burnPerDay.toFixed(4)} ETH/day (measured over ${g.measuredHours}h). Dev only: ?dev=0 hides this.` : 'Dev only: ?dev=0 hides this.';
      el.hidden = false;
    } catch {}
  }
  check();
  setInterval(check, 60_000);
})();
