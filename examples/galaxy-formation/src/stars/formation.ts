import type { Entity, World } from 'koota';
import { Gas } from '../gas/traits';
import { Time } from '../shared';
import { FORMATION_DENSITY, FORMATION_RATE } from './config';
import { Star } from './traits';

const step = { chance: 0 };

function form(gas: { density: number }, entity: Entity) {
  if (gas.density > FORMATION_DENSITY && Math.random() < step.chance) {
    entity.remove(Gas);
    entity.add(Star);
  }
}

/** Dense gas collapses into stars. The particle keeps its mass and motion. */
export function formStars(world: World) {
  step.chance = FORMATION_RATE * world.get(Time)!.delta;
  world.query(Gas).each(form);
}
