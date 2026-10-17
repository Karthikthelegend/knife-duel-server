// ─── Economy Tuning ─────────────────────────────────────────────────────────
// All in-game currency, XP, and reward numbers live here.

export const ECONOMY = {
  currency: {
    name: 'Shards',
    symbol: '◆',
    startingBalance: 200,
  },

  rewards: {
    // Per-match payouts
    winMatch: 50,
    loseMatch: 15,
    killEarned: 10,
    roundWin: 20,

    // Mission completion payouts
    missionEasyBase: 30,
    missionMediumBase: 80,
    missionHardBase: 200,

    // First game of day bonus
    dailyLoginBonus: 25,
  },

  xp: {
    killXP: 100,
    winXP: 300,
    loseXP: 75,
    missionXP: 150,
  },

  cases: {
    // Default case prices (individual case data is in /src/data/cases.json)
    priceDefault: 100,
    priceRare: 250,
    priceElite: 500,
  },

  shop: {
    // Cosmetic base prices by rarity
    commonPrice: 50,
    uncommonPrice: 100,
    rarePrice: 250,
    epicPrice: 500,
    legendaryPrice: 1000,
  },
} as const;

export type EconomyConfig = typeof ECONOMY;
