import type { Entity, World } from 'koota';
import { Gas } from '../gas/traits';
import { Time } from '../shared';
import { Star, Supernovae } from '../stars/traits';
import { COLLAPSE_DENSITY, COLLAPSE_RATE, REMNANT_CHANCE } from './config';
import { BlackHole } from './traits';

const step = { chance: 0 };

function collapse(gas: { density: number }, entity: Entity) {
  if (gas.density > COLLAPSE_DENSITY && Math.random() < step.chance) {
    entity.remove(Gas);
    entity.add(BlackHole);
  }
}

/**
 * Black holes begin two ways. A few supernovae leave one behind. Gas packed tight enough can also
 * collapse straight into one without forming stars first.
 */
export function seedBlackHoles(world: World) {
  for (const { entity } of world.get(Supernovae)!) {
    if (entity.has(Star) && Math.random() < REMNANT_CHANCE) {
      entity.remove(Star);
      entity.add(BlackHole);
    }
  }

  step.chance = COLLAPSE_RATE * world.get(Time)!.delta;
  world.query(Gas).each(collapse);
}
