import { describe, expect, it } from 'vitest';
import { GRAYBOX_ROOM } from '@hvf/maps';
import { createPropsWorld, hashPropsWorld, loadRapier } from './index.ts';

async function dropCupAndRun(ticks: number): Promise<{ hashes: number[]; y: number }> {
  const rapier = await loadRapier();
  const props = createPropsWorld(rapier, GRAYBOX_ROOM);
  const body = props.world.createRigidBody(
    rapier.RigidBodyDesc.dynamic().setTranslation(0.1, 1.5, 0.05),
  );
  props.world.createCollider(rapier.ColliderDesc.cylinder(0.05, 0.035).setDensity(400), body);
  const hashes: number[] = [];
  for (let i = 0; i < ticks; i++) {
    props.world.step();
    hashes.push(hashPropsWorld(props));
  }
  return { hashes, y: body.translation().y };
}

describe('props physics (Rapier deterministic build)', () => {
  it('loads the WASM module in Node and a cup falls onto the gray-box table', async () => {
    const { y } = await dropCupAndRun(240);
    // Table top is at 0.75 m; the cup's half height is 0.05 m.
    expect(y).toBeGreaterThan(0.75);
    expect(y).toBeLessThan(0.85);
  });

  it('gives the same state hash on every tick for two identical runs', async () => {
    const a = await dropCupAndRun(240);
    const b = await dropCupAndRun(240);
    expect(a.hashes).toEqual(b.hashes);
  });
});
