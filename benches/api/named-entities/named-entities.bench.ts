import { assert, bench, group } from '@pmndrs/labs';
import { createWorld, identifier, relation, trait } from 'koota';
import { COUNT } from '../../size';
import { warmTraits } from '../../warm-traits';
import { warmWalks } from '../../warm-walks';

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
    return { snapshot: sum };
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
    return { snapshot: matches };
  });

  bench('each by name, every name', function* () {
    warmWalks();
    const world = createWorld();
    const updates = Array.from({ length: COUNT }, (_, i) => ({ id: `object-${i}`, x: i + 1 }));
    for (const update of updates) world.spawn(Name(update.id), Position);

    yield {
      step: () => {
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

  bench('rename every entity', function* () {
    warmTraits();
    const world = createWorld();
    const entities = Array.from({ length: COUNT }, (_, i) => world.spawn(Name(`object-${i}`)));
    let prefix = '';

    yield {
      step: () => {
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
    return { snapshot: count };
  });
});
