import { FixedStepper, writeSnapshot } from '@hvf/core';
import { MAPS } from '@hvf/maps';
import { createMatch, type FromWorker, type Simulation, type ToWorker } from '@hvf/sim';

/**
 * Sim Web Worker: runs @hvf/sim at a fixed 120 Hz and posts a transferable snapshot after each
 * batch of ticks. The worker owns the clock; systems only see tick numbers.
 */
interface WorkerScope {
  postMessage(message: FromWorker, transfer: Transferable[]): void;
  onmessage: ((e: MessageEvent<ToWorker>) => void) | null;
}
const scope = self as unknown as WorkerScope;
const post = (msg: FromWorker, transfer: Transferable[] = []): void =>
  scope.postMessage(msg, transfer);

let sim: Simulation | undefined;
let timer: ReturnType<typeof setInterval> | undefined;
const stepper = new FixedStepper();
let last = 0;

function loop(): void {
  if (!sim) return;
  const now = performance.now();
  const ticks = stepper.advance(now - last);
  last = now;
  if (ticks === 0) return;
  for (let i = 0; i < ticks; i++) {
    const events = sim.step();
    if (events.length > 0) post({ type: 'events', events });
  }
  const data = writeSnapshot(sim.world);
  post({ type: 'snapshot', tick: sim.world.tick, stateHash: sim.hash(), data }, [data.buffer]);
}

scope.onmessage = (e) => {
  const msg = e.data;
  switch (msg.type) {
    case 'start': {
      const map = MAPS[msg.mapId];
      if (!map) {
        post({ type: 'error', message: `unknown map ${msg.mapId}` });
        return;
      }
      createMatch({ seed: msg.seed, map, agents: msg.agents })
        .then((s) => {
          sim = s;
          last = performance.now();
          timer = setInterval(loop, 4);
          post({ type: 'ready', simHz: 120 });
        })
        .catch((err: unknown) =>
          post({ type: 'error', message: err instanceof Error ? err.message : String(err) }),
        );
      break;
    }
    case 'command':
      sim?.setCommand(msg.agent, msg.command);
      break;
    case 'pause':
      if (timer) clearInterval(timer);
      timer = undefined;
      break;
    case 'resume':
      if (!timer && sim) {
        last = performance.now();
        timer = setInterval(loop, 4);
      }
      break;
  }
};
