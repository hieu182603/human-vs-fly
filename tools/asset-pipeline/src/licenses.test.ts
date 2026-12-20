import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { checkLicenses, parseLicenseTable } from './licenses.ts';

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
