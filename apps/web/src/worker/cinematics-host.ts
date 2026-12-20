import { snapshotLength, writeSnapshot, type SimEvent, type WorldState } from '@hvf/core';
import {
  CinematicDirector,
  ReplayRecorder,
  cutClip,
  type CinematicSettingValue,
  type Clip,
  type ClipRequest,
} from '@hvf/cinematic';

/** What the host needs from the Simulation (and nothing more, so it cannot change the match). */
export interface CinematicsSource {
  readonly world: WorldState;
  writePose(out?: Float32Array): Float32Array;
}

export interface CinematicsOptions {
  readonly matchSeconds: number;
  readonly setting: CinematicSettingValue;
  /** Called with a cut clip, ready to post to the main thread. */
  readonly onClip: (clip: Clip) => void;
}

/**
 * Lives in the sim worker beside the Simulation (MVP-TECH-02). After every tick it copies the
 * render frame into the replay ring, asks the director about the tick's events, and cuts a clip
 * when a request's window is complete. It only READS the simulation, so the match hash is the
 * same with or without it. Rage and Epic Fail cinematics are the host's business (M6).
 */
export class WorkerCinematics {
  private readonly recorder = new ReplayRecorder();
  private readonly director: CinematicDirector;
  private readonly pending: ClipRequest[] = [];
  private agents = new Float32Array(0);
  private pose: Float32Array = new Float32Array(0);
  private readonly opts: CinematicsOptions;

  constructor(opts: CinematicsOptions) {
    this.opts = opts;
    this.director = new CinematicDirector({
      matchSeconds: opts.matchSeconds,
      setting: opts.setting,
    });
  }

  get recorded(): number {
    return this.recorder.size;
  }

  /** Call once after each Simulation.step() with the events that step raised. */
  afterTick(sim: CinematicsSource, events: readonly SimEvent[]): void {
    const world = sim.world;
    const need = snapshotLength(world.agents.length);
    if (this.agents.length !== need) this.agents = new Float32Array(need);
    writeSnapshot(world, this.agents);
    const pose = sim.writePose(this.pose.length > 0 ? this.pose : undefined);
    this.pose = pose;
    this.recorder.record(world.tick, this.agents, pose);

    for (const e of events) {
      const request = this.director.onEvent(e);
      if (request) this.pending.push(request);
    }
    for (let i = 0; i < this.pending.length;) {
      const req = this.pending[i] as ClipRequest;
      if (world.tick < req.readyTick) {
        i++;
        continue;
      }
      this.pending.splice(i, 1);
      const clip = cutClip(this.recorder, req);
      if (clip) this.opts.onClip(clip);
    }
  }
}
