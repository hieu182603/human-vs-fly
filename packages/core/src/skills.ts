/** Stable order in render snapshots. The first entry is the default for older saves. */
export const FLY_SPECIES = ['housefly', 'bluebottle', 'sandfly', 'fruitfly'] as const;
export type FlySpecies = (typeof FLY_SPECIES)[number];

/** Cooldowns start on activation. All four abilities use simulation time only. */
export const FLY_SKILLS = {
  housefly: { durationSeconds: 0.16, cooldownSeconds: 5 },
  bluebottle: { durationSeconds: 2, cooldownSeconds: 15 },
  sandfly: { durationSeconds: 3, cooldownSeconds: 12 },
  fruitfly: { durationSeconds: 4, cooldownSeconds: 18 },
} as const satisfies Record<FlySpecies, { durationSeconds: number; cooldownSeconds: number }>;

export const CLONE_COUNT = 3;
export const ARMOR_BREAK_SECONDS = 0.3;
