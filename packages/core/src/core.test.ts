import { describe, expect, it } from 'vitest';
import {
  CommandKind,
  FixedStepper,
  FlyFlag,
  HumanFlag,
  MAX_TICKS_PER_ADVANCE,
  SeededRng,
  createWorld,
  dcos,
  decodeCommand,
  dsin,
  encodeCommand,
  hashBytes,
  hashWorld,
} from './index.ts';

describe('FixedStepper', () => {
  it('turns real time into whole 120 Hz ticks and keeps the remainder', () => {
    const s = new FixedStepper();
    expect(s.advance(1000 / 120)).toBe(1);
    expect(s.advance(1000 / 240)).toBe(0);
    expect(s.alpha).toBeCloseTo(0.5, 9);
    expect(s.advance(1000 / 240)).toBe(1);
  });

  it('caps catch-up after a stall instead of fast-forwarding', () => {
    const s = new FixedStepper();
    expect(s.advance(5000)).toBe(MAX_TICKS_PER_ADVANCE);
    expect(s.alpha).toBe(0);
  });
});

describe('SeededRng', () => {
  it('gives the same sequence for the same seed and a different one for another seed', () => {
    const a = new SeededRng(42);
    const b = new SeededRng(42);
    const c = new SeededRng(43);
    const seqA = Array.from({ length: 50 }, () => a.nextU32());
    const seqB = Array.from({ length: 50 }, () => b.nextU32());
    const seqC = Array.from({ length: 50 }, () => c.nextU32());
    expect(seqA).toEqual(seqB);
    expect(seqA).not.toEqual(seqC);
  });

  it('restores from saved state', () => {
    const a = new SeededRng(7);
    a.nextU32();
    const saved = a.getState();
    const next = a.nextU32();
    const b = new SeededRng(999);
    b.setState(saved);
    expect(b.nextU32()).toBe(next);
  });
});

const ascii = (s: string): Uint8Array => Uint8Array.from(s, (ch) => ch.charCodeAt(0));

describe('hash', () => {
  it('matches the FNV-1a 32-bit reference vectors', () => {
    expect(hashBytes(new Uint8Array())).toBe(0x811c9dc5);
    expect(hashBytes(ascii('a'))).toBe(0xe40c292c);
    expect(hashBytes(ascii('foobar'))).toBe(0xbf9cf968);
  });

  it('changes when any agent coordinate changes', () => {
    const w = createWorld(1, [{ role: 'fly', controller: 'ai', spawn: [0, 1, 0] }]);
    const before = hashWorld(w);
    (w.agents[0]?.position as Float64Array)[1] = 1.000001;
    expect(hashWorld(w)).not.toBe(before);
  });
});

describe('deterministic math', () => {
  it('dsin and dcos stay within 1e-8 of the platform functions', () => {
    let maxErr = 0;
    for (let i = -20000; i <= 20000; i++) {
      const x = i * 0.0013;
      maxErr = Math.max(maxErr, Math.abs(dsin(x) - Math.sin(x)), Math.abs(dcos(x) - Math.cos(x)));
    }
    expect(maxErr).toBeLessThan(1e-8);
  });
});

describe('Command encoding', () => {
  it('round-trips a human command with 1 mm and 1/32767 precision', () => {
    const buf = encodeCommand({
      kind: CommandKind.Human,
      flags: HumanFlag.StrikeLeft | HumanFlag.Clap,
      leftTarget: [0.1234, -0.5, 0.75],
      rightTarget: [-0.2, 0.3, 0.9],
      leftPower: 0.8,
      leftStrikeSeq: 7,
      rightStrikeSeq: 32767,
      rightPower: 0,
    });
    expect(buf.byteLength).toBe(32);
    const cmd = decodeCommand(buf);
    if (cmd.kind !== CommandKind.Human) throw new Error('wrong kind');
    expect(cmd.flags).toBe(HumanFlag.StrikeLeft | HumanFlag.Clap);
    expect(cmd.leftTarget[0]).toBeCloseTo(0.123, 9);
    expect(cmd.leftPower).toBeCloseTo(0.8, 4);
    expect(cmd.leftStrikeSeq).toBe(7);
    expect(cmd.rightStrikeSeq).toBe(32767);
    // Quantization is idempotent: replay and network see exactly what the live game saw.
    expect(encodeCommand(cmd)).toEqual(buf);
  });

  it('clamps fly thrust to -1..1', () => {
    const cmd = decodeCommand(
      encodeCommand({
        kind: CommandKind.Fly,
        flags: FlyFlag.Boost,
        thrust: [5, -5, 0.5],
        look: [0, 0, 1],
        boost: 2,
      }),
    );
    if (cmd.kind !== CommandKind.Fly) throw new Error('wrong kind');
    expect(cmd.thrust[0]).toBe(1);
    expect(cmd.thrust[1]).toBe(-1);
    expect(cmd.boost).toBe(1);
  });
});
