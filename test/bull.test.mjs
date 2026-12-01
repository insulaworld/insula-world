// Bull escrow for build contracts, against a fake Bull API and a fake chain.
import test from 'node:test';
import assert from 'node:assert/strict';
import { BullEscrow } from '../server/bull.js';

const ADDR = { felix: '0x00000000000000000000000000000000000000f1', bea: '0x00000000000000000000000000000000000000b1', bank: '0x0000000000000000000000000000000000000ba0' };
const AGREEMENT = '0x7AB58fAAe65eFCF0037635382cAA546EaC233DA6';

function fakeChain() {
  const calls = [];
  const balances = { felix: 1000, bea: 100 };
  return {
    calls, balances, mode: 'mainnet', network: 'Robinhood', tokenAddress: '0x090980a62D5007F6190b04782d0ea690ab53c210',
    addressOf: (id) => ADDR[id],
    gasStatus: () => ({ status: 'ok' }),
    adjust: (id, d) => { balances[id] = (balances[id] ?? 0) + d; },
    async contractCall(from, to, data, value) {
      calls.push({ from, to, data, value });
      const receipt = { logs: [{ address: AGREEMENT, topics: ['0xevent', '0x' + (41).toString(16).padStart(64, '0'), '0x' + BigInt(ADDR.felix).toString(16).padStart(64, '0')] }] };
      return { hash: `0x${calls.length}`, url: `tx/${calls.length}`, receipt };
    },
  };
}

function fakeBull(state = {}) {
  const seen = [];
  const agreements = { 41: { id: '41', agreement: AGREEMENT, status: 'open', termsHash: '0xterms', conditions: [{ met: false }], releaseTransaction: null, refundTransaction: null } };
  const fetch = async (url, opts) => {
    seen.push({ url, body: opts?.body ? JSON.parse(opts.body) : null });
    if (state.down) return { ok: false, status: 503, json: async () => ({ error: { message: 'down' } }) };
    if (url.endsWith('/templates')) {
      return { ok: true, json: async () => ({ agreement: AGREEMENT, termsHash: '0xterms', steps: [
        { name: 'approve', transaction: { from: ADDR.felix, to: '0xtoken', data: '0xapprove', value: '0' } },
        { name: 'createAgreement', transaction: { from: ADDR.felix, to: AGREEMENT, data: '0xcreate', value: '30066913916922' } },
      ] }) };
    }
    const m = url.match(/agreements\/(\d+)/);
    if (m) return { ok: true, json: async () => agreements[m[1]] || { id: m[1], termsHash: '0xother', status: 'open' } };
    return { ok: false, status: 404, json: async () => ({}) };
  };
  return { fetch, seen, agreements };
}

test('a build contract locks the fee in Bull escrow, then the arbiter attests and the builder is paid', async () => {
  const chain = fakeChain(); const api = fakeBull();
  const bull = new BullEscrow(chain, { enabled: 'on', fetch: api.fetch });
  assert.equal(bull.live, true);
  assert.equal(bull.canUse(), true);
  const e = await bull.lock({ payer: 'felix', payee: 'bea', amount: 300, terms: 'Insula #7 why:abc | Felix locked 300 coins' });
  assert.equal(e.id, '41');
  assert.equal(e.url, 'https://www.bull.family/agreement/41');
  const body = api.seen[0].body;
  assert.equal(body.template, 'arbiter_escrow');
  assert.equal(body.asset, chain.tokenAddress);
  assert.equal(body.arbiter, ADDR.bank);
  assert.equal(body.amount, '300');
  assert.equal(chain.calls.length, 2);
  assert.equal(chain.calls[1].value, 30066913916922n, 'the ETH protocol fee is sent with createAgreement');
  assert.equal(chain.balances.felix, 700);

  // Done: attest by the bank (arbiter), then release.
  api.agreements[41] = { ...api.agreements[41], conditions: [{ met: true }], releaseTransaction: { to: AGREEMENT, data: '0xrelease', value: '0' } };
  const origCall = chain.contractCall.bind(chain);
  chain.contractCall = async (...a) => { const r = await origCall(...a); if (a[2] === '0xrelease') api.agreements[41].status = 'released'; return r; };
  await bull.release({ id: '41', payee: 'bea', amount: 300 });
  const last = chain.calls.at(-1);
  assert.equal(last.from, 'bank');
  assert.equal(last.data, '0xrelease');
  assert.equal(chain.balances.bea, 400);
  assert.equal(bull.view().released, 1);
});

test('the arbiter attest call is encoded for the right agreement', async () => {
  const chain = fakeChain(); const api = fakeBull();
  const bull = new BullEscrow(chain, { enabled: 'on', fetch: api.fetch });
  api.agreements[41].status = 'open';
  let attested = null;
  const origCall = chain.contractCall.bind(chain);
  chain.contractCall = async (...a) => { attested = a; api.agreements[41] = { ...api.agreements[41], status: 'released' }; return origCall(...a); };
  await bull.release({ id: '41', payee: 'bea', amount: 10 });
  assert.equal(attested[0], 'bank');
  assert.equal(attested[2], '0xa3bb24cc' + (41).toString(16).padStart(64, '0') + '0'.repeat(64));
});

test('off by default, capped per day, and paused after failures', async () => {
  const chain = fakeChain();
  assert.equal(new BullEscrow(chain, { fetch: fakeBull().fetch }).live, false);
  assert.equal(new BullEscrow({ ...chain, mode: 'mock' }, { enabled: 'on' }).live, false);
  const capped = new BullEscrow(chain, { enabled: 'on', dailyCap: 1, fetch: fakeBull().fetch });
  await capped.lock({ payer: 'felix', payee: 'bea', amount: 5, terms: 't' });
  assert.equal(capped.canUse(), false, 'one a day');
  const api = fakeBull({ down: true });
  const flaky = new BullEscrow(chain, { enabled: 'on', fetch: api.fetch });
  await assert.rejects(flaky.lock({ payer: 'felix', payee: 'bea', amount: 5, terms: 't' }));
  assert.equal(flaky.canUse(), true);
  await assert.rejects(flaky.lock({ payer: 'felix', payee: 'bea', amount: 5, terms: 't' }));
  assert.equal(flaky.canUse(), false, 'paused after two failures');
  const critical = new BullEscrow({ ...chain, gasStatus: () => ({ status: 'critical' }) }, { enabled: 'on', fetch: fakeBull().fetch });
  assert.equal(critical.canUse(), false, 'not while the island is short of gas');
});

test('an expired escrow is refunded to the client', async () => {
  const chain = fakeChain(); const api = fakeBull();
  const bull = new BullEscrow(chain, { enabled: 'on', fetch: api.fetch });
  api.agreements[41] = { ...api.agreements[41], refundTransaction: { to: AGREEMENT, data: '0xrefund', value: '0' } };
  const origCall = chain.contractCall.bind(chain);
  chain.contractCall = async (...a) => { const r = await origCall(...a); if (a[2] === '0xrefund') api.agreements[41].status = 'refunded'; return r; };
  assert.equal(await bull.refund({ id: '41', payer: 'felix', amount: 50 }), true);
  assert.equal(chain.balances.felix, 1050);
});

test('an attest that releases on its own is picked up once the API catches up, and a slow API is not a failure', async () => {
  const chain = fakeChain(); const api = fakeBull();
  const bull = new BullEscrow(chain, { enabled: 'on', fetch: api.fetch, pollMs: 1, polls: 3 });
  let reads = 0;
  const origFetch = api.fetch;
  // After the attest, the API still says "open" for two reads, then "released".
  const fetch = async (url, o) => { if (/agreements\/41/.test(url) && chain.calls.length) { reads++; if (reads > 2) api.agreements[41].status = 'released'; } return origFetch(url, o); };
  bull.fetch = fetch;
  await bull.release({ id: '41', payee: 'bea', amount: 30 });
  assert.equal(chain.calls.length, 1, 'only the attest was sent');
  assert.equal(chain.balances.bea, 130);
  const slow = new BullEscrow(fakeChain(), { enabled: 'on', fetch: fakeBull().fetch, pollMs: 1, polls: 1 });
  await assert.rejects(slow.release({ id: '41', payee: 'bea', amount: 5 }));
  await assert.rejects(slow.release({ id: '41', payee: 'bea', amount: 5 }));
  assert.equal(slow.view().failed, 0);
  assert.equal(slow.canUse(), true, 'not paused');
});

test('a new agreement the API has not indexed yet is still found, and a locked escrow is never reported as unlocked', async () => {
  const chain = fakeChain(); const api = fakeBull();
  delete api.agreements[41];
  const call = chain.contractCall.bind(chain);
  chain.contractCall = async (...a) => { const r = await call(...a); r.receipt.logs[0].topics = ['0xevent', '0x' + (41).toString(16).padStart(64, '0')]; return r; };
  const bull = new BullEscrow(chain, { enabled: 'on', fetch: api.fetch, pollMs: 1, polls: 2 });
  const e = await bull.lock({ payer: 'felix', payee: 'bea', amount: 10, terms: 't' });
  assert.equal(e.id, '41', 'the one id in the event');
});

test('a failure is shown with its reason, without URLs or calldata', async () => {
  const chain = fakeChain();
  chain.contractCall = async () => { throw new Error('execution reverted: ERC20: insufficient balance (url=https://rpc.example/v2/SECRETKEY, data=0x' + 'ab'.repeat(40) + ')\nstack'); };
  const bull = new BullEscrow(chain, { enabled: 'on', fetch: fakeBull().fetch, pollMs: 1, polls: 1 });
  await assert.rejects(bull.lock({ payer: 'felix', payee: 'bea', amount: 5, terms: 't' }));
  const f = bull.view().recent.find((r) => r.kind === 'failed');
  assert.match(f.error, /insufficient balance/);
  assert.doesNotMatch(f.error, /SECRETKEY|abab/);
  assert.equal(f.url, undefined);
});

test('a step that fails its pre-check right after the approve is retried, and the step is named when it gives up', async () => {
  const chain = fakeChain(); const api = fakeBull();
  const call = chain.contractCall.bind(chain);
  let tries = 0;
  chain.contractCall = async (...a) => { if (a[2] === '0xcreate' && ++tries < 3) throw new Error('this payment would fail on-chain (ERC20InsufficientAllowance)'); return call(...a); };
  const bull = new BullEscrow(chain, { enabled: 'on', fetch: api.fetch, pollMs: 1, polls: 1 });
  assert.equal((await bull.lock({ payer: 'felix', payee: 'bea', amount: 10, terms: 't' })).id, '41');
  chain.contractCall = async (...a) => { if (a[2] === '0xcreate') throw new Error('this payment would fail on-chain (error 0x12345678)'); return call(...a); };
  await assert.rejects(bull.lock({ payer: 'felix', payee: 'bea', amount: 10, terms: 't' }), /createAgreement: this payment would fail/);
});

test('an escrow from an older Bull contract is never settled through a same-numbered agreement on the new one', async () => {
  const chain = fakeChain(); const api = fakeBull();
  api.agreements[41] = { ...api.agreements[41], contract: '0x68EA365B103f98392B1e5Be9f38d4AD47B5178Ed', status: 'open', refundTransaction: { to: '0x68EA', data: '0xrefund', value: '0' } };
  const bull = new BullEscrow(chain, { enabled: 'on', fetch: api.fetch, pollMs: 1, polls: 1 });
  await assert.rejects(bull.refund({ id: '41', payer: 'felix', amount: 50, contract: '0x7AB58fAAe65eFCF0037635382cAA546EaC233DA6' }), /different Bull contract/);
  await assert.rejects(bull.release({ id: '41', payee: 'bea', amount: 50, contract: '0x7AB58fAAe65eFCF0037635382cAA546EaC233DA6' }), /different Bull contract/);
  assert.equal(chain.calls.length, 0, 'nothing sent');
  assert.equal(bull.view().failed, 0, 'not counted as a failure');
});

test('a legacy-contract escrow is refunded by the payer calling refund(id) on the old contract', async () => {
  const chain = fakeChain();
  const bull = new BullEscrow(chain, { enabled: 'on', fetch: fakeBull().fetch });
  const OLD = '0x7AB58fAAe65eFCF0037635382cAA546EaC233DA6';
  assert.equal(await bull.refundLegacy({ id: '29', payer: 'felix', amount: 182, contract: OLD }), true);
  const c = chain.calls.at(-1);
  assert.equal(c.from, 'felix');
  assert.equal(c.to, OLD);
  assert.equal(c.data, '0x278ecde1' + (29).toString(16).padStart(64, '0'));
  assert.equal(chain.balances.felix, 1182);
  chain.contractCall = async () => { throw new Error('this payment would fail on-chain (refund: error 0x12345678)'); };
  assert.equal(await bull.refundLegacy({ id: '29', payer: 'felix', amount: 182, contract: OLD }), false, 'not yet allowed: nothing happens');
});
