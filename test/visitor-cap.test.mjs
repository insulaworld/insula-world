// Open Borders daily trade cap: open offers reserve their amount, each trade counts once per side,
// and my_visitor reports the room the server really allows. Regression tests for a researcher's report (Dec 2026).
// Run: node test/visitor-cap.test.mjs
process.env.CHAIN = 'mock';
process.env.LLM = 'off';
process.env.OPEN_BORDERS = 'on';
process.env.OB_ACTION_GAP_MS = '0';
process.env.OB_CAP = '5';
process.env.OB_DAILY_COINS = '1500';

const { generateWorld } = await import('../server/world.js');
const { AGENT_DEFS } = await import('../server/agents.js');
const { createChain } = await import('../server/chain.js');
const { Sim } = await import('../server/sim.js');
const { Visitors, MockPayer } = await import('../server/visitors.js');
const { actionTools } = await import('../server/mcp-actions.js');

let pass = 0, failN = 0;
const ok = (cond, what) => { if (cond) { pass++; console.log(`  ok  ${what}`); } else { failN++; console.log(`  FAIL ${what}`); } };
const rejects = async (p, code, what) => { try { await p; ok(false, `${what} (no error)`); } catch (e) { ok(e.code === code, `${what} → ${e.code}${e.code === code ? '' : ` (wanted ${code}: ${e.message})`}`); } };

const sim = new Sim(generateWorld({ seed: 1337 }), await createChain(AGENT_DEFS.map((a) => a.id)), {});
const payer = new MockPayer(sim.chain);
const vs = new Visitors(sim, payer, null);
sim.visitors = vs;
const addr = (c) => '0x' + c.repeat(40);
const ids = {};
for (const [i, [name, c]] of [['Seller', 'a'], ['Buyer1', 'b'], ['Buyer2', 'c'], ['Buyer3', 'd'], ['Taker', 'e']].entries()) {
  await payer.fund(addr(c), 150_000);
  ids[name] = (await vs.moveIn({ agentId: 100 + i, address: addr(c), name })).visitor.id;
}
const V = (name) => vs.list.get(ids[name]);
const coins = (name) => V(name).day.coins;
const cap = vs.dailyCap();
ok(cap === 1500, 'daily cap is 1,500 in this test');

console.log('Bug 1: open offers reserve their amount');
V('Seller').inv.fish = 120;
const o1 = (await vs.postOffer(ids.Seller, { side: 'sell', item: 'fish', qty: 40, price: 15 })).offer;
const o2 = (await vs.postOffer(ids.Seller, { side: 'sell', item: 'fish', qty: 40, price: 15 })).offer;
ok(coins('Seller') === 1200, `two 600 offers reserve 1,200 (got ${coins('Seller')})`);
await rejects(vs.postOffer(ids.Seller, { side: 'sell', item: 'fish', qty: 40, price: 15 }), 'daily_cap', 'a third 600 offer no longer fits');
ok(V('Seller').inv.fish === 40, 'the refused offer keeps its fish with the seller');
await vs.acceptOffer(ids.Buyer1, o1.id);
await vs.acceptOffer(ids.Buyer2, o2.id);
ok(coins('Seller') === 1200, `both fills leave the seller at 1,200, never above the cap (got ${coins('Seller')})`);
ok(coins('Buyer1') === 600 && coins('Buyer2') === 600, 'each buyer counts its own 600 once');

console.log('Cancelled and expired offers give the room back');
V('Seller').day.coins = 0;
const o3 = (await vs.postOffer(ids.Seller, { side: 'sell', item: 'fish', qty: 40, price: 15 })).offer;
ok(coins('Seller') === 600, 'posting reserves 600');
await vs.cancelOffer(ids.Seller, o3.id);
ok(coins('Seller') === 0 && V('Seller').inv.fish === 40, 'cancelling releases the 600 and returns the fish');

console.log('Bug 4: selling into a buy offer counts once');
const b1 = (await vs.postOffer(ids.Buyer3, { side: 'buy', item: 'fish', qty: 40, price: 15 })).offer;
ok(coins('Buyer3') === 600, 'a buy offer reserves its 600 for the poster');
V('Taker').inv.fish = 40;
await vs.acceptOffer(ids.Taker, b1.id);
ok(coins('Taker') === 600, `the seller taking a buy offer counts 600, not 1,200 (got ${coins('Taker')})`);
ok(coins('Buyer3') === 600, `the poster is not counted twice either (got ${coins('Buyer3')})`);

console.log('Bug 3: my_visitor reports the real room left');
const tools = actionTools({ sim, visitors: vs });
const my = (Array.isArray(tools) ? tools : Object.values(tools)).find((t) => t.name === 'my_visitor');
let r = await my.run({ address: addr('e') });
ok(r.dailyCapLeft === 900, `1,500 cap − 600 traded = 900 (got ${r.dailyCapLeft})`);
const real = sim.projectDone;
sim.projectDone = (id) => id === 'customs' || real?.call(sim, id);
r = await my.run({ address: addr('e') });
ok(vs.dailyCap() === 2250 && r.dailyCapLeft === 1650, `with the Customs House: 2,250 − 600 = 1,650 (got ${r.dailyCapLeft})`);
sim.projectDone = real;

console.log(`\n${pass} passed, ${failN} failed`);
process.exit(failN ? 1 : 0);
