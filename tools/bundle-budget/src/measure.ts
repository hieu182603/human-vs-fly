import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { gzipSync } from 'node:zlib';

/** Initial download budget from TDD 3.10 (engine + bedroom, the MVP map). Maps loaded later have their own budget. */
export const INITIAL_DOWNLOAD_BUDGET_BYTES = 20 * 1024 * 1024;

export interface FileSize {
  readonly path: string;
  readonly raw: number;
  readonly gzip: number;
}

export interface BundleReport {
  readonly files: readonly FileSize[];
  readonly totalRaw: number;
  readonly totalGzip: number;
}

/** Files that are not downloaded by players at start (source maps, per-map packs under maps/). */
export function isInitialDownload(path: string): boolean {
  return !path.endsWith('.map') && !path.startsWith('maps/');
}

export function measureDir(dir: string): BundleReport {
  const files: FileSize[] = [];
  const walk = (d: string): void => {
    for (const name of readdirSync(d)) {
      const full = join(d, name);
      if (statSync(full).isDirectory()) walk(full);
      else {
        const rel = relative(dir, full).split('\\').join('/');
        if (!isInitialDownload(rel)) continue;
        const data = readFileSync(full);
        files.push({ path: rel, raw: data.length, gzip: gzipSync(data, { level: 9 }).length });
      }
    }
  };
  walk(dir);
  files.sort((a, b) => b.raw - a.raw);
  return {
    files,
    totalRaw: files.reduce((s, f) => s + f.raw, 0),
    totalGzip: files.reduce((s, f) => s + f.gzip, 0),
  };
}

/**
 * Budget is checked on the raw size, the worst case: static hosts such as itch.io do not always
 * compress (KTX2 and Meshopt data barely compress anyway). gzip is reported for information.
 */
export function overBudget(report: BundleReport, budget = INITIAL_DOWNLOAD_BUDGET_BYTES): boolean {
  return report.totalRaw > budget;
}
