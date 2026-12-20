import { mkdtempSync, mkdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { measureDir, overBudget } from './measure.ts';

describe('bundle budget', () => {
  it('counts initial files, skips source maps and per-map packs, and compares with the budget', () => {
    const dir = mkdtempSync(join(tmpdir(), 'hvf-bundle-'));
    mkdirSync(join(dir, 'assets'));
    mkdirSync(join(dir, 'maps'));
    writeFileSync(join(dir, 'index.html'), 'x'.repeat(1000));
    writeFileSync(join(dir, 'assets', 'app.js'), 'y'.repeat(3000));
    writeFileSync(join(dir, 'assets', 'app.js.map'), 'z'.repeat(50000));
    writeFileSync(join(dir, 'maps', 'bedroom.glb'), 'w'.repeat(50000));

    const r = measureDir(dir);
    expect(r.files.map((f) => f.path)).toEqual(['assets/app.js', 'index.html']);
    expect(r.totalRaw).toBe(4000);
    expect(r.totalGzip).toBeLessThan(r.totalRaw);
    expect(overBudget(r, 4000)).toBe(false);
    expect(overBudget(r, 3999)).toBe(true);
  });
});
