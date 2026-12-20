import type { Command } from '@hvf/core';

/**
 * Device adapters turn raw input into the same Command an AI produces (docs/adr/0003).
 * Devices: Pointer Lock mouse + keyboard, Gamepad API, Pointer Events touch (phone).
 */
export interface InputSource {
  readonly id: string;
  /** Called once per animation frame; returns the Command for the locally controlled agent. */
  sample(): Command;
  dispose(): void;
}

export type HumanAction =
  | 'moveHands'
  | 'strikeLeft'
  | 'strikeRight'
  | 'clap'
  | 'grab'
  | 'wave'
  | 'walk'
  | 'crouch'
  | 'toggleCamera';
export type FlyAction =
  'thrust' | 'up' | 'down' | 'boost' | 'landOrTakeOff' | 'buzz' | 'toggleCamera';

/** One binding uses KeyboardEvent.code values, plus the pseudo codes Mouse0/Mouse2/Wheel/MouseMove. */
export type Binding = readonly string[];

/** Default keyboard and mouse bindings from GDD 2.2. Crouch/down uses C, never Ctrl (Ctrl+W closes the tab). */
export const DEFAULT_HUMAN_KEYS: Readonly<Record<HumanAction, Binding>> = {
  moveHands: ['MouseMove', 'Wheel'],
  strikeLeft: ['Mouse0'],
  strikeRight: ['Mouse2'],
  clap: ['Mouse0+Mouse2'],
  grab: ['ShiftLeft+Mouse0', 'ShiftLeft+Mouse2'],
  wave: ['KeyQ'],
  walk: ['KeyW', 'KeyA', 'KeyS', 'KeyD'],
  crouch: ['KeyC'],
  toggleCamera: ['KeyV'],
};

export const DEFAULT_FLY_KEYS: Readonly<Record<FlyAction, Binding>> = {
  thrust: ['KeyW', 'KeyA', 'KeyS', 'KeyD', 'MouseMove'],
  up: ['Space'],
  down: ['KeyC'],
  boost: ['ShiftLeft'],
  landOrTakeOff: ['KeyE'],
  buzz: ['KeyF'],
  toggleCamera: ['KeyV'],
};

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

export * from './commands.ts';
export * from './keyboard-mouse.ts';
