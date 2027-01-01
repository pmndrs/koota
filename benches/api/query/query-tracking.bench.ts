import { assert, bench, group } from '@pmndrs/labs';
import { createAdded, createChanged, createRemoved, createWorld, Not, Or, trait } from 'koota';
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
      return { snapshot: result };
    });
  }

  // One controller polls each input independently, even after finding a change.
  const inputs = Array.from({ length: 8 }, () => trait({ value: 0 }));
  for (const [name, create, written] of [
    ['Added', createAdded, 0],
    ['Changed', createChanged, 0],
    ['Changed', createChanged, 1],
    ['Changed', createChanged, inputs.length],
  ] as const) {
    bench(`${name}, poll eight inputs on one entity, ${written} written`, function* () {
      const world = createWorld();
      const controller = world.spawn(...inputs);
      for (let i = 1; i < COUNT; i++) world.spawn(Position);
      const readers = inputs.map((input) => create()(input));
      const poll = () => {
        let matches = 0;
        for (const reader of readers) {
          if (world.queryFirst(reader) !== undefined) matches++;
        }
        return matches;
      };
      assert.equal(poll(), inputs.length);

      const result = yield () => {
        for (let i = 0; i < written; i++) controller.markChanged(inputs[i]);
        return poll();
      };

      world.destroy();
      assert.equal(result, written);
      return { snapshot: result };
    });
  }

  bench('Changed, write through a held cursor', { batch: true }, function* () {
    const world = createWorld();
    const entity = world.spawn(Position, Active);
    for (let i = 1; i < COUNT; i++) world.spawn(Position);
    const changed = createChanged()(Position);
    world.query(changed, Active);
    const position = world.query(Position).get(entity);

    yield () => {
      position.x++;
    };

    assert(position.x > 0);
    assert.equal(world.queryFirst(changed, Active), entity);
    world.destroy();
  });

  bench('Changed, a write outside the active set', function* () {
    const world = createWorld();
    world.spawn(Position, Active);
    for (let i = 1; i < COUNT - 1; i++) world.spawn(Position);
    const inactive = world.spawn(Position);
    const changed = createChanged()(Position);
    world.query(changed, Active);

    const result = yield () => {
      inactive.markChanged(Position);
      return world.queryFirst(changed, Active) !== undefined;
    };

    world.destroy();
    assert.equal(result, false);
    return { snapshot: result };
  });

  // Culling flips a trait on entities that do not move, while two systems wait for a move.
  bench('Changed, 1 in 16 hidden or shown but not written', function* () {
    const world = createWorld();
    const Hidden = trait();
    const entities = Array.from({ length: COUNT }, () => world.spawn(Position));
    const changed = createChanged()(Position);
    const visible = createChanged()(Position);
    world.query(changed);
    world.query(visible, Not(Hidden));
    let hide = false;

    const result = yield () => {
      hide = !hide;
      for (let i = 0; i < COUNT; i += 16) {
        if (hide) entities[i].add(Hidden);
        else entities[i].remove(Hidden);
      }
      return world.query(changed).length + world.query(visible, Not(Hidden)).length;
    };

    world.destroy();
    assert.equal(result, 0);
    return { snapshot: result };
  });

  // Every query runs through the same functions, so a reader can slow down the plain ones.
  bench('plain query in an app with a reader', function* () {
    const world = createWorld();
    for (let i = 0; i < COUNT; i++) world.spawn(Position);
    world.spawn(Active);
    const changed = createChanged()(Position);
    for (let i = 0; i < 20_000; i++) {
      world.query(changed);
      world.query(Active);
    }

    const result = yield () => world.query(Active).length;

    world.destroy();
    assert.equal(result, 1);
    return { snapshot: result };
  });

  for (const [share, written] of [
    ['one', 1],
    ['1 in 16', COUNT / 16],
    ['all', COUNT],
  ] as const) {
    bench(`Changed, ${share} written`, function* () {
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
      return { snapshot: result };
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
    return { snapshot: result };
  });

  // A system syncs a view of what toggles, such as a highlight, and hears of both directions.
  bench('Removed, a tag added to 1 in 16 and removed again', function* () {
    warmTraits();
    const Removed = createRemoved();
    const Tag = trait();
    const world = createWorld();
    const entities = Array.from({ length: COUNT }, () => world.spawn(Position));
    world.query(Removed(Tag));

    const result = yield () => {
      for (let i = 0; i < COUNT; i += 16) entities[i].add(Tag);
      for (let i = 0; i < COUNT; i += 16) entities[i].remove(Tag);
      return world.query(Removed(Tag)).length;
    };

    world.destroy();
    assert.equal(result, COUNT / 16);
    return { snapshot: result };
  });

  // The system that syncs the view reads both directions with one query and runs after each.
  bench('Changed or Removed, a tag added to 1 in 16 and removed again', function* () {
    warmTraits();
    const Changed = createChanged();
    const Removed = createRemoved();
    const Tag = trait();
    const world = createWorld();
    const entities = Array.from({ length: COUNT }, () => world.spawn(Position));
    const toggled = Or(Changed(Tag), Removed(Tag));
    world.query(Position, toggled);

    const result = yield () => {
      for (let i = 0; i < COUNT; i += 16) entities[i].add(Tag);
      const added = world.query(Position, toggled).length;
      for (let i = 0; i < COUNT; i += 16) entities[i].remove(Tag);
      return added + world.query(Position, toggled).length;
    };

    world.destroy();
    assert.equal(result, COUNT / 8);
    return { snapshot: result };
  });
});
