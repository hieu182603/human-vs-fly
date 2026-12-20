import {
  CINEMATIC_SETTINGS,
  FPS_LIMITS,
  GRAPHICS_PRESETS,
  RENDER_BACKENDS,
  TEXT_SCALES,
  VOLUME_BUSES,
  type Settings,
  type VolumeBus,
} from '@hvf/sim/rules';

/**
 * The settings screen as data (MVP-UI-04): which control edits which field. The DOM layer builds
 * the controls from this, and a test checks every item against the save rules, so what the screen
 * can set is always something the save accepts.
 */
export const SETTING_GROUPS = [
  'controls',
  'camera',
  'audio',
  'graphics',
  'language',
  'accessibility',
  'gameplay',
] as const;
export type SettingGroup = (typeof SETTING_GROUPS)[number];

export type SettingItem =
  | {
      readonly kind: 'range';
      readonly id: string;
      readonly group: SettingGroup;
      readonly min: number;
      readonly max: number;
      readonly step: number;
      readonly unit: '' | '%' | 'deg';
      readonly get: (s: Settings) => number;
      readonly set: (s: Settings, v: number) => Settings;
    }
  | {
      readonly kind: 'toggle';
      readonly id: string;
      readonly group: SettingGroup;
      readonly get: (s: Settings) => boolean;
      readonly set: (s: Settings, v: boolean) => Settings;
    }
  | {
      readonly kind: 'select';
      readonly id: string;
      readonly group: SettingGroup;
      readonly options: readonly (string | number)[];
      /** Changing it needs a page reload (the render backend). */
      readonly needsReload: boolean;
      readonly get: (s: Settings) => string | number;
      readonly set: (s: Settings, v: string | number) => Settings;
    };

type Num = { [K in keyof Settings]: Settings[K] extends number ? K : never }[keyof Settings];
type Flag = { [K in keyof Settings]: Settings[K] extends boolean ? K : never }[keyof Settings];

const range = (
  id: Num,
  group: SettingGroup,
  min: number,
  max: number,
  step: number,
  unit: '' | '%' | 'deg' = '',
): SettingItem => ({
  kind: 'range',
  id,
  group,
  min,
  max,
  step,
  unit,
  get: (s) => s[id],
  set: (s, v) => ({ ...s, [id]: v }),
});
const toggle = (id: Flag, group: SettingGroup): SettingItem => ({
  kind: 'toggle',
  id,
  group,
  get: (s) => s[id],
  set: (s, v) => ({ ...s, [id]: v }),
});
const select = <K extends keyof Settings>(
  id: K,
  group: SettingGroup,
  options: readonly Settings[K][] & readonly (string | number)[],
  needsReload = false,
): SettingItem => ({
  kind: 'select',
  id,
  group,
  options,
  needsReload,
  get: (s) => s[id] as unknown as string | number,
  set: (s, v) => ({ ...s, [id]: v }),
});
const volume = (bus: VolumeBus): SettingItem => ({
  kind: 'range',
  id: `volume.${bus}`,
  group: 'audio',
  min: 0,
  max: 100,
  step: 5,
  unit: '%',
  get: (s) => Math.round(s.volume[bus] * 100),
  set: (s, v) => ({ ...s, volume: { ...s.volume, [bus]: v / 100 } }),
});

export const SETTING_ITEMS: readonly SettingItem[] = [
  range('mouseSensitivity', 'controls', 0.2, 3, 0.1),
  range('stickSensitivity', 'controls', 0.2, 3, 0.1),
  toggle('invertY', 'controls'),
  toggle('flightAssist', 'controls'),
  toggle('touchAimAssist', 'controls'),
  toggle('toggleHold', 'controls'),
  select('cameraHuman', 'camera', ['first', 'third']),
  select('cameraFly', 'camera', ['first', 'third']),
  range('fov', 'camera', 60, 100, 1, 'deg'),
  toggle('cameraShake', 'camera'),
  ...VOLUME_BUSES.map(volume),
  select('preset', 'graphics', GRAPHICS_PRESETS),
  select('backend', 'graphics', RENDER_BACKENDS, true),
  toggle('dynamicResolution', 'graphics'),
  select('fpsLimit', 'graphics', FPS_LIMITS),
  toggle('subtitles', 'accessibility'),
  select('textScale', 'accessibility', TEXT_SCALES),
  toggle('reduceMotion', 'accessibility'),
  toggle('buzzDirectionRing', 'accessibility'),
  select('cinematics', 'gameplay', CINEMATIC_SETTINGS),
  toggle('hints', 'gameplay'),
];

/** The language group has no item until a second language exists (MVP-UI-04). */
export const LANGUAGES: readonly string[] = ['vi'];
export function languageChoiceVisible(): boolean {
  return LANGUAGES.length > 1;
}
