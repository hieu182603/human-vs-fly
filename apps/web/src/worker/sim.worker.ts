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
  postMessage(message: FromWorker, transfer: Transferable[]): void;
  onmessage: ((e: MessageEvent<ToWorker>) => void) | null;
}
const scope = self as unknown as WorkerScope;
const post = (msg: FromWorker, transfer: Transferable[] = []): void =>
  scope.postMessage(msg, transfer);

/** Replay recorder and clip cutter (MVP-TECH-02); reads the sim, never changes it. */
let cinematics: WorkerCinematics | undefined;
let cinematicSetting: CinematicSettingValue = 'all';
const postClip = (m: ClipMessage): void =>
  (scope as unknown as { postMessage(m: ClipMessage, t: Transferable[]): void }).postMessage(
    m,
    clipBuffers(m.clip),
  );

let sim: Simulation | undefined;
let timer: ReturnType<typeof setInterval> | undefined;
let generation = 0;
const stepper = new FixedStepper();
let last = 0;
let resultSent = false;

function loop(): void {
  if (!sim) return;
  const now = performance.now();
  const ticks = stepper.advance(now - last);
  last = now;
  if (ticks === 0) return;
  for (let i = 0; i < ticks; i++) {
    const events = sim.step();
    // Clips go out before the events of the same tick, so the page knows a cinematic is coming
    // before it hears the match ended.
    cinematics?.afterTick(sim, events);
    if (events.length > 0) post({ type: 'events', events });
  }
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
  const extra = msg as ToWorker | CinematicSettingMessage;
  if (extra.type === 'cinematic-setting') {
    cinematicSetting = extra.setting;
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
      createMatch(setup)
        .then((s) => {
          if (mine !== generation) return; // a newer start replaced this one
          sim = s;
          cinematics = new WorkerCinematics({
            matchSeconds: msg.mode === 'match' ? msg.durationSeconds : 300,
            setting: cinematicSetting,
            onClip: (clip) => postClip({ type: 'clip', clip }),
          });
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
    case 'cinematicDone':
      sim?.endCinematic();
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
