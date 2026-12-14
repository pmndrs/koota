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

/** Draws distant black holes as points and supplies the lens and disk of the one in focus. */
export function drawBlackHoles(world: World) {
  const renderer = world.get(WebGPURenderer)!;
  const distance = world.get(OrbitCamera)!.orbit[0];
  world.query(R(BlackHole, Marker)).each((hole, { position: [x, y, z] }) => {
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
  const first = world.queryFirst(Marker, BlackHole);
  if (!first) {
    lens.mass = 0;
    lens.heat = 0;
    return;
  }
  const hole = first.get(BlackHole)!;
  [lens.x, lens.y, lens.z] = first.get(Marker)!.position;
  lens.mass = (G * hole.mass) / LIGHT_SPEED ** 2;
  // Compress the range of feeding rates so even a trickle shows, and ease over individual steps.
  // Disk orbits run in viewing seconds since a single galaxy step spans many orbits, and hold
  // while the simulation is paused
  const pace = world.get(Pace)!;
  const seconds = pace.speed > 0 ? pace.seconds : 0;
  lens.heat += (hole.eddingtonRatio ** 0.1 - lens.heat) * (1 - Math.exp(-seconds / 0.3));
  lens.time += seconds;
}
