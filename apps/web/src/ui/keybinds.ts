import {
  DEFAULT_FLY_KEYS,
  DEFAULT_HUMAN_KEYS,
  findDuplicateKeys,
  findReservedKeys,
  type Binding,
  type FlyBindings,
  type HumanBindings,
} from '@hvf/input';

/**
 * Rebinding (MVP-UI-04, MVP-CTRL-01). The save keeps only what the player changed, as
 * `"human.sitUp": "KeyX"`; this merges it over the defaults. Mouse buttons and chords stay as
 * they are: only single-key actions can be rebound.
 */
export type Role = 'human' | 'fly';

/** Actions a player may rebind: those whose default binding is plain keys. */
export function rebindable(role: Role): string[] {
  const table: Readonly<Record<string, Binding>> =
    role === 'human' ? DEFAULT_HUMAN_KEYS : DEFAULT_FLY_KEYS;
  return Object.entries(table)
    .filter(([, keys]) => keys.every((k) => !k.startsWith('Mouse') && !k.includes('+')))
    .map(([action]) => action);
}

const key = (role: Role, action: string): string => `${role}.${action}`;

export function mergeBindings(saved: Readonly<Record<string, string>>): {
  human: HumanBindings;
  fly: FlyBindings;
} {
  const human: Record<string, Binding> = { ...DEFAULT_HUMAN_KEYS };
  const fly: Record<string, Binding> = { ...DEFAULT_FLY_KEYS };
  for (const a of rebindable('human')) {
    const v = saved[key('human', a)];
    if (v) human[a] = [v];
  }
  for (const a of rebindable('fly')) {
    const v = saved[key('fly', a)];
    if (v) fly[a] = [v];
  }
  return { human: human as unknown as HumanBindings, fly: fly as unknown as FlyBindings };
}

/** Show the primary mapping as it appears on the keyboard. */
export function keyLabel(binding: Binding): string {
  return (binding[0] ?? '').replace(/^(Key|Digit)/, '').replace(/^Shift(Left|Right)$/, 'Shift');
}

export interface RebindResult {
  readonly bindings: Record<string, string>;
  /** Codes now bound to more than one action in the same role (the screen warns). */
  readonly duplicates: string[];
  /** Codes the browser keeps for itself (Ctrl, Alt, Meta, Tab): refused. */
  readonly refused: boolean;
}

/** Sets one binding; refuses reserved keys. Duplicates are allowed but reported. */
export function rebind(
  saved: Readonly<Record<string, string>>,
  role: Role,
  action: string,
  code: string,
): RebindResult {
  if (findReservedKeys({ a: [code] }).length > 0)
    return { bindings: { ...saved }, duplicates: [], refused: true };
  const bindings = { ...saved, [key(role, action)]: code };
  return { bindings, duplicates: duplicatesOf(bindings, role), refused: false };
}

export function duplicatesOf(saved: Readonly<Record<string, string>>, role: Role): string[] {
  const merged = mergeBindings(saved);
  return findDuplicateKeys(
    (role === 'human' ? merged.human : merged.fly) as Readonly<Record<string, Binding>>,
  );
}

export function resetBinding(
  saved: Readonly<Record<string, string>>,
  role: Role,
  action: string,
): Record<string, string> {
  const drop = key(role, action);
  return Object.fromEntries(Object.entries(saved).filter(([k]) => k !== drop));
}
