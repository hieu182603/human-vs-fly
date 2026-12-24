import type { HumanPosture, Role } from './world.ts';
import type { FlySpecies } from './skills.ts';
/** Sim events. Cinematics, audio, UI and AI emotion all react to these, never to raw state diffs. */
export type AgentId = number;

/**
 * Why a fly is stunned (MVP-FLY-06). soft: hit on a soft surface; air: hit with nothing behind it
 * (MVP-HIT-02); weak: pressed against a hard surface below the kill speed; thrown: thrown out of a
 * grab (M2); air-push: blown by a strong hand wave (M2).
 */
export const STUN_CAUSES = ['soft', 'air', 'weak', 'thrown', 'air-push'] as const;
export type StunCause = (typeof STUN_CAUSES)[number];

/** Acts that link a combo chain (MVP-MATCH-06), named from what happened. */
export const COMBO_ACTIONS = [
  'face',
  'hand',
  'near',
  'bait',
  'meal',
  'skill',
  'slap',
  'pain',
  'crash',
  'stun',
  'catch',
  'throw',
] as const;
export type ComboAction = (typeof COMBO_ACTIONS)[number];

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
      readonly type: 'FlySkillUsed';
      readonly tick: number;
      readonly fly: AgentId;
      readonly species: FlySpecies;
    }
  | { readonly type: 'FlyArmorBroken'; readonly tick: number; readonly fly: AgentId }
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
      /**
       * kill: the fly died; timeout: the match clock ran out; forfeit: the 45 s rage ended with
       * the fly alive and the human gave up; slept: the clock ran out but the fly never woke the
       * human, so the human wins (MVP-MATCH-02).
       */
      readonly reason: 'kill' | 'timeout' | 'forfeit' | 'slept';
    }
  /** A strike ended without touching a fly (MVP-MATCH-03 miss count, MVP-AIH-05 +4 Annoyance). */
  | {
      readonly type: 'StrikeMissed';
      readonly tick: number;
      readonly human: AgentId;
      readonly hand: 'left' | 'right';
    }
  /**
   * The human's Annoyance changed (MVP-AIH-05). delta is signed and already scaled by the
   * difficulty factor; total is the value after the change, 0..100. The match rules read it for
   * the fly's score and the HUD.
   */
  | {
      readonly type: 'AnnoyanceChanged';
      readonly tick: number;
      readonly human: AgentId;
      readonly delta: number;
      readonly total: number;
    }
  /** MVP-MATCH-05: the Rage cinematic is over and the 45 s rage clock starts. */
  | { readonly type: 'RageStarted'; readonly tick: number; readonly human: AgentId }
  /** MVP-MATCH-05: the rage clock ran out (exhausted) or the fly died during it (killed). */
  | {
      readonly type: 'RageEnded';
      readonly tick: number;
      readonly human: AgentId;
      readonly outcome: 'exhausted' | 'killed';
    }
  | {
      readonly type: 'HandImpact';
      readonly tick: number;
      readonly human: AgentId;
      readonly hand: 'left' | 'right';
      readonly surfaceId: string;
      /** Hand speed into the surface along its normal, m/s. */
      readonly speed: number;
    }
  /** MVP-MATCH-06: an act linked a role's combo chain. Raised after the AI ran; points only. */
  | {
      readonly type: 'ComboAct';
      readonly tick: number;
      readonly role: Role;
      readonly action: ComboAction;
      /** Multiplier after the act, 1..5. */
      readonly level: number;
      readonly points: number;
    }
  /** MVP-MATCH-06: a role finished one of its three pranks. */
  | {
      readonly type: 'PrankDone';
      readonly tick: number;
      readonly role: Role;
      readonly prank: string;
    };

export type SimEventType = SimEvent['type'];

/** Events raised during one tick. Drained by the host after each tick. */
export class EventQueue {
  private items: SimEvent[] = [];

  push(event: SimEvent): void {
    this.items.push(event);
  }

  /** Events raised so far this tick, without draining (rules that observe other systems). */
  peek(): readonly SimEvent[] {
    return this.items;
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
