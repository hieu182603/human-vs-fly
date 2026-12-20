import {
  CommandKind,
  HumanFlag,
  decodeCommand,
  v3,
  vAdd,
  vDist,
  type AgentId,
  type LightState,
  type SimSystem,
  type V3,
  type WorldState,
} from '@hvf/core';
import { bodyPointOffset, bodyPose, type HandsSystem } from '@hvf/hands';
import type { LightSwitch, MapDefinition, RoomLight } from '@hvf/maps';
import type { PropsSystem } from '@hvf/props';

/** MVP-HAND-09: a switch can be used when a shoulder is this close, metres. */
export const SWITCH_REACH = 0.7;

export interface RoomLights {
  ceiling: boolean;
  nightlight: boolean;
}

export interface RoomSystem extends SimSystem {
  readonly lights: RoomLights;
  /** What lights the room now (MVP-MAP-02): the ceiling light wins over the nightlight. */
  lightState(): LightState;
  /** The switch the human could use now (for the HUD prompt), or null. */
  reachableSwitch(world: WorldState, human: AgentId): LightSwitch | null;
}

/**
 * Room state that is not physics: the two lights and their switches (MVP-HAND-09, MVP-MAP-02).
 * Runs after the props system, so a nightlight that broke this tick goes dark at once.
 */
export function createRoomSystem(
  map: MapDefinition,
  hands: HandsSystem,
  props?: PropsSystem,
  start: RoomLights = { ceiling: false, nightlight: false },
): RoomSystem {
  const lights: RoomLights = { ...start };
  const held = new Map<AgentId, boolean>();
  const lamp = map.props.find((p) => p.light === 'nightlight');
  let lampDark = false;

  function shoulders(world: WorldState, human: AgentId): V3[] {
    const body = hands.body(human);
    const a = world.agents[human];
    if (!body || !a) return [];
    const at = v3(a.position[0] as number, a.position[1] as number, a.position[2] as number);
    const pose = bodyPose(body);
    return (['leftShoulder', 'rightShoulder'] as const).map((p) =>
      vAdd(at, bodyPointOffset(hands.bodyParams, pose, p)),
    );
  }

  function reachableSwitch(world: WorldState, human: AgentId): LightSwitch | null {
    let best: LightSwitch | null = null;
    let bestD = Infinity;
    const from = shoulders(world, human);
    for (const sw of map.switches) {
      const p = v3(sw.position[0], sw.position[1], sw.position[2]);
      for (const s of from) {
        const d = vDist(s, p);
        if (d <= SWITCH_REACH && d < bestD) {
          best = sw;
          bestD = d;
        }
      }
    }
    return best;
  }

  const lampBroken = (): boolean => (lamp && props ? props.isBroken(lamp.id) : false);

  function set(world: WorldState, light: RoomLight, on: boolean, human: AgentId, tick: number) {
    lights[light] = on;
    world.events.push({ type: 'LightChanged', tick, light, on, human });
  }

  return {
    id: 'room',
    phase: 'props',
    tickDivisor: 1,
    lights,
    lightState() {
      if (lights.ceiling) return 'ceiling';
      if (lights.nightlight && !lampBroken()) return 'nightlight';
      return 'off';
    },
    reachableSwitch,
    step(world, ctx) {
      if (lampBroken() && !lampDark) {
        lampDark = true;
        if (lights.nightlight)
          world.events.push({
            type: 'LightChanged',
            tick: ctx.tick,
            light: 'nightlight',
            on: false,
            human: -1,
          });
      }
      for (const body of hands.bodies()) {
        if (body.covered) {
          if (lights.ceiling) set(world, 'ceiling', false, body.human, ctx.tick);
          if (lights.nightlight) set(world, 'nightlight', false, body.human, ctx.tick);
          continue;
        }
        const a = world.agents[body.human];
        const cmd = a ? decodeCommand(a.command) : null;
        const press = cmd?.kind === CommandKind.Human && (cmd.flags & HumanFlag.Interact) !== 0;
        const was = held.get(body.human) ?? false;
        held.set(body.human, press);
        if (!press || was) continue;
        const sw = reachableSwitch(world, body.human);
        if (!sw) continue;
        // A broken nightlight's switch still clicks but nothing lights.
        const on = !lights[sw.light];
        if (sw.light === 'nightlight' && lampBroken()) {
          lights.nightlight = on;
          continue;
        }
        set(world, sw.light, on, body.human, ctx.tick);
      }
    },
    hashState(h) {
      h.u32(lights.ceiling ? 1 : 0)
        .u32(lights.nightlight ? 1 : 0)
        .u32(lampDark ? 1 : 0);
      for (const [human, on] of [...held.entries()].sort((x, y) => x[0] - y[0]))
        h.u32(human).u32(on ? 1 : 0);
    },
  };
}
