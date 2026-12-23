import { R, system } from 'koota';
import { Position } from '../bodies/traits';
import { Gas } from '../gas/traits';
import { ENERGY, G, KILOPARSEC, LIGHT_SPEED, MEGAYEAR, SOLAR_MASS } from '../units';
import { RADIATIVE_EFFICIENCY } from './config';
import { BlackHole } from './traits';

// Period at the innermost stable circular orbit of a Schwarzschild hole, r = 6 GM/c².
// https://www.astro.auth.gr/documents/seminars/Petri-2004.pdf
export function innerPeriod(mass: number) {
  return (2 * Math.PI * 6 ** 1.5 * G * mass * MEGAYEAR) / LIGHT_SPEED ** 3;
}

/** Instantaneous emission and unattenuated incident flux. The thermal feedback
 * budget is spent separately by heatAroundBlackHoles. Sampling light adds no heat.
 */
export const updateRadiation = system((world) => {
  // Stefan-Boltzmann constant in solar masses per Myr³ per K⁴.
  const sigma = (5.670374419e-8 * MEGAYEAR ** 3) / SOLAR_MASS;
  world.query(BlackHole).each((hole) => {
    hole.gravitationalRadius = (G * hole.mass) / LIGHT_SPEED ** 2;
    hole.innerPeriod = innerPeriod(hole.mass);
    hole.luminosity =
      (RADIATIVE_EFFICIENCY * hole.accretionRate * LIGHT_SPEED ** 2 * ENERGY) / MEGAYEAR;

    // Outer thin disk at 2500 K, Shakura & Sunyaev (1973).
    // https://ui.adsabs.harvard.edu/abs/1973A%26A....24..337S/abstract
    hole.diskRadius = Math.cbrt(
      (3 * G * hole.mass * hole.accretionRate) / (8 * Math.PI * sigma * 2500 ** 4)
    );
    // Dust sublimation at 0.4 pc for 10³⁸ W, Nenkova et al. (2008).
    // https://arxiv.org/abs/0806.0512
    hole.dustRadius = 0.0004 * Math.sqrt(hole.luminosity / 1e38);

    // Approximate the transition from a thick, weakly fed flow to a thin disk
    // near 1% of Eddington. Narayan & Yi (1995). https://arxiv.org/abs/astro-ph/9411059
    const fed = Math.min(1, Math.max(0, (Math.log10(hole.eddingtonRatio) + 2.3) / 0.7));
    hole.thinFraction = fed * fed * (3 - 2 * fed);
    // A thin disk brightens toward its poles. Reserve 15% as an isotropic
    // component in this model. The angular mean of μ (1 + 2μ) is 7/6.
    // Kawaguchi & Mori (2010). https://arxiv.org/abs/1010.5799
    const directed = 0.85 * hole.thinFraction;
    hole.radiationPattern.$0 = 1 - directed;
    hole.radiationPattern.$1 = (6 / 7) * directed;
    const spin = Math.hypot(hole.spin.$0, hole.spin.$1, hole.spin.$2);
    for (let i = 0; i < 3; i++) {
      hole.diskAxis.set(i, spin > 0 ? hole.spin.at(i) / spin : Number(i === 1));
    }
  });

  // Inverse square dilution. https://www.starlink.ac.uk/devdocs/sc6.htx/sc6se5.html
  const sources: {
    x: number;
    y: number;
    z: number;
    nx: number;
    ny: number;
    nz: number;
    power: number;
    isotropic: number;
    directed: number;
  }[] = [];
  world.query(R(Position, BlackHole)).each(({ x, y, z }, hole) => {
    if (hole.luminosity > 0) {
      sources.push({
        x,
        y,
        z,
        nx: hole.diskAxis.$0,
        ny: hole.diskAxis.$1,
        nz: hole.diskAxis.$2,
        power: hole.luminosity / (4 * Math.PI * KILOPARSEC ** 2),
        isotropic: hole.radiationPattern.$0,
        directed: hole.radiationPattern.$1,
      });
    }
  });

  world.query(Gas, R(Position)).each(({ incident, smoothing }, position) => {
    let x = 0,
      y = 0,
      z = 0,
      total = 0;
    // Inside the unresolved core, limit the flux to the value at one kernel
    // dispersion. Opposite sources cancel directionally but both supply light.
    const core = Math.max(0.25 * smoothing, 1e-9);
    for (const source of sources) {
      const dx = source.x - position.x;
      const dy = source.y - position.y;
      const dz = source.z - position.z;
      const separation2 = dx * dx + dy * dy + dz * dz;
      const r2 = Math.max(core * core, separation2);
      const inverse = 1 / Math.sqrt(r2);
      // A kernel enclosing the source sees the angular mean at its center.
      const mu = Math.abs(dx * source.nx + dy * source.ny + dz * source.nz) * inverse;
      const angular = source.isotropic + source.directed * mu * (1 + 2 * mu);
      const flux = (source.power / r2) * (1 + (angular - 1) * (separation2 / r2));
      const weight = flux * inverse;
      x += weight * dx;
      y += weight * dy;
      z += weight * dz;
      total += flux;
    }
    incident.$0 = x;
    incident.$1 = y;
    incident.$2 = z;
    incident.$3 = total;
  });
});
