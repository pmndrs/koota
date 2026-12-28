import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  createChanged,
  createQuery,
  createWorld,
  Index,
  IsExcluded,
  Not,
  Or,
  relation,
  Self,
  trait,
  type Entity,
  type QueryParameter,
} from '../../src';
import { hasNativeGc, waitForFinalization } from '../utils/gc';
import { members } from '../utils/members';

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
    expect(members(visible)).toEqual(members([first, second]));
    expect(members(moving)).toEqual(members([first, second]));
    expect(members(unnamed)).toEqual(members([first, second]));
    expect(players.toArray()).toEqual([]);

    const children = world.query(IsActive, ChildOf(IsPlayer));
    first.remove(IsActive);
    second.remove(IsActive);
    second.add(IsActive);
    first.add(IsActive);
    expect(children.toArray()).toEqual([first]);
    expect(members(moving)).toEqual(members([first, second]));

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
    expect(members(entities)).toEqual(members([entityA, entityB]));

    entities = world.query(Position);
    expect(members(entities)).toEqual(members([entityA, entityB, entityC]));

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

  it('skips excluded entities in each until they rejoin the query', () => {
    const hidden = world.spawn(Position, IsExcluded);
    const visible = world.spawn(Position);
    const positions = world.query(Position);
    expect(positions.toArray()).toEqual([visible]);

    positions.each((position) => position.x++);
    expect(hidden.get(Position)!.x).toBe(0);
    expect(visible.get(Position)!.x).toBe(1);

    hidden.remove(IsExcluded);
    expect(members(positions)).toEqual(members([hidden, visible]));
  });

  it('each reads and writes fields whatever they are named', () => {
    const Flags = trait({ o: 5, changed: 7, seek: [1, 2] });
    world.spawn();
    const entity = world.spawn(Flags);

    world.query(Flags).each((flags) => {
      expect([flags.o, flags.changed, flags.seek.read()]).toEqual([5, 7, [1, 2]]);
      flags.o = 6;
      flags.changed = 8;
      flags.seek.$1 = 3;
    });

    expect(entity.get(Flags)).toEqual({ o: 6, changed: 8, seek: [1, 3] });
  });

  it.each([false, true])('enumerates the schema fields of each row (tracked: %s)', (tracked) => {
    const Transform = trait({ xy: [0, 0], mass: 0 });
    world.spawn(Position({ x: 1 }), Transform({ xy: [1, 2], mass: 3 }));
    world.spawn(Position({ x: 4 }), Transform({ xy: [4, 5], mass: 6 }));
    if (tracked) world.onChange(Transform, () => {});

    world.query(Position, Transform, Self).each((position, transform, entity) => {
      expect(Object.keys(position)).toEqual(['x', 'y']);
      expect(Object.keys(transform)).toEqual(['xy', 'mass']);
      expect({ ...position }).toEqual(entity.get(Position));
      expect({ ...transform, xy: transform.xy.read() }).toEqual(entity.get(Transform));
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
        world.query(Position, Self).each((position, walked) => {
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

    world.query(IsPlayer, Self).each((entity) => visited.push(entity));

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

    expect(members(world.query(ChildOf(IsPlayer)))).toEqual(members([childA, childB]));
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
    expect(members(world.query(wildcard))).toEqual(members([positioned, stray]));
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

  it('each reports the rows it wrote to subscribers, to Changed queries and to both', () => {
    const Changed = createChanged();
    const Heard = trait({ n: 0 });
    const Stamped = trait({ n: 0 });
    const Both = trait({ n: 0 });
    const rows = [0, 1, 2, 3].map(() => world.spawn(Heard, Stamped, Both));
    world.query(Changed(Stamped));
    world.query(Changed(Both));
    const heard: Entity[] = [];
    const both: Entity[] = [];
    world.onChange(Heard, (entity) => heard.push(entity));
    world.onChange(Both, (entity) => both.push(entity));

    // Each walk leaves out one row, so a report of every row would show.
    const write = (skip: number) => {
      let row = 0;
      return (value: { n: number }) => {
        if (row++ !== skip) value.n++;
      };
    };
    world.query(Heard).each(write(1));
    world.query(Stamped).each(write(2));
    world.query(Both).each(write(3));
    expect(heard).toEqual([rows[0], rows[2], rows[3]]);
    expect(members(world.query(Changed(Stamped)))).toEqual(members([rows[0], rows[1], rows[3]]));
    expect(both).toEqual([rows[0], rows[1], rows[2]]);
    expect(members(world.query(Changed(Both)))).toEqual(members([rows[0], rows[1], rows[2]]));
  });

  it('each tells nobody of a write to a trait the entity does not hold', () => {
    const heard = vi.fn();
    world.onChange(Position, heard);
    const holder = world.spawn(IsActive, Position);
    world.spawn(IsActive);
    heard.mockClear();

    world
      .query(IsActive)
      .select(Position)
      .each((position) => {
        position.x++;
      });
    expect(heard).toHaveBeenCalledExactlyOnceWith(holder);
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

  it('projects Self only where requested across cached queries and selections', () => {
    const Point = trait({ x: 1 }).setStorage('table');
    const entity = world.spawn(Point);
    const points = world.query(Point);
    const first = world.query(createQuery(Self, Point));
    const last = world.query(createQuery(Point, Self, Index));

    expect(first).toBe(points.select(Self, Point));
    expect(last).toBe(world.query(Point, Self, Index));
    expect(last.select(Point)).toBe(points);
    points.each((...args) => expect(args).toHaveLength(1));
    first.each((self, point) => {
      expect(self).toBe(entity);
      point.x++;
    });
    last.each((point, self, index) => expect([point.x, self, index]).toEqual([2, entity, 0]));
    expect(last.get(entity).x).toBe(2);
    expect(first.get(entity).x).toBe(2);
    const { columns: column, archetype: table } = last.tables()[0];
    expect(column.x[0]).toBe(2);
    expect(table.entities[0]).toBe(entity);

    const visit = vi.fn();
    world.query(Self).each(visit);
    expect(visit).toHaveBeenCalledExactlyOnceWith(entity);
    visit.mockClear();
    points.select().each(visit);
    expect(visit).toHaveBeenCalledExactlyOnceWith();
  });

  it('passes Self in the requested position between trait values', () => {
    const Tags = trait(() => ({ list: [] as string[] }));
    const first = world.spawn(Position({ x: 1 }), Tags);
    const second = world.spawn(Position({ x: 2 }), Tags);
    const changed = vi.fn();
    world.onChange(Position, changed);

    world.query(Position, Self, Tags).each((position, entity, tags) => {
      position.x += 10;
      tags.list.push(entity === first ? 'first' : 'second');
      expect(entity).toBe(position.x === 11 ? first : second);
    });

    expect(first.get(Position)!.x).toBe(11);
    expect(second.get(Tags)!.list).toEqual(['second']);
    expect(changed).toHaveBeenCalledTimes(2);
  });

  it('walks a query whose parameters are listed at runtime', () => {
    const params: QueryParameter[] = [Position, Self];
    const entity = world.spawn(Position({ x: 3 }));
    const seen: unknown[] = [];

    world.query(...params).each((position, walked) => seen.push(position.x, walked));

    expect(seen).toEqual([3, entity]);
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
    expect(members(world.query(Position, ChildOf(other)))).toEqual(members([otherChild, late]));
  });

  it('returns the same view each run and reflects membership changes', () => {
    const first = world.spawn(Position);
    const result = world.query(Position);
    expect(world.query(Position)).toBe(result);

    const second = world.spawn(Position);
    expect(members(result)).toEqual(members([first, second]));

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
    expect(members(query)).toEqual(members([first, second, third]));

    second.remove(Position);
    expect(members(query)).toEqual(members([first, third]));

    second.add(Position);
    expect(members(query)).toEqual(members([first, second, third]));

    first.remove(Position);
    second.remove(Position);
    third.remove(Position);
    expect(query.toArray()).toEqual([]);

    third.add(Position);
    expect(query.toArray()).toEqual([third]);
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

      world.query(Position, Self).each((position, entity) => {
        visited.push(entity);
        position.x += 10;
        if (visited.length !== 1) return;
        second.destroy();
        replacement = world.spawn(Position({ x: 7 }));
        inner = [...world.query(Position)];
      });

      // The starting membership is walked once with every row intact. The destroy applies when
      // the walk ends and the spawned replacement joins the next run.
      expect(members(visited)).toEqual(members([first, second]));
      expect(members(inner)).toEqual(members([first, second]));
      expect(first.get(Position)?.x).toBe(11);
      expect(second.isAlive()).toBe(false);
      expect(replacement.get(Position)?.x).toBe(7);
      expect(members(world.query(Position))).toEqual(members([first, replacement]));
      if (tracked)
        expect(changed.mock.calls).toEqual([...visited.map((entity) => [entity]), [replacement]]);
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

  it('updates each matching entity once after removals, destruction and respawning', () => {
    const moving = world.query(Position, IsActive);
    const stopped = world.spawn(Position({ x: 1 }), IsActive);
    const removed = world.spawn(Position({ x: 2 }), IsActive);
    const survivor = world.spawn(Position({ x: 3 }), IsActive);
    stopped.remove(IsActive);
    removed.destroy();
    const replacement = world.spawn(Position({ x: 4 }), IsActive);
    const changed: Entity[] = [];
    world.onChange(Position, (entity) => changed.push(entity));

    moving.each((position) => position.x++);

    expect(members(changed)).toEqual(members([survivor, replacement]));
    expect([stopped, survivor, replacement].map((entity) => entity.get(Position)!.x)).toEqual([
      1, 4, 5,
    ]);
  });

  it('visits every entity once when it walks thousands of them', () => {
    const Moving = trait({ x: 0 }).setStorage('table');
    const Awake = trait().setStorage('sparse');
    const Drifting = trait({ x: 0 }).setStorage('sparse');
    const Kinds = [trait(), trait()];
    // Two groups that end just past, and well inside, a stretch of 1024
    const entities = Array.from({ length: 3500 }, (_, i) =>
      world.spawn(Moving, Awake, Drifting, Kinds[i < 2049 ? 0 : 1])
    );
    for (const [query, Value, x] of [
      [world.query(Moving, Self, Index), Moving, 1],
      [world.query(Moving, Awake, Self, Index), Moving, 2],
      [world.query(Drifting, Self, Index), Drifting, 1],
    ] as const) {
      const seen: Entity[] = [];
      query.each((value, entity, index) => {
        value.x++;
        expect(index).toBe(seen.length);
        seen.push(entity);
      });
      expect(new Set(seen)).toEqual(new Set(entities));
      expect(seen.length).toBe(entities.length);
      expect(entities.every((entity) => entity.get(Value)!.x === x)).toBe(true);
    }
  });
});
