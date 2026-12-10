import { createActions, trait } from 'koota';
import { Time } from '../time/traits';
import { fountainLaunch } from './fountain';
import { Color, ParticleCycle, Position, Size, Velocity } from './traits';

// Vary each particle's trait set so that recycling exercises different combinations.
const tags = Array.from({ length: 100 }, () => trait());

export const particleActions = createActions((world) => {
  function emit(count: number, start: 'at-nozzle' | 'in-flight') {
    const { floor, limit } = world.get(ParticleCycle)!;
    const available = limit - world.query(Position, Velocity, Size, Color).length;
    const seconds = world.get(Time)!.current / 1000;
    const amount = Math.min(count, available);
    for (let i = 0; i < amount; i++) {
      const tagCount = Math.floor(Math.random() * 20);
      const particleTags = Array.from(
        { length: tagCount },
        () => tags[Math.floor(Math.random() * tags.length)]
      );
      world.spawn(
        ...fountainLaunch(seconds, floor, start),
        Size({ value: (1 + tagCount) * 0.2 }),
        ...particleTags
      );
    }
  }

  return {
    initialize: () => emit(world.get(ParticleCycle)!.limit, 'in-flight'),
    spawn: (count = 1) => emit(count, 'at-nozzle'),
    setLimit: (limit: number) => {
      if (!Number.isSafeInteger(limit) || limit < 0) {
        throw new RangeError('Particle limit must be a non-negative integer');
      }
      world.set(ParticleCycle, { limit });
      const particles = world.query(Position, Velocity, Size, Color);
      if (particles.length > limit) {
        particles.forEach((entity, index) => {
          if (index >= limit) entity.destroy();
        });
      } else if (!world.get(ParticleCycle)!.drain) {
        emit(limit - particles.length, 'in-flight');
      }
    },
  };
});
