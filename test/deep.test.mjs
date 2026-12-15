// The Deep: the sea agents under the island. It opens only with the deep era AND once every sea agent has a
// wallet; Lift sales are real payments (animal -> sea agent) with a memo; barter below costs no coins; it saves.
process.env.LLM = 'off';
process.env.DEEP_TIME_SCALE = '0.001';
import test from 'node:test';
import assert from 'node:assert/strict';
import { generateWorld } from '../server/world.js';
import { Sim } from '../server/sim.js';
import { ERAS } from '../server/eras.js';
import { SEA_IDS, RESOURCES } from '../server/agents.js';
import { seabedY } from '../server/deep.js';

const world = generateWorld({ seed: 1337 });
function mkChain(withSea = true) {
  const balances = { bank: 1e6 };
  const payments = [];
  return {
    mode: 'evm', balances, payments,
    addressOf: (id) => (!withSea && SEA_IDS.includes(id) ? undefined : `0x${id}`), accountUrl: () => null,
    balance: (id) => balances[id] ?? 0,
    transfer: async (from, to, amount, memo) => {
      if ((balances[from] ?? 0) < amount) throw new Error(`${from} is broke`);
      balances[from] -= amount; balances[to] = (balances[to] ?? 0) + amount;
      payments.push({ from, to, amount, memo }); return { sig: `s${payments.length}`, url: null };
    },
  };
}
const era = ERAS.find((e) => e.id === 'deep');

test('the Deep era waits for the sea wallets, then opens with three sea agents and welcome grants', async () => {
  assert.ok(era && era.needs.sea && era.unlock.deep);
  const closed = new Sim(world, mkChain(false), {});
  assert.equal(closed.deep.ready(), false);
  const sim = new Sim(world, mkChain(true), {});
  assert.equal(sim.deep.ready(), true);
  assert.equal(sim.state().deep.open, false);
  await sim.deep.openDeep();
  const v = sim.state().deep;
  assert.equal(v.agents.length, 3);
  for (const a of v.agents) {
    assert.ok(a.y < -15, `${a.id} is on the seabed`);
    assert.equal(sim.chain.balance(a.id), 300);
  }
  assert.ok(sim.chain.payments.every((p) => p.from === 'bank' && /rule:welcome/.test(p.memo)));
  // Kelp and coral are goods on the island once the era is in, but only the Deep can gather them.
  sim.unlocked.add('deep');
  assert.ok(sim.itemsOpen().includes('kelp') && sim.itemsOpen().includes('coral'));
  const someone = Object.values(sim.agents)[0];
  const opts = sim.optionsFor(someone);
  assert.ok(!opts.some((o) => o.action === 'work' && RESOURCES[o.item].deep), 'no gathering kelp or coral on the island');
  assert.ok(!opts.some((o) => o.action === 'import' && RESOURCES[o.item].deep), 'no importing it either');
});

test('specialists barter below: a coral cutter low on kelp swaps coral for Gil\'s kelp, with no payment', async () => {
  const chain = mkChain(true);
  const sim = new Sim(world, chain, {});
  await sim.deep.openDeep();
  const { oona, gil, mara } = sim.deep.agents;
  oona.inv.kelp = 2; oona.inv.coral = 5; gil.inv.kelp = 16; gil.inv.coral = 0; mara.inv.kelp = 4;
  const pays = chain.payments.length;
  assert.equal(await sim.deep.barterOnce('oona'), true);
  assert.deepEqual([oona.inv.kelp, oona.inv.coral, gil.inv.kelp, gil.inv.coral], [6, 4, 12, 1]);
  assert.equal(sim.deep.stats.barters, 1);
  assert.equal(chain.payments.length, pays, 'barter moves no coins');
  assert.equal(await sim.deep.barterOnce('oona'), false, 'one barter per agent per gap');
  gil.inv.kelp = 5; mara.lastBarter = 0; mara.inv.coral = 2; mara.inv.kelp = 1;
  assert.equal(await sim.deep.barterOnce('mara'), false, 'nobody has kelp to spare');
});

test('a Lift trip sells to an animal on-chain, buys fruit to take down, and saves', async () => {
  const chain = mkChain(true);
  const sim = new Sim(world, chain, {});
  await sim.deep.openDeep();
  for (const a of Object.values(sim.agents)) chain.balances[a.id] = 2000;
  const felix = sim.agents.felix;
  felix.inv.fruit = 20; sim.unlocked.add('orchard');
  const oona = sim.deep.agents.oona;
  oona.inv.coral = 6;
  const before = chain.payments.length;
  await sim.deep.liftTrip('oona', { item: 'coral', qty: 6 });
  const lift = chain.payments.slice(before);
  const sale = lift.find((p) => p.to === 'oona');
  assert.ok(sale, 'an animal paid Oona');
  assert.match(sale.memo, /rule:lift/);
  assert.equal(oona.inv.coral, 0);
  const buyer = sim.agents[sale.from];
  assert.equal(buyer.inv.coral, 6);
  assert.equal(sale.amount, 6 * sim.deep.price('coral'));
  const back = lift.find((p) => p.from === 'oona');
  assert.ok(back && sim.agents[back.to], 'Oona bought something from an animal');
  assert.equal(oona.lift, null);
  const saved = JSON.parse(JSON.stringify(sim.serialize()));
  const again = new Sim(world, chain, { saved });
  assert.equal(again.deep.open, true);
  assert.equal(again.deep.agents.oona.inv.coral, 0);
  assert.equal(again.deep.stats.liftSales, sim.deep.stats.liftSales);
});

test('the seabed sits far under the water, with a trench deeper than the reef', () => {
  const sim = new Sim(world, mkChain(true), {});
  const P = sim.deep.P;
  assert.ok(seabedY(P.trench.x, P.trench.z, P) < seabedY(P.reef.x, P.reef.z, P) - 4);
  for (const k of ['lift', 'kelp', 'reef', 'trench']) assert.ok(P[k].x > 2 && P[k].x < world.size - 2 && P[k].z > 2 && P[k].z < world.size - 2, k);
});
