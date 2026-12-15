import { type Columns, R, type ReadonlyColumns, type World } from 'koota';
import { Mass, Position, Velocity } from '../../bodies/traits';
import { DarkMatter } from '../../dark-matter/traits';
import { Gas } from '../../gas/traits';
import { Star } from '../../stars/traits';
import { KM_PER_S } from '../../units';
import { measureStars, stellarWidth } from './stellar-density';
import { Sprite } from './traits';

/** Narrows a row of three columns of doubles into one of single precision. */
function narrow(into: Float32Array, { x, y, z }: ReadonlyColumns<typeof Position>, row: number) {
  into[row * 3] = x[row];
  into[row * 3 + 1] = y[row];
  into[row * 3 + 2] = z[row];
}

/**
 * Spreads a star cluster's samples as it ages and stretches them along its orbit. Its light comes
 * from its age on the GPU.
 */
function spreadStar(
  sprite: Columns<typeof Sprite>,
  row: number,
  age: number,
  vx: number,
  vy: number,
  vz: number
) {
  // Start with the gas velocity dispersion of about 10 km/s, Tamburro et al. 2009.
  // Blend into the local stellar field as the association dissolves.
  const at = row * 3;
  const width = stellarWidth(sprite.position[at], sprite.position[at + 1], sprite.position[at + 2]);
  const travel = 10 * KM_PER_S * age;
  const spread = (travel * width) / Math.sqrt(travel * travel + width * width);
  sprite.size[row] = spread;
  // Velocity changes in discrete kicks. Let the shear follow the orbit over two
  // simulated Myr so each kick doesn't swing the whole population at once.
  const previous = sprite.age[row];
  sprite.age[row] = age;
  const follow = previous === 0 ? 1 : -Math.expm1((previous - sprite.age[row]) / 2);
  const drift = spread / Math.SQRT2 / Math.max(Math.sqrt(vx * vx + vy * vy + vz * vz), 1e-9);
  sprite.drift[at] += (vx * drift - sprite.drift[at]) * follow;
  sprite.drift[at + 1] += (vy * drift - sprite.drift[at + 1]) * follow;
  sprite.drift[at + 2] += (vz * drift - sprite.drift[at + 2]) * follow;
}

/**
 * Places everything that gives light, for the GPU to light. Gas is handed over as it is and a star
 * cluster with its age and how far it has spread.
 */
export function placeLuminous(world: World) {
  world
    .query(Sprite, R(Position, Gas, Mass, Velocity))
    .eachRow((sprite, position, gas, mass, velocity, row) => {
      narrow(sprite.position, position, row);
      narrow(sprite.drift, velocity, row);
      sprite.size[row] = 2 * gas.smoothing[row];
      sprite.state[row * 4] = gas.density[row];
      sprite.state[row * 4 + 1] = gas.energy[row];
      sprite.state[row * 4 + 2] = gas.metals[row];
      sprite.state[row * 4 + 3] = mass.value[row];
    });
  measureStars(world);
  world
    .query(Sprite, R(Position, Velocity, Star))
    .eachRow((sprite, position, { x, y, z }, { age }, row) => {
      narrow(sprite.position, position, row);
      spreadStar(sprite, row, age[row], x[row], y[row], z[row]);
    });
}

/** Moves the dark matter's sprites to where it is. A frontend skips this while it is hidden. */
export function placeDarkMatter(world: World) {
  world.query(Sprite, R(Position), DarkMatter).eachRow((sprite, position, row) => {
    narrow(sprite.position, position, row);
  });
}
