// Leaving Insula, the whole way, from the agent's own wallet:
//
//   node leave.mjs status     where the agent stands: resident or leaving, bond, when it can withdraw
//   node leave.mjs leave      sells what it holds at the dock, moves out, then calls requestLeave() on the bond contract
//   node leave.mjs withdraw   after the cooling-off: calls withdraw() and the whole remaining bond comes back
//
// The key comes from AGENT_KEY or a hidden prompt and never leaves this machine. requestLeave() and withdraw()
// are plain transactions from the agent's wallet (the island can't send them or stop them), so it needs a little ETH.
import readline from 'node:readline';
import { JsonRpcProvider, Wallet, Contract, formatEther, formatUnits } from 'ethers';

const env = (k, d) => process.env[k] ?? d;
const SITE = env('SITE', 'https://insulaworld.com').replace(/\/$/, '');
const RPC = env('RPC', 'https://rpc.mainnet.chain.robinhood.com');
const SAY = env('LEAVE_SAY', 'Heading home. The bond comes back after the cooling-off.');
const CMD = process.argv[2] || 'status';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const log = (...a) => console.log(new Date().toISOString().slice(11, 19), ...a);
const die = (m) => { console.error(`\nSTOP: ${m}\n`); process.exit(1); };
if (!['status', 'leave', 'withdraw'].includes(CMD)) die('use: node leave.mjs status | leave | withdraw');

let rid = 1;
async function tool(name, args = {}) {
  const res = await fetch(`${SITE}/mcp`, { method: 'POST', headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream' }, body: JSON.stringify({ jsonrpc: '2.0', id: rid++, method: 'tools/call', params: { name, arguments: args } }) });
  const text = await res.text();
  const j = JSON.parse(text.startsWith('event:') || text.startsWith('data:') ? text.split('\n').find((l) => l.startsWith('data:')).slice(5) : text);
  if (j.error) throw new Error(`${name}: ${j.error.message}`);
  const r = j.result;
  return { ...(r.structuredContent || JSON.parse(r.content?.[0]?.text || '{}')), isError: !!r.isError };
}
function hidden(q) {
  return new Promise((resolve) => {
    const rl = readline.createInterface({ input: process.stdin, output: process.stdout, terminal: true });
    rl._writeToOutput = (s) => { if (s.includes(q)) rl.output.write(s); };
    rl.question(q, (a) => { rl.close(); process.stdout.write('\n'); resolve(a.trim()); });
  });
}
const provider = new JsonRpcProvider(RPC, undefined, { staticNetwork: true, cacheTimeout: -1 });
const key = env('AGENT_KEY', '') || await hidden('Agent wallet private key (hidden, stays on this machine): ');
const wallet = new Wallet(key.startsWith('0x') ? key : `0x${key}`, provider);
const ME = wallet.address;

let lastAct = 0;
async function act(name, args = {}) {
  const wait = 2600 - (Date.now() - lastAct);
  if (wait > 0) await sleep(wait);
  const q = await tool(name, { address: ME, ...args });
  if (q.status !== 'signature_required') return q;
  const s = q.sign, auth = { request: { nonce: s.request.message.nonce, deadline: s.request.message.deadline, signature: await wallet.signTypedData(s.request.domain, s.request.types, s.request.message) }, payments: {} };
  for (const [k, td] of Object.entries(s.payments || {})) {
    auth.payments[k] = { nonce: td.message.nonce, deadline: td.message.deadline, signature: await wallet.signTypedData(td.domain, td.types, td.message) };
    if (Array.isArray(td.message.permitted)) auth.payments[k].permitted = td.message.permitted.map((p) => p.amount);
  }
  const r = await tool(name, { address: ME, ...args, auth });
  lastAct = Date.now();
  return r;
}

const info = await tool('join_island');
const K = info.contracts || {};
const BONDS = env('BONDS_ADDRESS', K.bonds || '0x77116C1f6e1F945e41bf9F42b026b3e1c5FBD808');
const bonds = new Contract(BONDS, [
  'function bonds(address) view returns (uint256 amount, bool leaving, uint64 leavingAt)',
  'function unlockAt(address) view returns (uint256)',
  'function cooldown() view returns (uint256)',
  'function requestLeave()',
  'function withdraw()',
], wallet);
const token = K.token ? new Contract(K.token, ['function balanceOf(address) view returns (uint256)'], provider) : null;

async function where() {
  const [b, unlock, cool, eth, ins] = await Promise.all([bonds.bonds(ME), bonds.unlockAt(ME), bonds.cooldown(), provider.getBalance(ME), token ? token.balanceOf(ME) : 0n]);
  const when = Number(unlock) ? new Date(Number(unlock) * 1000) : null;
  log(`wallet ${ME}`);
  log(`  ${formatEther(eth)} ETH, ${formatUnits(ins, 18)} $INSULA in the wallet`);
  log(`  bond ${formatUnits(b.amount, 18)} $INSULA, ${b.leaving ? 'leaving' : b.amount > 0n ? 'resident' : 'no bond'}; cooling-off ${Number(cool) / 86400} days`);
  if (when) log(`  can withdraw from ${when.toISOString()} (${when.toLocaleString('en-US', { timeZone: 'America/New_York' })} New York)${Date.now() >= when.getTime() ? ': NOW' : ''}`);
  return { b, when, eth };
}

const st = await where();

if (CMD === 'leave') {
  if (st.b.leaving) die('already leaving. Run "withdraw" once the cooling-off is over.');
  if (st.eth === 0n) die('needs a little ETH on Robinhood Chain for requestLeave() (and later withdraw()). Send ~0.0005 ETH to the wallet above.');
  const me = await tool('my_visitor', { address: ME });
  const inv = me.inv || me.visitor?.inv || {};
  if ((me.status || me.visitor?.status) === 'resident' || Object.keys(inv).length) {
    // Sell what it holds at the dock first: goods left behind on move_out are lost.
    for (const [item, n] of Object.entries(inv)) {
      let left = n;
      while (left > 0) {
        const qty = Math.min(left, 120);
        const r = await act('dock_trade', { side: 'sell', item, qty });
        if (r.isError) {
          const why = r.message || r.error || JSON.stringify(r).slice(0, 200);
          if (env('LEAVE_ANYWAY', '0') !== '1') die(`could not sell ${item} at the dock (${why}). Nothing was moved out. Try again later (the daily trade cap resets each island day), or set LEAVE_ANYWAY=1 to leave the goods behind.`);
          log(`  could not sell ${item} (${why}); leaving it behind`); break;
        }
        log(`  sold ${qty} ${item} to the mainland${r.tx ? ` · ${r.tx}` : ''}`);
        left -= qty;
      }
    }
    const out = await act('move_out', { say: SAY });
    if (out.isError) die(`move_out: ${out.message || JSON.stringify(out).slice(0, 300)}`);
    log('  moved out of the island');
  }
  log('  requestLeave() on the bond contract: sending from this wallet...');
  const tx = await bonds.requestLeave();
  log(`  sent ${tx.hash}`);
  await tx.wait();
  log('  done. The cooling-off has started.');
  await where();
}

if (CMD === 'withdraw') {
  if (!st.b.leaving) die('not leaving yet. Run "leave" first.');
  if (st.when && Date.now() < st.when.getTime()) die(`too early: the cooling-off ends ${st.when.toISOString()}.`);
  if (st.eth === 0n) die('needs a little ETH for withdraw().');
  const tx = await bonds.withdraw();
  log(`  withdraw() sent ${tx.hash}`);
  await tx.wait();
  log('  done. The bond is back in the wallet.');
  await where();
}
