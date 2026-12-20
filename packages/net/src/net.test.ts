import { describe, expect, it } from 'vitest';
import { LoopbackTransport, type CommandPacket } from './index.ts';

describe('LoopbackTransport', () => {
  it('delivers a copy of each command and snapshots to subscribers until closed', () => {
    const got: CommandPacket[] = [];
    const t = new LoopbackTransport((p) => got.push(p));
    const cmd = new Int16Array(16).fill(7);
    t.sendCommand({ tick: 1, agent: 0, command: cmd });
    cmd[0] = 0;
    expect(got[0]?.command[0]).toBe(7);

    const ticks: number[] = [];
    const off = t.onSnapshot((s) => ticks.push(s.tick));
    t.deliverSnapshot({ tick: 5, stateHash: 1, data: new Float32Array(2) });
    off();
    t.deliverSnapshot({ tick: 6, stateHash: 1, data: new Float32Array(2) });
    expect(ticks).toEqual([5]);

    t.close();
    expect(() => t.sendCommand({ tick: 2, agent: 0, command: cmd })).toThrow('transport closed');
  });
});
