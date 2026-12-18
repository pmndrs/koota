import { assert, bench, group } from '@pmndrs/labs';
import { createAdded, createChanged, createWorld, trait } from 'koota';
import { COUNT } from '../../size';
import { warmTraits } from '../../warm-traits';

const Position = trait({ x: 0, y: 0, z: 0 });

/** A system reads what was added or changed since it last ran. */
group(`tracking queries ${COUNT} @query @tracking`, () => {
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

  bench('Added, replace 1 in 128 entities with position and velocity', function* () {
    warmTraits();
    const Added = createAdded();
    const Velocity = trait({ x: 0, y: 0, z: 0 });
    const world = createWorld();
    const entities = Array.from({ length: COUNT }, () => world.spawn(Position, Velocity));
    world.query(Added(Position, Velocity));

    const result = yield () => {
      for (let i = 0; i < COUNT; i += 128) {
        entities[i].destroy();
        entities[i] = world.spawn(Position, Velocity);
      }
      return world.query(Added(Position, Velocity)).length;
    };

    world.destroy();
    assert.equal(result, COUNT / 128);
    return result;
  }).batch(true);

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
