/**
 * Background music rules (MVP-AUD-05). Pure functions and a small state machine: which track
 * plays, how the music ducks when the fly is near the human's head, and the 2 s crossfade. Loading
 * and playing the audio is the engine's job; no music file is in the repo yet, so MUSIC_TRACKS is
 * empty until the owner supplies licensed tracks (each needs a line in assets/LICENSES.md).
 */
export const MUSIC_TRACK_IDS = ['menu', 'calm', 'tense', 'rage'] as const;
export type MusicTrackId = (typeof MUSIC_TRACK_IDS)[number];

export interface MusicTrack {
  readonly id: MusicTrackId;
  /** Path under assets/. */
  readonly file: string;
  /** License name as written in assets/LICENSES.md. */
  readonly license: string;
}

/** The licensed tracks that exist. Empty: music is silent until real files are added. */
export const MUSIC_TRACKS: readonly MusicTrack[] = [];

/** The fly closer than this to the human's head ducks the music, metres. */
export const MUSIC_DUCK_RADIUS_M = 0.5;
/** Deepest duck, decibels (at distance 0). */
export const MUSIC_DUCK_MAX_DB = 12;
export const MUSIC_CROSSFADE_SECONDS = 2;
/** Annoyance level index from which the music turns tense: angry (MVP-AUD-05). */
export const MUSIC_TENSE_LEVEL = 3;

/**
 * Music gain change in decibels (0 or negative) for a fly at `distanceM` from the human's head:
 * none beyond 50 cm, then growing evenly (in dB) to -12 dB when the fly is at the head.
 */
export function musicDuckDb(distanceM: number): number {
  if (!(distanceM < MUSIC_DUCK_RADIUS_M)) return 0;
  const d = distanceM < 0 ? 0 : distanceM;
  return -MUSIC_DUCK_MAX_DB * (1 - d / MUSIC_DUCK_RADIUS_M);
}

/** Moves the duck toward its target: fast down (attack) so the buzz is heard, slow up (release). */
export function duckStep(currentDb: number, targetDb: number, dtSeconds: number): number {
  const rate = targetDb < currentDb ? 60 : 12; // dB per second
  const step = rate * dtSeconds;
  if (targetDb < currentDb) return Math.max(targetDb, currentDb - step);
  return Math.min(targetDb, currentDb + step);
}

export interface MusicSituation {
  readonly scene: 'menu' | 'match';
  /** 0..4 as in MatchHud.annoyanceLevel. */
  readonly annoyanceLevel: number;
  /** The 45 s rage is running (not the cinematic before it). */
  readonly rageActive: boolean;
}

/** The track for a situation: menu; in a match calm, tense from Angry, its own for the rage. */
export function selectMusicTrack(s: MusicSituation): MusicTrackId {
  if (s.scene === 'menu') return 'menu';
  if (s.rageActive) return 'rage';
  return s.annoyanceLevel >= MUSIC_TENSE_LEVEL ? 'tense' : 'calm';
}

/**
 * Tracks the playing track and the crossfade between two. update() returns the linear gain of
 * each track (equal-power so the loudness stays even): the outgoing one fades out and the new one
 * in over 2 s; a change in the middle of a fade starts from the gains it has at that moment.
 */
export class MusicDirector {
  private target: MusicTrackId | null = null;
  private readonly gains = new Map<MusicTrackId, number>(MUSIC_TRACK_IDS.map((id) => [id, 0]));

  get current(): MusicTrackId | null {
    return this.target;
  }

  update(situation: MusicSituation, dtSeconds: number): ReadonlyMap<MusicTrackId, number> {
    this.target = selectMusicTrack(situation);
    const step = dtSeconds / MUSIC_CROSSFADE_SECONDS;
    for (const id of MUSIC_TRACK_IDS) {
      const g = this.gains.get(id) ?? 0;
      // Work on the power scale (g^2) so the crossfade is equal-power and sums to 1.
      const p = g * g;
      const next = id === this.target ? Math.min(1, p + step) : Math.max(0, p - step);
      this.gains.set(id, Math.sqrt(next));
    }
    return this.gains;
  }
}
