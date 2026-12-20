import { describe, expect, it } from 'vitest';
import { DEFAULT_FLY_KEYS, DEFAULT_HUMAN_KEYS, findReservedKeys } from './index.ts';

describe('default bindings', () => {
  it('never use browser-reserved keys such as Ctrl', () => {
    expect(findReservedKeys(DEFAULT_HUMAN_KEYS)).toEqual([]);
    expect(findReservedKeys(DEFAULT_FLY_KEYS)).toEqual([]);
  });

  it('flags a reserved key when one is bound', () => {
    expect(findReservedKeys({ ...DEFAULT_FLY_KEYS, down: ['ControlLeft'] })).toEqual([
      'ControlLeft',
    ]);
  });

  it('bind every action to at least one input', () => {
    for (const b of [...Object.values(DEFAULT_HUMAN_KEYS), ...Object.values(DEFAULT_FLY_KEYS)]) {
      expect(b.length).toBeGreaterThan(0);
    }
  });
});
