/**
 * FNV-1a 32-bit hash over raw bytes. Used to compare world state across runs, machines,
 * browsers and the server (determinism tests, replay checks, multiplayer desync detection).
 */
const FNV_OFFSET = 0x811c9dc5;
const FNV_PRIME = 0x01000193;

export class StateHasher {
  private h = FNV_OFFSET;
  private readonly scratch = new DataView(new ArrayBuffer(8));

  bytes(data: Uint8Array): this {
    let h = this.h;
    for (let i = 0; i < data.length; i++) {
      h ^= data[i] as number;
      h = Math.imul(h, FNV_PRIME);
    }
    this.h = h;
    return this;
  }

  /** Hashes the exact IEEE 754 bits of a float64, so -0 and 0 differ and NaN payloads count. */
  f64(value: number): this {
    this.scratch.setFloat64(0, value, true);
    return this.bytes(new Uint8Array(this.scratch.buffer, 0, 8));
  }

  u32(value: number): this {
    this.scratch.setUint32(0, value >>> 0, true);
    return this.bytes(new Uint8Array(this.scratch.buffer, 0, 4));
  }

  /** Hashes UTF-16 code units (no TextEncoder: core runs with the plain ES lib, no DOM). */
  string(value: string): this {
    for (let i = 0; i < value.length; i++) {
      const c = value.charCodeAt(i);
      this.bytes(Uint8Array.of(c & 0xff, c >>> 8));
    }
    return this;
  }

  digest(): number {
    return this.h >>> 0;
  }
}

export function hashBytes(data: Uint8Array): number {
  return new StateHasher().bytes(data).digest();
}
