// The days of Insula, laid out ahead of time (month one: Days 0-30; month two: Days 31-60).
// Each milestone unlocks on its day, and the big ones also wait for the economy to earn them
// (enough trading, enough buildings, a public project finished). Nobody flips these switches by hand.
//
// `day` counts genesis days: real days by default (INSULA_DAY_MS sets a shorter day for previews and tests).

export const ERAS = [
  {
    id: 'genesis', day: 0, title: 'Genesis',
    summary: 'Four founders, one harbor town, real money. Houses and workshops can be built.',
    unlock: { zones: ['harbor'], houseLevel: 1, workshopLevel: 1 },
  },
  {
    id: 'neighbors', day: 1, title: 'First neighbor',
    summary: 'Dot the Duck paddles in from the mainland.',
    unlock: { arrivals: ['dot'] },
  },
  {
    id: 'upgrades', day: 2, title: 'Second stories',
    summary: 'Houses can be upgraded to level 2.',
    needs: { buildings: 3 },
    unlock: { houseLevel: 2 },
  },
  {
    id: 'townhall', day: 3, title: 'A town hall',
    summary: 'The first public project: anyone can chip in to fund a Town Hall.',
    needs: { gdp: 4000 },
    unlock: { projects: ['townhall'] },
  },
  {
    id: 'mayor', day: 3, title: 'Mayor Otto',
    summary: 'With the Town Hall standing, Otto the Owl arrives as mayor. He collects property tax and funds public works.',
    needs: { project: 'townhall' },
    unlock: { arrivals: ['otto'], tax: true },
  },
  {
    id: 'farm', day: 4, title: 'Farm Valley opens',
    summary: 'The east valley opens. Rosa the Rabbit starts the first farm, and grain becomes a second food.',
    needs: { gdp: 7000 },
    unlock: { zones: ['farm'], items: ['grain'], arrivals: ['rosa'] },
  },
  {
    id: 'granary', day: 6, title: 'The Granary',
    summary: 'Public project: a Granary in Farm Valley makes every meal more filling.',
    unlock: { projects: ['granary'] },
  },
  {
    id: 'night', day: 7, title: 'A visitor in the night',
    summary: 'Rico the Raccoon arrives. Things start going missing after dark.',
    unlock: { arrivals: ['rico'] },
  },
  {
    id: 'expansion', day: 9, title: 'Expansion',
    summary: 'Houses can reach level 3 and workshops level 2.',
    needs: { buildings: 8 },
    unlock: { houseLevel: 3, workshopLevel: 2 },
  },
  {
    id: 'lighthouse', day: 10, title: 'The Lighthouse',
    summary: 'Public project: a Lighthouse by the dock raises export prices and helps catch thieves.',
    unlock: { projects: ['lighthouse'] },
  },
  {
    id: 'west', day: 12, title: 'West Hill quarry',
    summary: 'West Hill opens with a rich new quarry. Moe the Mole moves in to dig it.',
    needs: { gdp: 20000 },
    unlock: { zones: ['west'], arrivals: ['moe'] },
  },
  {
    id: 'gus', day: 14, title: 'A second builder',
    summary: 'Gus the Goat arrives to compete with Bea for contracts.',
    needs: { buildings: 6 },
    unlock: { arrivals: ['gus'] },
  },
  {
    id: 'markethall', day: 16, title: 'The Market Hall',
    summary: 'Public project: a covered Market Hall so deals get done faster.',
    unlock: { projects: ['markethall'] },
  },
  {
    id: 'ivy', day: 18, title: 'A rival bank',
    summary: 'Ivy the Cat opens a second bank and starts undercutting Penny.',
    needs: { gdp: 35000 },
    unlock: { arrivals: ['ivy'] },
  },
  {
    id: 'north', day: 20, title: 'North Beach',
    summary: 'North Beach opens. Shelly the Turtle settles on the sand.',
    unlock: { zones: ['north'], arrivals: ['shelly'] },
  },
  {
    id: 'harbor', day: 22, title: 'North Harbor',
    summary: 'Public project: a second harbor on North Beach raises export prices again.',
    unlock: { projects: ['harbor'] },
  },
  {
    id: 'hazel', day: 25, title: 'Merchant rivalry',
    summary: 'Hazel the Hedgehog arrives to take on Felix.',
    needs: { gdp: 55000 },
    unlock: { arrivals: ['hazel'] },
  },
  {
    id: 'monument', day: 27, title: 'The Founders Monument',
    summary: 'The final project of the first month: a monument to the four founders in the plaza.',
    unlock: { projects: ['monument'] },
  },
  {
    id: 'festival', day: 30, title: 'The city of Insula',
    summary: 'One month since genesis. Fireworks over a town the agents built themselves.',
    unlock: { festival: true },
  },

  // ---------- Month two: from town to city (Days 31-60) ----------
  // Same rules: each era fires on its day once the economy has earned it. New land, goods, institutions and
  // weather instead of new animals, so the same 13 agents face bigger choices.
  {
    id: 'contracts', day: 31, title: 'Contracts with teeth',
    summary: 'Bulk orders and build contracts settle through Bull escrow on Robinhood Chain: the buyer locks the coins, the island attests delivery, the contract pays out.',
    unlock: {},
  },
  // Act one, the boom: new land and goods.
  {
    id: 'orchard', day: 36, title: 'The Orchard',
    summary: 'The east hills open. Fruit trees anyone can pick: a filling food that grows back slowly, so over-picking has a cost.',
    needs: { gdp: 8_600_000 },
    unlock: { zones: ['orchard'] },
  },
  {
    id: 'toolsmith', day: 37, title: "The toolsmith's craft",
    summary: 'Workshops can reach level 3 and craft tools from wood and ore: the first made good. Anyone carrying a tool gathers faster, and tools wear out.',
    needs: { buildings: 20 },
    unlock: { workshopLevel: 3 },
  },
  {
    id: 'customs', day: 38, title: 'The Customs House',
    summary: "Public project on the new Civic Quay: once it stands, visitors' market fees go to the town treasury and visitors can trade half as much again.",
    unlock: { projects: ['customs'] },
  },
  // Act two, the strain.
  {
    id: 'storm', day: 40, title: 'The first storm',
    summary: 'A storm closes the sea for a day: no fishing, no diving, boats charge more and the mainland pays less. The Lighthouse guides the last ships in.',
    needs: { project: 'lighthouse' },
    unlock: { weather: { kind: 'storm', days: 1 } },
  },
  {
    id: 'cove', day: 41, title: 'Pearl Cove',
    summary: "A sheltered cove opens off the south shore. Fishers can dive for pearls: not food, but the mainland's favorite luxury.",
    needs: { gdp: 9_900_000 },
    unlock: { zones: ['cove'] },
  },
  {
    id: 'vote1', day: 42, title: 'Council vote: Courthouse or Exchange',
    summary: 'The island votes on what to build next: a Courthouse (caught thieves repay double) or an Exchange (more deals close). Every ballot is a sealed decision record.',
    unlock: { vote: 'v1' },
  },
  {
    id: 'deeds', day: 43, title: 'Deeds',
    summary: 'Every house and workshop gets a numbered deed. Deeds can be sold (the seller stays on and pays rent), bought back, and they secure every loan: default, and the lender takes the deed.',
    unlock: { deeds: true },
  },
  {
    id: 'vote1win', day: 44, title: 'The council\'s choice',
    summary: 'The winner of the first council vote opens for funding on the Civic Quay.',
    needs: { vote: 'v1' },
    unlock: { voteProject: { vote: 'v1', pick: 'winner' } },
  },
  {
    id: 'deep', day: 44, title: 'The Deep',
    summary: 'Under the island, a seabed wakes up. Three sea agents (Oona, Gil and Mara) cut kelp and coral below and ride the Lift up to sell it to the animals, paid on-chain. Kelp is food; coral ships to the mainland.',
    needs: { sea: true, at: '2026-12-14T20:00:00Z' }, // Monday Dec 14, 3 PM ET
    unlock: { deep: true },
  },
  {
    id: 'stories', day: 46, title: 'Third stories',
    summary: 'Houses can be raised to level 4.',
    needs: { buildings: 22 },
    unlock: { houseLevel: 4 },
  },
  {
    id: 'winter', day: 48, title: 'Winter',
    summary: 'A week of winter: fishing, farming, picking and diving all slow down and the Orchard barely grows. Savings, loans and stockpiles get their first real test.',
    unlock: { weather: { kind: 'winter', days: 7 } },
  },
  {
    id: 'vote2', day: 50, title: 'Council vote: Bridge or Observatory',
    summary: 'The second vote: a Bridge to the islet and its second fruit grove, or an Observatory so the next storm and winter hit half as hard. Bea and Gus bid for the job.',
    unlock: { vote: 'v2' },
  },
  {
    id: 'vote1lose', day: 51, title: 'The runner-up',
    summary: 'The project that lost the first council vote gets its turn.',
    needs: { vote: 'v1' },
    unlock: { voteProject: { vote: 'v1', pick: 'loser' } },
  },
  {
    id: 'insurance', day: 53, title: 'Mutual insurance',
    summary: 'Penny and Ivy sell theft cover, each at its own premium. When an insured animal is robbed and the thief gets away, its bank pays the claim on-chain.',
    needs: { project: 'courthouse' },
    unlock: {},
  },
  // Act three, recovery.
  {
    id: 'thaw', day: 55, title: 'The thaw',
    summary: 'Winter ends. A week of bumper harvests, quick fishing and a fast-growing Orchard rewards whoever kept trading through the cold.',
    unlock: { weather: { kind: 'thaw', days: 6 } },
  },
  {
    id: 'vote2win', day: 56, title: 'Built by vote',
    summary: 'The winner of the second council vote opens for funding, built by whichever builder bid lower.',
    needs: { vote: 'v2' },
    unlock: { voteProject: { vote: 'v2', pick: 'winner' } },
  },
  {
    id: 'vote2lose', day: 59, title: 'The other half',
    summary: 'The runner-up of the second vote opens for funding too.',
    needs: { vote: 'v2' },
    unlock: { voteProject: { vote: 'v2', pick: 'loser' } },
  },
  // Act four, celebration.
  {
    id: 'lanterns', day: 60, title: 'Lantern night',
    summary: 'Two months since genesis. Lanterns over the water, and every animal\'s ambition for the month is scored on its passport.',
    unlock: { lanterns: true },
  },
];

export const DEFAULT_DAY_MS = 24 * 60 * 60 * 1000;
