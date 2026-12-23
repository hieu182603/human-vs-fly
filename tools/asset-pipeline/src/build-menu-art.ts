import { mkdirSync } from 'node:fs';
import { writeWebp } from './webp.ts';

/**
 * Builds the menu backgrounds the game ships from the full-size PNGs. Run from the repo root:
 *   BLENDER=<path to blender> node tools/asset-pipeline/src/build-menu-art.ts
 */
const SOURCE = 'assets/source/ui/concepts';
const OUT = 'apps/web/src/ui/art';
mkdirSync(OUT, { recursive: true });
writeWebp(
  [
    ['main-menu-hosting', 'cover'],
    ['moon/menu', 'menu'],
    ['moon/match', 'match'],
    ['moon/final', 'final'],
  ].map(([from, to]) => ({
    input: `${SOURCE}/${from}.png`,
    output: `${OUT}/${to}.webp`,
    size: 4096,
    quality: 88,
  })),
);
