import { FixedStepper, writeSnapshot } from '@hvf/core';
import { MAPS } from '@hvf/maps';
import {
  createMatch,
  planMatch,
  runScriptedMatch,
  type FromWorker,
  type Simulation,
  type ToWorker,
} from '@hvf/sim';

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
let generation = 0;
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
  const pose = sim.writePose();
  post({ type: 'snapshot', tick: sim.world.tick, stateHash: sim.hash(), data, pose }, [
    data.buffer,
    pose.buffer,
  ]);
}

function stop(): void {
  if (timer) clearInterval(timer);
  timer = undefined;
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
      stop();
      sim = undefined;
      const mine = ++generation;
      const setup =
        msg.mode === 'match'
          ? (() => {
              const plan = planMatch(msg.seed, map, msg.playerRole, msg.durationSeconds);
              return { seed: msg.seed, map, agents: plan.agents, config: plan.config };
            })()
          : { seed: msg.seed, map, agents: msg.agents };
      createMatch(setup)
        .then((s) => {
          if (mine !== generation) return; // a newer start replaced this one
          sim = s;
          last = performance.now();
          timer = setInterval(loop, 4);
          post({ type: 'ready', simHz: 120, seed: msg.seed });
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
      stop();
      break;
    case 'resume':
      if (!timer && sim) {
        last = performance.now();
        timer = setInterval(loop, 4);
      }
      break;
    case 'selftest':
      runScriptedMatch(msg.seed, msg.ticks)
        .then((r) => post({ type: 'selftest', seed: msg.seed, ticks: r.ticks, hash: r.hash }))
        .catch((err: unknown) =>
          post({ type: 'error', message: err instanceof Error ? err.message : String(err) }),
        );
      break;
  }
};
