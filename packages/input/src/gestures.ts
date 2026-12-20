import { chargePower, type StrikeButton } from './commands.ts';

/** MVP-HAND-03: the second button down within this many ms of the first makes a clap. */
export const CLAP_WINDOW_MS = 150;

type Use = 'strike' | 'clap' | 'grab';

/**
 * The two hand buttons (left and right mouse) as gestures: a release is a strike, both pressed
 * together are a clap, a press with Shift held is a grab (MVP-CTRL-01). Pure: time comes in from
 * outside, so it is tested in Node.
 */
export class HandButtons {
  private readonly down = [0, 0];
  private readonly use: [Use, Use] = ['strike', 'strike'];
  private readonly seq = [0, 0];
  private readonly lastPower = [0, 0];
  /** Counts claps; the hands clap when it changes. */
  clapSeq = 0;

  press(i: 0 | 1, now: number, grab = false): void {
    if (this.down[i] !== 0) return;
    this.down[i] = now > 0 ? now : 1e-6;
    const o = (1 - i) as 0 | 1;
    const other = this.down[o] as number;
    if (grab) {
      this.use[i] = 'grab';
    } else if (other !== 0 && this.use[o] === 'strike' && now - other <= CLAP_WINDOW_MS) {
      this.use[i] = 'clap';
      this.use[o] = 'clap';
      this.clapSeq = (this.clapSeq + 1) & 0x7fff;
    } else {
      this.use[i] = 'strike';
    }
  }

  release(i: 0 | 1, now: number): void {
    const d = this.down[i] as number;
    if (d === 0) return;
    if (this.use[i] === 'strike') {
      this.lastPower[i] = chargePower(now - d);
      this.seq[i] = ((this.seq[i] as number) + 1) & 0x7fff;
    }
    this.down[i] = 0;
    this.use[i] = 'strike';
  }

  /** All buttons up without striking (window lost focus). */
  clear(): void {
    this.down[0] = 0;
    this.down[1] = 0;
    this.use[0] = 'strike';
    this.use[1] = 'strike';
  }

  /** The button as a strike button; held only while it is charging a strike. */
  button(i: 0 | 1, now: number): StrikeButton {
    const d = this.down[i] as number;
    const charging = d !== 0 && this.use[i] === 'strike';
    return {
      heldMs: charging ? Math.max(1, now - d) : 0,
      seq: this.seq[i] as number,
      lastPower: this.lastPower[i] as number,
    };
  }

  /** The button is held as a grab. */
  grabbing(i: 0 | 1): boolean {
    return this.down[i] !== 0 && this.use[i] === 'grab';
  }
}
