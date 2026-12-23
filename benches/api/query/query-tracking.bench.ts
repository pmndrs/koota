import { assert, bench, group } from '@pmndrs/labs';
import { createAdded, createChanged, createWorld, trait } from 'koota';
import { COUNT } from '../../size';
import { warmTraits } from '../../warm-traits';

const Position = trait({ x: 0, y: 0, z: 0 });

/** A system reads what was added or changed since it last ran. */
group(`tracking queries ${COUNT} @query @tracking`, () => {
  const Active = trait();
  const Team = trait();
  for (const [name, track, tables] of [
    ['Changed', () => createChanged()(Position), 1],
    ['Added with two traits', () => createAdded()(Position, Active), 1],
    ['Added with two traits in two tables', () => createAdded()(Position, Active), 2],
  ] as const) {
    bench(`${name}, no writes`, function* () {
      const world = createWorld();
      for (let i = 0; i < COUNT; i++) {
        const entity = world.spawn(Position, Active);
        if (i % tables !== 0) entity.add(Team);
      }
      const tracked = track();
      world.query(tracked);

      const result = yield () => world.queryFirst(tracked) !== undefined;

      world.destroy();
      assert.equal(result, false);
      return result;
    });
  }

  for (const written of [COUNT / 16, COUNT]) {
    bench(`Changed, ${written === COUNT ? 'all' : '1 in 16'} written`, function* () {
      const Changed = createChanged();
      const world = createWorld();
      const entities = Array.from({ length: COUNT }, () => world.spawn(Position));
      world.query(Changed(Position));
      const stride = COUNT / written;

      // The batch is live until the next run, so take its size now.
      const result = yield () => {
        for (let i = 0; i < written; i++) entities[i * stride].set(Position, { x: i, y: i, z: i });
        return world.query(Changed(Position)).length;
      };

      world.destroy();
      assert.equal(result, written);
      return result;
    });
  }

  bench('Added, a tag added to 1 in 16 and removed again', function* () {
    warmTraits();
    const Added = createAdded();
    const Tag = trait();
    const world = createWorld();
    const entities = Array.from({ length: COUNT }, () => world.spawn(Position));
    world.query(Added(Tag));

    const result = yield () => {
      for (let i = 0; i < COUNT; i += 16) entities[i].add(Tag);
      const added = world.query(Added(Tag)).length;
      for (let i = 0; i < COUNT; i += 16) entities[i].remove(Tag);
      return added;
    };

    world.destroy();
    assert.equal(result, COUNT / 16);
    return result;
  });
});
