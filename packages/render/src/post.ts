import * as THREE from 'three/webgpu';
import {
  abs,
  atan,
  dot,
  float,
  floor,
  fract,
  length,
  max,
  mix,
  pass,
  renderOutput,
  saturate,
  screenUV,
  sin,
  smoothstep,
  uniform,
  vec2,
  vec3,
  vec4,
} from 'three/tsl';
import { bloom } from 'three/addons/tsl/display/BloomNode.js';
import { ao } from 'three/addons/tsl/display/GTAONode.js';

/** What the match does to the picture, 0..1 each. Set every frame by the app. */
export interface ScreenMood {
  /** Streaks at the edge of the screen: a dash, a boost, a hand coming at the fly. */
  readonly speed: number;
  /** The edge of the screen turns red. */
  readonly danger: number;
}

export interface PostChain {
  setAmbientOcclusion(on: boolean): void;
  setMood(mood: ScreenMood): void;
  render(seconds: number): void;
  dispose(): void;
}

const BLOOM = { strength: 0.42, radius: 0.62, threshold: 0.82 } as const;
/** How dark the occlusion may get; a full multiply also blackens lit cloth. */
const AO_STRENGTH = 0.85;

/**
 * Bloom, contact occlusion, colour grading, vignette and speed streaks in one full-screen pass
 * after the room is drawn. Works on both backends; the Low and Mobile presets never create it.
 */
export function createPostChain(
  renderer: THREE.WebGPURenderer,
  scene: THREE.Scene,
  camera: THREE.PerspectiveCamera,
): PostChain {
  const pipeline = new THREE.RenderPipeline(renderer);
  pipeline.outputColorTransform = false;
  const speed = uniform(0);
  const danger = uniform(0);
  const time = uniform(0);

  const scenePass = pass(scene, camera);
  const colour = scenePass.getTextureNode('output');
  const glow = bloom(colour, BLOOM.strength, BLOOM.radius, BLOOM.threshold);
  // Normals come from the depth buffer: glass, wings and glows would spoil a drawn normal target.
  const occlusion = ao(scenePass.getTextureNode('depth'), null as unknown as THREE.Node, camera);
  occlusion.resolutionScale = 0.5;
  occlusion.radius.value = 0.22;
  occlusion.samples.value = 12;

  function grade(shaded: THREE.Node<'vec3'>): THREE.Node<'vec4'> {
    const mapped = renderOutput(vec4(shaded.add(glow.rgb), 1)).rgb;
    // Cool shadows, warm highlights, a little more colour: the look of the menu paintings.
    const luma = dot(mapped, vec3(0.2126, 0.7152, 0.0722));
    const toned = mapped
      .add(vec3(0.004, 0.012, 0.04).mul(float(1).sub(smoothstep(0, 0.45, luma))))
      .mul(mix(vec3(1), vec3(1.05, 1.0, 0.94), smoothstep(0.45, 1, luma)));
    const vivid = max(mix(vec3(luma), toned, 1.16), vec3(0));

    const centred = screenUV.sub(0.5);
    const edge = length(centred.mul(vec2(1.05, 1.15)));
    const vignette = float(1).sub(smoothstep(0.42, 0.92, edge).mul(0.5));

    // Streaks: each narrow sector of the screen gets its own length, reshuffled 18 times a second.
    const sector = atan(centred.y, centred.x).mul(28.6);
    const pick = floor(sector).add(floor(time.mul(18)).mul(17.3));
    const chance = fract(sin(pick.mul(91.17)).mul(4371.3));
    const thin = float(1).sub(abs(fract(sector).sub(0.5)).mul(2));
    const streak = saturate(thin.mul(1.7).sub(0.7))
      .mul(smoothstep(0.55, 0.95, chance))
      .mul(smoothstep(mix(float(0.62), float(0.3), speed), 0.8, edge))
      .mul(speed);

    const alarm = smoothstep(0.32, 0.8, edge).mul(danger);
    const framed = vivid.mul(vignette).add(streak.mul(0.55));
    return vec4(mix(framed, vec3(0.86, 0.09, 0.05), alarm.mul(0.55)), 1);
  }

  const plain = grade(colour.rgb);
  const occluded = grade(colour.rgb.mul(mix(float(1), occlusion.getTextureNode().r, AO_STRENGTH)));
  pipeline.outputNode = occluded;
  let occluding = true;

  return {
    setAmbientOcclusion(on) {
      if (on === occluding) return;
      occluding = on;
      pipeline.outputNode = on ? occluded : plain;
      pipeline.needsUpdate = true;
    },
    setMood(mood) {
      speed.value = mood.speed;
      danger.value = mood.danger;
    },
    render(seconds) {
      time.value = seconds % 600;
      pipeline.render();
    },
    dispose() {
      glow.dispose();
      occlusion.dispose();
      scenePass.dispose();
      pipeline.dispose();
    },
  };
}
