import type { StringKey } from '../l10n/index.ts';

/**
 * Control diagram for the Tutorial screen (MVP-FLOW-08), one table per input device. Rows are
 * [action text key, control text key]; the texts live in vi.json.
 */
export type Device = 'kbm' | 'pad' | 'touch';
export type HelpRow = readonly [action: StringKey, control: StringKey];

export const DEVICES: readonly Device[] = ['kbm', 'pad', 'touch'];

export const HUMAN_HELP: Readonly<Record<Device, readonly HelpRow[]>> = {
  kbm: [
    ['help.human.aim', 'help.human.aim.kbm'],
    ['help.human.strike', 'help.human.strike.kbm'],
    ['help.human.clap', 'help.human.clap.kbm'],
    ['help.human.grab', 'help.human.grab.kbm'],
    ['help.human.wave', 'help.human.wave.kbm'],
    ['help.human.move', 'help.human.move.kbm'],
    ['help.human.light', 'help.human.light.kbm'],
    ['help.common', 'help.common.kbm'],
  ],
  pad: [
    ['help.human.aim', 'help.human.aim.pad'],
    ['help.human.strike', 'help.human.strike.pad'],
    ['help.human.clap', 'help.human.clap.pad'],
    ['help.human.grab', 'help.human.grab.pad'],
    ['help.human.wave', 'help.human.wave.pad'],
    ['help.human.move', 'help.human.move.pad'],
    ['help.human.light', 'help.human.light.pad'],
    ['help.common', 'help.common.pad'],
  ],
  touch: [
    ['help.human.aim', 'help.human.aim.touch'],
    ['help.human.strike', 'help.human.strike.touch'],
    ['help.human.clap', 'help.human.clap.touch'],
    ['help.human.grab', 'help.human.grab.touch'],
    ['help.human.wave', 'help.human.wave.touch'],
    ['help.human.move', 'help.human.move.touch'],
    ['help.human.light', 'help.human.light.touch'],
    ['help.common', 'help.common.touch'],
  ],
};

export const FLY_HELP: Readonly<Record<Device, readonly HelpRow[]>> = {
  kbm: [
    ['help.fly.move', 'help.fly.move.kbm'],
    ['help.fly.vertical', 'help.fly.vertical.kbm'],
    ['help.fly.boost', 'help.fly.boost.kbm'],
    ['help.fly.land', 'help.fly.land.kbm'],
    ['help.fly.buzz', 'help.fly.buzz.kbm'],
    ['action.fly.skill', 'help.fly.skill.kbm'],
    ['help.common', 'help.common.kbm'],
  ],
  pad: [
    ['help.fly.move', 'help.fly.move.pad'],
    ['help.fly.vertical', 'help.fly.vertical.pad'],
    ['help.fly.boost', 'help.fly.boost.pad'],
    ['help.fly.land', 'help.fly.land.pad'],
    ['help.fly.buzz', 'help.fly.buzz.pad'],
    ['action.fly.skill', 'help.fly.skill.pad'],
    ['help.common', 'help.common.pad'],
  ],
  touch: [
    ['help.fly.move', 'help.fly.move.touch'],
    ['help.fly.vertical', 'help.fly.vertical.touch'],
    ['help.fly.boost', 'help.fly.boost.touch'],
    ['help.fly.land', 'help.fly.land.touch'],
    ['help.fly.buzz', 'help.fly.buzz.touch'],
    ['action.fly.skill', 'help.fly.skill.touch'],
    ['help.common', 'help.common.touch'],
  ],
};
