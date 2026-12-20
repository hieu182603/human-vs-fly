import { readFileSync, readdirSync, statSync, existsSync } from 'node:fs';
import { join, relative, sep } from 'node:path';

/**
 * MVP-MAP-07: every asset in the repo has a row in assets/LICENSES.md with its source, license and
 * download date. The table columns are: Asset | Đường dẫn trong repo | Nguồn | License | Ngày tải | Ghi chú.
 */
export interface LicenseRow {
  readonly asset: string;
  readonly path: string;
  readonly source: string;
  readonly license: string;
  readonly date: string;
}

/** Reads the rows of the license table; placeholder rows such as "(chưa có)" are skipped. */
export function parseLicenseTable(markdown: string): LicenseRow[] {
  const rows: LicenseRow[] = [];
  for (const line of markdown.split('\n')) {
    const t = line.trim();
    if (!t.startsWith('|')) continue;
    const cells = t
      .slice(1, t.endsWith('|') ? -1 : undefined)
      .split('|')
      .map((c) => c.trim());
    if (cells.length < 5) continue;
    const [asset = '', path = '', source = '', license = '', date = ''] = cells;
    if (asset === 'Asset' || /^-+$/.test(asset.replace(/:/g, ''))) continue;
    if (asset.startsWith('(') && path === '') continue;
    rows.push({ asset, path: path.replace(/`/g, ''), source, license, date });
  }
  return rows;
}

/** Files that count as assets: everything under the given folders except docs and placeholders. */
export function listAssetFiles(root: string, folders: readonly string[]): string[] {
  const out: string[] = [];
  const walk = (dir: string): void => {
    for (const name of readdirSync(dir)) {
      const full = join(dir, name);
      if (statSync(full).isDirectory()) walk(full);
      else if (!/\.(md|gitkeep)$/i.test(name) && name !== '.gitkeep') {
        out.push(relative(root, full).split(sep).join('/'));
      }
    }
  };
  for (const f of folders) {
    const dir = join(root, f);
    if (existsSync(dir)) walk(dir);
  }
  return out.sort();
}

/** Returns problems; empty means every asset is licensed and every row points at a real file. */
export function checkLicenses(
  root: string,
  folders: readonly string[] = ['assets', 'apps/web/public'],
): string[] {
  const table = join(root, 'assets', 'LICENSES.md');
  if (!existsSync(table)) return ['assets/LICENSES.md is missing'];
  const rows = parseLicenseTable(readFileSync(table, 'utf8'));
  const problems: string[] = [];
  const byPath = new Map(rows.map((r) => [r.path, r]));
  for (const r of rows) {
    if (!r.path) problems.push(`row "${r.asset}": no path`);
    else if (!existsSync(join(root, r.path)))
      problems.push(`row "${r.asset}": ${r.path} does not exist`);
    if (!r.source) problems.push(`row "${r.asset}": no source`);
    if (!r.license) problems.push(`row "${r.asset}": no license`);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(r.date))
      problems.push(`row "${r.asset}": download date must be YYYY-MM-DD`);
  }
  for (const file of listAssetFiles(root, folders)) {
    if (!byPath.has(file)) problems.push(`${file}: no row in assets/LICENSES.md`);
  }
  return problems;
}
