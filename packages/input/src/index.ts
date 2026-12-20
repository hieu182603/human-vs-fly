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

export * from './bindings.ts';
export * from './commands.ts';
export * from './gestures.ts';
export * from './keyboard-mouse.ts';
export * from './gamepad.ts';
export * from './touch.ts';
