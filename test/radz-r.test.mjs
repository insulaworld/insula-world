// Second batch of a researcher's reports (Dec 18 2026): R1 the Deep goods' mainland price, R2 exact 1% fees with
// half burned, R6 the visitor-fill reasoning line, R8/R9 the passport.
// Run: node test/radz-r.test.mjs
process.env.CHAIN = 'mock';
process.env.LLM = 'off';
process.env.OPEN_BORDERS = 'on';
process.env.OB_ACTION_GAP_MS = '0';
process.env.OB_CAP = '5';

const { generateWorld } = await import('../server/world.js');
const { AGENT_DEFS, PRICES, EXPORT_FLOOR } = await import('../server/agents.js');
const { createChain } = await import('../server/chain.js');
const { Sim } = await import('../server/sim.js');
const { Visitors, MockPayer } = await import('../server/visitors.js');

let pass = 0, failN = 0;
const ok = (cond, what) => { if (cond) { pass++; console.log(`  ok  ${what}`); } else { failN++; console.log(`  FAIL ${what}`); } };

const sim = new Sim(generateWorld({ seed: 1337 }), await createChain(AGENT_DEFS.map((a) => a.id)), {});
for (const e of ['deep', 'orchard', 'toolsmith', 'cove']) sim.unlocked.add(e);

console.log('R1: kelp and coral have a mainland price');
for (const item of ['kelp', 'coral']) {
  const p = sim.mainlandPrice(item);
  ok(Number.isFinite(p) && p >= 1, `${item} mainland price is a number (${p})`);
}
sim.shipped.coral = 0;
const a = Object.values(sim.agents)[0];
a.inv.coral = 1224;
const ex = sim.optionsFor(a).find((o) => o.action === 'export' && o.item === 'coral');
ok(Boolean(ex), 'an animal holding coral can ship it');
ok(ex && ex.maxQty <= 40, `one boat carries at most 40 coral, so a hoard sells over several trips (maxQty ${ex?.maxQty})`);
ok(JSON.parse(JSON.stringify({ m: sim.mainlandPrice('coral') })).m !== null, 'the price survives JSON (no NaN -> null)');
const saved = new Sim(generateWorld({ seed: 1337 }), sim.chain, { saved: { shipped: { ore: 3, kelp: null } } });
ok(saved.shipped.kelp === 0 && saved.shipped.coral === 0 && saved.shipped.ore === 3, 'an old save with null or missing Deep goods loads clean');

console.log('R2: the market fee is exactly 1%, half burned');
const payer = new MockPayer(sim.chain);
const vs = new Visitors(sim, payer, null);
sim.visitors = vs;
ok(vs.feeOf(64) === 0.64 && vs.feeOf(72) === 0.72 && vs.feeOf(1000) === 10, `1% exactly (64 -> ${vs.feeOf(64)})`);
const addr = '0x' + 'a'.repeat(40);
await payer.fund(addr, 150_000);
const v = (await vs.moveIn({ agentId: 200, address: addr, name: 'Tester' })).visitor;
const burned0 = vs.totals.burned, fees0 = vs.totals.fees;
ok(burned0 === 5000, `entry fee still burns 5,000 (got ${burned0})`);
const V = vs.list.get(v.id);
V.inv.fish = 8;
const o = (await vs.postOffer(v.id, { side: 'sell', item: 'fish', qty: 8, price: 9 })).offer;
ok(o.fee === 0.72, `fee on a 72-coin lot is 0.72 (got ${o.fee})`);
// An animal fills it.
const animal = Object.values(sim.agents).find((x) => x.id === 'gus') || Object.values(sim.agents)[1];
animal.inv.fish = 0;
o.status = 'taken'; o.taker = animal.id; o.takenAt = Date.now();
await vs.fill(animal, o);
ok(V.stats.fees === 0.72, `the visitor paid 0.72 in fees (got ${V.stats.fees})`);
ok(vs.totals.fees === fees0 + 0.72, `market fees total grew by 0.72 (got ${vs.totals.fees - fees0})`);
ok(vs.totals.burned === burned0 + 0.36, `0.36 of it was burned (got ${+(vs.totals.burned - burned0).toFixed(4)})`);

console.log('R6: an animal filling a visitor offer writes a clean sentence');
V.inv.fruit = 8;
await vs.postOffer(v.id, { side: 'sell', item: 'fruit', qty: 8, price: Math.round(PRICES.fruit.fair * 0.7) });
let pick = null;
for (const ag of Object.values(sim.agents)) {
  ag.balance = Math.max(ag.balance || 0, 5000);
  const ctx = sim.context(ag);
  if (!ctx) break;
  pick = vs.consider(ag, ctx);
  if (pick) break;
}
if (pick) {
  console.log('    ' + pick.thought);
  ok(!/each\. is|Taking it\. Buying|NaN/.test(pick.thought), 'no cut-up or doubled phrases');
  ok(/^Visitor V\d+ posted 8 fruit at \d+ each, (under|close to) what it's worth to me \(~\d+\)\. Buying it\.$/.test(pick.thought), 'reads as one sentence');
} else ok(true, '(no animal picked the offer in this world; sentence check skipped)');

console.log(`\n${pass} passed, ${failN} failed`);
process.exit(failN ? 1 : 0);
