import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  createChanged,
  createQuery,
  createWorld,
  IsExcluded,
  Not,
  Or,
  relation,
  trait,
  type Entity,
} from '../../src';
import { hasNativeGc, waitForFinalization } from '../utils/gc';

const Position = trait({ x: 0, y: 0 });
const Name = trait({ name: 'name' });
const IsActive = trait();
const IsPlayer = trait();
const Foo = trait();
const Bar = trait();
const ChildOf = relation();

describe('Query', () => {
  const world = createWorld();

  beforeEach(() => {
    world.reset();
  });

  it('keeps recycled handles and borrowed records aligned through a nested dense walk', () => {
    const local = createWorld();
    const members = Array.from({ length: 160 }, (_, i) => local.spawn(Position({ x: i })));
    members[79].destroy();
    const replacement = local.spawn(Position({ x: 79 }));
    const view = local.query(Position);
    const expected = new Set(view.toArray());
    const changed: Entity[] = [];
    const indices: number[] = [];
    function observe(entity: Entity) {
      changed.push(entity);
    }
    function read(p: { x: number }, entity: Entity) {
      expect(expected.has(entity)).toBe(true);
      expect(p.x).toBe(entity.get(Position)!.x);
    }
    function update(p: { x: number }, entity: Entity, i: number) {
      read(p, entity);
      indices.push(i);
      if (entity === replacement) view.each(read);
      p.x++;
    }
    view.each(read);
    local.onChange(Position, observe);
    view.each(update);
    expect(indices).toEqual(Array.from({ length: 160 }, (_, i) => i));
    expect(changed.length).toBe(160);
    expect(new Set(changed)).toEqual(expected);
    expect(replacement.get(Position)!.x).toBe(80);
    expect(members[159].get(Position)!.x).toBe(160);
    local.destroy();
  });

  it.skipIf(!hasNativeGc()).each(['first', 'last'] as const)(
    'releases a dynamic trait in the %s query position after resetting the world',
    async (position) => {
      await expect(
        waitForFinalization((registry) => {
          const Dynamic = trait({ value: 0 });
          world.spawn(Position, Dynamic);
          const query =
            position === 'first' ? world.query(Dynamic, Position) : world.query(Position, Dynamic);
          query.each(() => {});
          registry.register(Dynamic, 'trait');
          world.reset();
        })
      ).resolves.toBe(true);
    },
    20_000
  );

  it('keeps overlapping queries current as new trait and target filters are registered', () => {
    const visible = world.query(IsActive);
    const moving = world.query(IsActive, Position);
    const players = world.query(IsActive, Or(IsPlayer, Name));
    const unnamed = world.query(IsActive, Not(Name));
    const parent = world.spawn(IsPlayer);
    const otherParent = world.spawn();
    const first = world.spawn(Position, ChildOf(parent));
    const second = world.spawn(Position, ChildOf(otherParent));

    first.add(IsActive);
    second.add(IsActive);
    expect(visible.toArray()).toEqual([first, second]);
    expect(moving.toArray()).toEqual([first, second]);
    expect(unnamed.toArray()).toEqual([first, second]);
    expect(players.toArray()).toEqual([]);

    const children = world.query(IsActive, ChildOf(IsPlayer));
    first.remove(IsActive);
    second.remove(IsActive);
    second.add(IsActive);
    first.add(IsActive);
    expect(children.toArray()).toEqual([first]);
    expect(moving.toArray()).toEqual([second, first]);

    second.add(Name);
    expect(unnamed.toArray()).toEqual([first]);
    expect(players.toArray()).toEqual([second]);
  });

  it('should query entities that match the parameters', () => {
    const entityA = world.spawn();
    const entityB = world.spawn();
    const entityC = world.spawn();

    entityA.add(Position, Name, IsActive);
    entityB.add(Position, Name);
    entityC.add(Position);

    let entities: any = world.query(Position, Name, IsActive);
    expect(entities.toArray()).toEqual([entityA]);

    entities = world.query(Position, Name);
    expect(new Set(entities)).toEqual(new Set([entityA, entityB]));

    entities = world.query(Position);
    expect(new Set(entities)).toEqual(new Set([entityA, entityB, entityC]));

    entityA.remove(IsActive);
    entities = world.query(Position, Name, IsActive);
    expect(entities.length).toBe(0);
  });

  it('can cache and use the query key', () => {
    const key = createQuery(Position, Name, IsActive);

    const entityA = world.spawn();
    const entityB = world.spawn();

    entityA.add(Position, Name, IsActive);
    entityB.add(Position, Name);

    const entities = world.query(key);

    expect(entities).toContain(entityA);

    // Check that a query result is returned.
    expect(entities).toHaveProperty('each');

    // Test caching before a world is created.
    const world2 = createWorld();
    const entityC = world2.spawn(Position, Name, IsActive);
    const query2 = world2.query(key);

    expect(query2).toContain(entityC);
  });

  it('should exclude entities with IsExcluded', () => {
    world.spawn(Position, IsExcluded);
    const entities = world.query(Position);
    expect(entities.length).toBe(0);
  });

  it('keeps caller-owned tuple replacements separate during each', () => {
    const Transform = trait({ position: [0, 0, 0], mass: 1 });
    const first = world.spawn(Transform({ position: [1, 2, 3], mass: 1 }));
    const second = world.spawn(Transform({ position: [4, 5, 6], mass: 2 }));
    const replacement: [number, number, number] = [7, 8, 9];
    const seen: number[][] = [];
    const query = world.query(Transform);

    for (let pass = 0; pass < 2; pass++) {
      query.each((transform) => {
        seen.push([...transform.position]);
        transform.position = replacement;
        transform.mass = 10;
      });
      expect(replacement).toEqual([7, 8, 9]);
    }

    expect(seen).toEqual([[1, 2, 3], [4, 5, 6], replacement, replacement]);
    expect(first.get(Transform)).toEqual({ position: replacement, mass: 10 });
    expect(second.get(Transform)).toEqual({ position: replacement, mass: 10 });
  });

  it('each reads and writes fields whatever they are named', () => {
    const Flags = trait({ o: 5, changed: 7, seek: [1, 2] });
    world.spawn();
    const entity = world.spawn(Flags);

    world.query(Flags).each((flags) => {
      expect([flags.o, flags.changed, flags.seek]).toEqual([5, 7, [1, 2]]);
      flags.o = 6;
      flags.changed = 8;
      flags.seek[1] = 3;
    });

    expect(entity.get(Flags)).toEqual({ o: 6, changed: 8, seek: [1, 3] });
  });

  it.each([false, true])('enumerates the schema fields of each row (tracked: %s)', (tracked) => {
    const Transform = trait({ xy: [0, 0], mass: 0 });
    world.spawn(Position({ x: 1 }), Transform({ xy: [1, 2], mass: 3 }));
    world.spawn(Position({ x: 4 }), Transform({ xy: [4, 5], mass: 6 }));
    if (tracked) world.onChange(Transform, () => {});

    world.query(Position, Transform).each((position, transform, entity) => {
      expect(Object.keys(position)).toEqual(['x', 'y']);
      expect(Object.keys(transform)).toEqual(['xy', 'mass']);
      expect({ ...position }).toEqual(entity.get(Position));
      expect({ ...transform }).toEqual(entity.get(Transform));
    });
  });

  it('keeps outer callback data intact during nested each iteration', () => {
    const first = world.spawn(Position({ x: 1 }));
    const second = world.spawn(Position({ x: 2 }));
    const query = world.query(Position);

    for (let pass = 0; pass < 2; pass++) {
      query.each((position) => {
        const x = position.x;
        query.each(() => {});
        expect(position.x).toBe(x);
        position.x++;
      });
    }

    expect(first.get(Position)!.x).toBe(3);
    expect(second.get(Position)!.x).toBe(4);
  });

  it('can iterate again after a callback throws', () => {
    const entity = world.spawn(Position({ x: 1 }));
    const query = world.query(Position);
    expect(() =>
      query.each((position) => {
        position.x = 100;
        throw new Error('stop');
      })
    ).toThrow('stop');

    // Cursor writes land as they happen, so the write before the throw is kept.
    query.each((position) => position.x++);
    expect(entity.get(Position)).toEqual({ x: 101, y: 0 });
  });

  it('ends every walk a throw passes through', () => {
    const entity = world.spawn(Position, Name);
    world.onChange(Position, () => {});
    const stop = new Error('stop');

    expect(() =>
      world.query(Name).each(() => {
        world.query(Position).each((position, walked) => {
          // Deferred by the walk, so it only applies once the walk has ended.
          walked.add(IsPlayer);
          position.x = 5;
          throw stop;
        });
      })
    ).toThrow(stop);

    expect(entity.has(IsPlayer)).toBe(true);
    // Outside a walk a change applies at once.
    entity.remove(IsPlayer);
    expect(entity.has(IsPlayer)).toBe(false);
    expect(world.query(Position).length).toBe(1);
  });

  it('each visits entities of a tag-only query', () => {
    const first = world.spawn(IsPlayer);
    const second = world.spawn(IsPlayer);
    const visited: Entity[] = [];

    world.query(IsPlayer).each((entity) => visited.push(entity));

    expect(visited).toEqual([first, second]);
  });

  it('should implement Or', () => {
    const entityA = world.spawn(Position);
    const entityB = world.spawn(Foo);
    const entityC = world.spawn(Bar);

    const entities = world.query(Or(Position, Foo));

    expect(entities).toContain(entityA);
    expect(entities).toContain(entityB);
    expect(entities).not.toContain(entityC);
  });

  it('can filter relation targets with query parameters', () => {
    const parentA = world.spawn(IsPlayer, IsActive);
    const parentB = world.spawn(IsPlayer);
    const parentC = world.spawn(IsActive);

    const childA = world.spawn(ChildOf(parentA));
    const childB = world.spawn(ChildOf(parentB));
    const childC = world.spawn(ChildOf(parentC));

    expect(Array.from(world.query(ChildOf(IsPlayer)))).toEqual([childA, childB]);
    expect(world.query(ChildOf(IsPlayer, IsActive))).toContain(childA);
    expect(world.query(ChildOf(IsActive, IsPlayer))).toContain(childA);

    // Works with a cached query
    const playerAndActive = createQuery(IsPlayer, IsActive);
    expect(world.query(ChildOf(playerAndActive))).toContain(childA);
    expect(world.query(ChildOf(IsPlayer))).not.toContain(childC);
  });

  it('keeps queries on one relation distinct by target and by their other parameters', () => {
    const parent = world.spawn(IsPlayer, IsActive);
    const other = world.spawn();
    const positioned = world.spawn(Position, ChildOf(parent));
    const stray = world.spawn(Position, ChildOf(other));
    const named = world.spawn(Name, ChildOf(parent));
    const concrete = createQuery(Position, ChildOf(parent));
    const wildcard = createQuery(Position, ChildOf('*'));
    const filtered = createQuery(Position, ChildOf(createQuery(IsPlayer)));

    expect([...world.query(concrete)]).toEqual([positioned]);
    expect([...world.query(wildcard)]).toEqual([positioned, stray]);
    expect([...world.query(filtered)]).toEqual([positioned]);

    // Parameters listed before a relation filter have to survive into the query hash,
    // otherwise these two queries share a cache entry and the second returns the first's
    // entities.
    expect([...world.query(Position, ChildOf(IsPlayer))]).toEqual([positioned]);
    expect([...world.query(Name, ChildOf(IsPlayer))]).toEqual([named]);

    // The same holds when the filter itself takes several parameters.
    expect([...world.query(Position, ChildOf(IsPlayer, IsActive))]).toEqual([positioned]);
    expect([...world.query(Name, ChildOf(IsPlayer, IsActive))]).toEqual([named]);
  });

  it('updates relation target filters when target query membership changes', () => {
    const onAdd = vi.fn();
    const onRemove = vi.fn();

    const parent = world.spawn();
    const child = world.spawn(ChildOf(parent));

    world.onEnter([ChildOf(IsPlayer)], onAdd);
    world.onExit([ChildOf(IsPlayer)], onRemove);

    expect(world.query(ChildOf(IsPlayer))).toHaveLength(0);

    parent.add(IsPlayer);
    expect(world.query(ChildOf(IsPlayer))).toContain(child);
    expect(onAdd).toHaveBeenCalledTimes(1);
    expect(onAdd).toHaveBeenCalledWith(child);

    parent.remove(IsPlayer);
    expect(world.query(ChildOf(IsPlayer))).toHaveLength(0);
    expect(onRemove).toHaveBeenCalledTimes(1);
    expect(onRemove).toHaveBeenCalledWith(child);
  });

  it('should select traits', () => {
    world.spawn(Position, Name);

    let results = world.query(Position, Name);
    // Default should be the same as the query.
    results.each((position, name) => {
      expect(position.x).toBeDefined();
      expect(name.name).toBeDefined();
    });

    // Select only Name. The selection leaves the result itself bound to every trait.
    const selection = results.select(Name);
    selection.each((name) => {
      expect(name.name).toBeDefined();
    });
    expect(results.select(Name)).toBe(selection);

    results = world.query(Position, Name);
    results.each((position, name) => {
      expect(position.x).toBeDefined();
      expect(name.name).toBeDefined();
    });
  });

  it('each tracks mixed atomic traits when subscriptions change between calls', () => {
    const Position = trait(() => ({ x: 0 }));
    const Velocity = trait(() => ({ x: 0 }));
    const positionChanged = vi.fn();
    const velocityChanged = vi.fn();
    const entity = world.spawn(Position, Velocity);
    world.onChange(Position, positionChanged);
    const query = world.query(Velocity, Position);

    query.each((velocity, position) => {
      velocity.x++;
      position.x++;
    });

    expect(entity.get(Position)).toEqual({ x: 1 });
    expect(entity.get(Velocity)).toEqual({ x: 1 });
    expect(positionChanged).toHaveBeenCalledExactlyOnceWith(entity);

    world.onChange(Velocity, velocityChanged);
    query.each((velocity, position) => {
      velocity.x++;
      position.x++;
    });

    expect(entity.get(Position)).toEqual({ x: 2 });
    expect(entity.get(Velocity)).toEqual({ x: 2 });
    expect(positionChanged).toHaveBeenCalledTimes(2);
    expect(velocityChanged).toHaveBeenCalledExactlyOnceWith(entity);

    query.each(() => {});
    expect(positionChanged).toHaveBeenCalledTimes(2);
    expect(velocityChanged).toHaveBeenCalledTimes(1);
  });

  it('each detects changes for observers added after an untracked walk', () => {
    const Changed = createChanged();
    const entity = world.spawn(Position);
    const query = world.query(Position);
    const move = () => query.each((position) => position.x++);
    move();

    const worldChanged = vi.fn();
    const unsubscribe = world.onChange(Position, worldChanged);
    move();
    expect(worldChanged).toHaveBeenCalledExactlyOnceWith(entity);
    unsubscribe();
    move();

    const entityChanged = vi.fn();
    entity.onChange(Position, entityChanged);
    move();
    expect(entityChanged).toHaveBeenCalledExactlyOnceWith(entity);
    expect(worldChanged).toHaveBeenCalledTimes(1);

    const other = world.spawn(Name);
    const names = world.query(Name);
    const rename = () => names.each((name) => (name.name = `${name.name}!`));
    rename();
    // Registering reports the current members once.
    world.query(Changed(Name));
    expect(world.query(Changed(Name)).length).toBe(0);
    rename();
    expect(world.query(Changed(Name)).toArray()).toEqual([other]);
  });

  it('each passes each trait as an argument followed by the entity and index', () => {
    const Tags = trait(() => ({ list: [] as string[] }));
    const first = world.spawn(Position({ x: 1 }), Tags);
    const second = world.spawn(Position({ x: 2 }), Tags);
    const changed = vi.fn();
    world.onChange(Position, changed);

    world.query(Position, Tags).each((position, tags, entity, index) => {
      position.x += 10;
      tags.list.push(String(index));
      expect(entity).toBe(index === 0 ? first : second);
    });

    expect(first.get(Position)!.x).toBe(11);
    expect(second.get(Tags)!.list).toEqual(['1']);
    expect(changed).toHaveBeenCalledTimes(2);
  });

  it('should get all queryable entities from an emtpy query', () => {
    let entities = world.query();
    expect(entities.length).toBe(0);

    world.spawn(Position);
    world.spawn(Name);
    world.spawn(IsExcluded);

    entities = world.query();
    expect(entities.length).toBe(2);

    for (const entity of entities) entity.destroy();

    entities = world.query();
    expect(entities.length).toBe(0);
  });

  it('cached query should return values after reset', () => {
    const movementQuery = createQuery(Foo);

    const spawnEntities = () => {
      for (let i = 0; i < 100; i++) {
        world.spawn(Foo);
      }
    };

    spawnEntities();
    const countBefore = world.query(movementQuery).length;

    world.reset();
    spawnEntities();

    expect(world.query(movementQuery).length).toBe(countBefore);
  });

  it('passes traits in the order each inline query lists them', () => {
    world.spawn(Position({ x: 1, y: 2 }), Name({ name: 'first' }));

    // The second pass resolves both orders from parameters seen before.
    for (let pass = 0; pass < 2; pass++) {
      world.query(Position, Name, Not(Foo)).each((position, name) => {
        expect(position).toMatchObject({ x: 1, y: 2 });
        expect(name).toMatchObject({ name: 'first' });
      });
      world.query(Name, Position, Not(Foo)).each((name, position) => {
        expect(name).toMatchObject({ name: 'first' });
        expect(position).toMatchObject({ x: 1, y: 2 });
      });
    }
  });

  it('resolves a repeated inline query that names a target entity', () => {
    const parent = world.spawn();
    const other = world.spawn();
    const child = world.spawn(Position, ChildOf(parent));
    const otherChild = world.spawn(Position, ChildOf(other));

    // Each call builds a new pair, and the later ones find the query of the first.
    const result = world.query(Position, ChildOf(parent));
    expect(world.query(Position, ChildOf(parent))).toBe(result);
    expect(result.toArray()).toEqual([child]);
    expect(world.query(Position, ChildOf(other)).toArray()).toEqual([otherChild]);

    // A destroyed parent takes its query with it, and the other parent keeps its own.
    parent.destroy();
    const late = world.spawn(Position, ChildOf(other));
    expect(world.query(Position, ChildOf(other)).toArray()).toEqual([otherChild, late]);
  });

  it('returns the same view each run and reflects membership changes', () => {
    const first = world.spawn(Position);
    const result = world.query(Position);
    expect(world.query(Position)).toBe(result);

    const second = world.spawn(Position);
    expect([...result]).toEqual([first, second]);

    // Removals commit on the next run.
    first.remove(Position);
    world.query(Position);
    expect([...result]).toEqual([second]);

    const copy = result.toArray();
    expect(copy).not.toBe(result);
    expect(copy).toEqual([second]);
  });

  it('exposes only current members after removals, additions, and emptying a query', () => {
    const first = world.spawn(Position);
    const second = world.spawn(Position);
    const third = world.spawn(Position);
    const query = world.query(Position);
    expect(query.entities).toEqual([first, second, third]);

    second.remove(Position);
    expect(query.entities).toEqual([first, third]);

    second.add(Position);
    expect(query.entities).toEqual([first, third, second]);

    first.remove(Position);
    second.remove(Position);
    third.remove(Position);
    expect(query.entities).toEqual([]);

    third.add(Position);
    expect(query.entities).toEqual([third]);
  });

  it('reads indexed entities with array at semantics and respects the live length', () => {
    const first = world.spawn(Position);
    const second = world.spawn(Position);
    const result = world.query(Position);
    const expected = [first, second];

    for (const index of [0, 1, -1, 2]) {
      expect(result.at(index)).toBe(expected.at(index));
    }

    second.destroy();
    world.query(Position);
    expect(result.at(-1)).toBe(first);
    expect(result.at(1)).toBeUndefined();
  });

  it.each([false, true])(
    'defers a destroy made during each until the walk ends (tracked: %s)',
    (tracked) => {
      const first = world.spawn(Position({ x: 1 }));
      const second = world.spawn(Position({ x: 2 }));
      const visited: Entity[] = [];
      let inner: Entity[] = [];
      let replacement!: Entity;
      const changed = vi.fn();
      if (tracked) world.onChange(Position, changed);

      world.query(Position).each((position, entity, index) => {
        visited.push(entity);
        position.x += 10;
        if (index !== 0) return;
        second.destroy();
        replacement = world.spawn(Position({ x: 7 }));
        inner = [...world.query(Position)];
      });

      // The starting membership is walked once with every row intact. The destroy applies when
      // the walk ends and the spawned replacement joins the next run.
      expect(visited).toEqual([first, second]);
      expect(inner).toEqual([first, second, replacement]);
      expect(first.get(Position)?.x).toBe(11);
      expect(second.isAlive()).toBe(false);
      expect(replacement.get(Position)?.x).toBe(7);
      expect([...world.query(Position)]).toEqual([first, replacement]);
      if (tracked) expect(changed.mock.calls).toEqual([[replacement], [first], [second]]);
    }
  );

  it('applies a destroy made inside a for of loop that breaks', () => {
    const first = world.spawn(Position);
    const second = world.spawn(Position);

    for (const entity of world.query(Position)) {
      entity.destroy();
      break;
    }

    expect(first.isAlive()).toBe(false);
    expect([...world.query(Position)]).toEqual([second]);
  });

  it('walks a selection the same after a sorted view of the query walked it first', () => {
    const entities = Array.from({ length: 6 }, (_, x) =>
      x % 2
        ? world.spawn(Position, Name({ name: `${x}` }))
        : world.spawn(Position, Name({ name: `${x}` }), IsActive)
    );
    world
      .query(Position)
      .sort((a, b) => a - b)
      .select(Name)
      .each(() => {});
    const seen = new Map<Entity, string>();
    const indices: number[] = [];
    world
      .query(Position)
      .select(Name)
      .each((name, entity, index) => {
        seen.set(entity, name.name);
        indices.push(index);
      });
    expect(seen).toEqual(new Map(entities.map((entity, x) => [entity, `${x}`])));
    expect(indices).toEqual([0, 1, 2, 3, 4, 5]);
  });

  it('walks each entity with its own record when a few among them are outside the query', () => {
    const local = createWorld();
    const members = Array.from({ length: 300 }, (_, x) => local.spawn(Position({ x }), IsActive));
    const expected = new Map(members.map((entity, x) => [entity, x]));
    for (const index of [0, 7, 150, 151, 299]) {
      members[index].remove(Position);
      expected.delete(members[index]);
    }
    for (const index of [40, 200]) {
      members[index].destroy();
      expected.delete(members[index]);
      expected.set(local.spawn(Position({ x: 1000 + index })), 1000 + index);
    }
    const seen = new Map<Entity, number>();
    const indices: number[] = [];
    local.query(Position).each((position, entity, index) => {
      seen.set(entity, position.x);
      indices.push(index);
    });
    expect(seen).toEqual(expected);
    expect(indices).toEqual(Array.from({ length: expected.size }, (_, index) => index));
    expect(local.query(IsActive).length).toBe(298);
    local.destroy();
  });

  it('matches an entity whose add ran a query for the first time from a value factory', () => {
    const local = createWorld();
    let count = () => 0;
    const Made = trait({ value: () => count() });
    count = () => local.query(Made, Foo).length;
    const entity = local.spawn(Foo, Bar);
    entity.add(Made);
    const other = local.spawn(Foo);
    other.add(Made, IsActive);
    expect(new Set(local.query(Made, Foo))).toEqual(new Set([entity, other]));
    expect(local.query(Foo, Not(Made)).length).toBe(0);
    entity.remove(Made);
    expect(local.query(Made).toArray()).toEqual([other]);
    local.destroy();
  });

  it('keeps a walk whole when its callback runs another query for the first time', () => {
    const local = createWorld();
    const members = Array.from({ length: 50 }, (_, x) =>
      x % 3 ? local.spawn(Position({ x }), Foo) : local.spawn(Position({ x }))
    );
    const seen: Entity[] = [];
    let tagged = -1;
    local.query(Position).each((_position, entity) => {
      if (seen.push(entity) === 20) tagged = local.query(Foo).length;
    });
    expect(new Set(seen)).toEqual(new Set(members));
    expect(seen.length).toBe(50);
    expect(tagged).toBe(33);
    expect(local.query(Position, Not(Foo)).length).toBe(17);
    local.destroy();
  });
});
