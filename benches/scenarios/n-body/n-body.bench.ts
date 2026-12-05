/**
 * Hot and steady: many mutations and few structural changes.
 *
 * Every body reads every other body's position and writes its own acceleration. Nothing is
 * spawned, destroyed, added or removed while it is measured, so no row ever has to move. No trait
 * declares its storage.
 *
 * The world is churned before the bodies are spawned. Steady means steady after the app has run
 * for a while, when ids have been handed out and given back in no order. A world spawned in id
 * order and measured at once is the best case for storage by entity id and tells nothing about
 * how data is laid out later.
 *
 * This is the scenario that breaks the assumptions on purpose. It holds 2,000 bodies and walks
 * four million pairs a frame, which is bulk numeric data of the kind an app usually keeps out of
 * the world. It is here to show what each design does when one does not.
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
 * Gives the world a past before the bodies arrive. It spawns 6,000 entities and destroys 4,000 of
 * them in no order, so the bodies that follow are given ids from all over the id space, as they
 * would be after a few seconds of play. The 2,000 that survive stay among them.
 */
function churn(world: World, random: ReturnType<typeof mulberry32.create>) {
  const others: Entity[] = [];
  for (let i = 0; i < 6000; i++) others.push(world.spawn());
  for (let i = others.length - 1; i > 0; i--) {
    const j = Math.floor(mulberry32.sample(random) * (i + 1));
    const swap = others[i];
    others[i] = others[j];
    others[j] = swap;
  }
  for (let i = 0; i < 4000; i++) others[i].destroy();
}

group('N-body 2k after churn @n-body @pages @large @hot @steady', () => {
  for (const run of [each, eachRow, arrays]) {
    bench(run.name, function* () {
      warmWalks();
      const world = createWorld();
      const random = mulberry32.create(42);
      churn(world, BODIES, random);
      const bodies: Entity[] = [];
      plain = { px: [], py: [], ax: [], ay: [] };
      for (let i = 0; i < 2000; i++) {
        const x = mulberry32.sample(random) * 1000;
        const y = mulberry32.sample(random) * 1000;
        bodies.push(world.spawn(Position({ x, y }), Acceleration));
        plain.px.push(x);
        plain.py.push(y);
        plain.ax.push(0);
        plain.ay.push(0);
      }

      // Each body is weighted by the order it was spawned in, so the sum does not depend on
      // which ids a world hands out after the churn.
      const checksum = (fromArrays: boolean) => {
        let x = 0;
        let y = 0;
        for (let i = 0; i < bodies.length; i++) {
          if (fromArrays) {
            x += plain.ax[i] * (i + 1);
            y += plain.ay[i] * (i + 1);
            continue;
          }
          const acceleration = bodies[i].get(Acceleration)!;
          x += acceleration.x * (i + 1);
          y += acceleration.y * (i + 1);
        }
        return [x, y];
      };

      each(world);
      const expected = checksum(false);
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
          const actual = checksum(run === arrays);
          assert.equal(actual, expected);
          return actual;
        },
      };
      world.destroy();
    }).baseline(run === each);
  }
});

/**
 * The body being pulled and the pull on it added up so far. The callbacks that add one source's
 * pull are declared once and read the body from here. A callback made for each body would read
 * the body from its scope, which makes the walk several times slower, and a sum it kept in the
 * column would be stored again for every pair.
 */
const body = { x: 0, y: 0 };
const pull = { x: 0, y: 0 };

function attract(other: { readonly x: number; readonly y: number }) {
  const dx = other.x - body.x;
  const dy = other.y - body.y;
  // In two dimensions the pull falls off with distance, so a pair costs one division.
  const force = 1 / (dx * dx + dy * dy + 1);
  pull.x += dx * force;
  pull.y += dy * force;
}

function attractRow(
  other: { readonly x: readonly number[]; readonly y: readonly number[] },
  row: number
) {
  const dx = other.x[row] - body.x;
  const dy = other.y[row] - body.y;
  const force = 1 / (dx * dx + dy * dy + 1);
  pull.x += dx * force;
  pull.y += dy * force;
}

function each(world: World) {
  const sources = world.query(R(Position));
  // Positions are only read.
  world.query(R(Position), Acceleration).each((position, acceleration) => {
    body.x = position.x;
    body.y = position.y;
    pull.x = 0;
    pull.y = 0;
    sources.each(attract);
    acceleration.x = pull.x;
    acceleration.y = pull.y;
  });
}

function eachRow(world: World) {
  const bodies = world.query(R(Position), Acceleration);
  const sources = bodies.select(R(Position));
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

/**
 * The same bodies in plain arrays outside the world, as a loop written by hand. It is the floor
 * the walks are held against.
 */
let plain: { px: number[]; py: number[]; ax: number[]; ay: number[] };

function arrays(_world: World) {
  const { px, py, ax, ay } = plain;
  const count = px.length;
  for (let i = 0; i < count; i++) {
    const x = px[i];
    const y = py[i];
    let sumX = 0;
    let sumY = 0;
    for (let j = 0; j < count; j++) {
      const dx = px[j] - x;
      const dy = py[j] - y;
      const force = 1 / (dx * dx + dy * dy + 1);
      sumX += dx * force;
      sumY += dy * force;
    }
    ax[i] = sumX;
    ay[i] = sumY;
  }
}
