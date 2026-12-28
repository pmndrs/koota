import { afterEach, beforeEach, describe, expect, expectTypeOf, it, vi } from 'vitest';
import {
  createChanged,
  createWorld,
  f32,
  Global,
  Not,
  Or,
  Read,
  trait,
  Where,
  type Columns,
  type ConfigurableTrait,
  type Entity,
  type ReadonlyCursor,
  type Trait,
  type World,
} from '../../src';
import { hasNativeGc, waitForFinalization } from '../utils/gc';
import { members } from '../utils/members';

function toggle(entity: Entity, ...traits: Extract<ConfigurableTrait, Trait>[]) {
  for (let i = 0; i < 128; i++) {
    entity.add(...traits);
    entity.remove(...traits);
  }
}

describe('Query tables', () => {
  let world: ReturnType<typeof createWorld>;

  beforeEach(() => {
    world = createWorld();
  });

  afterEach(() => {
    world.destroy();
  });

  it('shares an archetype across projections and keeps globals outside the columns', () => {
    const Position = trait({ x: f32(0) });
    const Velocity = trait({ x: f32(2) });
    const Moving = trait();
    const Time = trait({ delta: 1 });
    const Wind = trait(() => ({ x: 3 }));
    world.add(Time, Wind);
    world.spawn(Position);
    world.spawn(Position, Velocity, Moving);
    const all = world.query(Position).tables();
    const moving = world.query(Read(Global(Time)), Velocity, Read(Global(Wind)), Position, Moving);
    const { table, archetype, offset, globals } = moving.tables()[0];
    const same = all.find((entry) => entry.archetype === archetype)!;
    expect(same.offset).toBe(1);
    expect(offset).toBe(0);
    expect(table.columns[1]).toBe(same.table.columns);
    expect(table.columns[0].x[0]).toBe(2);
    expectTypeOf(table).not.toHaveProperty('archetype');
    expectTypeOf(table).not.toHaveProperty('offset');
    expectTypeOf(table).not.toHaveProperty('globals');
    expect(table.count).toBe(archetype.count);
    expect(table.revision).toBe(archetype.revision);
    expect(globals[0].delta).toBe(1);
    expect(globals[1].x).toBe(3);
    expect(moving.select(Moving).tables()[0].table.columns).toEqual([]);
    const point = moving.select(Moving, Position, Read(Global(Time))).tables()[0];
    expect(point.table.columns.x).toBe(same.table.columns.x);
    expect(point.globals).toHaveLength(1);
    expect(point.archetype).toBe(archetype);
  });

  it('keeps both column shapes when a term can be a tag', () => {
    const Position = trait({ x: 1 });
    const Speed = trait({ value: 2 });
    const Moving = trait();
    world.add(Position, Speed, Moving);
    world.spawn(Position, Speed, Moving);
    function read(term: typeof Speed | typeof Moving) {
      const { table, globals } = world
        .query(Position, term, Read(Global(term, Position)))
        .tables()[0];
      expectTypeOf(table.columns).toEqualTypeOf<
        Columns<typeof Position> | readonly [Columns<typeof Position>, Columns<typeof Speed>]
      >();
      expectTypeOf(globals).toEqualTypeOf<
        | readonly [ReadonlyCursor<typeof Position>]
        | readonly [ReadonlyCursor<typeof Speed>, ReadonlyCursor<typeof Position>]
      >();
      return { columns: table.columns, globals };
    }
    expect(read(Moving)).toMatchObject({ columns: { x: expect.any(Array) }, globals: [{ x: 1 }] });
    expect(read(Speed).columns).toHaveLength(2);
    expect(read(Speed).globals).toHaveLength(2);
  });

  it('keeps offsets and table counts in sync as entities move between archetypes', () => {
    const Point = trait({ x: 0 });
    const Fixed = trait();
    world.spawn(Point);
    const moving = world.spawn(Point);
    world.spawn(Point, Fixed);
    const points = world.query(Point);
    const initial = points.tables();
    expect(initial.map(({ table, offset }) => [table.count, offset])).toEqual([
      [2, 0],
      [1, 2],
    ]);

    moving.add(Fixed);
    const updated = points.tables();
    expect(updated.map(({ table, offset }) => [table.count, offset])).toEqual([
      [1, 0],
      [2, 1],
    ]);
    for (const { table, archetype } of updated) {
      expect(table.count).toBe(archetype.entities.length);
      expect(table.revision).toBe(archetype.revision);
    }
  });

  it('updates only matching records without reporting changes', () => {
    const Position = trait({ x: 0 });
    const Velocity = trait({ x: 2 });
    const entities = Array.from({ length: 1500 }, (_, x) => world.spawn(Position({ x }), Velocity));
    const moving = world.query(Position, Velocity);
    const step = () => {
      for (const { table } of moving.tables()) {
        const [position, velocity] = table.columns;
        const count = table.count;
        for (let row = 0; row < count; row++) position.x[row] += velocity.x[row];
      }
    };
    const Changed = createChanged();
    world.query(Changed(Position));
    const changed = vi.fn();
    world.onChange(Position, changed);

    for (let frame = 0; frame < 3; frame++) step();
    entities[1].remove(Velocity);
    step();

    expect(entities.map((entity) => entity.get(Position)!.x)).toEqual(
      entities.map((_, i) => i + (i === 1 ? 6 : 8))
    );
    expect(changed).not.toHaveBeenCalled();
    expect(world.query(Changed(Position))).toHaveLength(0);
  });

  it('hands out tables with or without a defer scope', () => {
    const Point = trait({ x: 0 });
    const points = world.query(Point);
    expect(points.tables()).toHaveLength(0);
    const point = world.spawn(Point({ x: 1 }));

    for (const { table } of points.tables()) {
      const { x } = table.columns;
      const count = table.count;
      for (let row = 0; row < count; row++) x[row] += 1;
    }
    expect(point.get(Point)!.x).toBe(2);

    // Inside a scope a change waits, so the rows stay put for the loop.
    world.defer(() => {
      for (const { table } of points.tables()) {
        const { x } = table.columns;
        const count = table.count;
        world.spawn(Point);
        for (let row = 0; row < count; row++) x[row] += 1;
      }
    });
    expect(point.get(Point)!.x).toBe(3);
    expect(points).toHaveLength(2);
  });

  it('uploads the occupied rows of each table in selection order', () => {
    const Position = trait({ xy: f32([0, 0]) });
    const Size = trait({ radius: f32(2) });
    const Active = trait();
    const first = world.spawn(Position({ xy: [1, 2] }), Size);
    const second = world.spawn(Position({ xy: [3, 4] }), Size, Active);
    const third = world.spawn(Position({ xy: [5, 6] }), Size);
    const bodies = world.query(Size, Position).select(Read(Position), Size);
    const packed = new Float32Array(bodies.length * 2);
    const counts: number[] = [];
    let written = 0;

    world.defer(() => {
      for (const {
        table,
        archetype: { entities },
        offset,
      } of bodies.tables()) {
        const [position, size] = table.columns;
        const count = table.count;
        expectTypeOf(position.xy).toExtend<ArrayBufferView<ArrayBuffer>>();
        expect(position.xy).toBeInstanceOf(Float32Array);
        expect(offset).toBe(written);
        written += count;
        counts.push(count);
        packed.set(position.xy.subarray(0, count * 2), offset * 2);
        for (let i = 0; i < count; i++) {
          size.radius[i] += position.xy[i * 2];
          expect(entities[i].get(Size)!.radius).toBe(size.radius[i]);
        }
      }
    });

    expect(counts.toSorted((a, b) => a - b)).toEqual([1, 2]);
    expect(packed.sort()).toEqual(Float32Array.of(1, 2, 3, 4, 5, 6));
    expect([first, second, third].map((entity) => entity.get(Size)!.radius)).toEqual([3, 5, 7]);
  });

  it('advances the revision of a table when one entity replaces another', () => {
    const Point = trait({ x: 0 });
    const Fixed = trait();
    const first = world.spawn(Point);
    const fixed = world.spawn(Point, Fixed);
    const points = world.query(Point);
    const revisions = () => {
      const rows = new Map<Entity, { id: number; revision: number }>();
      world.defer(() => {
        for (const {
          archetype: { id, entities },
          table: { revision },
        } of points.tables()) {
          rows.set(entities[0], { id, revision });
        }
      });
      return rows;
    };

    const before = revisions();
    const original = before.get(first)!;
    expect(original.id).not.toBe(before.get(fixed)!.id);
    first.set(Point, { x: 1 });
    expect(revisions()).toEqual(before);

    first.destroy();
    const replacement = world.spawn(Point);
    const after = revisions();
    expect(after.get(replacement)!.id).toBe(original.id);
    expect(after.get(replacement)!.revision).toBeGreaterThan(original.revision);
    expect(after.get(fixed)).toEqual(before.get(fixed));
  });

  it('shares value edits across nested walks and defers membership changes', () => {
    const Point = trait({ x: f32(1) });
    const points = world.query(Point);
    const first = world.spawn(Point);
    let replacement!: Entity;

    world.defer(() => {
      for (const { table } of points.tables()) {
        const point = table.columns;
        first.remove(Point);
        replacement = world.spawn(Point);
        world.defer(() => {
          const { columns: inner, count } = points.tables()[0].table;
          expect(count).toBe(1);
          inner.x[0] = 7;
        });
        expect(point.x[0]).toBe(7);
        expect(first.has(Point)).toBe(true);
      }
    });

    expect(points.toArray()).toEqual([replacement]);
  });

  it('keeps a tag in tables between walks as entities gain and lose it', () => {
    const Point = trait({ x: f32(0) });
    const Active = trait();
    const points = Array.from({ length: 64 }, () => world.spawn(Point, Active));
    const active = world.query(Point, Active);
    const rows = () => {
      let rows = 0;
      world.defer(() => {
        for (const { table } of active.tables()) rows += table.count;
      });
      return rows;
    };
    expect(rows()).toBe(64);

    for (let frame = 0; frame < 40; frame++) {
      for (const point of points) {
        point.remove(Active);
        point.add(Active);
      }
      active.each(() => {});
    }

    expect(rows()).toBe(64);
  });

  it('keeps a trait in tables only in the world whose query took them, until it resets', () => {
    const Point = trait({ x: 0 });
    const Hidden = trait();
    const other = createWorld();
    // A trait kept in tables splits the points that hold it from those that do not.
    const pointTables = (world: World) => {
      toggle(world.spawn(Point), Hidden);
      world.spawn(Point, Hidden);
      return world.query(Point).tables().length;
    };
    try {
      world.defer(() => {
        world.query(Point, Hidden).tables();
      });
      expect([pointTables(world), pointTables(other)]).toEqual([2, 1]);

      world.reset();
      expect(pointTables(world)).toBe(1);
    } finally {
      other.destroy();
    }
  });

  it('brings a trait back to tables when they are first taken, after changes queued in the scope', () => {
    const Heat = trait({ value: 0 });
    const Scale = trait({ factor: 2 });
    const point = world.spawn(Scale);
    const other = world.spawn(Scale);
    toggle(point, Heat);
    point.add(Heat);
    // Heat is stored by entity id, so it does not split the two entities.
    expect(world.query(Scale).tables()).toHaveLength(1);

    const query = world.query(Heat, Scale);
    world.defer(() => {
      other.add(Heat({ value: 9 }));
      point.set(Heat, { value: 2 });
      const { columns: heat } = query.select(Heat).tables()[0].table;
      heat.value[0]++;
      const [scale, input] = query.select(Scale, Read(Heat)).tables()[0].table.columns;
      scale.factor[0] *= input.value[0];
      expect(point.get(Heat)!.value).toBe(3);
    });

    expect(point.get(Scale)!.factor).toBe(6);
    expect(other.get(Heat)!.value).toBe(9);
    expect(query).toHaveLength(2);
  });

  it('refuses to bring a trait back to tables while a walk holds rows', () => {
    const Heat = trait({ value: 0 });
    const Point = trait({ x: 0 });
    const point = world.spawn(Point);
    toggle(point, Heat);
    point.add(Heat({ value: 2 }));

    const hot = world.query(Heat);
    const points = world.query(Point);
    points.each(() => expect(() => hot.tables()).toThrow('rows cannot move'));

    // The query asked, so the trait returned once the walk ended.
    points.each(() => expect(hot.tables()[0].table.columns.value[0]).toBe(2));
  });

  it('keeps restored columns valid across subsequent reads', () => {
    const Point = trait({ x: 0 });
    const Selected = trait();
    const flags = Array.from({ length: 5 }, () => trait());
    toggle(world.spawn(Point), Selected);
    for (let mask = 0; mask < 32; mask++) {
      const tags = flags.filter((_, bit) => mask & (1 << bit));
      world.spawn(Point, ...tags);
      world.spawn(Point, ...tags, Selected);
    }

    const selected = world.query(Point, Selected);
    const tables = selected.tables();
    world.query(Point).each((point) => point.x++);
    for (const { table } of tables) {
      const point = table.columns;
      const count = table.count;
      for (let row = 0; row < count; row++) point.x[row]++;
    }
    selected.each((point) => expect(point.x).toBe(2));
    expect(selected).toHaveLength(32);
  });

  it('brings traits that moved to sparse storage back to whole tables', () => {
    const Point = trait({ x: f32(0) });
    const Heat = trait({ value: 0 });
    const Hidden = trait();
    const points = Array.from({ length: 64 }, (_, i) => world.spawn(Point({ x: i })));
    for (let frame = 0; frame < 40; frame++) {
      for (const point of points) {
        point.add(Hidden, Heat);
        point.remove(Hidden, Heat);
      }
    }
    points.forEach((point, i) => {
      point.add(Heat({ value: i }));
      if (i % 2 === 1) point.add(Hidden);
    });
    // Hidden is stored by entity id, so it does not split the points.
    expect(world.query(Point).tables()).toHaveLength(1);

    const visible: Entity[] = [];
    world.defer(() => {
      for (const {
        table,
        archetype: { entities },
      } of world.query(Point, Heat, Not(Hidden)).tables()) {
        const [point, heat] = table.columns;
        const count = table.count;
        for (let row = 0; row < count; row++) {
          expect(heat.value[row]).toBe(point.x[row]);
          visible.push(entities[row]);
        }
      }
    });

    expect(world.query(Point).tables()).toHaveLength(2);
    expect(members(visible)).toEqual(members(points.filter((_, i) => i % 2 === 0)));
    expect(points[3].get(Heat)).toEqual({ value: 3 });
    expect(points[3].has(Hidden)).toBe(true);

    // The walk held them in tables only while its query lived.
    world.reset();
    toggle(world.spawn(Point), Heat, Hidden);
    world.spawn(Point, Heat, Hidden);
    expect(world.query(Point).tables()).toHaveLength(1);
  });

  it.skipIf(!hasNativeGc())(
    'releases columns when an unrelated tag moves to sparse storage',
    async () => {
      const Point = trait({ x: f32(1) });
      const Active = trait();
      const points = Array.from({ length: 64 }, () => world.spawn(Point, Active));
      const all = world.query(Point);

      await expect(
        waitForFinalization((registry) => {
          world.defer(() => {
            for (const { table } of all.tables()) {
              registry.register(table.columns.x.buffer, 'positions');
            }
          });
          for (let frame = 0; frame < 4; frame++) {
            for (const point of points) {
              point.remove(Active);
              point.add(Active);
            }
          }
        })
      ).resolves.toBe(true);

      world.defer(() => {
        for (const { table } of all.tables()) {
          const { x } = table.columns;
          const count = table.count;
          expect(count).toBe(points.length);
          expect(x[0]).toBe(1);
        }
      });
    }
  );

  it('rejects partial tables and optional columns', () => {
    const Point = trait({ x: 0 });
    const Active = trait().setStorage('sparse');
    const Other = trait({ value: 1 });
    expect(() => world.defer(() => world.query(Point, Active).tables())).toThrow(/whole tables/);
    expect(() => world.defer(() => world.query(Where(Point, (p) => p.x > 0)).tables())).toThrow(
      /whole tables/
    );
    expect(() => world.defer(() => world.query(Or(Point, Other)).tables())).toThrow(
      /required traits/
    );

    // A request that fails leaves a trait stored by entity id where it is.
    toggle(world.spawn(), Point);
    world.spawn(Other);
    world.spawn(Other, Point);
    expect(world.query(Other).tables()).toHaveLength(1);
    expect(() => world.defer(() => world.query(Point, Active).tables())).toThrow(/whole tables/);
    expect(world.query(Other).tables()).toHaveLength(1);
  });

  it('keeps Read columns and records read-only in query tables', () => {
    const Position = trait({ x: 0, y: f32(0), project: () => (x: number) => x });
    const Ref = trait(() => ({ value: 1 }));
    const query = world.query(Read(Position, Ref));

    expectTypeOf(() => {
      world.defer(() => {
        const tables = query.tables();
        // @ts-expect-error The result belongs to the query.
        tables.pop();
        // @ts-expect-error Only the query can replace the table in its result.
        tables[0].table = tables[0].table;
        // @ts-expect-error The query manages the row count.
        tables[0].table.count = 0;
        // @ts-expect-error Entries retain selection order.
        tables[0].table.columns[0] = tables[0].table.columns[0];
        for (const { table } of tables) {
          const [position, refs] = table.columns;
          expectTypeOf(position.x).toEqualTypeOf<readonly number[]>();
          expectTypeOf(position.project[0](position.x[0])).toBeNumber();
          expectTypeOf(refs).toEqualTypeOf<readonly { readonly value: number }[]>();
          // @ts-expect-error Read also protects the field itself.
          position.x = [];
          // @ts-expect-error Read columns cannot be written by index.
          position.y[0] = 1;
          expectTypeOf(position.y).not.toHaveProperty('fill');
          expectTypeOf(position.y).not.toHaveProperty('set');
          // @ts-expect-error A subarray shares the original buffer.
          position.y.subarray(0, 1)[0] = 1;
          position.y.forEach((_, i, column) => {
            // @ts-expect-error The callback receives the same read-only column.
            column[i] = 1;
          });
          expectTypeOf(position.y.reduce((sum, y) => sum + y, 0)).toBeNumber();
          position.y.slice().fill(1);
        }
      });
    }).toBeFunction();
  });

  it('rejects writes to a world record and reads it again on the next call', () => {
    const Position = trait({ x: 0 });
    const Time = trait({ delta: 1 });
    world.add(Time);
    world.spawn(Position);
    const moving = world.query(Position, Read(Global(Time)));
    const [time] = moving.tables()[0].globals;
    expect(() => {
      // @ts-expect-error A read-only world value also rejects assignment at runtime.
      time.delta = 5;
    }).toThrow(TypeError);
    expect(world.get(Time)!.delta).toBe(1);
    world.set(Time, { delta: 2 });
    expect(moving.tables()[0].globals[0].delta).toBe(2);
  });

  it('reads the current world value on every call', () => {
    const Position = trait({ x: 0 });
    const Time = trait({ delta: 1 }).setStorage('sparse');
    world.add(Time);
    world.spawn(Position);
    const moving = world.query(Position).select(Read(Global(Time)), Position);

    for (const {
      globals: [time],
    } of moving.tables()) {
      expectTypeOf(time).toEqualTypeOf<Readonly<{ delta: number }>>();
      expect(time.delta).toBe(1);
      world.set(Time, { delta: 3 });
      expect(moving.tables()[0].globals[0].delta).toBe(3);
    }
  });

  it('reads a replaced world record on the next call', () => {
    const Point = trait({ x: 0 });
    const Config = trait(() => ({ scale: 1 }));
    world.add(Config);
    world.spawn(Point);
    const points = world.query(Point, Read(Global(Config)));
    expect(points.tables()[0].globals[0].scale).toBe(1);
    world.set(Config, { scale: 2 });
    expect(points.tables()[0].globals[0].scale).toBe(2);
  });

  it('hands out no tables while a world value or tag is missing without changing membership', () => {
    const Position = trait({ x: 1 });
    const Running = trait();
    const Config = trait(() => ({ scale: 2 }));
    const entity = world.spawn(Position);
    const moving = world.query(Read(Global(Running)), Position, Read(Global(Config)));
    expect(moving.tables()).toHaveLength(0);
    world.add(Running);
    expect(moving.tables()).toHaveLength(0);
    expect(moving).toHaveLength(1);

    world.add(Config);
    for (const {
      table,
      globals: [config],
    } of moving.tables()) {
      const position = table.columns;
      const count = table.count;
      expectTypeOf(config).toEqualTypeOf<Readonly<{ scale: number }>>();
      expect(config).toBe(world.get(Config));
      for (let row = 0; row < count; row++) position.x[row] *= config.scale;
    }
    expect(entity.get(Position)!.x).toBe(2);
    world.remove(Running);
    expect(moving.tables()).toHaveLength(0);
  });

  it('refuses writable world traits', () => {
    const Position = trait({ x: 0 });
    const Time = trait({ delta: 1 });
    world.add(Time);
    world.spawn(Position);
    const moving = world.query(Position, Global(Time));

    expect(() => moving.tables()).toThrow(/R\(Global/);
    expect(moving.select(Position).tables()[0].table.count).toBe(1);
  });

  it('hands out tables in storage order and refreshes a sort after its key is written', () => {
    const Position = trait({ x: 0 });
    const first = world.spawn(Position({ x: 2 }));
    const second = world.spawn(Position({ x: 1 }));
    const sorted = world.query(Position).sortBy(Position, (position) => position.x);
    expect(sorted.entities).toEqual([second, first]);

    const { table, archetype } = sorted.tables()[0];
    const position = table.columns;
    expect(archetype.entities).toEqual([first, second]);
    position.x[0] = 0;
    expect(sorted.entities).toEqual([first, second]);
  });

  it('refuses to hand out a table that holds an entity being destroyed', () => {
    const Position = trait({ x: 0 });
    const positions = world.query(Position);
    const leaving = world.spawn(Position);
    world.spawn(Position);
    let error: unknown;
    world.onExit([Position], () => {
      try {
        world.defer(() => positions.tables());
      } catch (caught) {
        error = caught;
      }
    });

    leaving.destroy();
    expect(error).toMatchObject({ message: expect.stringContaining('being destroyed') });
    expect(positions).toHaveLength(1);
  });
});
