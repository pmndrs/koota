import { assert, bench, group } from '@pmndrs/labs';
import { createAdded, createChanged, createRemoved, createWorld, trait } from 'koota';
import { COUNT } from '../../size';
import { warmTraits } from '../../warm-traits';
import { warmWalks } from '../../warm-walks';

const Position = trait({ x: 0, y: 0, z: 0 });

/** A system reads what was added, changed or removed since it last ran. */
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

  bench('Added, a tag on 1 in 16', function* () {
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

  bench('Removed, read the lost value of each', function* () {
    warmWalks();
    warmTraits();
    const Removed = createRemoved();
    const Lost = trait({ x: 1 });
    // The walk sums into this trait, as a system would. It starts at a fraction so its column
    // holds floats from the first write.
    const Total = trait({ value: 0.5 });
    const world = createWorld();
    const entities = Array.from({ length: COUNT }, () => world.spawn(Lost, Total));
    world.query(Removed(Lost), Total);
    let frames = 0;

    yield {
      bench: () => {
        frames++;
        for (const entity of entities) {
          entity.add(Lost);
          entity.remove(Lost);
        }
        world.query(Removed(Lost), Total).each((lost, total) => {
          total.value += lost.x;
        });
      },
      snapshot: () => {
        assert.equal(entities[COUNT - 1].get(Total), { value: 0.5 + frames });
        return entities.length;
      },
    };
    world.destroy();
  });
});
