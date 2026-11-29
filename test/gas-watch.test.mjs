// Dev-only gas alert: how long the island's ETH lasts at the recent burn rate.
import test from 'node:test';
import assert from 'node:assert/strict';
import { EvmChain } from '../server/chain-evm.js';

const E = (x) => BigInt(Math.round(x * 1e18));
function fake({ eth, burnt, hours, feeMax = 2n * 10n ** 7n }) {
  const c = Object.create(EvmChain.prototype);
  const now = Date.now();
  Object.assign(c, { eth, gasLimit: 150_000n, fee: { max: feeMax }, watchStarted: now - hours * 3_600_000, gasLog: [{ ts: now - 1000, wei: E(burnt) }], wallets: { bank: { address: '0x449D88802D7EDA208F02a8026762da4fbe1a5c7c' } }, explorer: 'https://x' });
  return c.gasStatus();
}

test('plenty of ETH is ok, a few days is low, under a day is critical', () => {
  assert.equal(fake({ eth: { bank: E(0.05), a: E(0.001) }, burnt: 0.002, hours: 12 }).status, 'ok'); // ~0.004/day, ~12 days
  const low = fake({ eth: { bank: E(0.008), a: E(0.001) }, burnt: 0.002, hours: 12 });
  assert.equal(low.status, 'low'); assert.ok(low.hoursLeft > 24 && low.hoursLeft < 72, String(low.hoursLeft));
  assert.equal(fake({ eth: { bank: E(0.002), a: E(0.0007) }, burnt: 0.002, hours: 12 }).status, 'critical');
});

test('a bank too low to top anyone up is critical even without a burn rate yet', () => {
  const g = fake({ eth: { bank: E(0.00001), a: E(0.01) }, burnt: 0, hours: 0.1 });
  assert.equal(g.hoursLeft, null);
  assert.equal(g.bankStuck, true);
  assert.equal(g.status, 'critical');
});
