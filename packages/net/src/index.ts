/**
 * Multiplayer layer (Phase 5). Plan (TDD 3.9): authoritative server on Node running the same
 * @hvf/sim, clients send Commands, server sends snapshots, client-side prediction for the own
 * agent, lag compensation by rewinding with @hvf/replay. Colyseus is locked for this phase but not
 * installed yet. Until then only the transport contract and a loopback exist, so the game code can
 * already be written against an interface.
 */
export interface CommandPacket {
  readonly tick: number;
  readonly agent: number;
  readonly command: Int16Array;
}

export interface SnapshotPacket {
  readonly tick: number;
  readonly stateHash: number;
  readonly data: Float32Array;
}

export interface NetTransport {
  sendCommand(packet: CommandPacket): void;
  onSnapshot(handler: (packet: SnapshotPacket) => void): () => void;
  close(): void;
}

/** In-process transport for singleplayer and tests: commands go straight to a local handler. */
export class LoopbackTransport implements NetTransport {
  private readonly snapshotHandlers = new Set<(p: SnapshotPacket) => void>();
  private closed = false;

  private readonly onCommand: (packet: CommandPacket) => void;

  constructor(onCommand: (packet: CommandPacket) => void) {
    this.onCommand = onCommand;
  }

  sendCommand(packet: CommandPacket): void {
    if (this.closed) throw new Error('transport closed');
    this.onCommand({ ...packet, command: packet.command.slice() });
  }

  /** Called by the local host to deliver a snapshot to listeners. */
  deliverSnapshot(packet: SnapshotPacket): void {
    if (this.closed) return;
    for (const h of this.snapshotHandlers) h(packet);
  }

  onSnapshot(handler: (packet: SnapshotPacket) => void): () => void {
    this.snapshotHandlers.add(handler);
    return () => this.snapshotHandlers.delete(handler);
  }

  close(): void {
    this.closed = true;
    this.snapshotHandlers.clear();
  }
}
