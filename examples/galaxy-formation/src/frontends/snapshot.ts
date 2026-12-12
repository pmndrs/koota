import type { World } from 'koota';
import { BlackHole, Outbursts } from '../black-holes/traits';
import { Mass, Position, Velocity } from '../bodies/traits';
import { temperatureOf } from '../cooling/systems';
import { DARK_MATTER_COUNT, GAS_COUNT } from '../cosmos/config';
import { DarkMatter } from '../dark-matter/traits';
import { Gas, type GasRecord } from '../gas/traits';
import { Star, Supernovae } from '../stars/traits';
import { Time } from '../time/traits';
import { HYDROGEN_FRACTION, KILOPARSEC, KM_PER_S, PROTON_MASS, SOLAR_MASS } from '../units';

/**
 * Everything a frontend draws for one frame, packed from the world after the frame's steps. Each
 * particle is eleven numbers in a row: its position, its color, its size in kiloparsecs, a number
 * that stays with it from frame to frame, for a frontend to scatter what it breaks it into by, and
 * how far what it breaks into has drifted each way along its path, in kiloparsecs on each axis. For
 * gas the number that stays is instead how much its dust dims the light that passes through it.
 */
export const STRIDE = 11;
export type LayerData = { data: Float32Array; count: number };
export type Point = { x: number; y: number; z: number };
export type HoleData = Point & { mass: number; eddingtonRatio: number };
export type Snapshot = {
  darkMatter: LayerData;
  gas: LayerData;
  stars: LayerData;
  nebulae: LayerData;
  holes: HoleData[];
  // Supernovae and black hole outbursts since the last frame was drawn
  supernovae: Point[];
  outbursts: Point[];
  elapsed: number;
  stellarMass: number;
  // How bright what shines typically is per area, the average of each particle's brightness
  // weighted by the light it sends, for a frontend to set its exposure by. It belongs to the
  // galaxy, not the view, so it stays the same as the camera moves
  brightness: number;
};

function createLayerData(capacity: number): LayerData {
  return { data: new Float32Array(capacity * STRIDE), count: 0 };
}

export function createSnapshot(): Snapshot {
  // Each initial gas particle can become one star cluster with one nebula.
  return {
    darkMatter: createLayerData(DARK_MATTER_COUNT),
    gas: createLayerData(GAS_COUNT),
    stars: createLayerData(GAS_COUNT),
    nebulae: createLayerData(GAS_COUNT),
    holes: [],
    supernovae: [],
    outbursts: [],
    elapsed: 0,
    stellarMass: 0,
    brightness: 0,
  };
}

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

// The layer being filled, the brightest its light is metered as, zero when it is not metered, and
// the light metered so far and its brightness weighted by it
const fill = { layer: null as unknown as LayerData, most: 0, light: 0, weighted: 0 };

function place(
  position: Point,
  size: number,
  brightness: number,
  last = 0,
  drift = 0,
  heading = position
) {
  const { layer } = fill;
  const shown = Math.min(
    (0.2126 * color.r + 0.7152 * color.g + 0.0722 * color.b) * brightness,
    fill.most
  );
  if (shown > 0) {
    fill.light += shown * size * size;
    fill.weighted += shown * shown * size * size;
  }
  const at = layer.count++ * STRIDE;
  layer.data[at] = position.x;
  layer.data[at + 1] = position.y;
  layer.data[at + 2] = position.z;
  layer.data[at + 3] = color.r * brightness;
  layer.data[at + 4] = color.g * brightness;
  layer.data[at + 5] = color.b * brightness;
  layer.data[at + 6] = size;
  layer.data[at + 7] = last;
  layer.data[at + 8] = heading.x * drift;
  layer.data[at + 9] = heading.y * drift;
  layer.data[at + 10] = heading.z * drift;
}

// An entity's low bits, which a single precision float holds exactly
function placeDarkMatter(position: Point, entity: number) {
  color.r = 0.3;
  color.g = 0.35;
  color.b = 0.65;
  place(position, 0.2, 0.08, entity & 0xffffff);
}

/**
 * Each gas particle is drawn as large as its kernel, so it covers the region its mass fills. Its
 * brightness falls with its area, so the light it adds over the sky follows the gas's surface
 * density, dense disk gas bright and the hot halo a faint haze.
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
 * packed with the optical depth its clouds give when scattered over a square as wide as its kernel.
 */
function placeGas(position: Point, gas: GasRecord, mass: { value: number }) {
  const heat = Math.log10(temperatureOf(gas.density, gas.energy));
  gradient(temperatures, heat);
  // Hydrogen atoms per square centimeter in a solar mass per square kiloparsec
  const atoms = (HYDROGEN_FRACTION * SOLAR_MASS) / PROTON_MASS / (KILOPARSEC * 100) ** 2;
  // The optical depth of a solar mass of this gas per square kiloparsec, and of one of its clouds
  const dust = (atoms / 1.87e21 / 1.086) * (gas.metals / 0.0134) * Math.min(Math.max(6 - heat, 0), 1);
  const cloud = dust * 1.7e8;
  place(
    position,
    gas.smoothing,
    0.3 / gas.smoothing ** 2,
    cloud > 0 ? (-Math.expm1(-cloud) / 1.7e8) * (mass.value / gas.smoothing ** 2) : 0
  );
}

// How young a cluster still is, one at birth falling to zero at ten million years as its massive
// stars burn out
function youthOf(age: number) {
  return age < 10 ? (1 - age / 10) ** 2 : 0;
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
 */
function placeStar(position: Point, star: { age: number }, velocity: Point, entity: number) {
  gradient(ages, Math.log10(Math.max(star.age, 1)));
  place(
    position,
    0.15 * Math.min(star.age, 1),
    1.5 * Math.min(1, (star.age / 3) ** -0.8),
    entity & 0xffffff,
    Math.min(0.5, ((10 * KM_PER_S) / Math.SQRT2) * star.age) /
      Math.max(Math.hypot(velocity.x, velocity.y, velocity.z), 1e-9),
    velocity
  );
}

/**
 * A young cluster's massive stars ionize the gas around them, and its hydrogen glows pink as it
 * recombines, the H II regions that trace where stars are forming. The glow fades over about ten
 * million years as the stars that make the ultraviolet burn out.
 */
function placeNebula(position: Point, star: { age: number }) {
  if (star.age >= 10) return;
  color.r = 1;
  color.g = 0.15;
  color.b = 0.35;
  place(position, 0.8, 0.5 * youthOf(star.age));
}

const totals = { stellarMass: 0 };

/** Packs the world's current state into a snapshot. Dark matter is skipped while hidden. */
export function fillSnapshot(world: World, snapshot: Snapshot, showDarkMatter: boolean) {
  fill.light = 0;
  fill.weighted = 0;
  // Dark matter gives no light, and dense gas shows no brighter than the opaque gas the renderer
  // levels it off at
  fill.layer = snapshot.darkMatter;
  fill.most = 0;
  snapshot.darkMatter.count = 0;
  if (showDarkMatter) world.query(Position, DarkMatter).select(Position).each(placeDarkMatter);
  fill.layer = snapshot.gas;
  fill.most = 0.25;
  snapshot.gas.count = 0;
  world.query(Position, Gas, Mass).each(placeGas);
  fill.layer = snapshot.stars;
  fill.most = Infinity;
  snapshot.stars.count = 0;
  world.query(Position, Star, Velocity).each(placeStar);
  fill.layer = snapshot.nebulae;
  snapshot.nebulae.count = 0;
  world.query(Position, Star).select(Position, Star).each(placeNebula);
  snapshot.brightness = fill.light > 0 ? fill.weighted / fill.light : 0;

  totals.stellarMass = 0;
  world.query(Star, Mass).each((_star, mass) => {
    totals.stellarMass += mass.value;
  });
  snapshot.stellarMass = totals.stellarMass;
  snapshot.elapsed = world.get(Time)!.elapsed;
  snapshot.holes.length = 0;
  world.query(BlackHole, Position).each((hole, position) => {
    snapshot.holes.push({
      x: position.x,
      y: position.y,
      z: position.z,
      mass: hole.mass,
      eddingtonRatio: hole.eddingtonRatio,
    });
  });
}

/** Adds a step's supernovae and black hole outbursts to those the snapshot carries. */
export function collectEvents(world: World, snapshot: Snapshot) {
  for (const { x, y, z } of world.get(Supernovae)!) snapshot.supernovae.push({ x, y, z });
  for (const { x, y, z } of world.get(Outbursts)!) snapshot.outbursts.push({ x, y, z });
}
