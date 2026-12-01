// Bulk goods orders through Bull escrow: an open order survives a restart and is released by the sweep, then dropped.
process.env.LLM = 'off';
import test from 'node:test';
import assert from 'node:assert/strict';
import { generateWorld } from '../server/world.js';
import { Sim } from '../server/sim.js';

const world = generateWorld({ seed: 1337 });
const chain = { mode: 'mock', addressOf: (id) => `MOCK-${id}`, accountUrl: () => null, balance: () => 1e6, transfer: async () => ({ sig: null }) };

test('an open Bull order is saved, released by the sweep with a delivery line, then dropped', async () => {
  const [a, b] = Object.keys(new Sim(world, chain, {}).agents);
  const order = { id: 9001, kind: 'order', type: '6 ore', client: a, builder: b, fee: 132, status: 'done', bull: { id: '77', released: false, lockedAt: Date.now() } };
  const sim = new Sim(world, chain, { saved: { orders: [order] } });
  assert.ok(sim.serialize().orders.some((o) => o.bull.id === '77'), 'open orders are saved');
  const released = [];
  sim.bull = { live: true, expiryHours: 168, save: () => ({}), release: async (x) => { released.push(x); return { id: x.id, url: `https://www.bull.family/agreement/${x.id}` }; } };
  await sim.bullSweep();
  assert.deepEqual(released.filter((x) => x.id === '77'), [{ id: '77', payee: b, amount: 132, contract: null }]);
  assert.ok(!released.some((x) => x.id === '29'), 'the stray escrow is never released');
  const ev = sim.history.filter((e) => e.kind === 'escrow').at(-1);
  assert.equal(ev.kind, 'escrow');
  assert.match(ev.text, /6 ore delivered to/);
  assert.equal(ev.bull.url, 'https://www.bull.family/agreement/77');
  assert.ok(!sim.orders.some((o) => o.bull.id === '77'));
});

test('the stray Nov 30 escrow is tracked for a refund to the buyer, never released to the seller', async () => {
  const sim = new Sim(world, chain, {});
  const stray = sim.orders.find((o) => o.bull.id === '29');
  assert.ok(stray, 'adopted on load');
  const calls = [];
  sim.bull = { live: true, expiryHours: 168, save: () => ({}), release: async (x) => { calls.push(['release', x]); }, refund: async (x) => { calls.push(['refund', x]); return true; } };
  await sim.bullSweep();
  assert.equal(calls.length, 0, 'nothing before it expires');
  stray.bull.lockedAt = Date.now() - 170 * 3_600_000;
  await sim.bullSweep();
  assert.deepEqual(calls, [['refund', { id: '29', payer: 'penny', amount: 182, contract: '0x7AB58fAAe65eFCF0037635382cAA546EaC233DA6' }]]);
  const again = new Sim(world, chain, { saved: sim.serialize() });
  assert.ok(!again.orders.some((o) => o.bull.id === '29'), 'not adopted again after the refund');
});
