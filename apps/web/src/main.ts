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
  vDist,
  vMad,
  type AgentSpec,
  type HumanCommand,
  type PoseMatch,
  type SimEvent,
  type V3,
  type Vec3,
} from '@hvf/core';
import {
  AIM_RANGE_MAX,
  AIM_RANGE_MIN,
  GamepadTracker,
  KeyboardMouse,
  PAD,
  STICK_DEADZONE,
  assistAim,
  humanCommandFromTouch,
  flyCommandFrom,
  flyCommandFromPad,
  humanCommandFrom,
  humanCommandFromPad,
  humanKeysDown,
  lookVector,
  withHumanGaze,
  type PadState,
} from '@hvf/input';
import { humanShotCamera } from '@hvf/cinematic';
import { BEDROOM_GRAYBOX, toStaticBoxes } from '@hvf/maps';
import {
  FLY_RIG,
  HUMAN_RIG,
  addBedroom,
  createBlanketView,
  backendFromQuery,
  createActorViews,
  loadActorModels,
  createPropViews,
  createGameRenderer,
  followCamera,
  interpolateSnapshots,
  type CameraMode,
} from '@hvf/render';
import type { FromWorker, MatchHud, MatchSummary, ToWorker } from '@hvf/sim';
import {
  DynamicResolution,
  FrameLimiter,
  PRESETS,
  choosePreset,
  isPresetName,
  lighterPreset,
  pixelRatioFor,
  type QualityPreset,
} from './quality-presets.ts';
import { createTouchUi, visibleFlyTargets } from './touch-ui.ts';
import { buzzDirection } from '@hvf/audio/direction';
import {
  emptyPlayLog,
  frameStats,
  logError,
  logEvent,
  markHintSeen,
  recordMatch,
  serializePlayLog,
  type Difficulty,
  type PlayLogMatch,
  type Settings,
} from '@hvf/sim/rules';
import licensesMarkdown from '../../../assets/LICENSES.md?raw';
import { t, type StringKey } from './l10n/index.ts';
import { createSaveStore, openIndexedDb } from './save/store.ts';
import { scaleLook, uiFontPercent, mouseRate, fpsCap } from './ui/apply-settings.ts';
import { SubtitleTracker } from './ui/subtitles.ts';
import { createHud } from './ui/hud.ts';
import { h } from './ui/dom.ts';
import { MatchHints } from './ui/hints.ts';
import { createSkillHud, skillControl } from './ui/fly-skills.ts';
import { themeCss } from './ui/theme.ts';
import { INITIAL_FLOW, nextFlow, type FlowEvent, type FlowState } from './ui/flow.ts';
import { mergeBindings } from './ui/keybinds.ts';
import { navAction, moveFocus, adjustSetting } from './ui/pad-nav.ts';
import { buildResultView } from './ui/result-view.ts';
import { createScreens, type MatchChoice, type ScreensHost } from './ui/screens.ts';
import './ui/styles.css';
import './ui/moon.css';
import './ui/secondary.css';
import { AudioEngine } from '@hvf/audio';
import { AudioHost } from './audio-host.ts';
import { CameraShake, shakeOf } from './camera-shake.ts';
import { ScreenFeel } from './screen-feel.ts';
import type { ClipMessage, CinematicSettingMessage } from './cinematic-messages.ts';
import {
  CinematicPlayback,
  SKIP_GRACE_SECONDS,
  createCinematicOverlay,
} from './cinematic-playback.ts';
import { FINALE_SECONDS, HumanActs } from './human-acts.ts';
import {
  DEFAULT_MATCH_SECONDS,
  DETERMINISM_GOLDEN,
  PHASE0_HUMAN_SPAWN,
  humanPoint,
  type MatchDuration,
} from '@hvf/sim/shared';

/**
 * Browser shell for matches and the sandbox. Player controls go to the worker as commands.
 * Cameras, HUD and effects follow its snapshots, including the species and ability timers.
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
const flyModeName = (mode: number): string => t(`fly.mode.${mode}` as StringKey);
const switchName = (light: string): string =>
  t(
    light === 'ceiling'
      ? 'switch.ceiling'
      : light === 'nightlight'
        ? 'switch.nightlight'
        : 'switch.default',
  );
const propKey = (prop: string): StringKey =>
  prop === 'lamp'
    ? 'prop.lamp'
    : prop === 'glass'
      ? 'prop.glass'
      : prop === 'mobile'
        ? 'prop.mobile'
        : 'prop.default';
/** Set once the screens exist: shows the error screen for a crash (MVP-DATA-01). */
let fatalHandler: ((message: string) => void) | null = null;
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
  const theme = document.createElement('style');
  theme.textContent = themeCss();
  document.head.append(theme);
  const canvas = el<HTMLCanvasElement>('game');
  const status = el<HTMLDivElement>('status');
  const showDiagnostics = new URLSearchParams(location.search).has('debug');
  const toast = el<HTMLDivElement>('toast');
  const crosshair = el<HTMLDivElement>('crosshair');
  const chargeBar = el<HTMLDivElement>('charge');
  const chargeFill = chargeBar.firstElementChild as HTMLDivElement;
  const chargeLabel = chargeBar.lastElementChild as HTMLSpanElement;
  chargeLabel.textContent = t('hud.charge');
  const hudClock = el<HTMLDivElement>('clock');
  const hudCountdown = el<HTMLDivElement>('countdown');
  const hudHint = el<HTMLDivElement>('hint');
  const staminaBar = el<HTMLDivElement>('stamina');
  const staminaFill = staminaBar.firstElementChild as HTMLDivElement;
  const staminaLabel = staminaBar.lastElementChild as HTMLSpanElement;
  const skipHint = el<HTMLDivElement>('skip-cinematic');
  const loadingBar = el<HTMLDivElement>('loading-bar');
  const loadingText = el<HTMLParagraphElement>('loading-text');
  el<HTMLElement>('room-title').textContent = t('load.room');
  el<HTMLDivElement>('rotate').textContent = t('rotate.text');
  const loadStep = (fraction: number, key: StringKey): void => {
    loadingBar.style.width = `${Math.round(fraction * 100)}%`;
    loadingText.textContent = t(key);
  };
  loadStep(0.1, 'load.text');
  // Local save (MVP-SAVE-01): never blocks the game; damaged data is reset and reported.
  const store = createSaveStore(await openIndexedDb());
  const loaded = await store.load();
  let saveData = loaded.data;
  const playLog = emptyPlayLog();
  const hudRoot = el<HTMLDivElement>('hud-root');
  const hud = createHud(hudRoot);
  const showSkill = createSkillHud(hudRoot);
  // No WebGL 2 and no WebGPU: say so in words instead of leaving a blank page (MVP-FLOW-01).
  const hasGl2 = document.createElement('canvas').getContext('webgl2') !== null;
  if (!hasGl2 && !('gpu' in navigator)) throw new Error(t('error.webgl'));

  loadStep(0.3, 'load.step.renderer');
  const urlBackend = backendFromQuery(location.search);
  const view = await createGameRenderer(
    canvas,
    urlBackend !== 'auto' ? urlBackend : saveData.settings.backend,
  );
  loadStep(0.55, 'load.step.sim');
  const bedroom = addBedroom(view.scene, MAP);
  const showBlanket = createBlanketView(bedroom.room);
  const propViews = createPropViews(view.scene, MAP, bedroom.room);
  loadStep(0.65, 'load.step.actors');
  const actors = createActorViews(
    view.scene,
    await loadActorModels(async (file) => {
      const response = await fetch(`./models/${file}`);
      if (!response.ok) throw new Error(`models/${file}: HTTP ${response.status}`);
      return response.arrayBuffer();
    }),
  );
  const wideMenu = matchMedia('(min-width: 48rem) and (min-aspect-ratio: 4/3)');
  // Audio (MVP-AUD-01..04): the engine starts on the first click, key or touch.
  const audioEngine = new AudioEngine();
  audioEngine.setSurfaces(MAP.surfaces);
  const audio = new AudioHost(audioEngine);
  audio.listenForGesture(window);
  // Cinematics (MVP-CINE-01, 02): the worker sends a clip; any input skips it after a short grace.
  const cinema = new CinematicPlayback(BOXES);
  const showCinemaText = createCinematicOverlay(document.body);
  let deferredResult: MatchSummary | undefined;
  /** When the human started to celebrate or give up; the result screen waits for it. */
  let finaleAt: number | null = null;
  let cinemaStopsSim = false;
  let cinemaSeed = 0;
  let skipRequested = false;
  let padWasDown = false;
  for (const type of ['keydown', 'pointerdown', 'touchstart'] as const)
    addEventListener(type, (ev) => {
      if ((cinema.active || finaleAt !== null) && !(ev instanceof KeyboardEvent && ev.repeat))
        skipRequested = true;
    });
  let lightsShown = '';
  // Quality preset (MVP-PERF-02): Mobile on a touch-first device, else High; ?quality= overrides.
  let quality: QualityPreset = choosePreset(location.search, {
    coarsePointer: matchMedia('(pointer: coarse)').matches,
  });
  let frameLimiter = new FrameLimiter(quality.targetFps);
  let dynRes = new DynamicResolution(quality);
  /** The lighter preset that Auto settled on after this computer could not keep up. */
  let autoPreset: QualityPreset | undefined;
  const fit = (): void =>
    view.resize(
      canvas.clientWidth,
      canvas.clientHeight,
      pixelRatioFor(
        quality,
        devicePixelRatio,
        saveData.settings.dynamicResolution ? dynRes.scale : 1,
      ),
    );
  document.body.dataset['quality'] = quality.name;
  addEventListener('resize', fit);
  fit();
  document.body.dataset['backend'] = view.backend;

  const worker = new Worker(new URL('./worker/sim.worker.ts', import.meta.url), { type: 'module' });
  const send = (msg: ToWorker | CinematicSettingMessage, transfer: Transferable[] = []): void =>
    worker.postMessage(
      msg.type === 'start' ? { ...msg, maxDynamicProps: quality.maxDynamicProps } : msg,
      transfer,
    );
  const input = new KeyboardMouse(canvas);
  const pad = new GamepadTracker();
  const touch = createTouchUi();
  touch.onPause = () => {
    if (mode !== 'menu') setPaused(!paused);
  };
  let touchYaw = 0;
  let touchPitch = 0;
  let flyTouchYaw = 0;
  let flyTouchPitch = 0;
  let flyPrev: readonly Vec3[] = [];
  let skillSeq = 0;
  let device: 'kbm' | 'pad' | 'touch' = 'kbm';
  let padActivity = 0;

  let mode: Mode = 'menu';
  let role: Role = 'fly';
  let duration: MatchDuration = DEFAULT_MATCH_SECONDS;
  let seed = 0;
  let camera: CameraMode = 'third';
  let assistOff = !saveData.settings.flightAssist;
  let halo = true;
  let flyPreset = 'nightstand';
  let paused = false;
  let hadLock = false;
  let aimRange = AIM_RANGE_MAX;
  let ended = false;
  let winner: 'human' | 'fly' | null = null;
  const acts = new HumanActs();

  let prev: Float32Array | undefined;
  let next: Float32Array | undefined;
  let prevPose: Float32Array | undefined;
  let nextPose: Float32Array | undefined;
  let nextAt = 0;
  let lastHash = 0;
  let toastUntil = 0;
  const frameTimes: number[] = [];

  function setText(node: HTMLElement, value: string): void {
    if (node.textContent !== value) node.textContent = value;
  }

  function say(text: string, ms = 1800): void {
    toast.textContent = text;
    toastUntil = performance.now() + ms;
  }

  function show(e: HTMLElement, on: boolean): void {
    e.style.display = on ? '' : 'none';
  }

  // --- Screens, settings and save (MVP-FLOW, MVP-UI-03/04, MVP-SAVE-01) ---------------------------
  const settings = (): Settings => saveData.settings;
  let flow: FlowState = INITIAL_FLOW;
  let lastChoice: MatchChoice = { ...saveData.lastMatch };
  let cameraChoice: 'first' | 'third' | null = lastChoice.camera;
  let difficulty: Difficulty = lastChoice.difficulty;
  let lastHud: MatchHud | null = null;
  let subtitles = new SubtitleTracker();
  let hints = new MatchHints();
  let currentLog: PlayLogMatch | null = null;
  let bindings = mergeBindings(settings().keyBindings);
  const shake = new CameraShake();
  const feel = new ScreenFeel();
  let flySpeed = 0;
  let flyWas: V3 | null = null;
  const settingsListeners: Array<(s: Settings) => void> = [
    (s) => audio.applyVolumes(s.volume),
    (s) => (shake.enabled = s.cameraShake && !s.reduceMotion),
  ];

  // A single counter across devices prevents a switch of controller from causing a second use.
  function requestSkill(): void {
    if (mode !== 'match' || role !== 'fly' || paused || ended || cinema.active) return;
    if (!nextPose || readPoseMatch(nextPose).phase !== 'playing') return;
    skillSeq = (skillSeq + 1) & 0x7fff;
  }
  input.onPress = (code) => {
    // A quick tap can start and end between two frames on slower devices.
    if (code === 'Escape') {
      setPaused(true);
      return;
    }
    if (bindings.fly.skill.includes(code)) requestSkill();
  };
  touch.fly.onSkill = requestSkill;

  function applySettings(): void {
    const s = settings();
    if (!s.subtitles) hud.setSubtitle(null);
    send({ type: 'cinematic-setting', setting: s.cinematics });
    document.documentElement.style.setProperty('--text-scale', String(uiFontPercent(s) / 100));
    document.body.dataset['reduceMotion'] = String(s.reduceMotion);
    document.body.dataset['cameraShake'] = String(s.cameraShake && !s.reduceMotion);
    input.sensitivity = mouseRate(s);
    bindings = mergeBindings(s.keyBindings);
    hud.setRingEnabled(s.buzzDirectionRing);
    applyQuality();
    for (const f of settingsListeners) f(s);
  }

  const urlPreset = new URLSearchParams(location.search).get('quality');

  function applyQuality(): void {
    const s = settings();
    const fixed = s.preset !== 'auto' && !isPresetName(urlPreset) ? PRESETS[s.preset] : undefined;
    quality =
      fixed ??
      autoPreset ??
      choosePreset(location.search, { coarsePointer: matchMedia('(pointer: coarse)').matches });
    view.setEffects(quality);
    frameLimiter = new FrameLimiter(fpsCap(s, quality.targetFps));
    dynRes = new DynamicResolution(quality);
    document.body.dataset['quality'] = quality.name;
    fit();
  }

  function persist(): void {
    void store.save(saveData);
  }

  function downloadLog(): void {
    const blob = new Blob([serializePlayLog(playLog)], { type: 'application/json' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = 'hvf-log.json';
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  }

  function go(e: FlowEvent): void {
    flow = nextFlow(flow, e);
    const s = flow.screen;
    if (s === 'match') screens.show(null);
    else if (s === 'loading') screens.show(null);
    else if (s !== 'result') screens.show(s);
  }

  function setPaused(p: boolean): void {
    if (mode === 'menu' || ended || p === paused || flow.screen === 'error') return;
    // While Settings is open from the pause menu only its Back button leaves.
    if (flow.screen === 'settings') return;
    paused = p;
    send({ type: p ? 'pause' : 'resume' });
    go(p ? 'pause' : 'resume');
    document.body.dataset['paused'] = String(p);
    if (p && document.pointerLockElement) document.exitPointerLock();
  }

  function begin(m: Exclude<Mode, 'menu'>): void {
    audio.resetMatch();
    mode = m;
    status.textContent = '';
    ended = false;
    winner = null;
    acts.reset();
    paused = false;
    document.body.dataset['paused'] = 'false';
    delete document.body.dataset['result'];
    delete document.body.dataset['countdownShown'];
    flow = { screen: 'match', returnTo: 'title' };
    screens.show(null);
    // A focused menu button would take Space as a click.
    if (document.activeElement instanceof HTMLElement) document.activeElement.blur();
    prev = next = prevPose = nextPose = undefined;
    skillSeq = 0;
    flyPrev = [];
    lastHud = null;
    seed = newSeed();
    hints = new MatchHints();
    hud.setSubtitle(null);
    hud.reset();
    toast.textContent = '';
    document.body.dataset['seed'] = String(seed);
    camera = cameraChoice ?? (role === 'human' ? settings().cameraHuman : settings().cameraFly);
    clearCinematic();
    send({ type: 'cinematic-setting', setting: settings().cinematics });
    subtitles = new SubtitleTracker();
    const species = lastChoice.species ?? 'housefly';
    currentLog = {
      seed,
      role,
      species,
      difficulty,
      durationSeconds: duration,
      events: [],
      frameTimeMs: { avg: 0, p99: 0, frames: 0 },
      summary: null,
    };
    if (m === 'match') {
      playLog.matches.push(currentLog);
      if (playLog.matches.length > 20) playLog.matches.shift();
      send({
        type: 'start',
        mode: 'match',
        seed,
        mapId: MAP.id,
        playerRole: role,
        species,
        durationSeconds: duration,
        difficulty,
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
      input.yaw = m === 'match' ? 0.9 : 0.77;
      input.pitch = m === 'match' ? 0.35 : -1.11;
    } else {
      input.yaw = 0;
      input.pitch = -0.1;
    }
    lastPitch = input.pitch;
    // Pointer lock prevents the touch overlay from capturing an active finger.
    if (!touch.enabled()) input.lock();
  }

  function toTitle(): void {
    clearCinematic();
    mode = 'menu';
    ended = false;
    winner = null;
    acts.reset();
    paused = false;
    flow = { screen: 'title', returnTo: 'title' };
    screens.show('title');
    if (document.pointerLockElement) document.exitPointerLock();
    // The menu room keeps running behind the screens.
    startMenuRoom();
  }

  function onMatchEnded(e: Extract<SimEvent, { type: 'MatchEnded' }>): void {
    if (mode !== 'match') return;
    ended = true;
    winner = e.winner;
    document.body.dataset['result'] = `${e.winner}:${e.reason}`;
    if (document.pointerLockElement) document.exitPointerLock();
  }

  /** The sim's summary of the finished match: score, result screen, high score, totals. */
  function onResult(summary: MatchSummary): void {
    if (mode !== 'match') return;
    const view = buildResultView(summary, role, saveData);
    const rec = recordMatch(saveData, {
      role,
      difficulty: summary.difficulty,
      durationSeconds: summary.durationSeconds,
      won: view.won,
      score: view.score.total,
      hits: summary.stats.hits,
      misses: summary.stats.misses,
      nearMisses: summary.stats.nearMisses,
      playSeconds: Math.floor(summary.stats.playTicks / SIM_HZ),
      pranks: summary.tricks[role].pranks.filter((p) => p.status === 'done').map((p) => p.id),
    });
    saveData = rec.data;
    persist();
    if (currentLog) {
      currentLog.summary = summary;
      currentLog.frameTimeMs = frameStats(frameTimes);
    }
    ended = true;
    flow = nextFlow({ screen: 'match', returnTo: 'title' }, 'matchEnded');
    screens.showResult(view);
    document.body.dataset['score'] = String(view.score.total);
    show(hudClock, false);
  }

  function clearCinematic(): void {
    cinema.stop();
    cinemaStopsSim = false;
    deferredResult = undefined;
    finaleAt = null;
    skipRequested = false;
    delete document.body.dataset['cinematic'];
    showCinemaText(null);
  }

  function describe(e: SimEvent): string | null {
    const human = role === 'human';
    switch (e.type) {
      case 'HitConfirmed':
        return t(`event.hit.${e.rule}` as StringKey);
      case 'FlyStunned':
        return t(`event.stun.${e.cause}` as StringKey);
      case 'FlyCaught':
        return t(human ? 'event.caught.human' : 'event.caught.fly');
      case 'FlyEscaped':
        return t('event.escaped');
      case 'HandPain':
        return human ? t('event.handPain') : null;
      case 'SelfSlap':
        return t('event.selfSlap');
      case 'PropBroken':
        return t(propKey(e.prop));
      case 'LightChanged':
        return t(e.on ? 'event.light.on' : 'event.light.off', { light: switchName(e.light) });
      case 'NearMiss':
        return t('event.nearMiss', { mm: (e.distanceM * 1000).toFixed(1) });
      case 'FlyLanded':
        return human ? null : t('event.landed');
      case 'FlyAte':
        return human ? null : t('event.ate');
      case 'FlyBuzzed':
        return human ? null : t('event.buzzed');
      case 'FlySkillUsed':
        return human ? null : t(`skill.${e.species}`);
      case 'FlyArmorBroken':
        return t('event.armorBroken');
      case 'HandImpact':
        // Surface names and speeds are for tuning, not for players.
        return human && showDiagnostics
          ? t('event.impact', { surface: e.surfaceId, speed: e.speed.toFixed(1) })
          : null;
      case 'HumanPosture':
        return human
          ? e.posture === 'sitting'
            ? t('event.sat')
            : e.posture === 'standing'
              ? t('event.stood')
              : null
          : null;
      case 'MatchStarted':
        return t('event.started');
      case 'RageEnded':
        return e.outcome === 'exhausted' ? t('event.rageEnded.exhausted') : null;
      case 'EpicFail':
        return human ? t('event.epicFail') : null;
      default:
        return null;
    }
  }

  function startCinematic(clip: ClipMessage['clip']): void {
    cinema.start(clip);
    cinemaSeed = seed;
    document.body.dataset['cinematic'] = clip.kind;
    // The live match waits while the replay plays (singleplayer): worker paused, clock stopped.
    cinemaStopsSim = true;
  }

  function finishCinematic(): void {
    cinemaStopsSim = false;
    send({ type: 'cinematicDone' });
    delete document.body.dataset['cinematic'];
    // Kill Cam first, then the finale, then the result screen.
    if (deferredResult) finaleAt = performance.now();
  }

  worker.onmessage = (e: MessageEvent<FromWorker | ClipMessage>) => {
    const msg = e.data;
    if (msg.type === 'clip') {
      // Only while a game is on: a clip that arrives after going back to the menu is dropped.
      if (mode !== 'menu' && msg.seed === seed) startCinematic(msg.clip);
      return;
    }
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
        if (mode === 'match' && currentLog) logEvent(currentLog, ev);
        if (mode === 'match' && role === 'human') hints.observe(ev);
        const text = describe(ev);
        if (text && mode !== 'menu') say(text);
        if (settings().subtitles && mode === 'match') {
          const sub = subtitles.offer(ev);
          if (sub) hud.setSubtitle(sub);
        }
        if (ev.type === 'HitConfirmed')
          document.body.dataset['hits'] = String(Number(document.body.dataset['hits'] ?? 0) + 1);
        if (ev.type === 'RageEntered' && mode === 'match') say(t('event.rage'), 2500);
        const jolt = mode === 'menu' ? 0 : shakeOf(ev, role);
        if (jolt > 0) shake.kick(performance.now(), jolt);
        if (mode === 'match') {
          hud.onEvent(ev, role);
          if (ev.type === 'ComboAct' && ev.role === role) audio.chime('combo', ev.level);
          if (ev.type === 'PrankDone' && ev.role === role) audio.chime('prank');
        }
        acts.onEvent(ev, performance.now() / 1000);
        if (ev.type === 'MatchEnded') onMatchEnded(ev);
      }
      audio.onEvents(msg.events);
    } else if (msg.type === 'hud') {
      lastHud = msg.hud;
    } else if (msg.type === 'result') {
      deferredResult = msg.summary;
      if (!cinema.active) finaleAt = performance.now();
    } else if (msg.type === 'selftest') {
      document.body.dataset['selftestHash'] = String(msg.hash);
      document.body.dataset['selftestExpected'] = String(DETERMINISM_GOLDEN.hash);
    } else if (msg.type === 'error') {
      fatalHandler?.(t('status.simError', { message: msg.message }));
      console.error(msg.message);
    }
  };
  worker.onerror = (e) => fatalHandler?.(t('status.simError', { message: e.message }));

  const screensHost: ScreensHost = {
    save: () => saveData,
    device: () => (touch.enabled() && device !== 'pad' ? 'touch' : device),
    setSettings(s) {
      if (s.flightAssist !== saveData.settings.flightAssist) assistOff = !s.flightAssist;
      saveData = { ...saveData, settings: s };
      applySettings();
      persist();
    },
    choose(c) {
      lastChoice = c;
      role = c.role;
      duration = c.durationSeconds as MatchDuration;
      difficulty = c.difficulty;
      cameraChoice = c.camera;
      saveData = { ...saveData, lastMatch: { ...c } };
      persist();
    },
    go(to) {
      switch (to) {
        case 'play':
          go('play');
          break;
        case 'tutorial':
          go('openTutorial');
          break;
        case 'hosting':
          go('openHosting');
          break;
        case 'previewLobby':
          go('previewLobby');
          break;
        case 'about':
          go('openAbout');
          break;
        case 'settings':
          go('openSettings');
          break;
        case 'back':
          go('back');
          break;
        case 'start':
          begin('match');
          break;
        case 'resume':
          setPaused(false);
          if (!touch.enabled()) input.lock();
          break;
        case 'restart':
          begin(mode === 'sandbox' ? 'sandbox' : 'match');
          break;
        case 'replay':
          begin('match');
          break;
        case 'swapRole':
          role = role === 'human' ? 'fly' : 'human';
          lastChoice = { ...lastChoice, role };
          cameraChoice = null;
          begin('match');
          break;
        case 'toSetup':
          go('toSetup');
          break;
        case 'toTitle':
          toTitle();
          break;
      }
    },
    confirmReload() {
      const ok = confirm(t('settings.reloadAsk'));
      if (ok) setTimeout(() => location.reload(), 300);
      return ok;
    },
    exportLog: downloadLog,
  };
  const screens = createScreens(screensHost, licensesMarkdown);
  el<HTMLDivElement>('screens-root').replaceWith(screens.root);
  screens.show(null);
  applySettings();
  fatalHandler = (message) => {
    if (flow.screen === 'error') return;
    flow = nextFlow(flow, 'fatal');
    worker.terminate();
    if (document.pointerLockElement) document.exitPointerLock();
    touch.setRole(null);
    hudRoot.hidden = true;
    el<HTMLDivElement>('loading').style.display = 'none';
    logError(playLog, message);
    screens.showError(t('error.runtime', { message }), () => location.reload());
  };

  // The Phase 0 strike sandbox stays reachable for development: open with ?sandbox, press F9.
  if (new URLSearchParams(location.search).has('sandbox')) {
    document.addEventListener('keydown', (e) => {
      if (e.code === 'F9' && mode === 'menu') {
        role = 'human';
        begin('sandbox');
      }
    });
  }

  canvas.addEventListener('click', () => {
    if (mode !== 'menu' && !paused && !ended && !touch.enabled()) input.lock();
  });
  // MVP-FLOW-05 basics: pause when the tab is hidden or the mouse lock is lost (Esc).
  document.addEventListener('pointerlockchange', () => {
    if (input.locked) hadLock = true;
    else if (hadLock && mode !== 'menu' && !ended) setPaused(true);
  });
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) setPaused(true);
  });
  // MVP-FLOW-05: also pause when the window loses focus or the gamepad is unplugged.
  addEventListener('blur', () => setPaused(true));
  addEventListener('gamepaddisconnected', () => setPaused(true));
  // MVP-FLOW-01: a phone held upright shows the rotate prompt; the match pauses and carries on
  // by itself when the phone is turned.
  const portrait = matchMedia('(orientation: portrait) and (pointer: coarse)');
  let pausedByRotation = false;
  portrait.addEventListener('change', () => {
    if (portrait.matches && mode !== 'menu' && !paused && !ended) {
      pausedByRotation = true;
      setPaused(true);
    } else if (!portrait.matches && pausedByRotation) {
      pausedByRotation = false;
      setPaused(false);
    }
  });
  // Crashes are written to the local log and shown with a reload button (MVP-DATA-01).
  addEventListener('error', (e) => fatalHandler?.(e.message));
  addEventListener('unhandledrejection', (e) =>
    fatalHandler?.(e.reason instanceof Error ? e.reason.message : String(e.reason)),
  );

  if (new URLSearchParams(location.search).has('selftest')) {
    send({ type: 'selftest', seed: DETERMINISM_GOLDEN.seed, ticks: DETERMINISM_GOLDEN.ticks });
  }

  // Menu background: a free room with the fly hovering and the human asleep.
  function startMenuRoom(): void {
    prev = next = prevPose = nextPose = undefined;
    lastHud = null;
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
  }
  startMenuRoom();
  let lastPitch = input.pitch;

  let agentsNow: Float32Array = new Float32Array(0);
  let poseNow: Float32Array = new Float32Array(0);
  let lastFrame = performance.now();

  function agentPos(index: number): V3 {
    const o = 2 + index * 9;
    return v3(agentsNow[o + 2] ?? 0, agentsNow[o + 3] ?? 0, agentsNow[o + 4] ?? 0);
  }

  const frame = (now: number): void => {
    if (flow.screen === 'error') return;
    // Frame cap of the preset (30 fps on Mobile): skip the frames in between.
    if (!frameLimiter.accept(now)) {
      requestAnimationFrame(frame);
      return;
    }
    const dtMs = now - lastFrame;
    frameTimes.push(dtMs);
    // A second without a frame is a hidden window, not a slow graphics card.
    if (dtMs < 1000 && dynRes.push(dtMs)) fit();
    if (dynRes.struggling && settings().preset === 'auto' && !isPresetName(urlPreset)) {
      const lighter = lighterPreset(quality);
      if (lighter) {
        autoPreset = lighter;
        applyQuality();
      }
    }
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
    // Cinematic: draw the replayed clip instead of the live match until it ends or is skipped.
    const padNow = firstPad();
    const padDown = padNow !== null && padActive(padNow);
    // A new button press skips; a trigger still held from the strike does not.
    const skip = skipRequested || (padDown && !padWasDown);
    if (skip) cinema.skip();
    padWasDown = padDown;
    skipRequested = false;
    // A new match or the menu ends the replay of the old one at once.
    if (cinema.active && (mode === 'menu' || seed !== cinemaSeed)) cinema.stop();
    const shot = cinema.frame(dtMs / 1000);
    if (shot) {
      agentsNow = shot.agents;
      poseNow = shot.pose;
      actors.update(agentsNow, poseNow);
      propViews.update(poseNow);
    } else if (cinemaStopsSim) finishCinematic();
    const finale = finaleAt === null ? 0 : (performance.now() - finaleAt) / 1000;
    if (
      !shot &&
      deferredResult &&
      (finale >= FINALE_SECONDS || (skip && finale > SKIP_GRACE_SECONDS))
    ) {
      const summary = deferredResult;
      deferredResult = undefined;
      finaleAt = null;
      onResult(summary);
    }
    actors.setFlush(shot?.flush ?? 0);
    showCinemaText(
      shot?.overlay ??
        (shot && cinema.kind === 'epic-fail'
          ? t('event.epicFail')
          : shot && cinema.kind === 'rage'
            ? t('hud.rage.pending')
            : null),
    );
    const counts =
      poseNow.length > 0 ? poseCounts(poseNow) : { hands: 0, flies: 0, bodies: 0, props: 0 };
    const fly = counts.flies > 0 ? readPoseFly(poseNow, 0) : null;
    const body = counts.bodies > 0 ? readPoseBody(poseNow, 0) : null;
    showBlanket(body?.covered ?? false);
    const match: PoseMatch | null = poseNow.length > 0 ? readPoseMatch(poseNow) : null;

    // Gamepad (MVP-CTRL-02): whichever device was used last drives the player.
    const p = firstPad();
    // Invert Y for the mouse: what the mouse moved since the last frame (settings: Đảo trục Y).
    if (saveData.settings.invertY) input.pitch = scaleLook(lastPitch, input.pitch, 1, true);
    if (p) {
      const yaw0 = input.yaw;
      const pitch0 = input.pitch;
      pad.yaw = input.yaw;
      pad.pitch = input.pitch;
      pad.aimRange = aimRange;
      pad.update(p, dtMs / 1000);
      const k = saveData.settings.stickSensitivity;
      input.yaw = scaleLook(yaw0, pad.yaw, k);
      input.pitch = scaleLook(pitch0, pad.pitch, k, saveData.settings.invertY);
      aimRange = pad.aimRange;
      if (padActive(p)) padActivity = now;
    }
    // Touch (MVP-CTRL-03): its camera drag is added to the shared yaw and pitch.
    input.yaw += touch.human.yaw - touchYaw + (touch.fly.yaw - flyTouchYaw);
    input.pitch += touch.human.pitch - touchPitch + (touch.fly.pitch - flyTouchPitch);
    if (role === 'human') input.pitch = Math.max(-1.55, Math.min(1.55, input.pitch));
    touchYaw = touch.human.yaw;
    touchPitch = touch.human.pitch;
    flyTouchYaw = touch.fly.yaw;
    flyTouchPitch = touch.fly.pitch;
    lastPitch = input.pitch;
    const touchLast = touch.enabled() ? touch.lastActivity() : -1;
    touch.human.update(now);
    device =
      touchLast > Math.max(input.lastActivity, padActivity)
        ? 'touch'
        : p && padActivity > input.lastActivity
          ? 'pad'
          : 'kbm';
    document.body.dataset['device'] = device;

    const inGame = mode !== 'menu';
    const playing = inGame && !paused && !ended && !shot && !cinema.active;
    const touchPlay = playing && touch.enabled() && device !== 'pad';
    touch.setRole(touchPlay ? role : null);
    // Keys and buttons that act once per press.
    // Start on the pad toggles pause.
    if (p !== null && pad.justPressed(PAD.Start) && inGame) setPaused(!paused);
    // Menus with a gamepad (MVP-CTRL-02): D-pad moves, A presses, B goes back.
    if (p !== null && flow.screen !== 'match' && flow.screen !== 'loading') {
      const act = navAction((b) => pad.justPressed(b));
      const items = screens.items();
      const adjusted =
        (pad.justPressed(PAD.Left) || pad.justPressed(PAD.Right)) &&
        adjustSetting(document.activeElement, act === 'prev' ? -1 : 1);
      if (!adjusted && (act === 'next' || act === 'prev')) {
        const at = items.indexOf(document.activeElement as HTMLElement);
        items[moveFocus(at, items.length, act)]?.focus();
      } else if (act === 'activate') {
        (document.activeElement as HTMLElement | null)?.click();
      } else if (act === 'back') {
        if (flow.screen === 'paused') screensHost.go('resume');
        else if (flow.screen !== 'result') go('back');
      }
    }
    if (playing) {
      const camKey =
        (role === 'human' ? bindings.human.camera[0] : bindings.fly.camera[0]) ?? 'KeyV';
      if (input.pressed(camKey) || (p !== null && pad.justPressed(PAD.RS)))
        camera = camera === 'first' ? 'third' : 'first';
      if (input.pressed('KeyH')) actors.setFlyHalo((halo = !halo));
      if (input.pressed('KeyT')) {
        assistOff = !assistOff;
        say(t(assistOff ? 'toast.assist.off' : 'toast.assist.on'));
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
    actors.setAct(
      acts.pick({
        now: now / 1000,
        shot: shot && { kind: cinema.kind ?? '', elapsed: shot.elapsed },
        winner,
        lying: bodyPose.to === 'lying',
      }),
    );
    if (body)
      actors.setHumanBody(
        0,
        {
          head: humanPoint(at, bodyPose, 'head'),
          chest: [(ls[0] + rs[0]) / 2, (ls[1] + rs[1]) / 2, (ls[2] + rs[2]) / 2],
          hips: humanPoint(at, bodyPose, 'hips'),
        },
        body,
      );
    if (match && match.lights !== lightsShown) {
      lightsShown = match.lights;
      view.setLights(match.lights);
      bedroom.setLights(match.lights);
      document.body.dataset['lights'] = match.lights;
    }

    if (inGame && role === 'fly' && next) {
      const flyPos = agentPos(1);
      const landed = (fly?.mode ?? 0) === FLY_LANDED;
      if (playing && p && pad.justPressed(PAD.B)) requestSkill();
      const flyInput =
        device === 'touch'
          ? touch.fly.command(landed, assistOff, look)
          : device === 'pad' && p
            ? flyCommandFromPad(p, look, landed, assistOff)
            : flyCommandFrom({ keys: input.keys, look, landed, assistOff }, bindings.fly);
      const cmd = encodeCommand({ ...flyInput, skillSeq });
      if (playing) send({ type: 'command', agent: 1, command: cmd }, [cmd.buffer]);
      const pose = followCamera(BOXES, flyPos, lookV, camera, FLY_RIG, 0.003);
      const [sx, sy, sz] = shake.offset(performance.now());
      cam.position.set(pose.eye.x + sx, pose.eye.y + sy, pose.eye.z + sz);
      cam.lookAt(pose.target.x + sx, pose.target.y + sy, pose.target.z + sz);
      actors.setHeadVisible(true);
    } else if (inGame && role === 'human' && next) {
      const pose = followCamera(BOXES, eye, lookV, camera, HUMAN_RIG);
      const [sx, sy, sz] = shake.offset(performance.now());
      cam.position.set(pose.eye.x + sx, pose.eye.y + sy, pose.eye.z + sz);
      cam.lookAt(pose.target.x + sx, pose.target.y + sy, pose.target.z + sz);
      actors.setHeadVisible(camera === 'third');
      // Aim where the crosshair ray meets the room within the aim range (wheel, LB/RB).
      const extra = vDist(pose.eye, eye);
      const ray = vMad(v3(0, 0, 0), lookV, aimRange + extra);
      const hit = sweepSphere(BOXES, pose.eye, ray, 0);
      const aim = hit
        ? vMad(pose.eye, ray, hit.t)
        : vMad(pose.eye, lookV, Math.min(aimRange, 0.7) + extra);
      // Touch aim assist (MVP-CTRL-03): turns the hand toward the fly if it moves, never onto it.
      let aimed: Vec3 = [aim.x, aim.y, aim.z];
      if (device === 'touch' && settings().touchAimAssist) {
        const flyNow = visibleFlyTargets(fly, agentPos(1));
        const targets = flyNow.map((pos, index) => {
          const before = flyPrev[index];
          const speed = before
            ? Math.hypot(pos[0] - before[0], pos[1] - before[1], pos[2] - before[2]) /
              Math.max(1e-3, dtMs / 1000)
            : 0;
          return { pos, speed };
        });
        aimed = assistAim([pose.eye.x, pose.eye.y, pose.eye.z], aimed, targets);
        flyPrev = flyNow;
      }
      const aimRel: [number, number, number] = [
        aimed[0] - human.x,
        aimed[1] - human.y,
        aimed[2] - human.z,
      ];
      let cmdObj: HumanCommand;
      if (device === 'touch') {
        cmdObj = humanCommandFromTouch(touch.human, aimRel);
      } else if (device === 'pad' && p) {
        cmdObj = humanCommandFromPad(p, pad, aimRel);
        charge = Math.max(pad.strike(0).charge ?? 0, pad.strike(1).charge ?? 0);
      } else {
        const left = input.button(0);
        const right = input.button(1);
        const held = Math.max(left.heldMs, right.heldMs);
        charge = held > 0 ? Math.min(1, held / 600) : 0;
        const keys = humanKeysDown(input.keys, bindings.human);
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
        });
      }
      const cmd = encodeCommand(withHumanGaze(cmdObj, input));
      if (playing) send({ type: 'command', agent: 0, command: cmd }, [cmd.buffer]);
    } else {
      // Stay on the open side of the room, with both the desk and bed in shot.
      const drift = settings().reduceMotion ? 0 : Math.sin(now / 9000);
      const title = document.body.dataset['screen'] === 'title';
      if (title && cam.aspect <= 1) {
        // Frame the print and headboard above the controls on portrait screens.
        cam.position.set(0.62 + 0.18 * drift, 1.2, 1.69);
        cam.lookAt(0, 0.25, -1.96);
      } else {
        const wideTitle = title && wideMenu.matches;
        cam.position.set(1.1 + 0.18 * drift, 1.2, 1.57 - 0.12 * drift);
        cam.lookAt(wideTitle ? -1.41 : -0.43, 1.1, wideTitle ? -0.7 : -1.03);
      }
    }

    // The live HUD yields to playback, pause and the final shot as one unit.
    const hudDevice = touchPlay ? 'touch' : device;
    const head = humanPoint(at, bodyPose, 'head');
    hudRoot.hidden = !playing;
    const canSkip =
      !paused &&
      ((shot && shot.elapsed >= SKIP_GRACE_SECONDS) ||
        (finaleAt !== null && finale >= SKIP_GRACE_SECONDS));
    skipHint.hidden = !canSkip;
    if (canSkip)
      setText(skipHint, t(`hud.skip.${touch.enabled() && device !== 'pad' ? 'touch' : device}`));
    if (playing) {
      const counting = mode === 'match' && match?.phase === 'countdown';
      const flyPlayer = role === 'fly';
      const skill = flyPlayer && match?.phase === 'playing' ? fly : null;
      if (hudRoot.dataset['role'] !== role) hudRoot.dataset['role'] = role;
      hudRoot.toggleAttribute('data-touch', touchPlay);
      show(crosshair, !flyPlayer && !counting);
      show(chargeBar, !flyPlayer && charge > 0 && !counting);
      if (charge > 0) chargeFill.style.transform = `scaleX(${charge})`;
      show(staminaBar, flyPlayer && fly !== null && !counting);
      if (flyPlayer && fly && !counting) {
        const stamina = Math.round(fly.stamina);
        if (staminaBar.dataset['value'] !== String(stamina)) {
          staminaBar.dataset['value'] = String(stamina);
          staminaFill.style.transform = `scaleX(${stamina / 100})`;
          setText(staminaLabel, t('hud.stamina', { value: stamina }));
        }
        staminaBar.toggleAttribute('data-exhausted', fly.exhausted);
      }
      showSkill(skill, skillControl(hudDevice, bindings.fly.skill[0]));
      if (touchPlay) touch.setSkill(skill);
      show(hudCountdown, counting);
      if (counting && match) {
        document.body.dataset['countdownShown'] = 'true';
        setText(hudCountdown, String(Math.max(1, Math.ceil(match.countdownTicks / SIM_HZ))));
      }
      show(hudClock, mode === 'match' && match !== null && match.phase !== 'none');
      if (match) setText(hudClock, clock(match.ticksLeft));
      const sw = match && match.switchHint >= 0 ? MAP.switches[match.switchHint] : undefined;
      const urgent = flyPlayer && lastHud?.danger === true;
      const hint =
        match && body && fly && mode === 'match'
          ? hints.show({
              role,
              device: hudDevice,
              save: saveData,
              bindings,
              ticksLeft: match.ticksLeft,
              countdown: counting,
              posture: body.to,
              postureReady: body.progress >= 1,
              light: sw ? switchName(sw.light) : null,
              flyMode: fly.mode,
              exhausted: fly.exhausted,
              nearHead: flyPlayer && vDist(agentPos(1), v3(...head)) < 0.65,
              angry: (lastHud?.annoyanceLevel ?? 0) >= 3,
              blocked: urgent || hud.subtitled || charge > 0,
            })
          : { text: '' };
      if (hint.seen) {
        saveData = markHintSeen(saveData, hint.seen);
        persist();
      }
      setText(hudHint, hint.text);
      show(hudHint, !!hint.text);
      hud.update(
        mode === 'match'
          ? { hud: lastHud, role, meals: fly?.meals ?? 0, hunger: fly?.hunger ?? 0 }
          : null,
      );
      if (!flyPlayer && !counting && next && (fly?.loudness ?? 0) > 0.05) {
        const source = agentPos(1);
        hud.setBuzz(
          buzzDirection({ x: human.x, z: human.z, yaw: input.yaw }, source.x, source.z).angle,
        );
      } else hud.setBuzz(null);
      if (now > toastUntil && toast.textContent) toast.textContent = '';
      show(toast, !counting && !urgent && !hud.subtitled && lastHud?.ragePhase !== 'active');
    }

    if (shot) {
      actors.setHeadVisible(true);
      cam.position.set(shot.camera.eye.x, shot.camera.eye.y, shot.camera.eye.z);
      cam.lookAt(shot.camera.target.x, shot.camera.target.y, shot.camera.target.z);
    } else if (winner && body) {
      // Before the result screen: the human celebrates or gives up.
      const finale = humanShotCamera(
        'epic-fail',
        BOXES,
        v3(...humanPoint(at, body, 'head')),
        body,
        0,
      );
      actors.setHeadVisible(true);
      cam.position.set(finale.eye.x, finale.eye.y, finale.eye.z);
      cam.lookAt(finale.target.x, finale.target.y, finale.target.z);
    }
    // Speed and danger on the edge of the picture, and a wider view while the fly boosts.
    const flyNow = inGame && role === 'fly' && next ? agentPos(1) : null;
    flySpeed = flyNow && flyWas && dtMs > 0 ? vDist(flyNow, flyWas) / (dtMs / 1000) : 0;
    flyWas = flyNow;
    const mood = feel.update(
      {
        active: playing,
        flySpeed,
        danger: role === 'fly' && lastHud?.danger === true,
        rage: lastHud?.ragePhase === 'active',
        still: settings().reduceMotion,
      },
      dtMs / 1000,
    );
    view.setMood(mood);
    const fov = settings().fov * (settings().cameraShake ? mood.fov : 1);
    if (Math.abs(cam.fov - fov) > 0.01) {
      cam.fov = fov;
      cam.updateProjectionMatrix();
    }
    // Audio: the ears are the camera, the buzz sits on the fly (MVP-AUD-01).
    cam.updateMatrixWorld();
    const m = cam.matrixWorld.elements;
    audio.frame({
      dtSeconds: Math.min(0.1, dtMs / 1000),
      agents: agentsNow,
      pose: poseNow,
      ear: v3(cam.position.x, cam.position.y, cam.position.z),
      forward: v3(-(m[8] ?? 0), -(m[9] ?? 0), -(m[10] ?? 1)),
      humanHead: v3(head[0], head[1], head[2]),
      inMatch: inGame,
      humanPlayer: inGame && role === 'human',
      paused,
    });

    actors.setFlyView(
      inGame && !shot && role === 'fly' ? 1 : null,
      camera,
      cam,
      settings().reduceMotion,
    );
    actors.setVisible(inGame || !readyStarted);
    // Full-screen artwork covers the room after the initial shader warm-up.
    if (flow.screen === 'loading' || flow.screen === 'match' || flow.screen === 'paused') {
      view.render();
    }
    if (showDiagnostics || mode === 'sandbox') {
      const sorted = [...frameTimes].sort((x, y) => x - y);
      const avg = frameTimes.reduce((s, v) => s + v, 0) / Math.max(1, frameTimes.length);
      const p99 = sorted[Math.floor(sorted.length * 0.99)] ?? 0;
      const tick = next?.[0] ?? 0;
      const lines = [
        t('status.backend', {
          backend: view.backend ?? '?',
          avg: avg.toFixed(1),
          p99: p99.toFixed(1),
        }),
        t('status.tick', { tick, hash: lastHash.toString(16).padStart(8, '0'), seed }),
      ];
      if (inGame) {
        lines.push(
          t('status.device', {
            device: `${t(`status.device.${device}`)} · ${quality.name}`,
            camera: t(camera === 'first' ? 'status.camera.first' : 'status.camera.third'),
          }),
        );
      }
      if (inGame && fly) {
        const line = t('status.fly', {
          mode: flyModeName(fly.mode),
          stamina: Math.round(fly.stamina),
          meals: fly.meals,
        });
        lines.push(
          role === 'fly'
            ? line + t('status.assist', { state: t(assistOff ? 'status.off' : 'status.on') })
            : line,
        );
      }
      if (inGame && role === 'human') lines.push(t('status.aim', { range: aimRange.toFixed(2) }));
      status.textContent = lines.join('\n');
    }
    // Ready once the first world frame is drawn and every shader in the scene is compiled, so a
    // slow machine compiles before the menu takes clicks instead of freezing the countdown.
    if (!readyStarted && next && agentsNow.length > 0) {
      readyStarted = true;
      loadStep(0.85, 'load.step.shaders');
      view.renderer
        .compileAsync(view.scene, view.camera)
        .catch((err: unknown) => console.warn('shader precompile failed', err))
        .finally(() => {
          if (flow.screen === 'error') return;
          loadStep(1, 'load.step.ready');
          el<HTMLDivElement>('loading').style.display = 'none';
          go('loaded');
          if (loaded.recovered || !loaded.persistent) {
            const notice = h('div', {
              id: 'save-notice',
              attrs: { role: 'status' },
              text: t(loaded.persistent ? 'save.recovered' : 'save.blocked'),
            });
            screens.root.append(notice);
            setTimeout(() => notice.remove(), 8000);
          }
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
  if (fatalHandler) fatalHandler(message);
  else {
    // Model and renderer loading can fail before the screen host exists.
    const loading = el<HTMLDivElement>('loading');
    const unsupported = message === t('error.webgl');
    const retry = h('button', {
      id: 'error-retry',
      text: t('error.tryAgain'),
      on: { click: () => location.reload() },
    });
    loading.replaceChildren(
      h(
        'div',
        { id: 'boot-error', attrs: { role: 'alert' } },
        h('h2', { text: t(unsupported ? 'error.graphics' : 'error.unavailable') }),
        h('p', { text: unsupported ? message : t('error.connection') }),
        retry,
        !unsupported &&
          h('details', {}, h('summary', { text: t('error.details') }), h('p', { text: message })),
      ),
    );
    document.body.dataset['screen'] = 'error';
    retry.focus();
  }
  console.error(err);
});
