/**
 * Web Audio (TDD 1.1): HRTF panning for the 3D buzz, Doppler computed from velocity in the sim,
 * hit sounds by surface material, human voice, night ambience and the mix buses (M4). Browsers
 * only allow an AudioContext after a user gesture, so the engine starts on unlock().
 */
export * from './mix.ts';
export * from './buzz.ts';
export * from './materials.ts';
export * from './chime.ts';
export * from './voice.ts';
export * from './ambience.ts';
export * from './engine.ts';
export { makeNoise, playCue, playVoice } from './synth.ts';
