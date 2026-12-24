import { type Cursor, R, type World } from 'koota';
import { vec3 } from 'math/view';
import { Mass, Position, Velocity } from '../../bodies/traits';
import { Gas } from '../../gas/traits';
import { DarkMatter } from '../../halo/traits';
import { Star } from '../../stars/traits';
import { KM_PER_S } from '../../units';
import { measureStars, stellarWidth } from './stellar-density';
import { Sprite } from './traits';

/**
 * Spreads a star cluster's samples as it ages and stretches them along its orbit. Its light comes
 * from its age on the GPU.
 */
function spreadStar(sprite: Cursor<typeof Sprite>, age: number, vx: number, vy: number, vz: number) {
  // Start with the gas velocity dispersion of about 10 km/s, Tamburro et al. 2009.
  // https://arxiv.org/abs/0903.0183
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
  world
    .query(Sprite, R(Position, Gas, Mass, Velocity))
    .each((sprite, position, gas, mass, velocity) => {
      vec3.set(sprite.position, position.x, position.y, position.z);
      vec3.set(sprite.drift, velocity.x, velocity.y, velocity.z);
      sprite.size = 2 * gas.smoothing;

      const state = sprite.state;
      state.$0 = gas.density;
      state.$1 = gas.energy;
      state.$2 = gas.metals;
      state.$3 = mass.value;
      sprite.incident.$0 = gas.incident.$0;
      sprite.incident.$1 = gas.incident.$1;
      sprite.incident.$2 = gas.incident.$2;
      sprite.incident.$3 = gas.incident.$3;
    });

  measureStars(world);
  world.query(Sprite, R(Position, Velocity, Star)).each((sprite, { x, y, z }, velocity, star) => {
    vec3.set(sprite.position, x, y, z);
    sprite.birthRadius = star.birthRadius || 0.3;
    spreadStar(sprite, star.age, velocity.x, velocity.y, velocity.z);
  });
}

/** Moves the dark matter's sprites to where it is. A frontend skips this while it is hidden. */
export function placeDarkMatter(world: World) {
  world.query(Sprite, R(Position), DarkMatter).each((sprite, { x, y, z }) => {
    vec3.set(sprite.position, x, y, z);
  });
}
