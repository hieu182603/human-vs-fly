import { humanPoint } from '@hvf/sim/shared';
import { interpolatePose, poseCounts, readPoseBody, v3, type StaticBox } from '@hvf/core';
import {
  ClipPlayer,
  KILL_CAM_RIG,
  NEAR_MISS_RIG,
  agentPosition,
  formatMillimetres,
  humanShotCamera,
  planShot,
  shotCamera,
  type Clip,
  type ShotCamera,
  type ShotPlan,
} from '@hvf/cinematic';
import { interpolateSnapshots } from '@hvf/render';

/** Seconds at the start of a cinematic during which a held key or click cannot skip it. */
export const SKIP_GRACE_SECONDS = 0.6;

export interface CinematicFrame {
  /** Real seconds since the clip started. */
  readonly elapsed: number;
  readonly agents: Float32Array;
  readonly pose: Float32Array;
  readonly camera: ShotCamera;
  readonly flush: number;
  /** Text to show over the shot (Near Miss distance), or null. */
  readonly overlay: string | null;
}

/**
 * Plays a clip from the worker on the main thread (MVP-CINE-01, 02). It only reads the clip's
 * own copy of the match, so playing never changes the live simulation. Any key, button or tap
 * skips it once the grace time has passed (so the click that caused the kill does not skip it).
 */
export class CinematicPlayback {
  private player: ClipPlayer | undefined;
  private plan: ShotPlan | undefined;
  private elapsed = 0;
  private agents = new Float32Array(0);
  private pose = new Float32Array(0);
  private readonly boxes: readonly StaticBox[];

  constructor(boxes: readonly StaticBox[]) {
    this.boxes = boxes;
  }

  get active(): boolean {
    return this.player !== undefined && !this.player.done;
  }

  get kind(): string | undefined {
    return this.player?.clip.kind;
  }

  start(clip: Clip): void {
    this.player = new ClipPlayer(clip);
    this.elapsed = 0;
    const at = clip.frames.find((f) => f.tick >= clip.eventTick) ?? clip.frames.at(-1);
    const fly =
      at && (clip.kind === 'kill-cam' || clip.kind === 'near-miss')
        ? agentPosition(at.agents, clip.subjectId)
        : undefined;
    this.plan = fly
      ? planShot(this.boxes, fly, clip.kind === 'near-miss' ? NEAR_MISS_RIG : KILL_CAM_RIG)
      : undefined;
  }

  /** Any input calls this; returns true if it ended the shot. */
  skip(): boolean {
    if (!this.player || this.player.done || this.elapsed < SKIP_GRACE_SECONDS) return false;
    this.player.skip();
    return true;
  }

  /** Ends the shot at once, with no grace (a new match started). */
  stop(): void {
    this.player?.skip();
  }

  /** Advances real time and returns what to draw, or null when nothing is playing. */
  frame(dtSeconds: number): CinematicFrame | null {
    const player = this.player;
    if (!player) return null;
    if (player.done) {
      this.player = undefined;
      return null;
    }
    this.elapsed += dtSeconds;
    player.advance(dtSeconds);
    const s = player.sample();
    if (this.agents.length !== s.next.agents.length)
      this.agents = new Float32Array(s.next.agents.length);
    if (this.pose.length !== s.next.pose.length) this.pose = new Float32Array(s.next.pose.length);
    interpolateSnapshots(s.prev.agents, s.next.agents, s.alpha, this.agents);
    interpolatePose(s.prev.pose, s.next.pose, s.alpha, this.pose);
    const { kind, subjectId } = player.clip;
    let camera: ShotCamera | undefined;
    if (kind === 'rage' || kind === 'epic-fail') {
      const at = agentPosition(this.agents, subjectId);
      if (at) {
        for (let i = 0; i < poseCounts(this.pose).bodies; i++) {
          const body = readPoseBody(this.pose, i);
          if (body.human !== subjectId) continue;
          const head = humanPoint([at.x, at.y, at.z], body, 'head');
          camera = humanShotCamera(kind, this.boxes, v3(...head), body, s.progress);
          break;
        }
      }
    } else if (this.plan) {
      camera = shotCamera(
        this.plan,
        this.boxes,
        { tick: s.next.tick, agents: this.agents, pose: this.pose },
        subjectId,
        s.progress,
      );
    }
    if (!camera) {
      this.player = undefined;
      return null;
    }
    const mm = player.clip.distanceMm;
    return {
      agents: this.agents,
      pose: this.pose,
      camera,
      elapsed: this.elapsed,
      flush: kind === 'rage' ? Math.min(1, s.progress * 3) : 0,
      overlay: player.clip.kind === 'near-miss' && mm !== undefined ? formatMillimetres(mm) : null,
    };
  }
}

/** Overlay element for the Near Miss distance, built in code so no HTML edit is needed. */
export function createCinematicOverlay(parent: HTMLElement): (text: string | null) => void {
  const el = document.createElement('div');
  el.id = 'cinematic-overlay';
  el.setAttribute('aria-live', 'polite');
  Object.assign(el.style, {
    position: 'fixed',
    left: '50%',
    bottom: '14%',
    transform: 'translateX(-50%)',
    padding: '0.4em 1em',
    font: '600 clamp(1.4rem, 4vw, 2.6rem) system-ui, sans-serif',
    color: '#fff',
    background: 'rgba(0,0,0,0.45)',
    borderRadius: '0.4em',
    pointerEvents: 'none',
    display: 'none',
    zIndex: '5',
  } satisfies Partial<CSSStyleDeclaration>);
  parent.append(el);
  return (text) => {
    el.style.display = text ? '' : 'none';
    if (text !== null && el.textContent !== text) el.textContent = text;
  };
}
