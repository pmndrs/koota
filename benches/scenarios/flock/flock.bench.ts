/**
 * Keeping six links per boid should make small changes cheap. A settled flock should
 * spend little more on its links than one with fixed neighbors.
 *
 * Dimensions: light and hot data, uniform and steady traits, 6 fixed or rewired links each,
 * headless.
 * Axes tested: links from none to many (the list control) and links from fixed to rewired
 * (fixed, settled and scattered).
 *
 * This is the boids example without its spatial search. Every boid links to 6 others. A frame
 * hands every boid its new neighbors and changes the links that differ, then three walks steer
 * each boid by the positions or velocities of its neighbors and a last walk moves it.
 *
 * The rates come from the example, which changes 10 to 18 links per 1,000 boids each frame once
 * the flock has settled and up to 68 right after it starts. Settled and scattered stand for the
 * two. Each swap removes one link and adds one. The fixed group makes the same comparisons
 * with zero swaps.
 *
 * The control keeps the neighbors in a list that each boid holds as a trait.
 */
import { assert, bench } from '@pmndrs/labs';
import { createWorld, R, type Entity } from 'koota';
import { group } from '../../group';
import { COUNT } from '../../size';
import { warmTraits } from '../../warm-traits';
import { warmWalks } from '../../warm-walks';
import { Acceleration, NeighborOf, Neighbors, Position, Velocity } from './traits';

const MASK = COUNT - 1;

type Vec2 = { x: number; y: number };

function createFlock(swaps: number, links: 'relation' | 'list') {
  const byRelation = links === 'relation';
  const world = createWorld();
  const boids = Array.from({ length: COUNT }, (_, i) =>
    world.spawn(
      Position({ x: (i % 32) + 0.5, y: Math.floor(i / 32) + 0.25 }),
      Velocity({ x: ((i * 7) % 5) * 0.25 - 0.5, y: ((i * 3) % 5) * 0.25 - 0.5 }),
      Acceleration
    )
  );
  // The nearest boids by index, as a search over space would find them
  const reach = Array.from({ length: COUNT }, () => 4);
  const found = boids.map((_, i) => [1, 2, 3, -1, -2, -3].map((step) => boids[(i + step) & MASK]));
  for (let i = 0; i < COUNT; i++) {
    if (byRelation) for (const neighbor of found[i]) boids[i].add(NeighborOf(neighbor));
    else boids[i].add(Neighbors(found[i].slice()));
  }
  let frames = 0;

  /** Stands for the search. A few boids lose their oldest neighbor and find another. */
  const search = () => {
    const f = frames;
    frames = (frames + 1) & MASK;
    for (let i = 0; i < swaps; i++) {
      const index = ((f * swaps + i) * 2731) & MASK;
      found[index].shift();
      found[index].push(boids[(index + reach[index]) & MASK]);
      // Stays clear of the 6 neighbors the boid has now
      reach[index] = reach[index] === 40 ? 4 : reach[index] + 1;
    }
  };

  const relink = byRelation
    ? () => {
        search();
        for (let i = 0; i < COUNT; i++) {
          const boid = boids[i];
          const next = found[i];
          const previous = boid.targetsFor(NeighborOf);
          for (const target of previous) {
            if (!next.includes(target)) boid.remove(NeighborOf(target));
          }
          for (const target of next) {
            if (!previous.includes(target)) boid.add(NeighborOf(target));
          }
        }
      }
    : () => {
        search();
        for (let i = 0; i < COUNT; i++) {
          const list = boids[i].get(Neighbors)!;
          for (let n = 0; n < list.length; n++) list[n] = found[i][n];
        }
      };

  const positions = world.query(R(Position));
  const velocities = world.query(R(Velocity));

  function gather(acceleration: Vec2, position: Readonly<Vec2>, neighbors: readonly Entity[]) {
    let x = 0;
    let y = 0;
    for (const neighbor of neighbors) {
      const other = positions.get(neighbor);
      x += other.x;
      y += other.y;
    }
    acceleration.x = (x / neighbors.length - position.x) * 0.01;
    acceleration.y = (y / neighbors.length - position.y) * 0.01;
  }
  function separate(acceleration: Vec2, position: Readonly<Vec2>, neighbors: readonly Entity[]) {
    for (const neighbor of neighbors) {
      const other = positions.get(neighbor);
      const x = position.x - other.x;
      const y = position.y - other.y;
      const push = 0.01 / (1 + x * x + y * y);
      acceleration.x += x * push;
      acceleration.y += y * push;
    }
  }
  function align(acceleration: Vec2, velocity: Readonly<Vec2>, neighbors: readonly Entity[]) {
    let x = 0;
    let y = 0;
    for (const neighbor of neighbors) {
      const other = velocities.get(neighbor);
      x += other.x;
      y += other.y;
    }
    acceleration.x += (x / neighbors.length - velocity.x) * 0.05;
    acceleration.y += (y / neighbors.length - velocity.y) * 0.05;
  }

  const steer = byRelation
    ? () => {
        world.query(Acceleration, R(Position), NeighborOf('*')).each(gather);
        world.query(Acceleration, R(Position), NeighborOf('*')).each(separate);
        world.query(Acceleration, R(Velocity), NeighborOf('*')).each(align);
      }
    : () => {
        world.query(Acceleration, R(Position), R(Neighbors)).each(gather);
        world.query(Acceleration, R(Position), R(Neighbors)).each(separate);
        world.query(Acceleration, R(Velocity), R(Neighbors)).each(align);
      };

  const move = () => {
    world.query(Position, Velocity, R(Acceleration)).each((position, velocity, acceleration) => {
      velocity.x += acceleration.x;
      velocity.y += acceleration.y;
      position.x += velocity.x * 0.1;
      position.y += velocity.y * 0.1;
    });
  };

  const frame = () => {
    relink();
    steer();
    move();
  };

  const checksum = () => {
    let sum = 0;
    for (const boid of boids) {
      const position = boid.get(Position)!;
      sum += position.x + position.y * 2;
    }
    return sum;
  };

  const check = () => {
    for (let i = 0; i < COUNT; i++) {
      const linked = byRelation ? boids[i].targetsFor(NeighborOf) : boids[i].get(Neighbors)!;
      assert.equal(linked.length, found[i].length);
      assert.equal(new Set(linked), new Set(found[i]));
    }
    assert.equal(Number.isFinite(checksum()), true);
    return COUNT;
  };

  return { world, frame, relink, steer, checksum, check };
}

for (const [state, swaps, expected] of [
  ['fixed', 0, COUNT === 512 ? '16118.4000' : '8642557.6000'],
  ['settled', COUNT / 128, COUNT === 512 ? '16069.0039' : '8640558.9386'],
  ['scattered', COUNT / 32, COUNT === 512 ? '16109.3245' : '8641970.4875'],
] as const) {
  for (const links of ['relation', 'list'] as const) {
    const title = `flock ${COUNT}, ${state}, neighbors by ${links}`;
    group(`${title} ${links === 'relation' ? '@flock @relation @graph' : '@flock @control'}`, () => {
      for (const part of ['frame', 'relink', 'steer'] as const) {
        bench(part, function* () {
          warmWalks();
          warmTraits();
          const flock = createFlock(swaps, links);
          for (let i = 0; i < 96; i++) flock.frame();
          // A relation lists its targets in another order, so the last digits of the sums differ
          assert.equal(flock.checksum().toFixed(4), expected);
          yield { bench: flock[part], snapshot: flock.check };
          flock.world.destroy();
        });
      }
    });
  }
}
