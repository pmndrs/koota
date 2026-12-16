import { type Cursor, R, type ReadonlyColumns, type World } from 'koota';
import { Mass, Position, Velocity } from '../../bodies/traits';
import { DarkMatter } from '../../dark-matter/traits';
import { Gas } from '../../gas/traits';
import { Star } from '../../stars/traits';
import { KM_PER_S } from '../../units';
import { measureStars, stellarWidth } from './stellar-density';
import { Sprite } from './traits';

/** Narrows three columns of doubles into one of single precision. */
function narrow(into: Float32Array, { x, y, z }: ReadonlyColumns<typeof Position>, count: number) {
  for (let row = 0; row < count; row++) {
    into[row * 3] = x[row];
    into[row * 3 + 1] = y[row];
    into[row * 3 + 2] = z[row];
  }
}

/**
 * Spreads a star cluster's samples as it ages and stretches them along its orbit. Its light comes
 * from its age on the GPU.
 */
function spreadStar(sprite: Cursor<typeof Sprite>, age: number, vx: number, vy: number, vz: number) {
  // Start with the gas velocity dispersion of about 10 km/s, Tamburro et al. 2009.
  // Blend into the local stellar field as the association dissolves.
  const { position, drift } = sprite;
  const width = stellarWidth(position.$0, position.$1, position.$2);
  const travel = 10 * KM_PER_S * age;
  const spread = (travel * width) / Math.sqrt(travel * travel + width * width);
  sprite.size = spread;
  // Velocity changes in discrete kicks. Let the shear follow the orbit over two
  // simulated Myr so each kick doesn't swing the whole population at once.
  const previous = sprite.age;
  sprite.age = age;
  const follow = previous === 0 ? 1 : -Math.expm1((previous - sprite.age) / 2);
  const reach = spread / Math.SQRT2 / Math.max(Math.sqrt(vx * vx + vy * vy + vz * vz), 1e-9);
  drift.$0 += (vx * reach - drift.$0) * follow;
  drift.$1 += (vy * reach - drift.$1) * follow;
  drift.$2 += (vz * reach - drift.$2) * follow;
}

/**
 * Places everything that gives light, for the GPU to light. Gas is handed over as it is and a star
 * cluster with its age and how far it has spread.
 */
export function placeLuminous(world: World) {
  const clouds = world.query(Sprite, R(Position, Gas, Mass, Velocity));
  for (const [sprite, position, gas, mass, velocity, { count }] of clouds.tables()) {
    narrow(sprite.position, position, count);
    narrow(sprite.drift, velocity, count);
    for (let row = 0; row < count; row++) {
      sprite.size[row] = 2 * gas.smoothing[row];
      sprite.state[row * 4] = gas.density[row];
      sprite.state[row * 4 + 1] = gas.energy[row];
      sprite.state[row * 4 + 2] = gas.metals[row];
      sprite.state[row * 4 + 3] = mass.value[row];
    }
  }
  measureStars(world);
  world.query(Sprite, R(Position, Velocity, Star)).each((sprite, { x, y, z }, velocity, { age }) => {
    sprite.position.$0 = x;
    sprite.position.$1 = y;
    sprite.position.$2 = z;
    spreadStar(sprite, age, velocity.x, velocity.y, velocity.z);
  });
}

/** Moves the dark matter's sprites to where it is. A frontend skips this while it is hidden. */
export function placeDarkMatter(world: World) {
  const halo = world.query(Sprite, R(Position), DarkMatter);
  for (const [sprite, position, { count }] of halo.tables()) {
    narrow(sprite.position, position, count);
  }
}
