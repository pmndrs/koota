import {
  type Columns,
  createActions,
  f32,
  getEntityId,
  R,
  type ReadonlyColumns,
  trait,
  type World,
} from 'koota';
import { Mass, Position, Velocity } from '../bodies/traits';
import { temperatureOf } from '../cooling/systems';
import { DarkMatter } from '../dark-matter/traits';
import { Gas } from '../gas/traits';
import { Star } from '../stars/traits';
import { HYDROGEN_FRACTION, KILOPARSEC, KM_PER_S, PROTON_MASS, SOLAR_MASS } from '../units';

/**
 * What a body looks like, in single precision columns a renderer uploads as they are. The
 * simulation keeps doubles, so shading narrows them into these and nothing is packed again.
 *
 * Position and size are in kiloparsecs. Light is the body's color times its brightness. Key is a
 * number that stays with the body from frame to frame, for a renderer to scatter what it breaks
 * it into by. Drift is how far what a star cluster breaks into has spread each way along its path,
 * in kiloparsecs on each axis. Dust is how much a gas particle dims the light that passes through
 * it. Nebula is the light of the gas a young cluster ionizes around it.
 */
export const Sprite = trait({
  position: f32([0, 0, 0]),
  light: f32([0, 0, 0]),
  size: f32(0),
  key: f32(-1),
  drift: f32([0, 0, 0]),
  dust: f32(0),
  nebula: f32([0, 0, 0]),
});

// How bright what shines typically is per area, the average of each body's brightness weighted by
// the light it sends, for a frontend to set its exposure by. It belongs to the galaxy, not the
// view, so it stays the same as the camera moves
export const Brightness = trait({ typical: 0 });

export const spriteActions = createActions((world) => ({
  /**
   * Gives every body a sprite. No body is spawned once the cosmos is made, so once is enough. An
   * entity's id is under 2^24, which a single precision float holds exactly.
   */
  attach: () => {
    world.add(Brightness);
    world.query(Position).add(Sprite);
    world
      .query(Position, Sprite)
      .select(Sprite)
      .eachTable(({ key }, { count, entities }) => {
        for (let row = 0; row < count; row++) {
          if (key[row] === -1) key[row] = getEntityId(entities[row]);
        }
      });
    // Dark matter gives no light of its own, so it is shown the same faint blue throughout
    world.query(Sprite, DarkMatter).eachTable(({ light, size }, { count }) => {
      for (let row = 0; row < count; row++) {
        light[row * 3] = 0.3 * 0.08;
        light[row * 3 + 1] = 0.35 * 0.08;
        light[row * 3 + 2] = 0.65 * 0.08;
        size[row] = 0.2;
      }
    });
  },
}));

type Stop = [at: number, r: number, g: number, b: number];
const color = { r: 0, g: 0, b: 0 };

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

// Gas by the log of its temperature: blue where it has cooled enough to form stars, white through
// the warm phase, orange in the hot halo and white again where a black hole heated it
const temperatures: Stop[] = [
  [4, 0.2, 0.4, 1],
  [4.6, 0.35, 0.75, 1],
  [5.5, 0.85, 0.85, 0.95],
  [6.3, 1, 0.5, 0.2],
  [7.3, 1, 0.25, 0.15],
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
function shine(into: Float32Array, at: number, size: number, brightness: number, most: number) {
  const shown = Math.min((0.2126 * color.r + 0.7152 * color.g + 0.0722 * color.b) * brightness, most);
  if (shown > 0) {
    meter.light += shown * size * size;
    meter.weighted += shown * shown * size * size;
  }
  into[at] = color.r * brightness;
  into[at + 1] = color.g * brightness;
  into[at + 2] = color.b * brightness;
}

/** Narrows the first count rows of three columns of doubles into one of single precision. */
function narrow(into: Float32Array, { x, y, z }: ReadonlyColumns<typeof Position>, count: number) {
  for (let row = 0; row < count; row++) {
    into[row * 3] = x[row];
    into[row * 3 + 1] = y[row];
    into[row * 3 + 2] = z[row];
  }
}

/**
 * Each gas particle is drawn as large as its kernel, so it covers the region its mass fills. Its
 * brightness falls with its area, so the light it adds over the sky follows the gas's surface
 * density, dense disk gas bright and the hot halo a faint haze. Dense gas shows no brighter than
 * the opaque gas a renderer levels it off at, so it is metered no brighter than that.
 *
 * Gas also holds dust, which dims the starlight that passes through it. The Milky Way's gas dims
 * visible light by a magnitude for every 1.87 × 10^21 hydrogen atoms per square centimeter in the
 * way, Bohlin et al. 1978, and the dust in gas goes with its metals, 0.0134 of the Sun's mass,
 * Asplund et al. 2009. Hot gas wears dust away, so it lasts below 10^5 K and is gone by 10^6,
 * Draine & Salpeter 1979.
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
  smoothing: number,
  temperature: number,
  metals: number
) {
  const heat = Math.log10(temperature);
  gradient(temperatures, heat);
  shine(sprite.light, row * 3, smoothing, 0.3 / smoothing ** 2, 0.25);
  sprite.size[row] = smoothing;
  // Hydrogen atoms per square centimeter in a solar mass per square kiloparsec
  const atoms = (HYDROGEN_FRACTION * SOLAR_MASS) / PROTON_MASS / (KILOPARSEC * 100) ** 2;
  // The optical depth of a solar mass of this gas per square kiloparsec, and of one of its clouds
  const dust = (atoms / 1.87e21 / 1.086) * (metals / 0.0134) * Math.min(Math.max(6 - heat, 0), 1);
  const cloud = dust * 1.7e8;
  sprite.dust[row] = cloud > 0 ? (-Math.expm1(-cloud) / 1.7e8) * (mass / smoothing ** 2) : 0;
}

/**
 * A newborn cluster grows from nothing to its full size over its first megayear. Its light holds
 * until its most massive stars start to die at about three million years, then falls about as the
 * -0.8 power of its age, as models of aging star populations find, Bruzual & Charlot 2003. That is
 * a hundredfold dimmer by a billion years, so young clusters outshine the old ones far more massive.
 *
 * Stars form in groups that do not hold together. They leave with the random motion of the gas
 * that made them, about 10 km/s, Tamburro et al. 2009, and those on slightly wider or tighter
 * orbits fall behind or pull ahead, so a group stretches along its orbit at about that speed over
 * the square root of two. The knots of young stars seen in nearby galaxies have blended into the
 * field by about a hundred million years, Gieles et al. 2008, Bastian et al. 2009. A particle's
 * stars drift each way along its path the same way, up to half a kiloparsec, about as far as the
 * particles are apart, past which the particles themselves show where the stars went.
 *
 * A young cluster's massive stars also ionize the gas around them, and its hydrogen glows pink as
 * it recombines, the H II regions that trace where stars are forming. The glow fades over about
 * ten million years as the stars that make the ultraviolet burn out.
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
  const size = 0.15 * Math.min(age, 1);
  shine(sprite.light, row * 3, size, 1.5 * Math.min(1, (age / 3) ** -0.8), Infinity);
  sprite.size[row] = size;
  const drift =
    Math.min(0.5, ((10 * KM_PER_S) / Math.SQRT2) * age) / Math.max(Math.hypot(vx, vy, vz), 1e-9);
  sprite.drift[row * 3] = vx * drift;
  sprite.drift[row * 3 + 1] = vy * drift;
  sprite.drift[row * 3 + 2] = vz * drift;

  if (age >= 10) {
    sprite.nebula.fill(0, row * 3, row * 3 + 3);
    return;
  }
  color.r = 1;
  color.g = 0.15;
  color.b = 0.35;
  // One at birth, falling to zero at ten million years as the massive stars burn out
  shine(sprite.nebula, row * 3, 0.8, 0.5 * (1 - age / 10) ** 2, Infinity);
}

/** Shades everything that gives light, the gas and the stars, and meters how bright they are. */
export function shadeLuminous(world: World) {
  meter.light = 0;
  meter.weighted = 0;
  world.query(Sprite, R(Position, Gas, Mass)).eachTable((sprite, position, gas, mass, { count }) => {
    narrow(sprite.position, position, count);
    for (let row = 0; row < count; row++) {
      const temperature = temperatureOf(gas.density[row], gas.energy[row]);
      shadeGas(sprite, row, mass.value[row], gas.smoothing[row], temperature, gas.metals[row]);
    }
  });
  world
    .query(Sprite, R(Position, Velocity, Star))
    .eachTable((sprite, position, { x, y, z }, { age }, { count }) => {
      narrow(sprite.position, position, count);
      for (let row = 0; row < count; row++) shadeStar(sprite, row, age[row], x[row], y[row], z[row]);
    });
  world.set(Brightness, { typical: meter.light > 0 ? meter.weighted / meter.light : 0 });
}

/** Moves the dark matter's sprites to where it is. A frontend skips this while it is hidden. */
export function shadeDarkMatter(world: World) {
  world.query(Sprite, R(Position), DarkMatter).eachTable((sprite, position, { count }) => {
    narrow(sprite.position, position, count);
  });
}
