import { beforeEach, describe, expect, expectTypeOf, it, vi } from 'vitest';
import {
  type Columns,
  createWorld,
  f64,
  i32,
  Read,
  required,
  trait,
  u16,
  u8,
  type ResizableTable,
  type Table,
  type TraitRecord,
} from '../../src';

describe('Owned tables', () => {
  const world = createWorld();
  const Polygons = trait([{ area: u8(1), first: u16(0), next: i32([-1, 0]), cost: f64(0) }]);
  beforeEach(() => world.reset());

  it('runs the same loop over an owned table and the columns of a query', () => {
    const schema = { area: u8(1), center: f64([1, 2, 3]) };
    const Polygon = trait(schema);
    const Mesh = trait([schema]);
    const mesh = world.spawn(Mesh);
    const owned = mesh.get(Mesh)!;
    owned.resize(8);
    const polygons = world.query(Polygon);
    const first = world.spawn(Polygon);
    const columns = polygons.tables()[0].table.columns;
    for (let i = 1; i < owned.count; i++) world.spawn(Polygon);

    function raise({ count, columns: { area, center } }: Table<Columns<typeof Polygon>>) {
      for (let row = 0; row < count; row++) center[row * 3 + 1] += area[row];
    }

    const { table: selected } = polygons.tables()[0];
    expectTypeOf(selected).toEqualTypeOf<Table<Columns<typeof Polygon>>>();
    expectTypeOf(owned).toEqualTypeOf<ResizableTable<Columns<typeof Polygon>>>();
    expect(selected.columns).toBe(columns);
    expect(selected.count).toBe(owned.count);
    expectTypeOf(selected).not.toHaveProperty('resize');
    raise(selected);
    raise(owned);
    expect(first.get(Polygon)!.center).toEqual([1, 3, 3]);
    expect(columns.center.subarray(0, 24)).toEqual(owned.columns.center.subarray(0, 24));
  });

  it('exposes only readable rows to a Read selection', () => {
    world.spawn(Polygons).get(Polygons)!.resize(2);
    const tiles = world.query(Read(Polygons));
    tiles.each((table) => {
      expectTypeOf(table).not.toHaveProperty('resize');
      expectTypeOf(table.columns.area).not.toHaveProperty('fill');
      expect(table.columns.area[0]).toBe(1);
    });
    const table = tiles.tables()[0].table.columns[0];
    expectTypeOf(table).not.toHaveProperty('resize');
    expectTypeOf(table.columns.area).not.toHaveProperty('set');
    expect(table.count).toBe(2);
  });

  it('keeps a table with its owner when the owner moves to another archetype', () => {
    const Visible = trait();
    const tile = world.spawn(Polygons);
    const polygons = tile.get(Polygons)!;
    const tiles = world.query(Polygons);
    const { table: outer, archetype } = tiles.tables()[0];
    const { revision } = outer;
    expect(outer.columns[0]).toBe(polygons);
    polygons.resize(32);
    expect(tiles.tables()[0].table.revision).toBe(revision);
    expect(outer.count).toBe(1);

    const innerRevision = polygons.revision;
    tile.add(Visible);
    const moved = tiles.tables()[0];
    expect(moved.archetype).not.toBe(archetype);
    expect(moved.table.columns[0]).toBe(polygons);
    expect(polygons.revision).toBe(innerRevision);
  });

  it('gives new rows the defaults and keeps the others', () => {
    const polygons = world.spawn(Polygons).get(Polygons)!;
    const { columns } = polygons;
    expect(polygons.count).toBe(0);
    expect(columns.area).toHaveLength(0);

    polygons.resize(2);
    expect(polygons.columns).toBe(columns);
    expect(Array.from(columns.area.subarray(0, 2))).toEqual([1, 1]);
    expect(Array.from(columns.next.subarray(0, 4))).toEqual([-1, 0, -1, 0]);

    columns.first[1] = 7;
    columns.next[3] = 9;
    polygons.resize(100);
    expect(polygons.count).toBe(100);
    expect(columns.first[1]).toBe(7);
    expect(Array.from(columns.next.subarray(2, 6))).toEqual([-1, 9, -1, 0]);
    expect(columns.area[99]).toBe(1);

    // Rows that come back are new ones.
    polygons.resize(1);
    polygons.resize(2);
    expect([columns.first[1], columns.next[3]]).toEqual([0, 0]);
  });

  it('takes the fields any trait takes', () => {
    const Items = trait([
      {
        x: 1,
        name: 'none',
        isOpen: true,
        at: [0, 5],
        owner: null as string | null,
        tags: (): string[] => [],
      },
    ]);
    const items = world.spawn(Items).get(Items)!;
    items.resize(2);
    const { x, name, isOpen, at, owner, tags } = items.columns;
    expectTypeOf(x).toEqualTypeOf<number[]>();
    expectTypeOf(tags).toEqualTypeOf<string[][]>();
    expect({ x, name, isOpen, at, owner }).toEqual({
      x: [1, 1],
      name: ['none', 'none'],
      isOpen: [true, true],
      at: [0, 5, 0, 5],
      owner: [null, null],
    });
    // Every row gets a value of its own from a factory.
    tags[0].push('a');
    expect(tags).toEqual([['a'], []]);
    items.resize(1);
    expect(items.columns.tags).toEqual([['a']]);
    items.resize(2);
    expect(items.columns.tags).toEqual([['a'], []]);
    expect(items.columns.at).toEqual([0, 5, 0, 5]);
    expect(items.columns.name).toEqual(['none', 'none']);
  });

  it('keeps the old rows if a factory throws while growing', () => {
    let fail = false;
    const Items = trait([
      {
        label: 'none',
        value: i32(2),
        data: () => {
          if (fail) throw new Error('failed default');
          return {};
        },
      },
    ]);
    const items = world.spawn(Items).get(Items)!;
    items.resize(1);
    items.columns.value[0] = 7;
    const { revision } = items;
    const value = items.columns.value;
    fail = true;
    for (const count of [8, 100]) {
      expect(() => items.resize(count)).toThrow('failed default');
      expect(items.columns.value).toBe(value);
    }
    expect(items.count).toBe(1);
    expect(items.revision).toBe(revision);
    expect(items.columns.label).toEqual(['none']);
    fail = false;
    items.resize(2);
    expect(items.columns.label).toEqual(['none', 'none']);
    expect([...items.columns.value.subarray(0, 2)]).toEqual([7, 2]);
  });

  it('prevents a default from removing rows while the table grows', () => {
    let onCreate = () => {};
    const Items = trait([
      {
        price: 1,
        item: () => {
          onCreate();
          return {};
        },
      },
    ]);
    const items = world.spawn(Items).get(Items)!;
    items.resize(1);
    items.columns.price[0] = 8;
    onCreate = () => items.resize(0);
    expect(() => items.resize(2)).toThrow('cannot resize');
    expect(items.count).toBe(1);
    expect(items.columns.price).toEqual([8]);
  });

  it('can be passed to functions that take one kind of table or any', () => {
    const append = (table: ResizableTable) => {
      table.resize(table.count + 1);
      return table.count - 1;
    };
    const addPolygon = (polygons: TraitRecord<typeof Polygons>, cost: number) => {
      const row = append(polygons);
      polygons.columns.cost[row] = cost;
      return row;
    };
    const polygons = world.spawn(Polygons).get(Polygons)!;
    addPolygon(polygons, 3);
    expect(addPolygon(polygons, 4)).toBe(1);
    expect(Array.from(polygons.columns.cost.subarray(0, 2))).toEqual([3, 4]);
  });

  it('copies as plain data that a save can bring back', () => {
    const polygons = world.spawn(Polygons).get(Polygons)!;
    polygons.resize(3);
    polygons.columns.cost[2] = 5;

    const { ...copy } = polygons;
    expectTypeOf(copy).not.toHaveProperty('resize');
    expect(copy).not.toHaveProperty('resize');
    const saved = structuredClone(polygons);
    expect(saved.count).toBe(3);
    expect(saved.columns.cost[2]).toBe(5);

    const loaded = world.spawn(Polygons).get(Polygons)!;
    Object.assign(loaded, { count: saved.count });
    Object.assign(loaded.columns, saved.columns);
    loaded.resize(10);
    expect([loaded.columns.cost[2], loaded.columns.area[9]]).toEqual([5, 1]);
  });

  it('advances its revision when rows come or go', () => {
    const polygons = world.spawn(Polygons).get(Polygons)!;
    polygons.resize(4);
    const { revision } = polygons;
    polygons.columns.area[0] = 2;
    polygons.resize(4);
    expect(polygons.revision).toBe(revision);
    polygons.resize(3);
    expect(polygons.revision).toBeGreaterThan(revision);
  });

  it('is found, walked and observed like the value of any trait', () => {
    const tiles = [world.spawn(Polygons), world.spawn(Polygons)];
    tiles.forEach((tile, i) => tile.get(Polygons)!.resize(i + 1));
    const counts: number[] = [];
    world.query(Polygons).each((polygons) => counts.push(polygons.count));
    world.query(Read(Polygons)).each((polygons) => counts.push(polygons.count));
    expect(counts).toEqual([1, 2, 1, 2]);

    const changed = vi.fn();
    world.onChange(Polygons, changed);
    tiles[0].changed(Polygons);
    expect(changed).toHaveBeenCalledTimes(1);

    // The rows go with their owner.
    tiles[0].destroy();
    expect(world.query(Polygons).length).toBe(1);
    expect(world.spawn(Polygons).get(Polygons)!.count).toBe(0);
  });

  it('can belong to the world', () => {
    world.add(Polygons);
    world.get(Polygons)!.resize(5);
    expect(world.get(Polygons)!.count).toBe(5);
  });

  it('rejects rows it cannot make', () => {
    expect(() => trait([{ value: required<number>() }])).toThrow('ROW_SCHEMA');
    expect(() => trait([{}])).toThrow('ROW_SCHEMA');
    expect(() => trait([] as never)).toThrow('ROW_SCHEMA');
    expect(() => world.spawn(Polygons).get(Polygons)!.resize(1.5)).toThrow(RangeError);
  });
});
