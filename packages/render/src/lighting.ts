import * as THREE from 'three/webgpu';
import type { LightState } from '@hvf/core';

/**
 * Room lighting for the three states (MVP-MAP-02): dark with only the street light through the
 * curtain, the nightlight on, the ceiling light on.
 *
 * Honest status: this is a hand-set analytic rig, NOT baked lightmaps. A bake needs the finished
 * room model from Blender (owner's task); until then each state is a set of numbers for the same
 * lights, which already gives the three moods and costs nothing at runtime.
 *
 * Switching only changes numbers on lights that always exist in the scene. No light is added or
 * removed, so three.js does not rebuild any shader and the change costs no frame.
 */
export interface LightLevel {
  /** Ambient hemisphere. */
  readonly sky: number;
  /** Street light through the curtain (directional, bluish). */
  readonly street: number;
  readonly streetColor: number;
  /** Nightlight lamp (warm point light on the right nightstand). */
  readonly lamp: number;
  /** Ceiling light (point light under the shade). */
  readonly ceiling: number;
  readonly background: number;
}

/** Where the nightlight glows (bedroom lamp shade). */
export const NIGHTLIGHT_AT: readonly [number, number, number] = [1.25, 0.94, -1.88];
/** Where the ceiling light hangs (under the ceiling lamp of the map). */
export const CEILING_LIGHT_AT: readonly [number, number, number] = [0, 2.45, 0];

export const LIGHT_LEVELS: Readonly<Record<LightState, LightLevel>> = {
  off: {
    sky: 0.35,
    street: 0.35,
    streetColor: 0x8fa6d8,
    lamp: 0,
    ceiling: 0,
    background: 0x07080b,
  },
  nightlight: {
    sky: 0.45,
    street: 0.3,
    streetColor: 0x8fa6d8,
    lamp: 2.2,
    ceiling: 0,
    background: 0x0d0c0b,
  },
  ceiling: {
    sky: 0.9,
    street: 0.3,
    streetColor: 0x8fa6d8,
    lamp: 0,
    ceiling: 6,
    background: 0x15171c,
  },
};

/** The three states in a fixed order, for tests and tooling. */
export const LIGHT_STATE_ORDER: readonly LightState[] = ['off', 'nightlight', 'ceiling'];

/** Relative brightness of a state: ambient plus every lamp, a rough scalar for comparing them. */
export function lightLevelTotal(l: LightLevel): number {
  return l.sky + l.street + l.lamp * 0.4 + l.ceiling * 0.5;
}

export class LightRig {
  readonly sky: THREE.HemisphereLight;
  readonly street: THREE.DirectionalLight;
  readonly lamp: THREE.PointLight;
  readonly ceiling: THREE.PointLight;
  private readonly background = new THREE.Color();
  private shown: LightState | undefined;

  constructor(scene: THREE.Scene) {
    this.sky = new THREE.HemisphereLight(0xffffff, 0x404050, 0);
    this.street = new THREE.DirectionalLight(0xffffff, 0);
    // Street light enters through the curtain on the east wall.
    // Place the shadow camera outside the bedroom while preserving the light direction.
    this.street.position.set(4, 6, 2);
    const shadow = this.street.shadow;
    shadow.mapSize.set(512, 512);
    shadow.normalBias = 0.005;
    shadow.camera.left = shadow.camera.bottom = -4;
    shadow.camera.right = shadow.camera.top = 4;
    shadow.camera.far = 12;
    shadow.camera.updateProjectionMatrix();
    this.lamp = new THREE.PointLight(0xffb469, 0, 4, 1.6);
    this.lamp.position.set(NIGHTLIGHT_AT[0], NIGHTLIGHT_AT[1], NIGHTLIGHT_AT[2]);
    this.ceiling = new THREE.PointLight(0xfff1d6, 0, 9, 1.2);
    this.ceiling.position.set(CEILING_LIGHT_AT[0], CEILING_LIGHT_AT[1], CEILING_LIGHT_AT[2]);
    scene.add(this.sky, this.street, this.lamp, this.ceiling);
    scene.background = this.background;
    this.apply('off');
  }

  get state(): LightState | undefined {
    return this.shown;
  }

  /** Sets the numbers of one state; the same lights stay in the scene. */
  apply(state: LightState): void {
    const l = LIGHT_LEVELS[state];
    this.sky.intensity = l.sky;
    this.street.intensity = l.street;
    this.street.color.setHex(l.streetColor);
    this.lamp.intensity = l.lamp;
    this.ceiling.intensity = l.ceiling;
    this.background.setHex(l.background);
    this.shown = state;
  }
}

/**
 * Keeps a rapid flicking of the switch from strobing the room (MVP-MAP-02: no more than 3
 * changes a second). The first change shows at once; later changes inside the window wait for
 * it to pass, and only the newest request is shown.
 */
export class LightFlickerGuard {
  /** Seconds between two visible changes: 3 changes a second at most. */
  static readonly MIN_GAP = 1 / 3;
  private shown: LightState;
  private wanted: LightState;
  private lastChange = -Infinity;

  constructor(initial: LightState = 'off') {
    this.shown = initial;
    this.wanted = initial;
  }

  /** The state to display at `nowSeconds`, given the latest state the sim asks for. */
  update(request: LightState, nowSeconds: number): LightState {
    this.wanted = request;
    if (this.wanted !== this.shown && nowSeconds - this.lastChange >= LightFlickerGuard.MIN_GAP) {
      this.shown = this.wanted;
      this.lastChange = nowSeconds;
    }
    return this.shown;
  }
}
