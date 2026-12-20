import { existsSync } from 'node:fs';
import { INITIAL_DOWNLOAD_BUDGET_BYTES, measureDir, overBudget } from './measure.ts';

const dir = process.argv[2] ?? 'apps/web/dist';
if (!existsSync(dir)) {
  console.error(`Build output ${dir} not found. Run pnpm build first.`);
  process.exit(1);
}
const mb = (n: number): string => `${(n / 1024 / 1024).toFixed(2)} MB`;
const report = measureDir(dir);
for (const f of report.files.slice(0, 10))
  console.log(`  ${mb(f.raw).padStart(9)}  (gzip ${mb(f.gzip)})  ${f.path}`);
console.log(
  `Initial download: ${mb(report.totalRaw)} raw, ${mb(report.totalGzip)} gzip, budget ${mb(INITIAL_DOWNLOAD_BUDGET_BYTES)}.`,
);
if (overBudget(report)) {
  console.error('Bundle budget exceeded.');
  process.exit(1);
}
