import { R, type World } from 'koota';
import { BlackHole } from '../black-holes/traits';
import { Acceleration, Mass, Position, Velocity } from '../bodies/traits';
import { Gas } from '../gas/traits';
import { DarkMatter } from '../halo/traits';
import { Star } from '../stars/traits';
import { Time } from '../time/traits';
import { Measurements } from './traits';

/**
 * Measures the galaxy about its black hole, which sinks to the bottom of the potential. The sums
 * walk every body and the galaxy changes slowly, so they are taken twice per megayear.
 */
export function measureGalaxy(world: World) {
  const { elapsed } = world.get(Time)!;
  if (elapsed < world.get(Measurements)!.due) return;
  const hole = world.queryFirst(BlackHole, Position);
  const center = hole?.get(Position) ?? { x: 0, y: 0, z: 0 };
  const bulk = hole?.get(Velocity) ?? { x: 0, y: 0, z: 0 };

  let gasMass = 0;
  let gasCount = 0;
  let metals = 0;
  for (const [gas, mass, { count }] of world.query(R(Gas, Mass)).tables()) {
    gasCount += count;
    for (let i = 0; i < count; i++) {
      gasMass += mass.value[i];
      metals += gas.metals[i] * mass.value[i];
    }
  }

  let darkMatterMass = 0;
  let darkMatterCount = 0;
  for (const [{ value }, { count }] of world.query(DarkMatter, R(Mass)).tables()) {
    darkMatterCount += count;
    for (let i = 0; i < count; i++) darkMatterMass += value[i];
  }

  let stellarMass = 0;
  let starCount = 0;
  let formed = 0;
  // Logarithmic shells resolve about 10 pc at the nucleus and 1% in the outskirts.
  // Accumulating mass avoids sorting the stars for every measurement.
  const shells = new Float64Array(1024);
  // The stars' angular momentum about the center. Its direction is the disk's axis
  const spin = { x: 0, y: 0, z: 0 };
  const stars = world.query(R(Star, Mass, Position, Velocity));
  for (const [star, mass, position, velocity, { count }] of stars.tables()) {
    starCount += count;
    for (let i = 0; i < count; i++) {
      const x = position.x[i] - center.x;
      const y = position.y[i] - center.y;
      const z = position.z[i] - center.z;
      const shell = Math.round(100 * Math.log1p(Math.sqrt(x * x + y * y + z * z)));
      shells[Math.min(shell, shells.length - 1)] += mass.value[i];
      stellarMass += mass.value[i];
      const vx = velocity.x[i] - bulk.x;
      const vy = velocity.y[i] - bulk.y;
      const vz = velocity.z[i] - bulk.z;
      spin.x += mass.value[i] * (y * vz - z * vy);
      spin.y += mass.value[i] * (z * vx - x * vz);
      spin.z += mass.value[i] * (x * vy - y * vx);

      // Winds return mass to the gas. Count what formed at birth.
      if (star.age[i] < 10) formed += star.birthMass[i];
    }
  }

  let shell = 0;
  let enclosed = shells[0];
  while (enclosed < stellarMass / 2) enclosed += shells[++shell];
  const halfMassRadius = Math.expm1(shell / 100);

  // How fast the stars from half to twice the half mass radius go around the axis, against the
  // circular speed there. A circular orbit's speed squared is its radius times the pull toward
  // the axis, and each star still holds the softened pull of every body from its last step
  const length = Math.hypot(spin.x, spin.y, spin.z) || 1;
  const axisX = spin.x / length;
  const axisY = spin.y / length;
  const axisZ = spin.z / length;
  let ringMass = 0;
  let around = 0;
  let circular = 0;
  const orbiting = world
    .query(Star, Mass, Position, Velocity, Acceleration)
    .select(R(Mass, Position, Velocity, Acceleration));
  for (const [mass, position, velocity, acceleration, { count }] of orbiting.tables()) {
    for (let i = 0; i < count; i++) {
      const x = position.x[i] - center.x;
      const y = position.y[i] - center.y;
      const z = position.z[i] - center.z;
      const height = x * axisX + y * axisY + z * axisZ;
      const radius = Math.sqrt(Math.max(x * x + y * y + z * z - height * height, 0));
      if (!(radius > 0.5 * halfMassRadius && radius < 2 * halfMassRadius)) continue;
      const vx = velocity.x[i] - bulk.x;
      const vy = velocity.y[i] - bulk.y;
      const vz = velocity.z[i] - bulk.z;
      const turning =
        (y * vz - z * vy) * axisX + (z * vx - x * vz) * axisY + (x * vy - y * vx) * axisZ;
      const pull = x * acceleration.x[i] + y * acceleration.y[i] + z * acceleration.z[i];
      const lift =
        height * (acceleration.x[i] * axisX + acceleration.y[i] * axisY + acceleration.z[i] * axisZ);
      ringMass += mass.value[i];
      around += (mass.value[i] * turning) / radius;
      circular += mass.value[i] * (lift - pull);
    }
  }

  world.set(Measurements, {
    gasMass,
    darkMatterMass,
    stellarMass,
    gasCount,
    darkMatterCount,
    starCount,
    halfMassRadius,
    rotation: circular > 0 ? around / Math.sqrt(ringMass * circular) : 0,
    metallicity: gasMass ? metals / gasMass : 0,
    formationRate: elapsed ? formed / Math.min(10, elapsed) : 0,
    due: elapsed + 0.5,
  });
}
