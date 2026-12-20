import {
  SIM_HZ,
  encodeCommand,
  interpolatePose,
  poseCounts,
  readPoseBody,
  readPoseFly,
  readPoseMatch,
  sweepSphere,
  v3,
  vAdd,
  vDist,
  vMad,
  vSub,
  type AgentSpec,
  type HumanCommand,
  type PoseMatch,
  type SimEvent,
  type V3,
} from '@hvf/core';
import {
  AIM_RANGE_MAX,
  AIM_RANGE_MIN,
  GamepadTracker,
  KeyboardMouse,
  PAD,
  STICK_DEADZONE,
  flyCommandFrom,
  flyCommandFromPad,
  humanCommandFrom,
  humanCommandFromPad,
  humanKeysDown,
  lookVector,
  type PadState,
} from '@hvf/input';
import { BEDROOM_GRAYBOX, toStaticBoxes } from '@hvf/maps';
import {
  DEFAULT_CAMERA_MODE,
  FLY_RIG,
  HUMAN_RIG,
  addMapDebugBoxes,
  backendFromQuery,
  createActorViews,
  createPropViews,
  createGameRenderer,
  followCamera,
  interpolateSnapshots,
  type CameraMode,
} from '@hvf/render';
import type { FromWorker, ToWorker } from '@hvf/sim';
import {
  DEFAULT_MATCH_SECONDS,
  DETERMINISM_GOLDEN,
  MATCH_DURATIONS,
  PHASE0_HUMAN_SPAWN,
  humanPoint,
  type MatchDuration,
} from '@hvf/sim/shared';

/**
 * Playable build, Phase 1 M2: a real match start (seed, random fly spawn, human lying in bed,
 * 3 s countdown, match clock, result), the full fly, and the full human: strike, clap, grab
 * (squeeze or throw), wave, Hand Pain, self-slap, sitting up, standing, walking, crouching, light
 * switches, and props that fall and break. First and third person cameras, Pointer Lock, gamepad
 * and pause. The room, the fly, the human and the effects are placeholder blocks (Blender models
 * come later). The other role has no AI yet (M3).
 */

type Role = 'fly' | 'human';
type Mode = 'menu' | 'match' | 'sandbox';

const MAP = BEDROOM_GRAYBOX;
const BOXES = toStaticBoxes(MAP);
/** Strike test presets from Phase 0 (sandbox): fly on the nightstand, on the blanket, in the air. */
const FLY_PRESETS: Readonly<Record<string, readonly [number, number, number]>> = {
  nightstand: [1.2, 0.554, -1.68],
  blanket: [0.45, 0.544, -0.9],
  air: [1.1, 0.8, -1.65],
};
/** FLY_MODES order in @hvf/flight. */
const FLY_MODE_NAMES = ['đang bay', 'đang đậu', 'cất cánh', 'choáng', 'chết', 'bị bắt'] as const;
const SWITCH_NAMES: Readonly<Record<string, string>> = {
  ceiling: 'đèn trần',
  nightlight: 'đèn ngủ',
};
const PROP_NAMES: Readonly<Record<string, string>> = {
  lamp: 'Đèn ngủ vỡ',
  glass: 'Cốc vỡ',
  mobile: 'Điện thoại rơi',
};
const FLY_LANDED = 1;

function el<T extends HTMLElement>(id: string): T {
  const e = document.getElementById(id);
  if (!e) throw new Error(`missing #${id}`);
  return e as T;
}

/** A new seed per match (MVP-FLOW-04); ?seed=N replays a given start. */
function newSeed(): number {
  const q = new URLSearchParams(location.search).get('seed');
  if (q !== null && /^\d+$/.test(q)) return Number(q) >>> 0;
  return crypto.getRandomValues(new Uint32Array(1))[0] as number;
}

function clock(ticks: number): string {
  const s = Math.ceil(ticks / SIM_HZ);
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}

function firstPad(): PadState | null {
  const pads = typeof navigator.getGamepads === 'function' ? navigator.getGamepads() : [];
  for (const p of pads) if (p && p.connected) return p;
  return null;
}

function padActive(p: PadState): boolean {
  return (
    p.buttons.some((b) => b.pressed || b.value > 0.2) ||
    p.axes.some((a) => Math.abs(a) > STICK_DEADZONE + 0.1)
  );
}

async function boot(): Promise<void> {
  const canvas = el<HTMLCanvasElement>('game');
  const status = el<HTMLDivElement>('status');
  const toast = el<HTMLDivElement>('toast');
  const menu = el<HTMLDivElement>('menu');
  const durations = el<HTMLDivElement>('durations');
  const crosshair = el<HTMLDivElement>('crosshair');
  const chargeBar = el<HTMLDivElement>('charge');
  const chargeFill = chargeBar.firstElementChild as HTMLDivElement;
  const hudClock = el<HTMLDivElement>('clock');
  const hudCountdown = el<HTMLDivElement>('countdown');
  const hudHint = el<HTMLDivElement>('hint');
  const staminaBar = el<HTMLDivElement>('stamina');
  const staminaFill = staminaBar.firstElementChild as HTMLDivElement;
  const pauseEl = el<HTMLDivElement>('pause');
  const resultEl = el<HTMLDivElement>('result');
  const resultTitle = el<HTMLHeadingElement>('result-title');
  const resultInfo = el<HTMLParagraphElement>('result-info');

  const view = await createGameRenderer(canvas, backendFromQuery(location.search));
  const debugBoxes = addMapDebugBoxes(view.scene, MAP);
  const propViews = createPropViews(view.scene, MAP, debugBoxes);
  const actors = createActorViews(view.scene);
  let lightsShown = '';
  const fit = (): void =>
    view.resize(canvas.clientWidth, canvas.clientHeight, Math.min(devicePixelRatio, 2));
  addEventListener('resize', fit);
  fit();
  document.body.dataset['backend'] = view.backend;

  const worker = new Worker(new URL('./worker/sim.worker.ts', import.meta.url), { type: 'module' });
  const send = (msg: ToWorker, transfer: Transferable[] = []): void =>
    worker.postMessage(msg, transfer);
  const input = new KeyboardMouse(canvas);
  const pad = new GamepadTracker();
  let device: 'kbm' | 'pad' = 'kbm';
  let padActivity = 0;

  let mode: Mode = 'menu';
  let role: Role = 'fly';
  let duration: MatchDuration = DEFAULT_MATCH_SECONDS;
  let seed = 0;
  let camera: CameraMode = 'third';
  let assistOff = false;
  let halo = true;
  let flyPreset = 'nightstand';
  let paused = false;
  let hadLock = false;
  let aimRange = AIM_RANGE_MAX;
  let ended = false;

  let prev: Float32Array | undefined;
  let next: Float32Array | undefined;
  let prevPose: Float32Array | undefined;
  let nextPose: Float32Array | undefined;
  let nextAt = 0;
  let lastHash = 0;
  let toastUntil = 0;
  const frameTimes: number[] = [];

  function say(text: string, ms = 1800): void {
    toast.textContent = text;
    toastUntil = performance.now() + ms;
  }

  function show(e: HTMLElement, on: boolean): void {
    e.style.display = on ? '' : 'none';
  }

  function setPaused(p: boolean): void {
    if (mode === 'menu' || ended || p === paused) return;
    paused = p;
    send({ type: p ? 'pause' : 'resume' });
    show(pauseEl, p);
    document.body.dataset['paused'] = String(p);
    if (p && document.pointerLockElement) document.exitPointerLock();
  }

  function begin(m: Exclude<Mode, 'menu'>): void {
    mode = m;
    ended = false;
    paused = false;
    document.body.dataset['paused'] = 'false';
    delete document.body.dataset['result'];
    delete document.body.dataset['countdownShown'];
    show(pauseEl, false);
    show(resultEl, false);
    show(menu, false);
    // A focused menu button would take Space as a click.
    if (document.activeElement instanceof HTMLElement) document.activeElement.blur();
    prev = next = prevPose = nextPose = undefined;
    seed = newSeed();
    document.body.dataset['seed'] = String(seed);
    camera = DEFAULT_CAMERA_MODE[role];
    if (m === 'match') {
      send({
        type: 'start',
        mode: 'match',
        seed,
        mapId: MAP.id,
        playerRole: role,
        durationSeconds: duration,
      });
    } else {
      const agents: AgentSpec[] = [
        {
          role: 'human',
          controller: 'local-player',
          spawn: PHASE0_HUMAN_SPAWN,
          posture: 'sitting',
        },
        { role: 'fly', controller: 'ai', spawn: FLY_PRESETS[flyPreset] ?? [1.1, 0.8, -1.65] },
      ];
      send({ type: 'start', mode: 'sandbox', seed, mapId: MAP.id, agents });
    }
    // Human: look toward the right nightstand, from the pillow (match) or the bed edge (sandbox).
    if (role === 'human') {
      input.yaw = m === 'match' ? 0.9 : 0.72;
      input.pitch = m === 'match' ? 0.35 : -0.84;
    } else {
      input.yaw = 0;
      input.pitch = -0.1;
    }
    input.lock();
  }

  function toMenu(): void {
    mode = 'menu';
    ended = false;
    paused = false;
    show(pauseEl, false);
    show(resultEl, false);
    show(menu, true);
    if (document.pointerLockElement) document.exitPointerLock();
  }

  function onMatchEnded(e: Extract<SimEvent, { type: 'MatchEnded' }>): void {
    if (mode !== 'match') return;
    ended = true;
    resultTitle.textContent = e.winner === role ? 'Bạn thắng' : 'Bạn thua';
    resultInfo.textContent =
      (e.reason === 'kill' ? 'Ruồi đã bị đập chết.' : 'Hết giờ, ruồi vẫn sống.') +
      ` Seed trận: ${seed}.`;
    show(resultEl, true);
    document.body.dataset['result'] = `${e.winner}:${e.reason}`;
    if (document.pointerLockElement) document.exitPointerLock();
  }

  function describe(e: SimEvent): string | null {
    switch (e.type) {
      case 'HitConfirmed':
        return e.rule === 'finger-gap'
          ? 'Trúng! Khe ngón quá hẹp, ruồi chết'
          : e.rule === 'clap'
            ? 'Vỗ trúng! Ruồi bẹp giữa hai tay'
            : e.rule === 'squeeze'
              ? 'Bóp chết ruồi trong tay'
              : 'Trúng! Ruồi bị kẹp chết';
      case 'FlyStunned':
        return e.cause === 'soft'
          ? 'Ruồi bị choáng (đập trên chỗ mềm)'
          : e.cause === 'air'
            ? 'Ruồi bị hất văng, choáng'
            : e.cause === 'air-push'
              ? 'Luồng khí hất văng ruồi'
              : e.cause === 'thrown'
                ? 'Ruồi bị ném đi, choáng 4 giây'
                : 'Đập nhẹ quá, ruồi chỉ choáng';
      case 'FlyCaught':
        return role === 'human'
          ? 'Bắt được ruồi! Chuột trái: bóp, chuột phải: ném'
          : 'Bị bắt trong tay!';
      case 'FlyEscaped':
        return 'Ruồi thoát qua kẽ tay';
      case 'Clap':
        return null;
      case 'HandPain':
        return role === 'human' ? 'Đau tay! Tay chậm và lệch trong 3 giây' : null;
      case 'SelfSlap':
        return 'Tự tát vào mặt mình!';
      case 'PropBroken':
        return PROP_NAMES[e.prop] ?? 'Đồ bị vỡ';
      case 'LightChanged':
        return `${e.on ? 'Bật' : 'Tắt'} ${SWITCH_NAMES[e.light] ?? 'đèn'}`;
      case 'NearMiss':
        return `Suýt trúng: cách ${(e.distanceM * 1000).toFixed(1)} mm`;
      case 'FlyLanded':
        return role === 'fly' ? `Đã đậu: ${e.surfaceId}` : null;
      case 'FlyAte':
        return role === 'fly' ? 'Ăn xong: +30 thể lực' : null;
      case 'FlyBuzzed':
        return role === 'fly' ? 'Vo ve khiêu khích' : null;
      case 'HandImpact':
        return role === 'human' ? `Tay đập ${e.surfaceId}: ${e.speed.toFixed(1)} m/s` : null;
      case 'HumanPosture':
        return role === 'human'
          ? e.posture === 'sitting'
            ? 'Đã ngồi dậy'
            : e.posture === 'standing'
              ? 'Đã đứng dậy'
              : null
          : null;
      case 'MatchStarted':
        return 'Bắt đầu!';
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
        if (text && mode !== 'menu') say(text);
        if (ev.type === 'HitConfirmed')
          document.body.dataset['hits'] = String(Number(document.body.dataset['hits'] ?? 0) + 1);
        if (ev.type === 'MatchEnded') onMatchEnded(ev);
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

  // Menu: match length buttons (D-04) and role buttons.
  for (const d of MATCH_DURATIONS) {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'chip';
    b.textContent = `${d / 60} phút`;
    b.setAttribute('aria-pressed', String(d === duration));
    b.addEventListener('click', () => {
      duration = d;
      for (const other of durations.querySelectorAll('button'))
        other.setAttribute('aria-pressed', String(other === b));
    });
    durations.append(b);
  }
  for (const btn of menu.querySelectorAll<HTMLButtonElement>('button[data-role]')) {
    btn.addEventListener('click', () => {
      role = btn.dataset['role'] === 'human' ? 'human' : 'fly';
      begin(btn.dataset['mode'] === 'sandbox' ? 'sandbox' : 'match');
    });
  }
  el<HTMLButtonElement>('resume').addEventListener('click', () => {
    setPaused(false);
    input.lock();
  });
  el<HTMLButtonElement>('pause-menu').addEventListener('click', toMenu);
  el<HTMLButtonElement>('again').addEventListener('click', () =>
    begin(mode === 'sandbox' ? 'sandbox' : 'match'),
  );
  el<HTMLButtonElement>('swap').addEventListener('click', () => {
    role = role === 'human' ? 'fly' : 'human';
    begin('match');
  });
  el<HTMLButtonElement>('to-menu').addEventListener('click', toMenu);

  canvas.addEventListener('click', () => {
    if (mode !== 'menu' && !paused && !ended) input.lock();
  });
  // MVP-FLOW-05 basics: pause when the tab is hidden or the mouse lock is lost (Esc).
  document.addEventListener('pointerlockchange', () => {
    if (input.locked) hadLock = true;
    else if (hadLock && mode !== 'menu' && !ended) setPaused(true);
  });
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) setPaused(true);
  });

  if (new URLSearchParams(location.search).has('selftest')) {
    send({ type: 'selftest', seed: DETERMINISM_GOLDEN.seed, ticks: DETERMINISM_GOLDEN.ticks });
  }

  // Menu background: a free room with the fly hovering and the human asleep.
  seed = newSeed();
  send({
    type: 'start',
    mode: 'sandbox',
    seed,
    mapId: MAP.id,
    agents: [
      { role: 'human', controller: 'ai', spawn: PHASE0_HUMAN_SPAWN, posture: 'lying' },
      { role: 'fly', controller: 'ai', spawn: MAP.flySpawns[3] ?? [0.2, 1.2, 1.4] },
    ],
  });

  let agentsNow: Float32Array = new Float32Array(0);
  let poseNow: Float32Array = new Float32Array(0);
  let lastFrame = performance.now();

  function agentPos(index: number): V3 {
    const o = 2 + index * 9;
    return v3(agentsNow[o + 2] ?? 0, agentsNow[o + 3] ?? 0, agentsNow[o + 4] ?? 0);
  }

  const frame = (now: number): void => {
    const dtMs = now - lastFrame;
    frameTimes.push(dtMs);
    if (frameTimes.length > 300) frameTimes.shift();
    lastFrame = now;

    if (next) {
      const alpha = (now - nextAt) / (1000 / SIM_HZ);
      agentsNow =
        prev && prev.length === next.length
          ? interpolateSnapshots(prev, next, alpha, new Float32Array(next.length))
          : next;
      if (nextPose) {
        poseNow =
          prevPose && prevPose.length === nextPose.length
            ? interpolatePose(prevPose, nextPose, alpha, new Float32Array(nextPose.length))
            : nextPose;
      }
      actors.update(agentsNow, poseNow);
      propViews.update(poseNow);
    }
    const counts =
      poseNow.length > 0 ? poseCounts(poseNow) : { hands: 0, flies: 0, bodies: 0, props: 0 };
    const fly = counts.flies > 0 ? readPoseFly(poseNow, 0) : null;
    const body = counts.bodies > 0 ? readPoseBody(poseNow, 0) : null;
    const match: PoseMatch | null = poseNow.length > 0 ? readPoseMatch(poseNow) : null;

    // Gamepad (MVP-CTRL-02): whichever device was used last drives the player.
    const p = firstPad();
    if (p) {
      pad.yaw = input.yaw;
      pad.pitch = input.pitch;
      pad.aimRange = aimRange;
      pad.update(p, dtMs / 1000);
      input.yaw = pad.yaw;
      input.pitch = pad.pitch;
      aimRange = pad.aimRange;
      if (padActive(p)) padActivity = now;
    }
    device = p && padActivity > input.lastActivity ? 'pad' : 'kbm';
    document.body.dataset['device'] = device;

    const inGame = mode !== 'menu';
    const playing = inGame && !paused && !ended;
    // Keys and buttons that act once per press.
    // Esc only pauses (when the mouse is locked the browser also unlocks it, which pauses too);
    // resuming is the Tiếp tục button. Start on the pad toggles.
    if (input.pressed('Escape') && inGame) setPaused(true);
    if (p !== null && pad.justPressed(PAD.Start) && inGame) setPaused(!paused);
    if (playing) {
      if (input.pressed('KeyV') || (p !== null && pad.justPressed(PAD.RS)))
        camera = camera === 'first' ? 'third' : 'first';
      if (input.pressed('KeyH')) actors.setFlyHalo((halo = !halo));
      if (input.pressed('KeyT')) {
        assistOff = !assistOff;
        say(assistOff ? 'Tắt hỗ trợ bay' : 'Bật hỗ trợ bay');
      }
      if (mode === 'sandbox') {
        if (input.pressed('KeyR')) begin('sandbox');
        for (const [code, preset] of [
          ['Digit1', 'nightstand'],
          ['Digit2', 'blanket'],
          ['Digit3', 'air'],
        ] as const) {
          if (input.pressed(code)) {
            flyPreset = preset;
            begin('sandbox');
          }
        }
      }
      const wheel = input.takeWheel();
      if (wheel !== 0)
        aimRange = Math.min(AIM_RANGE_MAX, Math.max(AIM_RANGE_MIN, aimRange - wheel * 0.001));
    }

    if (next) {
      const f = agentPos(1);
      document.body.dataset['flyPos'] = `${f.x.toFixed(4)},${f.y.toFixed(4)},${f.z.toFixed(4)}`;
      document.body.dataset['flyMode'] = String(fly?.mode ?? 0);
      document.body.dataset['matchPhase'] = match?.phase ?? 'none';
    }

    const look = lookVector(input.yaw, input.pitch);
    const lookV = v3(look[0], look[1], look[2]);
    const cam = view.camera;
    let charge = 0;
    const human = agentPos(0);
    const bodyPose = body ?? { from: 'lying', to: 'lying', progress: 1, yaw: 0 };
    const at: [number, number, number] = [human.x, human.y, human.z];
    const eyeArr = humanPoint(at, bodyPose, 'eye');
    const eye = v3(eyeArr[0], eyeArr[1], eyeArr[2]);
    const ls = humanPoint(at, bodyPose, 'leftShoulder');
    const rs = humanPoint(at, bodyPose, 'rightShoulder');
    actors.setHumanBody(
      0,
      humanPoint(at, bodyPose, 'head'),
      [(ls[0] + rs[0]) / 2, (ls[1] + rs[1]) / 2, (ls[2] + rs[2]) / 2],
      humanPoint(at, bodyPose, 'hips'),
    );
    if (match && match.lights !== lightsShown) {
      lightsShown = match.lights;
      view.setLights(match.lights);
      document.body.dataset['lights'] = match.lights;
    }

    if (inGame && role === 'fly' && next) {
      const flyPos = agentPos(1);
      const landed = (fly?.mode ?? 0) === FLY_LANDED;
      const cmd = encodeCommand(
        device === 'pad' && p
          ? flyCommandFromPad(p, look, landed, assistOff)
          : flyCommandFrom({ keys: input.keys, look, landed, assistOff }),
      );
      if (playing) send({ type: 'command', agent: 1, command: cmd }, [cmd.buffer]);
      const pose = followCamera(BOXES, flyPos, lookV, camera, FLY_RIG, 0.003);
      cam.position.set(pose.eye.x, pose.eye.y, pose.eye.z);
      cam.lookAt(pose.target.x, pose.target.y, pose.target.z);
      actors.setHeadVisible(true);
    } else if (inGame && role === 'human' && next) {
      const pose = followCamera(BOXES, eye, lookV, camera, HUMAN_RIG);
      cam.position.set(pose.eye.x, pose.eye.y, pose.eye.z);
      cam.lookAt(pose.target.x, pose.target.y, pose.target.z);
      actors.setHeadVisible(camera === 'third');
      // Aim where the crosshair ray meets the room within the aim range (wheel, LB/RB).
      const extra = vDist(pose.eye, eye);
      const ray = vMad(v3(0, 0, 0), lookV, aimRange + extra);
      const hit = sweepSphere(BOXES, pose.eye, ray, 0);
      const aim = hit
        ? vMad(pose.eye, ray, hit.t)
        : vMad(pose.eye, lookV, Math.min(aimRange, 0.7) + extra);
      const rel = vSub(aim, human);
      const aimRel: [number, number, number] = [rel.x, rel.y, rel.z];
      let cmdObj: HumanCommand;
      if (device === 'pad' && p) {
        cmdObj = humanCommandFromPad(p, pad, aimRel);
        charge = Math.max(pad.strike(0).charge ?? 0, pad.strike(1).charge ?? 0);
      } else {
        const left = input.button(0);
        const right = input.button(1);
        const held = Math.max(left.heldMs, right.heldMs);
        charge = held > 0 ? Math.min(1, held / 600) : 0;
        const keys = humanKeysDown(input.keys);
        cmdObj = humanCommandFrom({
          aim: aimRel,
          left,
          right,
          sitUp: keys.sitUp,
          clapSeq: input.hands.clapSeq,
          grabLeft: input.hands.grabbing(0),
          grabRight: input.hands.grabbing(1),
          wave: keys.wave,
          crouch: keys.crouch,
          interact: keys.interact,
          move: keys.move,
          // Standing, the body turns to where the camera looks.
          yaw: input.yaw,
        });
      }
      const cmd = encodeCommand(cmdObj);
      if (playing) send({ type: 'command', agent: 0, command: cmd }, [cmd.buffer]);
    } else {
      // Menu: slow orbit around the room.
      const a = now / 9000;
      const c = vAdd(v3(0.2, 1.7, -0.4), v3(Math.sin(a) * 1.3, 0, Math.cos(a) * 1.3));
      cam.position.set(c.x, c.y, c.z);
      cam.lookAt(0.4, 0.6, -1.2);
    }

    // HUD.
    show(crosshair, inGame && role === 'human');
    show(chargeBar, inGame && role === 'human' && charge > 0);
    chargeFill.style.width = `${Math.round(charge * 100)}%`;
    show(staminaBar, inGame && role === 'fly' && fly !== null);
    if (fly) {
      staminaFill.style.width = `${Math.round(fly.stamina)}%`;
      staminaBar.dataset['exhausted'] = String(fly.exhausted);
      staminaBar.title = `Thể lực ${Math.round(fly.stamina)}`;
    }
    const counting = mode === 'match' && match?.phase === 'countdown';
    show(hudCountdown, counting);
    // For tests on slow machines: the countdown was drawn at least once this match.
    if (counting) document.body.dataset['countdownShown'] = 'true';
    if (counting && match)
      hudCountdown.textContent = String(Math.max(1, Math.ceil(match.countdownTicks / SIM_HZ)));
    show(hudClock, mode === 'match' && match !== null && match.phase !== 'none');
    if (match) hudClock.textContent = clock(match.ticksLeft);
    let hint = '';
    const sw = match && match.switchHint >= 0 ? MAP.switches[match.switchHint] : undefined;
    if (inGame && role === 'human' && body && body.to === 'lying')
      hint = device === 'pad' ? 'Bấm A để ngồi dậy' : 'Bấm Space để ngồi dậy';
    else if (inGame && role === 'human' && body && body.to === 'sitting' && body.progress >= 1)
      hint = device === 'pad' ? 'Bấm A để đứng dậy' : 'Bấm Space để đứng dậy, WASD để đi';
    else if (inGame && role === 'human' && sw)
      hint = `${device === 'pad' ? 'D-pad lên' : 'E'}: bật tắt ${SWITCH_NAMES[sw.light] ?? 'đèn'}`;
    else if (inGame && role === 'fly' && fly?.exhausted) hint = 'Hết thể lực, chưa tăng tốc được';
    hudHint.textContent = hint;
    show(hudHint, hint !== '');
    if (now > toastUntil) toast.textContent = '';

    view.render();
    const sorted = [...frameTimes].sort((x, y) => x - y);
    const avg = frameTimes.reduce((s, v) => s + v, 0) / Math.max(1, frameTimes.length);
    const p99 = sorted[Math.floor(sorted.length * 0.99)] ?? 0;
    const tick = next ? next[0] : 0;
    const lines = [
      `${view.backend} · ${avg.toFixed(1)} ms/frame (p99 ${p99.toFixed(1)} ms)`,
      `tick ${tick} · hash ${lastHash.toString(16).padStart(8, '0')} · seed ${seed}`,
    ];
    if (inGame) {
      lines.push(
        `${device === 'pad' ? 'tay cầm' : 'bàn phím, chuột'} · camera ${camera === 'first' ? 'thứ nhất' : 'thứ ba'}`,
      );
    }
    if (inGame && fly) {
      const line = `ruồi: ${FLY_MODE_NAMES[fly.mode] ?? ''} · thể lực ${Math.round(fly.stamina)} · đã ăn ${fly.meals}`;
      lines.push(role === 'fly' ? `${line} · hỗ trợ bay ${assistOff ? 'tắt' : 'bật'}` : line);
    }
    if (inGame && role === 'human') lines.push(`tầm nhắm ${aimRange.toFixed(2)} m`);
    status.textContent = lines.join('\n');
    // Ready once the first world frame is drawn and every shader in the scene is compiled, so a
    // slow machine compiles before the menu takes clicks instead of freezing the countdown.
    if (!readyStarted && next && agentsNow.length > 0) {
      readyStarted = true;
      view.renderer
        .compileAsync(view.scene, view.camera)
        .catch((err: unknown) => console.warn('shader precompile failed', err))
        .finally(() => {
          document.body.dataset['ready'] = 'true';
        });
    }
    requestAnimationFrame(frame);
  };
  let readyStarted = false;
  requestAnimationFrame(frame);
}

boot().catch((err: unknown) => {
  const message = err instanceof Error ? err.message : String(err);
  const status = document.querySelector('#status');
  if (status) status.textContent = `Không khởi động được: ${message}`;
  console.error(err);
});
