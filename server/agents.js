// The cast and the rules of the economy. Rules are fixed at genesis; after that the agents run everything.

// Things you can gather. `base` is ms per unit for an average worker. Grain only exists once Farm Valley opens.
export const RESOURCES = {
  ore: { place: 'mine', verb: 'mining', base: 4200 },
  fish: { place: 'dock', verb: 'fishing', base: 3600 },
  wood: { place: 'forest', verb: 'chopping wood', base: 3000 },
  grain: { place: 'farm', verb: 'farming', base: 3200, zone: 'farm' },
  // Month two: the Orchard's trees. Picking is quick, but the trees only grow fruit back slowly (see sim.js).
  fruit: { place: 'orchard', verb: 'picking fruit', base: 3000, zone: 'orchard' },
  // Pearl Cove: slow, deep dives for a luxury the mainland pays well for. Not food.
  pearls: { place: 'cove', verb: 'diving for pearls', base: 11000, zone: 'cove' },
  // The first crafted good: made in a level-3 workshop from wood and ore, never gathered. A gatherer carrying a
  // tool works faster (TOOL_BOOST), and tools wear out.
  tools: { crafted: true, verb: 'crafting tools', unlockedBy: 'toolsmith' },
  // The Deep (under the island): only the sea agents can gather these. They come up the Lift and are sold to the
  // animals for coins, on-chain. Kelp is food; coral is a luxury the mainland pays well for.
  kelp: { deep: true, verb: 'cutting kelp', base: 3400, unlockedBy: 'deep' },
  coral: { deep: true, verb: 'cutting coral', base: 9000, unlockedBy: 'deep' },
};
export const TOOL = { wood: 2, ore: 1, craftMs: 9000, boost: 1.3, wear: 0.25 }; // wear: chance a tool breaks per work trip
export const ITEMS = Object.keys(RESOURCES);

// Food: how much hunger one unit removes.
export const FOOD = { fish: 3, grain: 2, fruit: 3, kelp: 2 }; // pearls, tools and coral are not food
export const FISH_FILLS = FOOD.fish;

// What agents know about fair value. Actual prices are whatever they agree on.
export const PRICES = {
  ore: { fair: 25, min: 10, max: 50 },
  fish: { fair: 12, min: 4, max: 26 },
  wood: { fair: 9, min: 3, max: 20 },
  grain: { fair: 8, min: 3, max: 18 },
  fruit: { fair: 13, min: 5, max: 28 },
  pearls: { fair: 60, min: 25, max: 130 },
  tools: { fair: 48, min: 20, max: 95 },
  kelp: { fair: 10, min: 4, max: 22 },
  coral: { fair: 44, min: 18, max: 90 },
};

// The mainland (paid by the central bank) buys anything, but below fair value.
export const MAINLAND = { ore: 18, fish: 7, wood: 6, grain: 5, fruit: 8, pearls: 52, tools: 34, kelp: 6, coral: 36 };
// No fire sales: when shipping has pushed the mainland's price under this share of fair value, the animals hold
// their goods instead of dumping them (and value them at no less than this). A full pack (CARRY) of an item they
// can't sell stops them gathering more of it, so a glut corrects itself instead of crashing the price.
export const EXPORT_FLOOR = 0.5;

export const CARRY = 8; // most of one item an agent gathers in one trip

// Fruit picking follows farming (a good farmer is a fair picker) unless an agent says otherwise.
// Pearl diving follows fishing. Tools have no skill: they are crafted, not gathered.
const S = (ore, fish, wood, grain = 0.6, fruit = +(grain * 0.8).toFixed(2)) => ({ ore, fish, wood, grain, fruit, pearls: +(fish * 0.8).toFixed(2), tools: 0, kelp: 0, coral: 0 });

// `arrives`: the timeline milestone (see eras.js) that brings an agent to the island. No `arrives` = founder.
export const AGENT_DEFS = [
  {
    id: 'bruno', name: 'Bruno', species: 'bear', job: 'miner', color: '#8B5A2B', accent: '#5C3A1A',
    skills: S(1.7, 0.5, 1.1),
    personality: 'Bruno is a big, slow, honest bear. Strongest miner on the island. Hates haggling, gets grumpy when hungry, and dreams of owning the whole mountain one day. Speaks in short, gruff sentences.',
    haggle: 0.2,
  },
  {
    id: 'felix', name: 'Felix', species: 'fox', job: 'merchant', color: '#E8742A', accent: '#FFFFFF',
    skills: S(0.5, 1.6, 0.8),
    personality: 'Felix is a smooth-talking fox merchant and the best fisher around. Buys low, sells high, flips goods to the mainland. Charming, a little shady, loves a pun.',
    haggle: 0.65,
  },
  {
    id: 'penny', name: 'Penny', species: 'pig', job: 'banker', role: 'banker', color: '#F2A3B3', accent: '#2C3E66', startCoins: 3000,
    skills: S(0.5, 0.7, 0.6),
    personality: "Penny is a sharp, polite pig who runs the island's first lending business. She lends coins at interest, prices risk carefully, remembers every default, and would rather mind her money than get her hooves dirty.",
    haggle: 0.55,
  },
  {
    id: 'bea', name: 'Bea', species: 'beaver', job: 'builder', role: 'builder', color: '#9C6B3F', accent: '#F2C230',
    skills: S(0.6, 1.0, 1.9),
    personality: 'Bea is a cheerful, hard-working beaver and the first builder on the island. She chops wood faster than anyone, takes paid contracts to build houses, workshops and public works, and takes pride in finishing on time.',
    haggle: 0.4,
  },
  // ---------- Arrivals over the first month ----------
  {
    id: 'dot', name: 'Dot', species: 'duck', job: 'fisher', color: '#F4F1E6', accent: '#F2A23A', arrives: 'neighbors',
    skills: S(0.4, 1.5, 0.7, 0.9),
    personality: 'Dot is a bubbly duck who paddled in from the mainland. Great fisher, chatty, always gossiping about who owes who. Undercuts on price to win customers.',
    haggle: 0.35,
  },
  {
    id: 'rosa', name: 'Rosa', species: 'rabbit', job: 'farmer', color: '#D8C3A5', accent: '#E86A8A', arrives: 'farm', homeZone: 'farm',
    skills: S(0.4, 0.6, 0.8, 1.9, 1.5),
    personality: 'Rosa is a practical, quick rabbit who opened the first farm in Farm Valley. Grows grain faster than anyone, sells it cheap in bulk, and wants to feed the whole island.',
    haggle: 0.3,
  },
  {
    id: 'otto', name: 'Otto', species: 'owl', job: 'mayor', role: 'mayor', color: '#7A6650', accent: '#E8D5A3', arrives: 'mayor', startCoins: 600,
    skills: S(0.4, 0.5, 0.5, 0.5),
    personality: 'Otto is a wise, slightly pompous owl elected the first mayor once the Town Hall stood. He collects a small property tax and spends it on public works. Speaks formally and loves a speech.',
    haggle: 0.4,
  },
  {
    id: 'rico', name: 'Rico', species: 'raccoon', job: 'fence', role: 'thief', color: '#7C7F86', accent: '#2B2D31', arrives: 'night',
    skills: S(0.8, 0.8, 0.8, 0.8),
    personality: 'Rico is a slick raccoon who showed up one night. By day he trades secondhand goods; at night he helps himself to whatever is left lying around. Never admits anything.',
    haggle: 0.75,
  },
  {
    id: 'moe', name: 'Moe', species: 'mole', job: 'quarry miner', color: '#4A3F45', accent: '#F2A3B3', arrives: 'west', homeZone: 'west',
    skills: S(2.1, 0.4, 0.6, 0.5),
    personality: 'Moe is a nearsighted, tireless mole who came to dig the West Hill quarry. Digs ore faster than anyone. Mumbles, counts every coin twice.',
    haggle: 0.45,
  },
  {
    id: 'gus', name: 'Gus', species: 'goat', job: 'builder', role: 'builder', color: '#E9E4DA', accent: '#6B6F76', arrives: 'gus',
    skills: S(0.9, 0.5, 1.4, 0.6),
    personality: 'Gus is a stubborn, proud goat and the second builder on the island. Competes with Bea for contracts, quotes high, builds sturdy.',
    haggle: 0.6,
  },
  {
    id: 'ivy', name: 'Ivy', species: 'cat', job: 'banker', role: 'banker', color: '#3B3B44', accent: '#7FD1B9', arrives: 'ivy', startCoins: 2500,
    skills: S(0.4, 0.9, 0.5, 0.5),
    personality: "Ivy is a sleek, clever cat who opened the island's second bank to compete with Penny. Undercuts her rates to win borrowers, but is ruthless about defaults.",
    haggle: 0.6,
  },
  {
    id: 'shelly', name: 'Shelly', species: 'turtle', job: 'beachcomber', color: '#6E9F5C', accent: '#B98349', arrives: 'north', homeZone: 'north',
    skills: S(0.6, 1.2, 0.7, 0.9),
    personality: 'Shelly is a slow, patient old turtle who settled on North Beach. Fishes calmly, never rushes a deal, and gives advice nobody asked for.',
    haggle: 0.25,
  },
  {
    id: 'hazel', name: 'Hazel', species: 'hedgehog', job: 'merchant', color: '#A4774F', accent: '#5B3E2A', arrives: 'hazel',
    skills: S(0.7, 0.7, 0.9, 0.9),
    personality: 'Hazel is a prickly, ambitious hedgehog merchant here to beat Felix at his own game. Buys in bulk, sells everywhere, hates losing a deal.',
    haggle: 0.7,
  },
];

// ---------- The Deep: the sea agents under the island ----------
// They live on the seabed, not on the island: their own small world (server/deep.js), their own rule-based loop
// (no LLM), and their own wallets on Robinhood. Below, they barter; up the Lift, every sale is a real payment.
export const SEA_DEFS = [
  {
    id: 'oona', name: 'Oona', species: 'octopus', job: 'coral cutter', color: '#C8557A', accent: '#F6C1D0', startCoins: 300,
    skills: { kelp: 0.9, coral: 1.6 },
    wants: { fruit: 1, tools: 1 },
    personality: 'Oona is a careful, eight-armed octopus who cuts coral on the reef shelf. Patient, precise, and proud of every piece she brings up.',
    lines: ['Eight arms, one good piece of coral.', 'The reef grows back if you cut it kindly.', 'Up the Lift with the best of it.', 'Fruit! I have never tasted fruit.'],
  },
  {
    id: 'gil', name: 'Gil', species: 'anglerfish', job: 'kelp forager', color: '#3E4A63', accent: '#FFE27A', startCoins: 300,
    skills: { kelp: 1.7, coral: 0.6 },
    wants: { fruit: 2 },
    personality: 'Gil is a gruff anglerfish who forages kelp in the dark trench by the light of his own lantern. Says little, eats a lot.',
    lines: ['Dark down here. I bring my own light.', 'Kelp. More kelp.', 'They eat it up top now? Good.', 'Hm. Fair price.'],
  },
  {
    id: 'mara', name: 'Mara', species: 'manta', job: 'Lift keeper', role: 'lift', color: '#2F6E8E', accent: '#E9F3F7', startCoins: 300,
    skills: { kelp: 1.0, coral: 1.0 },
    wants: { tools: 1 },
    personality: 'Mara is a calm manta ray who runs the Lift between the seabed and the dock. Knows every price on both floors of the world.',
    lines: ['Going up.', 'Mind the pressure.', 'The island pays in coins; the reef pays in time.', 'Two worlds, one Lift.'],
  },
];
export const SEA_IDS = SEA_DEFS.map((a) => a.id);

export const START_COINS = Object.fromEntries(AGENT_DEFS.map((a) => [a.id, a.startCoins ?? (a.arrives ? 800 : 1000)]));
export const FOUNDERS = AGENT_DEFS.filter((a) => !a.arrives).map((a) => a.id);

// Lending
export const LOAN = { max: 600, termMs: 150_000 };

// Private buildings, with upgrade levels unlocked over the month.
// House: hunger grows slower. Workshop: faster at your best job.
export const BUILDINGS = {
  house: { wood: 10, ore: 0, buildMs: 20_000, labor: 120, label: 'house', perk: 'hunger grows slower', levels: 4 },
  workshop: { wood: 12, ore: 4, buildMs: 28_000, labor: 200, label: 'workshop', perk: 'faster at your best job; at level 3 it crafts tools', levels: 3 },
};
export const HOUSE_HUNGER_SKIP = [0, 0.5, 0.66, 0.75, 0.8]; // chance hunger doesn't grow, by house level
export const WORKSHOP_BOOST = [1, 1.25, 1.45, 1.55]; // best-skill multiplier, by workshop level

// What an upgrade to `level` costs (levels 2 to 4).
export function upgradeCost(type, level) {
  const b = BUILDINGS[type];
  return { wood: Math.round(b.wood * level * 0.8), ore: Math.round((b.ore + 2) * (level - 1)), labor: Math.round(b.labor * level * 1.2), buildMs: Math.round(b.buildMs * (0.8 + level * 0.3)) };
}

// Public works: funded by donations (and later the mayor's treasury), built by any builder at a fixed site.
export const PROJECTS = {
  townhall: { label: 'Town Hall', wood: 30, ore: 8, labor: 600, buildMs: 60_000, perk: 'the island gets a mayor' },
  granary: { label: 'Granary', wood: 24, ore: 4, labor: 400, buildMs: 45_000, perk: 'every meal fills 1 more hunger' },
  lighthouse: { label: 'Lighthouse', wood: 26, ore: 14, labor: 550, buildMs: 50_000, perk: 'the mainland pays 15% more; thieves get caught more often' },
  markethall: { label: 'Market Hall', wood: 34, ore: 10, labor: 650, buildMs: 55_000, perk: 'deals get done faster' },
  harbor: { label: 'North Harbor', wood: 40, ore: 12, labor: 800, buildMs: 65_000, perk: 'the mainland pays another 15% more' },
  monument: { label: 'Founders Monument', wood: 20, ore: 30, labor: 900, buildMs: 70_000, perk: 'the four founders, immortalized in the plaza' },
  // Month two
  customs: { label: 'Customs House', wood: 30, ore: 12, labor: 850, buildMs: 60_000, perk: "visitors' market fees go to the town treasury, and visitors can trade half as much again each day" },
  courthouse: { label: 'Courthouse', wood: 34, ore: 18, labor: 1000, buildMs: 70_000, perk: 'thieves who are caught repay double, and every ruling goes on both passports' },
  exchange: { label: 'Island Exchange', wood: 32, ore: 16, labor: 1000, buildMs: 70_000, perk: 'standing orders: deals within 15% of each other meet in the middle instead of falling through' },
  bridge: { label: 'Bridge', wood: 60, ore: 20, labor: 1400, buildMs: 90_000, perk: 'opens the islet and its second fruit grove' },
  observatory: { label: 'Observatory', wood: 28, ore: 30, labor: 1300, buildMs: 85_000, perk: 'weather is seen coming: storms and winters hit half as hard' },
};
