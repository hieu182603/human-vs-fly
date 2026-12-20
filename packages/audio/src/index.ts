/**
 * Web Audio (TDD 1.1): HRTF panning for the 3D buzz, Doppler computed from velocity in the sim,
 * hit sounds by surface material. Browsers only allow an AudioContext after a user gesture, so the
 * engine starts on unlock().
 */
export const AUDIO_BUSES = ['master', 'buzz', 'sfx', 'voice', 'ui'] as const;
export type AudioBus = (typeof AUDIO_BUSES)[number];

export function dbToGain(db: number): number {
  return 10 ** (db / 20);
}

export class AudioEngine {
  private ctx: AudioContext | undefined;
  private readonly buses = new Map<AudioBus, GainNode>();

  get started(): boolean {
    return this.ctx !== undefined;
  }

  /** Call from a click or key handler. */
  async unlock(): Promise<void> {
    if (!this.ctx) {
      const ctx = new AudioContext({ latencyHint: 'interactive' });
      const master = ctx.createGain();
      master.connect(ctx.destination);
      this.buses.set('master', master);
      for (const bus of AUDIO_BUSES) {
        if (bus === 'master') continue;
        const g = ctx.createGain();
        g.connect(master);
        this.buses.set(bus, g);
      }
      this.ctx = ctx;
    }
    await this.ctx.resume();
  }

  setBusVolumeDb(bus: AudioBus, db: number): void {
    const node = this.buses.get(bus);
    if (node) node.gain.value = dbToGain(db);
  }

  /** HRTF panner for a moving 3D source such as the fly. */
  createSpatialSource(bus: AudioBus = 'buzz'): PannerNode | undefined {
    if (!this.ctx) return undefined;
    const p = new PannerNode(this.ctx, {
      panningModel: 'HRTF',
      distanceModel: 'inverse',
      refDistance: 0.3,
    });
    const out = this.buses.get(bus);
    if (out) p.connect(out);
    return p;
  }

  async dispose(): Promise<void> {
    await this.ctx?.close();
    this.ctx = undefined;
    this.buses.clear();
  }
}
