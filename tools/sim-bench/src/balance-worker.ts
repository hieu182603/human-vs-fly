import { parentPort, workerData } from 'node:worker_threads';
import { runBotMatch, type RunOptions } from './runner.ts';

const { start, count, workers, baseSeed, opts } = workerData as {
  start: number;
  count: number;
  workers: number;
  baseSeed: number;
  opts: RunOptions;
};

for (let i = start; i < count; i += workers) {
  parentPort?.postMessage(await runBotMatch((baseSeed + i) >>> 0, opts));
}
