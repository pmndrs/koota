import { assert, bench, group } from '@pmndrs/labs';
import { createWorld, trait, type World } from 'koota';
import { mulberry32 } from 'math/random';
import { warmWalks } from '../../warm-walks';

const Position = trait({ x: 0, y: 0 });
const Acceleration = trait({ x: 0, y: 0 });

group('N-body 2k @n-body @rows', () => {
  for (const run of [each, eachRow]) {
    bench(run.name, function* () {
      warmWalks();
      const world = createWorld();
      const random = mulberry32.create(42);
      for (let i = 0; i < 2000; i++) {
        world.spawn(
          Position({ x: mulberry32.sample(random) * 1000, y: mulberry32.sample(random) * 1000 }),
          Acceleration
        );
        // Leave gaps to exercise sparse pages.
        world.spawn();
      }

      const checksum = () => {
        let x = 0;
        let y = 0;
        world.query(Acceleration).each((acceleration, entity) => {
          x += acceleration.x * (entity.id() + 1);
          y += acceleration.y * (entity.id() + 1);
        });
        return [x, y];
      };

      each(world);
      const expected = checksum();
      // Warm up the repeated frame work before measurement.
      for (let i = 0; i < 20; i++) run(world);
      world.query(Acceleration).each((acceleration) => {
        acceleration.x = 0;
        acceleration.y = 0;
      });

      // Positions stay fixed and each pass overwrites acceleration.
      yield {
        bench: () => run(world),
        snapshot: () => {
          const actual = checksum();
          assert.equal(actual, expected);
          return actual;
        },
      };
      world.destroy();
    }).baseline(run === each);
  }
});

function each(world: World) {
  const sources = world.query(Position);
  // The pull adds up in the trait itself, as a system would write it.
  world.query(Position, Acceleration).each((position, acceleration) => {
    acceleration.x = 0;
    acceleration.y = 0;
    sources.each((other) => {
      const dx = other.x - position.x;
      const dy = other.y - position.y;
      const inverseDistance = 1 / Math.sqrt(dx * dx + dy * dy + 1);
      const force = inverseDistance * inverseDistance * inverseDistance;
      acceleration.x += dx * force;
      acceleration.y += dy * force;
    });
  });
}

/**
 * The body being pulled and the pull on it added up so far. The callback that adds one source's
 * pull is declared once and reads the body from here. A callback made for each body would read
 * the body from its scope, which makes the walk several times slower.
 */
const body = { x: 0, y: 0 };
const pull = { x: 0, y: 0 };

function attractRow(other: { x: number[]; y: number[] }, row: number) {
  const dx = other.x[row] - body.x;
  const dy = other.y[row] - body.y;
  const inverseDistance = 1 / Math.sqrt(dx * dx + dy * dy + 1);
  const force = inverseDistance * inverseDistance * inverseDistance;
  pull.x += dx * force;
  pull.y += dy * force;
}

function eachRow(world: World) {
  const bodies = world.query(Position, Acceleration);
  const sources = bodies.select(Position);
  bodies.eachRow((position, acceleration, row) => {
    body.x = position.x[row];
    body.y = position.y[row];
    pull.x = 0;
    pull.y = 0;
    sources.eachRow(attractRow);
    acceleration.x[row] = pull.x;
    acceleration.y[row] = pull.y;
  });
}
