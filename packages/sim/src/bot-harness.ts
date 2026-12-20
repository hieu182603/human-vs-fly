import { SIM_HZ } from '@hvf/core';
import { annoyanceToLevel, type EmotionLevel, type HumanAiState } from '@hvf/ai-human';
import { BEDROOM_GRAYBOX } from '@hvf/maps';
import { DEFAULT_DIFFICULTY, type Difficulty } from './difficulty.ts';
import { createMatch, planMatch, type Simulation } from './index.ts';

/** What one bot-against-bot match showed (MVP-AIH-02/03/06, MVP-AIF-01/02/04 acceptance numbers). */
export interface BotMatchReport {
  readonly seed: number;
  readonly winner: 'human' | 'fly' | null;
  readonly reason: string | null;
  readonly seconds: number;
  /** Meals eaten by the fly. */
  readonly meals: number;
  /** Seconds until Annoyance first reached 20 (Irritated), or null. */
  readonly irritatedAt: number | null;
  readonly levels: ReadonlySet<EmotionLevel>;
  readonly humanStates: ReadonlySet<HumanAiState>;
  readonly maxAnnoyance: number;
  /** Times the human became Angry, and how many of those the fly was settled in a hiding place within 10 s. */
  readonly hides: { readonly started: number; readonly within10s: number };
  /** Hide-spot visits by the human with no evidence behind them (must be 0). */
  readonly blindVisits: number;
  readonly sim: Simulation;
}

export interface BotMatchOptions {
  readonly seconds?: number;
  readonly difficulty?: Difficulty;
}

/** Runs one match with both sides on AI, headless, and reports what happened. */
export async function runBotMatch(
  seed: number,
  opts: BotMatchOptions = {},
): Promise<BotMatchReport> {
  const seconds = opts.seconds ?? 150;
  const difficulty = opts.difficulty ?? DEFAULT_DIFFICULTY;
  const plan = planMatch(seed, BEDROOM_GRAYBOX, 'none', seconds, difficulty);
  const sim = await createMatch({
    seed,
    map: BEDROOM_GRAYBOX,
    agents: plan.agents,
    config: { ...plan.config, countdownSeconds: 0 },
    ai: { difficulty },
  });
  const levels = new Set<EmotionLevel>(['calm']);
  let irritatedAt: number | null = null;
  let meals = 0;
  let maxAnnoyance = 0;
  let wasAngry = false;
  let angerStart = 0;
  let angerMet = false;
  let angerEpisodes = 0;
  let hideMet = 0;
  const limit = seconds * SIM_HZ + 10;
  for (let i = 0; i < limit && !sim.match?.summary(); i++) {
    const fly = sim.ai?.flyAi.brain(1);
    const angry = (sim.ai?.emotion.annoyance(0) ?? 0) >= 60;
    if (angry && !wasAngry) {
      angerStart = i;
      angerMet = false;
      angerEpisodes++;
    }
    wasAngry = angry;
    if (angerEpisodes > 0 && !angerMet && i - angerStart <= 10 * SIM_HZ && fly) {
      const last = fly.log.hides[fly.log.hides.length - 1];
      if (fly.behaviour === 'hide' && last && last.arrivedTick >= 0) {
        angerMet = true;
        hideMet++;
      }
    }
    for (const e of sim.step(false)) {
      if (e.type === 'RageEntered') sim.endCinematic();
      if (e.type === 'FlyAte') meals++;
      if (e.type === 'AnnoyanceChanged') {
        levels.add(annoyanceToLevel(e.total));
        if (e.total > maxAnnoyance) maxAnnoyance = e.total;
        if (irritatedAt === null && e.total >= 20) irritatedAt = i / SIM_HZ;
      }
    }
  }
  const ai = sim.ai;
  const hb = ai?.humanAi.brain(0);
  const states = new Set<HumanAiState>();
  for (const t of hb?.log.transitions ?? []) states.add(t.to);
  const summary = sim.match?.summary() ?? null;
  return {
    seed,
    winner: summary?.result.winner ?? null,
    reason: summary?.result.reason ?? null,
    seconds: sim.world.tick / SIM_HZ,
    meals,
    irritatedAt,
    maxAnnoyance,
    levels,
    humanStates: states,
    hides: { started: angerEpisodes, within10s: hideMet },
    blindVisits: (hb?.log.visits ?? []).filter((v) => !v.evidence).length,
    sim,
  };
}
