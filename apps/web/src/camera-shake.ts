/**
 * Camera shake for a self-slap (MVP-HAND-07): a short jolt of the human's view that the
 * cameraShake setting (and reduce motion) turns off. Main thread only; it never touches the sim.
 */
export const SHAKE_SECONDS = 0.35;
/** Largest offset in metres, at the moment of the slap. */
export const SHAKE_AMPLITUDE_M = 0.015;

export class CameraShake {
  private startMs = -Infinity;
  enabled = true;

  kick(nowMs: number): void {
    if (this.enabled) this.startMs = nowMs;
  }

  /** Offset to add to the camera position now; zero when idle or disabled. */
  offset(nowMs: number): [number, number, number] {
    const t = (nowMs - this.startMs) / 1000;
    if (!this.enabled || t < 0 || t >= SHAKE_SECONDS) return [0, 0, 0];
    const a = SHAKE_AMPLITUDE_M * (1 - t / SHAKE_SECONDS);
    return [a * Math.sin(t * 90), a * Math.sin(t * 70 + 1.3), a * 0.5 * Math.sin(t * 110 + 2.1)];
  }
}
