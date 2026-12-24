import { Not, R, Self, type World } from 'koota';
import { vec3 } from 'math';
import { SEED_MASS } from '../../black-holes/config';
import { innerPeriod } from '../../black-holes/radiation';
import { BlackHole } from '../../black-holes/traits';
import { Position } from '../../bodies/traits';
import { Pace, Time } from '../../time/traits';
import { followTarget } from './camera';
import { createLens } from './lens';
import { Marker, OrbitCamera, WebGPURenderer } from './traits';

function focusedHole(world: World) {
  const camera = world.get(OrbitCamera)!;
  const selected = world
    .query(BlackHole, Marker)
    .toArray()
    .find((body) => body.get(BlackHole)!.id === camera.focusId);
  if (selected) return selected;
  const fallback = world.queryFirst(Marker, BlackHole);
  if (fallback) camera.focusId = fallback.get(BlackHole)!.id;
  return fallback;
}

/**
 * Sinking can move the black hole to a different gas neighbor in one step. Follow it with
 * a critically damped spring so the camera keeps its velocity across those jumps.
 */
export function followBlackHoles(world: World) {
  world
    .query(Position, BlackHole, Not(Marker))
    .select(R(Position), Self)
    .each(({ x, y, z }, entity) => entity.add(Marker({ position: [x, y, z] })));

  const camera = world.get(OrbitCamera)!;
  const { seconds, speed } = world.get(Pace)!;
  const multiple = world.query(BlackHole).length > 1;
  const dt = speed > 0 || multiple ? seconds : 0;
  const frequency = multiple ? 18 : 3;
  const decay = Math.exp(-frequency * dt);
  world.query(Marker, R(Position), BlackHole).each(({ position, velocity }, { x, y, z }) => {
    // Bound the pull in view space. A small hop can span the screen when zoomed in.
    const distance = Math.hypot(x - position.$0, y - position.$1, z - position.$2);
    const pull = multiple ? 1 : Math.min(1, (camera.orbit[0] * 0.08) / Math.max(distance, 1e-15));
    for (let axis = 0; axis < 3; axis++) {
      const target = axis === 0 ? x : axis === 1 ? y : z;
      const gap = (target - position.at(axis)) * pull;
      const change = (velocity.at(axis) - frequency * gap) * dt;
      position.set(axis, position.at(axis) + gap * (1 - decay) + change * decay);
      velocity.set(axis, (velocity.at(axis) - frequency * change) * decay);
    }
  });

  const selected = focusedHole(world);
  if (!selected) return;
  const { position } = selected.get(Marker)!;
  followTarget(camera, position, seconds);
  vec3.copy(world.get(WebGPURenderer)!.origin, camera.target);
}

/** Project every emitter. Only background lensing and the camera follow the selection. */
export function drawBlackHoles(world: World) {
  const renderer = world.get(WebGPURenderer)!;
  const camera = world.get(OrbitCamera)!;
  const { speed, seconds } = world.get(Pace)!;
  const elapsed = world.get(Time)!.elapsed;
  const lenses = renderer.lenses;
  lenses.length = 0;

  world.query(R(BlackHole), Marker).each((hole, marker) => {
    const { lens, position } = marker;
    lens.id = hole.id;
    lens.x = position.$0;
    lens.y = position.$1;
    lens.z = position.$2;
    lens.mass = hole.gravitationalRadius;
    // Follow playback between physics samples. Catch up from the last displayed
    // value even if several solver steps arrived in one snapshot.
    const duration = elapsed - lens.time;
    const blend =
      lens.time < 0 || duration <= 0
        ? 1
        : Math.min(1, Math.max(0, (renderer.elapsed - lens.time) / duration));
    lens.time = renderer.elapsed;
    lens.phase += blend * (hole.inflowPhase - lens.phase);
    lens.rotation += blend * (hole.inflowRotation - lens.rotation);
    lens.radius += blend * (hole.inflowRadius - lens.radius);
    lens.flux += blend * (hole.inflowRate / (hole.inflowRate + 1e7) - lens.flux);
    for (let i = 0; i < 3; i++) lens.spin[i] += blend * (hole.circulation.at(i) - lens.spin[i]);
    for (let i = 0; i < 4; i++)
      lens.pattern[i] += blend * (hole.inflowPattern.at(i) - lens.pattern[i]);

    // The inner orbit is too fast to resolve at galactic time steps. Show
    // one seed orbit in two viewing seconds and retain each disk's own phase.
    if (speed > 0 && hole.innerPeriod > 0) {
      lens.orbits += 0.5 * seconds * (innerPeriod(SEED_MASS) / hole.innerPeriod);
    }
    lens.diskRadius += blend * (hole.diskRadius - lens.diskRadius);
    lens.dustRadius += blend * (hole.dustRadius - lens.dustRadius);
    lens.bondiRadius += blend * (hole.bondiRadius - lens.bondiRadius);
    lens.thin += blend * (hole.thinFraction - lens.thin);
    for (let i = 0; i < 2; i++)
      lens.radiation[i] += blend * (hole.radiationPattern.at(i) - lens.radiation[i]);
    for (let i = 0; i < 3; i++) lens.axis[i] = hole.diskAxis.at(i);
    lens.supply += blend * (Math.cbrt(hole.eddingtonRatio) - lens.supply);
    lens.heat += blend * (hole.eddingtonRatio ** 0.1 - lens.heat);
    lenses.push(lens);
  });
  renderer.lens = lenses.find((lens) => lens.id === camera.focusId) ?? lenses[0] ?? createLens();
}
