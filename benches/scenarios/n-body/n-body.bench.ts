/**
 * Hot and steady: many mutations and few structural changes.
 *
 * Every body reads every other body's position and writes its own acceleration. Nothing is
 * spawned, destroyed, added or removed while it is measured.
 *
 * The world is churned before the bodies are spawned. Steady means steady after the app has run
 * for a while, when ids have been handed out and given back in no order. A world spawned in id
 * order and measured at once is the best case for a walk by entity id and tells nothing about
 * how data is laid out later.
 *
 * This is bulk numeric data of the kind an app usually keeps out of the world. The pairs grow
 * with the square of the bodies, so a large run stops at 2,048 bodies, four million pairs a
 * frame. That is the run where layout matters.
 */
import { assert, bench, group } from '@pmndrs/labs';
import { createWorld, R, trait, type Entity, type World } from 'koota';
import { mulberry32 } from 'math/random';
import { churn } from '../../churn';
import { COUNT } from '../../size';
import { warmWalks } from '../../warm-walks';
import { Acceleration, Position } from './traits';

const BODIES = Math.min(COUNT, 2048);

/**
 * Gives the world a past before the bodies arrive. It spawns three entities for every body and
 * destroys two of them in no order, so the bodies that follow are given ids from all over the id
 * space, as they would be after a few seconds of play. The others that survive stay among them.
 */
function churn(world: World, random: ReturnType<typeof mulberry32.create>) {
  const others: Entity[] = [];
  for (let i = 0; i < BODIES * 3; i++) others.push(world.spawn());
  for (let i = others.length - 1; i > 0; i--) {
    const j = Math.floor(mulberry32.sample(random) * (i + 1));
    const swap = others[i];
    others[i] = others[j];
    others[j] = swap;
  }
  for (let i = 0; i < BODIES * 2; i++) others[i].destroy();
}

group(`N-body ${BODIES} after churn @n-body @rows @hot @steady`, () => {
  for (const run of [each, eachRow]) {
    bench(run.name, function* () {
      warmWalks();
      const world = createWorld();
      const random = mulberry32.create(42);
      churn(world, BODIES, random);
      const bodies: Entity[] = [];
      for (let i = 0; i < BODIES; i++) {
        bodies.push(
          world.spawn(
            Position({ x: mulberry32.sample(random) * 1000, y: mulberry32.sample(random) * 1000 }),
            Acceleration
          )
        );
      }

      // Each body is weighted by the order it was spawned in, so the sum does not depend on
      // which ids a world hands out after the churn.
      const checksum = () => {
        let x = 0;
        let y = 0;
        for (let i = 0; i < bodies.length; i++) {
          const acceleration = bodies[i].get(Acceleration)!;
          x += acceleration.x * (i + 1);
          y += acceleration.y * (i + 1);
        }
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
  const sources = world.query(R(Position));
  // The pull adds up in the trait itself, as a system would write it. Positions are only read.
  world.query(R(Position), Acceleration).each((position, acceleration) => {
    acceleration.x = 0;
    acceleration.y = 0;
    sources.each((other) => {
      const dx = other.x - position.x;
      const dy = other.y - position.y;
      // In two dimensions the pull falls off with distance, so a pair costs one division.
      const force = 1 / (dx * dx + dy * dy + 1);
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
  // In two dimensions the pull falls off with distance, so a pair costs one division.
  const force = 1 / (dx * dx + dy * dy + 1);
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
