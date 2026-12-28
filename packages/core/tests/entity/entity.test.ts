import { beforeEach, describe, expect, expectTypeOf, it } from 'vitest';
import { $internal, createWorld, f32, trait, unpackEntity } from '../../src';
import { members } from '../utils/members';

const Foo = trait();
const Bar = trait({ value: 0 });
const Baz = trait(() => ({ value: 0 }));

describe('Entity', () => {
  const world = createWorld();

  beforeEach(() => {
    world.reset();
  });

  it('should create and destroy an entity', () => {
    const entityA = world.spawn();
    expect(entityA.id()).toBe(world.entities[0].id() + 1);

    const entityB = world.spawn();
    expect(entityB.id()).toBe(entityA.id() + 1);

    const entityC = world.spawn();
    expect(entityC.id()).toBe(entityB.id() + 1);

    entityA.destroy();
    entityC.destroy();
    entityB.destroy();

    expect(world.entities.length).toBe(1);
  });

  it('removes every trait on destroy across mask generations', () => {
    const traits = Array.from({ length: 40 }, () => trait());
    const removed = new Set<number>();
    traits.forEach((t, i) => world.onRemove(t, () => removed.add(i)));

    const entity = world.spawn(...traits);
    entity.destroy();

    expect(removed.size).toBe(traits.length);
    const recycled = world.spawn();
    for (const t of traits) expect(recycled.has(t)).toBe(false);
  });

  it('should encode generation and entity ID', () => {
    const entity = world.spawn();
    const { generation, entityId } = unpackEntity(entity);

    expect(generation).toBe(entity >>> 24);
    expect(entityId).toBeGreaterThanOrEqual(0);

    const world2 = createWorld();
    const entity2 = world2.spawn();
    const { generation: generation2, entityId: entityId2 } = unpackEntity(entity2);

    expect(generation2).toBe(entity2 >>> 24);
    // Different worlds get different entity IDs from the global allocator.
    expect(entityId2).not.toBe(entityId);
  });

  it('should add entities with spawn', () => {
    const entity = world.spawn(Foo, Bar);

    expect(entity.has(Foo)).toBe(true);
    expect(entity.has(Bar)).toBe(true);
  });

  it('spawns with the values given and the defaults of the rest', () => {
    const Position = trait({ x: 1, y: 2 });
    const Velocity = trait({ x: 3 });
    const Mesh = trait(() => ({ name: 'default' }));
    const Health = trait({ value: () => 10 });
    const Selected = trait({ by: 'nobody' }).setStorage('sparse');
    const read = (entity: ReturnType<typeof world.spawn>) =>
      [Position, Velocity, Mesh, Health, Selected].map((t) => entity.get(t));
    const defaults = [{ x: 1, y: 2 }, { x: 3 }, { name: 'default' }, { value: 10 }, { by: 'nobody' }];

    // The same traits in the same order, with other values given each time.
    const bare = world.spawn(Position, Velocity, Mesh, Health, Selected);
    const some = world.spawn(Position({ y: 5 }), Velocity, Mesh, Health, Selected({ by: 'ada' }));
    const all = world.spawn(
      Position({ x: 6, y: 7 }),
      Velocity({ x: 8 }),
      Mesh({ name: 'ship' }),
      Health({ value: 9 }),
      Selected({ by: 'bob' })
    );
    const again = world.spawn(Position, Velocity, Mesh, Health, Selected);

    expect(read(bare)).toEqual(defaults);
    expect(read(some)).toEqual([
      { x: 1, y: 5 },
      { x: 3 },
      { name: 'default' },
      { value: 10 },
      { by: 'ada' },
    ]);
    expect(read(all)).toEqual([
      { x: 6, y: 7 },
      { x: 8 },
      { name: 'ship' },
      { value: 9 },
      { by: 'bob' },
    ]);
    expect(read(again)).toEqual(defaults);
    expect(again.get(Mesh)).not.toBe(bare.get(Mesh));
    expect(members(world.query(Position, Selected))).toEqual(members([bare, some, all, again]));
  });

  it('places all traits when a registered trait is passed through a proxy', () => {
    const Position = trait({ x: 1 });
    const Active = trait();
    const players = world.query(Position, Active);

    const player = world.spawn(new Proxy(Position, {}), Active);

    expect(players.toArray()).toEqual([player]);
    expect(player.get(Position)).toEqual({ x: 1 });
  });

  it('reads each spawn value once in input order when the list of traits changes', () => {
    const reads: string[] = [];
    const Position = trait({ x: 0 });
    const Speed = trait({ value: () => reads.push('speed') });
    const Active = trait();
    const position = Position();
    Object.defineProperty(position, 1, {
      get: () => ({ x: reads.push('position') }),
    });

    world.spawn(Position, Active);
    const first = world.spawn(position, Speed);
    const second = world.spawn(Speed, position);

    expect(reads).toEqual(['position', 'speed', 'speed', 'position']);
    expect(first.get(Position)).toEqual({ x: 1 });
    expect(second.get(Position)).toEqual({ x: 4 });
  });

  it('moves the last record into a vacated row after typed columns grow', () => {
    const Position = trait({ xy: f32([0, 0]) });
    const Active = trait();
    const spawn = (x: number) => world.spawn(Position({ xy: [x, -x] }), Active);
    const first = spawn(1);
    const second = spawn(2);
    first.destroy();
    const capacity = world.query(Position).tables()[0].table.columns.xy.length / 2;
    for (let i = 1; i < capacity; i++) spawn(i);
    const last = spawn(42);
    second.destroy();
    expect(last.get(Position)).toEqual({ xy: [42, -42] });
  });

  it('keeps the first value when spawn names a trait twice', () => {
    const entity = world.spawn(Bar({ value: 1 }), Foo, Bar({ value: 2 }), Foo);
    expect(entity.get(Bar)).toEqual({ value: 1 });
    expect(entity.has(Foo)).toBe(true);
    expect(world.query(Bar, Foo)).toHaveLength(1);
  });

  it.each(['table', 'sparse'] as const)(
    'rolls back a spawn with a %s trait when a later value throws',
    (storage) => {
      const Position = trait({ x: 0 });
      const Selected = trait({ by: 'nobody' }).setStorage(storage);
      const Health = trait({ value: 10 });
      const failing = {
        get value(): number {
          throw new Error('no value');
        },
      };
      const added: unknown[] = [];
      world.onAdd(Selected, (entity) => added.push(entity.get(Position)));
      world.spawn(Position, Selected, Health);
      const before = world.entities.length;

      expect(() => world.spawn(Position({ x: 5 }), Selected({ by: 'ada' }), Health(failing))).toThrow(
        'no value'
      );
      expect(world.entities).toHaveLength(before);
      expect(world.query(Selected)).toHaveLength(1);

      const next = world.spawn(Position, Selected, Health({ value: 3 }));
      expect([next.get(Position), next.get(Selected), next.get(Health)]).toEqual([
        { x: 0 },
        { by: 'nobody' },
        { value: 3 },
      ]);
      expect(added).toEqual([{ x: 0 }, { x: 0 }]);
    }
  );

  it('should return undefined for missing traits', () => {
    const entity = world.spawn();

    expect(entity.has(Bar)).toBe(false);
    expect(entity.get(Bar)).toEqual(undefined);
    expectTypeOf(entity.get(Bar)).toEqualTypeOf<{ value: number } | undefined>();

    expect(entity.has(Baz)).toBe(false);
    expect(entity.get(Baz)).toBeUndefined();
    expectTypeOf(entity.get(Baz)).toEqualTypeOf<{ value: number } | undefined>();
  });

  it('can get trait state', () => {
    let entity = world.spawn(Bar({ value: 1 }));
    const bar = entity.get(Bar)!;
    expect(bar.value).toBe(1);

    // Changing trait state should not affect the entity.
    bar.value = 2;
    expect(entity.get(Bar)!.value).toBe(1);

    // Check this works with multi-generational entities.
    entity.destroy();

    entity = world.spawn(Bar({ value: 1 }));
    expect(entity.get(Bar)!.value).toBe(1);
  });

  it('can set trait state with a callback', () => {
    const entity = world.spawn(Bar);
    entity.set(Bar, (prev) => ({ value: prev.value + 1 }));
    expect(entity.get(Bar)!.value).toBe(1);
  });

  it('can upsert traits', () => {
    const Position = trait({ x: 0, y: 0 });
    const entity = world.spawn(Position({ x: 1, y: 2 }));

    // Sets the given fields of a trait the entity has.
    entity.upsert(Position, { x: 5 });
    expect(entity.get(Position)).toEqual({ x: 5, y: 2 });

    // Adds a trait the entity lacks with the value.
    entity.upsert(Bar, { value: 3 });
    expect(entity.get(Bar)).toEqual({ value: 3 });
  });

  it('emits add only when upsert adds the trait and change on every write', () => {
    const entity = world.spawn();
    let added = 0;
    let changed = 0;
    entity.onAdd(Bar, () => added++);
    entity.onChange(Bar, () => changed++);

    entity.upsert(Bar, { value: 1 });
    expect(added).toBe(1);
    expect(changed).toBe(1);

    entity.upsert(Bar, { value: 2 });
    expect(added).toBe(1);
    expect(changed).toBe(2);
  });

  it.each(['set', 'add', 'remove', 'changed', 'destroy'] as const)(
    'rejects %s on a recycled entity handle before affecting its replacement',
    (operation) => {
      const stale = world.spawn(Bar);
      stale.destroy();
      const replacement = world.spawn(Bar({ value: 5 }));
      expect(replacement.id()).toBe(stale.id());
      let notifications = 0;
      replacement.onChange(Bar, () => notifications++);

      expect(() => {
        if (operation === 'set') stale.set(Bar, { value: 10 });
        else if (operation === 'add') stale.add(Foo);
        else if (operation === 'remove') stale.remove(Bar);
        else if (operation === 'changed') stale.changed(Bar);
        else stale.destroy();
      }).toThrow(/The entity does not exist/);

      expect(replacement.isAlive()).toBe(true);
      expect(replacement.get(Bar)).toEqual({ value: 5 });
      expect(replacement.has(Foo)).toBe(false);
      expect(notifications).toBe(0);
    }
  );

  it('can check if an entity is alive', () => {
    let entity = world.spawn();
    expect(entity.isAlive()).toBe(true);
    const initialGeneration = entity.generation();
    const eid = entity.id();

    entity.destroy();
    expect(entity.isAlive()).toBe(false);

    // Should be resilient to changes in generation with the same entity ID.
    entity = world.spawn(Bar);
    expect(entity.isAlive()).toBe(true);
    expect(entity.id()).toBe(eid);
    expect(entity.generation()).toBe((initialGeneration + 1) & 255);

    entity.destroy();
    expect(entity.isAlive()).toBe(false);
  });

  it('can check if entity exists in world', () => {
    const entity = world.spawn();
    expect(world.has(entity)).toBe(true);

    entity.destroy();
    expect(world.has(entity)).toBe(false);

    // Should work with world entities as well
    const worldEntity = world[$internal].worldEntity!;
    expect(world.has(worldEntity)).toBe(true);
  });

  it('finds the values of entities while worlds grow and are destroyed', () => {
    const other = createWorld();
    const entities = Array.from({ length: 3000 }, (_, i) => world.spawn(Bar({ value: i })));
    const others = Array.from({ length: 3000 }, (_, i) => other.spawn(Bar({ value: -i }), Foo));
    // The sort reads one entity after another, and another world grows in between.
    const seen: number[] = [];
    const sorted = world.query(Bar).sortBy(Bar, ({ value }) => {
      if (value === 1500) for (let i = 0; i < 9000; i++) other.spawn(Bar);
      return -value;
    });
    for (const entity of sorted) seen.push(entity.get(Bar)!.value);
    expect(seen).toEqual(entities.map((_, i) => 2999 - i));
    expect(others.every((entity, i) => entity.get(Bar)!.value === -i && entity.has(Foo))).toBe(true);

    other.destroy();
    const next = createWorld();
    const fresh = Array.from({ length: 3000 }, () => next.spawn());
    expect(fresh.some((entity) => entity.has(Bar) || entity.has(Foo))).toBe(false);
    expect(entities.every((entity, i) => entity.get(Bar)!.value === i)).toBe(true);
    next.destroy();
  });
});
