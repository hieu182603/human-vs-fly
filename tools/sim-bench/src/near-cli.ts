import { once } from 'node:events';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { isMainThread, parentPort, Worker } from 'node:worker_threads';
import { captureMatch, PER_CLASS, scoreReview, splitReview, type Candidate } from './near.ts';
import { reviewPage } from './near-review.ts';

const [mode, dir, labelsPath] = process.argv.slice(2);
const usage =
  'near-cli.ts generate DIR [--seed 1] [--workers 4] [--matches 500] | score DIR LABELS.json';

function numberFlag(name: string, fallback: number): number {
  const i = process.argv.indexOf('--' + name);
  if (i === -1) return fallback;
  const n = Number(process.argv[i + 1]);
  if (!Number.isSafeInteger(n) || n < 1) throw new Error(usage);
  return n;
}

async function generate(folder: string): Promise<void> {
  const key = join(folder, 'predictions.json');
  const html = join(folder, 'review.html');
  if (existsSync(key) || existsSync(html)) throw new Error('Choose a new output directory');
  const first = numberFlag('seed', 1);
  const limit = numberFlag('matches', 500);
  const width = Math.min(limit, numberFlag('workers', 4), 16);
  const pool = Array.from({ length: width }, () => new Worker(new URL(import.meta.url)));
  const selected: Candidate[] = [];
  let triggers = 0;
  let controls = 0;
  try {
    for (let i = 0; i < limit && selected.length < PER_CLASS * 2; i += width) {
      // Consume in seed order even when a later match finishes first.
      const results = await Promise.all(
        pool.slice(0, limit - i).map(async (worker, j) => {
          worker.postMessage({ seed: (first + i + j) >>> 0, needControls: controls < PER_CLASS });
          const [clips] = await once(worker, 'message');
          return clips as Candidate[];
        }),
      );
      for (const clip of results.flat()) {
        if (clip.predicted ? triggers >= PER_CLASS : controls >= PER_CLASS) continue;
        selected.push(clip);
        if (clip.predicted) triggers++;
        else controls++;
      }
      console.error(
        `${Math.min(i + width, limit)} matches, ${triggers} triggers, ${controls} controls`,
      );
    }
  } finally {
    await Promise.all(pool.map((w) => w.terminate()));
  }
  if (selected.length !== PER_CLASS * 2)
    throw new Error('Insufficient real clips. Increase --matches or use a different --seed.');
  const { clips, predictions } = splitReview(selected, first);
  mkdirSync(folder, { recursive: true });
  writeFileSync(key, JSON.stringify({ predictions }, null, 2), { flag: 'wx' });
  writeFileSync(html, reviewPage(clips), { flag: 'wx' });
  console.log(`Open ${html} offline. Only give the reviewer this HTML file.`);
}

if (!isMainThread) {
  parentPort?.on(
    'message',
    async ({ seed, needControls }: { seed: number; needControls: boolean }) => {
      const candidates = await captureMatch(seed);
      parentPort?.postMessage(candidates.filter((c) => needControls || c.predicted));
    },
  );
} else if (mode === 'generate' && dir) {
  await generate(dir);
} else if (mode === 'score' && dir && labelsPath) {
  const { predictions } = JSON.parse(readFileSync(join(dir, 'predictions.json'), 'utf8')) as {
    predictions: Record<string, boolean>;
  };
  const labels = JSON.parse(readFileSync(labelsPath, 'utf8')) as Record<string, boolean>;
  const result = scoreReview(predictions, labels);
  console.log(JSON.stringify(result, null, 2));
  if (!result.pass) process.exitCode = 1;
} else {
  throw new Error(usage);
}
