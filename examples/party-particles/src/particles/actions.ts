import { createActions, trait } from 'koota';
import { Time } from '../time/traits';
import { fountainLaunch } from './fountain';
import { Color, Flutter, ParticleCycle, Position, Shimmer, Size, Velocity } from './traits';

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
      const launch = fountainLaunch(seconds, floor, start);
      const [r, g, b] = launch[2][1].rgba!;
      const size = (1 + tagCount) * 0.2;
      const kind = i % 3;
      const extra =
        kind === 1
          ? [
              Flutter({
                phase: Math.random(),
                sway: 75 + Math.random() * 55,
                drag: 0.65 + Math.random() * 0.35,
              }),
            ]
          : kind === 2
            ? [
                Shimmer({
                  phase: Math.random(),
                  speed: 1.6 + Math.random() * 1.6,
                  base: size,
                  rgb: [r, g, b],
                }),
              ]
            : [];
      world.spawn(...launch, Size({ value: size }), ...extra, ...particleTags);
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
        world.defer(() => {
          for (const [table, offset] of particles.select().tables()) {
            const keep = limit - offset;
            if (keep <= 0) table.destroyAll();
            else if (keep < table.count) table.destroy(table.count - keep);
          }
        });
      } else if (!world.get(ParticleCycle)!.drain) {
        emit(limit - particles.length, 'in-flight');
      }
    },
  };
});
