import { assert, bench, group } from '@pmndrs/labs';
import { whenSettled, createWorld, trait, type Entity } from 'koota';
import { warmArchetypes } from '../../warm-archetypes';

const Position = trait({ x: 0, y: 0 });

// One subscriber per entity, the shape every framework hook produces.
// world.onChange fans every set out to every subscriber, so N changes is N * N calls.
// entity.onChange dispatches only to that entity's subscribers.
group('change subscriptions per entity @change @subscription', () => {
  const count = 1000;
  for (const scope of ['world', 'entity'] as const) {
    bench(`${scope}.onChange, ${count} subscribers, ${count} changed`, function* () {
      const world = createWorld();
      const entities: Entity[] = [];
      let hits = 0;

      for (let i = 0; i < count; i++) {
        const entity = world.spawn(Position);
        entities.push(entity);
        if (scope === 'world') {
          world.onChange(Position, (e) => {
            if (e === entity) hits++;
          });
        } else {
          entity.onChange(Position, () => hits++);
        }
      }

      yield () => {
        hits = 0;
        for (let i = 0; i < count; i++) {
          entities[i].set(Position, { x: i, y: i });
        }
      };

      world.destroy();
      assert.equal(hits, count);
      return hits;
    });
  }
});

// One callback per entity on add and remove, the shape framework hooks produce for structural
// changes. The direct row is the control. The settled row adds the queue and the settlement.
group('structural subscriptions per entity @subscription @settled', () => {
  const count = 1000;
  for (const mode of ['direct', 'settled'] as const) {
    bench(`${mode} onAdd + onRemove, ${count} subscribers, ${count} toggled`, function* () {
      warmArchetypes();
      const Tag = trait();
      const world = createWorld();
      const entities: Entity[] = [];
      let hits = 0;

      for (let i = 0; i < count; i++) {
        const entity = world.spawn();
        entities.push(entity);
        const notify = mode === 'direct' ? () => hits++ : whenSettled(() => hits++);
        entity.onAdd(Tag, notify);
        entity.onRemove(Tag, notify);
      }

      yield () => {
        hits = 0;
        for (let i = 0; i < count; i++) {
          entities[i].add(Tag);
          entities[i].remove(Tag);
        }
      };

      world.destroy();
      assert.equal(hits, count * 2);
      return hits;
    });
  }
});

group('query enter and exit listeners @query-events', () => {
  for (const count of [1, 2, 8, 32]) {
    bench(`${count} listeners per event`, function* () {
      const Tag = trait();
      const world = createWorld();
      const entity = world.spawn();
      let events = 0;
      for (let i = 0; i < count; i++) {
        const observe = () => events++;
        world.onEnter([Tag], observe);
        world.onExit([Tag], observe);
      }

      let toggles = 0;
      yield {
        bench: () => {
          entity.add(Tag);
          entity.remove(Tag);
          toggles++;
        },
        snapshot: () => {
          assert.equal(events, toggles * 2 * count);
          return events / toggles;
        },
      };
      world.destroy();
    });
  }
});

group('two sibling queries @sibling-settlement', () => {
  for (const observer of ['none', 'unrelated', 'affected'] as const) {
    bench(observer, function* () {
      const world = createWorld();
      const Value = trait({ value: 0 });
      const Tag = trait();
      const Other = trait();
      const entity = world.spawn(Value);
      const tagged = world.query(Tag);
      const taggedValue = world.query(Tag, Value);
      let events = 0;
      if (observer !== 'none') {
        world.onEnter([observer === 'affected' ? Tag : Other], () => events++);
      }
      let toggles = 0;

      yield {
        bench: () => {
          entity.add(Tag);
          entity.remove(Tag);
          toggles++;
        },
        snapshot: () => {
          assert.equal(events, observer === 'affected' ? toggles : 0);
          assert.equal(tagged.length, 0);
          assert.equal(taggedValue.length, 0);
          return observer === 'affected' ? events / toggles : events;
        },
      };
      world.destroy();
    });
  }
});
