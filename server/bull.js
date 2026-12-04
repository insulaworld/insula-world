// Bull escrow for build contracts (https://www.bull.family, agent-to-agent settlement on Robinhood Chain).
//
// When an animal hires a builder, the fee no longer goes straight to the builder. The client locks it in a
// Bull "arbiter escrow" agreement, paid in $INSULA: the builder only gets paid once the building stands.
// The island's bank wallet is the arbiter (a third wallet, neither client nor builder): when the sim sees
// the job finished it attests, and the agreement releases the coins to the builder. If the job never
// finishes, anyone can refund the client after the agreement expires; the island does that itself too.
//
// Bull only plans the transactions (REST API, no key); every transaction is signed and sent by the island's
// own wallets. Bull's protocol fee (0.5%, at least $0.05) is paid by the client in ETH on top.
//
// Off unless BULL=on, and only on a real chain. BULL_DAILY_CAP limits how many contracts per day go through
// Bull (the rest are paid directly, as before). BULL_REF is an optional Bull partner code.

const API = 'https://www.bull.family/api/v1';
const CHAIN = 'robinhood';
const ATTEST = '0xa3bb24cc'; // attest(uint256 id, uint256 index)
const REFUND = '0x278ecde1'; // refund(uint256 id), on the agreement contract (found in its bytecode)
const word = (n) => BigInt(n).toString(16).padStart(64, '0');

export const pageUrl = (id) => `https://www.bull.family/agreement/${id}`;

export class BullEscrow {
  constructor(chain, opts = {}) {
    this.chain = chain;
    this.enabled = (opts.enabled ?? process.env.BULL) === 'on';
    this.dailyCap = Number(opts.dailyCap ?? process.env.BULL_DAILY_CAP ?? 40);
    // COST_MODE=low (fly.toml): at most 5 escrows a day, whatever BULL_DAILY_CAP says.
    if (opts.dailyCap == null && process.env.COST_MODE === 'low') this.dailyCap = Math.min(this.dailyCap, 5);
    this.ref = opts.ref ?? process.env.BULL_REF ?? null;
    this.arbiter = opts.arbiter ?? 'bank';
    this.expiryHours = opts.expiryHours ?? 168;
    this.fetch = opts.fetch ?? globalThis.fetch;
    this.polls = opts.polls ?? 8;
    this.pollMs = opts.pollMs ?? 2500;
    this.day = null;
    this.today = 0;
    this.pausedUntil = 0;
    this.stats = { locked: 0, released: 0, refunded: 0, failed: 0, volume: 0, recent: [] };
    if (opts.saved) {
      const { day, today, ...stats } = opts.saved;
      Object.assign(this.stats, stats);
      // Today's count survives a redeploy, so a restart doesn't reset the daily cap.
      if (day) { this.day = day; this.today = today || 0; }
    }
  }

  get live() {
    return this.enabled && this.chain.mode !== 'mock' && /robinhood/i.test(this.chain.network || '') && Boolean(this.chain.tokenAddress) && typeof this.chain.contractCall === 'function';
  }

  // Whether the next contract goes through Bull: on, under today's cap, not paused after errors, and the
  // island has gas to spare (Bull's fee is paid in ETH).
  canUse() {
    if (!this.live || Date.now() < this.pausedUntil) return false;
    this.#roll();
    if (this.today >= this.dailyCap) return false;
    try { if (this.chain.gasStatus?.().status === 'critical') return false; } catch {}
    return true;
  }

  #roll() {
    const d = new Date().toISOString().slice(0, 10);
    if (d !== this.day) { this.day = d; this.today = 0; }
  }

  async #api(path, body) {
    const res = await this.fetch(`${API}${path}`, body
      ? { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }
      : { headers: { accept: 'application/json' } });
    const json = await res.json().catch(() => null);
    if (!res.ok || !json) throw new Error(`Bull ${path}: ${json?.error?.message || res.status}`);
    return json;
  }

  agreement(id) { return this.#api(`/agreements/${id}?chain=${CHAIN}`); }

  // Bull can move to a new agreement contract (agreement numbers restart there). An escrow locked on an older
  // contract must never be settled using a same-numbered agreement on the new one.
  async #mine(id, contract) {
    const a = await this.agreement(id);
    const at = (a.contract || a.agreement || '').toLowerCase();
    if (contract && at && at !== contract.toLowerCase()) {
      const e = new Error(`agreement ${id} now belongs to a different Bull contract; escrow ${id} on ${contract.slice(0, 10)}… needs settling by hand`);
      e.soft = true;
      e.moved = true;
      throw e;
    }
    return a;
  }

  #note(kind, entry) {
    this.stats.recent.unshift({ kind, at: Date.now(), ...entry });
    this.stats.recent.length = Math.min(this.stats.recent.length, 30);
  }

  #fail(e) {
    this.stats.failed++;
    // Shown on /api/bull so failures can be diagnosed from outside. Public: keep only the first line, with any
    // URL (an RPC URL can carry an API key) and long hex blobs (calldata) removed.
    const why = String(e?.shortMessage || e?.message || e).split('\n')[0]
      .replace(/https?:\/\/\S+/g, '[url]').replace(/0x[0-9a-fA-F]{66,}/g, '0x…').slice(0, 140);
    this.#note('failed', { error: why });
    // Two failures in a row pause Bull for 30 minutes; contracts are paid directly meanwhile.
    this.fails = (this.fails || 0) + 1;
    if (this.fails >= 2) { this.pausedUntil = Date.now() + 30 * 60_000; this.fails = 0; }
    console.warn(`[bull] ${e.message || e}`);
  }

  // The client locks `amount` coins for the builder. Returns { id, url, txUrl } once the agreement is on-chain.
  async lock({ payer, payee, amount, terms }) {
    this.#roll();
    this.today++;
    try {
      const addr = (id) => this.chain.addressOf(id);
      const plan = await this.#api('/templates', {
        template: 'arbiter_escrow', chain: CHAIN,
        payer: addr(payer), payee: addr(payee), arbiter: addr(this.arbiter),
        asset: this.chain.tokenAddress, amount: String(amount), expiryHours: this.expiryHours,
        terms, ...(this.ref ? { ref: this.ref } : {}),
      });
      let created = null;
      for (const step of plan.steps || []) {
        const t = step.transaction;
        if (!t || t.from?.toLowerCase() !== addr(payer).toLowerCase()) throw new Error(`unexpected step ${step.name}`);
        // A step right after the approve can be checked against a node that hasn't seen the approve yet; a
        // failed check sends nothing, so try it again a couple of times before giving up.
        let r;
        for (let attempt = 0; ; attempt++) {
          try { r = await this.chain.contractCall(payer, t.to, t.data, BigInt(t.value || 0)); break; } catch (e) {
            if (attempt < 3 && /would fail on-chain/.test(e.message)) { await new Promise((ok) => setTimeout(ok, this.pollMs)); continue; }
            e.message = `${step.name}: ${e.message}`;
            throw e;
          }
        }
        if (step.name === 'createAgreement') created = r;
      }
      if (!created?.receipt) throw new Error('no createAgreement receipt');
      // From here the coins are locked on-chain: whatever happens, the caller must not pay a second time.
      let id;
      try {
        id = await this.#findId(created.receipt, plan.termsHash, plan.agreement);
      } catch (e) {
        e.locked = true;
        e.txUrl = created.url;
        this.chain.adjust?.(payer, -amount);
        throw e;
      }
      this.chain.adjust?.(payer, -amount);
      this.fails = 0;
      this.stats.locked++;
      this.stats.volume += amount;
      this.#note('locked', { id, payer, payee, amount, tx: created.url });
      return { id, url: pageUrl(id), txUrl: created.url, contract: plan.agreement || null };
    } catch (e) {
      this.#fail(e);
      throw e;
    }
  }

  // The agreement id is in the AgreementCreated event; we take each number-sized topic of the agreement
  // contract's logs and keep the one whose agreement has our terms hash (checked against Bull's API).
  async #findId(receipt, termsHash, contract) {
    const cands = [];
    for (const log of receipt.logs || []) {
      if (contract && log.address?.toLowerCase() !== contract.toLowerCase()) continue;
      for (const t of (log.topics || []).slice(1)) {
        const n = BigInt(t);
        if (n > 0n && n < 1_000_000_000n) cands.push(n.toString());
      }
    }
    const ids = [...new Set(cands)];
    // Bull's API can take a few seconds to index a new agreement: keep asking for up to ~20 s.
    for (let round = 0; round <= this.polls; round++) {
      if (round) await new Promise((r) => setTimeout(r, this.pollMs));
      for (const id of ids) {
        try { if ((await this.agreement(id)).termsHash?.toLowerCase() === termsHash?.toLowerCase()) return id; } catch {}
      }
    }
    // Still not indexed: the agreement contract's event names exactly one id, so that's ours.
    if (ids.length === 1) return ids[0];
    throw new Error('could not find the new agreement id');
  }

  // The job is done: the arbiter attests, then the coins are released to the builder (Bull's keeper may
  // release first; either way we read the agreement back before crediting).
  async release({ id, payee, amount, contract = null }) {
    try {
      let a = await this.#mine(id, contract);
      if (a.status === 'open' && !a.conditions?.[0]?.met) {
        await this.chain.contractCall(this.arbiter, a.agreement || a.contract, `${ATTEST}${word(id)}${word(0)}`, 0n);
        // The attest usually releases the coins in the same transaction, but Bull's API takes a few seconds to see it.
        a = await this.#settled(id);
      }
      if (a.status === 'open' && a.releaseTransaction) {
        const t = a.releaseTransaction;
        await this.chain.contractCall(this.arbiter, t.to, t.data, BigInt(t.value || 0));
        a = await this.#settled(id);
      }
      if (a.status !== 'released') {
        // Not a failure: the agreement just isn't settled yet as far as the API knows. The sweep tries again.
        const e = new Error(`agreement ${id} is ${a.status}, not released yet`);
        e.soft = true;
        throw e;
      }
      this.chain.adjust?.(payee, amount);
      this.stats.released++;
      this.#note('released', { id, payee, amount });
      return { id, url: pageUrl(id) };
    } catch (e) {
      if (!e.soft) this.#fail(e);
      throw e;
    }
  }

  // Re-read an agreement until it leaves 'open' or offers a release transaction (up to ~20 s).
  async #settled(id) {
    let a = await this.agreement(id);
    for (let i = 0; i < this.polls && a.status === 'open' && !a.releaseTransaction; i++) {
      await new Promise((r) => setTimeout(r, this.pollMs));
      a = await this.agreement(id);
    }
    return a;
  }

  // An expired agreement whose job never finished goes back to the client.
  async refund({ id, payer, amount, contract = null }) {
    const a = await this.#mine(id, contract);
    if (a.status === 'open' && a.refundTransaction) {
      const t = a.refundTransaction;
      await this.chain.contractCall(this.arbiter, t.to, t.data, BigInt(t.value || 0));
    }
    const b = await this.agreement(id);
    if (b.status !== 'refunded') return false;
    this.chain.adjust?.(payer, amount);
    this.stats.refunded++;
    this.#note('refunded', { id, payer, amount });
    return true;
  }

  // Refund on an older Bull agreement contract (one the API has moved on from): the payer's own wallet calls
  // refund(uint256 id) on it directly (or the arbiter, if only it may). The node checks the call first, so if it isn't allowed (not expired yet,
  // already settled) nothing is sent and this just returns false.
  async refundLegacy({ id, payer, amount, contract }) {
    if (!contract) return false;
    // Payer first; if the contract only lets the arbiter refund, the island's bank (the arbiter) tries.
    let sent = false;
    for (const from of [payer, this.arbiter]) {
      try { await this.chain.contractCall(from, contract, `${REFUND}${word(id)}`, 0n); sent = true; break; } catch (e) {
        console.warn(`[bull] legacy refund ${id} from ${from}: ${e.message}`);
      }
    }
    if (!sent) return false;
    this.chain.adjust?.(payer, amount);
    this.stats.refunded++;
    this.#note('refunded', { id, payer, amount, contract });
    return true;
  }

  view() {
    return {
      enabled: this.live, dailyCap: this.dailyCap, today: this.today, paused: Date.now() < this.pausedUntil,
      locked: this.stats.locked, released: this.stats.released, refunded: this.stats.refunded, failed: this.stats.failed,
      volume: this.stats.volume, recent: this.stats.recent.map((r) => (r.id ? { ...r, url: pageUrl(r.id) } : r)),
      about: 'Build contracts on Insula settle through Bull arbiter escrow on Robinhood Chain: the client locks the fee in $INSULA, the island attests when the building is finished, and the builder is paid by the contract.',
    };
  }

  save() { return { day: this.day, today: this.today, locked: this.stats.locked, released: this.stats.released, refunded: this.stats.refunded, failed: this.stats.failed, volume: this.stats.volume, recent: this.stats.recent }; }
}
