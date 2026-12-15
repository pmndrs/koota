import { Not, R, type World } from 'koota';
import { vec3 } from 'math';
import { RADIATIVE_EFFICIENCY, SEED_MASS } from '../../black-holes/config';
import { BlackHole } from '../../black-holes/traits';
import { Position } from '../../bodies/traits';
import { Measurements } from '../../measurements/traits';
import { Pace } from '../../time/traits';
import { G, KILOPARSEC, LIGHT_SPEED, MEGAYEAR, SOLAR_MASS, VELOCITY } from '../../units';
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
    // From afar the whole disk is one point, pale blue from its hot inner gas
    addSprite(renderer, 'nucleus', x, y, z, 28 + 5 * glow, 0.72 * glow, 0.8 * glow, glow, fade);
  });

  const lens = renderer.lens;
  const first = world.queryFirst(Marker, BlackHole);
  if (!first) {
    lens.mass = 0;
    lens.heat = 0;
    lens.supply = lens.diskRadius = lens.dustRadius = 0;
    lens.radius = lens.flux = lens.phase = lens.rotation = lens.orbits = 0;
    lens.flowTime = renderer.elapsed;
    lens.spin.fill(0);
    lens.pattern.fill(0);
    lens.thin = lens.bondiRadius = lens.cusp = 0;
    return;
  }
  const hole = first.get(BlackHole)!;
  [lens.x, lens.y, lens.z] = first.get(Marker)!.position;
  lens.mass = (G * hole.mass) / LIGHT_SPEED ** 2;
  // Show the seed's innermost stable orbit in two viewing seconds.
  // At fixed r in GM/c² the period scales with mass. Integrate to keep the phase continuous.
  if (hole.mass > 0) lens.orbits += (0.5 * seconds * SEED_MASS) / hole.mass;
  // Compress the range of feeding rates so even a trickle shows, and ease over individual steps.
  lens.heat += (hole.eddingtonRatio ** 0.1 - lens.heat) * follow;
  // Smooth the gas measurements across changes in the black hole's neighbors.
  const fill = 1 - Math.exp(-seconds / 1.5);
  lens.supply += (Math.cbrt(hole.eddingtonRatio) - lens.supply) * fill;

  // Fade the hot disk near 2500 K using the outer thin disk law (Shakura & Sunyaev 1973).
  // Convert the Stefan-Boltzmann constant to solar masses per Myr³ per K⁴.
  const sigma = (5.670374419e-8 * MEGAYEAR ** 3) / SOLAR_MASS;
  const disk = Math.cbrt(
    (3 * G * hole.mass * hole.accretionRate) / (8 * Math.PI * sigma * 2500 ** 4)
  );
  // Illuminated dust starts much farther out. Nenkova et al. (2008) give 0.4 pc at 10³⁸ W.
  const watts =
    RADIATIVE_EFFICIENCY *
    hole.accretionRate *
    (SOLAR_MASS / MEGAYEAR) *
    (LIGHT_SPEED * VELOCITY) ** 2;
  lens.diskRadius += (disk - lens.diskRadius) * fill;
  lens.dustRadius += (0.0004 * Math.sqrt(watts / 1e38) - lens.dustRadius) * fill;
  lens.bondiRadius += (hole.bondiRadius - lens.bondiRadius) * fill;
  // A disk radiates its heat and stays thin down to about 1% of the Eddington rate. Below that
  // the gas keeps its heat and swells (Narayan & Yi 1995). Ease between the two so a flickering
  // rate does not flip the disk.
  const fed = Math.min(1, Math.max(0, (Math.log10(hole.eddingtonRatio) + 2.3) / 0.7));
  lens.thin += (fed * fed * (3 - 2 * fed) - lens.thin) * (1 - Math.exp(-seconds / 4));
  // The disk lies across the spin the hole built up from the gas it swallowed.
  const spin = Math.hypot(...hole.spin);
  for (let i = 0; i < 3; i++) {
    lens.axis[i] += ((spin > 0 ? hole.spin[i] / spin : lens.axis[i]) - lens.axis[i]) * fill;
  }

  // A galaxy's central star cluster grows with its stars, 3 million M☉ around a billion
  // (Neumayer, Seth & Böker 2020). Its density climbs inward as r^-3/2 from about 4 pc, so the
  // radius that holds a single star shrinks as the cluster's mass to the power -2/3. Nearer
  // than its own radius times the cube root of the mass ratio the hole's tide tears a star
  // apart (Hills 1975), here for a star like the Sun.
  const cluster = 3.2e6 * (world.get(Measurements)!.stellarMass / 1e9) ** 0.48;
  lens.cusp = Math.min(2048, Math.round(cluster / 5e3));
  const tidal = (6.957e8 / KILOPARSEC) * Math.cbrt(hole.mass);
  lens.cuspRadius = Math.max(tidal, 0.004 * Math.max(cluster, 1) ** (-2 / 3));

  // Advance with the displayed gas. At the survey radius, v / r gives
  // the rates of change of log radius and azimuth per Myr.
  const dt = seconds > 0 ? Math.max(0, renderer.elapsed - lens.flowTime) : 0;
  lens.flowTime = renderer.elapsed;
  if (dt === 0) return;

  const step = hole.inflowRadius > 0 ? dt / hole.inflowRadius : 0;
  lens.phase += step * hole.inflowSpeed;
  lens.rotation += step * hole.gasRotation[1];

  // Average the orientation over a crossing time. A passing cloud can
  // change the incoming direction much faster than the whole sheet tilts.
  const speed = Math.hypot(...hole.gasRotation, hole.inflowSpeed);
  const tilt = -Math.expm1(-step * speed);
  for (let i = 0; i < 3; i++) {
    const spin = speed > 0 ? hole.gasRotation[i] / speed : 0;
    lens.spin[i] += (spin - lens.spin[i]) * tilt;
  }
  const blend = -Math.expm1(-dt / 1.5);
  lens.radius += (hole.inflowRadius - lens.radius) * blend;
  lens.flux += (hole.inflowRate / (hole.inflowRate + 1e7) - lens.flux) * blend;
  for (let i = 0; i < 4; i++) {
    lens.pattern[i] += (hole.inflowPattern[i] - lens.pattern[i]) * blend;
  }
}
