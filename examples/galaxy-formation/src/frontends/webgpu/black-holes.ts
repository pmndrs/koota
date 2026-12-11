import { vec3, type Vec3 } from 'math';
import { G, LIGHT_SPEED } from '../../units';
import type { HoleData } from '../snapshot';
import { addSprite, type Renderer } from './renderer';

// Where each black hole is shown. The simulation moves a black hole to the deepest point of the
// potential near it each step, a stand in for the dynamical friction that keeps a real one at its
// galaxy's center. Within the softening the well is nearly flat, so it hops between neighbors. A
// real black hole would drift along the middle of those hops, so the marker eases after them
const shown: Vec3[] = [];
const target = vec3.create();

// Where the view centers, the shown place of the first black hole
export const focus = vec3.create();

/** Eases where each black hole is shown after where it is, over about half a second. */
export function followBlackHoles(holes: HoleData[], seconds: number) {
  const blend = 1 - Math.exp(-seconds / 0.5);
  holes.forEach((hole, i) => {
    vec3.set(target, hole.x, hole.y, hole.z);
    if (i >= shown.length) shown.push(vec3.clone(target));
    else vec3.lerp(shown[i], shown[i], target, blend);
  });
  shown.length = holes.length;
  if (shown.length > 0) vec3.copy(focus, shown[0]);
}

/**
 * Draws distant black holes as points and supplies the lens and disk of the one in focus.
 */
export function drawBlackHoles(
  renderer: Renderer,
  holes: HoleData[],
  distance: number,
  seconds: number
) {
  holes.forEach((hole, i) => {
    const [x, y, z] = shown[i];
    // Gas falling in shines as the share of the Eddington limit it feeds at, which for a million
    // suns is 30 billion suns, so a black hole feeding at a hundredth of its limit is a bright
    // point at the galaxy's heart, one near its limit a quasar outshining the galaxy, and a quiet
    // one nothing at all. Most of that light comes from within a few shadows of the black hole,
    // each of radius 3√3 GM / c². The point fades as the shadow comes into view
    const shadow = (3 * Math.sqrt(3) * G * hole.mass) / LIGHT_SPEED ** 2;
    const resolved = Math.min(Math.max((shadow / distance - 2e-4) / 2e-3, 0), 1);
    const light = 200 * hole.eddingtonRatio * (hole.mass / 1e6) * (1 - resolved);
    addSprite(renderer, renderer.glows, x, y, z, 16, light, light, 1.1 * light, 1);
  });

  const lens = renderer.lens;
  const hole = holes[0];
  if (!hole) {
    lens.mass = 0;
    lens.heat = 0;
    return;
  }
  [lens.x, lens.y, lens.z] = shown[0];
  lens.mass = (G * hole.mass) / LIGHT_SPEED ** 2;
  // Compress the range of feeding rates so even a trickle shows, and ease over individual steps.
  // Disk orbits run in viewing seconds since a single galaxy step spans many orbits.
  lens.heat += (hole.eddingtonRatio ** 0.1 - lens.heat) * (1 - Math.exp(-seconds / 0.3));
  lens.time += seconds;
}
