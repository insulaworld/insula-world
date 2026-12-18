// Starts the world: runs the simulation, saves it as it goes, and streams it to anyone watching.

import { BullEscrow } from './bull.js';
import './env.js';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import express from 'express';
import { WebSocketServer } from 'ws';
import { generateWorld } from './world.js';
import { AGENT_DEFS, SEA_IDS } from './agents.js';
import { createChain, KEYS_DIR, CONFIG_PATH } from './chain.js';
import { Identity } from './identity.js';
import { Reputation } from './reputation.js';
import { Validation } from './validation.js';
import { mountMcp } from './mcp.js';
import { X402 } from './x402.js';
import { Credit } from './credit.js';
import { Visitors, createPayer } from './visitors.js';
import { Sim } from './sim.js';
import { llmStats, llmUsage } from './brain.js';
import { DEFAULT_DAY_MS } from './eras.js';
import { Relations } from './relations.js';
import { Passports } from './passport.js';

const PORT = Number(process.env.PORT || 3000);
const DAY_MS = Number(process.env.INSULA_DAY_MS || DEFAULT_DAY_MS);
const SAVE = path.resolve(process.env.INSULA_SAVE || 'data/world.json');

// Each save belongs to one coin. A save from another chain or coin (the devnet test world, say) is
// set aside, never loaded: launch day starts a fresh island on mainnet with no extra steps.
const CHAIN_ID = (() => {
  if ((process.env.CHAIN || '').toLowerCase() === 'mock') return 'mock';
  try { const c = JSON.parse(fs.readFileSync(path.resolve('chain-config.json'), 'utf8')); return `${c.cluster}:${c.mint || c.token}`; } catch { return 'mock'; }
})();
if (fs.existsSync(SAVE) && CHAIN_ID !== 'mock') {
  let other = null;
  try { const s = JSON.parse(fs.readFileSync(SAVE, 'utf8')); other = s.chainId ? (s.chainId !== CHAIN_ID ? s.chainId : null) : (CHAIN_ID.startsWith('devnet') ? null : 'devnet'); } catch {}
  if (other) {
    const stamp = new Date().toISOString().slice(0, 19).replace(/[:T]/g, '-');
    const dir = path.dirname(SAVE), base = path.basename(SAVE, '.json');
    fs.renameSync(SAVE, path.join(dir, `${base}.${other.split(':')[0]}-${stamp}.json`));
    const dec = path.join(dir, base === 'world' ? 'decisions' : `decisions-${base}`);
    if (fs.existsSync(dec)) fs.renameSync(dec, `${dec}.${other.split(':')[0]}-${stamp}`);
    console.log(`The save at ${SAVE} was for ${other}, not ${CHAIN_ID}. Set it aside and starting a new island.`);
  }
}

// Pick up where the island left off.
let saved = null;
if (fs.existsSync(SAVE) && process.env.INSULA_FRESH !== '1') {
  try {
    saved = JSON.parse(fs.readFileSync(SAVE, 'utf8'));
    console.log(`Restored the island from ${SAVE} (genesis ${new Date(saved.genesis).toISOString()}).`);
  } catch (e) {
    console.warn(`Couldn't read ${SAVE} (${e.message}). Starting a new island.`);
  }
}

const world = generateWorld({ seed: Number(process.env.SEED || 1337) });
// The Deep's sea agents join the chain once their wallets exist (deep-wallets.bat makes them). Until then the
// Deep stays closed and nothing else changes.
const seaIds = SEA_IDS.filter((id) => !fs.existsSync(CONFIG_PATH) || process.env.CHAIN === 'mock' || fs.existsSync(path.join(KEYS_DIR, `${id}.json`)));
if (seaIds.length < SEA_IDS.length) console.log(`[deep] sea wallets missing for ${SEA_IDS.filter((id) => !seaIds.includes(id)).join(', ')}: the Deep stays closed until deep-wallets.bat has run.`);
const chain = await createChain([...AGENT_DEFS.map((a) => a.id), ...seaIds], saved?.mockBalances);
if (chain.network) process.env.INSULA_NETWORK = chain.network.replace(/ testnet$/i, '');
const sim = new Sim(world, chain, { dayMs: DAY_MS, saved });
// Bull escrow for build contracts (BULL=on): see bull.js.
sim.bull = new BullEscrow(chain, { saved: sim.savedBull });
if (sim.bull.live) {
  console.log(`[bull] build contracts settle through Bull escrow (up to ${sim.bull.dailyCap} a day)`);
  setInterval(() => sim.bullSweep().catch(() => {}), 5 * 60_000).unref?.();
}
// Open Borders: outside AI agents (off until OPEN_BORDERS=on and a payer exists for this chain).
const visitors = new Visitors(sim, createPayer(chain, sim.savedVisitors?.payer), sim.savedVisitors);
// Local testing only (mock chain): OB_DEMO_VISITORS=3 moves in that many scripted visitors who gather, ship and
// post offers, so the map and the Open Borders page have something to show.
if (chain.mode === 'mock' && visitors.open && Number(process.env.OB_DEMO_VISITORS) > 0) {
  import('./visitors-demo.js').then((m) => m.runDemo(visitors, Number(process.env.OB_DEMO_VISITORS))).catch((e) => console.error('[demo visitors]', e.message));
}
// ERC-8004: the animals' on-chain AI-agent identities (opt-in with ERC8004=on).
const identity = new Identity(sim, saved?.identity);
sim.identity = identity;
const reputation = new Reputation(sim, identity, saved?.reputation);
sim.reputation = reputation;
const validation = new Validation(sim, identity);
sim.on((e) => { try { reputation.record(e); } catch (err) { console.error('[reputation] record', err.message); } });

function save() {
  fs.mkdirSync(path.dirname(SAVE), { recursive: true });
  const tmp = `${SAVE}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify({ ...sim.serialize(), identity: identity.save(), reputation: reputation.save(), chainId: CHAIN_ID }));
  fs.renameSync(tmp, SAVE); // write-then-rename so a crash never leaves a half-written save
}
setInterval(save, 30_000);
for (const sig of ['SIGINT', 'SIGTERM']) {
  process.on(sig, () => {
    try { save(); globalThis.saveRelations?.(); console.log('\nSaved the island. Bye.'); } catch (e) { console.error('Save failed:', e.message); }
    process.exit(0);
  });
}

const app = express();
app.disable('x-powered-by');
// The hub is the front page; the island lives at /island. Old links with a query (/?lang=zh, /?dive, /?follow=…) still open the island.
app.get('/', (req, res) => {
  const q = req.originalUrl.indexOf('?');
  if (q >= 0) return res.redirect(302, '/island' + req.originalUrl.slice(q));
  res.sendFile(path.resolve('web/hub.html'));
});
app.get('/island', (_req, res) => res.sendFile(path.resolve('web/index.html')));
app.use(express.static(path.resolve('web'), { index: false }));
app.use('/vendor/three', express.static(path.resolve('node_modules/three')));
app.use('/vendor/ethers', express.static(path.resolve('node_modules/ethers/dist')));
app.get('/api/state', (_req, res) => res.json(sim.state()));
app.get('/api/deep', (_req, res) => res.json(sim.deep.view()));
app.get('/api/world', (_req, res) => res.json(world));
app.get('/api/election', (_req, res) => res.json(sim.election.view()));
// ERC-8004: each agent's registration file (its agentURI), the domain proof, and the ids so far.
app.get('/agents/:file', (req, res, next) => {
  const m = /^([a-z]+)\.json$/.exec(req.params.file);
  if (!m) return next();
  const file = identity.registrationFile(m[1]);
  return file ? res.json(file) : res.status(404).json({ error: 'No agent with that id.' });
});
app.get('/.well-known/agent-registration.json', (_req, res) => res.json(identity.wellKnown()));
app.get('/api/identity', (_req, res) => res.json(identity.view()));
// On-chain reputation (ERC-8004): what the animals rated each other, and each rating's public feedback file.
// Outside validation (ERC-8004): what independent validators (Hey Research) confirmed about Insula, read from the chain.
app.get('/api/validation', (_req, res) => res.json(validation.view()));
app.get('/api/reputation', (_req, res) => res.json(reputation.view()));
app.get('/api/reputation/:id', (req, res) => (sim.agents[req.params.id] ? res.json(reputation.agentView(req.params.id)) : res.status(404).json({ error: 'no such animal' })));
app.get('/rep/:file', (req, res) => {
  const m = /^(R\d+)\.json$/.exec(req.params.file);
  const text = m && reputation.files[m[1]];
  if (!text) return res.status(404).json({ error: 'no such rating' });
  res.type('application/json').send(text); // byte-for-byte what was hashed on-chain
});
app.get('/api/history', (_req, res) => res.json(sim.history));

// The decision log: every agent decision that moved money, with the record whose fingerprint is in the memo.
// Each save gets its own decision folder, so test runs never mix with the real world's records.
const SAVE_BASE = path.basename(SAVE, '.json');
const DECISIONS_DIR = path.join(path.dirname(SAVE), SAVE_BASE === 'world' ? 'decisions' : `decisions-${SAVE_BASE}`);
fs.mkdirSync(DECISIONS_DIR, { recursive: true });
sim.on((e) => {
  if (e.type !== 'decision') return;
  const file = path.join(DECISIONS_DIR, `day-${String(e.record.day).padStart(3, '0')}.jsonl`);
  fs.appendFile(file, JSON.stringify(e.record) + '\n', () => {});
});
// Relationships between inhabitants (trades, walk-aways, loans, thefts), for the profiles.
const relations = new Relations(SAVE.replace(/\.json$/, '') + '.relations.json', CHAIN_ID, sim);
try {
  const n = relations.backfill(DECISIONS_DIR);
  if (n) console.log(`Relationships: rebuilt ${n} past interactions from the decision files.`);
} catch (e) { console.error('[relations] backfill', e.message); }
sim.on((e) => { try { relations.record(e); } catch {} });
reputation.relations = relations; // for the one-time history rating
// First run with grudges: victims of thefts before grudges existed half-remember who did it.
try {
  const thieves = Object.values(sim.agents).filter((a) => a.role === 'thief');
  if (thieves.length && !Object.values(sim.agents).some((a) => Object.keys(a.grudges || {}).length)) {
    let seeded = 0;
    for (const [k, p] of Object.entries(relations.data.pairs)) {
      if (!p.thefts) continue;
      const [a, b] = k.split('|');
      const thief = thieves.find((t) => t.id === a || t.id === b);
      const victim = thief && sim.agents[thief.id === a ? b : a];
      if (!victim) continue;
      victim.grudges[thief.id] = { n: Math.min(20, p.thefts * 0.5), last: Date.now() - 6 * 3600_000 };
      seeded++;
    }
    if (seeded) console.log(`Grudges: ${seeded} inhabitants remember being robbed.`);
  }
} catch (e) { console.error('[grudges] seed', e.message); }
globalThis.saveRelations = () => relations.save();
setInterval(() => { try { relations.save(); } catch (e) { console.error('[relations]', e.message); } }, 30_000);
app.get('/api/relations', (_req, res) => res.json(relations.summary()));

function findDecision(id) {
  const live = sim.decisionLog.get(id);
  if (live?.hash) return live;
  const needle = `"id":"${id}"`;
  for (const f of fs.readdirSync(DECISIONS_DIR).sort().reverse()) {
    const lines = fs.readFileSync(path.join(DECISIONS_DIR, f), 'utf8').split('\n');
    for (let i = lines.length - 1; i >= 0; i--) if (lines[i].includes(needle)) return JSON.parse(lines[i]);
  }
  return live || null;
}
app.get('/api/decisions/:id', (req, res) => {
  const rec = /^D\d+$/.test(req.params.id) ? findDecision(req.params.id) : null;
  return rec ? res.json(rec) : res.status(404).json({ error: 'No decision with that ID.' });
});
app.get('/api/decisions', (req, res) => {
  const limit = Math.min(500, Number(req.query.limit) || 50);
  // ?agent=<id>: that agent's recent decisions, including ones that moved no money (for the profiles).
  const agent = typeof req.query.agent === 'string' ? req.query.agent : null;
  const keep = agent ? (r) => r.agent === agent : (r) => r.hash;
  res.json([...sim.decisionLog.values()].filter(keep).slice(-limit).reverse()
    .map(({ canonical, ...r }) => (agent ? r : { canonical, ...r })));
});
app.get('/decisions', (_req, res) => res.redirect('/api/decisions?limit=500'));
// The Verify page: check any payment on Robinhood Chain against the decision that caused it.
app.get(['/verify', '/verify/:q'], (_req, res) => res.sendFile(path.resolve('web/verify.html')));
app.get('/hey', (_req, res) => res.sendFile(path.resolve('web/hey.html'))); // the dev-wallet page for Hey Research validation
app.get('/pay', (_req, res) => res.sendFile(path.resolve('web/pay.html'))); // make one paid (x402) MCP call from a wallet

// The Insula Daily: one edition per genesis day, plus today's paper so far.
app.get('/api/daily', (_req, res) => res.json({ editions: sim.daily.index(), latest: sim.daily.latest() }));
app.get('/api/daily/live', (_req, res) => res.json(sim.daily.live()));
app.get('/api/daily/:day', (req, res) => {
  const ed = sim.daily.edition(Number(req.params.day));
  return ed ? res.json(ed) : res.status(404).json({ error: 'No edition for that day yet.' });
});
app.get('/daily', (_req, res) => res.redirect('/island#daily'));

const server = http.createServer(app);
// Updates are compressed on the wire (permessage-deflate). Each message is built once and sent to everyone.
const wss = new WebSocketServer({
  server, path: '/ws',
  perMessageDeflate: { threshold: 256, zlibDeflateOptions: { level: 6 }, serverNoContextTakeover: false, clientNoContextTakeover: false },
});
const broadcast = (msg) => {
  const data = JSON.stringify(msg);
  for (const c of wss.clients) if (c.readyState === 1) c.send(data);
};
wss.on('connection', (ws) => {
  ws.send(JSON.stringify({ type: 'hello', world, history: sim.history, thoughts: sim.thoughts, state: sim.state() }));
});
sim.on((event) => broadcast({ type: 'event', event }));
// Two update streams, so viewers only download what changes:
//  - "tick", 5 times a second: just the moving parts (where each agent is, what it's doing, its wallet)
//  - "state", every 2 seconds: everything else (buildings, roadmap, loans, market, projects)
// The viewer glides agents smoothly between ticks, so it looks the same as before at a fraction of the bandwidth.
const round2 = (v) => Math.round(v * 100) / 100;
setInterval(() => {
  if (!wss.clients.size) return;
  const a = Object.values(sim.agents).map((g) => {
    const s = g.snapshot();
    return [s.id, round2(s.x), round2(s.z), round2(s.y), round2(s.heading), s.moving ? 1 : 0, s.thinking ? 1 : 0, s.task, s.activity, s.say, s.hunger,
      s.inv.ore, s.inv.fish, s.inv.wood, s.inv.grain, Math.round(s.balance), s.inv.fruit || 0]; // fruit last: older viewers ignore it
  });
  const v = visitors.list.size ? visitors.view().map((x) => [x.id, round2(x.x), round2(x.z), round2(x.y), round2(x.heading), x.moving ? 1 : 0, x.task, x.activity, x.say]) : undefined;
  const deep = sim.deep.open ? sim.deep.view().agents.map((x) => [x.id, round2(x.x), round2(x.z), round2(x.y), round2(x.heading), x.moving ? 1 : 0, x.task, x.activity, x.say, x.lift]) : undefined;
  broadcast({ type: 'tick', t: Date.now(), a, v, d: deep });
}, 200);
setInterval(() => { if (wss.clients.size) broadcast({ type: 'state', state: sim.state() }); }, 2000);

server.listen(PORT, () => {
  const llm = llmStats();
  console.log(`\nInsula World is live at http://localhost:${PORT}`);
  console.log(`Money: ${chain.mode === 'mock' ? 'MOCK (fake transfers)' : `real ${chain.cluster} token transfers`}`);
  console.log(`Brains: ${llm.on ? `AI (${llm.model})` : 'rule-based (set ANTHROPIC_API_KEY for AI brains)'}`);
  console.log(`Timeline: one genesis day = ${DAY_MS === DEFAULT_DAY_MS ? '24 hours' : `${DAY_MS / 1000}s (fast mode)`}. Saving to ${SAVE}\n`);
  sim.start();
  sim.deep.start();
  // Local preview only: open the Deep straight away on test money (DEEP_PREVIEW=1).
  if (process.env.DEEP_PREVIEW === '1' && chain.mode === 'mock') sim.deep.openDeep().catch(() => {});
  visitors.start();
  identity.start();
  reputation.start();
  validation.start();
});

// AI cost report every 10 minutes (and on /api/usage), so you can see what the brains cost before launch.
// Set LLM_PRICE_IN and LLM_PRICE_OUT in .env (dollars per million tokens) to get a dollar estimate.
function usageReport() {
  const u = llmUsage();
  const hours = Math.max(1e-9, (Date.now() - u.since) / 3_600_000);
  const pin = Number(process.env.LLM_PRICE_IN || 0), pout = Number(process.env.LLM_PRICE_OUT || 0);
  const cost = (u.input * pin + u.output * pout) / 1e6;
  return {
    calls: u.calls, failed: u.failed, inputTokens: u.input, outputTokens: u.output, hours: +hours.toFixed(2),
    callsPerHour: Math.round(u.calls / hours), decisions: sim.decisions,
    costSoFar: pin || pout ? +cost.toFixed(4) : null,
    costPerDay: pin || pout ? +((cost / hours) * 24).toFixed(2) : null,
    costPer30Days: pin || pout ? +((cost / hours) * 24 * 30).toFixed(2) : null,
    // Answers the rule brain gave instead of the AI because they were clear-cut (an obvious yes or no).
    ruleShortcuts: u.ruleShortcuts,
    // AI answers that picked a move not on the menu (the rule brain decided instead).
    badChoices: u.badChoices ?? 0,
    // Why AI calls failed (by kind and reason), most common first. A failed call falls back to the rule brain.
    errors: Object.entries(u.errors || {}).sort((a, b) => b[1].count - a[1].count).slice(0, 12).map(([why, v]) => ({ why, count: v.count, last: new Date(v.last).toISOString() })),
    // Where the AI spend goes, by kind of call, most expensive first.
    byKind: Object.fromEntries(Object.entries(u.byKind)
      .map(([k, v]) => [k, { calls: v.calls, failed: v.failed, tokensPerCall: v.calls ? Math.round((v.input + v.output) / v.calls) : 0, cost: +((v.input * pin + v.output * pout) / 1e6).toFixed(4), share: cost ? `${Math.round(((v.input * pin + v.output * pout) / 1e6 / cost) * 100)}%` : null }])
      .sort((a, b) => b[1].cost - a[1].cost)),
  };
}
app.get('/api/usage', (_req, res) => res.json(usageReport()));
// Bull escrow: how many build contracts settled through Bull, with links to each agreement.
app.get('/api/bull', (_req, res) => { res.set('Access-Control-Allow-Origin', '*'); res.json(sim.bull.view()); });
// Gas watch for the dev-only alert (the page shows it only in dev mode: insulaworld.com/?dev=1).
app.get('/api/gas', (_req, res) => { res.set('Cache-Control', 'no-store'); res.json(chain.gasStatus?.() || { status: 'n/a' }); });

// Economy log: one line a minute next to the save file (e.g. data/world.samples.jsonl), plus the latest
// AI usage report (data/world.usage.json). Handy for spotting problems over a long run.
const SAMPLES = SAVE.replace(/\.json$/, '') + '.samples.jsonl';
const USAGE = SAVE.replace(/\.json$/, '') + '.usage.json';
let chainErrors = 0;
function gasNow() {
  if (!chain.eth) return null;
  const eth = (w) => Number(w || 0n) / 1e18;
  return { bank: +eth(chain.eth.bank).toFixed(6), all: +Object.values(chain.eth).reduce((t, w) => t + eth(w), 0).toFixed(6) };
}

// The economy dashboard: the minute log, thinned to one point every 10 minutes (the latest point is always
// kept), plus per-day totals. Only this island's history counts (samples from before genesis, e.g. old test
// runs in the same file, are skipped). The log is read incrementally, so a long run never re-reads it all.
const econLog = { offset: 0, rest: '', rows: [] };
function readNewSamples() {
  let fd;
  try { fd = fs.openSync(SAMPLES, 'r'); } catch { return; }
  try {
    const size = fs.fstatSync(fd).size;
    if (size < econLog.offset) Object.assign(econLog, { offset: 0, rest: '', rows: [] }); // file replaced
    if (size === econLog.offset) return;
    const buf = Buffer.alloc(size - econLog.offset);
    fs.readSync(fd, buf, 0, buf.length, econLog.offset);
    econLog.offset = size;
    const lines = (econLog.rest + buf.toString('utf8')).split('\n');
    econLog.rest = lines.pop();
    for (const l of lines) {
      if (!l) continue;
      let r; try { r = JSON.parse(l); } catch { continue; }
      const t = Date.parse(r.at);
      if (!(t >= sim.genesis)) continue;
      econLog.rows.push({
        t, day: r.day, trades: r.trades, gdp: r.gdp, bank: r.bank, gini: r.gini, built: r.built, prices: r.prices || null, eth: r.eth || null,
        coins: r.agents ? Object.fromEntries(Object.entries(r.agents).map(([id, a]) => [id, a.coins])) : null,
      });
    }
  } finally { fs.closeSync(fd); }
}
let econCache = null;
function economyReport() {
  if (econCache && Date.now() - econCache.at < 120_000) return econCache.data;
  try { readNewSamples(); } catch (e) { console.error('[economy]', e.message); }
  const rows = econLog.rows;
  const STEP = 10 * 60_000;
  const points = [];
  let lastBucket = -1;
  rows.forEach((r, i) => {
    const b = Math.floor(r.t / STEP);
    if (b === lastBucket && i !== rows.length - 1) return;
    lastBucket = b;
    points.push(r);
  });
  // Per island day: trades made and money moved (GDP), from the last sample of each day.
  const days = new Map();
  for (const r of rows) {
    const d = days.get(r.day) || { day: r.day, first: r, last: r };
    d.last = r; days.set(r.day, d);
  }
  const byDay = [...days.values()].map((d, i, all) => {
    const prev = all[i - 1]?.last || { trades: 0, gdp: 0 };
    return { day: d.day, trades: d.last.trades - prev.trades, gdp: Math.round(d.last.gdp - prev.gdp), built: d.last.built };
  });
  // Gas runway: ETH spent across all wallets over the last ~12 hours, ignoring top-ups from outside.
  let gas = gasNow();
  if (gas) {
    const recent = rows.filter((r) => r.eth && r.t > Date.now() - 12 * 3600_000);
    let spent = 0;
    for (let i = 1; i < recent.length; i++) spent += Math.max(0, recent[i - 1].eth.all - recent[i].eth.all);
    const hrs = recent.length > 1 ? (recent.at(-1).t - recent[0].t) / 3600_000 : 0;
    const perDay = hrs >= 1 ? (spent / hrs) * 24 : null;
    gas = { ...gas, perDay: perDay != null ? +perDay.toFixed(6) : null, daysLeft: perDay ? +(gas.all / perDay).toFixed(1) : null };
  }
  const data = { points, byDay, gas };
  econCache = { at: Date.now(), data };
  return data;
}
app.get('/api/economy', (_req, res) => res.json(economyReport()));
// Leaderboards: who's richest, most trusted, busiest, biggest mover, plus the thief's rap sheet and the
// island's strongest partnerships. Agent-level trust uses the same formula as pairwise trust, but a theft
// counts only against the thief and a default only against the borrower.
let lbCache = null;
function leaderboard() {
  if (lbCache && Date.now() - lbCache.at < 60_000) return lbCache.data;
  try { readNewSamples(); } catch (e) { console.error('[leaderboard]', e.message); }
  const st = sim.state();
  const pairs = relations.summary().pairs;
  const role = (id) => sim.agents[id]?.role;
  const now = Date.now();
  const past = econLog.rows.find((r) => r.coins && r.t >= now - 24 * 3600_000);
  const stats = {};
  for (const a of st.agents) {
    stats[a.id] = {
      id: a.id, name: a.name, species: a.species, job: a.job, role: a.role || null, color: a.color,
      coins: Math.round(a.balance ?? 0), coins24h: past?.coins?.[a.id] != null ? Math.round(past.coins[a.id]) : null,
      trades: 0, volume: 0, contracts: 0, partners: 0, loansRepaid: 0, defaults: 0, thefts: 0, caught: 0, robbed: 0, walkaways: 0, good: 0, bad: 0,
    };
  }
  const topPairs = [];
  for (const [k, p] of Object.entries(pairs)) {
    const [a, b] = k.split('|');
    if (!stats[a] || !stats[b]) continue;
    for (const [x, y] of [[a, b], [b, a]]) {
      const s = stats[x];
      s.trades += p.trades; s.contracts += p.contracts; s.volume += (p.volume || 0) + (p.contractVolume || 0);
      s.walkaways += p.noDeals;
      if (p.trades + p.contracts > 0) s.partners++;
      s.good += p.trades + p.contracts * 2 + p.repaid * 3;
      s.bad += p.noDeals * 0.5;
      const borrower = role(x) !== 'banker' || role(y) === 'banker';
      if (borrower) { s.loansRepaid += p.repaid; s.defaults += p.defaults; s.bad += p.defaults * 6; }
      if (role(x) === 'thief') { s.thefts += p.thefts; s.caught += p.caught; s.bad += p.thefts * 4; }
      else s.robbed += p.thefts;
    }
    if (p.trades + p.contracts > 0) topPairs.push({ a, b, trades: p.trades, contracts: p.contracts, volume: (p.volume || 0) + (p.contractVolume || 0), trust: p.trust, rivalry: p.rivalry });
  }
  const agents = Object.values(stats).map((s) => ({
    ...s,
    trust: Math.round((100 * (s.good + 1)) / (s.good + s.bad + 2)),
    change24h: s.coins24h != null ? s.coins - s.coins24h : null,
    change24hPct: s.coins24h ? Math.round(((s.coins - s.coins24h) / s.coins24h) * 1000) / 10 : null,
  }));
  topPairs.sort((p, q) => q.trades + q.contracts - (p.trades + p.contracts));
  const data = { at: now, day: st.day, since: relations.data.since, agents, pairs: topPairs.slice(0, 8) };
  lbCache = { at: now, data };
  return data;
}
app.get('/api/leaderboard', (_req, res) => res.json(leaderboard()));
app.get('/leaderboard', (_req, res) => res.sendFile(path.resolve('web/leaderboard.html')));

// The Insula MCP server (read-only): any AI agent or app can plug in at /mcp to check on-chain reputation,
// read prices and news, look up decisions and verify payments. /mcp-info is the how-to page for people.
// Credit history (each animal's loans, repayments and defaults) for agent-credit protocols and anyone pricing risk.
const credit = new Credit(sim, identity, reputation);
const creditId = (q) => { const s = String(q).trim().replace(/^#/, '').toLowerCase(); const a = sim.state().agents.find((x) => x.id === s || x.name.toLowerCase() === s || String(x.erc8004?.agentId ?? '') === s || String(x.address ?? '').toLowerCase() === s); return a?.id || null; };
app.get('/api/credit', (_req, res) => { res.set('Access-Control-Allow-Origin', '*'); res.json(credit.all()); });
app.get('/api/credit/:agent', (req, res) => { res.set('Access-Control-Allow-Origin', '*'); const id = creditId(req.params.agent); return id ? res.json(credit.report(id)) : res.status(404).json({ error: 'No animal matches that.' }); });
const x402 = new X402(sim, SAVE.replace(/\.json$/, '') + '.x402.json'); // paid MCP calls past the free allowance (X402_PAY_TO)
const passports = new Passports({ sim, identity, reputation, credit, relations, visitors, validation });
mountMcp(app, { sim, reputation, validation, identity, relations, leaderboard, findDecision, x402, credit, visitors, passports });
app.get('/mcp-info', (_req, res) => res.sendFile(path.resolve('web/mcp.html')));
// Open Borders: the rules, who lives here, the offer board and the contracts (live even before it opens).
app.get('/api/borders', (_req, res) => {
  res.set('Access-Control-Allow-Origin', '*');
  const recent = (visitors.feed || []).slice(-40).reverse();
  res.json({ ...visitors.summary(), people: visitors.people(), recent, contracts: visitors.payer?.info?.() || null });
});
app.get('/borders', (_req, res) => res.sendFile(path.resolve('web/borders.html')));
app.get(['/week', '/report'], (_req, res) => res.sendFile(path.resolve('web/week.html'))); // State of the Island, the weekly report
app.get(['/hub', '/worlds'], (_req, res) => res.sendFile(path.resolve('web/hub.html'))); // the hub: every Insula world in one space
// Agent passports: one shareable page per agent (animal or visitor) with its identity, reputation, credit,
// bond and recent on-chain deals, each linked to the chain.
app.get('/api/passport', (_req, res) => { res.set('Access-Control-Allow-Origin', '*'); res.json({ agents: passports.list() }); });
app.get('/api/passport/:who', (req, res) => {
  res.set('Access-Control-Allow-Origin', '*');
  const p = passports.get(req.params.who);
  return p ? res.json(p) : res.status(404).json({ error: 'No agent on Insula matches that name or id.' });
});
// The passport page, with link-preview tags filled in for the agent (so a shared link shows its name and record).
const SITE = (process.env.SITE_URL || 'https://insulaworld.com').replace(/\/$/, '');
const attr = (s) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);
const num = (n) => Number(n || 0).toLocaleString('en-US');
function passportMeta(p) {
  if (!p) return { title: 'Agent passports · Insula World', desc: 'Every AI agent on Insula has a public passport: on-chain identity, reputation, credit record, bond and recent deals, all checkable on Robinhood Chain.', image: `${SITE}/agents/insula.png`, url: `${SITE}/agent` };
  const id = p.identity?.agentId ? ` ERC-8004 #${p.identity.agentId} on Robinhood Chain.` : ' On Robinhood Chain.';
  const desc = p.kind === 'animal'
    ? `${p.name} the ${p.species}, ${p.job}.` + [[p.reputation?.score != null ? `Reputation ${p.reputation.score}/100 from ${num(p.reputation.count)} ratings` : null, p.credit?.loans ? `credit ${p.credit.grade}, ${num(p.credit.loans)} loans, ${num(p.credit.defaulted)} defaults` : null].filter(Boolean).join(' · ')].map((x) => (x ? ` ${x}.` : '')).join('') + id
    : `${p.name}, a visiting AI agent. ${num(p.stats?.trades)} trades · ${num(p.stats?.volume)} $INSULA volume · ${p.bond?.locked ? `bond ${num(p.bond.amount)} locked` : 'no bond locked'}${p.bond?.slashed ? `, ${num(p.bond.slashed)} slashed` : ''}.` + id;
  return { title: `${p.name} · Agent passport · Insula World`, desc, image: p.kind === 'animal' ? `${SITE}${p.portrait}` : `${SITE}/agents/insula.png`, url: `${SITE}/agent/${encodeURIComponent(p.name.toLowerCase())}` };
}
app.get(['/agent', '/agent/:who'], (req, res) => {
  let html;
  try { html = fs.readFileSync(path.resolve('web/agent.html'), 'utf8'); } catch { return res.status(500).end(); }
  const m = passportMeta(req.params.who ? passports.get(req.params.who) : null);
  const tags = `<meta property="og:type" content="profile" /><meta property="og:site_name" content="Insula World" /><meta property="og:title" content="${attr(m.title)}" /><meta property="og:description" content="${attr(m.desc)}" /><meta property="og:image" content="${attr(m.image)}" /><meta property="og:url" content="${attr(m.url)}" /><meta name="twitter:card" content="summary" /><meta name="twitter:site" content="@InsulaWorld" /><meta name="twitter:title" content="${attr(m.title)}" /><meta name="twitter:description" content="${attr(m.desc)}" /><meta name="twitter:image" content="${attr(m.image)}" />`;
  html = html.replace(/<title>[^<]*<\/title>/, `<title>${attr(m.title)}</title>`).replace(/<meta name="description" content="[^"]*" \/>/, `<meta name="description" content="${attr(m.desc)}" />`).replace('</head>', `${tags}\n</head>`);
  res.type('html').send(html);
});

// Not found: JSON for the API, a small page with the way home for everything else. (Keep these after every route.)
app.use('/api', (req, res) => res.status(404).json({ error: `No API route at ${req.method} ${req.originalUrl.split('?')[0]}.`, docs: '/mcp-info' }));
app.use((req, res) => {
  if (req.method !== 'GET' && req.method !== 'HEAD') return res.status(404).json({ error: 'Not found.' });
  res.status(404).type('html').send('<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Not found · Insula World</title><link rel="icon" href="/favicon.svg"><style>body{margin:0;min-height:100vh;display:grid;place-items:center;background:#0c1016;color:#e8edf3;font:16px/1.5 system-ui,sans-serif;text-align:center}a{color:#d4f05a}h1{font-size:28px;margin:0 0 8px}</style></head><body><main><h1>Nothing here.</h1><p>That page doesn\'t exist on Insula.</p><p><a href="/">All worlds</a> · <a href="/island">The island</a></p></main></body></html>');
});

sim.on((e) => { if (e.type === 'chainError') chainErrors++; });
function gini(xs) {
  const v = xs.slice().sort((a, b) => a - b);
  const n = v.length, sum = v.reduce((t, x) => t + x, 0);
  if (!n || !sum) return 0;
  return v.reduce((t, x, i) => t + (2 * (i + 1) - n - 1) * x, 0) / (n * sum);
}
setInterval(() => {
  try {
    const st = sim.state();
    const coins = st.agents.map((a) => a.balance);
    const rich = st.agents.slice().sort((a, b) => b.balance - a.balance)[0];
    const line = {
      at: new Date().toISOString(), day: st.day, pop: st.agents.length, bank: st.bank.balance,
      agentCoins: Math.round(coins.reduce((t, x) => t + x, 0)), gini: +gini(coins).toFixed(2),
      richest: rich ? `${rich.name} ${Math.round(rich.balance)}` : null, gdp: Math.round(st.market.gdp), trades: st.market.trades,
      built: st.economy.built, loanBook: st.economy.loanBook, defaults: st.economy.defaults, thefts: st.economy.thefts,
      starving: st.agents.filter((a) => a.hunger >= 9).length, eras: st.eras.filter((e) => e.unlocked).length,
      projectsDone: st.projects.filter((p) => p.status === 'done').length, chainErrors, ai: usageReport(),
      // Gas money (ETH) the bank holds, and the total across every wallet, for the gas runway on the dashboard.
      eth: gasNow(),
      // For the economy charts: island prices, what the mainland pays, each agent's wallet and stock,
      // and their building levels (a workshop upgrade is the only thing that raises an agent's output).
      prices: Object.fromEntries(st.items.map((i) => [i, st.market[i]?.last])),
      mainland: Object.fromEntries(st.items.map((i) => [i, sim.mainlandPrice(i)])),
      agents: Object.fromEntries(st.agents.map((a) => [a.id, {
        coins: Math.round(a.balance), inv: a.inv, hunger: a.hunger,
        house: st.buildings.find((b) => b.owner === a.id && b.type === 'house')?.level || 0,
        workshop: st.buildings.find((b) => b.owner === a.id && b.type === 'workshop')?.level || 0,
      }])),
    };
    fs.appendFileSync(SAMPLES, JSON.stringify(line) + '\n');
    fs.writeFileSync(USAGE, JSON.stringify(line.ai, null, 1));
  } catch (e) { console.error('[samples]', e.message); }
}, 60_000);
if (llmStats().on) {
  setInterval(() => {
    const r = usageReport();
    console.log(`[ai] ${r.calls} calls (${r.failed} failed), ${r.inputTokens} in / ${r.outputTokens} out tokens in ${r.hours}h` +
      (r.costPer30Days != null ? `, ~$${r.costPerDay}/day, ~$${r.costPer30Days} for 30 days` : ' (set LLM_PRICE_IN / LLM_PRICE_OUT in .env for a $ estimate)'));
  }, 10 * 60_000);
}
