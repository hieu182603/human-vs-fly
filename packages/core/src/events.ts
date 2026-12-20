import type { HumanPosture } from './world.ts';
/** Sim events. Cinematics, audio, UI and AI emotion all react to these, never to raw state diffs. */
export type AgentId = number;

/**
 * Why a fly is stunned (MVP-FLY-06). soft: hit on a soft surface; air: hit with nothing behind it
 * (MVP-HIT-02); weak: pressed against a hard surface below the kill speed; thrown: thrown out of a
 * grab (M2); air-push: blown by a strong hand wave (M2).
 */
export const STUN_CAUSES = ['soft', 'air', 'weak', 'thrown', 'air-push'] as const;
export type StunCause = (typeof STUN_CAUSES)[number];

export type SimEvent =
  | {
      readonly type: 'HitConfirmed';
      readonly tick: number;
      readonly attacker: AgentId;
      readonly victim: AgentId;
      /** Which rule decided it: a part of the hand touched the fly, or the fly sat in a finger gap too narrow to escape. */
      readonly rule: 'pinned' | 'finger-gap' | 'clap' | 'squeeze';
    }
  | {
      readonly type: 'NearMiss';
      readonly tick: number;
      readonly fly: AgentId;
      readonly distanceM: number;
    }
  | {
      readonly type: 'EpicFail';
      readonly tick: number;
      readonly human: AgentId;
      readonly reason: 'self-slap' | 'hand-pain' | 'breakage';
    }
  | { readonly type: 'RageEntered'; readonly tick: number; readonly human: AgentId }
  | {
      readonly type: 'FlyLanded';
      readonly tick: number;
      readonly fly: AgentId;
      readonly surfaceId: string;
    }
  | { readonly type: 'FlyTookOff'; readonly tick: number; readonly fly: AgentId }
  | {
      readonly type: 'FlyStunned';
      readonly tick: number;
      readonly fly: AgentId;
      /**
       * soft: hit on a soft surface; air: hit with nothing behind it (MVP-HIT-02); weak: pressed
       * against a hard surface below the kill speed.
       */
      readonly cause: StunCause;
    }
  | {
      readonly type: 'FlyBuzzed';
      readonly tick: number;
      readonly fly: AgentId;
    }
  | {
      readonly type: 'FlyAte';
      readonly tick: number;
      readonly fly: AgentId;
      readonly foodId: string;
    }
  | {
      readonly type: 'HumanPosture';
      readonly tick: number;
      readonly human: AgentId;
      readonly posture: HumanPosture;
    }
  | {
      readonly type: 'SelfSlap';
      readonly tick: number;
      readonly human: AgentId;
      readonly hand: 'left' | 'right';
      readonly speed: number;
    }
  | {
      readonly type: 'HandPain';
      readonly tick: number;
      readonly human: AgentId;
      readonly hand: 'left' | 'right';
    }
  | {
      readonly type: 'Clap';
      readonly tick: number;
      readonly human: AgentId;
      readonly speed: number;
    }
  | {
      readonly type: 'FlyCaught';
      readonly tick: number;
      readonly fly: AgentId;
      readonly human: AgentId;
      readonly hand: 'left' | 'right';
    }
  | { readonly type: 'FlyEscaped'; readonly tick: number; readonly fly: AgentId }
  | { readonly type: 'FlyThrown'; readonly tick: number; readonly fly: AgentId }
  /** MVP-MAP-06: a prop broke (raised exactly once per prop). */
  | {
      readonly type: 'PropBroken';
      readonly tick: number;
      readonly prop: string;
      readonly damage: number;
    }
  /** MVP-HAND-09: a light was switched (or went out because its lamp broke: human -1). */
  | {
      readonly type: 'LightChanged';
      readonly tick: number;
      readonly light: 'ceiling' | 'nightlight';
      readonly on: boolean;
      readonly human: AgentId;
    }
  | { readonly type: 'MatchStarted'; readonly tick: number }
  | {
      readonly type: 'MatchEnded';
      readonly tick: number;
      readonly winner: 'human' | 'fly';
      /** kill: the fly died; timeout: the match clock ran out (MVP-MATCH-02). */
      readonly reason: 'kill' | 'timeout';
    }
  | {
      readonly type: 'HandImpact';
      readonly tick: number;
      readonly human: AgentId;
      readonly hand: 'left' | 'right';
      readonly surfaceId: string;
      /** Hand speed into the surface along its normal, m/s. */
      readonly speed: number;
    };

export type SimEventType = SimEvent['type'];

/** Events raised during one tick. Drained by the host after each tick. */
export class EventQueue {
  private items: SimEvent[] = [];

  push(event: SimEvent): void {
    this.items.push(event);
  }

  drain(): SimEvent[] {
    const out = this.items;
    this.items = [];
    return out;
  }

  get size(): number {
    return this.items.length;
  }
}
