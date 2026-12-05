import { assert, bench, group } from '@pmndrs/labs';
import { createWorld, trait, whenSettled, type Entity } from 'koota';
import { COUNT } from '../../size';
import { warmTraits } from '../../warm-traits';

const Position = trait({ x: 0, y: 0 });

/** One subscriber per entity, the shape every framework hook produces. */
group(`subscriptions per entity ${COUNT} @subscription`, () => {
  bench('entity.onChange, every entity set', function* () {
    const world = createWorld();
    const entities: Entity[] = [];
    let hits = 0;
    for (let i = 0; i < COUNT; i++) {
      const entity = world.spawn(Position);
      entities.push(entity);
      entity.onChange(Position, () => hits++);
    }

    yield () => {
      hits = 0;
      for (let i = 0; i < COUNT; i++) entities[i].set(Position, { x: i, y: i });
    };

    world.destroy();
    assert.equal(hits, COUNT);
    return hits;
  });

  // The direct row is the control. The settled row adds the queue and the settlement.
  for (const mode of ['direct', 'settled'] as const) {
    bench(`${mode} onAdd + onRemove, every entity toggled`, function* () {
      warmTraits();
      const Tag = trait();
      const world = createWorld();
      const entities: Entity[] = [];
      let hits = 0;
      for (let i = 0; i < COUNT; i++) {
        const entity = world.spawn();
        entities.push(entity);
        const notify = mode === 'direct' ? () => hits++ : whenSettled(() => hits++);
        entity.onAdd(Tag, notify);
        entity.onRemove(Tag, notify);
      }

      yield () => {
        hits = 0;
        for (let i = 0; i < COUNT; i++) {
          entities[i].add(Tag);
          entities[i].remove(Tag);
        }
      };

      world.destroy();
      assert.equal(hits, COUNT * 2);
      return hits;
    });
  }
});

/** One subscriber on the world, told of every entity. */
group(`world subscriptions ${COUNT} @subscription`, () => {
  bench('entity.changed with a world.onChange subscriber', function* () {
    const world = createWorld();
    const entities = Array.from({ length: COUNT }, () => world.spawn(Position));
    let notifications = 0;
    world.onChange(Position, () => notifications++);

    yield {
      bench: () => {
        notifications = 0;
        for (let i = 0; i < entities.length; i++) entities[i].changed(Position);
      },
      snapshot: () => {
        assert.equal(notifications, COUNT);
        return COUNT;
      },
    };
    world.destroy();
  });

  bench('query enter and exit, every entity toggled', function* () {
    warmTraits();
    const Tag = trait();
    const world = createWorld();
    const entities = Array.from({ length: COUNT }, () => world.spawn());
    let events = 0;
    world.onEnter([Tag], () => events++);
    world.onExit([Tag], () => events++);
    let frames = 0;

    yield {
      bench: () => {
        frames++;
        for (let i = 0; i < entities.length; i++) {
          entities[i].add(Tag);
          entities[i].remove(Tag);
        }
      },
      snapshot: () => {
        assert.equal(events, frames * COUNT * 2);
        return COUNT;
      },
    };
    world.destroy();
  });
});
