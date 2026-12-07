import { afterEach, beforeEach, describe, expect, expectTypeOf, it, vi } from 'vitest';
import { createRemoved, createWorld, Global, Not, Or, Read, relation, trait } from '../../src';

describe('Query rows', () => {
  let world: ReturnType<typeof createWorld>;

  beforeEach(() => {
    world = createWorld();
  });

  afterEach(() => {
    world.destroy();
  });

  it('reads and writes matching entities across pages without emitting changes', () => {
    const Position = trait({ x: 0 });
    const Velocity = trait({ x: 2 });
    const entities = Array.from({ length: 2050 }, (_, i) =>
      i % 3 === 0 ? world.spawn(Position({ x: i }), Velocity) : world.spawn()
    ).filter((entity) => entity.has(Position));
    const changed = vi.fn();
    world.onChange(Position, changed);
    const moving = world.query(Position, Velocity);

    // A query is walked through its list at first and by page once its entities have stayed put.
    for (let walk = 1; walk <= 3; walk++) {
      let rows = 0;
      moving.eachRow((position, velocity, row) => {
        position.x[row] += velocity.x[row];
        rows++;
      });
      expect(rows).toBe(entities.length);
      expect(entities.map((entity) => entity.get(Position)!.x)).toEqual(
        entities.map((_, i) => i * 3 + 2 * walk)
      );
    }
    expect(changed).not.toHaveBeenCalled();
  });

  it('follows the entities of a query between walks', () => {
    const Position = trait({ x: 0 });
    const entities = Array.from({ length: 10 }, () => world.spawn(Position));
    const positions = world.query(Position);
    const mark = () => positions.eachRow((position, row) => position.x[row]++);

    mark();
    mark();
    entities[3].remove(Position);
    const late = world.spawn(Position);
    mark();
    mark();

    expect(entities.map((entity) => entity.get(Position)?.x)).toEqual(
      entities.map((_, i) => (i === 3 ? undefined : 4))
    );
    expect(late.get(Position)!.x).toBe(2);
  });

  it('keeps caller and selection order while excluding tags, Not, and relation filters', () => {
    const Position = trait({ x: 1 });
    const Name = trait({ value: 'ball' });
    const Active = trait();
    const Hidden = trait();
    const ChildOf = relation({ store: { weight: 1 } });
    const parent = world.spawn();
    world.spawn(Position, Name, Active, ChildOf(parent));
    world.spawn(Position, Name, Active);

    const query = world.query(Active, Position, Not(Hidden), ChildOf(parent), Name);
    const seen: unknown[] = [];
    query.eachRow((position, name, row) => {
      expectTypeOf(position).toEqualTypeOf<{ x: number[] }>();
      expectTypeOf(name).toEqualTypeOf<{ value: string[] }>();
      seen.push(position.x[row], name.value[row]);
    });
    query.select(Name, Position).eachRow((name, position, row) => {
      seen.push(name.value[row], position.x[row]);
    });

    expect(seen).toEqual([1, 'ball', 'ball', 1]);
  });

  it('writes AoS values directly through the list of records', () => {
    const Ref = trait(() => ({ value: 1 }));
    const entity = world.spawn(Ref);

    world.query(Ref).eachRow((refs, row) => {
      expectTypeOf(refs).toEqualTypeOf<{ value: number }[]>();
      refs[row] = { value: 4 };
    });

    expect(entity.get(Ref)).toEqual({ value: 4 });
  });

  it('holds changes to what entities hold until an eachRow walk ends', () => {
    const Position = trait({ x: 0 });
    const entities = Array.from({ length: 10 }, () => world.spawn(Position));

    let rows = 0;
    world.query(Position).eachRow(() => {
      if (rows++ === 0) {
        entities[5].remove(Position);
        world.spawn(Position);
      }
    });

    expect(rows).toBe(10);
    expect(entities[5].has(Position)).toBe(false);
    expect(world.query(Position).length).toBe(10);
  });

  it('applies held changes when the callback throws', () => {
    const Position = trait({ x: 0 });
    const entity = world.spawn(Position);

    expect(() =>
      world.query(Position).eachRow(() => {
        entity.remove(Position);
        throw new Error('stop');
      })
    ).toThrow('stop');

    expect(entity.has(Position)).toBe(false);
    expect(world.query(Position).length).toBe(0);
  });

  it('refuses a trait the query does not require', () => {
    const Position = trait({ x: 0 });
    const Velocity = trait({ x: 0 });
    const Spin = trait({ rate: 0 });
    world.spawn(Position, Velocity);
    world.spawn(Position, Spin);
    const moving = world.query(Position, Or(Velocity, Spin));

    expect(() => moving.eachRow(() => {})).toThrow(/must require/);

    let rows = 0;
    moving.select(Position).eachRow(() => rows++);
    expect(rows).toBe(2);
  });

  it('refuses the columns of a removed trait', () => {
    const Position = trait({ x: 0 });
    const Removed = createRemoved();
    world.query(Removed(Position));
    world.spawn(Position).remove(Position);

    expect(() => world.query(Removed(Position)).eachRow(() => {})).toThrow(/must require/);
  });

  it('hands eachRow the column of a read trait', () => {
    const Position = trait({ x: 0 });
    const Velocity = trait({ x: 2 });
    const entity = world.spawn(Position({ x: 1 }), Velocity);

    world.query(Position, Read(Velocity)).eachRow((position, velocity, row) => {
      position.x[row] += velocity.x[row];
    });

    expect(entity.get(Position)!.x).toBe(3);
  });

  it('refuses a world trait, which has no column', () => {
    const Position = trait({ x: 0 });
    const Time = trait({ delta: 1 });
    world.add(Time);
    world.spawn(Position);
    const moving = world.query(Position, Global(Time));

    expect(() => moving.eachRow(() => {})).toThrow(/trait of the world/);

    let rows = 0;
    moving.select(Position).eachRow(() => rows++);
    expect(rows).toBe(1);
  });
});

describe('Sorted rows', () => {
  let world: ReturnType<typeof createWorld>;
  const Position = trait({ x: 0 });
  const byX = (position: Readonly<{ x: number }>) => position.x;

  beforeEach(() => {
    world = createWorld();
  });

  afterEach(() => {
    world.destroy();
  });

  it('walks rows in sorted order across pages and writes in place without emitting changes', () => {
    const Rank = trait({ value: 0 });
    const entities = Array.from({ length: 2050 }, (_, i) =>
      world.spawn(Position({ x: 2050 - i }), Rank)
    );
    const changed = vi.fn();
    world.onChange(Rank, changed);
    const sorted = world.query(Position, Rank).sortBy(Position, byX);

    const keys: number[] = [];
    let place = 0;
    sorted.eachRow((position, rank, row) => {
      expectTypeOf(position).toEqualTypeOf<{ x: number[] }>();
      keys.push(position.x[row]);
      rank.value[row] = place++;
    });

    expect(keys).toEqual(keys.toSorted((a, b) => a - b));
    expect(keys).toHaveLength(entities.length);
    expect(entities.map((entity) => entity.get(Rank)!.value)).toEqual(
      entities.map((_, i) => entities.length - 1 - i)
    );
    expect(changed).not.toHaveBeenCalled();
  });

  it('refreshes the order after a walk writes the key', () => {
    const entities = [3, 1, 2].map((x) => world.spawn(Position({ x })));
    const sorted = world.query(Position).sortBy(Position, byX);
    expect(sorted.entities).toEqual([entities[1], entities[2], entities[0]]);

    sorted.eachRow((position, row) => {
      position.x[row] = -position.x[row];
    });

    expect(sorted.entities).toEqual([entities[0], entities[2], entities[1]]);
  });

  it('keeps its order and holds changes to what entities hold until the walk ends', () => {
    const entities = Array.from({ length: 10 }, (_, i) => world.spawn(Position({ x: i })));
    const sorted = world.query(Position).sortBy(Position, byX);

    const keys: number[] = [];
    sorted.eachRow((position, row) => {
      if (keys.length === 0) {
        entities[5].remove(Position);
        world.spawn(Position({ x: -1 }));
      }
      keys.push(position.x[row]);
    });

    expect(keys).toEqual([0, 1, 2, 3, 4, 5, 6, 7, 8, 9]);
    expect(sorted.entities.map((entity) => entity.get(Position)!.x)).toEqual([
      -1, 0, 1, 2, 3, 4, 6, 7, 8, 9,
    ]);
  });

  it('refuses a trait the query does not require', () => {
    const Velocity = trait({ x: 0 });
    const Spin = trait({ rate: 0 });
    world.spawn(Position({ x: 2 }), Velocity);
    world.spawn(Position({ x: 1 }), Spin);
    const sorted = world.query(Position, Or(Velocity, Spin)).sortBy(Position, byX);

    expect(() => sorted.eachRow(() => {})).toThrow(/must require/);

    const keys: number[] = [];
    sorted.select(Position).eachRow((position, row) => keys.push(position.x[row]));
    expect(keys).toEqual([1, 2]);
  });
});
