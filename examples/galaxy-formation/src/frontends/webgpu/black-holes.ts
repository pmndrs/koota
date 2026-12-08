import { vec3, type Vec3 } from 'math';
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

/**
 * Draws each black hole as a dark disk in a bright ring, inside a glow that grows and brightens
 * with how close it feeds to the Eddington limit, and the light of the gas falling into it as a
 * point. Markers ease over about half a second.
 */
export function drawBlackHoles(renderer: Renderer, holes: HoleData[], seconds: number) {
  const blend = 1 - Math.exp(-seconds / 0.5);
  holes.forEach((hole, i) => {
    vec3.set(target, hole.x, hole.y, hole.z);
    if (i >= shown.length) shown.push(vec3.clone(target));
    else vec3.lerp(shown[i], shown[i], target, blend);
    const [x, y, z] = shown[i];
    // A quiet black hole feeds at a hundred thousandth of its limit, a quasar near the limit itself
    const activity = Math.min(1, Math.max(0, (Math.log10(hole.eddingtonRatio + 1e-12) + 5) / 5));
    const halo = 3 + 5 * activity * activity;
    addSprite(renderer, renderer.glows, x, y, z, halo, 1, 0.43, 0.16, 0.1 + 0.3 * activity, 0);
    addSprite(renderer, renderer.covers, x, y, z, 2.5, 1, 1, 1, 1, 2);
    // Gas falling in shines as the share of the Eddington limit it feeds at, which for a million
    // suns is 30 billion suns, so a black hole feeding at a hundredth of its limit is a bright
    // point at the galaxy's heart, one near its limit a quasar outshining the galaxy, and a quiet
    // one nothing at all. Away from the marker it is all that shows of the black hole
    const light = 200 * hole.eddingtonRatio * (hole.mass / 1e6);
    addSprite(renderer, renderer.glows, x, y, z, 16, light, light, 1.1 * light, 1, 3);
  });
  shown.length = holes.length;
  if (shown.length > 0) vec3.copy(focus, shown[0]);

  // A mass bends light passing it by 4GM / c²b, so light from behind it reaches the eye along a
  // ring, the Einstein ring, of radius √(4GM/c² · D), with D the eye's distance to the lens times
  // the lens's to the source over the eye's to the source. For a million suns seen from 30
  // kiloparsecs with light from 5 behind, that is about three hundredths of a parsec, far too
  // small to see, so the lens bends light exactly as a point mass does but with an Einstein radius
  // about a hundred thousand times larger. It still grows as the square root of the mass, two and
  // a half kiloparsecs at a million suns
  const [x, y, z] = shown[0] ?? [0, 0, 0];
  const lens = renderer.lens;
  lens.x = x;
  lens.y = y;
  lens.z = z;
  lens.radius = holes.length > 0 ? 2.5 * Math.sqrt(holes[0].mass / 1e6) : 0;
}
