import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  createAdded,
  createChanged,
  createRemoved,
  createWorld,
  Not,
  Or,
  relation,
  Self,
  trait,
  Where,
  type QueryView,
} from '../../src';
import { members } from '../utils/members';

const Position = trait({ x: 0, y: 0 });
const IsActive = trait();
const Foo = trait();
const Bar = trait();

describe('Query modifiers', () => {
  const world = createWorld();

  beforeEach(() => {
    world.reset();
  });

  it('should correctly populate Not queries when traits are added and removed', () => {
    const entityA = world.spawn();
    const entityB = world.spawn();
    const entityC = world.spawn();

    let entities: any = world.query(Foo);
    expect(entities.length).toBe(0);

    entities = world.query(Not(Foo));
    expect(members(entities)).toEqual(members([entityA, entityB, entityC]));

    // Add
    entityA.add(Foo);
    entityB.add(Bar);
    entityC.add(Foo, Bar);

    entities = world.query(Foo);
    expect(members(entities)).toEqual(members([entityA, entityC]));

    entities = world.query(Foo, Bar);
    expect(entities.toArray()).toEqual([entityC]);

    entities = world.query(Not(Foo));
    expect(entities.toArray()).toEqual([entityB]);

    // entities = world.query(Not(Foo), Or(Foo));
    // expect(entities.length).toBe(3);

    // Remove
    entityA.remove(Foo);

    entities = world.query(Foo);
    expect(entities.toArray()).toEqual([entityC]);

    entities = world.query(Not(Foo));
    expect(members(entities)).toEqual(members([entityA, entityB]));

    entities = world.query(Not(Foo), Not(Bar));
    expect(entities.toArray()).toEqual([entityA]);

    // Remove more so entity A and C have no traits
    entityC.remove(Foo);
    entityC.remove(Bar);

    entities = world.query(Not(Foo), Not(Bar));
    expect(entities.length).toBe(2);

    entities = world.query(Not(Foo));
    expect(entities.length).toBe(3);
  });

  it('should correctly populate Not queries when relations are added and removed', () => {
    const ChildOf = relation();
    const parent = world.spawn();
    const child = world.spawn();

    let entities: any = world.query(ChildOf('*'));
    expect(entities.length).toBe(0);

    entities = world.query(Not(ChildOf('*')));
    expect(entities.length).toBe(2);

    child.add(ChildOf(parent));

    entities = world.query(ChildOf('*'));
    expect(entities.first!).toEqual(child);
    expect(entities.length).toBe(1);

    entities = world.query(Not(ChildOf('*')));
    expect(entities.first!).toEqual(parent);
    expect(entities.length).toBe(1);

    // entities = world.query(Not(ChildOf), Or(ChildOf));
    // expect(entities.length).toBe(2);

    child.remove(ChildOf('*'));

    entities = world.query(ChildOf('*'));
    expect(entities.length).toBe(0);

    entities = world.query(Not(ChildOf('*')));
    expect(entities.length).toBe(2);
  });

  it('Not queries drop destroyed entities', () => {
    const plain = world.spawn();
    const withBar = world.spawn(Bar);
    const withFoo = world.spawn(Foo);
    expect(members(world.query(Not(Foo)))).toEqual(members([plain, withBar]));

    const added = vi.fn();
    world.onEnter([Not(Foo)], added);

    plain.destroy();
    withBar.destroy();
    withFoo.destroy();

    expect(world.query(Not(Foo))).toHaveLength(0);
    // Losing Foo while dying does not turn the entity into a match.
    expect(added).not.toHaveBeenCalled();
  });

  it('should correctly populate Added queries when traits are added', () => {
    const Added = createAdded();

    const entityA = world.spawn();
    const entityB = world.spawn();
    const entityC = world.spawn();

    let entities: QueryView<any>;

    entities = world.query(Added(Foo));
    expect(entities.length).toBe(0);

    entityA.add(Foo);
    entities = world.query(Added(Foo));
    expect(entities.first!).toBe(entityA);

    // The query gets drained and should be empty when run again.
    entities = world.query(Added(Foo));
    expect(entities.length).toBe(0);

    entityB.add(Foo);
    entities = world.query(Added(Foo));
    expect(entities.first!).toBe(entityB);

    // And a static query should give both entities.
    entities = world.query(Foo);
    expect(members(entities)).toEqual(members([entityA, entityB]));

    // Should not be added to the query if the trait is removed before it is read.
    entityC.add(Foo);
    entityC.remove(Foo);
    entities = world.query(Added(Foo));
    expect(entities.length).toBe(0);

    // But if it is removed and added again in the same frame it should be recorded.
    entityA.remove(Foo);
    entityA.add(Foo);
    entities = world.query(Added(Foo));
    expect(entities.first!).toBe(entityA);

    // Should only populate the query if tracked trait is added,
    // even if it matches the query otherwise.
    entityA.remove(Foo, Bar); // Quick reset
    entityA.add(Foo);
    world.query(Added(Foo)); // Drain query

    entityA.add(Bar);
    entities = world.query(Added(Foo));
    expect(entities.length).toBe(0); // Fails for Added
    entities = world.query(Foo, Bar);
    expect(entities.first!).toBe(entityA); // But matches static query
  });

  it('reports an entity only after both traits have been added since its last match', () => {
    const Added = createAdded();
    const Velocity = trait({ x: 0, y: 0 });
    const read = () => world.query(Added(Position, Velocity));

    for (let i = 0; i < 100; i++) world.spawn(Position, Velocity);
    expect(read()).toHaveLength(100);

    const player = world.spawn(Position);
    expect(read()).toHaveLength(0);
    player.add(Velocity);
    expect(read().toArray()).toEqual([player]);

    player.remove(Position);
    player.add(Position);
    expect(read()).toHaveLength(0);
    player.remove(Velocity);
    player.add(Velocity);
    expect(read().toArray()).toEqual([player]);
    expect(read()).toHaveLength(0);
  });

  it('reports a burst of additions once after an idle read', () => {
    const added = createAdded()(Foo, Bar);
    const first = world.spawn(Foo, Bar);
    expect(world.query(added).toArray()).toEqual([first]);
    expect(world.query(added)).toHaveLength(0);
    expect(world.query(added)).toHaveLength(0);

    const players = Array.from({ length: 32 }, () => world.spawn(Foo, Bar));
    expect(members(world.query(added))).toEqual(members(players));
    expect(world.query(added)).toHaveLength(0);
  });

  it('finds new additions across tables after empty reads', () => {
    const Added = createAdded();
    const read = () => world.query(Added(Foo, Bar));
    world.spawn(Foo, Bar);
    world.spawn(Foo, Bar, IsActive);
    expect(read()).toHaveLength(2);
    expect(read()).toHaveLength(0);
    expect(read()).toHaveLength(0);

    const player = world.spawn(Foo, Bar, IsActive);
    expect(read().toArray()).toEqual([player]);
  });

  it('should seed Added queries from the world history when created after the trait is added', () => {
    const Added = createAdded();

    const entityA = world.spawn(Foo);
    const entityB = world.spawn(Foo, Bar);

    let entities: any = world.query(Added(Foo));
    expect(members(entities)).toEqual(members([entityA, entityB]));

    entities = world.query(Added(Foo, Bar));
    expect(entities.first!).toBe(entityB);

    // A modifier created later still sees the entities that currently hold the trait.
    const LaterAdded = createAdded();

    let entities2 = world.query(LaterAdded(Foo));
    expect(entities2.length).toBe(2);

    entityA.remove(Foo); // Reset
    entityA.add(Foo);
    entities = world.query(Added(Foo));
    entities2 = world.query(LaterAdded(Foo));

    expect(entities.length).toBe(1);
    expect(entities2.length).toBe(1);
  });

  it('should populate Added queries for every trait in a world with many traits', () => {
    const Added = createAdded();
    // More traits than one mask generation holds, so every bit of a generation is tracked.
    const traits = Array.from({ length: 40 }, () => trait());
    const entity = world.spawn(...traits);

    for (const tracked of traits) expect(world.query(Added(tracked))).toContain(entity);
  });

  it('should combine Not and Added modifiers with logical AND', () => {
    const Added = createAdded();

    const entityA = world.spawn();
    const entityB = world.spawn();

    // No entities should match this query since while Not will match
    // all empty entities, Added will only match entities that have Foo.
    let entities = world.query(Added(Foo), Not(Bar));
    expect(entities.length).toBe(0);

    // Adding Foo to entityA should match the query as it has Foo added and not Bar.
    entityA.add(Foo);
    entities = world.query(Added(Foo), Not(Bar));
    expect(entities.first!).toBe(entityA);

    // Adding Foo and Bar to entityB should not match the query as it has Bar.
    entityB.add(Foo, Bar);
    entities = world.query(Added(Foo), Not(Bar));
    expect(entities.length).toBe(0);
  });

  it('tracks additions and writes after a Changed query is registered', () => {
    const Changed = createChanged();

    const entityA = world.spawn();

    let entities = world.query(Changed(Position));
    expect(entities.length).toBe(0);

    entityA.add(Position);
    entities = world.query(Changed(Position));
    expect(entities.toArray()).toEqual([entityA]);

    entityA.add(Position);
    expect(world.query(Changed(Position)).length).toBe(0);

    const entityB = world.spawn(Position);
    expect(world.query(Changed(Position)).toArray()).toEqual([entityB]);

    entityA.set(Position, { x: 5 });
    expect(world.query(Changed(Position)).toArray()).toEqual([entityA]);

    entityA.set(Position, { x: 6 }, false);
    expect(world.query(Changed(Position)).length).toBe(0);

    entityA.set(Position, { x: 10, y: 20 }, false);

    // Set changed should populate the query.
    entityA.changed(Position);
    entities = world.query(Changed(Position));
    expect(entities.first!).toBe(entityA);

    // Querying again should not return the entity.
    entities = world.query(Changed(Position));
    expect(entities.length).toBe(0);

    // Should not populate the query if the trait is removed.
    entityA.remove(Position);
    expect(() => entityA.changed(Position)).toThrow(/\[TRAIT_PRESENT\]/);
    entities = world.query(Changed(Position));
    expect(entities.length).toBe(0);
  });

  it.each([
    ['Added', createAdded],
    ['Changed', createChanged],
  ] as const)('tracks %s regardless of spawn trait order', (_, createTracker) => {
    const Tracked = createTracker();
    expect(world.query(Tracked(Position), IsActive).length).toBe(0);

    const first = world.spawn(Position, IsActive);
    const second = world.spawn(IsActive, Position);
    expect(members(world.query(Tracked(Position), IsActive))).toEqual(members([first, second]));
    expect(world.query(Tracked(Position), IsActive).length).toBe(0);
  });

  it.each([
    ['Added', createAdded],
    ['Changed', createChanged],
  ] as const)('reports one %s entry when a batch also adds the filter', (_, createTracker) => {
    const Tracked = createTracker();
    const entered = vi.fn();
    world.onEnter([Tracked(Position), IsActive], entered);

    const first = world.spawn(Position, IsActive);
    const second = world.spawn(IsActive, Position);
    const third = world.spawn();
    third.add(Position, IsActive);

    expect(entered.mock.calls).toEqual([[first], [second], [third]]);
    expect(members(world.query(Tracked(Position), IsActive))).toEqual(
      members([first, second, third])
    );
  });

  it('drops destroyed entities from a live Added result', () => {
    const Added = createAdded();
    const first = world.spawn(Position);
    const second = world.spawn(Position);
    const added = world.query(Added(Position));
    expect(added.has(first)).toBe(true);

    first.destroy();
    expect(added.toArray()).toEqual([second]);
  });

  it('notifies Added subscribers on spawn and destroy', () => {
    const Added = createAdded();
    const enter = vi.fn();
    const exit = vi.fn();
    world.onEnter([Added(Position)], enter);
    world.onExit([Added(Position)], exit);

    const entity = world.spawn(Position, IsActive);
    entity.destroy();

    expect(enter).toHaveBeenCalledExactlyOnceWith(entity);
    expect(exit).toHaveBeenCalledExactlyOnceWith(entity);
  });

  it('seeds independent Changed readers from current membership', () => {
    const Changed = createChanged();
    const untouched = world.spawn(Position);
    const written = world.spawn(Position);
    written.set(Position, { x: 10 });
    const removed = world.spawn(Position);
    removed.remove(Position);
    world.spawn(Position).destroy();

    expect(members(world.query(Changed(Position)))).toEqual(members([untouched, written]));
    expect(world.query(Changed(Position)).length).toBe(0);

    written.set(Position, { x: 20 });
    const LaterChanged = createChanged();
    expect(members(world.query(LaterChanged(Position)))).toEqual(members([untouched, written]));
    expect(world.query(Changed(Position)).toArray()).toEqual([written]);
    expect(world.query(LaterChanged(Position)).length).toBe(0);

    const added = world.spawn(Position);
    expect(world.query(Changed(Position)).toArray()).toEqual([added]);
    expect(world.query(LaterChanged(Position)).toArray()).toEqual([added]);
  });

  it.each(['set', 'changed'] as const)('keeps %s tracking independent across worlds', (operation) => {
    const Value = trait({ value: 0 });
    const before = createWorld();
    const first = before.spawn(Value);

    const Changed = createChanged();
    const changed = Changed(Value);
    const after = createWorld();
    const second = after.spawn(Value);

    expect(before.query(changed).toArray()).toEqual([first]);
    expect(after.query(changed).toArray()).toEqual([second]);
    expect(before.query(changed).length).toBe(0);
    expect(after.query(changed).length).toBe(0);

    if (operation === 'set') first.set(Value, { value: 1 });
    else first.changed(Value);
    expect(before.query(changed).toArray()).toEqual([first]);
    expect(after.query(changed).length).toBe(0);
    before.destroy();
    after.destroy();
  });

  it('offers existing entities once to a Changed reader that follows an Added one', () => {
    const world = createWorld();
    const Added = createAdded();
    const Changed = createChanged();
    const player = world.spawn(Position);
    expect(members(world.query(Added(Position)))).toEqual([player]);
    player.set(Position, { x: 1 });

    expect(members(world.query(Changed(Position)))).toEqual([player]);
    expect(world.query(Changed(Position))).toHaveLength(0);

    player.set(Position, { x: 2 });
    expect(members(world.query(Changed(Position)))).toEqual([player]);
    expect(world.query(Added(Position))).toHaveLength(0);
    world.destroy();
  });

  it.each([createAdded, createChanged])(
    'offers entities that gained the trait while only a value filter read it (%o)',
    (createModifier) => {
      const world = createWorld();
      expect(world.query(Where(Position, (position) => position.x > 5))).toHaveLength(0);
      const player = world.spawn(Position);

      expect(members(world.query(createModifier()(Position)))).toEqual([player]);
      world.destroy();
    }
  );

  it.each(['Changed', 'Where'] as const)(
    'keeps reporting writes to a %s query after other readers of the trait leave',
    (kind) => {
      const world = createWorld();
      const Changed = createChanged();
      const Other = createChanged();
      const Follows = relation();
      const leader = world.spawn();
      const player = world.spawn(Position, Follows(leader));
      const far = Where(Position, (position) => position.x > 5);
      const read = () =>
        kind === 'Changed' ? members(world.query(Changed(Position))) : members(world.query(far));
      read();
      const stop = world.onChange(Position, () => {});
      expect(members(world.query(Other(Position), Follows(leader)))).toEqual([player]);

      stop();
      leader.destroy();
      expect(read()).toEqual([]);

      player.set(Position, { x: 10 });
      expect(read()).toEqual([player]);
      player.set(Position, { x: 0 }, false);
      read();
      world.query(Position).each((position) => {
        position.x = 20;
      });
      expect(read()).toEqual([player]);
      world.destroy();
    }
  );

  it('requires every Changed trait to be added or written', () => {
    const entity = world.spawn(Foo, Bar);

    const Changed = createChanged();

    expect(world.queryFirst(Changed(Foo), Changed(Bar))).toBe(entity);

    entity.changed(Foo);
    entity.changed(Bar);
    expect(world.queryFirst(Changed(Foo), Changed(Bar))).toBe(entity);

    entity.changed(Foo);
    expect(world.queryFirst(Changed(Foo), Changed(Bar))).toBeUndefined();

    entity.remove(Bar);
    entity.add(Bar);
    expect(world.queryFirst(Changed(Foo), Changed(Bar))).toBe(entity);
  });

  // @see https://github.com/pmndrs/koota/issues/115
  it('should not trigger Changed query when removing a different trait', () => {
    const Changed = createChanged();
    const entity = world.spawn(Position);

    // The first read includes current membership.
    expect(world.queryFirst(Changed(Position), Not(Foo))).toBe(entity);

    // Change Position
    entity.changed(Position);
    expect(world.queryFirst(Changed(Position), Not(Foo))).toBe(entity);

    // Query again - should be empty
    expect(world.queryFirst(Changed(Position), Not(Foo))).toBeUndefined();

    // Add and remove Foo - should be empty
    entity.add(Foo);
    entity.remove(Foo);
    expect(world.queryFirst(Changed(Position), Not(Foo))).toBeUndefined();
  });

  it('holds a write made outside a Changed query filter until the entity enters it', () => {
    const Changed = createChanged();
    const entity = world.spawn(Position);
    const unwritten = world.spawn(Position);
    expect(world.query(Foo, Changed(Position)).length).toBe(0);
    expect(world.query(Bar, Changed(Position)).length).toBe(0);

    entity.set(Position, { x: 1 });
    entity.set(Position, { x: 2 });
    expect(world.query(Foo, Changed(Position)).length).toBe(0);

    entity.add(Foo);
    unwritten.add(Foo);
    expect(world.query(Foo, Changed(Position)).toArray()).toEqual([entity]);
    expect(world.query(Foo, Changed(Position)).length).toBe(0);

    // Each reader holds the write on its own. The first has consumed it, the second has not.
    entity.remove(Foo);
    entity.add(Foo, Bar);
    expect(world.query(Foo, Changed(Position)).length).toBe(0);
    expect(world.query(Bar, Changed(Position)).toArray()).toEqual([entity]);

    entity.set(Position, { x: 3 });
    expect(world.query(Foo, Changed(Position)).toArray()).toEqual([entity]);
    expect(world.query(Bar, Changed(Position)).toArray()).toEqual([entity]);
  });

  it('should keep tracking after the world is reset', () => {
    const Added = createAdded();
    const Changed = createChanged();

    world.spawn(Foo, Position);

    // Modifiers usually live at module level, so they outlive a reset.
    world.reset();

    expect(world.query(Added(Foo)).length).toBe(0);
    expect(world.query(Changed(Position)).length).toBe(0);

    const entity = world.spawn(Foo, Position);
    expect(world.query(Added(Foo)).first).toBe(entity);

    entity.changed(Position);
    expect(world.query(Changed(Position)).first).toBe(entity);
  });

  it('reports a living entity that lost a trait, once and without its value', () => {
    const Removed = createRemoved();
    const lost = () => world.query(Foo, Self, Removed(Position));

    const entity = world.spawn(Foo, Position);
    world.spawn(Foo, Position);

    // A new reader starts with nothing to report.
    expect(lost().length).toBe(0);

    entity.remove(Position);
    const handed: unknown[][] = [];
    lost().each((...args) => handed.push(args));

    // The value is gone, so a Removed term hands the callback nothing. Self hands the entity.
    expect(handed).toEqual([[entity]]);
    expect(lost().length).toBe(0);
  });

  it('does not report a trait that came back or an entity that was destroyed', () => {
    const Removed = createRemoved();
    const back = world.spawn(Foo);
    const destroyed = world.spawn(Foo);
    const lost = world.spawn(Foo);
    world.query(Removed(Foo));

    back.remove(Foo);
    back.add(Foo);
    destroyed.remove(Foo);
    destroyed.destroy();
    lost.remove(Foo);

    // The entity that takes the destroyed one's id has lost nothing.
    world.spawn();
    expect(world.query(Removed(Foo)).toArray()).toEqual([lost]);
  });

  it('reports to Removed only when every trait was lost', () => {
    const Removed = createRemoved();
    const entity = world.spawn(Foo, Bar);
    world.query(Removed(Foo, Bar));
    world.query(Or(Removed(Foo), Removed(Bar)));

    entity.remove(Foo);
    expect(world.query(Removed(Foo, Bar)).length).toBe(0);
    expect(world.query(Or(Removed(Foo), Removed(Bar))).first).toBe(entity);

    entity.remove(Bar);
    expect(world.query(Removed(Foo, Bar)).first).toBe(entity);
  });

  it('follows a tag in both directions with Changed and Removed in an Or', () => {
    const Changed = createChanged();
    const Removed = createRemoved();
    const toggled = () => world.query(Position, Or(Changed(IsActive), Removed(IsActive)));

    const entity = world.spawn(Position);
    expect(toggled().length).toBe(0);

    entity.add(IsActive);
    expect(toggled().toArray()).toEqual([entity]);

    entity.remove(IsActive);
    expect(toggled().toArray()).toEqual([entity]);
    expect(toggled().length).toBe(0);
  });

  it('offers what an entity already holds to an Added beside a Removed', () => {
    const Added = createAdded();
    const Removed = createRemoved();
    const entity = world.spawn(Foo, Bar);
    expect(world.query(Added(Foo), Removed(Bar)).length).toBe(0);

    entity.remove(Bar);
    expect(world.query(Added(Foo), Removed(Bar)).first).toBe(entity);
  });

  it('Removed reads plain traits only', () => {
    const Removed = createRemoved();
    const ChildOf = relation();

    // @ts-expect-error - a pair is not a plain trait
    expect(() => Removed(ChildOf('*'))).toThrow('REMOVED_TERM');
  });

  it.each([
    ['Added', createAdded()(Position)],
    ['Changed', createChanged()(Position)],
  ] as const)(
    'each should work with the %s modifier combined with other traits',
    (_, trackedPosition) => {
      const Name = trait({ name: '' });
      const entity = world.spawn(Position({ x: 5, y: 15 }), Name({ name: 'test' }));

      world.query(trackedPosition, Name).each((position, name) => {
        expect(position).toHaveProperty('x', 5);
        expect(position).toHaveProperty('y', 15);
        expect(name).toHaveProperty('name', 'test');
        position.x = 50;
        name.name = 'updated';
      });

      expect(entity.get(Position)!.x).toBe(50);
      expect(entity.get(Name)!.name).toBe('updated');
    }
  );

  it('reports writes made in each of another query to a Changed query', () => {
    const Changed = createChanged();
    const Velocity = trait({ x: 0, y: 0 });
    const moving = world.spawn(Position, Velocity({ x: 1, y: 0 }));
    world.spawn(Position, Velocity);
    expect(world.query(Changed(Position)).length).toBe(2);

    world.query(Position, Velocity).each((position, velocity) => {
      position.x += velocity.x;
    });

    // The entity with zero velocity wrote the value it already had.
    expect(world.query(Changed(Position)).toArray()).toEqual([moving]);
    expect(world.query(Changed(Position)).length).toBe(0);
  });

  it.each([
    ['Added', createAdded, 'add', []],
    ['Changed', createChanged, 'changed', [Position, Foo]],
  ] as const)(
    'should combine Or with %s modifiers to match ANY tracked trait',
    (name, createTracker, operation, spawned) => {
      const Tracked = createTracker();

      const entityA = world.spawn(...spawned);
      const entityB = world.spawn(...spawned);
      const entityC = world.spawn(...spawned);

      // A Changed query starts with its current members and an Added query of nothing starts empty.
      let entities = world.query(Or(Tracked(Position), Tracked(Foo)));
      expect(entities.toArray()).toEqual(name === 'Changed' ? [entityA, entityB, entityC] : []);

      // Only Position on entityA
      entityA[operation](Position);
      entities = world.query(Or(Tracked(Position), Tracked(Foo)));
      expect(entities).toContain(entityA);
      expect(entities.length).toBe(1);

      // Only Foo on entityB
      entityB[operation](Foo);
      entities = world.query(Or(Tracked(Position), Tracked(Foo)));
      expect(entities).toContain(entityB);
      expect(entities.length).toBe(1);

      // Both on entityC should still match once
      entityC[operation](Position);
      entityC[operation](Foo);
      entities = world.query(Or(Tracked(Position), Tracked(Foo)));
      expect(entities).toContain(entityC);
      expect(entities.length).toBe(1);
    }
  );

  it('reports the few entities written or replaced in a large world', () => {
    const Added = createAdded();
    const Changed = createChanged();
    const entities = Array.from({ length: 3000 }, () => world.spawn(Position));
    world.query(Added(Position));
    world.query(Changed(Position));

    const written = [entities[7], entities[1500], entities[2999]];
    for (const entity of written) entity.set(Position, { x: 1 });
    expect(members(world.query(Changed(Position)))).toEqual(members(written));
    expect(world.query(Changed(Position)).length).toBe(0);
    expect(world.query(Added(Position)).length).toBe(0);

    entities[1500].destroy();
    const replacement = world.spawn(Position);
    expect(members(world.query(Added(Position)))).toEqual([replacement]);
    expect(members(world.query(Changed(Position)))).toEqual([replacement]);
  });

  it('reports a change to an entity spawned after thousands without the trait', () => {
    const Changed = createChanged();
    for (let i = 0; i < 5000; i++) world.spawn();
    const entities = Array.from({ length: 2000 }, () => world.spawn(Position));
    world.query(Changed(Position));

    entities[1200].set(Position, { x: 1 });
    expect(members(world.query(Changed(Position)))).toEqual([entities[1200]]);
  });

  it('should track Changed on a relation', () => {
    const ChildOf = relation({ store: { order: 0 } });
    const Changed = createChanged();

    const parentA = world.spawn();
    const parentB = world.spawn();
    const childA = world.spawn(ChildOf(parentA));
    const childB = world.spawn(ChildOf(parentB));

    expect(members(world.query(Changed(ChildOf('*'))))).toEqual(members([childA, childB]));

    const childC = world.spawn(ChildOf(parentB));
    expect(world.query(Changed(ChildOf('*'))).toArray()).toEqual([childC]);

    // Change only childA
    childA.set(ChildOf(parentA), { order: 1 });
    let changed = world.query(Changed(ChildOf('*')));
    expect(changed).toHaveLength(1);
    expect(changed).toContain(childA);

    // Change both, query filtered by parentA pair
    childA.set(ChildOf(parentA), { order: 2 });
    childB.set(ChildOf(parentB), { order: 3 });
    const filteredA = world.query(Changed(ChildOf('*')), ChildOf(parentA));
    expect(filteredA).toHaveLength(1);
    expect(filteredA).toContain(childA);
  });

  it('should track Added on a relation', () => {
    const ChildOf = relation();
    const Added = createAdded();

    const parentA = world.spawn();
    const parentB = world.spawn();

    const childA = world.spawn(ChildOf(parentA));
    const childB = world.spawn(ChildOf(parentB));
    const childC = world.spawn(ChildOf(parentA));

    // Filtered by parentA: only childA and childC target parentA
    const filteredA = world.query(Added(ChildOf('*')), ChildOf(parentA));
    expect(filteredA).toHaveLength(2);
    expect(filteredA).toContain(childA);
    expect(filteredA).toContain(childC);
    expect(filteredA).not.toContain(childB);
  });

  it('Added tracks a specific pair', () => {
    const ChildOf = relation();
    const Added = createAdded();
    const red = world.spawn();
    const blue = world.spawn();
    const existing = world.spawn(ChildOf(red));

    // The first run reports the entities that already hold the pair.
    expect(world.query(Added(ChildOf(red))).toArray()).toEqual([existing]);
    expect(world.query(Added(ChildOf(red)))).toHaveLength(0);

    const ofRed = world.spawn(ChildOf(red));
    const ofBlue = world.spawn(ChildOf(blue));
    // Another target of the same relation is not this pair.
    existing.add(ChildOf(blue));

    expect(world.query(Added(ChildOf(red))).toArray()).toEqual([ofRed]);
    expect(world.query(Added(ChildOf(red)))).toHaveLength(0);

    // A pair added and removed between two runs is not reported.
    ofBlue.add(ChildOf(red));
    ofBlue.remove(ChildOf(red));
    expect(world.query(Added(ChildOf(red)))).toHaveLength(0);
  });

  it('Changed tracks writes to a specific pair', () => {
    const Likes = relation({ store: { amount: 0 } });
    const Changed = createChanged();
    const apples = world.spawn();
    const pears = world.spawn();
    const entity = world.spawn(Likes(apples), Likes(pears));

    // The first run reports the entities that already hold the pair.
    expect(world.query(Changed(Likes(apples))).toArray()).toEqual([entity]);
    expect(world.query(Changed(Likes(apples)))).toHaveLength(0);

    entity.set(Likes(pears), { amount: 2 });
    expect(world.query(Changed(Likes(apples)))).toHaveLength(0);

    entity.set(Likes(apples), { amount: 3 });
    expect(world.query(Changed(Likes(apples))).toArray()).toEqual([entity]);
    expect(world.query(Changed(Likes(apples)))).toHaveLength(0);
  });

  it('tracked pairs combine with Or and with other parameters', () => {
    const ChildOf = relation();
    const Added = createAdded();
    const red = world.spawn();
    const blue = world.spawn();
    const green = world.spawn();

    world.query(Or(Added(ChildOf(red)), Added(ChildOf(blue))));
    world.query(Foo, Added(ChildOf(red)));

    const ofRed = world.spawn(ChildOf(red));
    const ofBlue = world.spawn(Foo, ChildOf(blue));
    world.spawn(ChildOf(green));
    const fooOfRed = world.spawn(Foo, ChildOf(red));

    expect(world.query(Or(Added(ChildOf(red)), Added(ChildOf(blue)))).toArray()).toEqual([
      ofRed,
      ofBlue,
      fooOfRed,
    ]);
    expect(world.query(Foo, Added(ChildOf(red))).toArray()).toEqual([fooOfRed]);
  });

  it('a pair filter does not report an entity whose tracked trait is unchanged', () => {
    const ChildOf = relation();
    const Added = createAdded();
    const parent = world.spawn();
    const entity = world.spawn(Foo);

    expect(world.query(Added(Foo), ChildOf(parent))).toHaveLength(0);

    // Foo was added before the first run, so gaining the pair alone is not an addition of Foo.
    entity.add(ChildOf(parent));
    expect(world.query(Added(Foo), ChildOf(parent))).toHaveLength(0);

    const fresh = world.spawn(Foo, ChildOf(parent));
    expect(world.query(Added(Foo), ChildOf(parent)).toArray()).toEqual([fresh]);
  });

  it('an undone tracked event is not reported after a later membership change', () => {
    const ChildOf = relation();
    const Added = createAdded();
    const parent = world.spawn();
    const other = world.spawn();

    world.query(Added(Foo), ChildOf(parent));
    world.query(Added(Foo), Not(ChildOf(parent)));

    // Foo is added and removed again before the pair makes the entity a candidate.
    const addedThenRemoved = world.spawn();
    addedThenRemoved.add(Foo);
    addedThenRemoved.remove(Foo);
    addedThenRemoved.add(ChildOf(parent));
    expect(world.query(Added(Foo), ChildOf(parent))).toHaveLength(0);

    // A destroyed entity is not an addition, whatever pairs it loses on the way out.
    world.query(Added(Foo), Not(ChildOf(parent)));
    world.spawn(Foo, ChildOf(other)).destroy();
    expect(world.query(Added(Foo), Not(ChildOf(parent)))).toHaveLength(0);
  });

  it('Or keeps an entity whose other tracked term still holds', () => {
    const ChildOf = relation();
    const Added = createAdded();
    const parent = world.spawn();
    world.query(Or(Added(ChildOf(parent)), Added(Foo)));
    world.query(Or(Added(Bar), Added(Foo)));

    // Foo is added and removed again, the other term of each query was still added.
    const child = world.spawn(ChildOf(parent), Foo);
    child.remove(Foo);
    const bar = world.spawn(Bar, Foo);
    bar.remove(Foo);

    expect(world.query(Or(Added(ChildOf(parent)), Added(Foo))).toArray()).toEqual([child]);
    expect(world.query(Or(Added(Bar), Added(Foo))).toArray()).toEqual([bar]);
  });
});
