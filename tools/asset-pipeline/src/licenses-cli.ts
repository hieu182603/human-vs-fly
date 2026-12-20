import { checkLicenses } from './licenses.ts';

const problems = checkLicenses(process.cwd());
if (problems.length > 0) {
  console.error('Asset license check failed (MVP-MAP-07):');
  for (const p of problems) console.error(`  - ${p}`);
  process.exit(1);
}
console.log('Asset license check passed: every asset has a row in assets/LICENSES.md.');
