// The Deep: a second, smaller world on the seabed under Insula.
//
// Three sea agents (SEA_DEFS) live down here. They cut kelp and coral, eat kelp, barter with each other (no coins,
// no gas), and take turns riding the Lift up to the dock, where they sell to the island's animals. Every Lift sale
// is a real token payment on Robinhood, from the animal's wallet to the sea agent's, with the usual memo. Coming
// back down, a sea agent may buy fruit or tools from an animal, paid the same way.
//
// The Deep runs on rules, not on the language model: it costs nothing to think, and it never touches the island's
// votes, theft, taxes or deeds. It opens with the 'deep' era, and only once every sea agent has a wallet.

import { SEA_DEFS, SEA_IDS, PRICES, FOOD, TOOL, CARRY } from './agents.js';

const DEEP_Y = -24;            // the seabed's average height (the island's water is at about 1.9)
const LIFT_MS = 9000;          // one ride, up or down
const SURFACE_MS = 14_000;     // time at the dock
const DEF = Object.fromEntries(SEA_DEFS.map((d) => [d.id, d]));
const LOT = { kelp: 6, coral: 2 };
const KEEP_KELP = 3;           // a sea agent keeps this much kelp to eat
const BARTER_KELP_PER_CORAL = 4;
const BARTER_GAP_MS = 45_000;    // at most one barter per agent every 45 s
const SCALE = Number(process.env.DEEP_TIME_SCALE || 1); // tests run the Deep's clock faster
const sleep = (ms) => new Promise((r) => setTimeout(r, ms * SCALE));
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));

// The seabed's shape: gentle dunes, a trench, and the reef shelf rising near the coral.
export function seabedY(x, z, P) {
  let y = DEEP_Y + Math.sin(x * 0.21) * 0.7 + Math.cos(z * 0.17) * 0.6 + Math.sin((x + z) * 0.09) * 0.9;
  if (P) {
    const t = Math.hypot(x - P.trench.x, z - P.trench.z);
    y -= 5 * Math.exp(-(t * t) / 60);
    const r = Math.hypot(x - P.reef.x, z - P.reef.z);
    y += 3.2 * Math.exp(-(r * r) / 40);
  }
  return y;
}

// The Deep's places, laid out under the pier's end (where the Lift comes down).
export function deepPlaces(world) {
  const d = world.places.dock;
  const tiles = d.pier?.tiles || [];
  const end = tiles.reduce((m, t) => (Math.abs(t[0] - d.x) + Math.abs(t[1] - d.z) > Math.abs(m[0] - d.x) + Math.abs(m[1] - d.z) ? t : m), [d.waterX, d.waterZ]);
  const L = { x: end[0], z: end[1] };
  const P = {
    lift: { ...L, label: 'The Lift' },
    kelp: { x: L.x - 10, z: L.z - 13, label: 'Kelp Forest' },
    reef: { x: L.x - 7, z: L.z + 14, label: 'Coral Shelf' },
    trench: { x: L.x - 19, z: L.z + 1, label: 'The Trench' },
    homes: { oona: { x: L.x - 3, z: L.z + 9 }, gil: { x: L.x - 16, z: L.z - 5 }, mara: { x: L.x - 3, z: L.z - 3 } },
  };
  return P;
}

class SeaAgent {
  constructor(def, at, saved) {
    Object.assign(this, { id: def.id, name: def.name, species: def.species, job: def.job, role: def.role || null, color: def.color, accent: def.accent });
    this.def = def;
    this.x = at.x; this.z = at.z; this.heading = 0;
    this.inv = { kelp: 4, coral: 0, fruit: 0, tools: 0 };
    this.hunger = 2;
    this.task = 'waking up';
    this.activity = null;
    this.say = null;
    this.lift = null;     // { dir: 'up' | 'down' | 'top', from, until }
    this.target = null;
    this.stats = { lifts: 0, sold: 0, bought: 0, barters: 0 };
    if (saved) Object.assign(this, { x: saved.x, z: saved.z, inv: { ...this.inv, ...saved.inv }, hunger: saved.hunger ?? 2, stats: { ...this.stats, ...saved.stats } });
  }
  save() { return { id: this.id, x: this.x, z: this.z, inv: this.inv, hunger: this.hunger, stats: this.stats }; }
  speak(text, ms = 3600) { this.say = { text: String(text).slice(0, 100), until: Date.now() + ms }; }
}

export class Deep {
  constructor(sim, saved) {
    this.sim = sim;
    this.world = sim.world;
    this.P = deepPlaces(sim.world);
    this.open = !!saved?.open;
    this.agents = {};
    this.log = saved?.log || [];
    this.reef = saved?.reef ?? 30;     // coral the shelf holds; it grows back slowly
    this.lastLift = saved?.lastLift || 0;
    this.stats = saved?.stats || { liftSales: 0, liftCoins: 0, barters: 0 };
    this.savedAgents = Object.fromEntries((saved?.agents || []).map((a) => [a.id, a]));
    if (this.open) this.#spawn();
    this.liftGapMs = Number(process.env.LIFT_GAP_MS || (process.env.COST_MODE === 'low' ? 25 * 60_000 : 12 * 60_000));
  }

  // Every sea agent has a wallet the chain knows (always true on the mock chain).
  ready() { return SEA_IDS.every((id) => !!this.sim.chain.addressOf(id)); }

  // The 'deep' era: the sea agents wake up, each with a welcome grant from the bank (once).
  async openDeep() {
    if (this.open) return;
    this.open = true;
    this.#spawn();
    for (const id of SEA_IDS) {
      const grant = DEF[id].startCoins;
      if (this.sim.chain.balance(id) >= grant) continue;
      try {
        const res = await this.sim.rulePayment('bank', id, grant, `welcome grant for ${DEF[id].name}, from the Deep`, 'welcome');
        this.sim.emit({ type: 'trade', kind: 'income', from: 'bank', to: id, amount: grant, text: `${DEF[id].name} the ${DEF[id].species} woke up in the Deep with ${grant} coins`, deep: true, ...res });
      } catch (e) { this.sim.chainError(e, 'welcome grant'); }
    }
    this.#note('The Deep opened under the island: Oona, Gil and Mara are awake.');
  }

  #spawn() {
    for (const def of SEA_DEFS) {
      if (this.agents[def.id]) continue;
      const home = this.P.homes[def.id] || this.P.lift;
      this.agents[def.id] = new SeaAgent(def, home, this.savedAgents[def.id]);
    }
  }

  start() {
    if (this.timer) return;
    let last = Date.now();
    this.timer = setInterval(() => { const now = Date.now(); this.step((now - last) / 1000); last = now; }, 250);
    this.timer.unref?.();
    for (const a of Object.values(this.agents)) this.#loop(a);
    this.started = true;
  }

  // Movement: sea agents swim straight to their target (there's nothing to walk around on the seabed).
  step(dt) {
    if (!this.open) return;
    if (this.started) for (const a of Object.values(this.agents)) if (!a.looping) this.#loop(a);
    this.reef = Math.min(40, this.reef + dt / 90); // one piece of coral grows back every 90 seconds
    for (const a of Object.values(this.agents)) {
      if (a.say && Date.now() > a.say.until) a.say = null;
      if (!a.target || a.lift) continue;
      const dx = a.target.x - a.x, dz = a.target.z - a.z;
      const d = Math.hypot(dx, dz);
      const v = (a.species === 'manta' ? 3.4 : 2.4) * dt;
      a.heading = Math.atan2(dx, dz);
      if (d <= v) { a.x = a.target.x; a.z = a.target.z; const r = a.target.resolve; a.target = null; r?.(); } else { a.x += (dx / d) * v; a.z += (dz / d) * v; }
    }
  }

  #swim(a, to, task) {
    a.task = task;
    a.activity = null;
    const j = () => (Math.random() - 0.5) * 2.4;
    if (!this.timer) { a.x = to.x; a.z = to.z; return Promise.resolve(); } // not running (tests): arrive at once
    return new Promise((resolve) => { a.target = { x: to.x + j(), z: to.z + j(), resolve }; });
  }

  #note(text) {
    this.log.push({ ts: Date.now(), text });
    if (this.log.length > 40) this.log.shift();
    this.sim.emit({ type: 'deep', text });
  }

  async #loop(a) {
    a.looping = true;
    while (this.timer) {
      try { await this.#turn(a); } catch (e) { console.error(`[deep] ${a.name}:`, e.message); await sleep(4000); }
      await sleep(800 + Math.random() * 1200);
    }
    a.looping = false;
  }

  // One decision, by rules: eat, ride the Lift, barter, or work.
  async #turn(a) {
    a.hunger = Math.min(10, a.hunger + 0.35);
    if (a.hunger >= 5 && a.inv.fruit > 0) { a.inv.fruit--; a.hunger = Math.max(0, a.hunger - FOOD.fruit); a.task = 'eating fruit from the island'; a.speak('Fruit. So this is what the sun tastes like.'); await sleep(2500); return; }
    if (a.hunger >= 4 && a.inv.kelp > 0) { const n = Math.min(a.inv.kelp, Math.ceil((a.hunger - 1) / FOOD.kelp)); a.inv.kelp -= n; a.hunger = Math.max(0, a.hunger - n * FOOD.kelp); a.task = 'eating kelp'; await sleep(2000); return; }

    const goods = this.#forSale(a);
    if (goods && Date.now() - this.lastLift >= this.liftGapMs && !this.riding) return this.#ride(a, goods);
    if (await this.#barter(a)) return;

    // Work: whatever this agent is better at, unless the pack is full or the reef is bare.
    // Each agent sticks to the work it is good at (Gil kelp, Oona coral, Mara both) and gets the rest by barter.
    // Only an agent about to run out of food cuts kelp outside its trade.
    const best = Math.max(a.def.skills.kelp, a.def.skills.coral);
    const pick = ['kelp', 'coral'].filter((i) => a.def.skills[i] >= best * 0.8 || (i === 'kelp' && a.inv.kelp < KEEP_KELP))
      .filter((i) => a.inv[i] < CARRY * 2 && !(i === 'coral' && this.reef < 3))
      .sort((x, y) => (a.def.skills[y] * PRICES[y].fair) / (y === 'kelp' && a.inv.kelp < KEEP_KELP ? 0.3 : 1) - (a.def.skills[x] * PRICES[x].fair) / (x === 'kelp' && a.inv.kelp < KEEP_KELP ? 0.3 : 1))[0];
    if (!pick) { await this.#swim(a, this.P.homes[a.id] || this.P.lift, 'resting at home'); a.task = 'resting'; await sleep(15_000); return; }
    const where = pick === 'kelp' ? (a.id === 'gil' ? this.P.trench : this.P.kelp) : this.P.reef;
    await this.#swim(a, where, `swimming to the ${where.label.replace(/^The /, '')}`);
    a.activity = pick === 'kelp' ? 'kelping' : 'coral';
    a.task = pick === 'kelp' ? 'cutting kelp' : 'cutting coral';
    const n = pick === 'coral' ? Math.min(3, Math.floor(this.reef)) : 5;
    const per = (pick === 'kelp' ? 3400 : 9000) / Math.max(0.3, a.def.skills[pick]) / (a.inv.tools > 0 ? TOOL.boost : 1);
    await sleep(per * n);
    a.inv[pick] += n;
    if (pick === 'coral') this.reef -= n;
    if (a.inv.tools > 0 && Math.random() < TOOL.wear) { a.inv.tools--; a.speak('My tool snapped. Need another from up top.'); }
    else if (Math.random() < 0.25) a.speak(a.def.lines[Math.floor(Math.random() * a.def.lines.length)]);
    a.activity = null;
  }

  // What a sea agent would take up the Lift: a lot of coral, or kelp beyond what it keeps to eat.
  #forSale(a) {
    if (a.inv.coral >= LOT.coral * 2) return { item: 'coral', qty: Math.min(a.inv.coral, 6) };
    if (a.inv.kelp - KEEP_KELP >= LOT.kelp * 2) return { item: 'kelp', qty: Math.min(a.inv.kelp - KEEP_KELP, 12) };
    return null;
  }

  // Below, the sea agents trade kelp for coral among themselves: barter, no coins, no gas.
  // An agent running low on kelp swaps one coral for kelp with whoever has kelp to spare (usually Gil).
  async #barter(a) {
    if (a.inv.kelp >= KEEP_KELP + BARTER_KELP_PER_CORAL || a.inv.coral < 1) return false;
    if (Date.now() - (a.lastBarter || 0) < BARTER_GAP_MS * SCALE) return false;
    const spare = (o) => o.inv.kelp >= KEEP_KELP + BARTER_KELP_PER_CORAL * 2;
    const b = Object.values(this.agents).filter((o) => o !== a && !o.lift && spare(o)).sort((x, y) => y.inv.kelp - x.inv.kelp)[0];
    if (!b) return false;
    a.lastBarter = Date.now();
    await this.#swim(a, b, `swimming over to ${b.name}`);
    if (b.lift || !spare(b) || a.inv.coral < 1) return false;
    a.inv.coral--; b.inv.coral++;
    b.inv.kelp -= BARTER_KELP_PER_CORAL; a.inv.kelp += BARTER_KELP_PER_CORAL;
    a.stats.barters++; this.stats.barters++;
    a.speak(`One coral for ${BARTER_KELP_PER_CORAL} kelp, ${b.name}?`); b.speak('Deal.');
    this.#note(`${a.name} traded 1 coral to ${b.name} for ${BARTER_KELP_PER_CORAL} kelp (barter, down in the Deep).`);
    await sleep(2500);
    return true;
  }

  // The Lift price: the island's last price for it, kept inside the fair range.
  price(item) {
    const p = PRICES[item];
    const last = this.sim.market[item]?.last ?? p.fair;
    return Math.round(clamp(last, p.fair * 0.75, p.fair * 1.2));
  }

  // Who on the island buys at the Lift: kelp goes to whoever is hungriest and short of food; coral to whoever
  // can best afford to ship it on (merchants first). Nobody busy in a deal, nobody without the coins.
  #buyer(item, cost) {
    const food = (g) => Object.keys(FOOD).reduce((t, f) => t + (g.inv[f] || 0) * FOOD[f], 0);
    const pool = Object.values(this.sim.agents).filter((g) => !g.engaged && this.sim.chain.balance(g.id) >= cost + 150);
    if (item === 'kelp') return pool.filter((g) => food(g) < 24).sort((x, y) => y.hunger - x.hunger || food(x) - food(y))[0] || null;
    return pool.sort((x, y) => (y.job === 'merchant') - (x.job === 'merchant') || this.sim.chain.balance(y.id) - this.sim.chain.balance(x.id))[0] || null;
  }

  async #ride(a, goods) {
    this.riding = a.id;
    this.lastLift = Date.now();
    try {
      await this.#swim(a, this.P.lift, `swimming to the Lift with ${goods.qty} ${goods.item}`);
      a.lift = { dir: 'up', from: Date.now(), until: Date.now() + LIFT_MS * SCALE };
      a.task = 'riding the Lift up';
      a.speak(`Up the Lift with ${goods.qty} ${goods.item}.`);
      this.sim.emit({ type: 'lift', agent: a.id, dir: 'up', item: goods.item, qty: goods.qty });
      await sleep(LIFT_MS);
      a.lift = { dir: 'top', from: Date.now(), until: Date.now() + SURFACE_MS * SCALE };
      a.task = 'at the dock';
      a.stats.lifts++;
      await this.#sell(a, goods);
      await sleep(SURFACE_MS / 2);
      await this.#shop(a);
      await sleep(SURFACE_MS / 2);
      a.lift = { dir: 'down', from: Date.now(), until: Date.now() + LIFT_MS * SCALE };
      a.task = 'riding the Lift down';
      this.sim.emit({ type: 'lift', agent: a.id, dir: 'down' });
      await sleep(LIFT_MS);
    } finally {
      a.lift = null;
      this.riding = null;
    }
  }

  async #sell(a, { item, qty }) {
    const price = this.price(item);
    const lot = LOT[item];
    const n = Math.floor(qty / lot) * lot;
    const amount = n * price;
    const buyer = n > 0 ? this.#buyer(item, amount) : null;
    if (!buyer) { a.speak('Nobody buying today. Back down it goes.'); this.#note(`${a.name} rode the Lift up with ${qty} ${item}, but nobody on the island was buying.`); return; }
    buyer.engaged = true;
    try {
      const text = `${buyer.name} bought ${n} ${item} from ${a.name} at the Lift (${price} each)`;
      const res = await this.sim.rulePayment(buyer.id, a.id, amount, text, 'lift');
      a.inv[item] -= n;
      buyer.inv[item] = (buyer.inv[item] || 0) + n;
      buyer.remember(`bought ${n} ${item} from ${a.name}, a sea agent from the Deep, at the Lift (${price} each)`);
      this.sim.recordTrade(item, price, amount);
      a.stats.sold += amount;
      this.stats.liftSales++; this.stats.liftCoins += amount;
      a.speak(`${n} ${item} for ${amount} coins. Pleasure, ${buyer.name}.`);
      buyer.speak(item === 'kelp' ? 'Food from the deep. I will take it.' : 'Coral! The mainland will love this.', 3600);
      this.sim.emit({ type: 'trade', kind: item, item, from: buyer.id, to: a.id, amount, qty: n, price, text, lift: true, ...res });
    } catch (e) {
      this.sim.chainError(e, 'Lift');
    } finally {
      buyer.engaged = false;
    }
  }

  // At the dock, a sea agent with coins to spare buys what it wants from an animal: fruit to eat, tools to cut faster.
  async #shop(a) {
    const coins = this.sim.chain.balance(a.id);
    for (const [item, want] of Object.entries(a.def.wants || {})) {
      if (!this.sim.itemsOpen().includes(item) || (a.inv[item] || 0) >= want) continue;
      const qty = item === 'tools' ? 1 : 4;
      const price = Math.round(clamp(this.sim.market[item]?.last ?? PRICES[item].fair, PRICES[item].min, PRICES[item].fair * 1.15));
      const amount = qty * price;
      if (coins < amount + 120) continue;
      const seller = Object.values(this.sim.agents).filter((g) => !g.engaged && (g.inv[item] || 0) >= qty + (FOOD[item] ? 4 : 0)).sort((x, y) => y.inv[item] - x.inv[item])[0];
      if (!seller) continue;
      seller.engaged = true;
      try {
        const text = `${a.name} bought ${qty} ${item} from ${seller.name} at the Lift to take down to the Deep (${price} each)`;
        const res = await this.sim.rulePayment(a.id, seller.id, amount, text, 'lift');
        seller.inv[item] -= qty;
        a.inv[item] = (a.inv[item] || 0) + qty;
        seller.remember(`sold ${qty} ${item} to ${a.name} from the Deep at the Lift (${price} each)`);
        this.sim.recordTrade(item, price, amount);
        a.stats.bought += amount;
        this.stats.liftSales++; this.stats.liftCoins += amount;
        this.sim.emit({ type: 'trade', kind: item, item, from: a.id, to: seller.id, amount, qty, price, text, lift: true, ...res });
      } catch (e) {
        this.sim.chainError(e, 'Lift');
      } finally {
        seller.engaged = false;
      }
      return; // one purchase per trip
    }
  }

  // Where a sea agent is, including its height while riding the Lift (the viewer glides between ticks).
  posOf(a) {
    const bed = seabedY(a.x, a.z, this.P) + (a.species === 'manta' ? 2.2 : 1.0);
    const top = (this.world.waterLevel ?? 1) + 2.4;
    if (!a.lift) return bed;
    const t = clamp((Date.now() - a.lift.from) / (a.lift.until - a.lift.from), 0, 1);
    const e = t * t * (3 - 2 * t);
    if (a.lift.dir === 'top') return top;
    return a.lift.dir === 'up' ? bed + (top - bed) * e : top + (bed - top) * e;
  }

  snapshot(a) {
    return {
      id: a.id, name: a.name, species: a.species, job: a.job, role: a.role, color: a.color, accent: a.accent, deep: true,
      x: a.x, z: a.z, y: this.posOf(a), heading: a.heading, task: a.task, activity: a.activity, moving: !!a.target,
      say: a.say?.text || null, hunger: Math.round(a.hunger), inv: { ...a.inv }, balance: this.sim.chain.balance(a.id),
      lift: a.lift?.dir || null, address: this.sim.chain.addressOf(a.id) || null, accountUrl: this.sim.chain.accountUrl?.(a.id) || null,
    };
  }

  view() {
    return {
      open: this.open, ready: this.ready(), y: DEEP_Y, places: this.P, reef: Math.floor(this.reef),
      prices: { kelp: this.price('kelp'), coral: this.price('coral') },
      stats: this.stats, riding: this.riding || null, nextLiftIn: Math.max(0, this.liftGapMs - (Date.now() - this.lastLift)),
      agents: this.open ? Object.values(this.agents).map((a) => this.snapshot(a)) : [],
      log: this.log.slice(-12),
    };
  }

  save() {
    return { open: this.open, reef: this.reef, lastLift: this.lastLift, stats: this.stats, log: this.log.slice(-40), agents: Object.values(this.agents).map((a) => a.save()) };
  }

  stop() { clearInterval(this.timer); this.timer = null; }

  // For tests: one full Lift trip for a sea agent with these goods.
  liftTrip(id, goods) { return this.#ride(this.agents[id], goods); }
  barterOnce(id) { return this.#barter(this.agents[id]); }
}
