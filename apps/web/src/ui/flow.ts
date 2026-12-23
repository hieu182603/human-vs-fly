/**
 * Screen flow (MVP-FLOW-01 to 08, MVP-UI-03): pure transitions so every path of the flow diagram
 * is tested in Node. The DOM layer shows whatever screen this says.
 */
export const SCREENS = [
  'loading',
  'title',
  'setup',
  'tutorial',
  'hosting',
  'lobby',
  'about',
  'settings',
  'match',
  'paused',
  'result',
  'error',
] as const;
export type Screen = (typeof SCREENS)[number];

export type FlowEvent =
  | 'loaded'
  | 'loadFailed'
  | 'play'
  | 'openTutorial'
  | 'openHosting'
  | 'previewLobby'
  | 'openAbout'
  | 'openSettings'
  | 'back'
  | 'start'
  | 'pause'
  | 'resume'
  | 'restart'
  | 'toTitle'
  | 'matchEnded'
  | 'replay'
  | 'toSetup'
  | 'swapRole'
  | 'fatal';

export interface FlowState {
  readonly screen: Screen;
  /** Where Back from Settings returns to (title or pause). */
  readonly returnTo: Screen;
}

export const INITIAL_FLOW: FlowState = { screen: 'loading', returnTo: 'title' };

/** Next state, or the same state when the event does not apply to this screen. */
export function nextFlow(s: FlowState, e: FlowEvent): FlowState {
  if (e === 'fatal') return { screen: 'error', returnTo: 'title' };
  const go = (screen: Screen, returnTo: Screen = s.returnTo): FlowState => ({ screen, returnTo });
  switch (s.screen) {
    case 'loading':
      if (e === 'loaded') return go('title');
      if (e === 'loadFailed') return go('error');
      return s;
    case 'title':
      if (e === 'play') return go('setup');
      if (e === 'openTutorial') return go('tutorial', 'title');
      if (e === 'openHosting') return go('hosting');
      if (e === 'openAbout') return go('about', 'title');
      if (e === 'openSettings') return go('settings', 'title');
      return s;
    case 'setup':
      if (e === 'start') return go('match');
      if (e === 'back' || e === 'toTitle') return go('title');
      return s;
    case 'hosting':
      if (e === 'previewLobby') return go('lobby');
      return e === 'back' ? go('title') : s;
    case 'lobby':
      return e === 'back' ? go('hosting') : s;
    case 'tutorial':
    case 'about':
      return e === 'back' ? go('title') : s;
    case 'settings':
      return e === 'back' ? go(s.returnTo) : s;
    case 'match':
      if (e === 'pause') return go('paused');
      if (e === 'matchEnded') return go('result');
      return s;
    case 'paused':
      if (e === 'resume') return go('match');
      if (e === 'openSettings') return go('settings', 'paused');
      if (e === 'restart') return go('match');
      if (e === 'toTitle') return go('title');
      if (e === 'matchEnded') return go('result');
      return s;
    case 'result':
      if (e === 'replay' || e === 'swapRole') return go('match');
      if (e === 'toSetup') return go('setup');
      if (e === 'toTitle') return go('title');
      return s;
    case 'error':
      return s;
  }
}
