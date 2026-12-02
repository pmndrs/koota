import assert from 'node:assert/strict';
import { bench, group } from '@pmndrs/labs';
import { createQuery, createWorld, identifier, trait } from 'koota';
import { warmWalks } from '../../warm-walks';
import { warmArchetypes } from '../../warm-archetypes';

const Name = identifier();
const Position = trait({ x: 0, y: 0, z: 0 });

group(`named entities ${COUNT} @name @identifier`, () => {
  bench('look up every name', function* () {
    const world = createWorld();
    const keys = Array.from({ length: COUNT }, (_, i) => `object-${i}`);
    const entities = keys.map((key) => world.spawn(Name(key)));

    const sum = yield () => {
      let sum = 0;
      for (let i = 0; i < COUNT; i++) sum += world.lookup(Name(keys[i]))!;
      return sum;
    };

    assert.equal(
      sum,
      entities.reduce((sum, entity) => sum + entity, 0)
    );
    world.destroy();
    return sum;
  });

  bench('queryFirst by name and trait', function* () {
    const world = createWorld();
    for (let i = 0; i < COUNT; i++) world.spawn(Position);
    world.spawn(Name('player'), Position);

    const matches = yield () => {
      let matches = 0;
      for (let i = 0; i < COUNT; i++) {
        if (world.queryFirst(Name('player'), Position) !== undefined) matches++;
      }
      return matches;
    };

    assert.equal(matches, COUNT);
    world.destroy();
    return matches;
  });

  bench('each by name, every name', function* () {
    warmWalks();
    const world = createWorld();
    const updates = Array.from({ length: COUNT }, (_, i) => ({ id: `object-${i}`, x: i + 1 }));
    for (const update of updates) world.spawn(Name(update.id), Position);

    yield {
      bench: () => {
        for (const update of updates) {
          world.query(Name(update.id), Position).each((position) => {
            position.x = update.x;
          });
        }
      },
      snapshot: () => {
        const sum = updates.reduce(
          (sum, update) => sum + world.lookup(Name(update.id))!.get(Position)!.x,
          0
        );
        assert.equal(sum, (COUNT * (COUNT + 1)) / 2);
        return sum;
      },
    };
    world.destroy();
  });

  for (const cached of [false, true]) {
    bench(
      cached
        ? 'reassign 1k scene identifiers with a cached query per key'
        : 'reassign 1k scene identifiers',
      function* () {
        warmArchetypes();
        const world = createWorld();
        const entities = Array.from({ length: 1_000 }, (_, i) => world.spawn(Name(`object-${i}`)));
        const queries = cached ? entities.map((_, i) => createQuery(Name(`object-${i}`))) : [];
        for (const query of queries) world.query(query);
        let prefix = '';

        yield {
          bench: () => {
            prefix = prefix ? '' : 'scene/';
            for (let i = 0; i < entities.length; i++) {
              entities[i].add(Name(`${prefix}object-${i}`));
            }
          },
          snapshot: () => {
            const matches = entities.filter(
              (entity, i) => world.lookup(Name(`${prefix}object-${i}`)) === entity
            ).length;
            assert.equal(matches, 1_000);
            // Query maintenance must stay correct as keys move into and out of the cached set.
            for (let i = 0; i < queries.length; i++) {
              assert.deepEqual(world.query(queries[i]).toArray(), prefix ? [] : [entities[i]]);
            }
            return matches;
          },
        };

        world.destroy();
      }
    );
  }

  bench('look up 1k shared names with ten owners each', function* () {
    const DisplayName = identifier({ exclusive: false });
    const world = createWorld();
    for (let i = 0; i < 1_000; i++) world.spawn(DisplayName(`name-${i % 100}`));
    const terms = Array.from({ length: 100 }, (_, i) => DisplayName(`name-${i}`));

    const matches = yield () => {
      let matches = 0;
      for (let i = 0; i < 1_000; i++) matches += world.lookupAll(terms[i % 100]).length;
      return matches;
    };

    assert.equal(matches, 10_000);
    world.destroy();
    return matches;
  });

  bench('reassign 1k shared names with a cached query per key', function* () {
    warmArchetypes();
    const DisplayName = identifier({ exclusive: false });
    const world = createWorld();
    const entities = Array.from({ length: COUNT }, (_, i) => world.spawn(Name(`object-${i}`)));
    let prefix = '';

    yield {
      bench: () => {
        prefix = prefix ? '' : 'scene/';
        for (let i = 0; i < COUNT; i++) entities[i].add(Name(`${prefix}object-${i}`));
      },
      snapshot: () => {
        const matches = entities.filter(
          (entity, i) => world.lookup(Name(`${prefix}object-${i}`)) === entity
        ).length;
        assert.equal(matches, COUNT);
        return matches;
      },
    };
    world.destroy();
  });

  bench('look up every part by a path of three scoped names', function* () {
    const ChildOf = relation({ exclusive: true, autoDestroy: 'orphan' });
    const Scoped = identifier({ scope: ChildOf });
    const world = createWorld();
    const paths: { root: string; arm: string; part: string }[] = [];
    // Each robot has eight arms of eight parts.
    for (let r = 0; r < COUNT / 64; r++) {
      const root = world.spawn(Scoped(`robot-${r}`));
      for (let a = 0; a < 8; a++) {
        const arm = world.spawn(ChildOf(root), Scoped(`arm-${a}`));
        for (let p = 0; p < 8; p++) {
          world.spawn(ChildOf(arm), Scoped(`part-${p}`));
          paths.push({ root: `robot-${r}`, arm: `arm-${a}`, part: `part-${p}` });
        }
      }
    }

    const count = yield () => {
      let count = 0;
      for (let i = 0; i < paths.length; i++) {
        const { root, arm, part } = paths[i];
        if (world.lookup(Scoped(root), Scoped(arm), Scoped(part)) !== undefined) count++;
      }
      return count;
    };

    assert.equal(count, COUNT);
    world.destroy();
    return count;
  });

  for (const owners of [1, 10, 1_000]) {
    bench(
      owners === 1
        ? 'assign and remove 1k distinct non-exclusive names'
        : owners === 10
          ? 'assign and remove 1k shared names'
          : 'assign and remove 1k owners of the same name',
      function* () {
        warmArchetypes();
        const DisplayName = identifier({ exclusive: false });
        const world = createWorld();
        const entities = Array.from({ length: 1_000 }, () => world.spawn());
        const terms = entities.map((_, i) => DisplayName(`name-${i % (1_000 / owners)}`));

        const matches = yield () => {
          for (let i = 0; i < entities.length; i++) entities[i].add(terms[i]);
          let matches = 0;
          for (let i = 0; i < entities.length; i++) {
            if (entities[i].has(terms[i])) matches++;
            entities[i].remove(terms[i]);
          }
          return matches;
        };

        assert.equal(matches, 1_000);
        for (const term of terms) assert.equal(world.lookup(term), undefined);
        world.destroy();
        return matches;
      }
    );
  }
});
