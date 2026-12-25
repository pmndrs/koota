import { assert, bench, group } from '@pmndrs/labs';
import { createAdded, createChanged, createWorld, trait, whenSettled, type Entity } from 'koota';
import { COUNT } from '../../size';
import { warmTraits } from '../../warm-traits';
import { warmWalks } from '../../warm-walks';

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
    return { snapshot: hits };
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
      return { snapshot: hits };
    });
  }
});

/** One subscriber on the world, told of every entity. */
group(`world subscriptions ${COUNT} @subscription`, () => {
  for (const write of ['set', 'each'] as const) {
    bench(`onEnter with Changed and a filter, every entity written by ${write}`, function* () {
      if (write === 'each') warmWalks();
      const world = createWorld();
      const Active = trait();
      const entities = Array.from({ length: COUNT }, () => world.spawn(Position, Active));
      const moving = world.query(Position, Active);
      const Changed = createChanged();
      let entries = 0;
      world.onEnter([Changed(Position), Active], () => entries++);

      const move = (position: { x: number }) => {
        position.x++;
      };
      yield () => {
        entries = 0;
        if (write === 'each') moving.each(move);
        else for (let i = 0; i < COUNT; i++) entities[i].set(Position, { x: i, y: i });
      };

      world.destroy();
      assert.equal(entries, COUNT);
      return { snapshot: entries };
    });
  }

  bench('onEnter with Added and a filter, both toggled together', function* () {
    warmTraits();
    const world = createWorld();
    const Active = trait();
    const Added = createAdded();
    const entities = Array.from({ length: COUNT }, () => world.spawn());
    let entries = 0;
    world.onEnter([Added(Position), Active], () => entries++);

    yield () => {
      entries = 0;
      for (let i = 0; i < COUNT; i++) entities[i].add(Position, Active);
      for (let i = 0; i < COUNT; i++) entities[i].remove(Position, Active);
    };

    world.destroy();
    assert.equal(entries, COUNT);
    return { snapshot: entries };
  });

  bench('entity.changed with a world.onChange subscriber', function* () {
    const world = createWorld();
    const entities = Array.from({ length: COUNT }, () => world.spawn(Position));
    let notifications = 0;
    world.onChange(Position, () => notifications++);

    yield {
      step: () => {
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
      step: () => {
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
