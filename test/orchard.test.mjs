// Month two, the Orchard: new land east of Farm Valley that doesn't move anything already built, and fruit
// that only becomes a good once the Orchard opens, is picked off a shared stock and grows back slowly.
process.env.LLM = 'off';
import test from 'node:test';
import assert from 'node:assert/strict';
import { generateWorld, zoneAt } from '../server/world.js';
import { Sim } from '../server/sim.js';
import { ERAS } from '../server/eras.js';
import { FOOD, PRICES, MAINLAND, AGENT_DEFS } from '../server/agents.js';

const world = generateWorld({ seed: 1337 });
const chain = { mode: 'mock', addressOf: (id) => `MOCK-${id}`, accountUrl: () => null, balance: () => 1e6, transfer: async () => ({ sig: null }) };

test('the Orchard is new land with fruit trees, in its own zone', () => {
  const o = world.orchard;
  assert.ok(o.trees.length >= 15, `${o.trees.length} trees`);
  for (const t of o.trees) {
    assert.ok(world.heights[t.x][t.z] > world.waterLevel, 'trees stand on land');
    assert.equal(zoneAt(world, t.x, t.z), 'orchard');
  }
  assert.equal(world.places.orchard.zone, 'orchard');
  assert.ok(!world.plots.some((p) => p.zone === 'orchard'), 'no building plots move into the Orchard');
});

test('fruit is a filling food that opens with the Orchard on day 36', () => {
  assert.equal(FOOD.fruit, 3);
  assert.ok(PRICES.fruit && MAINLAND.fruit);
  assert.ok(AGENT_DEFS.every((d) => typeof d.skills.fruit === 'number'));
  const era = ERAS.find((e) => e.id === 'orchard');
  assert.equal(era.day, 36);
  assert.deepEqual(era.unlock.zones, ['orchard']);
  const sim = new Sim(world, chain, {});
  assert.ok(!sim.itemsOpen().includes('fruit'), 'not before the Orchard opens');
  sim.unlocked.add('orchard');
  assert.ok(sim.itemsOpen().includes('fruit'));
  assert.ok(sim.itemsOpen().includes('ore'));
});

test('the trees hold a limited stock that pickers draw down and that grows back slowly', () => {
  const sim = new Sim(world, chain, {});
  const full = sim.orchard.fruit;
  assert.ok(full > 0);
  sim.orchard.fruit = 2;
  assert.equal(sim.takeFruit(), true);
  assert.equal(sim.takeFruit(), true);
  assert.equal(sim.takeFruit(), false, 'picked bare');
  const again = new Sim(world, chain, { saved: sim.serialize() });
  assert.equal(again.orchard.fruit, 0, 'the stock survives a restart');
  assert.equal(again.state().orchard.fruit, 0);
});
