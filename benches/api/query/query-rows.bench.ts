import { assert, bench, group } from '@pmndrs/labs';
import { createQuery, createWorld, trait, type Entity, type Query, type World } from 'koota';
import { mulberry32 } from 'math/random';
import { warmWalks } from '../../warm-walks';

const Position = trait({ x: 0, y: 0 }).setStorage('table');
const Velocity = trait({ x: 0, y: 0 }).setStorage('table');
const Active = trait().setStorage('sparse');
const SparsePosition = trait({ x: 0, y: 0 }).setStorage('sparse');
const SparseVelocity = trait({ x: 0, y: 0 }).setStorage('sparse');

type Moving = Query<[typeof Position, typeof Velocity]>;

function integrate(position: { x: number; y: number }, velocity: { x: number; y: number }) {
  position.x += velocity.x;
  position.y += velocity.y;
}

type Columns = { x: number[]; y: number[] };

function integrateRow(position: Columns, velocity: Columns, row: number) {
  position.x[row] += velocity.x[row];
  position.y[row] += velocity.y[row];
}

function walkEachRow(world: World, query: Moving) {
  world.query(query).eachRow(integrateRow);
}

function walkEach(world: World, query: Moving) {
  world.query(query).each(integrate);
}

/** The page loop as the docs give it, with the counted loop where a page has a start. */
function walkPages(world: World, query: Moving) {
  for (const page of world.query(query).getPages()) {
    const [position, velocity] = page.stores;
    if (page.start !== undefined) {
      const end = page.start + page.count;
      for (let row = page.start; row < end; row++) {
        position.x[row] += velocity.x[row];
        position.y[row] += velocity.y[row];
      }
    } else {
      const [pi, vi] = page.indices;
      for (let i = 0; i < page.count; i++) {
        position.x[pi[i]] += velocity.x[vi[i]];
        position.y[pi[i]] += velocity.y[vi[i]];
      }
    }
  }
}

const walks = [
  ['each', walkEach],
  ['eachRow', walkEachRow],
  ['getPages', walkPages],
] as const;

const COUNT = 10_000;

/** Which of the 10k entities hold the sparse tag. */
const patterns: Record<string, (i: number, random: () => number) => boolean> = {
  'every row': () => true,
  'every other row': (i) => i % 2 === 0,
  'random half': (_i, random) => random() < 0.5,
  'random tenth': (_i, random) => random() < 0.1,
};

function sumX(entities: Entity[], position: typeof Position | typeof SparsePosition) {
  let sum = 0;
  for (let i = 0; i < entities.length; i++) sum += entities[i].get(position)!.x;
  return sum;
}

/** Every row of one table matches. */
group('rows: table 10k @query @rows', () => {
  for (const [name, walk] of walks) {
    bench(name, function* () {
      warmWalks();
      const world = createWorld();
      const entities = Array.from({ length: COUNT }, () => world.spawn(Position, Velocity({ x: 1 })));
      const query = createQuery(Position, Velocity);
      let passes = 0;
      yield () => {
        walk(world, query);
        passes++;
      };
      const sum = sumX(entities, Position);
      assert.equal(sum, passes * COUNT);
      world.destroy();
      return COUNT;
    });
  }
});

/** A sparse tag picks rows out of one table. The membership is steady, so pages are kept. */
for (const pattern in patterns) {
  group(`rows: table 10k, sparse tag on ${pattern} @query @rows @rows-filter`, () => {
    for (const [name, walk] of walks) {
      bench(name, function* () {
        warmWalks();
        const world = createWorld();
        const state = mulberry32.create(42);
        const random = () => mulberry32.sample(state);
        let tagged = 0;
        const entities = Array.from({ length: COUNT }, (_, i) => {
          const entity = world.spawn(Position, Velocity({ x: 1 }));
          if (patterns[pattern](i, random)) {
            entity.add(Active);
            tagged++;
          }
          return entity;
        });
        const query = createQuery(Position, Velocity, Active) as unknown as Moving;
        let passes = 0;
        yield () => {
          walk(world, query);
          passes++;
        };
        const sum = sumX(entities, Position);
        assert.equal(sum, passes * tagged);
        world.destroy();
        return tagged;
      });
    }
  });
}

/**
 * Half the rows hold the tag at random and 100 entities gain or lose it before every walk, so
 * each walk has to find its rows again.
 */
group('rows: table 10k, 100 tags toggled before each walk @query @rows @rows-toggle', () => {
  for (const [name, walk] of walks) {
    bench(name, function* () {
      warmWalks();
      const world = createWorld();
      const state = mulberry32.create(42);
      const entities = Array.from({ length: COUNT }, () => {
        const entity = world.spawn(Position, Velocity({ x: 1 }));
        if (mulberry32.sample(state) < 0.5) entity.add(Active);
        return entity;
      });
      const order = Array.from({ length: 4096 }, () => Math.floor(mulberry32.sample(state) * COUNT));
      const query = createQuery(Position, Velocity, Active) as unknown as Moving;
      let at = 0;
      yield () => {
        for (let i = 0; i < 100; i++) {
          const entity = entities[order[at++ & 4095]];
          if (entity.has(Active)) entity.remove(Active);
          else entity.add(Active);
        }
        walk(world, query);
      };
      world.destroy();
      return entities.length;
    });
  }
});

/** The same toggles with no walk, to take out of the group above. */
group('rows: table 10k, 100 tags toggled before each walk @query @rows @rows-toggle', () => {
  bench('toggles alone', function* () {
    const world = createWorld();
    const state = mulberry32.create(42);
    const entities = Array.from({ length: COUNT }, () => {
      const entity = world.spawn(Position, Velocity({ x: 1 }));
      if (mulberry32.sample(state) < 0.5) entity.add(Active);
      return entity;
    });
    const order = Array.from({ length: 4096 }, () => Math.floor(mulberry32.sample(state) * COUNT));
    world.query(Position, Velocity, Active);
    let at = 0;
    yield () => {
      for (let i = 0; i < 100; i++) {
        const entity = entities[order[at++ & 4095]];
        if (entity.has(Active)) entity.remove(Active);
        else entity.add(Active);
      }
    };
    world.destroy();
    return entities.length;
  });
});

/** Spawns the bodies with both sparse traits, on ids in order or on ids left by churn. */
function spawnSparse(world: World, churned: boolean) {
  if (churned) {
    // Three of every four ids are given back in no order, and the bodies take them up.
    const state = mulberry32.create(42);
    const others = Array.from({ length: 4 * COUNT }, () => world.spawn());
    for (let i = others.length - 1; i > 0; i--) {
      const j = Math.floor(mulberry32.sample(state) * (i + 1));
      const swap = others[i];
      others[i] = others[j];
      others[j] = swap;
    }
    for (let i = 0; i < 3 * COUNT; i++) others[i].destroy();
  }
  return Array.from({ length: COUNT }, () => world.spawn(SparsePosition, SparseVelocity({ x: 1 })));
}

/** Both traits are stored by entity id. Ids in order give long runs and ids after churn do not. */
for (const churned of [false, true]) {
  group(
    `rows: sparse traits 10k, ids ${churned ? 'after churn' : 'in order'} @query @rows @rows-sparse`,
    () => {
      for (const [name, walk] of walks) {
        bench(name, function* () {
          warmWalks();
          const world = createWorld();
          const entities = spawnSparse(world, churned);
          const query = createQuery(SparsePosition, SparseVelocity) as unknown as Moving;
          let passes = 0;
          yield () => {
            walk(world, query);
            passes++;
          };
          const sum = sumX(entities, SparsePosition);
          assert.equal(sum, passes * COUNT);
          world.destroy();
          return COUNT;
        });
      }
    }
  );
}

/**
 * 100 entities gain or lose a sparse trait the walk reads before every walk, so whatever a walk
 * keeps about which entities it visits is out of date each time.
 */
for (const churned of [false, true]) {
  group(
    `rows: sparse traits 10k, ids ${churned ? 'after churn' : 'in order'}, 100 toggled before each walk @query @rows @rows-sparse-toggle`,
    () => {
      for (const [name, walk] of [...walks, ['toggles alone', null] as const]) {
        bench(name, function* () {
          warmWalks();
          const world = createWorld();
          const entities = spawnSparse(world, churned);
          const state = mulberry32.create(7);
          const order = Array.from({ length: 4096 }, () =>
            Math.floor(mulberry32.sample(state) * COUNT)
          );
          const query = createQuery(SparsePosition, SparseVelocity) as unknown as Moving;
          world.query(query);
          let at = 0;
          yield () => {
            for (let i = 0; i < 100; i++) {
              const entity = entities[order[at++ & 4095]];
              if (entity.has(SparseVelocity)) entity.remove(SparseVelocity);
              else entity.add(SparseVelocity);
            }
            if (walk !== null) walk(world, query);
          };
          world.destroy();
          return entities.length;
        });
      }
    }
  );
}
