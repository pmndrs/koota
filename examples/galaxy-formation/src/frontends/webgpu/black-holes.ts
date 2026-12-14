import { Not, R, type World } from 'koota';
import { vec3 } from 'math';
import { BlackHole } from '../../black-holes/traits';
import { Position } from '../../bodies/traits';
import { Pace } from '../../time/traits';
import { G, LIGHT_SPEED } from '../../units';
import { addSprite } from './renderer';
import { Marker, OrbitCamera, WebGPURenderer } from './traits';

/**
 * Sinking can move the black hole to a different gas neighbor in one step. Follow it with
 * a critically damped spring so the camera keeps its velocity across those jumps.
 */
export function followBlackHoles(world: World) {
  world
    .query(Position, BlackHole, Not(Marker))
    .select(R(Position))
    .each(({ x, y, z }, entity) => entity.add(Marker({ position: [x, y, z] })));

  const camera = world.get(OrbitCamera)!;
  const { seconds, speed } = world.get(Pace)!;
  const dt = speed > 0 ? seconds : 0;
  const decay = Math.exp(-3 * dt);
  world.query(Marker, R(Position), BlackHole).each(({ position, velocity }, { x, y, z }) => {
    // Bound the pull in view space. A small hop can span the screen when zoomed in.
    const distance = Math.hypot(x - position[0], y - position[1], z - position[2]);
    const pull = Math.min(1, (camera.orbit[0] * 0.08) / Math.max(distance, 1e-15));
    for (let axis = 0; axis < 3; axis++) {
      const target = axis === 0 ? x : axis === 1 ? y : z;
      const gap = (target - position[axis]) * pull;
      const change = (velocity[axis] - 3 * gap) * dt;
      position[axis] += gap * (1 - decay) + change * decay;
      velocity[axis] = (velocity[axis] - 3 * change) * decay;
    }
  });

  const first = world.queryFirst(Marker, BlackHole);
  if (!first) return;
  const { position } = first.get(Marker)!;
  vec3.copy(camera.target, position);
  vec3.copy(world.get(WebGPURenderer)!.origin, position);
}

/** Draws unresolved nuclei and supplies the lens and disk of the one in focus. */
export function drawBlackHoles(world: World) {
  const renderer = world.get(WebGPURenderer)!;
  const { orbit, fov } = world.get(OrbitCamera)!;
  const scale = renderer.cssHeight / (2 * Math.tan(fov / 2) * orbit[0]);
  const pace = world.get(Pace)!;
  const seconds = pace.speed > 0 ? pace.seconds : 0;
  const follow = 1 - Math.exp(-seconds / 0.3);
  world.query(R(BlackHole), Marker).each((hole, marker) => {
    // Luminosity scales with mass and Eddington ratio. Compress the range to show faint nuclei.
    const light = 2 * Math.log1p(Math.cbrt((hole.mass * hole.eddingtonRatio) / 80));
    marker.glow += (light - marker.glow) * follow;
    const {
      position: [x, y, z],
      glow,
    } = marker;
    // Fade into the lensed disk as the shadow reaches two pixels in radius.
    const shadow = (3 * Math.sqrt(3) * G * hole.mass) / LIGHT_SPEED ** 2;
    const fade = 1 - Math.min(1, (shadow * scale) / 2);
    if (fade === 0 || glow < 1e-4) return;
    addSprite(renderer, 'nucleus', x, y, z, 28 + 5 * glow, glow, 0.86 * glow, 0.65 * glow, fade);
  });

  const lens = renderer.lens;
  const first = world.queryFirst(Marker, BlackHole);
  if (!first) {
    lens.mass = 0;
    lens.heat = 0;
    lens.supply = 0;
    return;
  }
  const hole = first.get(BlackHole)!;
  [lens.x, lens.y, lens.z] = first.get(Marker)!.position;
  lens.mass = (G * hole.mass) / LIGHT_SPEED ** 2;
  // Compress the range of feeding rates so even a trickle shows, and ease over individual steps.
  lens.heat += (hole.eddingtonRatio ** 0.1 - lens.heat) * follow;
  // Let the outer flow fill and drain more slowly than the core brightens.
  // Use the feeding rate relative to the hole's mass as a proxy for the gas supply.
  lens.supply += (Math.cbrt(hole.eddingtonRatio) - lens.supply) * (1 - Math.exp(-seconds / 1.5));
}
