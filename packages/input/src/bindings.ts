/** Rebindable keyboard and mouse bindings (MVP-CTRL-01). */
export type HumanAction =
  | 'forward'
  | 'back'
  | 'left'
  | 'right'
  | 'strikeLeft'
  | 'strikeRight'
  | 'clap'
  | 'grab'
  | 'wave'
  | 'sitUp'
  | 'crouch'
  | 'light'
  | 'camera'
  | 'pause';

export type FlyAction =
  | 'forward'
  | 'back'
  | 'left'
  | 'right'
  | 'up'
  | 'down'
  | 'boost'
  | 'land'
  | 'buzz'
  | 'skill'
  | 'camera'
  | 'pause';

/** One binding uses KeyboardEvent.code values, plus the pseudo codes Mouse0/Mouse2 and '+' combos. */
export type Binding = readonly string[];
export type HumanBindings = Readonly<Record<HumanAction, Binding>>;
export type FlyBindings = Readonly<Record<FlyAction, Binding>>;

/**
 * Default keyboard and mouse bindings (spec MVP-CTRL-01, GDD 2.2). Down uses C, never Ctrl
 * (Ctrl+W closes the tab). The hands follow the mouse; the wheel pushes the aim near or far.
 */
export const DEFAULT_HUMAN_KEYS: HumanBindings = {
  forward: ['KeyW'],
  back: ['KeyS'],
  left: ['KeyA'],
  right: ['KeyD'],
  strikeLeft: ['Mouse0'],
  strikeRight: ['Mouse2'],
  clap: ['Mouse0+Mouse2'],
  grab: ['ShiftLeft+Mouse0', 'ShiftLeft+Mouse2'],
  wave: ['KeyQ'],
  sitUp: ['Space'],
  crouch: ['KeyC'],
  light: ['KeyE'],
  camera: ['KeyV'],
  pause: ['Escape'],
};

export const DEFAULT_FLY_KEYS: FlyBindings = {
  forward: ['KeyW'],
  back: ['KeyS'],
  left: ['KeyA'],
  right: ['KeyD'],
  up: ['Space'],
  down: ['KeyC'],
  boost: ['ShiftLeft', 'ShiftRight'],
  land: ['KeyE'],
  buzz: ['KeyF'],
  skill: ['KeyQ'],
  camera: ['KeyV'],
  pause: ['Escape'],
};

/** Keys bound to more than one action in one binding map (the settings screen warns, MVP-UI). */
export function findDuplicateKeys(bindings: Readonly<Record<string, Binding>>): string[] {
  const seen = new Map<string, string>();
  const dup = new Set<string>();
  for (const [action, keys] of Object.entries(bindings)) {
    for (const k of keys) {
      const other = seen.get(k);
      if (other !== undefined && other !== action) dup.add(k);
      seen.set(k, action);
    }
  }
  return [...dup];
}

const BROWSER_RESERVED = [
  'ControlLeft',
  'ControlRight',
  'MetaLeft',
  'MetaRight',
  'AltLeft',
  'AltRight',
  'Tab',
];

/** Returns key codes in a binding map that browsers reserve for shortcuts. */
export function findReservedKeys(bindings: Readonly<Record<string, Binding>>): string[] {
  const used = Object.values(bindings).flatMap((b) => b.flatMap((k) => k.split('+')));
  return [...new Set(used.filter((k) => BROWSER_RESERVED.includes(k)))];
}
