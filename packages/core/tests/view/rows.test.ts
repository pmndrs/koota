import { afterEach, beforeEach, describe, expect, expectTypeOf, it, vi } from 'vitest';
import { createWorld, Global, Or, Read, relation, trait } from '../../src';

describe('Query rows', () => {
  let world: ReturnType<typeof createWorld>;

  beforeEach(() => {
    world = createWorld();
  });

  afterEach(() => {
    world.destroy();
  });

  it('hands eachRow the columns of table traits and a row that indexes them', () => {
    const Position = trait({ x: 0 }).setStorage('table');
    const Velocity = trait({ x: 2 }).setStorage('table');
    const entities = Array.from({ length: 50 }, (_, i) => world.spawn(Position({ x: i }), Velocity));
    world.spawn(Position);
    const changed = vi.fn();
    world.onChange(Position, changed);

    let rows = 0;
    world.query(Position, Velocity).eachRow((position, velocity, row) => {
      position.x[row] += velocity.x[row];
      rows++;
    });

    expect(rows).toBe(50);
    expect(entities.map((entity) => entity.get(Position)!.x)).toEqual(entities.map((_, i) => i + 2));
    expect(changed).not.toHaveBeenCalled();
  });

  it('walks traits stored by entity id with eachRow', () => {
    const Position = trait({ x: 0 }).setStorage('sparse');
    const Velocity = trait({ x: 2 }).setStorage('sparse');
    const entities = Array.from({ length: 2050 }, (_, i) =>
      i % 3 === 0 ? world.spawn(Position({ x: i }), Velocity) : world.spawn()
    ).filter((entity) => entity.has(Position));

    world.query(Position, Velocity).eachRow((position, velocity, row) => {
      position.x[row] += velocity.x[row];
    });

    expect(entities.map((entity) => entity.get(Position)!.x)).toEqual(
      entities.map((_, i) => i * 3 + 2)
    );
  });

  it('visits only the rows a sparse tag picks out', () => {
    const Position = trait({ x: 0 }).setStorage('table');
    const Active = trait().setStorage('sparse');
    const entities = Array.from({ length: 90 }, (_, i) => {
      const entity = world.spawn(Position);
      if (i % 3 === 0) entity.add(Active);
      return entity;
    });

    world.query(Position, Active).eachRow((position, row) => {
      position.x[row] = 1;
    });

    expect(entities.map((entity) => entity.get(Position)!.x)).toEqual(
      entities.map((_, i) => (i % 3 === 0 ? 1 : 0))
    );
  });

  it('holds changes to what entities hold until an eachRow walk ends', () => {
    const Position = trait({ x: 0 }).setStorage('table');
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

  it('walks the rows of a relation query with eachRow', () => {
    const Position = trait({ x: 0 }).setStorage('table');
    const ChildOf = relation();
    const parent = world.spawn();
    const entities = Array.from({ length: 30 }, (_, i) =>
      i % 2 === 0 ? world.spawn(Position, ChildOf(parent)) : world.spawn(Position)
    );

    world.query(Position, ChildOf(parent)).eachRow((position, row) => {
      position.x[row] = 1;
    });

    expect(entities.map((entity) => entity.get(Position)!.x)).toEqual(
      entities.map((_, i) => (i % 2 === 0 ? 1 : 0))
    );
  });

  it('refuses columns that do not share a row', () => {
    const Position = trait({ x: 0 }).setStorage('table');
    const Heat = trait({ value: 0 }).setStorage('sparse');
    world.spawn(Position, Heat);

    expect(() => world.query(Position, Heat).eachRow(() => {})).toThrow(/same storage/);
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
