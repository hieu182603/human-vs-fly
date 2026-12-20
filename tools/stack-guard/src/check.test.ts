import { describe, expect, it } from 'vitest';
import { checkStack, type StackInput } from './check.ts';

const base: StackInput = {
  stack: {
    runtime: { node: '26.15.1', pnpm: '12.30.1' },
    npm: {
      three: { version: '0.187.0', status: 'installed', allowedIn: ['@hvf/render'], use: '3D' },
    },
    githubActions: { 'actions/checkout': { tag: 'v7.0.1', sha: 'a'.repeat(40) } },
    layers: { '@hvf/core': [], '@hvf/render': ['@hvf/core'] },
  },
  manifests: [
    {
      path: 'packages/render/package.json',
      json: { name: '@hvf/render', dependencies: { three: '0.187.0', '@hvf/core': 'workspace:*' } },
    },
  ],
  workflows: [
    {
      path: '.github/workflows/ci.yml',
      text: `steps:\n  - uses: actions/checkout@${'a'.repeat(40)} # v7.0.1\n`,
    },
  ],
  nvmrc: '26.15.1\n',
  techStackDoc: 'three 0.187.0, actions/checkout',
};

describe('checkStack', () => {
  it('passes a manifest that only uses locked, pinned, allowed dependencies', () => {
    expect(checkStack(base)).toEqual([]);
  });

  it('rejects an unlisted package, a caret range and use outside allowedIn', () => {
    const errors = checkStack({
      ...base,
      manifests: [
        {
          path: 'a/package.json',
          json: { name: '@hvf/core', dependencies: { lodash: '4.17.21', three: '^0.187.0' } },
        },
      ],
    });
    expect(errors.some((e) => e.includes('lodash is not in the locked stack'))).toBe(true);
    expect(errors.some((e) => e.includes('must be pinned exactly to 0.187.0'))).toBe(true);
    expect(errors.some((e) => e.includes('three is only allowed in @hvf/render'))).toBe(true);
  });

  it('rejects an internal import edge the layer rules do not allow', () => {
    const errors = checkStack({
      ...base,
      manifests: [
        {
          path: 'c/package.json',
          json: { name: '@hvf/core', dependencies: { '@hvf/render': 'workspace:*' } },
        },
      ],
    });
    expect(errors).toContain(
      'c/package.json: @hvf/core may not depend on @hvf/render (layer rule)',
    );
  });

  it('rejects an action pinned to a tag instead of the locked SHA, and an unknown action', () => {
    const errors = checkStack({
      ...base,
      workflows: [
        { path: 'w.yml', text: '- uses: actions/checkout@v7\n- uses: evil/action@main\n' },
      ],
    });
    expect(errors.some((e) => e.includes('actions/checkout must be pinned'))).toBe(true);
    expect(errors).toContain('w.yml: action evil/action is not in the locked stack');
  });

  it('rejects a Node version that differs from the lock', () => {
    expect(checkStack({ ...base, nvmrc: '22.0.0' })).toContain(
      '.nvmrc is 22.0.0, locked Node is 26.15.1',
    );
  });
});
