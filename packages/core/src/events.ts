/** Sim events. Cinematics, audio, UI and AI emotion all react to these, never to raw state diffs. */
export type AgentId = number;

export type SimEvent =
  | {
      readonly type: 'HitConfirmed';
      readonly tick: number;
      readonly attacker: AgentId;
      readonly victim: AgentId;
      /** Which rule decided it: a part of the hand touched the fly, or the fly sat in a finger gap too narrow to escape. */
      readonly rule: 'pinned' | 'finger-gap';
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
      readonly cause: 'soft' | 'air' | 'weak';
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
