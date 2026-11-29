// Sleep cycles in shifts: each animal sleeps about a third of each sky cycle (no decisions, so no AI calls and
// no payments), shifts are staggered so about two thirds are always awake, and reshuffled every cycle so who is
// awake together keeps changing. The thief always works nights. SLEEP=off keeps everyone awake.
process.env.LLM = 'off';
import test from 'node:test';
import assert from 'node:assert/strict';
import { generateWorld } from '../server/world.js';
import { Sim } from '../server/sim.js';

const SKY_MS = 10 * 60 * 1000;
const world = generateWorld({ seed: 1337 });
const chain = { mode: 'mock', addressOf: (id) => `MOCK-${id}`, accountUrl: () => null, balance: () => 1e6, transfer: async () => ({ sig: null }) };
const at = (sim, phase) => { sim.started = Date.now() - phase * SKY_MS; };

test('every animal sleeps about a third of the time, about two thirds are awake, and shifts keep mixing', () => {
  const sim = new Sim(world, chain, {});
  // A bigger island than the test world: extra animals with ids, so shift groups have real sizes.
  const base = Object.values(sim.agents)[0];
  for (let i = 0; i < 14; i++) sim.agents[`x${i}`] = { ...base, id: `x${i}`, role: null };
  const all = Object.values(sim.agents);
  const N = 60 * 100; // 60 cycles, 100 samples each
  let minAwake = all.length;
  const asleep = Object.fromEntries(all.map((a) => [a.id, 0]));
  const together = new Map();
  for (let i = 0; i < N; i++) {
    at(sim, i / 100);
    const up = all.filter((a) => !sim.isSleepTime(a));
    minAwake = Math.min(minAwake, up.length);
    for (const a of all) if (sim.isSleepTime(a)) asleep[a.id]++;
    for (const a of up) for (const b of up) if (a.id < b.id) together.set(`${a.id}|${b.id}`, (together.get(`${a.id}|${b.id}`) || 0) + 1);
  }
  for (const [id, n] of Object.entries(asleep)) assert.ok(n / N > 0.28 && n / N < 0.36, `${id} asleep ${(100 * n / N).toFixed(1)}%`);
  assert.ok(minAwake >= Math.floor(all.length * 0.55), `only ${minAwake} of ${all.length} awake at one point`);
  // Mixing: every pair of animals is awake together a good share of the time (a fixed split would leave some
  // pairs at ~36%); and an animal's shift changes from cycle to cycle.
  const ids = all.filter((a) => a.role !== 'thief').map((a) => a.id);
  for (const x of ids) for (const y of ids) if (x < y) assert.ok((together.get(`${x}|${y}`) || 0) / N > 0.38, `${x} and ${y} rarely ${((together.get(`${x}|${y}`) || 0) / N).toFixed(3)} awake together`);
  const shifts = new Set(Array.from({ length: 10 }, (_, k) => sim.sleepShift(sim.agents.x0, k)));
  assert.ok(shifts.size >= 2, 'shifts reshuffle between cycles');
  const thief = all.find((a) => a.role === 'thief');
  if (thief) for (let i = 0; i < 20; i++) { at(sim, i + 0.8); assert.equal(sim.isSleepTime(thief), false, 'the thief is up at night'); }
  process.env.SLEEP = 'off'; assert.ok(all.every((a) => !sim.isSleepTime(a))); delete process.env.SLEEP;
});

test('an animal on its sleep shift makes no decisions', async () => {
  const sim = new Sim(world, chain, {});
  sim.start();
  // Find a moment when someone in this small test world is on a sleep shift.
  let p = 0.7;
  while (!Object.values(sim.agents).some((a) => sim.isSleepTime(a)) && p < 3) { at(sim, p); p += 0.01; }
  at(sim, p + 0.05);
  const sleepers = Object.values(sim.agents).filter((a) => sim.isSleepTime(a));
  assert.ok(sleepers.length >= 1);
  const before = Object.fromEntries(sleepers.map((a) => [a.id, a.decision?.id]));
  await new Promise((r) => setTimeout(r, 9000));
  const decided = sleepers.filter((a) => a.decision?.id && a.decision.id !== before[a.id]);
  assert.equal(decided.length, 0, `decided while asleep: ${decided.map((a) => a.name).join(', ')}`);
  // Asleep means in bed, unless someone else woke it up for a deal they started (engaged).
  const idle = sleepers.filter((a) => !a.engaged && !/negotiat|deal|trade/.test(a.task || ''));
  assert.ok(idle.every((a) => /sleep|home/.test(a.task || '')), sleepers.map((a) => `${a.name}: ${a.task}`).join('; '));
  setTimeout(() => process.exit(0), 500).unref?.(); // the sim's timers would keep the test running
});
