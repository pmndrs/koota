import { R, type TraitRecord, type World } from 'koota';
import { Mass, Position } from '../../bodies/traits';
import { DarkMatter } from '../../dark-matter/traits';
import { Gas } from '../../gas/traits';
import { Star } from '../../stars/traits';
import { Time } from '../../time/traits';
import type { Frame } from './traits';

/** Sum the physical particles independently of which layers the camera shows. */
export function measureGalaxy(
  world: World,
  center: TraitRecord<typeof Position> = { x: 0, y: 0, z: 0 }
): TraitRecord<typeof Frame> {
  let gasMass = 0;
  let gasCount = 0;
  let metals = 0;
  world.query(R(Gas, Mass)).eachTable((gas, mass, { count }) => {
    gasCount += count;
    for (let i = 0; i < count; i++) {
      gasMass += mass.value[i];
      metals += gas.metals[i] * mass.value[i];
    }
  });

  let darkMatterMass = 0;
  let darkMatterCount = 0;
  world
    .query(DarkMatter, Mass)
    .select(R(Mass))
    .eachTable(({ value }, { count }) => {
      darkMatterCount += count;
      for (let i = 0; i < count; i++) darkMatterMass += value[i];
    });

  const { elapsed } = world.get(Time)!;
  let stellarMass = 0;
  let starCount = 0;
  let formed = 0;
  // Logarithmic shells resolve about 10 pc at the nucleus and 1% in the outskirts.
  // Accumulating mass avoids sorting the stars for every snapshot.
  const shells = new Float64Array(1024);
  world.query(R(Star, Mass, Position)).eachTable((star, mass, position, { count }) => {
    starCount += count;
    for (let i = 0; i < count; i++) {
      const x = position.x[i] - center.x;
      const y = position.y[i] - center.y;
      const z = position.z[i] - center.z;
      const shell = Math.round(100 * Math.log1p(Math.sqrt(x * x + y * y + z * z)));
      shells[Math.min(shell, shells.length - 1)] += mass.value[i];
      stellarMass += mass.value[i];

      // Winds return mass to the gas. Count what formed at birth.
      if (star.age[i] < 10) formed += star.birthMass[i];
    }
  });

  let shell = 0;
  let enclosed = shells[0];
  while (enclosed < stellarMass / 2) enclosed += shells[++shell];
  return {
    gasMass,
    darkMatterMass,
    stellarMass,
    gasCount,
    darkMatterCount,
    starCount,
    halfMassRadius: Math.expm1(shell / 100),
    metallicity: gasMass ? metals / gasMass : 0,
    formationRate: elapsed ? formed / Math.min(10, elapsed) : 0,
  };
}
