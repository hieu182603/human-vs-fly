import { readFileSync, readdirSync, existsSync } from 'node:fs';
import { join, relative } from 'node:path';
import { checkStack, type Manifest, type Stack, type Workflow } from './check.ts';

const root = process.cwd();
const read = (p: string): string => readFileSync(join(root, p), 'utf8');

const manifestPaths = ['package.json'];
for (const group of ['apps', 'packages', 'tools']) {
  const dir = join(root, group);
  if (!existsSync(dir)) continue;
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const p = join(group, entry.name, 'package.json');
    if (entry.isDirectory() && existsSync(join(root, p))) manifestPaths.push(p);
  }
}
const manifests: Manifest[] = manifestPaths.map((p) => ({
  path: p,
  json: JSON.parse(read(p)) as Manifest['json'],
}));

const wfDir = join(root, '.github', 'workflows');
const workflows: Workflow[] = existsSync(wfDir)
  ? readdirSync(wfDir)
      .filter((f) => f.endsWith('.yml') || f.endsWith('.yaml'))
      .map((f) => ({
        path: relative(root, join(wfDir, f)),
        text: readFileSync(join(wfDir, f), 'utf8'),
      }))
  : [];

const errors = checkStack({
  stack: JSON.parse(read('tech-stack.json')) as Stack,
  manifests,
  workflows,
  nvmrc: read('.nvmrc'),
  techStackDoc: read('docs/TECH_STACK.md'),
});

if (errors.length > 0) {
  console.error(`Stack check failed (${errors.length}):`);
  for (const e of errors) console.error(`  - ${e}`);
  process.exit(1);
}
console.log(
  `Stack check passed: ${manifests.length} package.json files, ${workflows.length} workflows.`,
);
