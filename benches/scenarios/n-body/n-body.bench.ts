/**
 * For steady numeric data, the cost per pair with `each` should stay close to direct
 * column access with `tables()`, even after entity ids have been recycled.
 *
 * Dimensions: light and hot data, uniform and steady traits, no links, headless.
 * Axes tested: none on its own. It shows the cost of a row at scale, and its rows compare `each`
 * with `tables()` and one table owned by the world.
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
import { createWorld, R, system, type Entity, type TraitRecord } from 'koota';
import { mulberry32 } from 'math/random';
import { churn } from '../../churn';
import { COUNT } from '../../size';
import { warmWalks } from '../../warm-walks';
import { Acceleration, Bodies, Position } from './traits';

const BODIES = Math.min(COUNT, 2048);

const each = system((world) => {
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
});

/** Every body against every body, over the columns of the tables as they are stored. */
const tables = system((world) => {
  const all = world.query(R(Position), Acceleration).tables();
  for (const { table } of all) {
    const [position, acceleration] = table.columns;
    const count = table.count;
    for (let row = 0; row < count; row++) {
      const x = position.x[row];
      const y = position.y[row];
      let ax = 0;
      let ay = 0;
      for (const { table: source } of all) {
        const [other] = source.columns;
        const sources = source.count;
        for (let j = 0; j < sources; j++) {
          const dx = other.x[j] - x;
          const dy = other.y[j] - y;
          // In two dimensions the pull falls off with distance, so a pair costs one division.
          const force = 1 / (dx * dx + dy * dy + 1);
          ax += dx * force;
          ay += dy * force;
        }
      }
      acceleration.x[row] = ax;
      acceleration.y[row] = ay;
    }
  }
});

/** The world owns one row per body, addressed by index for both sides of a pair. */
const owned = system((world) => {
  const {
    columns: { x, y, ax, ay },
    count,
  } = world.get(Bodies)!;
  for (let row = 0; row < count; row++) {
    const px = x[row];
    const py = y[row];
    let sumX = 0;
    let sumY = 0;
    for (let j = 0; j < count; j++) {
      const dx = x[j] - px;
      const dy = y[j] - py;
      const force = 1 / (dx * dx + dy * dy + 1);
      sumX += dx * force;
      sumY += dy * force;
    }
    ax[row] = sumX;
    ay[row] = sumY;
  }
});

group(`N-body ${BODIES} after churn @n-body @rows @hot @steady`, () => {
  for (const [name, run] of Object.entries({ each, tables, owned })) {
    bench(name, { baseline: run === each }, function* () {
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
      const checksum = (table?: TraitRecord<typeof Bodies>) => {
        let x = 0;
        let y = 0;
        for (let i = 0; i < bodies.length; i++) {
          if (table) {
            x += table.columns.ax[i] * (i + 1);
            y += table.columns.ay[i] * (i + 1);
          } else {
            const acceleration = bodies[i].get(Acceleration)!;
            x += acceleration.x * (i + 1);
            y += acceleration.y * (i + 1);
          }
        }
        return [x, y];
      };

      each(world);
      const expected = checksum();
      // Use the same initial positions and the entity walk's answer for every variant.
      if (run === owned) {
        world.add(Bodies);
        const table = world.get(Bodies)!;
        table.resize(BODIES);
        for (const [i, body] of bodies.entries()) {
          const { x, y } = body.get(Position)!;
          table.columns.x[i] = x;
          table.columns.y[i] = y;
          body.destroy();
        }
      }
      const table = world.get(Bodies);
      // Warm up the repeated frame work before measurement.
      for (let i = 0; i < 20; i++) run(world);
      if (table) {
        table.columns.ax.fill(0);
        table.columns.ay.fill(0);
      } else {
        world.query(Acceleration).each((acceleration) => {
          acceleration.x = 0;
          acceleration.y = 0;
        });
      }

      // Positions stay fixed and each pass overwrites acceleration.
      yield {
        step: () => run(world),
        snapshot: () => {
          const actual = checksum(table);
          assert.equal(actual, expected);
          return actual;
        },
      };
      world.destroy();
    });
  }
});
