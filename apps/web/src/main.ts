import {
  encodeCommand,
  sweepSphere,
  v3,
  vMad,
  type AgentSpec,
  type SimEvent,
  type V3,
} from '@hvf/core';
import { KeyboardMouse, flyCommandFrom, humanCommandFrom, lookVector } from '@hvf/input';
import { BEDROOM_GRAYBOX, toStaticBoxes } from '@hvf/maps';
import {
  addMapDebugBoxes,
  backendFromQuery,
  createActorViews,
  createGameRenderer,
  interpolateSnapshots,
} from '@hvf/render';
import type { FromWorker, ToWorker } from '@hvf/sim';
import { DETERMINISM_GOLDEN, PHASE0_HUMAN_SPAWN, POSE_HAND_STRIDE } from '@hvf/sim/shared';

/**
 * Phase 0 playable prototype: bedroom gray box, fly flight and hand slaps with placeholder blocks.
 * Renderer and input on the main thread, simulation in a Web Worker (docs/architecture.md).
 * The other role has no AI yet (M3): it stays still.
 */
type Role = 'none' | 'fly' | 'human';

const MAP = BEDROOM_GRAYBOX;
const BOXES = toStaticBoxes(MAP);
const HUMAN_SPAWN = v3(...PHASE0_HUMAN_SPAWN);
const FLY_PRESETS: Record<string, readonly [number, number, number]> = {
  nightstand: [1.2, 0.554, -1.68],
  blanket: [0.45, 0.544, -0.9],
  air: [1.1, 0.8, -1.65],
};
const FLY_FREE_SPAWN = [0, 1.3, 0.6] as const;
/** FLY_MODES index of 'landed' and 'dead' in @hvf/flight. */
const FLY_LANDED = 1;

async function boot(): Promise<void> {
  const canvas = document.querySelector<HTMLCanvasElement>('#game');
  const status = document.querySelector<HTMLDivElement>('#status');
  const toast = document.querySelector<HTMLDivElement>('#toast');
  const menu = document.querySelector<HTMLDivElement>('#menu');
  const crosshair = document.querySelector<HTMLDivElement>('#crosshair');
  const chargeBar = document.querySelector<HTMLDivElement>('#charge');
  if (!canvas || !status || !toast || !menu || !crosshair || !chargeBar)
    throw new Error('missing page elements');
  const chargeFill = chargeBar.firstElementChild as HTMLDivElement;

  const view = await createGameRenderer(canvas, backendFromQuery(location.search));
  addMapDebugBoxes(view.scene, MAP);
  const actors = createActorViews(view.scene);
  const fit = (): void =>
    view.resize(canvas.clientWidth, canvas.clientHeight, Math.min(devicePixelRatio, 2));
  addEventListener('resize', fit);
  fit();
  document.body.dataset['backend'] = view.backend;

  const worker = new Worker(new URL('./worker/sim.worker.ts', import.meta.url), { type: 'module' });
  const send = (msg: ToWorker, transfer: Transferable[] = []): void =>
    worker.postMessage(msg, transfer);
  const input = new KeyboardMouse(canvas);

  let role: Role = 'none';
  let thirdPerson = true;
  let assistOff = false;
  let halo = true;
  let flyPreset = 'nightstand';
  let prev: Float32Array | undefined;
  let next: Float32Array | undefined;
  let prevPose: Float32Array | undefined;
  let nextPose: Float32Array | undefined;
  let nextAt = 0;
  let lastHash = 0;
  let toastUntil = 0;
  const frameTimes: number[] = [];

  function say(text: string): void {
    if (!toast) return;
    toast.textContent = text;
    toastUntil = performance.now() + 1800;
  }

  function start(): void {
    const agents: AgentSpec[] =
      role === 'fly'
        ? [
            { role: 'human', controller: 'ai', spawn: PHASE0_HUMAN_SPAWN },
            { role: 'fly', controller: 'local-player', spawn: FLY_FREE_SPAWN },
          ]
        : [
            {
              role: 'human',
              controller: role === 'human' ? 'local-player' : 'ai',
              spawn: PHASE0_HUMAN_SPAWN,
            },
            { role: 'fly', controller: 'ai', spawn: FLY_PRESETS[flyPreset] ?? FLY_FREE_SPAWN },
          ];
    prev = next = prevPose = nextPose = undefined;
    send({ type: 'start', seed: 1, mapId: MAP.id, agents });
    if (role === 'human') {
      // Look at the right nightstand.
      input.yaw = 0.72;
      input.pitch = -0.84;
    } else {
      input.yaw = 0;
      input.pitch = -0.1;
    }
  }

  function describe(e: SimEvent): string | null {
    switch (e.type) {
      case 'HitConfirmed':
        return e.rule === 'finger-gap'
          ? 'Trúng! Khe ngón quá hẹp, ruồi chết'
          : 'Trúng! Ruồi bị kẹp chết';
      case 'FlyStunned':
        return e.cause === 'soft'
          ? 'Ruồi bị choáng (đập trên chỗ mềm)'
          : e.cause === 'air'
            ? 'Ruồi bị hất văng, choáng'
            : 'Đập nhẹ quá, ruồi chỉ choáng';
      case 'NearMiss':
        return `Suýt trúng: cách ${(e.distanceM * 1000).toFixed(1)} mm`;
      case 'FlyLanded':
        return role === 'fly' ? `Đã đậu: ${e.surfaceId}` : null;
      case 'HandImpact':
        return role === 'human' ? `Tay đập ${e.surfaceId}: ${e.speed.toFixed(1)} m/s` : null;
      default:
        return null;
    }
  }

  worker.onmessage = (e: MessageEvent<FromWorker>) => {
    const msg = e.data;
    if (msg.type === 'snapshot') {
      prev = next;
      next = msg.data;
      prevPose = nextPose;
      nextPose = msg.pose;
      nextAt = performance.now();
      lastHash = msg.stateHash;
      document.body.dataset['simTick'] = String(msg.tick);
    } else if (msg.type === 'events') {
      for (const ev of msg.events) {
        const text = describe(ev);
        if (text) say(text);
        if (ev.type === 'HitConfirmed')
          document.body.dataset['hits'] = String(Number(document.body.dataset['hits'] ?? 0) + 1);
      }
    } else if (msg.type === 'selftest') {
      document.body.dataset['selftestHash'] = String(msg.hash);
      document.body.dataset['selftestExpected'] = String(DETERMINISM_GOLDEN.hash);
    } else if (msg.type === 'error') {
      status.textContent = `Lỗi sim: ${msg.message}`;
      console.error(msg.message);
    }
  };
  worker.onerror = (e) => console.error('sim worker failed', e.message);

  for (const btn of menu.querySelectorAll<HTMLButtonElement>('button[data-role]')) {
    btn.addEventListener('click', () => {
      role = btn.dataset['role'] === 'human' ? 'human' : 'fly';
      menu.style.display = 'none';
      start();
      input.lock();
    });
  }
  canvas.addEventListener('click', () => {
    if (role !== 'none') input.lock();
  });
  document.addEventListener('pointerlockchange', () => {
    if (!input.locked && role !== 'none') say('Bấm vào màn hình để chơi tiếp');
  });

  if (new URLSearchParams(location.search).has('selftest')) {
    send({ type: 'selftest', seed: DETERMINISM_GOLDEN.seed, ticks: DETERMINISM_GOLDEN.ticks });
  }
  start();

  const interpolated = new Float32Array(0);
  let agentsNow: Float32Array = interpolated;
  let poseNow: Float32Array = interpolated;
  let lastFrame = performance.now();

  function agentPos(index: number): V3 {
    const o = 2 + index * 9;
    return v3(agentsNow[o + 2] ?? 0, agentsNow[o + 3] ?? 0, agentsNow[o + 4] ?? 0);
  }

  function flyMode(): number {
    const hands = poseNow[0] ?? 0;
    return poseNow[2 + hands * POSE_HAND_STRIDE + 1] ?? 0;
  }

  const frame = (now: number): void => {
    frameTimes.push(now - lastFrame);
    if (frameTimes.length > 300) frameTimes.shift();
    lastFrame = now;

    if (next) {
      const alpha = (now - nextAt) / (1000 / 120);
      agentsNow =
        prev && prev.length === next.length
          ? interpolateSnapshots(prev, next, alpha, new Float32Array(next.length))
          : next;
      if (nextPose) {
        if (prevPose && prevPose.length === nextPose.length) {
          const t = alpha < 0 ? 0 : alpha > 1 ? 1 : alpha;
          const out = new Float32Array(nextPose.length);
          for (let i = 0; i < out.length; i++) {
            const p = prevPose[i] as number;
            out[i] = p + ((nextPose[i] as number) - p) * t;
          }
          out[0] = nextPose[0] as number;
          out[1] = nextPose[1] as number;
          poseNow = out;
        } else {
          poseNow = nextPose;
        }
      }
      actors.update(agentsNow, poseNow);
    }

    // Keys that act once per press.
    if (input.pressed('KeyR')) start();
    if (input.pressed('KeyH')) actors.setFlyHalo((halo = !halo));
    if (input.pressed('KeyV')) thirdPerson = !thirdPerson;
    if (input.pressed('KeyT')) {
      assistOff = !assistOff;
      say(assistOff ? 'Tắt hỗ trợ bay' : 'Bật hỗ trợ bay');
    }
    if (role === 'human') {
      for (const [code, preset] of [
        ['Digit1', 'nightstand'],
        ['Digit2', 'blanket'],
        ['Digit3', 'air'],
      ] as const) {
        if (input.pressed(code)) {
          flyPreset = preset;
          start();
        }
      }
    }

    if (next) {
      const f = agentPos(1);
      document.body.dataset['flyPos'] = `${f.x.toFixed(4)},${f.y.toFixed(4)},${f.z.toFixed(4)}`;
      document.body.dataset['flyMode'] = String(flyMode());
    }

    const look = lookVector(input.yaw, input.pitch);
    const lookV = v3(look[0], look[1], look[2]);
    const cam = view.camera;
    let charge = 0;
    if (role === 'fly' && next) {
      const fly = agentPos(1);
      const landed = flyMode() === FLY_LANDED;
      const cmd = encodeCommand(flyCommandFrom({ keys: input.keys, look, landed, assistOff }));
      send({ type: 'command', agent: 1, command: cmd }, [cmd.buffer]);
      if (thirdPerson) {
        const eye = vMad(vMad(fly, lookV, -0.07), v3(0, 1, 0), 0.02);
        cam.position.set(eye.x, eye.y, eye.z);
      } else {
        cam.position.set(fly.x, fly.y + 0.003, fly.z);
      }
      cam.lookAt(fly.x + look[0] * 0.2, fly.y + look[1] * 0.2, fly.z + look[2] * 0.2);
      actors.setHeadVisible(true);
    } else if (role === 'human' && next) {
      const eye = v3(HUMAN_SPAWN.x, HUMAN_SPAWN.y + 0.72, HUMAN_SPAWN.z + 0.02);
      cam.position.set(eye.x, eye.y, eye.z);
      cam.lookAt(eye.x + look[0], eye.y + look[1], eye.z + look[2]);
      actors.setHeadVisible(false);
      // Aim where the crosshair meets the room (within 1.5 m), else 0.7 m ahead.
      const ray = vMad(v3(0, 0, 0), lookV, 1.5);
      const hit = sweepSphere(BOXES, eye, ray, 0);
      const aim = hit ? vMad(eye, ray, hit.t) : vMad(eye, lookV, 0.7);
      const left = input.button(0);
      const right = input.button(1);
      charge =
        Math.max(left.heldMs, right.heldMs) > 0
          ? Math.min(1, Math.max(left.heldMs, right.heldMs) / 600)
          : 0;
      const cmd = encodeCommand(
        humanCommandFrom({
          aim: [aim.x - HUMAN_SPAWN.x, aim.y - HUMAN_SPAWN.y, aim.z - HUMAN_SPAWN.z],
          left,
          right,
        }),
      );
      send({ type: 'command', agent: 0, command: cmd }, [cmd.buffer]);
    } else {
      // Menu: slow orbit around the room.
      const a = now / 9000;
      cam.position.set(Math.sin(a) * 1.4, 1.7, Math.cos(a) * 1.4);
      cam.lookAt(0.4, 0.6, -1.2);
    }

    crosshair.style.display = role === 'human' ? 'block' : 'none';
    chargeBar.style.display = role === 'human' && charge > 0 ? 'block' : 'none';
    chargeFill.style.width = `${Math.round(charge * 100)}%`;
    if (now > toastUntil) toast.textContent = '';

    view.render();
    const sorted = [...frameTimes].sort((x, y) => x - y);
    const avg = frameTimes.reduce((s, v) => s + v, 0) / Math.max(1, frameTimes.length);
    const p99 = sorted[Math.floor(sorted.length * 0.99)] ?? 0;
    const tick = next ? next[0] : 0;
    const modes = ['đang bay', 'đang đậu', 'cất cánh', 'choáng', 'chết'];
    const lines = [
      `${view.backend} · ${avg.toFixed(1)} ms/frame (p99 ${p99.toFixed(1)} ms)`,
      `tick ${tick} · hash ${lastHash.toString(16).padStart(8, '0')}`,
    ];
    if (role === 'fly')
      lines.push(`ruồi: ${modes[flyMode()] ?? ''} · hỗ trợ bay ${assistOff ? 'tắt' : 'bật'}`);
    if (role === 'human') lines.push(`ruồi: ${modes[flyMode()] ?? ''}`);
    status.textContent = lines.join('\n');
    requestAnimationFrame(frame);
  };
  requestAnimationFrame(frame);
  document.body.dataset['ready'] = 'true';
}

boot().catch((err: unknown) => {
  const message = err instanceof Error ? err.message : String(err);
  const status = document.querySelector('#status');
  if (status) status.textContent = `Không khởi động được: ${message}`;
  console.error(err);
});
