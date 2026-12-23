import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

export interface WebpJob {
  readonly input: string;
  readonly output: string;
  /** Largest width in pixels. */
  readonly size: number;
  readonly quality: number;
}

/** Shrinks images to WebP with Blender, the image tool in the locked stack ($BLENDER is its path). */
export function writeWebp(jobs: readonly WebpJob[]): void {
  const dir = mkdtempSync(join(tmpdir(), 'hvf-webp-'));
  try {
    const list = join(dir, 'jobs.json');
    writeFileSync(
      list,
      JSON.stringify(
        jobs.map(({ input, output, size, quality }) => ({
          input: resolve(input),
          output: resolve(output),
          size,
          quality,
        })),
      ),
    );
    const script = resolve(import.meta.dirname, 'resize_textures.py');
    execFileSync(
      process.env['BLENDER'] ?? 'blender',
      ['-b', '--factory-startup', '--python-exit-code', '1', '--python', script, '--', list],
      { stdio: ['ignore', 'ignore', 'inherit'] },
    );
  } finally {
    rmSync(dir, { recursive: true });
  }
}
