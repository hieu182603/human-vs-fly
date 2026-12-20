import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { checkLicenses, checkShippedBudgets, parseLicenseTable } from './licenses.ts';

const HEADER = `| Asset | Đường dẫn trong repo | Nguồn | License | Ngày tải | Ghi chú |
| ----- | -------------------- | ----- | ------- | -------- | ------- |
`;

function repo(rows: string, files: string[]): string {
  const root = mkdtempSync(join(tmpdir(), 'hvf-lic-'));
  mkdirSync(join(root, 'assets'), { recursive: true });
  writeFileSync(join(root, 'assets', 'LICENSES.md'), `# License asset\n\n${HEADER}${rows}`);
  for (const f of files) {
    mkdirSync(join(root, f, '..'), { recursive: true });
    writeFileSync(join(root, f), 'x');
  }
  return root;
}

describe('MVP-MAP-07 asset license check', () => {
  it('passes the repo as it is now', () => {
    expect(checkLicenses(join(import.meta.dirname, '../../..'))).toEqual([]);
  });

  it('skips the "(chưa có)" placeholder row', () => {
    expect(parseLicenseTable(`${HEADER}| (chưa có) |  |  |  |  |  |\n`)).toEqual([]);
  });

  it('fails an asset with no row and a row with no date or no file', () => {
    const root = repo(
      '| Gỗ sồi | assets/textures/oak.ktx2 | Poly Haven | CC0 |  |  |\n| Ghost | assets/ghost.glb | x | CC0 | 2026-12-20 |  |\n',
      ['assets/textures/oak.ktx2', 'apps/web/public/maps/bedroom/bed.glb'],
    );
    const problems = checkLicenses(root);
    expect(problems).toContain('row "Gỗ sồi": download date must be YYYY-MM-DD');
    expect(problems).toContain('row "Ghost": assets/ghost.glb does not exist');
    expect(problems).toContain(
      'apps/web/public/maps/bedroom/bed.glb: no row in assets/LICENSES.md',
    );
  });

  it('passes when every asset has a complete row', () => {
    const root = repo('| Gỗ sồi | assets/textures/oak.ktx2 | Poly Haven | CC0 | 2026-12-20 | |\n', [
      'assets/textures/oak.ktx2',
    ]);
    expect(checkLicenses(root)).toEqual([]);
  });
});

describe('MVP-MAP-07 shipped file sizes', () => {
  it('flags a shipped file over its limit and ignores raw source files in assets/', () => {
    const root = repo('', []);
    const big = (rel: string, bytes: number): void => {
      mkdirSync(join(root, rel, '..'), { recursive: true });
      writeFileSync(join(root, rel), Buffer.alloc(bytes));
    };
    big('apps/web/public/music/menu.mp3', 3 * 1024 * 1024);
    big('apps/web/public/music/ok.mp3', 1024 * 1024);
    big('apps/web/public/models/fly.glb', 9 * 1024 * 1024);
    big('assets/raw/huge.glb', 70 * 1024 * 1024);
    expect(checkShippedBudgets(root)).toEqual([
      'apps/web/public/models/fly.glb: 9.0 MB is over the 8 MB limit for this file type',
      'apps/web/public/music/menu.mp3: 3.0 MB is over the 2 MB limit for this file type',
    ]);
  });
});
