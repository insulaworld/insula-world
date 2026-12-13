// Makes wallets for the Deep's sea agents (Oona, Gil, Mara) on this computer, next to the island's others in .keys/.
// Safe to run again: a sea agent that already has a wallet keeps it. Nothing else in .keys/ is touched.
// Prints addresses only. The new wallets go to the server with the others on the next deploy-fly.bat
// (it packs every wallet into one Fly secret, as before).
import fs from 'node:fs';
import path from 'node:path';
import { Wallet } from 'ethers';
import { SEA_DEFS } from './agents.js';
import { KEYS_DIR, CONFIG_PATH } from './chain.js';

if (!fs.existsSync(CONFIG_PATH) || !fs.existsSync(path.join(KEYS_DIR, 'bank.json'))) {
  console.log('\nNo island wallets here (no chain-config.json or .keys/bank.json). Run this in the island\'s folder.\n');
  process.exit(1);
}
const cfg = JSON.parse(fs.readFileSync(CONFIG_PATH, 'utf8'));
if (cfg.family !== 'evm') { console.log('\nThis island is not on Robinhood Chain; the Deep needs EVM wallets.\n'); process.exit(1); }

let made = 0;
for (const def of SEA_DEFS) {
  const file = path.join(KEYS_DIR, `${def.id}.json`);
  if (fs.existsSync(file)) {
    const j = JSON.parse(fs.readFileSync(file, 'utf8'));
    console.log(`  ${def.name.padEnd(5)} already has a wallet: ${j.address}`);
    continue;
  }
  const w = Wallet.createRandom();
  fs.writeFileSync(file, JSON.stringify({ address: w.address, privateKey: w.privateKey }), { flag: 'wx' }); // never overwrite
  console.log(`  ${def.name.padEnd(5)} new wallet:          ${w.address}`);
  made++;
}
console.log(made ? `\n${made} sea wallet(s) made in .keys/. Next: run deploy-fly.bat (it packs them with the others).` : '\nAll three sea agents already have wallets. Nothing to do.');
console.log('The bank pays their welcome grants (300 coins each) and gas when the Deep opens. No need to send them anything.\n');
