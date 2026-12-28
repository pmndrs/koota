import { afterEach, beforeEach, describe, expect, expectTypeOf, it } from 'vitest';
import { createWorld, type Entity, Index, R, Row, Self, Archetype, trait } from '../../src';

const Position = trait({ x: 0 });
const Mass = trait({ value: 1 });
const IsActive = trait().setStorage('sparse');

describe('Row and Archetype', () => {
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

  it('hands each the archetype and the row of every entity', () => {
    const positions = world.query(Position, Archetype, Row, Self);
    const archetypes = positions.tables().map((table) => table.archetype);
    let seen = 0;

    positions.each((position, table, row, entity) => {
      expectTypeOf(row).toEqualTypeOf<number>();
      expectTypeOf(table).toEqualTypeOf<Archetype>();
      // Each projection of these rows shares the same archetype.
      expect(archetypes).toContain(table);
      expect(table.entities[row]).toBe(entity);
      expect(position.x).toBe(entity.get(Position)!.x);
      seen++;
    });

    // Both select and leave the matching entities alone.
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
    world.query(Position, Archetype, Row).each((...args) => {
      expect(args).toHaveLength(3);
      const [position, table, row] = args;
      if (position.x % 2 === 0) {
        expected.push(table.entities[row]);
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
    for (const {
      columns: position,
      archetype: { id },
      count,
      offset,
    } of world.query(R(Position)).tables()) {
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
    world.query(IsActive, R(Position), Archetype, Row, Self).each((position, table, row, entity) => {
      visited.push(entity);
      expect(values[starts[table.id] + row]).toBe(position.x);
    });

    expect(visited).toHaveLength(active.length);
  });

  it('hands get the row and the archetype of one entity, alone or beside its traits', () => {
    const positions = world.query(Position);
    const last = world.query(Position, Mass).toArray().pop()!;

    const row = positions.select(Row).get(last);
    expectTypeOf(row).toEqualTypeOf<Row>();
    const table = positions.select(Archetype).get(last);
    expectTypeOf(table).toEqualTypeOf<Archetype>();
    expect(table.entities[row]).toBe(last);

    const [position, at, beside] = positions.select(Self, R(Position), Archetype, Row).get(last);
    expect(position.x).toBe(last.get(Position)!.x);
    expect(at.entities[beside]).toBe(last);
  });

  it('indexes a column with the row where one table holds the trait', () => {
    const heavy = world.query(Mass);
    const { columns: mass } = heavy.tables()[0];
    const rows = heavy.select(Row);

    for (const entity of heavy) mass.value[rows.get(entity)] = 2;

    expect(heavy.toArray().map((entity) => entity.get(Mass)!.value)).toEqual([2, 2, 2, 2, 2, 2]);
  });
});
