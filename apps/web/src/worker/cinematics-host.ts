import { snapshotLength, writeSnapshot, type SimEvent, type WorldState } from '@hvf/core';
import {
  CinematicDirector,
  ReplayRecorder,
  clipReadyTick,
  cutClip,
  kindOf,
  type CinematicSettingValue,
  type Clip,
} from '@hvf/cinematic';
import type { Simulation } from '@hvf/sim';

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
 * render frame into the replay ring. All four shots share this match's director and budget.
 * Only the simulation clock waits for the page. Cutting a clip never mutates the frame source.
 */
export class WorkerCinematics {
  private readonly recorder = new ReplayRecorder();
  private readonly director: CinematicDirector;
  private readonly pending: { event: SimEvent; readyTick: number }[] = [];
  private setting: CinematicSettingValue;
  private waiting = false;
  private agents = new Float32Array(0);
  private pose: Float32Array = new Float32Array(0);
  private readonly opts: CinematicsOptions;

  constructor(opts: CinematicsOptions) {
    this.opts = opts;
    this.setting = opts.setting;
    this.director = new CinematicDirector({
      matchSeconds: opts.matchSeconds,
      setting: opts.setting,
    });
  }

  get playing(): boolean {
    return this.waiting;
  }

  setSetting(setting: CinematicSettingValue): void {
    if (setting !== 'all') this.pending.length = 0;
    this.setting = setting;
    this.director.setSetting(setting);
  }

  /** Stop this batch at the clip boundary, even if the fixed stepper returned several ticks. */
  advance(sim: Simulation, ticks: number, onEvents: (events: readonly SimEvent[]) => void): void {
    for (let i = 0; i < ticks && !this.waiting; i++) {
      const events = sim.step();
      this.afterTick(sim, events);
      // When Rage is disabled, over budget or missing frames there will be no page response.
      if (!this.waiting && sim.match?.state.rage.phase === 'pending') sim.endCinematic();
      if (events.length) onEvents(events);
    }
  }

  finish(sim: Simulation): void {
    if (!this.waiting) return;
    this.waiting = false;
    if (sim.match?.state.rage.phase === 'pending') sim.endCinematic();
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

    // The killing blow takes precedence even if it also triggered Rage or a mishap.
    const kill = events.find((e) => e.type === 'HitConfirmed');
    if (kill || events.some((e) => e.type === 'MatchEnded')) {
      this.pending.length = 0;
      if (kill) this.play(kill);
      return;
    }
    // No post-roll can be recorded once the match is frozen for Rage.
    const rage = events.find((e) => e.type === 'RageEntered');
    if (rage) {
      this.play(rage);
      return;
    }
    if (this.setting !== 'all') return;
    // Spend budget only when the complete shot is available. A newer match, disabled
    // setting, or kill can discard post-roll requests before then.
    for (const event of events) {
      const kind = kindOf(event);
      if (kind === 'near-miss' || kind === 'epic-fail') {
        this.pending.push({ event, readyTick: clipReadyTick(kind, event.tick) });
      }
    }
    for (let i = 0; i < this.pending.length && !this.waiting;) {
      const item = this.pending[i];
      if (!item || item.readyTick > world.tick) {
        i++;
        continue;
      }
      this.pending.splice(i, 1);
      this.play(item.event);
    }
  }

  private play(event: SimEvent): void {
    if (this.recorder.size < 2) return;
    const request = this.director.onEvent(event);
    if (!request) return;
    const clip = cutClip(this.recorder, request);
    if (clip) {
      this.waiting = true;
      this.opts.onClip(clip);
    }
  }
}
