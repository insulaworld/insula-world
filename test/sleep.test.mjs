// Sleep cycles: from dusk to sunrise the animals sleep (no decisions, so no AI calls and no payments);
// only the thief stays up. SLEEP=off keeps everyone awake.
process.env.LLM = 'off';
import test from 'node:test';
import assert from 'node:assert/strict';
import { generateWorld } from '../server/world.js';
import { Sim } from '../server/sim.js';

const SKY_MS = 10 * 60 * 1000;
const world = generateWorld({ seed: 1337 });
const chain = { mode: 'mock', addressOf: (id) => `MOCK-${id}`, accountUrl: () => null, balance: () => 1e6, transfer: async () => ({ sig: null }) };
const at = (sim, phase) => { sim.started = Date.now() - phase * SKY_MS; };

test('night is sleep time; day is not', () => {
  const sim = new Sim(world, chain, {});
  at(sim, 0.8); assert.equal(sim.isSleepTime(), true);
  at(sim, 0.3); assert.equal(sim.isSleepTime(), false);
  at(sim, 0.8); process.env.SLEEP = 'off'; assert.equal(sim.isSleepTime(), false); delete process.env.SLEEP;
});

test('at night only the thief makes decisions', async () => {
  const sim = new Sim(world, chain, {});
  sim.start();
  at(sim, 0.75); // deep night, well over a minute until sunrise
  const before = Object.fromEntries(Object.values(sim.agents).map((a) => [a.id, a.decision?.id]));
  await new Promise((r) => setTimeout(r, 9000));
  const decided = Object.values(sim.agents).filter((a) => a.decision?.id && a.decision.id !== before[a.id]);
  assert.ok(decided.every((a) => a.role === 'thief'), `decided at night: ${decided.map((a) => a.name).join(', ')}`);
  const asleep = Object.values(sim.agents).filter((a) => a.role !== 'thief' && /sleep/.test(a.task || ''));
  assert.ok(asleep.length >= Object.keys(sim.agents).length - 2, `${asleep.length} asleep`);
  setTimeout(() => process.exit(0), 500).unref?.(); // the sim's timers would keep the test running
});
