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

test('the stray Nov 30 escrow (#29) is closed: it was refunded to the buyer on-chain on Dec 7', async () => {
  const sim = new Sim(world, chain, {});
  assert.ok(!sim.orders.some((o) => o.bull.id === '29'), 'not adopted');
  assert.ok(sim.refundsDone.includes('29'));
  // A save from before the refund still carries the stray order: it is dropped on load, never refunded twice.
  const old = new Sim(world, chain, { saved: { ...sim.serialize(), refundsDone: [], orders: [{ id: 'stray-29', kind: 'order', type: '14 fish', client: 'penny', builder: 'bea', fee: 182, status: 'refund', bull: { id: '29', released: false } }] } });
  assert.ok(!old.orders.some((o) => o.bull.id === '29'));
  const calls = [];
  old.bull = { live: true, expiryHours: 168, save: () => ({}), release: async (x) => calls.push(x), refund: async (x) => { calls.push(x); return true; } };
  await old.bullSweep();
  assert.equal(calls.length, 0);
});
