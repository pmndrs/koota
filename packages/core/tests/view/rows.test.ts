import { afterEach, beforeEach, describe, expect, expectTypeOf, it, vi } from 'vitest';
import {
  createChanged,
  createWorld,
  f32,
  Global,
  Not,
  Or,
  Read,
  relation,
  trait,
  Where,
  type ConfigurableTrait,
  type Entity,
  type Trait,
} from '../../src';
import { hasNativeGc, waitForFinalization } from '../utils/gc';
import { members } from '../utils/members';

function toggle(entity: Entity, ...traits: Extract<ConfigurableTrait, Trait>[]) {
  for (let i = 0; i < 128; i++) {
    entity.add(...traits);
    entity.remove(...traits);
  }
}

describe('Query rows', () => {
  let world: ReturnType<typeof createWorld>;

  beforeEach(() => {
    world = createWorld();
  });

  afterEach(() => {
    world.destroy();
  });

  it.each(['table', 'sparse'] as const)(
    'updates only matching %s records without reporting changes',
    (storage) => {
      const Position = trait({ x: 0 }).setStorage(storage);
      const Velocity = trait({ x: 2 }).setStorage(storage);
      const entities = Array.from({ length: 1500 }, (_, x) => world.spawn(Position({ x }), Velocity));
      const moving = world.query(Position, Velocity);
      const step = () =>
        moving.eachRow((position, velocity, row) => {
          position.x[row] += velocity.x[row];
        });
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
    }
  );

  it('requires an explicit defer scope on the query world, even before the first match', () => {
    const Point = trait({ x: 0 });
    const points = world.query(Point);
    const other = createWorld();
    try {
      expect(() => points.tables()).toThrow(/world\.defer/);
      other.defer(() => expect(() => points.tables()).toThrow(/world\.defer/));
      world.defer(() => expect(points.tables()).toHaveLength(0));
      world.spawn(Point);
      points.each(() => expect(() => points.tables()).toThrow(/world\.defer/));
    } finally {
      other.destroy();
    }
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
      for (const [position, size, { count, offset, entities }] of bodies.tables()) {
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
        for (const [, { id, revision, entities }] of points.tables()) {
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
      for (const [point] of points.tables()) {
        first.remove(Point);
        replacement = world.spawn(Point);
        world.defer(() => {
          const [inner, { count }] = points.tables()[0];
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
        for (const [, { count }] of active.tables()) rows += count;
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

    expect(Active.storage).toBe('table');
    expect(rows()).toBe(64);
  });

  it.each(['reset', 'destroy'] as const)(
    'allows promotion after the last world borrowing tables calls %s',
    (operation) => {
      const Point = trait({ x: 0 });
      const Hidden = trait();
      const Fixed = trait().setStorage('table');
      const other = createWorld();
      world.defer(() => {
        world.query(Point, Hidden).tables();
      });
      const visible = other.query(Point, Fixed, Not(Hidden)).select(Point);
      other.defer(() => {
        visible.tables();
      });

      world.reset();
      const point = world.spawn(Point);
      toggle(point, Hidden, Fixed);
      expect(Hidden.storage).toBe('table');
      other.spawn(Point, Fixed);
      other.defer(() => expect(visible.tables()[0][1].count).toBe(1));

      other[operation]();
      toggle(point, Hidden, Fixed);
      expect(Hidden.storage).toBe('sparse');
      expect(Fixed.storage).toBe('table');
      if (operation === 'reset') other.destroy();
    }
  );

  it('walks whole tables while another world blocks the return of their traits', () => {
    const Heat = trait({ value: 0 });
    const Hidden = trait();
    toggle(world.spawn(), Heat, Hidden);
    const hot = Array.from({ length: 4 }, (_, i) => world.spawn(Heat({ value: i })));
    world.spawn(Heat, Hidden);
    const query = world.query(Heat, Not(Hidden));
    const Scale = trait({ factor: 2 });
    world.add(Scale);
    const scaled = query.select(Read(Global(Scale)), Heat);
    const other = createWorld();
    other.spawn(Hidden);
    const double = () => {
      const seen: Entity[] = [];
      world.defer(() => {
        for (const [{ factor }, heat, { count, entities }] of scaled.tables()) {
          for (let row = 0; row < count; row++) {
            heat.value[row] *= factor;
            seen.push(entities[row]);
          }
        }
      });
      return seen;
    };

    other.defer(() => {
      world.defer(() => {
        for (const [, { id, revision }] of query.tables()) {
          expect(id).toBe(0);
          world.defer(() => expect(query.tables()[0][1].revision).toBeGreaterThan(revision));
        }
      });
      expect(members(double())).toEqual(members(hot));
    });
    expect(Hidden.storage).toBe('sparse');
    expect(hot.map((entity) => entity.get(Heat)!.value)).toEqual([0, 2, 4, 6]);

    expect(members(double())).toEqual(members(hot));
    expect([Heat.storage, Hidden.storage]).toEqual(['table', 'table']);
    expect(hot.map((entity) => entity.get(Heat)!.value)).toEqual([0, 4, 8, 12]);
    other.destroy();
  });

  it('shares temporary columns across selections until a trait returns to tables', () => {
    const Heat = trait({ value: 0 });
    const Scale = trait({ factor: 2 });
    const point = world.spawn(Scale);
    toggle(point, Heat);
    point.add(Heat);
    expect(Heat.storage).toBe('sparse');

    const query = world.query(Heat, Scale);
    world.defer(() => {
      const [heat] = query.select(Heat).tables()[0];
      heat.value[0] = 3;
      const [scale, input] = query.select(Scale, Read(Heat)).tables()[0];
      scale.factor[0] *= input.value[0];
      query.tables()[0][0].value[0]++;
    });

    expect(point.get(Scale)!.factor).toBe(6);
    expect(point.get(Heat)!.value).toBe(4);
    expect(Heat.storage).toBe('table');
  });

  it('refreshes a sort when a shared temporary table writes back', () => {
    const Heat = trait({ value: 0 });
    const cold = world.spawn();
    toggle(cold, Heat);
    cold.add(Heat);
    const warm = world.spawn(Heat({ value: 3 }));
    const points = world.query(Heat);
    const sorted = points.sortBy(Heat, (heat) => heat.value);

    world.defer(() => {
      world.defer(() => {
        const [heat] = points.select(Read(Heat)).tables()[0];
        world.defer(() => {
          points.tables()[0][0].value[0] = 7;
        });
        expect(heat.value[0]).toBe(7);
        expect(sorted.first).toBe(cold);
      });
      expect(sorted.first).toBe(warm);
    });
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
    expect([Hidden.storage, Heat.storage]).toEqual(['sparse', 'sparse']);
    points.forEach((point, i) => {
      point.add(Heat({ value: i }));
      if (i % 2 === 1) point.add(Hidden);
    });

    const visible: Entity[] = [];
    world.defer(() => {
      for (const [point, heat, { count, entities }] of world
        .query(Point, Heat, Not(Hidden))
        .tables()) {
        for (let row = 0; row < count; row++) {
          expect(heat.value[row]).toBe(point.x[row]);
          visible.push(entities[row]);
        }
      }
    });

    expect([Hidden.storage, Heat.storage]).toEqual(['table', 'table']);
    expect(members(visible)).toEqual(members(points.filter((_, i) => i % 2 === 0)));
    expect(points[3].get(Heat)).toEqual({ value: 3 });
    expect(points[3].has(Hidden)).toBe(true);

    // The walk held them in tables only while its query lived.
    world.reset();
    toggle(world.spawn(Point), Heat, Hidden);
    expect([Hidden.storage, Heat.storage]).toEqual(['sparse', 'sparse']);
  });

  it('brings a selected trait that moved to sparse storage back to share rows with table data', () => {
    const Point = trait({ x: 0 });
    const Heat = trait({ value: 0 });
    const points = Array.from({ length: 64 }, (_, i) => world.spawn(Point({ x: i })));
    for (let frame = 0; frame < 40; frame++) {
      for (const point of points) {
        point.add(Heat);
        point.remove(Heat);
      }
    }
    expect(Heat.storage).toBe('sparse');
    points.forEach((point, i) => {
      if (i % 2 === 0) point.add(Heat({ value: i }));
    });

    let rows = 0;
    world.query(Point, Heat).eachRow((point, heat, row) => {
      expect(heat.value[row]).toBe(point.x[row]);
      rows++;
    });

    expect(rows).toBe(32);
    expect(Heat.storage).toBe('table');
    expect(points[4].get(Heat)).toEqual({ value: 4 });
    expect(points[3].has(Heat)).toBe(false);
  });

  it('walks rows of a trait in sparse storage from inside another walk', () => {
    const Point = trait({ x: 0 });
    const Heat = trait({ value: 0 });
    const points = Array.from({ length: 8 }, (_, i) => world.spawn(Point({ x: i })));
    toggle(points[0], Heat);
    expect(Heat.storage).toBe('sparse');
    points.forEach((point) => point.add(Heat({ value: 1 })));

    let visited = 0;
    world.query(Point).each(() => {
      if (visited++ !== 0) return;
      world.query(Point, Heat).eachRow((point, heat, row) => {
        heat.value[row] += point.x[row];
      });
    });

    expect(points.map((point) => point.get(Heat)!.value)).toEqual([1, 2, 3, 4, 5, 6, 7, 8]);
    expect(Heat.storage).toBe('table');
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
            for (const [{ x }] of all.tables()) registry.register(x.buffer, 'positions');
          });
          for (let frame = 0; frame < 4; frame++) {
            for (const point of points) {
              point.remove(Active);
              point.add(Active);
            }
          }
          expect(Active.storage).toBe('sparse');
        })
      ).resolves.toBe(true);

      world.defer(() => {
        for (const [{ x }, { count }] of all.tables()) {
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

    toggle(world.spawn(), Point);
    expect(Point.storage).toBe('sparse');
    expect(() => world.defer(() => world.query(Point, Active).tables())).toThrow(/whole tables/);
    expect(Point.storage).toBe('sparse');
  });

  it('follows a sparse tag as entities become active and inactive', () => {
    const Position = trait({ x: 0 });
    const Active = trait().setStorage('sparse');
    const first = world.spawn(Position, Active);
    const second = world.spawn(Position);
    const active = world.query(Position, Active);
    const move = () => active.eachRow((position, row) => position.x[row]++);

    move();
    first.remove(Active);
    second.add(Active);
    move();
    const late = world.spawn(Position, Active);
    move();

    expect(first.get(Position)!.x).toBe(1);
    expect(second.get(Position)!.x).toBe(2);
    expect(late.get(Position)!.x).toBe(1);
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

  it('refuses columns that do not share a row', () => {
    const Position = trait({ x: 0 });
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

  it('keeps Read columns and records read-only in row callbacks and table tuples', () => {
    const Position = trait({ x: 0, y: f32(0), project: () => (x: number) => x });
    const Ref = trait(() => ({ value: 1 }));
    const query = world.query(Read(Position, Ref));

    expectTypeOf(() => {
      query.eachRow((position, refs, row) => {
        expectTypeOf(position.x).toEqualTypeOf<readonly number[]>();
        expectTypeOf(position.project[row](position.x[row])).toBeNumber();
        expectTypeOf(refs).toEqualTypeOf<readonly { readonly value: number }[]>();
        // @ts-expect-error Read also protects the field itself.
        position.x = [];
        // @ts-expect-error Read columns cannot be written by index.
        position.y[row] = 1;
      });
      world.defer(() => {
        const tables = query.tables();
        // @ts-expect-error The result belongs to the query.
        tables.pop();
        // @ts-expect-error Entries retain selection order.
        tables[0][0] = tables[0][0];
        for (const [position] of tables) {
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

  it('hands eachRow the column of a read trait', () => {
    const Position = trait({ x: 0 });
    const Velocity = trait({ x: 2 });
    const entity = world.spawn(Position({ x: 1 }), Velocity);

    world.query(Position, Read(Velocity)).eachRow((position, velocity, row) => {
      position.x[row] += velocity.x[row];
    });

    expect(entity.get(Position)!.x).toBe(3);
  });

  it.each(['table', 'sparse'] as const)(
    'passes the same world value between %s columns for the entire walk',
    (storage) => {
      const Position = trait({ x: 0 }).setStorage(storage);
      const Velocity = trait({ x: 2 }).setStorage(storage);
      const Time = trait({ delta: 1 }).setStorage(storage === 'table' ? 'sparse' : 'table');
      world.add(Time);
      const a = world.spawn(Position, Velocity);
      const b = world.spawn(Position, Velocity);
      const moving = world.query(Position, Read(Global(Time), Velocity));

      for (let step = 1; step <= 3; step++) {
        moving.eachRow((position, time, velocity, row) => {
          expectTypeOf(time).toEqualTypeOf<Readonly<{ delta: number }>>();
          expectTypeOf(velocity.x).toEqualTypeOf<readonly number[]>();
          expect(time.delta).toBe(step);
          position.x[row] += velocity.x[row] * time.delta;
          world.set(Time, { delta: step + 1 });
        });
      }
      expect([a.get(Position)!.x, b.get(Position)!.x]).toEqual([12, 12]);
    }
  );

  it('reads multiple world values on filtered rows and refreshes tuples on the next walk', () => {
    const Point = trait({ x: 0 });
    const Scale = trait({ factor: 2 });
    const Origin = trait({ xy: f32([1, 0]) });
    world.add(Scale, Origin);
    world.spawn(Point({ x: -1 }));
    world.spawn(Point({ x: 3 }));
    const positive = world
      .query(
        Point,
        Where(Point, (point) => point.x > 0)
      )
      .select(Read(Global(Origin), Point, Global(Scale)));
    const seen: number[] = [];
    const project = () =>
      positive.eachRow((origin, point, scale, row) => {
        seen.push((point.x[row] - origin.xy[0]) * scale.factor);
      });
    project();
    world.set(Origin, { xy: [2, 0] });
    project();
    expect(seen).toEqual([4, 2]);
  });

  it('rejects writes to a shared world record and lets the next walk read it again', () => {
    const Position = trait({ x: 0 });
    const Time = trait({ delta: 1 });
    world.add(Time);
    world.spawn(Position);
    const moving = world.query(Position, Read(Global(Time)));
    expect(() =>
      moving.eachRow((_, time) => {
        // @ts-expect-error A read-only world value also rejects assignment at runtime.
        time.delta = 5;
      })
    ).toThrow(TypeError);
    expect(world.get(Time)!.delta).toBe(1);
    world.set(Time, { delta: 2 });
    world.defer(() => expect(moving.tables()[0][1].delta).toBe(2));
  });

  it('keeps the outer world value across tables and nested walks', () => {
    const Position = trait({ x: 0 });
    const Time = trait({ delta: 1 }).setStorage('sparse');
    world.add(Time);
    world.spawn(Position);
    world.spawn(Position, trait());
    const moving = world.query(Position).select(Read(Global(Time)), Position);
    const seen: number[] = [];

    world.defer(() => {
      for (const [time, position, { count }] of moving.tables()) {
        expectTypeOf(time).toEqualTypeOf<Readonly<{ delta: number }>>();
        world.set(Time, { delta: 3 });
        world.defer(() => expect(moving.tables()[0][0].delta).toBe(3));
        moving.eachRow((inner, _, row) => {
          expect(inner.delta).toBe(3);
          expect(row).toBe(0);
        });
        for (let row = 0; row < count; row++) seen.push(position.x[row] + time.delta);
      }
    });
    expect(seen).toEqual([1, 1]);
    world.defer(() => expect(moving.tables()[0][0].delta).toBe(3));
  });

  it('reads a replaced world record on the next call without altering earlier tuples', () => {
    const Point = trait({ x: 0 });
    const Config = trait(() => ({ scale: 1 }));
    world.add(Config);
    world.spawn(Point);
    const points = world.query(Point, Read(Global(Config)));
    world.defer(() => {
      const first = points.tables();
      world.set(Config, { scale: 2 });
      expect(points.tables()[0][1].scale).toBe(2);
      expect(first[0][1].scale).toBe(1);
    });
    world.defer(() => expect(points.tables()[0][1].scale).toBe(2));
  });

  it('skips column walks while a world value or tag is missing without changing membership', () => {
    const Position = trait({ x: 1 });
    const Running = trait();
    const Config = trait(() => ({ scale: 2 }));
    const entity = world.spawn(Position);
    const moving = world.query(Read(Global(Running)), Position, Read(Global(Config)));
    const skipped = vi.fn();
    moving.eachRow(skipped);
    world.defer(() => expect(moving.tables()).toHaveLength(0));
    world.add(Running);
    moving.eachRow(skipped);
    world.defer(() => expect(moving.tables()).toHaveLength(0));
    expect(moving).toHaveLength(1);
    expect(skipped).not.toHaveBeenCalled();

    world.add(Config);
    moving.eachRow((position, config, row) => {
      expectTypeOf(config).toEqualTypeOf<Readonly<{ scale: number }>>();
      expect(config).toBe(world.get(Config));
      position.x[row] *= config.scale;
    });
    world.defer(() => {
      for (const [position, config, { count }] of moving.tables()) {
        for (let row = 0; row < count; row++) position.x[row] *= config.scale;
      }
    });
    expect(entity.get(Position)!.x).toBe(4);
    world.remove(Running);
    moving.eachRow(skipped);
    world.defer(() => expect(moving.tables()).toHaveLength(0));
    expect(skipped).not.toHaveBeenCalled();
  });

  it('refuses writable world traits in column walks', () => {
    const Position = trait({ x: 0 });
    const Time = trait({ delta: 1 });
    world.add(Time);
    world.spawn(Position);
    const moving = world.query(Position, Global(Time));

    expect(() => moving.eachRow(() => {})).toThrow(/R\(Global/);
    expect(() => world.defer(() => moving.tables())).toThrow(/R\(Global/);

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

  it('borrows tables in storage order and refreshes sorts even when the scope throws', () => {
    const first = world.spawn(Position({ x: 2 }));
    const second = world.spawn(Position({ x: 1 }));
    const sorted = world.query(Position).sortBy(Position, byX);
    expect(sorted.entities).toEqual([second, first]);

    expect(() =>
      world.defer(() => {
        const [position, table] = sorted.tables()[0];
        expect(table.entities).toEqual([first, second]);
        position.x[0] = 0;
        throw new Error('interrupted');
      })
    ).toThrow('interrupted');

    expect(() => sorted.tables()).toThrow(/world\.defer/);
    expect(sorted.entities).toEqual([first, second]);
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

  it('passes a world value in sorted order with or without selected columns', () => {
    const Time = trait({ delta: 2 });
    world.add(Time);
    world.spawn(Position({ x: 3 }));
    world.spawn(Position({ x: 1 }));
    const sorted = world.query(Position, Read(Global(Time))).sortBy(Position, byX);
    const seen: number[] = [];
    sorted.eachRow((position, time, row) => seen.push(position.x[row] * time.delta));
    sorted.select(Read(Global(Time))).eachRow((time, row) => seen.push(time.delta, row));
    expect(seen).toEqual([2, 6, 2, 1, 2, 0]);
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
