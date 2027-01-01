import { beforeEach, describe, expect, expectTypeOf, it } from 'vitest';
import { createWorld, trait, unpackEntity } from '../../src';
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
    const entities = [world.spawn(), world.spawn(), world.spawn()];
    expect(new Set(entities).size).toBe(3);
    expect(world.entities).toHaveLength(4);

    for (const entity of entities) entity.destroy();
    expect(world.entities).toHaveLength(1);
  });

  it('removes every trait of an entity that holds many when it is destroyed', () => {
    const traits = Array.from({ length: 40 }, () => trait());
    const removed = new Set<number>();
    traits.forEach((t, i) => world.onRemove(t, () => removed.add(i)));

    const entity = world.spawn(...traits);
    entity.destroy();

    expect(removed.size).toBe(traits.length);
    const recycled = world.spawn();
    for (const t of traits) expect(recycled.has(t)).toBe(false);
  });

  it('unpacks into its id and generation', () => {
    const entity = world.spawn();
    expect(unpackEntity(entity)).toMatchObject({
      entityId: entity.id(),
      generation: entity.generation(),
    });
    // Entities of different worlds have different ids.
    expect(createWorld().spawn().id()).not.toBe(entity.id());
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

  it('keeps the first value when spawn names a trait twice', () => {
    const entity = world.spawn(Bar({ value: 1 }), Foo, Bar({ value: 2 }), Foo);
    expect(entity.get(Bar)).toEqual({ value: 1 });
    expect(entity.has(Foo)).toBe(true);
    expect(world.query(Bar, Foo)).toHaveLength(1);
  });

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
    const entity = world.spawn(Bar({ value: 1 }));
    const bar = entity.get(Bar)!;
    expect(bar.value).toBe(1);

    // Changing trait state should not affect the entity.
    bar.value = 2;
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

  it.each(['get', 'has', 'set', 'add', 'remove', 'markChanged', 'destroy'] as const)(
    'rejects %s on a recycled entity handle before affecting its replacement',
    (operation) => {
      const stale = world.spawn(Bar);
      stale.destroy();
      const replacement = world.spawn(Bar({ value: 5 }));
      expect(replacement.id()).toBe(stale.id());
      let notifications = 0;
      replacement.onChange(Bar, () => notifications++);

      expect(() => {
        if (operation === 'get') stale.get(Bar);
        else if (operation === 'has') stale.has(Bar);
        else if (operation === 'set') stale.set(Bar, { value: 10 });
        else if (operation === 'add') stale.add(Foo);
        else if (operation === 'remove') stale.remove(Bar);
        else if (operation === 'markChanged') stale.markChanged(Bar);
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
    const stale = entity;

    entity.destroy();
    expect(entity.isAlive()).toBe(false);

    // Should be resilient to changes in generation with the same entity ID.
    entity = world.spawn(Bar);
    expect(entity.isAlive()).toBe(true);
    expect(entity.id()).toBe(stale.id());
    expect(stale.isAlive()).toBe(false);

    entity.destroy();
    expect(entity.isAlive()).toBe(false);
  });

  it('can check if entity exists in world', () => {
    const entity = world.spawn();
    expect(world.has(entity)).toBe(true);

    entity.destroy();
    expect(world.has(entity)).toBe(false);

    // Should work with world entities as well
    expect(world.has(world.entities[0])).toBe(true);
  });
});
