import { FixedStepper, writeSnapshot } from '@hvf/core';
import type { CinematicSettingValue } from '@hvf/cinematic';
import { MAPS } from '@hvf/maps';
import {
  createMatch,
  planMatch,
  runScriptedMatch,
  type FromWorker,
  type Simulation,
  type ToWorker,
} from '@hvf/sim';
import {
  clipBuffers,
  type CinematicSettingMessage,
  type ClipMessage,
} from '../cinematic-messages.ts';
import { WorkerCinematics } from './cinematics-host.ts';

/**
 * Sim Web Worker: runs @hvf/sim at a fixed 120 Hz and posts a transferable snapshot after each
 * batch of ticks. The worker owns the clock; systems only see tick numbers.
 */
interface WorkerScope {
  postMessage(message: FromWorker | ClipMessage, transfer: Transferable[]): void;
  onmessage: ((e: MessageEvent<ToWorker | CinematicSettingMessage>) => void) | null;
}
const scope = self as unknown as WorkerScope;
const post = (msg: FromWorker | ClipMessage, transfer: Transferable[] = []): void =>
  scope.postMessage(msg, transfer);

/** The match owns one recorder and director for all cinematic types (MVP-CINE-05). */
let cinematics: WorkerCinematics | undefined;
let cinematicSetting: CinematicSettingValue = 'all';
// A user pause and the wait for a clip acknowledgement are independent.
let paused = false;

let sim: Simulation | undefined;
let timer: ReturnType<typeof setInterval> | undefined;
let generation = 0;
let stepper = new FixedStepper();
let last = 0;
let resultSent = false;

function resume(): void {
  if (timer || paused || !sim || !cinematics || cinematics.playing) return;
  last = performance.now();
  timer = setInterval(loop, 4);
}

function loop(): void {
  if (!sim || !cinematics || paused || cinematics.playing) return;
  const now = performance.now();
  const ticks = stepper.advance(now - last);
  last = now;
  if (ticks === 0) return;
  cinematics.advance(sim, ticks, (events) => post({ type: 'events', events }));
  if (cinematics.playing) stop();
  const hud = sim.hud();
  if (hud) post({ type: 'hud', hud });
  const summary = sim.summary();
  if (summary && !resultSent) {
    resultSent = true;
    post({ type: 'result', summary });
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
  if (msg.type === 'cinematic-setting') {
    cinematicSetting = msg.setting;
    cinematics?.setSetting(msg.setting);
    return;
  }
  switch (msg.type) {
    case 'start': {
      const map = MAPS[msg.mapId];
      if (!map) {
        post({ type: 'error', message: `unknown map ${msg.mapId}` });
        return;
      }
      stop();
      resultSent = false;
      paused = false;
      stepper = new FixedStepper();
      sim = undefined;
      cinematics = undefined;
      const mine = ++generation;
      const setup =
        msg.mode === 'match'
          ? (() => {
              const plan = planMatch(
                msg.seed,
                map,
                msg.playerRole,
                msg.durationSeconds,
                msg.difficulty,
                msg.species,
              );
              return {
                seed: msg.seed,
                map,
                agents: plan.agents,
                config: plan.config,
                ai: { difficulty: plan.config.difficulty ?? 'normal' },
              };
            })()
          : { seed: msg.seed, map, agents: msg.agents };
      createMatch({ ...setup, maxDynamicProps: msg.maxDynamicProps })
        .then((s) => {
          if (mine !== generation) return; // a newer start replaced this one
          sim = s;
          cinematics = new WorkerCinematics({
            matchSeconds: msg.mode === 'match' ? msg.durationSeconds : 300,
            setting: cinematicSetting,
            onClip: (clip) => post({ type: 'clip', seed: msg.seed, clip }, clipBuffers(clip)),
          });
          // Keep tick zero so even a first-tick hit has a before and an after frame.
          cinematics.afterTick(s, []);
          resume();
          post({ type: 'ready', simHz: 120, seed: msg.seed });
        })
        .catch((err: unknown) =>
          post({ type: 'error', message: err instanceof Error ? err.message : String(err) }),
        );
      break;
    }
    case 'command':
      if (!paused && !cinematics?.playing) sim?.setCommand(msg.agent, msg.command);
      break;
    case 'cinematicDone':
      if (sim && cinematics?.playing) {
        cinematics.finish(sim);
        resume();
      }
      break;
    case 'pause':
      paused = true;
      stop();
      break;
    case 'resume':
      paused = false;
      resume();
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
