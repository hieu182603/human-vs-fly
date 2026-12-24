import * as THREE from 'three/webgpu';
import type { LightState } from '@hvf/core';
import { setRimLight } from './character-material.ts';

/**
 * The three gameplay states share the window light and the fixed decorative lighting baked
 * into the bedroom vertices. The nightstand and overhead fixtures switch independently.
 *
 * Switching only changes numbers on lights that always exist in the scene. No light is added or
 * removed, so three.js does not rebuild any shader and the change costs no frame.
 */
export interface LightLevel {
  /** Ambient hemisphere: strength, and its colour from above and from below. */
  readonly sky: number;
  readonly skyColor: number;
  readonly groundColor: number;
  /** Moonlight through the window (directional, bluish). */
  readonly street: number;
  readonly streetColor: number;
  /** How much of the moonbeam and the dust in it shows, 0..1. */
  readonly beam: number;
  /** Glow of the violet wall panels on whatever stands near them. */
  readonly neon: number;
  /** Outline of the characters. */
  readonly rimColor: number;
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
    sky: 1.5,
    skyColor: 0xa6b9ff,
    groundColor: 0x3a3a6e,
    street: 5,
    streetColor: 0x9cc0ff,
    beam: 1,
    neon: 1.1,
    rimColor: 0x7fb0ff,
    lamp: 0,
    ceiling: 0,
    background: 0x060914,
  },
  nightlight: {
    sky: 1.55,
    skyColor: 0xb9c0f4,
    groundColor: 0x5a4660,
    street: 4.6,
    streetColor: 0x9cc0ff,
    beam: 0.8,
    neon: 1,
    rimColor: 0xffc48a,
    lamp: 2.6,
    ceiling: 0,
    background: 0x0b0c14,
  },
  ceiling: {
    sky: 1.9,
    skyColor: 0xf3eeff,
    groundColor: 0xa59a9c,
    street: 2.6,
    streetColor: 0xb4ceff,
    beam: 0.35,
    neon: 0.5,
    rimColor: 0xffe6c4,
    lamp: 0,
    ceiling: 6,
    background: 0x15171c,
  },
};

/** The three states in a fixed order, for tests and tooling. */
export const LIGHT_STATE_ORDER: readonly LightState[] = ['off', 'nightlight', 'ceiling'];

/** Relative brightness of a state: ambient plus every lamp, a rough scalar for comparing them. */
export function lightLevelTotal(l: LightLevel): number {
  return l.sky + l.street * 0.3 + l.lamp * 0.4 + l.ceiling * 0.5;
}

/** Without shadows the moon cannot be kept to the window's outline, so it only tints the room. */
const UNSHADOWED_MOON = 0.24;

/** The window in the east wall, behind the curtain: centre height, half height, half width. */
const WINDOW = { y: 1.42, halfHeight: 0.86, halfWidth: 0.62, bar: 0.035 } as const;

/** From the room to the moon: low outside the east wall, so the window falls across the bed. */
export const MOON_DIRECTION = new THREE.Vector3(5, 3, 1.6).normalize();
/** Middle of the room; the shadow map is centred here so that no corner is left out of it. */
const ROOM_CENTRE = new THREE.Vector3(0, 1.3, 0.2);

/** The four panes as [z from, z to, y from, y to], metres in the room. */
export const WINDOW_PANES: readonly (readonly [number, number, number, number])[] = [-1, 1].flatMap(
  (side) =>
    [-1, 1].map((level) => {
      const { y, halfHeight, halfWidth, bar } = WINDOW;
      const z = [side * bar, side * halfWidth].sort((a, b) => a - b) as [number, number];
      const v = [level * bar, level * halfHeight].sort((a, b) => a - b) as [number, number];
      return [z[0], z[1], y + v[0], y + v[1]] as const;
    }),
);

/**
 * The outside of the east wall as the moon sees it: solid except for the four window panes. It
 * stands outside the room, so no camera ever draws it; it only shapes the shadow.
 */
function windowMask(x: number): THREE.Mesh {
  const wall = new THREE.Shape();
  const far = 9;
  wall.moveTo(-far, -far).lineTo(far, -far).lineTo(far, far).lineTo(-far, far).closePath();
  for (const [z0, z1, y0, y1] of WINDOW_PANES) {
    const pane = new THREE.Path();
    pane.moveTo(z0, y0).lineTo(z1, y0).lineTo(z1, y1).lineTo(z0, y1).closePath();
    wall.holes.push(pane);
  }
  const mask = new THREE.Mesh(
    new THREE.ShapeGeometry(wall).rotateY(-Math.PI / 2).translate(x, 0, 0),
    new THREE.MeshBasicMaterial({ side: THREE.DoubleSide, colorWrite: false, depthWrite: false }),
  );
  mask.name = 'window-mask';
  mask.castShadow = true;
  return mask;
}

export class LightRig {
  readonly sky: THREE.HemisphereLight;
  readonly street: THREE.DirectionalLight;
  readonly lamp: THREE.PointLight;
  readonly ceiling: THREE.PointLight;
  readonly neon: THREE.PointLight;
  private shadowed = true;
  private readonly rim = new THREE.Color();
  private readonly background = new THREE.Color();
  private shown: LightState | undefined;

  constructor(scene: THREE.Scene) {
    this.sky = new THREE.HemisphereLight(0xfff9ff, 0xb5acaf, 0);
    this.street = new THREE.DirectionalLight(0xffffff, 0);
    this.street.target.position.copy(ROOM_CENTRE);
    this.street.position.copy(ROOM_CENTRE).addScaledVector(MOON_DIRECTION, 6);
    const shadow = this.street.shadow;
    shadow.mapSize.set(1024, 1024);
    shadow.normalBias = 0.005;
    shadow.radius = 3;
    shadow.camera.left = shadow.camera.bottom = -3.2;
    shadow.camera.right = shadow.camera.top = 3.2;
    shadow.camera.far = 12;
    shadow.camera.updateProjectionMatrix();
    this.lamp = new THREE.PointLight(0xffb469, 0, 4, 1.6);
    this.lamp.position.set(NIGHTLIGHT_AT[0], NIGHTLIGHT_AT[1], NIGHTLIGHT_AT[2]);
    this.ceiling = new THREE.PointLight(0xfff1d6, 0, 9, 1.2);
    this.ceiling.position.set(CEILING_LIGHT_AT[0], CEILING_LIGHT_AT[1], CEILING_LIGHT_AT[2]);
    this.neon = new THREE.PointLight(0xb04dff, 0, 2.6, 1.4);
    this.neon.position.set(-1.25, 1.55, -0.35);
    scene.add(this.sky, this.street, this.lamp, this.ceiling, this.neon);
    scene.add(this.street.target, windowMask(2.01));
    scene.background = this.background;
    this.apply('off');
  }

  get state(): LightState | undefined {
    return this.shown;
  }

  /** How much of the moonbeam shows with the current lights, 0..1. */
  get beam(): number {
    return this.shown ? LIGHT_LEVELS[this.shown].beam : 0;
  }

  /** Sets the numbers of one state; the same lights stay in the scene. */
  apply(state: LightState): void {
    const l = LIGHT_LEVELS[state];
    this.sky.intensity = l.sky;
    this.sky.color.setHex(l.skyColor);
    this.sky.groundColor.setHex(l.groundColor);
    this.street.intensity = l.street * (this.shadowed ? 1 : UNSHADOWED_MOON);
    this.neon.intensity = l.neon;
    setRimLight(this.rim.setHex(l.rimColor));
    this.street.color.setHex(l.streetColor);
    this.lamp.intensity = l.lamp;
    this.ceiling.intensity = l.ceiling;
    this.background.setHex(l.background);
    this.shown = state;
  }

  /** Turns the moon's shadow on or off and keeps the room about as bright either way. */
  setShadows(on: boolean): void {
    this.shadowed = on;
    this.street.castShadow = on;
    if (this.shown) this.apply(this.shown);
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
