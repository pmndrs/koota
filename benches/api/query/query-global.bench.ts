/**
 * A system that moves entities by the world's time step. The step reaches the callback three
 * ways: read into a const the callback closes over, handed over by Global, and written into the
 * callback as a literal, which no system can do and is here as the floor.
 */
import assert from 'node:assert/strict';
import { bench, group } from '@pmndrs/labs';
import { createWorld, Global, trait } from 'koota';
import { warmWalks } from '../../warm-walks';

for (const count of [100, 1000, 10000]) {
  group(`${count} entities moved by a world trait @query-global`, () => {
    for (const mode of ['const', 'Global', 'literal'] as const) {
      bench(mode, function* () {
        warmWalks();
        const world = createWorld();
        const Position = trait({ x: 0.5 });
        const Velocity = trait({ x: 1.5 });
        const Time = trait({ delta: 0.5 });
        world.add(Time);
        const entities = Array.from({ length: count }, () => world.spawn(Position, Velocity));

        const walk = {
          const: () => {
            const { delta } = world.get(Time)!;
            world.query(Position, Velocity).each((position, velocity) => {
              position.x += velocity.x * delta;
            });
          },
          Global: () => {
            world.query(Position, Velocity, Global(Time)).each((position, velocity, time) => {
              position.x += velocity.x * time.delta;
            });
          },
          literal: () => {
            world.query(Position, Velocity).each((position, velocity) => {
              position.x += velocity.x * 0.5;
            });
          },
        }[mode];

        let walks = 0;
        yield {
          bench: () => {
            walks++;
            walk();
          },
          snapshot: () => {
            for (const entity of entities) assert.equal(entity.get(Position)!.x, 0.5 + walks * 0.75);
            return count;
          },
        };
        world.destroy();
      });
    }
  });
}
