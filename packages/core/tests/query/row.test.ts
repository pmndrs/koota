import { afterEach, beforeEach, describe, expect, expectTypeOf, it } from 'vitest';
import { createWorld, type Entity, Index, R, Row, Self, type Table, trait } from '../../src';

const Position = trait({ x: 0 });
const Mass = trait({ value: 1 });
const IsActive = trait().setStorage('sparse');

describe('Row', () => {
  let world: ReturnType<typeof createWorld>;

  beforeEach(() => {
    world = createWorld();
    // Two tables hold a Position.
    for (let i = 0; i < 4; i++) world.spawn(Position({ x: i }));
    for (let i = 4; i < 10; i++) world.spawn(Position({ x: i }), Mass);
  });

  afterEach(() => {
    world.destroy();
  });

  it('hands each the table and the row of every entity', () => {
    const positions = world.query(Position, Row, Self);
    const tables = positions.tables().map(([, table]) => table);
    let seen = 0;

    positions.each((position, row, entity) => {
      expectTypeOf(row).toEqualTypeOf<Row>();
      expectTypeOf(row.table).toEqualTypeOf<Table>();
      // The table is the one tables() hands out, and the row indexes it.
      expect(tables).toContain(row.table);
      expect(row.table.entities[row.index]).toBe(entity);
      expect(position.x).toBe(entity.get(Position)!.x);
      seen++;
    });

    // Row selects and leaves the matching entities alone.
    expect(seen).toBe(10);
  });

  it('counts just the visited rows across tables and restarts on each walk', () => {
    const indices: number[] = [];
    world.query(Position, Index, Self).each((position, index, entity) => {
      indices.push(index);
      if (position.x % 2 === 0) entity.add(IsActive);
    });
    expect(indices).toEqual([0, 1, 2, 3, 4, 5, 6, 7, 8, 9]);

    const active = world.query(IsActive, Index, Position);
    world.onChange(Position, () => {});
    for (let pass = 0; pass < 2; pass++) {
      indices.length = 0;
      active.each((index, position) => {
        indices.push(index);
        position.x++;
      });
      expect(indices).toEqual([0, 1, 2, 3, 4]);
    }
  });

  it('tracks writes by row without requesting Self', () => {
    const changed: Entity[] = [];
    world.onChange(Position, (entity) => changed.push(entity));
    const expected: Entity[] = [];
    world.query(Position, Row).each((...args) => {
      expect(args).toHaveLength(2);
      const [position, row] = args;
      if (position.x % 2 === 0) {
        expected.push(row.table.entities[row.index]);
        position.x++;
      }
    });
    expect(expected).toHaveLength(5);
    expect(changed).toEqual(expected);
  });

  it('finds an entity in a buffer laid out by tables()', () => {
    // A buffer packed table after table, and where each table starts in it.
    const values = new Float64Array(10);
    const starts: number[] = [];
    for (const [position, { id, count }, offset] of world.query(R(Position)).tables()) {
      starts[id] = offset;
      for (let row = 0; row < count; row++) values[offset + row] = position.x[row];
    }
    const active: Entity[] = [];
    world.query(Position).forEach((entity, index) => {
      if (index % 3 === 0) active.push(entity);
    });
    for (const entity of active) entity.add(IsActive);

    // A sparse trait filters the walk and leaves the rows where they are.
    const visited: Entity[] = [];
    world.query(IsActive, R(Position), Row, Self).each((position, row, entity) => {
      visited.push(entity);
      expect(values[starts[row.table.id] + row.index]).toBe(position.x);
    });

    expect(visited).toHaveLength(active.length);
  });

  it('hands get the row of one entity, alone or beside its traits', () => {
    const positions = world.query(Position);
    const last = world.query(Position, Mass).toArray().pop()!;

    const row = positions.select(Row).get(last);
    expectTypeOf(row).toEqualTypeOf<Row>();
    expect(row.table.entities[row.index]).toBe(last);

    const [position, beside] = positions.select(Self, R(Position), Row).get(last);
    expect(position.x).toBe(last.get(Position)!.x);
    expect(beside.table.entities[beside.index]).toBe(last);
  });
});
