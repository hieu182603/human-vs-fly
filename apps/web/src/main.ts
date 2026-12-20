import { MAPS, GRAYBOX_ROOM } from '@hvf/maps';
import { snapshotLength } from '@hvf/core';
import {
  addMapDebugBoxes,
  backendFromQuery,
  createGameRenderer,
  interpolateSnapshots,
} from '@hvf/render';
import type { FromWorker, ToWorker } from '@hvf/sim';

/**
 * Boot: renderer on the main thread, simulation in a Web Worker (docs/architecture.md).
 * Phase 0 skeleton: shows the gray-box map and proves the worker ticks. No gameplay yet.
 */
async function boot(): Promise<void> {
  const canvas = document.querySelector<HTMLCanvasElement>('#game');
  const status = document.querySelector<HTMLDivElement>('#status');
  if (!canvas || !status) throw new Error('missing #game or #status');

  const map = MAPS['graybox'] ?? GRAYBOX_ROOM;
  const view = await createGameRenderer(canvas, backendFromQuery(location.search));
  addMapDebugBoxes(view.scene, map);
  const fit = (): void =>
    view.resize(canvas.clientWidth, canvas.clientHeight, Math.min(devicePixelRatio, 2));
  addEventListener('resize', fit);
  fit();
  document.body.dataset['backend'] = view.backend;

  const worker = new Worker(new URL('./worker/sim.worker.ts', import.meta.url), { type: 'module' });
  const send = (msg: ToWorker, transfer: Transferable[] = []): void =>
    worker.postMessage(msg, transfer);

  let prev: Float32Array | undefined;
  let next: Float32Array | undefined;
  let nextAt = 0;
  let lastHash = 0;
  const interpolated = new Float32Array(snapshotLength(2));

  worker.onmessage = (e: MessageEvent<FromWorker>) => {
    const msg = e.data;
    if (msg.type === 'snapshot') {
      prev = next;
      next = msg.data;
      nextAt = performance.now();
      lastHash = msg.stateHash;
      document.body.dataset['simTick'] = String(msg.tick);
    } else if (msg.type === 'error') {
      status.textContent = `Lỗi sim: ${msg.message}`;
      console.error(msg.message);
    }
  };
  worker.onerror = (e) => console.error('sim worker failed', e.message);

  send({
    type: 'start',
    seed: 1,
    mapId: map.id,
    agents: [
      { role: 'human', controller: 'ai', spawn: [0, 0, 1] },
      { role: 'fly', controller: 'ai', spawn: [0, 1.2, 0] },
    ],
  });

  const frame = (now: number): void => {
    if (prev && next && prev.length === interpolated.length) {
      interpolateSnapshots(prev, next, (now - nextAt) / (1000 / 120), interpolated);
    }
    view.render();
    const tick = next ? next[0] : 0;
    status.textContent = `${view.backend} · tick ${tick} · hash ${lastHash.toString(16).padStart(8, '0')}`;
    requestAnimationFrame(frame);
  };
  requestAnimationFrame(frame);
  document.body.dataset['ready'] = 'true';
}

boot().catch((err: unknown) => {
  const message = err instanceof Error ? err.message : String(err);
  const status = document.querySelector('#status');
  if (status) status.textContent = `Không khởi động được: ${message}`;
  console.error(err);
});
