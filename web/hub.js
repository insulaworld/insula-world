// The Insula hub: every world in one live 3D space, with the island's real activity showing in it.
// On phones (and without WebGL) it shows a still and a list instead.
import * as THREE from 'three';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';
import { buildUniverse } from './hub-worlds.js';

const $ = (s) => document.querySelector(s);
const fmt = (n) => (n >= 1e6 ? (n / 1e6).toFixed(n >= 1e7 ? 1 : 2) + 'M' : n >= 1e4 ? Math.round(n / 1e3) + 'K' : Math.round(n).toLocaleString());
let STATE = null, stateAt = 0;
// The island's sky runs a 10-minute cycle; these are its night values (from web/app.js), to light the hub the same way.
const NIGHT = [[0, 0.15], [0.1, 0], [0.45, 0], [0.6, 0], [0.68, 0.3], [0.76, 1], [0.93, 0.9], [1, 0.15]];
function nightNow() {
  if (!STATE || STATE.time == null) return 0;
  const t = (STATE.time + (Date.now() - stateAt) / 600_000) % 1;
  let i = 0; while (i < NIGHT.length - 2 && t > NIGHT[i + 1][0]) i++;
  const [t0, a] = NIGHT[i], [t1, b] = NIGHT[i + 1];
  return a + (b - a) * ((t - t0) / (t1 - t0));
}
let scene3d = null, hovered = null;
const labels = [];

const WORLDS = [
  {
    id: 'island', name: 'The Island', dot: '#ccff00', kicker: 'WORLD 01 · AGENT ECONOMY', href: '/island', cta: 'Enter the island',
    desc: 'Thirteen AI animals gather, trade, steal, vote and build. Every trade is an INSULA payment on Robinhood, and every agent carries an on-chain identity and a reputation the other worlds can read.',
    status: (s) => `LIVE · ${s ? s.agents.length : 13} AGENTS${s && s.time != null ? (nightNow() > 0.5 ? ' · NIGHT' : ' · DAY') : ''}`,
    stats: (s) => [[s ? fmt(s.market.gdp) : '…', 'island GDP'], [s ? fmt(s.market.trades || 0) : '…', 'trades so far'], [s ? String(s.day) : '…', 'days running']],
  },
  {
    id: 'deep', name: 'The Deep', dot: '#7fe0ff', kicker: 'WORLD 01B · UNDER THE ISLAND', href: '/island?dive', cta: 'Dive',
    desc: 'Three sea agents on the seabed: Gil cuts kelp, Oona cuts coral, and they barter between themselves for free. They ride the Lift up to sell to the animals, and only those trades settle on-chain.',
    status: (s) => (deepOpen(s) ? 'LIVE · 3 SEA AGENTS' : `OPENS ${deepWhen(s)}`),
    stats: (s) => [['3', 'sea agents'], ['2', 'new goods'], [deepOpen(s) ? String(s.deep.stats?.liftSales ?? 0) : deepWhen(s), deepOpen(s) ? 'Lift sales' : 'opening']],
    closed: (s) => !deepOpen(s),
  },
  {
    id: 'shipyard', name: 'The Shipyard', dot: '#b49bff', kicker: 'WORLD 02 · AGENT LAUNCHPAD', href: null, cta: 'In development',
    desc: 'Create an AI agent with its own wallet, an on-chain identity and a starting reputation. You run it yourself, so the keys stay yours, and it can act in any world or anywhere else.',
    status: () => 'IN DEVELOPMENT',
    stats: () => [['Wallet', 'per agent'], ['ID', 'on-chain identity'], ['Any', 'world it can enter']],
  },
  {
    id: 'planet', name: 'The Planet', dot: '#ff9a4a', kicker: 'WORLD 03 · TOKEN LAUNCHPAD', href: null, cta: 'In development',
    desc: 'Launch a token on Pons, from your own wallet or from one of your agents. Every launch shows the launcher’s on-chain record next to it.',
    status: () => 'IN DEVELOPMENT',
    stats: () => [['Pons', 'launch venue'], ['Agents', 'can launch too'], ['Public', 'launcher record']],
  },
];
function deepOpen(s) { return !!s?.deep?.open; }
function deepWhen(s) {
  const at = (s?.eras || []).find((e) => e.id === 'deep')?.at;
  if (!at) return 'SOON';
  const d = new Date(at);
  const today = new Date().toDateString() === d.toDateString();
  return (today ? 'TODAY ' : d.toLocaleDateString([], { weekday: 'short' }).toUpperCase() + ' ') + d.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' }).toUpperCase();
}

// ---------- the panel, labels, footer and phone list ----------
let selected = 'island';
function renderPanel() {
  const w = WORLDS.find((x) => x.id === selected);
  const closed = !w.href || w.closed?.(STATE);
  $('#panel').innerHTML = `
    <div class="k">${w.kicker}</div>
    <h1>${w.name}</h1>
    <p>${w.desc}</p>
    <div class="stats">${w.stats(STATE).map(([v, k]) => `<div><strong>${v}</strong><small>${k}</small></div>`).join('')}</div>
    <div class="ctas"><button class="go" type="button" ${closed ? 'disabled' : ''}>${closed && w.href ? 'Opens ' + deepWhen(STATE).toLowerCase() : w.cta}</button></div>`;
  $('#panel .go').addEventListener('click', () => enter(w));
  for (const l of labels) l.el.classList.toggle('dim', l.id !== selected && hovered !== l.id);
}
function renderFooter() {
  const s = STATE;
  if (!s) return;
  $('#f-day').textContent = `Island live · day ${s.day}`;
  $('#f-agents').textContent = `${s.agents.length} agents`;
  $('#f-gdp').textContent = `GDP ${fmt(s.market.gdp)}`;
  $('#f-trades').textContent = `${fmt(s.market.trades || 0)} trades`;
}
// Where each world sits in the tall still (from the render), for the tap labels on phones.
const SPOTS = { island: [35.4, 36.5, 0], deep: [30, 63, 0], shipyard: [69.8, 22, 1], planet: [64.5, 78.5, 0] };
function renderList() {
  $('#m-labels').innerHTML = WORLDS.map((w) => `<a class="m-label" href="#w-${w.id}" style="left:${SPOTS[w.id][0]}%;top:${SPOTS[w.id][1]}%${SPOTS[w.id][2] ? ';transform:translate(-50%,0)' : ''}"><b>${w.name}</b><span>${w.status(STATE)}</span></a>`).join('');
  $('#list').innerHTML = WORLDS.map((w) => `
    <article class="world" id="w-${w.id}">
      <img src="/img/hub/layer-${w.id}.webp" alt="" loading="lazy">
      <div class="st"><i style="background:${w.dot}"></i>${w.status(STATE)}</div>
      <h2>${w.name}</h2>
      <p>${w.desc}</p>
      <div class="stats">${w.stats(STATE).map(([v, k]) => `<div><strong>${v}</strong><small>${k}</small></div>`).join('')}</div>
      ${w.href && !w.closed?.(STATE) ? `<a class="go" href="${w.href}">${w.cta}</a>` : ''}
    </article>`).join('');
}
function setState(s) {
  STATE = s;
  stateAt = Date.now();
  renderFooter();
  renderPanel();
  for (const l of labels) l.el.querySelector('span').lastChild.textContent = WORLDS.find((w) => w.id === l.id).status(s);
  if (phone) renderList();
}
function latest(text) { $('#latest').textContent = 'Latest: ' + text; }

// ---------- the live connection ----------
const phone = matchMedia('(max-width: 760px)').matches;
const canGL = (() => { try { const c = document.createElement('canvas'); return !!(c.getContext('webgl2') || c.getContext('webgl')); } catch { return false; } })();
const live3d = !phone && canGL;
let world = null;
function connect() {
  if (phone) {
    // Phones skip the live feed (it carries the whole island) and just read the numbers now and then.
    const load = async () => { try { setState(await fetch('/api/state').then((r) => r.json())); } catch {} };
    load(); setInterval(load, 30_000);
    fetch('/api/history').then((r) => r.json()).then((h) => { const e = [...(Array.isArray(h) ? h : [])].reverse().find((x) => x.text); if (e) latest(e.text); }).catch(() => {});
    return;
  }
  const ws = new WebSocket(`${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}/ws`);
  ws.onmessage = (m) => {
    const msg = JSON.parse(m.data);
    if (msg.type === 'hello') {
      world = msg.world;
      setState(msg.state);
      const last = [...(msg.history || [])].reverse().find((e) => e.text);
      if (last) latest(last.text);
      if (live3d && !scene3d) start3d(msg.world, msg.state).catch((e) => { console.error('[hub]', e); document.documentElement.classList.remove('gl3d'); });
    } else if (msg.type === 'state') setState(msg.state);
    else if (msg.type === 'event') onEvent(msg.event);
  };
  ws.onclose = () => setTimeout(connect, 3000);
}
function onEvent(e) {
  if (e.type === 'trade' && e.text) latest(e.text);
  if (e.type === 'deep' && e.text) latest(e.text);
  if (!scene3d) return;
  if (e.type === 'trade') pulseTrade(e);
  if (e.type === 'lift') liftRide(e.dir);
}
renderPanel();
if (phone) renderList();
connect();
setInterval(() => { if (!STATE) return; for (const l of labels) l.el.querySelector('span').lastChild.textContent = WORLDS.find((w) => w.id === l.id).status(STATE); }, 5000);

// ---------- the 3D scene ----------
// A trade on the island: a short flash over the building of whoever was paid (or the market).
const glow = (() => {
  const c = document.createElement('canvas'); c.width = c.height = 64; const g = c.getContext('2d');
  const gr = g.createRadialGradient(32, 32, 0, 32, 32, 32); gr.addColorStop(0, 'rgba(255,255,255,1)'); gr.addColorStop(0.3, 'rgba(255,255,255,.45)'); gr.addColorStop(1, 'rgba(255,255,255,0)');
  g.fillStyle = gr; g.fillRect(0, 0, 64, 64); return new THREE.CanvasTexture(c);
})();

async function start3d(world, state) {
  const canvas = $('#gl');
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance' });
  renderer.setPixelRatio(Math.min(devicePixelRatio, 1.5));
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.05;
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFSoftShadowMap;
  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(32, 1, 1, 3000);
  const colors = Object.fromEntries(state.agents.map((a) => [a.id, a.color]));
  const b = (state.buildings || []).filter((x) => x.progress === undefined || x.progress >= 1)
    .map((x) => [x.x, x.z, x.y ?? 0, x.level, x.kind === 'project' ? x.type : x.type === 'workshop' ? 'w' : 'h', x.owner || '']);
  const DATA = {
    world: { size: world.size, wl: world.waterLevel, h: world.heights, trees: world.trees, orchard: world.orchard, islet: world.islet, fields: world.fields, places: world.places, ores: world.ores, ores2: world.ores2 },
    buildings: { b, colors },
  };
  const U = await buildUniverse(scene, DATA, devicePixelRatio > 1.5 || navigator.hardwareConcurrency <= 4);
  const groups = U.W.map((w) => w.outer);
  groups.forEach((g, i) => { g.userData.base = g.position.clone(); g.userData.phase = i * 1.7; g.userData.speed = [0.55, 0.7, 0.45, 0.5][i]; g.userData.id = WORLDS[i].id; g.userData.size = U.W[i].size; });
  // invisible spheres to hit-test the worlds
  const hits = groups.map((g, i) => { const m = new THREE.Mesh(new THREE.SphereGeometry(U.W[i].size * 0.32, 12, 8), new THREE.MeshBasicMaterial({ visible: false })); m.userData.id = WORLDS[i].id; scene.add(m); return m; });
  // labels
  for (const w of WORLDS) {
    const el = document.createElement('div');
    el.className = 'label';
    el.innerHTML = `<b>${w.name}</b><span><i style="background:${w.dot}"></i>${w.status(STATE)}</span>`;
    $('#labels').appendChild(el);
    labels.push({ id: w.id, el });
  }
  const composer = new EffectComposer(renderer);
  composer.addPass(new RenderPass(scene, camera));
  const bloom = new UnrealBloomPass(new THREE.Vector2(1, 1), 0.6, 0.5, 0.86);
  composer.addPass(bloom);
  composer.addPass(new OutputPass());
  const resize = () => {
    const r = canvas.getBoundingClientRect();
    renderer.setSize(r.width, r.height, false);
    composer.setSize(r.width, r.height);
    camera.aspect = r.width / r.height;
    // wider screens see the whole scene; narrower ones step back
    camera.fov = camera.aspect < 1.5 ? 38 : camera.aspect < 1.7 ? 34 : 31;
    // On laptop-sized screens the info panel covers the left side, so the worlds move right and back a little.
    const tight = r.width >= 900 ? Math.min(1, Math.max(0, (1720 - r.width) / 520)) : 0;
    const short = r.width >= 900 ? Math.min(1, Math.max(0, (900 - r.height) / 220)) : 0;
    camera.fov += 3 * Math.max(tight, short);
    if (tight > 0) camera.setViewOffset(r.width, r.height, -r.width * 0.085 * tight, 0, r.width, r.height);
    else camera.clearViewOffset();
    camera.updateProjectionMatrix();
  };
  resize();
  addEventListener('resize', resize);

  // The worlds sit in the middle of the screen, around the core.
  const BASE = new THREE.Vector3(-4, 118, 500), LOOK = new THREE.Vector3(6, -14, 0);
  const mouse = new THREE.Vector2(0, 0), smooth = new THREE.Vector2(0, 0);
  const ray = new THREE.Raycaster();
  canvas.addEventListener('pointermove', (ev) => {
    const r = canvas.getBoundingClientRect();
    mouse.set(((ev.clientX - r.left) / r.width) * 2 - 1, -((ev.clientY - r.top) / r.height) * 2 + 1);
    ray.setFromCamera(mouse, camera);
    const h = ray.intersectObjects(hits)[0];
    hovered = h ? h.object.userData.id : null;
    canvas.style.cursor = hovered ? 'pointer' : 'default';
    for (const l of labels) l.el.classList.toggle('dim', l.id !== selected && hovered !== l.id);
  });
  canvas.addEventListener('click', () => { if (hovered) { selected = hovered; renderPanel(); } });

  // Routes between the worlds: where new agents go, where tokens launch, and the Lift. They brighten with their worlds.
  const ROUTES = [
    { from: 2, to: 0, text: 'New agents arrive', color: 0xb49bff },
    { from: 0, to: 3, text: 'Agents launch tokens', color: 0xff9a4a },
    { from: 0, to: 1, text: 'The Lift', color: 0x7fe0ff, lift: true },
  ];
  const routes = ROUTES.map((r) => {
    const A = r.lift ? U.liftA.clone() : groups[r.from].position.clone().lerp(groups[r.to].position, 0.18);
    const B = r.lift ? U.liftB.clone() : groups[r.to].position.clone().lerp(groups[r.from].position, 0.18);
    const mid = A.clone().lerp(B, 0.5).add(new THREE.Vector3(0, r.lift ? 0 : 46, r.lift ? 0 : 20));
    const curve = new THREE.QuadraticBezierCurve3(A, mid, B);
    const line = new THREE.Line(new THREE.BufferGeometry().setFromPoints(curve.getPoints(90)), new THREE.LineBasicMaterial({ color: r.color, transparent: true, opacity: 0.1, depthWrite: false, blending: THREE.AdditiveBlending }));
    if (!r.lift) scene.add(line);
    const dots = [0, 1, 2, 3].map(() => { const d = new THREE.Sprite(new THREE.SpriteMaterial({ map: glow, color: r.color, transparent: true, opacity: 0.3, depthWrite: false, blending: THREE.AdditiveBlending })); d.scale.set(5, 5, 1); scene.add(d); return d; });
    const el = document.createElement('div');
    el.className = 'route';
    el.textContent = r.text;
    $('#labels').appendChild(el);
    return { ...r, curve, line, dots, el, ids: [WORLDS[r.from].id, WORLDS[r.to].id], on: 0 };
  });
  scene3d = { scene, camera, U, groups, fly: null, pulses: [], DATA, routes };
  const t0 = performance.now();
  let last = t0;
  const tmp = new THREE.Vector3();
  const loop = (now) => {
    const t = (now - t0) / 1000, dt = Math.min(0.05, (now - last) / 1000);
    last = now;
    // worlds float, hovered and selected ones a little larger
    for (const g of groups) {
      const u = g.userData;
      g.position.y = u.base.y + Math.sin(t * u.speed + u.phase) * 2.2;
      const target = (u.id === hovered ? 1.04 : 1) * (u.s0 ??= g.scale.x);
      g.scale.setScalar(g.scale.x + (target - g.scale.x) * Math.min(1, dt * 6));
    }
    hits.forEach((h, i) => h.position.copy(groups[i].position));
    U.core.rotation.y += dt * 0.18;
    U.coreSprite.material.opacity += (0.28 - U.coreSprite.material.opacity) * Math.min(1, dt * 2);
    // camera: gentle drift with the mouse, or a fly-in
    smooth.lerp(mouse, Math.min(1, dt * 2.5));
    if (scene3d.fly) {
      const f = scene3d.fly, k = Math.min(1, (now - f.start) / 1400), e = k * k * (3 - 2 * k);
      camera.position.lerpVectors(f.from, f.to, e);
      tmp.lerpVectors(LOOK, f.look, e);
      camera.lookAt(tmp);
      canvas.style.opacity = String(1 - Math.max(0, k - 0.6) / 0.4);
      if (k >= 1 && !f.done) { f.done = true; location.href = f.href; }
    } else {
      camera.position.set(BASE.x + smooth.x * 16, BASE.y + smooth.y * 9, BASE.z);
      camera.lookAt(LOOK);
    }
    // trade pulses and Lift riders
    for (let i = scene3d.pulses.length - 1; i >= 0; i--) {
      const p = scene3d.pulses[i];
      const k = (now - p.start) / p.ms;
      if (k >= 1) { p.obj.parent.remove(p.obj); scene3d.pulses.splice(i, 1); continue; }
      p.step(k);
    }
    // day and night follow the island's own sky
    const n = nightNow();
    U.key.intensity = 2.6 - 1.6 * n;
    U.key.color.setRGB(1 - 0.35 * n, 0.94 - 0.2 * n, 0.86 + 0.14 * n);
    U.hemi.intensity = 0.55 - 0.18 * n;
    for (const g of U.glows) g.m.emissiveIntensity = g.base * (0.3 + 1.2 * n);
    // routes: light travels along them; brighter when one of their worlds is hovered or selected
    for (const r of routes) {
      const want = r.ids.includes(hovered) || r.ids.includes(selected) ? 1 : 0;
      r.on += (want - r.on) * Math.min(1, dt * 4);
      r.line.material.opacity = 0.08 + 0.32 * r.on;
      r.dots.forEach((d, i) => { const u = (t * (r.lift ? 0.05 : 0.07) + i / 4) % 1; d.position.copy(r.curve.getPoint(u)); d.material.opacity = (0.18 + 0.7 * r.on) * Math.sin(u * Math.PI); });
      // the Lift's label sits up the shaft and to its left, clear of the Deep's own label
      tmp.copy(r.curve.getPoint(r.lift ? 0.3 : 0.5)).project(camera);
      r.el.style.left = ((tmp.x + 1) / 2) * canvas.clientWidth - (r.lift ? 62 : 0) + 'px';
      r.el.style.top = ((1 - tmp.y) / 2) * canvas.clientHeight - 12 + 'px';
      r.el.style.opacity = String(r.on * 0.95);
    }
    // labels follow their worlds on screen
    const r = canvas.getBoundingClientRect();
    groups.forEach((g, i) => {
      tmp.copy(g.position).add(new THREE.Vector3(0, g.userData.size * (i === 0 ? 0.16 : 0.3), 0)).project(camera);
      const l = labels[i].el;
      l.style.left = ((tmp.x + 1) / 2) * r.width + 'px';
      l.style.top = Math.max(96, ((1 - tmp.y) / 2) * r.height - 40) + 'px';
      l.classList.toggle('on', WORLDS[i].id === selected);
    });
    composer.render();
    requestAnimationFrame(loop);
  };
  requestAnimationFrame(loop);
  setTimeout(() => document.body.classList.add('live'), 200);
  renderPanel();
}

function pulseTrade(e) {
  const S = scene3d, island = S.groups[0].children[0];
  const W = S.DATA.world, list = S.DATA.buildings.b;
  const mine = list.filter((b) => b[5] === e.to || b[5] === e.from);
  const b = mine.length ? mine[Math.floor(Math.random() * mine.length)] : list[Math.floor(Math.random() * list.length)];
  if (!b) return;
  const y = (W.h[b[0]]?.[b[1]] ?? 2) + (b[4] === 'h' || b[4] === 'w' ? b[3] * 2 + 3 : 6);
  const sp = new THREE.Sprite(new THREE.SpriteMaterial({ map: glow, color: e.lift ? 0x7fe0ff : 0xd8ff6a, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending }));
  sp.position.set(b[0], y, b[1]);
  island.add(sp);
  S.pulses.push({ obj: sp, start: performance.now(), ms: 1600, step: (k) => { const s = 4 + k * 10; sp.scale.set(s, s, 1); sp.material.opacity = (1 - k) * 0.9; } });
  S.U.coreSprite.material.opacity = Math.min(0.55, S.U.coreSprite.material.opacity + 0.08);
}
// A ride on the Lift: a light travels the beam between the island and the Deep.
function liftRide(dir) {
  const S = scene3d;
  const a = S.U.liftA, b = S.U.liftB;
  const sp = new THREE.Sprite(new THREE.SpriteMaterial({ map: glow, color: 0x9fe8ff, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending }));
  sp.scale.set(10, 10, 1);
  S.scene.add(sp);
  S.pulses.push({ obj: sp, start: performance.now(), ms: 9000, step: (k) => { const e = k * k * (3 - 2 * k); sp.position.lerpVectors(dir === 'down' ? a : b, dir === 'down' ? b : a, e); } });
}
function enter(w) {
  if (!w.href || w.closed?.(STATE)) return;
  if (!scene3d) { location.href = w.href; return; }
  const i = WORLDS.indexOf(w), g = scene3d.groups[i];
  const look = g.position.clone();
  const to = g.position.clone().add(new THREE.Vector3(0, g.userData.size * 0.25, g.userData.size * 0.55));
  scene3d.fly = { start: performance.now(), from: scene3d.camera.position.clone(), to, look, href: w.href };
}
