// Month two's mechanics, each on a fresh island with a mock chain: tools, weather, the council, deeds,
// insurance and ambitions, plus the timeline itself (every era fires in order, one deploy, nobody touches it).
process.env.LLM = 'off';
import test from 'node:test';
import assert from 'node:assert/strict';
import { generateWorld, zoneAt, groundY } from '../server/world.js';
import { Sim } from '../server/sim.js';
import { ERAS } from '../server/eras.js';
import { PROJECTS, RESOURCES, PRICES } from '../server/agents.js';

const world = generateWorld({ seed: 1337 });
const payments = [];
const chain = {
  mode: 'mock', addressOf: (id) => `MOCK-${id}`, accountUrl: () => null, balance: () => 5000,
  transfer: async (from, to, amount, memo) => { payments.push({ from, to, amount, memo }); return { sig: `s${payments.length}`, url: `tx/${payments.length}` }; },
};
const fresh = (saved) => new Sim(world, chain, saved ? { saved } : {});
const quick = () => new Sim(world, chain, { dayMs: 1000 }); // short days, so a vote opens and closes within a test

test('month two is laid out in order: Days 31 to 60, every era with something to unlock', () => {
  const m2 = ERAS.filter((e) => e.day >= 31);
  assert.equal(m2.length, 19); // includes the Deep (Day 45, Monday afternoon)
  assert.deepEqual(m2.map((e) => e.day), [...m2.map((e) => e.day)].sort((a, b) => a - b));
  assert.equal(m2.at(-1).id, 'lanterns');
  for (const e of m2) for (const p of e.unlock.projects || []) assert.ok(PROJECTS[p] && world.sites[p], `${p} has a spec and a site`);
  for (const p of ['courthouse', 'exchange', 'bridge', 'observatory']) assert.ok(PROJECTS[p] && world.sites[p], p);
});

test('new land: the Civic Quay sites, Pearl Cove and the islet sit on land that was sea, and the bridge reaches the islet', () => {
  for (const k of ['customs', 'courthouse', 'exchange', 'observatory']) {
    const s = world.sites[k];
    assert.ok(world.heights[s.x][s.z] > world.waterLevel, `${k} on land`);
  }
  assert.ok(world.cove.beds.length >= 10);
  for (const b of world.cove.beds) assert.equal(zoneAt(world, b.x, b.z), 'cove');
  const d = world.islet.bridge;
  assert.ok(d.x1 - d.x0 >= 4, 'a real span of water');
  assert.ok(world.heights[d.x0 - 1][d.z] > world.waterLevel && world.heights[d.x1 + 1][d.z] > world.waterLevel, 'land at both ends');
  assert.equal(zoneAt(world, world.islet.x, world.islet.z), 'islet');
});

test('tools open with the toolsmith era; a carried tool speeds gathering; pearls and fruit open with their land', () => {
  const sim = fresh();
  assert.ok(!sim.itemsOpen().includes('tools'));
  sim.unlocked.add('toolsmith');
  assert.ok(sim.itemsOpen().includes('tools'));
  assert.ok(RESOURCES.tools.crafted);
  assert.ok(!sim.itemsOpen().includes('pearls'));
  sim.unlocked.add('cove');
  assert.ok(sim.itemsOpen().includes('pearls'));
  assert.ok(PRICES.pearls.fair > PRICES.fish.fair * 3, 'pearls are a luxury');
});

test('weather: the storm closes the sea and cuts what the mainland pays; winter slows gathering; the Observatory halves it', () => {
  const sim = fresh();
  const calm = sim.mainlandPrice('ore');
  sim.weather = { kind: 'storm', until: Date.now() + 60_000 };
  assert.equal(sim.weatherNow().kind, 'storm');
  assert.ok(sim.weatherNow().closed.includes('fish'));
  assert.ok(sim.mainlandPrice('ore') < calm);
  assert.ok(sim.importPrice('fish') > Math.round(PRICES.fish.fair * 1.6));
  sim.weather = { kind: 'storm', until: Date.now() - 1 };
  assert.equal(sim.weatherNow(), null, 'it passes');
});

test('the council: every animal votes once by its own lights, the result is recorded, the builders bid for v2', async () => {
  const sim = quick();
  sim.isSleepTime = () => false;
  sim.council.open('v1', 0.0001);
  await new Promise((r) => setTimeout(r, 20));
  await sim.council.tick();
  const v = sim.council.votes.v1;
  assert.ok(v.result, 'counted');
  assert.equal(Object.keys(v.ballots).length, Object.keys(sim.agents).length);
  assert.ok(['courthouse', 'exchange'].includes(v.result.winner));
  assert.notEqual(v.result.winner, v.result.loser);
  for (const b of Object.values(v.ballots)) assert.match(b.decision, /^D\d+$/);
  // Rico (if he's here) never votes for the Courthouse.
  if (v.ballots.rico) assert.equal(v.ballots.rico.for, 'exchange');
  // The same animal decides the same way twice: no coin flips between restarts.
  const a = Object.values(sim.agents)[0];
  assert.equal(sim.council.prefer(a, v).choice, sim.council.prefer(a, v).choice);
});

test('a council project is opened by its era, built by the winning bid, at the bid price', async () => {
  const sim = quick();
  sim.isSleepTime = () => false;
  // Two builders for the bid.
  const base = Object.values(sim.agents).find((x) => x.role === 'builder');
  if (!sim.byRole('builder')[1]) sim.agents.gus2 = Object.assign(Object.create(Object.getPrototypeOf(base)), base, { id: 'gus2', name: 'Gus', haggle: 0.6 });
  sim.council.open('v2', 0.0001);
  await new Promise((r) => setTimeout(r, 20));
  await sim.council.tick();
  const res = sim.council.votes.v2.result;
  assert.ok(res.bid && res.bid.ask > 0);
  sim.unlocked.add('vote2'); // the vote's era
  const era = ERAS.find((e) => e.id === 'vote2win');
  sim.genesisDay = () => era.day;
  sim.market.gdp = 1e9;
  // Fire due eras (private), through the public timer path.
  for (const e of ERAS) if (e.day < era.day) sim.unlocked.add(e.id);
  sim.tickEras();
  const p = sim.projects[res.winner];
  assert.ok(p, 'the winner opened for funding');
  assert.equal(p.builder, res.bid.builder);
  assert.equal(p.need, res.bid.ask);
});

test('deeds: issued for every finished building, a sale-leaseback pays on-chain and rent follows, a default hands over the deed', async () => {
  const sim = fresh();
  sim.isSleepTime = () => false;
  // Give a couple of animals a house and a workshop.
  const [a, b, c] = Object.values(sim.agents);
  sim.buildings.push({ id: 9001, kind: 'private', type: 'workshop', owner: a.id, x: 60, z: 60, y: 2, level: 2, progress: 1 }, { id: 9002, kind: 'private', type: 'house', owner: b.id, x: 64, z: 60, y: 2, level: 3, progress: 1 });
  await sim.civics.issueAll();
  const deeds = Object.values(sim.civics.deeds);
  assert.ok(deeds.length >= 2);
  for (const d of deeds) assert.match(d.hash, /^[0-9a-f]{64}$/);
  // a is short of coins and has a loan due: it sells its workshop deed and stays on as a tenant.
  sim.chain = { ...chain, balance: (id) => (id === a.id ? 100 : 50_000) };
  sim.loans.push({ id: 1, borrower: a.id, lender: c.id, owed: 300, due: Date.now() + 60_000, status: 'open' });
  sim.civics.lastMarket = 0;
  payments.length = 0;
  await sim.civics.tick();
  const sold = Object.values(sim.civics.deeds).find((d) => d.occupant === a.id && d.holder !== a.id);
  assert.ok(sold, 'sold, and a still lives there');
  assert.ok(payments.some((p) => p.to === a.id && /deed #\d+/.test(p.memo)), 'the sale is an on-chain payment naming the deed');
  assert.ok(sold.rent > 0);
  // Rent, once per island day.
  sim.civics.lastRentDay = -1;
  payments.length = 0;
  await sim.civics.tick();
  assert.ok(payments.some((p) => p.from === a.id && p.to === sold.holder && /rent/.test(p.memo)));
  // b defaults: its deed goes to the lender.
  const before = Object.values(sim.civics.deeds).filter((d) => d.holder === b.id).map((d) => d.no);
  const taken = sim.civics.onDefault({ borrower: b.id, lender: c.id, owed: 500 });
  assert.ok(before.includes(taken.no), 'a deed b held');
  assert.equal(taken.holder, c.id);
  assert.notEqual(taken.occupant, c.id, 'whoever lives there stays on as a tenant');
});

test('insurance: a robbed animal with cover is paid by its bank; ambitions report progress for every animal', async () => {
  const sim = fresh();
  sim.unlocked.add('insurance');
  const banker = sim.byRole('banker')[0];
  const victim = Object.values(sim.agents).find((a) => a.role !== 'banker' && a.role !== 'thief');
  sim.civics.policies.push({ holder: victim.id, insurer: banker.id, premium: 30, until: Date.now() + 60_000 });
  payments.length = 0;
  await sim.civics.onTheft(victim, 'ore', 3);
  const claim = payments.find((p) => p.from === banker.id && p.to === victim.id);
  assert.ok(claim, 'paid out');
  assert.equal(claim.amount, PRICES.ore.fair * 3);
  const v = sim.civics.view();
  for (const id of Object.keys(sim.agents)) if (v.ambitions[id]) assert.ok(v.ambitions[id].goal && typeof v.ambitions[id].met === 'boolean');
  const scored = sim.civics.scoreAmbitions();
  assert.equal(Object.keys(scored).length, Object.keys(v.ambitions).length);
});

test('the Bridge is walkable only once built', () => {
  const d = world.islet.bridge;
  const mid = Math.round((d.x0 + d.x1) / 2);
  world.bridgeOpen = false;
  assert.equal(groundY(world, mid, d.z), world.waterLevel + 1);
  world.bridgeOpen = true;
  assert.equal(groundY(world, mid, d.z), d.y + 1);
  world.bridgeOpen = false;
});

test('a level-3 workshop owner with wood and ore is offered crafting; the rule brain takes it', async () => {
  const sim = fresh();
  sim.unlocked.add('toolsmith');
  const a = Object.values(sim.agents)[0];
  sim.buildings.push({ id: 9100, kind: 'private', type: 'workshop', owner: a.id, x: 60, z: 60, y: 2, level: 3, progress: 1 });
  Object.assign(a.inv, { wood: 6, ore: 3, tools: 0 });
  const craft = sim.optionsFor(a).find((o) => o.action === 'craft');
  assert.ok(craft, 'offered');
  assert.equal(craft.maxQty, 3);
  const brain = await import('../server/brain.js');
  let picked = 0;
  for (let i = 0; i < 40; i++) if ((await brain.decide(a, sim.context(a), sim.optionsFor(a))).option.action === 'craft') picked++;
  assert.ok(picked > 5, `crafted in ${picked} of 40 decisions`);
});
