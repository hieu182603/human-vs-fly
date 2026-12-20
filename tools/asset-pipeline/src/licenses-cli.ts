import { checkLicenses, checkShippedBudgets } from './licenses.ts';

const problems = [...checkLicenses(process.cwd()), ...checkShippedBudgets(process.cwd())];
if (problems.length > 0) {
  console.error('Asset check failed (MVP-MAP-07):');
  for (const p of problems) console.error(`  - ${p}`);
  process.exit(1);
}
console.log(
  'Asset check passed: every asset has a license row and shipped files fit their size limits.',
);
