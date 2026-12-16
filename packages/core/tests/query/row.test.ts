import { afterEach, beforeEach, describe, expect, expectTypeOf, it } from 'vitest';
import { createAdded, createWorld, type Entity, R, Row, type Table, trait, Where } from '../../src';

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
    const positions = world.query(Position, Row);
    const tables = positions.tables().map((entry) => entry[entry.length - 1]);
    const seen: number[] = [];

    positions.each((position, row, entity) => {
      expectTypeOf(row).toEqualTypeOf<Row>();
      expectTypeOf(row.table).toEqualTypeOf<Table>();
      // The table is the one tables() hands out, and the row indexes it.
      expect(tables).toContain(row.table);
      expect(row.table.entities[row.index]).toBe(entity);
      seen.push(row.table.offset + row.index);
      expect(position.x).toBe(entity.get(Position)!.x);
    });

    // Offset and index together count through all the rows of the query.
    expect(seen).toEqual([0, 1, 2, 3, 4, 5, 6, 7, 8, 9]);
    // Row selects and leaves the matching entities alone.
    expect(positions).toHaveLength(10);
  });

  it('keeps the rows of the tables when a sparse trait filters the walk', () => {
    // A buffer laid out by the rows of every position.
    const values = new Float64Array(10);
    for (const [position, { offset, count }] of world.query(R(Position)).tables()) {
      for (let row = 0; row < count; row++) values[offset + row] = position.x[row];
    }
    const active: Entity[] = [];
    world.query(Position).forEach((entity, index) => {
      if (index % 3 === 0) active.push(entity);
    });
    for (const entity of active) entity.add(IsActive);

    const visited: Entity[] = [];
    world.query(IsActive, R(Position), Row).each((position, row, entity) => {
      visited.push(entity);
      expect(values[row.table.offset + row.index]).toBe(position.x);
    });

    expect(visited).toHaveLength(active.length);
  });

  it('hands get the row of one entity, alone or beside its traits', () => {
    const positions = world.query(Position);
    const rows = positions.select(Row);
    const mixed = positions.select(R(Position), Row);
    const last = world.query(Position, Mass).toArray().pop()!;

    const row = rows.get(last);
    expectTypeOf(row).toEqualTypeOf<Row>();
    expect(row.table.entities[row.index]).toBe(last);
    expect(row.table.offset + row.index).toBe(9);

    const [position, beside] = mixed.get(last);
    expect(position.x).toBe(last.get(Position)!.x);
    expect(beside.table.entities[beside.index]).toBe(last);
  });

  it('follows an entity whose row moves', () => {
    const rows = world.query(Position).select(Row);
    const [first, second] = world.query(Position, Mass).toArray();
    const moved = world.query(Position, Mass).toArray().pop()!;

    // The last row of a table fills the row a destroyed entity leaves.
    first.destroy();
    const row = rows.get(moved);

    expect(row.table.entities[row.index]).toBe(moved);
    expect(row.table.count).toBe(5);
    expect(rows.get(second).table.offset).toBe(4);
  });

  it('throws for a query that keeps a list', () => {
    const Added = createAdded();
    const IsFar = Where(Position, ({ x }) => x > 2);

    expect(() => world.query(Added(Position), Row)).toThrow(/ROW_QUERY/);
    expect(() => world.query(IsFar, Row)).toThrow(/ROW_QUERY/);
  });
});
