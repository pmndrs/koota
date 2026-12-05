import { assert, bench, group } from '@pmndrs/labs';
import { createWorld, trait, type Entity } from 'koota';
import { COUNT } from '../../size';
import { warmTraits } from '../../warm-traits';

const Position = trait({ x: 0, y: 0, z: 0 });
const Velocity = trait({ x: 0, y: 0, z: 0 });

/**
 * Each of these needs the world put back before it runs again, so it times its own work. A
 * short bench is otherwise run several times between resets, and every run after the first
 * would find nothing left to do.
 */
group(`entity lifecycle ${COUNT} @entity @lifecycle`, () => {
  bench('spawn with 1 trait', function* () {
    warmTraits();
    const world = createWorld();
    let spawned = 0;

    const run = () => {
      const start = performance.now();
      for (let i = 0; i < COUNT; i++) world.spawn(Position);
      const elapsed = performance.now() - start;
      spawned = world.query(Position).length;
      world.reset();
      return elapsed * 1e6;
    };

    yield {
      heap: false,
      manual: run,
      snapshot: () => {
        assert.equal(spawned, COUNT);
        return spawned;
      },
    };

    world.destroy();
  });

  bench('spawn with 3 traits', function* () {
    warmTraits();
    const Tag = trait();
    const world = createWorld();
    let spawned = 0;

    const run = () => {
      const start = performance.now();
      for (let i = 0; i < COUNT; i++) world.spawn(Position, Velocity, Tag);
      const elapsed = performance.now() - start;
      spawned = world.query(Position, Velocity, Tag).length;
      world.reset();
      return elapsed * 1e6;
    };

    yield {
      heap: false,
      manual: run,
      snapshot: () => {
        assert.equal(spawned, COUNT);
        return spawned;
      },
    };

    world.destroy();
  });

  bench('destroy entities with 3 traits', function* () {
    warmTraits();
    const Tag = trait();
    const world = createWorld();
    const entities: Entity[] = [];
    let alive = 0;

    const run = () => {
      for (let i = 0; i < COUNT; i++) entities[i] = world.spawn(Position, Velocity, Tag);
      const start = performance.now();
      for (let i = 0; i < COUNT; i++) entities[i].destroy();
      const elapsed = performance.now() - start;
      alive = world.query(Position).length;
      return elapsed * 1e6;
    };

    yield {
      heap: false,
      manual: run,
      snapshot: () => {
        assert.equal(alive, 0);
        return alive;
      },
    };

    world.destroy();
  });
});

group(`entity mutations ${COUNT} @entity @mutation`, () => {
  bench('add + remove a tag, 1 query', function* () {
    warmTraits();
    const Tag = trait();
    const world = createWorld();
    const entities = Array.from({ length: COUNT }, () => world.spawn());
    world.query(Tag);

    yield {
      bench: () => {
        for (let i = 0; i < entities.length; i++) {
          entities[i].add(Tag);
          entities[i].remove(Tag);
        }
      },
      snapshot: () => {
        assert.equal(entities[COUNT - 1].has(Tag), false);
        assert.equal(world.query(Tag).length, 0);
        return entities.length;
      },
    };

    world.destroy();
  });

  bench('add + remove 4 traits, 1 query', function* () {
    warmTraits();
    const traits = Array.from({ length: 4 }, () => trait({ value: 0 }));
    const world = createWorld();
    const entities = Array.from({ length: COUNT }, () => world.spawn());
    world.query(...traits);

    yield {
      bench: () => {
        for (let i = 0; i < entities.length; i++) {
          entities[i].add(...traits);
          entities[i].remove(...traits);
        }
      },
      snapshot: () => {
        assert.equal(world.query(...traits).length, 0);
        return entities.length;
      },
    };

    world.destroy();
  });

  bench('add 3 traits with trait and query subscribers', function* () {
    warmTraits();
    const Active = trait();
    const world = createWorld();
    const entities = Array.from({ length: COUNT }, () => world.spawn());
    let events = 0;
    const count = () => events++;
    world.onAdd(Position, count);
    world.onChange(Velocity, count);
    world.onEnter([Position, Velocity], count);
    world.onEnter([Position, Velocity, Active], count);

    // Timed by hand for the reason given above the lifecycle benches.
    const run = () => {
      events = 0;
      const start = performance.now();
      for (const entity of entities) entity.add(Position, Velocity, Active);
      const elapsed = performance.now() - start;
      for (const entity of entities) entity.remove(Position, Velocity, Active);
      return elapsed * 1e6;
    };

    yield {
      heap: false,
      manual: run,
      snapshot: () => {
        assert.equal(events, entities.length * 4);
        return events;
      },
    };

    world.destroy();
  });
});

group(`entity accessors ${COUNT} @entity @accessor`, () => {
  bench('entity.has', function* () {
    const world = createWorld();
    const entities = Array.from({ length: COUNT }, () => world.spawn(Position));

    const result = yield () => {
      let matches = 0;
      for (let i = 0; i < entities.length; i++) {
        if (entities[i].has(Position)) matches++;
      }
      return matches;
    };

    world.destroy();
    return result;
  });

  bench('entity.get', function* () {
    const world = createWorld();
    const entities = Array.from({ length: COUNT }, (_, i) => world.spawn(Position({ x: i })));

    const result = yield () => {
      let sum = 0;
      for (let i = 0; i < entities.length; i++) sum += entities[i].get(Position)!.x;
      return sum;
    };

    world.destroy();
    return result;
  });

  bench('entity.get out', function* () {
    const world = createWorld();
    const entities = Array.from({ length: COUNT }, (_, i) => world.spawn(Position({ x: i })));
    const out = Position.record();

    const result = yield () => {
      let sum = 0;
      for (let i = 0; i < entities.length; i++) sum += entities[i].get(Position, out)!.x;
      return sum;
    };

    world.destroy();
    return result;
  });

  // A set with a value, with a callback, and with a subscriber told of each change.
  for (const mode of ['value', 'callback', 'subscribed'] as const) {
    bench(mode === 'value' ? 'entity.set' : `entity.set ${mode}`, function* () {
      const world = createWorld();
      const entities = Array.from({ length: COUNT }, () => world.spawn(Position));
      let frame = 0;
      let notifications = 0;
      if (mode === 'subscribed') world.onChange(Position, () => notifications++);

      yield {
        bench: () => {
          frame++;
          notifications = 0;
          for (let i = 0; i < entities.length; i++) {
            if (mode === 'callback') {
              entities[i].set(Position, (position) => ({
                x: position.x + 1,
                y: position.y + 1,
                z: position.z + 1,
              }));
            } else {
              entities[i].set(Position, { x: frame, y: frame, z: frame });
            }
          }
        },
        snapshot: () => {
          assert.equal(entities[COUNT - 1].get(Position), { x: frame, y: frame, z: frame });
          if (mode === 'subscribed') assert.equal(notifications, entities.length);
          return entities.length;
        },
      };

      world.destroy();
    });
  }
});
