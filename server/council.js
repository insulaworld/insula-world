// The island council (month two). Twice in the month the animals vote between two public projects:
//   v1 (Day 42): the Courthouse or the Island Exchange
//   v2 (Day 50): the Bridge to the islet or the Observatory, and the two builders bid for the job
// The winner is built first (its era a couple of days later), the runner-up after. Nobody runs this by hand.
// Each ballot is a decision record with a SHA-256 fingerprint, like every payment's and every mayoral vote's,
// so anyone can look up who voted for what and why. Ballots are decided by rules (no AI calls): what each
// animal has lived through this month (thefts, trading, building) and what its job needs.

export const VOTES = {
  v1: {
    title: 'Courthouse or Exchange',
    options: {
      courthouse: { label: 'the Courthouse', pitch: 'disputes get a ruling, and caught thieves repay double' },
      exchange: { label: 'the Island Exchange', pitch: 'standing orders, so more deals close' },
    },
  },
  v2: {
    title: 'Bridge or Observatory',
    options: {
      bridge: { label: 'the Bridge', pitch: 'the islet opens with a second fruit grove' },
      observatory: { label: 'the Observatory', pitch: 'storms and winters hit half as hard' },
    },
    bids: true,
  },
};

const hash = (s) => { let h = 2166136261; for (const c of s) { h ^= c.charCodeAt(0); h = Math.imul(h, 16777619); } return (h >>> 0) / 4294967296; };

export class Council {
  constructor(sim, saved) {
    this.sim = sim;
    this.votes = saved?.votes || {}; // id -> { id, title, options, openedAt, closesAt, ballots: { agentId: {...} }, result }
    this.tenders = saved?.tenders || {}; // project -> the winning bid, for projects that weren't voted on
    this.busy = false;
  }

  save() { return { votes: this.votes, tenders: this.tenders || {} }; }

  // Opens a vote for `days` island days (votes come in one at a time over the first part of it).
  open(id, days = 1) {
    if (this.votes[id]) return;
    const def = VOTES[id];
    const sim = this.sim;
    this.votes[id] = { id, title: def.title, options: Object.keys(def.options), openedAt: Date.now(), closesAt: Date.now() + days * sim.dayMs, ballots: {}, result: null };
    const [a, b] = Object.values(def.options);
    sim.log(`The council votes: ${a.label} (${a.pitch}) or ${b.label} (${b.pitch}). The winner gets built first.`);
    sim.emit({ type: 'council', kind: 'open', vote: id, title: def.title });
  }

  closed(id) { return Boolean(this.votes[id]?.result); }
  // The winning or losing project of a closed vote ('winner' | 'loser'); before a vote has closed, its first option.
  pick(id, which) {
    const v = this.votes[id];
    const opts = Object.keys(VOTES[id].options);
    if (!v?.result) return which === 'loser' ? opts[1] : opts[0];
    return which === 'loser' ? v.result.loser : v.result.winner;
  }
  // The builder who won the job for a project (and the price), if it went to tender.
  bidFor(project) {
    for (const v of Object.values(this.votes)) if (v.result?.bid && v.result.winner === project) return v.result.bid;
    return this.tenders?.[project] || null;
  }
  // Month two's other public works go to tender too, so both builders compete for every new project.
  tender(project) {
    if (this.bidFor(project)) return this.bidFor(project);
    const bid = this.#bids(project);
    if (!bid) return null;
    (this.tenders ||= {})[project] = bid;
    this.sim.log(bid.text);
    return bid;
  }

  // Called every few seconds by the sim.
  async tick() {
    if (this.busy) return;
    this.busy = true;
    try {
      for (const v of Object.values(this.votes)) {
        if (v.result) continue;
        await this.#ballots(v);
        if (Date.now() >= v.closesAt || Object.keys(v.ballots).length >= Object.keys(this.sim.agents).length) await this.#count(v);
      }
    } finally {
      this.busy = false;
    }
  }

  // Why an animal prefers one project over the other: its own month so far, and its job.
  prefer(agent, v) {
    const sim = this.sim;
    const id = agent.id;
    void sim;
    const robbed = Object.values(agent.grudges || {}).reduce((t, g) => t + (g?.n || 0), 0); // times it believes it was robbed
    const score = {};
    const why = {};
    if (v.id === 'v1') {
      score.courthouse = robbed * 1.5 + (agent.role === 'mayor' || agent.mayor ? 2 : 0) + (agent.role === 'builder' ? 1 : 0);
      score.exchange = (agent.job === 'merchant' ? 3 : 0) + (agent.role === 'banker' ? 2 : 0) + (agent.haggle > 0.5 ? 1 : 0);
      if (agent.role === 'thief') { score.courthouse = -5; score.exchange += 3; }
      why.courthouse = robbed ? 'I have been robbed too often. Thieves should pay it back, twice over.' : 'Rules matter. When a deal goes wrong, someone fair should rule on it.';
      why.exchange = agent.job === 'merchant' ? 'Standing orders mean more deals and fewer walks across the island. Good for trade, good for me.' : 'Too many deals fall apart over a few coins. An exchange closes them.';
    } else {
      const gatherer = ['fisher', 'farmer', 'beachcomber'].includes(agent.job) || agent.homeZone === 'farm';
      score.bridge = (agent.role === 'builder' ? 2 : 0) + (gatherer ? 2 : 0) + (agent.inv?.fruit > 0 ? 1 : 0);
      score.observatory = (agent.role === 'banker' ? 2 : 0) + (agent.role === 'mayor' || agent.mayor ? 1 : 0) + (agent.hunger >= 5 ? 2 : 0);
      why.bridge = gatherer ? 'More land and a second grove: more food for everyone after this winter.' : 'A bridge is a big job and more land. The island should grow.';
      why.observatory = 'This winter hurt. Seeing the next storm coming is worth more than new land.';
    }
    // A little of each animal's own mind, the same every time it's asked (no coin flips between restarts).
    for (const k of Object.keys(score)) score[k] += hash(`${id}:${v.id}:${k}`) * 2.5;
    const [a, b] = Object.keys(score);
    const choice = score[a] >= score[b] ? a : b;
    return { choice, thought: why[choice] };
  }

  async #ballots(v) {
    const sim = this.sim;
    const def = VOTES[v.id];
    // Ballots come in over the first half of the vote, a few at a time, from whoever is awake.
    const span = Math.max(1, (v.closesAt - v.openedAt) * 0.5);
    const due = Math.ceil(((Date.now() - v.openedAt) / span) * Object.keys(sim.agents).length);
    for (const agent of Object.values(sim.agents)) {
      if (Object.keys(v.ballots).length >= due) break;
      if (v.ballots[agent.id] || sim.isSleepTime?.(agent)) continue;
      const { choice, thought } = this.prefer(agent, v);
      const rec = {
        id: `D${sim.decisionSeq++}`, agent: agent.id, name: agent.name, at: Date.now(), day: sim.genesisDay() + 1,
        brain: 'rule', saw: { coins: sim.chain.balance(agent.id), inv: { ...agent.inv }, hunger: agent.hunger },
        options: v.options.length, choice: `council:${v.id}:${choice}`, qty: null, price: null, thought, said: null,
        steps: [{ council: v.id, options: v.options }], txs: [],
      };
      await sim.seal(rec);
      sim.decisions++;
      v.ballots[agent.id] = { for: choice, thought, decision: rec.id, at: Date.now() };
      agent.think(thought, `VOTE → ${def.options[choice].label.replace(/^the /, '').toUpperCase()}`, rec.id);
      sim.emit({ type: 'council', kind: 'ballot', vote: v.id, voter: agent.id, for: choice, decision: rec.id });
    }
  }

  async #count(v) {
    const sim = this.sim;
    const def = VOTES[v.id];
    const tally = Object.fromEntries(v.options.map((o) => [o, 0]));
    for (const b of Object.values(v.ballots)) if (b.for in tally) tally[b.for]++;
    // A tie goes to the mayor's ballot, then to the first option.
    const top = Math.max(...Object.values(tally));
    const tied = v.options.filter((o) => tally[o] === top);
    const mayor = Object.values(sim.agents).find((a) => sim.isMayor?.(a));
    const winner = tied.length > 1 && mayor && tied.includes(v.ballots[mayor.id]?.for) ? v.ballots[mayor.id].for : tied[0];
    const loser = v.options.find((o) => o !== winner);
    v.result = { winner, loser, tally, at: Date.now() };
    const score = v.options.map((o) => `${def.options[o].label} ${tally[o]}`).join(', ');
    let line = `The council has voted: ${def.options[winner].label} gets built first (${score}).`;
    if (def.bids) {
      v.result.bid = this.#bids(winner);
      if (v.result.bid) line += ` ${v.result.bid.text}`;
    }
    sim.log(line);
    sim.emit({ type: 'council', kind: 'result', vote: v.id, winner, loser, tally, bid: v.result.bid || null, text: line });
  }

  // The builders bid for the winning project: each asks a share of its usual labor cost, shaped by how much
  // work it already has and how hard it haggles. The lower bid gets the job, at its price.
  #bids(project) {
    const sim = this.sim;
    const builders = sim.byRole('builder');
    if (builders.length < 2) return null;
    const labor = sim.projectLabor(project);
    const bids = builders.map((b) => {
      const busy = sim.queueOf(b);
      const ask = Math.round(labor * (0.86 + b.haggle * 0.3 + busy * 0.04 + hash(`${b.id}:${project}`) * 0.08) / 10) * 10;
      return { builder: b.id, name: b.name, ask };
    }).sort((a, b) => a.ask - b.ask);
    const [win, lose] = bids;
    const label = sim.projectName?.(project) || project;
    for (const b of bids) sim.agents[b.builder]?.think(`${b.ask} coins to build the ${label}. ${b === win ? 'Sharp enough to win it.' : 'If they want it cheaper, let them try.'}`, `BID ${b.ask}`);
    return { builder: win.builder, ask: win.ask, bids, text: `${win.name} won the job to build the ${label} with a bid of ${win.ask} coins, against ${lose.name}'s ${lose.ask}.` };
  }

  view() {
    return Object.values(this.votes).map((v) => ({
      id: v.id, title: v.title, options: v.options, closesAt: v.closesAt, open: !v.result,
      ballots: Object.entries(v.ballots).map(([agent, b]) => ({ agent, for: b.for, decision: b.decision })),
      result: v.result,
    }));
  }
}
