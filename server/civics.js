// Month two's institutions, run by rules (no AI calls, so the AI bill stays flat):
//
//   Deeds (Day 43). Every finished house and workshop gets a numbered deed: which building, who lives in it, who
//   holds it, and a SHA-256 fingerprint of the record. From then on:
//     - an animal short of coins can sell its deed and stay on as a tenant (a sale-leaseback): the buyer pays the
//       full price on-chain (the memo names the deed), and the tenant pays the holder rent once per island day;
//     - a tenant who has saved up buys its deed back;
//     - every loan is secured by the borrower's deed: a default hands the deed to the lender.
//   Deed sales, rent and buy-backs are ordinary on-chain $INSULA payments labeled with the deed number.
//
//   Mutual insurance (Day 53). The two banks sell theft cover for a few island days at a premium each sets (they
//   undercut each other). When an insured animal is robbed and the thief gets away, its insurer pays out the
//   fair value of what was taken, on-chain.
//
//   Ambitions. Each of the 13 animals has one goal for the month, shown on its passport with its progress, and
//   scored on Lantern night (Day 60).

import { BUILDINGS, PRICES } from './agents.js';

const DEED = {
  rentShare: 0.04,      // rent per island day, as a share of the price the deed sold for
  sellBelow: 220,       // an animal sells its deed when it has fewer coins than this and needs them
  buyerFloor: 3,        // a buyer needs at least this many times the price in coins
  buybackAbove: 1.6,    // a tenant buys back when it has this many times the buy-back price
  buybackMarkup: 1.1,
  gapMs: 3 * 60_000,    // how often the deed market looks for a deal
};
const COVER = { days: 3, base: 36, min: 18 };

export const AMBITIONS = {
  felix: { goal: 'Hold the most deeds on the island', metric: 'deeds' },
  hazel: { goal: 'Out-trade Felix this month', metric: 'tradeVsFelix' },
  bea: { goal: 'Win the job to build the Bridge', metric: 'bridgeJob' },
  gus: { goal: 'Win a council project contract from Bea', metric: 'councilJob' },
  ivy: { goal: "Lend more than Penny this month", metric: 'lendVsPenny' },
  penny: { goal: "Keep her loan book ahead of Ivy's", metric: 'lendVsIvy' },
  bruno: { goal: 'Dig the most ore this month', metric: 'mostOre' },
  moe: { goal: 'Out-dig Bruno', metric: 'oreVsBruno' },
  rosa: { goal: "Be the Orchard's top picker", metric: 'mostFruit' },
  dot: { goal: 'Be the top fisher this month', metric: 'mostFish' },
  shelly: { goal: 'Bring up the most pearls from Pearl Cove', metric: 'mostPearls' },
  otto: { goal: 'See both council projects of the first vote built', metric: 'bothV1' },
  rico: { goal: 'Pull 20 jobs without getting caught', metric: 'cleanJobs' },
};

const hasTally = (sim, id, k) => sim.tallies?.[id]?.[k] || 0;

export class Civics {
  constructor(sim, saved) {
    this.sim = sim;
    const s = saved || {};
    this.deeds = s.deeds || null;           // no -> deed, once the Deeds era has come
    this.nextDeed = s.nextDeed || 1;
    this.lastRentDay = s.lastRentDay ?? null;
    this.lastMarket = 0;
    this.policies = s.policies || [];       // { holder, insurer, premium, cover, until, tx }
    this.lastCover = 0;
    this.scored = s.scored || null;         // ambitions, as scored on Lantern night
  }

  save() { return { deeds: this.deeds, nextDeed: this.nextDeed, lastRentDay: this.lastRentDay, policies: this.policies.slice(-300), scored: this.scored }; }

  // ---------- Deeds ----------
  get deedsOn() { return Boolean(this.deeds); }
  value(b) { return Math.round((BUILDINGS[b.type]?.labor || 150) * b.level * 1.2); }
  deedOf(b) { return this.deeds && Object.values(this.deeds).find((d) => d.building === b.id); }

  async issueAll() {
    if (this.deeds) return;
    this.deeds = {};
    for (const b of this.sim.buildings.filter((x) => x.kind === 'private' && x.progress >= 1)) await this.#issue(b, false);
    const n = Object.keys(this.deeds).length;
    this.sim.log(`The deed registry opens: ${n} deeds issued, one for every house and workshop. Each names its building, who lives in it and who holds it.`);
    this.sim.emit({ type: 'story', kind: 'deeds', n });
  }

  // A new building (or one finished later) gets its deed when it's done.
  async onBuilt(b) { if (this.deeds && b.kind === 'private' && !this.deedOf(b)) await this.#issue(b, true); }

  async #issue(b, announce) {
    const d = { no: this.nextDeed++, building: b.id, type: b.type, x: b.x, z: b.z, occupant: b.owner, holder: b.owner, issued: Date.now(), price: null, rent: 0, history: [{ holder: b.owner, at: Date.now(), how: 'issued' }] };
    d.hash = await sha256Hex(JSON.stringify({ no: d.no, building: d.building, type: d.type, x: d.x, z: d.z, occupant: d.occupant, holder: d.holder, issued: d.issued }));
    this.deeds[d.no] = d;
    if (announce) this.sim.log(`Deed #${d.no} issued to ${this.sim.agents[b.owner]?.name || b.owner} for a new ${b.type}.`);
  }

  // Every few minutes: one sale-leaseback or buy-back at most, and rent once per island day.
  async tick() {
    if (!this.deeds) return;
    await this.#rent();
    if (Date.now() - this.lastMarket < DEED.gapMs * Math.min(1, this.sim.dayMs / 600_000 + 0.1)) return;
    this.lastMarket = Date.now();
    await this.#buyback() || await this.#leaseback();
  }

  async #leaseback() {
    const sim = this.sim;
    const loanDue = (id) => sim.loans.some((l) => l.borrower === id && l.status === 'open');
    for (const seller of Object.values(sim.agents)) {
      if (seller.engaged || sim.isSleepTime(seller)) continue;
      const coins = sim.chain.balance(seller.id);
      if (coins >= DEED.sellBelow || !(loanDue(seller.id) || seller.hunger >= 6)) continue;
      const deed = Object.values(this.deeds).filter((d) => d.holder === seller.id && d.occupant === seller.id).sort((a, b) => (a.type === 'workshop' ? -1 : 1) - (b.type === 'workshop' ? -1 : 1))[0];
      if (!deed) continue;
      const b = sim.buildings.find((x) => x.id === deed.building);
      if (!b) continue;
      const price = Math.round(this.value(b) * 0.9);
      // Buyers: whoever has the most coins to spare, merchants and bankers first.
      const buyer = Object.values(sim.agents)
        .filter((a) => a !== seller && !a.engaged && a.role !== 'thief' && sim.chain.balance(a.id) >= price * DEED.buyerFloor)
        .sort((a, b2) => ((b2.job === 'merchant' || b2.role === 'banker') - (a.job === 'merchant' || a.role === 'banker')) || sim.chain.balance(b2.id) - sim.chain.balance(a.id))[0];
      if (!buyer) continue;
      const text = `${buyer.name} bought deed #${deed.no} (${seller.name}'s ${deed.type}) for ${price} coins; ${seller.name} stays on as a tenant`;
      try {
        const res = await sim.rulePayment(buyer.id, seller.id, price, text, 'deed-sale');
        this.#transfer(deed, buyer.id, 'sold', price, res);
        deed.price = price;
        deed.rent = Math.max(5, Math.round(price * DEED.rentShare));
        sim.recordTrade(null, 0, price);
        sim.emit({ type: 'trade', kind: 'deed', from: buyer.id, to: seller.id, amount: price, text, deed: deed.no, ...res });
        seller.think(`Short on coins, so I sold the deed to my ${deed.type} to ${buyer.name} for ${price}. I keep using it; ${deed.rent} a day in rent.`, 'SELL DEED');
        buyer.think(`Deed #${deed.no} for ${price}. ${seller.name} pays me ${deed.rent} a day to stay. Property pays.`, 'BUY DEED');
        return true;
      } catch (e) {
        console.warn('[deeds] sale', e.message);
        return false;
      }
    }
    return false;
  }

  async #buyback() {
    const sim = this.sim;
    for (const d of Object.values(this.deeds)) {
      if (d.holder === d.occupant || !d.price) continue;
      const tenant = sim.agents[d.occupant], holder = sim.agents[d.holder];
      if (!tenant || !holder || tenant.engaged || holder.engaged) continue;
      const price = Math.round(d.price * DEED.buybackMarkup);
      if (sim.chain.balance(tenant.id) < price * DEED.buybackAbove) continue;
      const text = `${tenant.name} bought back deed #${d.no} (their ${d.type}) from ${holder.name} for ${price} coins`;
      try {
        const res = await sim.rulePayment(tenant.id, holder.id, price, text, 'deed-buyback');
        this.#transfer(d, tenant.id, 'bought back', price, res);
        d.rent = 0;
        sim.recordTrade(null, 0, price);
        sim.emit({ type: 'trade', kind: 'deed', from: tenant.id, to: holder.id, amount: price, text, deed: d.no, ...res });
        tenant.think(`Saved enough to buy my ${d.type} back from ${holder.name}: ${price}. No more rent.`, 'BUY BACK');
        return true;
      } catch (e) {
        console.warn('[deeds] buyback', e.message);
        return false;
      }
    }
    return false;
  }

  // Tenants pay rent once per island day (what they can).
  async #rent() {
    const sim = this.sim;
    const day = sim.genesisDay();
    if (this.lastRentDay === day) return;
    this.lastRentDay = day;
    for (const d of Object.values(this.deeds)) {
      if (d.holder === d.occupant || !d.rent) continue;
      const amount = Math.min(d.rent, Math.floor(sim.chain.balance(d.occupant) - 20));
      if (amount < 1 || !sim.agents[d.holder]) continue;
      const text = `${sim.agents[d.occupant]?.name} paid ${amount} coins rent to ${sim.agents[d.holder].name} (deed #${d.no})`;
      try {
        const res = await sim.rulePayment(d.occupant, d.holder, amount, text, 'rent');
        sim.emit({ type: 'trade', kind: 'rent', from: d.occupant, to: d.holder, amount, text, deed: d.no, ...res });
      } catch (e) { console.warn('[deeds] rent', e.message); }
    }
  }

  // A loan that defaults hands the borrower's deed (its workshop first) to the lender. The borrower stays on
  // as a tenant at the usual rent.
  onDefault(loan) {
    if (!this.deeds) return null;
    const sim = this.sim;
    const deed = Object.values(this.deeds).filter((d) => d.holder === loan.borrower).sort((a) => (a.type === 'workshop' ? -1 : 1))[0];
    if (!deed) return null;
    const b = sim.buildings.find((x) => x.id === deed.building);
    this.#transfer(deed, loan.lender, 'collateral', null, null);
    deed.price = b ? this.value(b) : deed.price || 300;
    deed.rent = Math.max(5, Math.round(deed.price * DEED.rentShare));
    const who = sim.agents[loan.borrower], bank = sim.agents[loan.lender];
    const text = `${bank?.name} took deed #${deed.no} (${who?.name}'s ${deed.type}) as collateral for a defaulted loan; ${who?.name} now pays ${deed.rent} a day in rent`;
    sim.log(text);
    sim.emit({ type: 'story', kind: 'seized', deed: deed.no, from: loan.borrower, to: loan.lender, text });
    return deed;
  }

  #transfer(d, to, how, price, res) {
    d.holder = to;
    d.history.push({ holder: to, at: Date.now(), how, price, tx: res?.url || res?.sig || null });
    if (d.history.length > 20) d.history.splice(1, d.history.length - 20);
  }

  deedsHeld(id) { return this.deeds ? Object.values(this.deeds).filter((d) => d.holder === id).length : 0; }

  // ---------- Mutual insurance ----------
  insuranceOn() { return this.sim.unlocked.has('insurance'); }
  premiumOf(banker) {
    // Each bank prices its own cover; a bank with fewer policies undercuts to win customers.
    const mine = this.policies.filter((p) => p.insurer === banker.id && p.until > Date.now()).length;
    const theirs = this.policies.filter((p) => p.insurer !== banker.id && p.until > Date.now()).length;
    return Math.max(COVER.min, Math.round(COVER.base * (0.85 + banker.haggle * 0.4) - Math.max(0, theirs - mine) * 3));
  }
  coverOf(id) { return this.policies.find((p) => p.holder === id && p.until > Date.now()) || null; }

  async coverTick() {
    if (!this.insuranceOn()) return;
    const sim = this.sim;
    if (Date.now() - this.lastCover < 90_000 * Math.min(1, sim.dayMs / 600_000 + 0.1)) return;
    this.lastCover = Date.now();
    const banks = sim.byRole('banker');
    if (!banks.length) return;
    for (const a of Object.values(sim.agents)) {
      if (a.role === 'thief' || a.role === 'banker' || a.engaged || this.coverOf(a.id)) continue;
      const coins = sim.chain.balance(a.id);
      const robbed = Object.values(a.grudges || {}).reduce((t, g) => t + (g?.n || 0), 0);
      if (coins < 400 || Math.random() > (robbed ? 0.5 : 0.15)) continue;
      const bank = banks.map((b) => ({ b, p: this.premiumOf(b) })).sort((x, y) => x.p - y.p)[0];
      const until = Date.now() + COVER.days * sim.dayMs;
      const text = `${a.name} bought ${COVER.days} days of theft cover from ${bank.b.name} for ${bank.p} coins`;
      try {
        const res = await sim.rulePayment(a.id, bank.b.id, bank.p, text, 'premium');
        this.policies.push({ holder: a.id, insurer: bank.b.id, premium: bank.p, until, at: Date.now(), tx: res?.url || res?.sig || null });
        sim.emit({ type: 'trade', kind: 'premium', from: a.id, to: bank.b.id, amount: bank.p, text, ...res });
        a.think(robbed ? `Robbed before, not again without cover. ${bank.p} to ${bank.b.name} for ${COVER.days} days.` : `${bank.b.name} is selling theft cover for ${bank.p}. Cheap peace of mind.`, 'INSURE');
      } catch (e) { console.warn('[insurance] premium', e.message); }
      return; // one policy per pass
    }
  }

  // The thief got away: an insured victim's bank pays out the fair value of what was taken.
  async onTheft(victim, item, n) {
    const p = this.coverOf(victim.id);
    if (!p) return;
    const sim = this.sim;
    const bank = sim.agents[p.insurer];
    const amount = Math.round((PRICES[item]?.fair || 10) * n);
    if (!bank || sim.chain.balance(bank.id) < amount + 50) return;
    const text = `${bank.name} paid ${victim.name}'s theft claim: ${amount} coins for ${n} ${item}`;
    try {
      const res = await sim.rulePayment(bank.id, victim.id, amount, text, 'claim');
      p.claims = (p.claims || 0) + amount;
      sim.emit({ type: 'trade', kind: 'claim', from: bank.id, to: victim.id, amount, text, ...res });
      bank.think(`${victim.name} was robbed of ${n} ${item} and had cover with me. ${amount} paid out. Premiums have to cover that.`, 'CLAIM');
    } catch (e) { console.warn('[insurance] claim', e.message); }
  }

  // ---------- Ambitions ----------
  progress(id) {
    const a = AMBITIONS[id];
    if (!a) return null;
    const sim = this.sim;
    const ids = Object.keys(sim.agents);
    const t = (who, k) => hasTally(sim, who, k);
    const most = (k) => { const top = Math.max(0, ...ids.map((x) => t(x, k))); return { mine: t(id, k), top, met: t(id, k) > 0 && t(id, k) >= top }; };
    let met = false, note = '';
    switch (a.metric) {
      case 'deeds': { const mine = this.deedsHeld(id); const top = Math.max(0, ...ids.map((x) => this.deedsHeld(x))); met = mine > 0 && mine >= top && ids.filter((x) => this.deedsHeld(x) === top).length === 1; note = this.deeds ? `${mine} held (most: ${top})` : 'deeds open on Day 44'; break; }
      case 'tradeVsFelix': { const me = t(id, 'traded:coins'), f = t('felix', 'traded:coins'); met = me > f; note = `${me.toLocaleString('en-US')} vs Felix ${f.toLocaleString('en-US')}`; break; }
      case 'bridgeJob': { const bid = sim.council.bidFor('bridge'); met = bid?.builder === id; note = bid ? `${sim.agents[bid.builder]?.name} won the job` : 'the bridge vote is on Day 51'; break; }
      case 'councilJob': { const won = ['courthouse', 'exchange', 'bridge', 'observatory'].some((p) => sim.projects[p]?.builder === id); met = won; note = won ? 'won a council project' : 'no council job yet'; break; }
      case 'lendVsPenny': case 'lendVsIvy': { const other = a.metric === 'lendVsPenny' ? 'penny' : 'ivy'; const me = t(id, 'lent:coins'), o = t(other, 'lent:coins'); met = me > o; note = `${me.toLocaleString('en-US')} lent vs ${sim.agents[other]?.name || other} ${o.toLocaleString('en-US')}`; break; }
      case 'mostOre': { const m = most('gathered:ore'); met = m.met; note = `${m.mine} ore (most: ${m.top})`; break; }
      case 'oreVsBruno': { const me = t(id, 'gathered:ore'), b = t('bruno', 'gathered:ore'); met = me > b; note = `${me} ore vs Bruno ${b}`; break; }
      case 'mostFruit': { const m = most('gathered:fruit'); met = m.met; note = `${m.mine} fruit picked (most: ${m.top})`; break; }
      case 'mostFish': { const m = most('gathered:fish'); met = m.met; note = `${m.mine} fish (most: ${m.top})`; break; }
      case 'mostPearls': { const m = most('gathered:pearls'); met = m.met; note = `${m.mine} pearls (most: ${m.top})`; break; }
      case 'bothV1': { const done = ['courthouse', 'exchange'].filter((p) => sim.projectDone(p)).length; met = done === 2; note = `${done} of 2 built`; break; }
      case 'cleanJobs': { const n = t(id, 'thefts:clean'); met = n >= 20; note = `${n} of 20`; break; }
    }
    return { goal: a.goal, met, note, scored: this.scored?.[id] ?? null };
  }

  scoreAmbitions() {
    if (this.scored) return this.scored;
    const sim = this.sim;
    this.scored = {};
    const lines = [];
    for (const id of Object.keys(sim.agents)) {
      const p = this.progress(id);
      if (!p) continue;
      this.scored[id] = { met: p.met, note: p.note, at: Date.now() };
      lines.push(`${sim.agents[id].name} ${p.met ? 'made it' : 'fell short'}: ${p.goal.toLowerCase()} (${p.note}).`);
    }
    const n = Object.values(this.scored).filter((x) => x.met).length;
    sim.log(`Lantern night: ${n} of ${Object.keys(this.scored).length} animals met their ambition for the month.`);
    sim.emit({ type: 'story', kind: 'ambitions', met: n, of: Object.keys(this.scored).length, lines });
    return this.scored;
  }

  view() {
    const sim = this.sim;
    return {
      deeds: this.deeds ? Object.values(this.deeds).map((d) => ({ no: d.no, type: d.type, occupant: d.occupant, holder: d.holder, rent: d.rent, price: d.price, hash: d.hash, history: d.history })) : null,
      insurance: this.insuranceOn() ? { policies: this.policies.filter((p) => p.until > Date.now()).length, premiums: Object.fromEntries(sim.byRole('banker').map((b) => [b.id, this.premiumOf(b)])) } : null,
      ambitions: Object.fromEntries(Object.keys(AMBITIONS).filter((id) => sim.agents[id]).map((id) => [id, this.progress(id)])),
    };
  }
}

async function sha256Hex(text) {
  const buf = await globalThis.crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
  return [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, '0')).join('');
}
