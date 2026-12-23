import RAPIER from '@dimforge/rapier3d-deterministic-compat';
import {
  hashBytes,
  TICK_SECONDS,
  type SimSystem,
  type StaticBox,
  type V3,
  type WorldState,
} from '@hvf/core';
import { MAX_DYNAMIC_PROPS, type MapDefinition, type PropDef } from '@hvf/maps';

/**
 * Props physics: the lamp, the glass and the phone falling over and breaking (MVP-HAND-08,
 * MVP-MAP-06). Wraps Rapier's cross-platform deterministic WASM build
 * (docs/adr/0004-determinism.md). Hands push props one way as kinematic bodies; Rapier contacts
 * never decide whether the fly was hit.
 */
export type Rapier = typeof RAPIER;
type World = InstanceType<Rapier['World']>;
type RigidBody = ReturnType<World['createRigidBody']>;
type Collider = ReturnType<World['createCollider']>;

let ready: Promise<Rapier> | undefined;

/** Loads the WASM module once per thread (worker, Node test, server). */
export function loadRapier(): Promise<Rapier> {
  ready ??= RAPIER.init().then(() => RAPIER);
  return ready;
}

export interface PropsWorld {
  readonly rapier: Rapier;
  readonly world: World;
  /** The first N entries in map order are dynamic throughout this match. */
  readonly dynamicPropCount: number;
}

const half = (min: readonly number[], max: readonly number[], i: number): number =>
  ((max[i] as number) - (min[i] as number)) / 2;
const mid = (min: readonly number[], max: readonly number[], i: number): number =>
  ((max[i] as number) + (min[i] as number)) / 2;

/**
 * Creates a physics world with the map's fixed surfaces as fixed colliders, in map order. The
 * first props up to the preset budget are added by createPropsSystem as moving bodies.
 * Surfaces of any remaining props stay collidable as part of the room (MVP-MAP-06).
 */
export function createPropsWorld(
  rapier: Rapier,
  map: MapDefinition,
  maxDynamicProps = MAX_DYNAMIC_PROPS,
): PropsWorld {
  if (
    !Number.isInteger(maxDynamicProps) ||
    maxDynamicProps < 0 ||
    maxDynamicProps > MAX_DYNAMIC_PROPS
  )
    throw new RangeError(`maxDynamicProps must be an integer from 0 to ${MAX_DYNAMIC_PROPS}`);
  const dynamicPropCount = Math.min(map.props.length, maxDynamicProps);
  const world = new rapier.World({ x: 0, y: -9.81, z: 0 });
  world.timestep = TICK_SECONDS;
  const loose = new Set(map.props.slice(0, dynamicPropCount).flatMap((p) => p.surfaces));
  for (const s of map.surfaces) {
    if (loose.has(s.id)) continue;
    const { min, max } = s.box;
    const desc = rapier.ColliderDesc.cuboid(half(min, max, 0), half(min, max, 1), half(min, max, 2))
      .setTranslation(mid(min, max, 0), mid(min, max, 1), mid(min, max, 2))
      .setFriction(0.7);
    world.createCollider(desc);
  }
  return { rapier, world, dynamicPropCount };
}

/** Hash of Rapier's full serialized state; compared across runs and machines. */
export function hashPropsWorld(p: PropsWorld): number {
  return hashBytes(p.world.takeSnapshot());
}

/** A box that pushes props without being pushed back (a hand). */
export interface Pusher {
  readonly id: string;
  readonly center: V3;
  /** Unit quaternion x, y, z, w. */
  readonly rotation: readonly [number, number, number, number];
  readonly halfExtents: readonly [number, number, number];
  /** False: it is there but moves nothing (a hand that only waits). Left out: it pushes. */
  readonly pushes?: boolean;
}

export interface PropState {
  readonly def: PropDef;
  broken: boolean;
  /** Has moved since the start (fallen, pushed or carried). */
  disturbed: boolean;
  /** Body pose now (its last pose once shattered); at rest: the middle of its boxes, no rotation. */
  position: V3;
  rotation: [number, number, number, number];
}

export interface PropsSystem extends SimSystem {
  states(): readonly PropState[];
  /** True once the prop with this id has broken. */
  isBroken(id: string): boolean;
}

interface Part {
  readonly id: string;
  readonly half: [number, number, number];
  readonly local: [number, number, number];
}

interface LiveProp {
  readonly state: PropState;
  readonly body: RigidBody;
  readonly colliders: Collider[];
  /** Surface ids with their box half extents and centres relative to the body. */
  readonly parts: Part[];
  prevVel: V3;
}

function rotate(q: { x: number; y: number; z: number; w: number }, v: readonly number[]): V3 {
  // v' = v + 2w (q x v) + 2 q x (q x v)
  const vx = v[0] as number;
  const vy = v[1] as number;
  const vz = v[2] as number;
  const tx = 2 * (q.y * vz - q.z * vy);
  const ty = 2 * (q.z * vx - q.x * vz);
  const tz = 2 * (q.x * vy - q.y * vx);
  return {
    x: vx + q.w * tx + (q.y * tz - q.z * ty),
    y: vy + q.w * ty + (q.z * tx - q.x * tz),
    z: vz + q.w * tz + (q.x * ty - q.y * tx),
  };
}

/**
 * Props system (once per tick, after the hit test). Moves the kinematic hand boxes to the hands'
 * poses, steps Rapier, then updates the props' surfaces in `boxes` so the fly, hands and hit test
 * see where the props are now. A prop whose speed changes by more than its breakSpeed in one tick
 * while it touches the room or another prop (not only a hand) breaks, and PropBroken is raised
 * exactly once. One that shatters is removed and its surfaces leave `boxes`.
 */
export function createPropsSystem(
  props: PropsWorld,
  map: MapDefinition,
  boxes: StaticBox[] = [],
  pushers: () => readonly Pusher[] = () => [],
): PropsSystem {
  const { rapier, world } = props;
  const live: LiveProp[] = [];
  const all: PropState[] = [];
  const hands = new Map<string, { body: RigidBody; collider: Collider }>();

  for (const [index, def] of map.props.entries()) {
    const surfaces = def.surfaces.map((id) => {
      const s = map.surfaces.find((x) => x.id === id);
      if (!s) throw new Error(`prop ${def.id}: unknown surface ${id}`);
      return s;
    });
    // Body origin: the middle of all its boxes.
    const lo = [Infinity, Infinity, Infinity];
    const hi = [-Infinity, -Infinity, -Infinity];
    for (const s of surfaces) {
      for (let i = 0; i < 3; i++) {
        lo[i] = Math.min(lo[i] as number, s.box.min[i] as number);
        hi[i] = Math.max(hi[i] as number, s.box.max[i] as number);
      }
    }
    const origin: [number, number, number] = [mid(lo, hi, 0), mid(lo, hi, 1), mid(lo, hi, 2)];
    const state: PropState = {
      def,
      broken: false,
      disturbed: false,
      position: { x: origin[0], y: origin[1], z: origin[2] },
      rotation: [0, 0, 0, 1],
    };
    all.push(state);
    // Keep a pose for every map index, even for props fixed in place on Mobile.
    if (index >= props.dynamicPropCount) continue;
    const body = world.createRigidBody(
      rapier.RigidBodyDesc.dynamic()
        .setTranslation(origin[0], origin[1], origin[2])
        .setCcdEnabled(true)
        .setCanSleep(false),
    );
    let volume = 0;
    for (const s of surfaces)
      volume +=
        8 *
        half(s.box.min, s.box.max, 0) *
        half(s.box.min, s.box.max, 1) *
        half(s.box.min, s.box.max, 2);
    const parts: Part[] = [];
    const colliders: Collider[] = [];
    for (const s of surfaces) {
      const { min, max } = s.box;
      const h: [number, number, number] = [half(min, max, 0), half(min, max, 1), half(min, max, 2)];
      const local: [number, number, number] = [
        mid(min, max, 0) - origin[0],
        mid(min, max, 1) - origin[1],
        mid(min, max, 2) - origin[2],
      ];
      const desc = rapier.ColliderDesc.cuboid(h[0], h[1], h[2])
        .setTranslation(local[0], local[1], local[2])
        .setDensity(def.mass / volume)
        .setFriction(0.6)
        .setRestitution(0.1);
      colliders.push(world.createCollider(desc, body));
      parts.push({ id: s.id, half: h, local });
    }
    live.push({ state, body, colliders, parts, prevVel: { x: 0, y: 0, z: 0 } });
  }

  function placeHands(): void {
    for (const p of pushers()) {
      const t = { x: p.center.x, y: p.center.y, z: p.center.z };
      const r = { x: p.rotation[0], y: p.rotation[1], z: p.rotation[2], w: p.rotation[3] };
      let hand = hands.get(p.id);
      if (!hand) {
        const body = world.createRigidBody(
          rapier.RigidBodyDesc.kinematicPositionBased()
            .setTranslation(t.x, t.y, t.z)
            .setRotation(r)
            .setCcdEnabled(true),
        );
        const collider = world.createCollider(
          rapier.ColliderDesc.cuboid(p.halfExtents[0], p.halfExtents[1], p.halfExtents[2]),
          body,
        );
        hand = { body, collider };
        hands.set(p.id, hand);
      }
      hand.collider.setEnabled(p.pushes !== false);
      hand.body.setNextKinematicTranslation(t);
      hand.body.setNextKinematicRotation(r);
    }
  }

  function touchedOnlyByHands(prop: LiveProp): boolean {
    let hand = false;
    let other = false;
    const handColliders = new Set([...hands.values()].map((h) => h.collider.handle));
    for (const c of prop.colliders) {
      world.contactPairsWith(c, (o) => {
        world.contactPair(c, o, (manifold) => {
          if (manifold.numContacts() === 0) return;
          if (handColliders.has(o.handle)) hand = true;
          else other = true;
        });
      });
    }
    return hand && !other;
  }

  function updateBoxes(prop: LiveProp): void {
    const t = prop.body.translation();
    const q = prop.body.rotation();
    for (const part of prop.parts) {
      const c = rotate(q, part.local);
      // World-aligned bounds of the rotated box.
      const ax = rotate(q, [part.half[0], 0, 0]);
      const ay = rotate(q, [0, part.half[1], 0]);
      const az = rotate(q, [0, 0, part.half[2]]);
      const ex = Math.abs(ax.x) + Math.abs(ay.x) + Math.abs(az.x);
      const ey = Math.abs(ax.y) + Math.abs(ay.y) + Math.abs(az.y);
      const ez = Math.abs(ax.z) + Math.abs(ay.z) + Math.abs(az.z);
      const cx = t.x + c.x;
      const cy = t.y + c.y;
      const cz = t.z + c.z;
      const i = boxes.findIndex((b) => b.id === part.id);
      const old = boxes[i];
      if (!old) continue;
      boxes[i] = { ...old, min: [cx - ex, cy - ey, cz - ez], max: [cx + ex, cy + ey, cz + ez] };
    }
  }

  function breakProp(w: WorldState, prop: LiveProp, tick: number): void {
    prop.state.broken = true;
    if (prop.state.def.shatters) {
      world.removeRigidBody(prop.body);
      for (const part of prop.parts) {
        const i = boxes.findIndex((b) => b.id === part.id);
        if (i >= 0) boxes.splice(i, 1);
      }
      live.splice(live.indexOf(prop), 1);
    }
    w.events.push({
      type: 'PropBroken',
      tick,
      prop: prop.state.def.id,
      damage: prop.state.def.damage,
    });
  }

  return {
    id: 'props',
    phase: 'props',
    tickDivisor: 1,
    step(w, ctx) {
      placeHands();
      world.step();
      for (const prop of [...live]) {
        const v = prop.body.linvel();
        const dx = v.x - prop.prevVel.x;
        const dy = v.y - prop.prevVel.y;
        const dz = v.z - prop.prevVel.z;
        const dv = Math.sqrt(dx * dx + dy * dy + dz * dz);
        prop.prevVel = { x: v.x, y: v.y, z: v.z };
        if (Math.sqrt(v.x * v.x + v.y * v.y + v.z * v.z) > 0.01) prop.state.disturbed = true;
        const limit = prop.state.def.breakSpeed;
        if (!prop.state.broken && limit !== null && dv > limit && !touchedOnlyByHands(prop)) {
          breakProp(w, prop, ctx.tick);
          if (prop.state.def.shatters) continue;
        }
        if (prop.state.disturbed) {
          updateBoxes(prop);
          const t = prop.body.translation();
          const q = prop.body.rotation();
          prop.state.position = { x: t.x, y: t.y, z: t.z };
          prop.state.rotation = [q.x, q.y, q.z, q.w];
        }
      }
    },
    hashState(h) {
      for (const s of all)
        h.string(s.def.id)
          .u32(s.broken ? 1 : 0)
          .u32(s.disturbed ? 1 : 0);
      for (const p of live) h.f64(p.prevVel.x).f64(p.prevVel.y).f64(p.prevVel.z);
    },
    states: () => all,
    isBroken: (id) => all.some((s) => s.def.id === id && s.broken),
  };
}
