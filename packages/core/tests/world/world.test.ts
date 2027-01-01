import { describe, expect, it, vi } from 'vitest';
import { createWorld, relation, trait, type Entity } from '../../src';

describe('World', () => {
  it('should create a world with its world entity', () => {
    const world = createWorld();

    expect(world.entities.length).toBe(1);
  });

  it('starts with the traits it is created with, until a reset', () => {
    const Time = trait({ delta: 0 });
    const IsPaused = trait();
    const world = createWorld(Time({ delta: 16 }), IsPaused);

    expect(world.get(Time)).toEqual({ delta: 16 });
    expect(world.has(IsPaused)).toBe(true);

    world.reset();
    expect(world.has(Time)).toBe(false);
  });

  it.each(['reset', 'destroy'] as const)(
    'leaves an old query empty after %s even when new entities match it',
    (operation) => {
      const Position = trait({ x: 0 });
      const world = createWorld();
      world.spawn(Position);
      const query = world.query(Position);
      query.each((p) => p.x++);
      world[operation]();

      const next = operation === 'reset' ? world : createWorld();
      next.spawn(Position);
      const visit = vi.fn();
      query.each(visit);
      expect(visit).not.toHaveBeenCalled();
      next.destroy();
    }
  );

  it('is final once destroyed', () => {
    const Time = trait({ delta: 0 });
    const world = createWorld();
    world.add(Time);
    world.destroy();
    world.destroy();

    expect(world.entities.length).toBe(0);
    expect(world.has(Time)).toBe(false);
    expect(world.get(Time)).toBeUndefined();
    expect(() => world.spawn()).toThrow(/destroyed/);
    expect(() => world.add(Time)).toThrow(/destroyed/);
    expect(() => world.reset()).toThrow(/destroyed/);
  });

  it('keeps trait membership independent across worlds', () => {
    const Selected = trait();
    const first = createWorld();
    const second = createWorld();
    const firstEntity = first.spawn(Selected);
    const secondEntity = second.spawn();

    expect(secondEntity.has(Selected)).toBe(false);
    secondEntity.add(Selected);
    firstEntity.remove(Selected);
    expect(firstEntity.has(Selected)).toBe(false);
    first.destroy();

    expect(secondEntity.has(Selected)).toBe(true);
    expect(second.query(Selected).toArray()).toEqual([secondEntity]);
    second.destroy();
  });

  it('leaves live entities alone when cleaning up a destroyed world', () => {
    const Tag = trait();
    const world = createWorld();
    const stale = world.spawn(Tag);
    const staleMatches = world.query(Tag);
    expect(staleMatches.toArray()).toEqual([stale]);
    world.destroy();
    expect(staleMatches).toHaveLength(0);

    const other = createWorld();
    const replacement = other.spawn(Tag);
    const matches = other.query(Tag);

    expect(world.query(Tag)).toHaveLength(0);
    world.remove(stale, Tag);

    expect(replacement.has(Tag)).toBe(true);
    expect(matches.toArray()).toEqual([replacement]);
    other.destroy();
  });

  it('finds nothing left to destroy or remove on an entity once destroyed', () => {
    const Tag = trait();
    const Link = relation();
    const world = createWorld();
    const target = world.spawn();
    const entity = world.spawn(Tag, Link(target));
    world.destroy();

    expect(() => world.destroy(entity)).not.toThrow();
    expect(() => world.remove(entity, Tag, Link(target), Link('*'))).not.toThrow();
    expect(() => world.add(entity, Tag)).toThrow(/does not exist/);
    expect(() => entity.destroy()).not.toThrow();
    expect(() => entity.remove(Tag, Link(target))).not.toThrow();
    expect(() => entity.add(Tag)).toThrow(/does not exist/);
  });

  it('should reset the world', () => {
    const world = createWorld();
    const Tag = trait();
    world.spawn(Tag);
    world.spawn(Tag);
    const remaining: number[] = [];
    world.onRemove(
      Tag,
      world.whenSettled(() => remaining.push(world.entities.length))
    );
    world.reset();

    // Always has one entity that is the world itself.
    expect(world.entities.length).toBe(1);
    expect(remaining).toEqual([1]);
  });

  it('starts over without hooks after a reset', () => {
    const world = createWorld();
    const Tag = trait();
    const hook = vi.fn();
    world.onEntitySpawn(hook);
    world.onEntityDestroy(hook);
    world.onAdd(Tag, hook);
    world.onRemove(Tag, hook);
    world.onEnter([Tag], hook);
    world.onExit([Tag], hook);
    world.reset();

    world.spawn(Tag).destroy();
    expect(hook).not.toHaveBeenCalled();
  });

  it.each(['reset', 'destroy'] as const)('%s invalidates live and destroyed handles', (operation) => {
    const Value = trait({ value: 0 });
    const world = createWorld();
    const handles = [world.spawn(Value), world.spawn(Value)];
    handles[1].destroy();
    world[operation]();

    // Entities spawned later can take over the ids.
    const next = createWorld();
    const replacements = Array.from({ length: 4 }, () => next.spawn(Value({ value: 9 })));
    for (const stale of handles) {
      expect(stale.isAlive()).toBe(false);
      expect(next.has(stale)).toBe(false);
      expect(() => stale.get(Value)).toThrow();
      expect(() => stale.set(Value, { value: 1 })).toThrow();
    }
    for (const entity of replacements) expect(entity.get(Value)).toEqual({ value: 9 });
    next.destroy();
    world.destroy();
  });

  it('delivers exits subscribed during query registration', () => {
    const Position = trait({ x: 0 });
    const world = createWorld();
    const exits: Entity[] = [];
    world.onTraitRegister((registered) => {
      if (registered === Position) world.onExit([Position], (entity) => exits.push(entity));
    });
    const positions = world.query(Position);
    const entity = world.spawn(Position);
    world.onEntityDestroy(() => world.spawn(Position));
    world.destroy();
    expect(exits).toEqual([entity]);
    expect(positions).toHaveLength(0);
  });

  it.each(['reset', 'destroy'] as const)(
    '%s should remove entities with auto-destroy relations',
    (operation) => {
      const Node = trait();
      const ChildOf = relation({ autoDestroy: 'orphan', exclusive: true });

      const world = createWorld();

      // Create a parent node and two child nodes.
      const parentNode = world.spawn(Node);
      world.spawn(Node, ChildOf(parentNode));
      world.spawn(Node, ChildOf(parentNode));

      // Expect this to not throw, since the ChildOf relation will automatically
      // remove the child nodes when the parent node is destroyed first.
      expect(() => world[operation]()).not.toThrow();

      // A reset world always has one entity that is the world itself.
      if (operation === 'reset') expect(world.entities.length).toBe(1);
    }
  );

  it.each(['reset', 'destroy'] as const)(
    'lets a hook read world traits while %s destroys the entities',
    (operation) => {
      const Mesh = trait({ id: 0 });
      const LostMeshes = trait(() => [] as number[]);
      const world = createWorld();
      world.add(LostMeshes);
      const counts: number[] = [];
      world.onRemove(Mesh, (entity) => {
        const lost = world.get(LostMeshes)!;
        lost.push(entity.get(Mesh)!.id);
        counts.push(lost.length);
      });
      world.spawn(Mesh({ id: 1 }));
      world.spawn(Mesh({ id: 2 }));

      world[operation]();

      expect(counts).toEqual([1, 2]);
    }
  );

  it('should add, get, set and remove singletons', () => {
    const Test = trait({ last: 0, delta: 0 });

    const world = createWorld();
    world.add(Test);
    expect(world.has(Test)).toBe(true);

    const { last: then, delta } = world.get(Test)!;
    expect(then).toBe(0);
    expect(delta).toBe(0);

    const Time = trait({ last: 0, delta: 0 });

    world.add(Time);
    expect(world.has(Time)).toBe(true);
    expect(world.has(Test)).toBe(true);

    // Does not show up in a query.
    const query = world.query(Time);
    expect(query.length).toBe(0);

    world.set(Time, { last: 1, delta: 1 });

    expect(world.get(Time)!.last).toBe(1);
    expect(world.get(Time)!.delta).toBe(1);

    // Use callbacks to set.
    world.set(Time, (prev) => {
      return { last: prev.last + 1, delta: prev.delta + 1 };
    });

    expect(world.get(Time)!.last).toBe(2);
    expect(world.get(Time)!.delta).toBe(2);

    world.remove(Time);
    expect(world.has(Time)).toBe(false);
  });

  it('should upsert singletons', () => {
    const Test = trait({ last: 0, delta: 0 });
    const world = createWorld();

    world.upsert(Test, { last: 1 });
    expect(world.get(Test)).toEqual({ last: 1, delta: 0 });

    world.upsert(Test, { delta: 2 });
    expect(world.get(Test)).toEqual({ last: 1, delta: 2 });
  });
});
