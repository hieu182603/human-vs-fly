import { checkRelease } from './release.ts';

const dir = process.argv[2] ?? 'apps/web/dist';
const issues = checkRelease(dir);
for (const i of issues) console.error(`  [${i.rule}] ${i.message}`);
console.log(
  issues.length === 0
    ? `Release check ${dir}: static rules OK. The itch.io embed and phone play-through are still manual (docs/release-checklist.md).`
    : `Release check ${dir}: ${issues.length} problem(s).`,
);
process.exit(issues.length === 0 ? 0 : 1);
