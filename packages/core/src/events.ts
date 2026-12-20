/** Sim events. Cinematics, audio, UI and AI emotion all react to these, never to raw state diffs. */
export type AgentId = number;

export type SimEvent =
  | {
      readonly type: 'HitConfirmed';
      readonly tick: number;
      readonly attacker: AgentId;
      readonly victim: AgentId;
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
  | { readonly type: 'FlyTookOff'; readonly tick: number; readonly fly: AgentId };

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
