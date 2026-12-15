import { type Columns, R, type ReadonlyColumns, type World } from 'koota';
import { Mass, Position, Velocity } from '../../bodies/traits';
import { temperatureOf } from '../../cooling/rates';
import { DarkMatter } from '../../dark-matter/traits';
import { Gas } from '../../gas/traits';
import { Star } from '../../stars/traits';
import {
  hydrogenDensity,
  HYDROGEN_FRACTION,
  KILOPARSEC,
  KM_PER_S,
  PROTON_MASS,
  SOLAR_MASS,
  SOLAR_METALLICITY,
} from '../../units';
import { measureStars, stellarWidth } from './stellar-density';
import { Brightness, Sprite } from './traits';

type Stop = [at: number, r: number, g: number, b: number];
const color = { r: 0, g: 0, b: 0 };

// One association spans several H II regions. With the fading edges, the bright
// cores span tens of parsecs, guided by the PHANGS Hα catalogue (Barnes et al. 2025).
export const NEBULA_DIAMETER = 0.18; // kpc

function gradient(stops: Stop[], at: number) {
  let i = 1;
  while (i < stops.length - 1 && at > stops[i][0]) i++;
  const [from, r0, g0, b0] = stops[i - 1];
  const [to, r, g, b] = stops[i];
  const t = Math.min(Math.max((at - from) / (to - from), 0), 1);
  color.r = r0 + (r - r0) * t;
  color.g = g0 + (g - g0) * t;
  color.b = b0 + (b - b0) * t;
}

// A false-color view of the gas by log temperature. The cooling gas is blue,
// the hot halo is muted amber and the hottest feedback bubbles are white.
const temperatures: Stop[] = [
  [4, 0.23, 0.47, 1],
  [4.6, 0.52, 0.77, 1],
  [5.5, 0.8, 0.85, 1],
  [6.3, 0.84, 0.57, 0.43],
  [7.3, 1, 0.53, 0.34],
  [8.5, 1.6, 1.4, 1],
];

// Star clusters by the log of their age in megayears: blue while their massive stars live, then
// yellow and red as only the long lived small stars remain. The colors are all equally bright, and
// how a cluster fades is up to its brightness
const ages: Stop[] = [
  [0, 0.83, 1, 1.48],
  [1.5, 0.9, 1.01, 1.2],
  [2.5, 1.05, 1, 0.89],
  [3.5, 1.34, 0.94, 0.6],
];

// The light metered so far and its brightness weighted by it
const meter = { light: 0, weighted: 0 };

/**
 * Writes the current color at a brightness into three numbers of a column, and meters the light
 * something that size shows, counted no brighter than most.
 */
function shine(
  into: Float32Array,
  at: number,
  size: number,
  brightness: number,
  most: number,
  visible = 1
) {
  const shown = Math.min((0.2126 * color.r + 0.7152 * color.g + 0.0722 * color.b) * brightness, most);
  if (shown > 0) {
    meter.light += shown * size * size * visible;
    meter.weighted += shown * shown * size * size * visible;
  }
  into[at] = color.r * brightness;
  into[at + 1] = color.g * brightness;
  into[at + 2] = color.b * brightness;
}

/** Narrows a row of three columns of doubles into one of single precision. */
function narrow(into: Float32Array, { x, y, z }: ReadonlyColumns<typeof Position>, row: number) {
  into[row * 3] = x[row];
  into[row * 3 + 1] = y[row];
  into[row * 3 + 2] = z[row];
}

/**
 * Spread each particle's light over its kernel. Denser gas shines more brightly
 * and a larger projected area dilutes both the glow and the dust column.
 *
 * Gas also holds dust, which dims the starlight that passes through it. The Milky Way's gas dims
 * visible light by a magnitude for every 1.87 × 10^21 hydrogen atoms per square centimeter in the
 * way, Bohlin et al. 1978. Hot gas wears dust away, so it lasts below 10^5 K and is gone by
 * 10^6, Draine & Salpeter 1979.
 *
 * The gas that holds dust is gathered into clouds far smaller than a particle, each about 170
 * solar masses per square parsec through, Solomon et al. 1987. A cloud blocks no more than the
 * light that meets it however much dust it holds, so clouds of optical depth τ dim only
 * (1 - e^-τ) / τ as much as their dust would if spread evenly, Natta & Panagia 1984. The gas is
 * given the optical depth its clouds have when scattered over a square as wide as its kernel.
 */
function shadeGas(
  sprite: Columns<typeof Sprite>,
  row: number,
  mass: number,
  gas: ReadonlyColumns<typeof Gas>
) {
  const density = gas.density[row];
  const heat = Math.log10(temperatureOf(density, gas.energy[row]));
  gradient(temperatures, heat);
  const diameter = 2 * gas.smoothing[row];
  // Optically thin emission scales roughly as density squared, so a particle
  // of fixed mass shines in proportion to its density. Soften the transition
  // to the unresolved cold phase and leave a trace of the diffuse halo.
  const hydrogen = hydrogenDensity(density);
  const glow = 0.27 + (0.73 * hydrogen) / (hydrogen + 0.1);
  shine(sprite.light, row * 3, diameter, (0.48 * glow) / diameter ** 2, 0.135);
  sprite.size[row] = diameter;
  // Hydrogen atoms per square centimeter in a solar mass per square kiloparsec
  const atoms = (HYDROGEN_FRACTION * SOLAR_MASS) / PROTON_MASS / (KILOPARSEC * 100) ** 2;
  // Approximate Rémy-Ruyer et al. 2014, Table 1, locally. Dust per gas mass
  // falls roughly as Z³ below a quarter solar and as Z above it. Use total
  // metals relative to solar (Asplund et al. 2009) as a proxy for O/H.
  const solar = gas.metals[row] / SOLAR_METALLICITY;
  const dustRatio = solar * Math.min(4 * solar, 1) ** 2;
  const dust = (atoms / 1.87e21 / 1.086) * dustRatio * Math.min(Math.max(6 - heat, 0), 1);
  const cloud = dust * 1.7e8;
  sprite.dust[row] = cloud > 0 ? (-Math.expm1(-cloud) / 1.7e8) * (mass / diameter ** 2) : 0;
}

/**
 * The stellar population fades as its massive stars die, Bruzual & Charlot 2003. Its intrinsic
 * light uses a fixed reference diameter. The shader divides it between the visible samples.
 */
function shadeStar(
  sprite: Columns<typeof Sprite>,
  row: number,
  age: number,
  vx: number,
  vy: number,
  vz: number
) {
  gradient(ages, Math.log10(Math.max(age, 1)));
  // Estimate the exposed fraction for the light meter. Each sample clears its own dust on the GPU.
  const t = Math.min(age / 4, 1);
  shine(
    sprite.light,
    row * 3,
    0.15,
    1.5 * Math.min(1, (age / 3) ** -0.8),
    Infinity,
    t * t * (3 - 2 * t)
  );

  // Start with the gas velocity dispersion of about 10 km/s, Tamburro et al. 2009.
  // Blend into the local stellar field as the association dissolves.
  const at = row * 3;
  const width = stellarWidth(sprite.position[at], sprite.position[at + 1], sprite.position[at + 2]);
  const travel = 10 * KM_PER_S * age;
  const spread = (travel * width) / Math.hypot(travel, width);
  sprite.size[row] = spread;
  // Velocity changes in discrete kicks. Let the shear follow the orbit over two
  // simulated Myr so each kick doesn't swing the whole population at once.
  const previous = sprite.age[row];
  sprite.age[row] = age;
  const follow = previous === 0 ? 1 : -Math.expm1((previous - sprite.age[row]) / 2);
  const drift = spread / Math.SQRT2 / Math.max(Math.hypot(vx, vy, vz), 1e-9);
  sprite.drift[at] += (vx * drift - sprite.drift[at]) * follow;
  sprite.drift[at + 1] += (vy * drift - sprite.drift[at + 1]) * follow;
  sprite.drift[at + 2] += (vz * drift - sprite.drift[at + 2]) * follow;

  if (age >= 10) {
    sprite.nebula.fill(0, row * 3, row * 3 + 3);
    return;
  }
  color.r = 1;
  color.g = 0.19;
  color.b = 0.34;
  // Hα fades steeply after the first few Myr (Starburst99, Barnes et al.
  // 2021, Fig. 7). Let it emerge as each young population clears its dust.
  const ionizing = (1 - (age / 10) ** 2) / (1 + (age / 3.5) ** 5);
  const visible = Math.min(age / 2, 1);
  // Four associations have the same area as one with twice the diameter.
  const glow = 0.5 * visible * visible * (3 - 2 * visible) * ionizing;
  shine(sprite.nebula, at, 2 * NEBULA_DIAMETER, glow, Infinity);
}

/** Shades everything that gives light, the gas and the stars, and meters how bright they are. */
export function shadeLuminous(world: World) {
  meter.light = 0;
  meter.weighted = 0;
  world
    .query(Sprite, R(Position, Gas, Mass, Velocity))
    .eachRow((sprite, position, gas, mass, velocity, row) => {
      narrow(sprite.position, position, row);
      narrow(sprite.drift, velocity, row);
      shadeGas(sprite, row, mass.value[row], gas);
    });
  measureStars(world);
  world
    .query(Sprite, R(Position, Velocity, Star))
    .eachRow((sprite, position, { x, y, z }, { age }, row) => {
      narrow(sprite.position, position, row);
      shadeStar(sprite, row, age[row], x[row], y[row], z[row]);
    });
  world.set(Brightness, { typical: meter.light > 0 ? meter.weighted / meter.light : 0 });
}

/** Moves the dark matter's sprites to where it is. A frontend skips this while it is hidden. */
export function shadeDarkMatter(world: World) {
  world.query(Sprite, R(Position), DarkMatter).eachRow((sprite, position, row) => {
    narrow(sprite.position, position, row);
  });
}
