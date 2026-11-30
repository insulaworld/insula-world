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
  assert.equal(sim.serialize().orders.length, 1, 'open orders are saved');
  const released = [];
  sim.bull = { live: true, expiryHours: 168, save: () => ({}), release: async (x) => { released.push(x); return { id: x.id, url: `https://www.bull.family/agreement/${x.id}` }; } };
  await sim.bullSweep();
  assert.deepEqual(released, [{ id: '77', payee: b, amount: 132 }]);
  const ev = sim.history.at(-1);
  assert.equal(ev.kind, 'escrow');
  assert.match(ev.text, /6 ore delivered to/);
  assert.equal(ev.bull.url, 'https://www.bull.family/agreement/77');
  assert.equal(sim.orders.length, 0);
  assert.equal(sim.serialize().orders.length, 0);
});
