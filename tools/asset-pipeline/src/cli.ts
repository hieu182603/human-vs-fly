import { optimizeFile } from './optimize.ts';

const [input, output] = process.argv.slice(2);
if (!input || !output) {
  console.error('Usage: node tools/asset-pipeline/src/cli.ts <input.glb> <output.glb>');
  process.exit(1);
}
await optimizeFile(input, output);
console.log(`Optimised ${input} -> ${output}`);
