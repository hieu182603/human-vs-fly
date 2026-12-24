import { FLY_SPECIES, type FlySpecies } from '@hvf/core';
import { DEFAULT_DIFFICULTY, isDifficulty, type Difficulty } from './difficulty.ts';
import { PRANK_IDS, type PrankId } from './pranks.ts';
import { highScoreKey } from './score.ts';
import { MATCH_DURATIONS, DEFAULT_MATCH_SECONDS } from './shared.ts';

/**
 * Save data (MVP-SAVE-01). Pure: the shape, the defaults, validation, migration and the high-score
 * rule. The IndexedDB adapter in apps/web only stores and loads the object this file produces, so
 * all of the rules are testable in Node. The data never leaves the machine (MVP-DATA-01).
 */
export const SAVE_VERSION = 1;

export type CameraChoice = 'first' | 'third';
export type CinematicSetting = 'all' | 'kill-cam' | 'off';
export type GraphicsPreset = 'auto' | 'low' | 'medium' | 'high' | 'mobile';
export type RenderBackendSetting = 'auto' | 'webgpu' | 'webgl2';
export type TextScale = 100 | 125 | 150;
export const CINEMATIC_SETTINGS = ['all', 'kill-cam', 'off'] as const;
export const GRAPHICS_PRESETS = ['auto', 'low', 'medium', 'high', 'mobile'] as const;
export const RENDER_BACKENDS = ['auto', 'webgpu', 'webgl2'] as const;
export const TEXT_SCALES = [100, 125, 150] as const;
export const FPS_LIMITS = [0, 30, 60, 120] as const;
export const VOLUME_BUSES = ['master', 'music', 'sfx', 'ambient', 'ui'] as const;
export type VolumeBus = (typeof VOLUME_BUSES)[number];
/** Tutorial hints, one id each; a hint shows once per player (MVP-FLOW-08). */
export const HINT_IDS = [
  'human.aim',
  'human.clap',
  'human.grab',
  'human.light',
  'human.standUp',
  'human.softSurface',
  'fly.fly',
  'fly.altitude',
  'fly.land',
  'fly.boost',
  'fly.buzz',
  'fly.hide',
] as const;
export type HintId = (typeof HINT_IDS)[number];

export interface Settings {
  // Controls
  mouseSensitivity: number;
  stickSensitivity: number;
  invertY: boolean;
  flightAssist: boolean;
  touchAimAssist: boolean;
  /** Toggle instead of hold for charging a strike and boosting (MVP-A11Y-01). */
  toggleHold: boolean;
  /** KeyboardEvent.code per action, only those the player changed. */
  keyBindings: Record<string, string>;
  // Camera
  cameraHuman: CameraChoice;
  cameraFly: CameraChoice;
  fov: number;
  cameraShake: boolean;
  // Audio, 0..1 per bus
  volume: Record<VolumeBus, number>;
  // Graphics
  preset: GraphicsPreset;
  backend: RenderBackendSetting;
  dynamicResolution: boolean;
  /** 0 means the display's refresh rate. */
  fpsLimit: number;
  // Language: Vietnamese only in the MVP
  language: 'vi';
  // Accessibility
  subtitles: boolean;
  textScale: TextScale;
  reduceMotion: boolean;
  buzzDirectionRing: boolean;
  // Gameplay
  cinematics: CinematicSetting;
  hints: boolean;
}

export interface LastMatch {
  species?: FlySpecies;
  role: 'human' | 'fly';
  difficulty: Difficulty;
  durationSeconds: number;
  camera: CameraChoice | null;
}

export interface TotalStats {
  matches: number;
  wins: number;
  hits: number;
  misses: number;
  nearMisses: number;
  playSeconds: number;
}

export interface SaveData {
  version: number;
  settings: Settings;
  lastMatch: LastMatch;
  /** Best score per `role:difficulty:duration` (highScoreKey). */
  highScores: Record<string, number>;
  totals: TotalStats;
  /** The prank album: how often the player pulled off each prank (MVP-MATCH-06). */
  pranks: Partial<Record<PrankId, number>>;
  seenHints: string[];
}

export function defaultSettings(): Settings {
  return {
    mouseSensitivity: 1,
    stickSensitivity: 1,
    invertY: false,
    flightAssist: true,
    touchAimAssist: true,
    toggleHold: false,
    keyBindings: {},
    cameraHuman: 'first',
    cameraFly: 'third',
    fov: 75,
    cameraShake: true,
    volume: { master: 1, music: 0.6, sfx: 1, ambient: 0.7, ui: 0.8 },
    preset: 'auto',
    backend: 'auto',
    dynamicResolution: true,
    fpsLimit: 0,
    language: 'vi',
    subtitles: false,
    textScale: 100,
    reduceMotion: false,
    buzzDirectionRing: false,
    cinematics: 'all',
    hints: true,
  };
}

export function defaultSave(): SaveData {
  return {
    version: SAVE_VERSION,
    settings: defaultSettings(),
    lastMatch: {
      species: FLY_SPECIES[0],
      role: 'fly',
      difficulty: DEFAULT_DIFFICULTY,
      durationSeconds: DEFAULT_MATCH_SECONDS,
      camera: null,
    },
    highScores: {},
    totals: { matches: 0, wins: 0, hits: 0, misses: 0, nearMisses: 0, playSeconds: 0 },
    pranks: {},
    seenHints: [],
  };
}

type Obj = Record<string, unknown>;
const isObj = (v: unknown): v is Obj => typeof v === 'object' && v !== null && !Array.isArray(v);
const num = (v: unknown, lo: number, hi: number, d: number): number =>
  typeof v === 'number' && Number.isFinite(v) ? Math.min(hi, Math.max(lo, v)) : d;
const bool = (v: unknown, d: boolean): boolean => (typeof v === 'boolean' ? v : d);
function pick<T extends string | number>(v: unknown, allowed: readonly T[], d: T): T {
  return (allowed as readonly unknown[]).includes(v) ? (v as T) : d;
}

/** Settings from untrusted data: every field that is wrong falls back to its default. */
export function sanitizeSettings(raw: unknown): Settings {
  const d = defaultSettings();
  if (!isObj(raw)) return d;
  const vol = isObj(raw['volume']) ? raw['volume'] : {};
  const volume = { ...d.volume };
  for (const bus of VOLUME_BUSES) volume[bus] = num(vol[bus], 0, 1, d.volume[bus]);
  const keys: Record<string, string> = {};
  if (isObj(raw['keyBindings']))
    for (const [action, code] of Object.entries(raw['keyBindings']))
      if (typeof code === 'string' && code.length > 0 && code.length < 32) keys[action] = code;
  return {
    mouseSensitivity: num(raw['mouseSensitivity'], 0.2, 3, d.mouseSensitivity),
    stickSensitivity: num(raw['stickSensitivity'], 0.2, 3, d.stickSensitivity),
    invertY: bool(raw['invertY'], d.invertY),
    flightAssist: bool(raw['flightAssist'], d.flightAssist),
    touchAimAssist: bool(raw['touchAimAssist'], d.touchAimAssist),
    toggleHold: bool(raw['toggleHold'], d.toggleHold),
    keyBindings: keys,
    cameraHuman: pick(raw['cameraHuman'], ['first', 'third'] as const, d.cameraHuman),
    cameraFly: pick(raw['cameraFly'], ['first', 'third'] as const, d.cameraFly),
    fov: Math.round(num(raw['fov'], 60, 100, d.fov)),
    cameraShake: bool(raw['cameraShake'], d.cameraShake),
    volume,
    preset: pick(raw['preset'], GRAPHICS_PRESETS, d.preset),
    backend: pick(raw['backend'], RENDER_BACKENDS, d.backend),
    dynamicResolution: bool(raw['dynamicResolution'], d.dynamicResolution),
    fpsLimit: pick(raw['fpsLimit'], FPS_LIMITS, d.fpsLimit),
    language: 'vi',
    subtitles: bool(raw['subtitles'], d.subtitles),
    textScale: pick(raw['textScale'], TEXT_SCALES, d.textScale),
    reduceMotion: bool(raw['reduceMotion'], d.reduceMotion),
    buzzDirectionRing: bool(raw['buzzDirectionRing'], d.buzzDirectionRing),
    cinematics: pick(raw['cinematics'], CINEMATIC_SETTINGS, d.cinematics),
    hints: bool(raw['hints'], d.hints),
  };
}

export interface LoadResult {
  readonly data: SaveData;
  /** The stored data was damaged or unreadable and was replaced by defaults (tell the player). */
  readonly recovered: boolean;
  /** The stored data was from an older version and was migrated. */
  readonly migrated: boolean;
}

/**
 * Migrations: migrations[v] turns version v data into version v + 1. Add one entry whenever
 * SAVE_VERSION goes up. Version 1 is the first version, so there is none yet.
 */
export const MIGRATIONS: Readonly<Record<number, (old: Obj) => Obj>> = {};

/** Brings raw stored data up to SAVE_VERSION, or returns null when it cannot be read. */
export function migrate(raw: unknown): { data: Obj; migrated: boolean } | null {
  if (!isObj(raw)) return null;
  let v = raw['version'];
  if (typeof v !== 'number' || !Number.isInteger(v) || v < 1 || v > SAVE_VERSION) return null;
  let cur: Obj = raw;
  let migrated = false;
  while (v < SAVE_VERSION) {
    const step = MIGRATIONS[v];
    if (!step) return null;
    cur = step(cur);
    v++;
    cur['version'] = v;
    migrated = true;
  }
  return { data: cur, migrated };
}

/**
 * Turns whatever was stored (anything at all, or nothing) into valid save data. Missing or bad
 * fields get defaults; data that is not an object, or has an unknown version, is replaced
 * entirely and reported as recovered. Never throws.
 */
export function loadSave(raw: unknown): LoadResult {
  if (raw === undefined || raw === null)
    return { data: defaultSave(), recovered: false, migrated: false };
  const m = migrate(raw);
  if (!m) return { data: defaultSave(), recovered: true, migrated: false };
  const d = defaultSave();
  const o = m.data;
  const last = isObj(o['lastMatch']) ? o['lastMatch'] : {};
  const totals = isObj(o['totals']) ? o['totals'] : {};
  const scores: Record<string, number> = {};
  if (isObj(o['highScores']))
    for (const [k, v] of Object.entries(o['highScores']))
      if (
        /^(human|fly):(easy|normal|hard):\d+$/.test(k) &&
        typeof v === 'number' &&
        v >= 0 &&
        Number.isFinite(v)
      )
        scores[k] = Math.floor(v);
  // Saves from before the album have no field; an unknown prank is dropped.
  const album = isObj(o['pranks']) ? o['pranks'] : {};
  const pranks: SaveData['pranks'] = {};
  for (const id of PRANK_IDS) {
    const times = Math.floor(num(album[id], 0, 1e6, 0));
    if (times > 0) pranks[id] = times;
  }
  const hints = Array.isArray(o['seenHints'])
    ? o['seenHints'].filter(
        (h): h is string => typeof h === 'string' && HINT_IDS.some((i) => i === h),
      )
    : [];
  const cam = last['camera'];
  const count = (k: string): number => Math.floor(num(totals[k], 0, 1e9, 0));
  const data: SaveData = {
    version: SAVE_VERSION,
    settings: sanitizeSettings(o['settings']),
    lastMatch: {
      species: pick(last['species'], FLY_SPECIES, FLY_SPECIES[0]),
      role: pick(last['role'], ['human', 'fly'] as const, d.lastMatch.role),
      difficulty: isDifficulty(last['difficulty']) ? last['difficulty'] : d.lastMatch.difficulty,
      durationSeconds: pick(last['durationSeconds'], MATCH_DURATIONS, DEFAULT_MATCH_SECONDS),
      camera: cam === 'first' || cam === 'third' ? cam : null,
    },
    highScores: scores,
    totals: {
      matches: count('matches'),
      wins: count('wins'),
      hits: count('hits'),
      misses: count('misses'),
      nearMisses: count('nearMisses'),
      playSeconds: count('playSeconds'),
    },
    pranks,
    seenHints: [...new Set(hints)],
  };
  return { data, recovered: false, migrated: m.migrated };
}

export interface RecordedMatch {
  readonly role: 'human' | 'fly';
  readonly difficulty: Difficulty;
  readonly durationSeconds: number;
  readonly won: boolean;
  readonly score: number;
  readonly hits: number;
  readonly misses: number;
  readonly nearMisses: number;
  readonly playSeconds: number;
  /** Pranks the player finished in this match. */
  readonly pranks: readonly PrankId[];
}

/**
 * Adds a finished match to the save: high score (MVP-FLOW-06), totals, album. Returns new data and
 * whether the score is a new record ("Kỷ lục mới"); the old object is not changed.
 */
export function recordMatch(
  save: SaveData,
  m: RecordedMatch,
): { data: SaveData; newRecord: boolean } {
  const key = highScoreKey(m.role, m.difficulty, m.durationSeconds);
  const best = save.highScores[key] ?? 0;
  const newRecord = m.score > best;
  const pranks = { ...save.pranks };
  for (const id of m.pranks) pranks[id] = (pranks[id] ?? 0) + 1;
  return {
    newRecord,
    data: {
      ...save,
      highScores: newRecord ? { ...save.highScores, [key]: m.score } : save.highScores,
      totals: {
        matches: save.totals.matches + 1,
        wins: save.totals.wins + (m.won ? 1 : 0),
        hits: save.totals.hits + m.hits,
        misses: save.totals.misses + m.misses,
        nearMisses: save.totals.nearMisses + m.nearMisses,
        playSeconds: save.totals.playSeconds + m.playSeconds,
      },
      pranks,
    },
  };
}

/** A hint shows if hints are on and this one has not been seen. */
export function shouldShowHint(save: SaveData, id: HintId): boolean {
  return save.settings.hints && !save.seenHints.includes(id);
}

export function markHintSeen(save: SaveData, id: HintId): SaveData {
  return save.seenHints.includes(id) ? save : { ...save, seenHints: [...save.seenHints, id] };
}
