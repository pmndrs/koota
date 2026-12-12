import { afterEach, beforeEach, describe, expect, expectTypeOf, it, vi } from 'vitest';
import {
  $trait,
  access,
  createWorld,
  f16,
  f32,
  f64,
  i8,
  i16,
  i32,
  R,
  record,
  relation,
  trait,
  typed,
  u8,
  u16,
  u32,
  type World,
} from '../../src';

describe('numeric fields', () => {
  let world: World;

  beforeEach(() => {
    world = createWorld();
  });

  afterEach(() => {
    world.destroy();
  });

  it('applies a numeric type to all fields without changing the input defaults', () => {
    const defaults = { x: 0.1, y: 0, size: [2, 4] } as const;
    const Rect = trait(f32(defaults));
    const rect = world.spawn(Rect({ y: 1 }));
    expectTypeOf(record(Rect)).toEqualTypeOf<{ x: number; y: number; size: [number, number] }>();
    world.query(Rect).eachRow(({ x, y, size }, row) => {
      expectTypeOf(x).toEqualTypeOf<Float32Array<ArrayBuffer>>();
      expectTypeOf(size).toEqualTypeOf<Float32Array<ArrayBuffer>>();
      expect(y).toBeInstanceOf(Float32Array);
      y[row] += size[row * 2];
    });
    expect(rect.get(Rect)).toEqual({ x: Math.fround(0.1), y: 3, size: [2, 4] });
    expect(defaults).toEqual({ x: 0.1, y: 0, size: [2, 4] });
  });

  it.each(['table', 'sparse'] as const)(
    'exposes typed columns and ordinary records in %s storage',
    (storage) => {
      const Body = trait({
        ...typed,
        position: f32([0.1, 2]),
        mass: f64(1 / 3),
        age: 0,
      }).setStorage(storage);
      const body = world.spawn(Body);
      const defaults = record(Body);
      expectTypeOf(defaults).toEqualTypeOf<{
        position: [number, number];
        mass: number;
        age: number;
      }>();
      expect(defaults).toEqual({ position: [Math.fround(0.1), 2], mass: 1 / 3, age: 0 });
      expect($trait in defaults).toBe(false);
      expect(body.get(Body)).toEqual(defaults);
      defaults.position[1] = -1;
      const bodies = world.query(Body);
      bodies.eachRow((columns, row) => {
        expectTypeOf<keyof typeof columns>().toEqualTypeOf<'position' | 'mass' | 'age'>();
        expect($trait in columns).toBe(false);
        expectTypeOf(columns.position).toEqualTypeOf<Float32Array<ArrayBuffer>>();
        expectTypeOf(columns.mass).toEqualTypeOf<Float64Array<ArrayBuffer>>();
        expectTypeOf(columns.age).toEqualTypeOf<number[]>();
        expect(columns.position).toBeInstanceOf(Float32Array);
        expect(columns.mass).toBeInstanceOf(Float64Array);
        expect(Array.isArray(columns.age)).toBe(true);
        columns.position[2 * row + 1] += columns.mass[row];
      });
      const read = access(Body);
      expect(read.read(world, body).position[1]).toBe(Math.fround(2 + 1 / 3));
      body.set(Body, { position: [0.2, 1] });
      expect(body.get(Body)).toEqual({ position: [Math.fround(0.2), 1], mass: 1 / 3, age: 0 });

      const others = Array.from({ length: 1100 }, (_, i) =>
        world.spawn(Body({ position: [i, i + 1] }))
      );
      bodies.each((body) => {
        body.position[1] += body.mass;
      });
      bodies.eachRow((columns, row) => {
        columns.position[2 * row + 1]++;
      });
      expect(others.map((entity) => entity.get(Body)!.position[1])).toEqual(
        others.map((_, i) => Math.fround(Math.fround(i + 1 + 1 / 3) + 1))
      );
    }
  );

  it('accepts the trait symbol directly and keeps it out of entity data', () => {
    const Position = trait({ [$trait]: true, x: f64(0), y: f64(0) });
    const point = world.spawn(Position({ x: 3, y: 4 }));
    world.query(Position).each((position) => {
      expectTypeOf(position).toEqualTypeOf<{ x: number; y: number }>();
      expect($trait in position).toBe(false);
      position.x += position.y;
    });
    expect(point.get(Position)).toEqual({ x: 7, y: 4 });
  });

  it.each(['table', 'sparse'] as const)(
    'stores signed and unsigned integers in %s storage',
    (storage) => {
      const Sprite = trait(
        i8({ depth: 128 }),
        u8({ color: [255, 0, 0, 255] }),
        i16({ offset: [0, 0] }),
        u16({ tile: -1 }),
        i32({ layer: 0 }),
        u32({ mask: -1 })
      ).setStorage(storage);
      const sprite = world.spawn(Sprite({ offset: [-1.5, 32768] }));
      expect(record(Sprite).mask).toBe(0xffffffff);
      world.query(Sprite).eachRow((columns, row) => {
        expectTypeOf(columns.depth).toEqualTypeOf<Int8Array<ArrayBuffer>>();
        expectTypeOf(columns.color).toEqualTypeOf<Uint8Array<ArrayBuffer>>();
        expectTypeOf(columns.offset).toEqualTypeOf<Int16Array<ArrayBuffer>>();
        expectTypeOf(columns.tile).toEqualTypeOf<Uint16Array<ArrayBuffer>>();
        expectTypeOf(columns.layer).toEqualTypeOf<Int32Array<ArrayBuffer>>();
        expectTypeOf(columns.mask).toEqualTypeOf<Uint32Array<ArrayBuffer>>();
        columns.color[4 * row + 1] = 257;
        columns.layer[row] = 0x80000000;
      });
      expect(sprite.get(Sprite)).toEqual({
        depth: -128,
        color: [255, 1, 0, 255],
        offset: [-1, -32768],
        tile: 65535,
        layer: -2147483648,
        mask: 0xffffffff,
      });
    }
  );

  it('only reports changes when the stored integer changes', () => {
    const Frame = trait({ ...typed, index: u8(255), offset: i16([0, -1]) });
    const sprite = world.spawn(Frame);
    const changed = vi.fn();
    world.onChange(Frame, changed);
    world.query(Frame).each((frame) => {
      frame.index = -1;
      frame.offset = [0.5, 65535];
    });
    expect(changed).not.toHaveBeenCalled();
    world.query(Frame).each((frame) => {
      frame.index++;
    });
    expect(changed).toHaveBeenCalledExactlyOnceWith(sprite);
    expect(sprite.get(Frame)).toEqual({ index: 0, offset: [0, -1] });
  });

  it.skipIf(typeof Float16Array === 'undefined')(
    'stores half-precision values in Float16Array columns',
    () => {
      const UV = trait(f16({ xy: [0.1, 0] }));
      const point = world.spawn(UV);
      world.query(UV).eachRow((columns, row) => {
        expectTypeOf(columns.xy).toEqualTypeOf<Float16Array<ArrayBuffer>>();
        expect(columns.xy).toBeInstanceOf(Float16Array);
        columns.xy[row * 2 + 1] = 0.2;
      });
      expect(point.get(UV)!.xy).toEqual(Array.from(new Float16Array([0.1, 0.2])));
    }
  );

  it('keeps cached walks and spawn defaults current when a table grows during iteration', () => {
    const Body = trait(f32({ x: 1 }), f64({ velocity: [2, 3] }));
    const Active = trait();
    const first = world.spawn(Body, Active);
    const second = world.spawn(Body({ x: 7 }), Active);
    world.spawn(Body, Active);
    world.spawn(Body, Active);
    const bodies = world.query(Body);
    const active = world.query(R(Body), Active);
    active.eachRow(() => {});
    bodies.eachRow(() => {});
    bodies.each((body, entity) => {
      if (entity === first) world.spawn(Body, Active);
      body.x++;
      body.velocity[1]++;
    });
    expect(first.get(Body)).toEqual({ x: 2, velocity: [2, 4] });
    expect(second.get(Body)).toEqual({ x: 8, velocity: [2, 4] });
    const last = world.spawn(Body({ x: 16 }), Active);
    const xs: number[] = [];
    active.eachRow((body, row) => xs.push(body.x[row]));
    expect(xs.sort((a, b) => a - b)).toEqual([1, 2, 2, 2, 8, 16]);
    first.remove(Active);
    expect(first.get(Body)).toEqual({ x: 2, velocity: [2, 4] });
    expect(last.get(Body)).toEqual({ x: 16, velocity: [2, 3] });
  });

  it('reads fresh columns when a new world reuses a table', () => {
    const Position = trait(f64({ x: 0 }));
    // Give the next world several tables to reuse, including its own empty table.
    world.spawn(Position);
    world.spawn(Position, trait());
    world.spawn(Position, trait());
    world.query(Position).each((p) => {
      p.x++;
    });
    world.destroy();

    world = createWorld();
    const point = world.spawn(Position({ x: 10 }));
    world.query(Position).each((p) => {
      p.x++;
    });
    world.query(Position).eachRow(({ x }, row) => {
      expect(x[row]).toBe(11);
    });
    expect(point.get(Position)).toEqual({ x: 11 });
  });

  it.each(['table', 'sparse'] as const)(
    'tracks full precision scalar and tuple writes in %s storage',
    (storage) => {
      const Motion = trait(f64({ x: 1, speed: [1, 0] })).setStorage(storage);
      const moving = world.spawn(Motion);
      const changed = vi.fn();
      world.onChange(Motion, changed);
      const motions = world.query(Motion);
      motions.each((motion) => {
        motion.x += Number.EPSILON;
      });
      expect(changed).toHaveBeenCalledExactlyOnceWith(moving);
      motions.each((motion) => {
        motion.x = 1 + Number.EPSILON;
        motion.speed[0] = 1;
      });
      expect(changed).toHaveBeenCalledTimes(1);
      motions.each((motion) => {
        motion.speed[0] += Number.EPSILON;
      });
      expect(changed).toHaveBeenCalledTimes(2);
    }
  );

  it('compares writes in each at the precision of the stored value', () => {
    const Motion = trait(f32({ x: 0.1, speed: [0.1, 0] }));
    const moving = world.spawn(Motion);
    const changed = vi.fn();
    world.onChange(Motion, changed);
    world.query(Motion).each((motion) => {
      motion.x = 0.1;
      motion.speed[0] = 0.1;
    });
    expect(changed).not.toHaveBeenCalled();
    world.query(Motion).each((motion) => {
      motion.speed[1] = 0.2;
    });
    expect(changed).toHaveBeenCalledExactlyOnceWith(moving);
    expect(moving.get(Motion)!.speed[1]).toBe(Math.fround(0.2));
  });

  it('rejects ambiguous groups and unmarked descriptors', () => {
    expect(() => trait(f32({ x: 0 }), f64({ x: 1 }))).toThrow(/Duplicate trait field/);
    // @ts-expect-error A descriptor literal needs the marker first
    expect(() => trait({ x: f32(0) })).toThrow(/\.\.\.typed/);
    // @ts-expect-error Each group with descriptors needs its own marker
    expect(() => trait({ x: f32(0) }, f64({ y: 0 }))).toThrow(/\.\.\.typed/);
    // @ts-expect-error A preceding group cannot supply the marker either
    expect(() => trait(f64({ y: 0 }), { x: f32(0) })).toThrow(/\.\.\.typed/);
    // @ts-expect-error A trait factory cannot be combined with schema fields
    expect(() => trait(() => ({ x: 0 }), u8({ y: 1 }))).toThrow(/factory/);
  });

  it('requires numeric defaults with a fixed width', () => {
    // @ts-expect-error All fields need numeric defaults
    expect(() => u8({ red: 0, blue: 'blue' })).toThrow();
    // @ts-expect-error A tuple needs at least one number
    expect(() => f32({ xy: [] })).toThrow();
    // @ts-expect-error Mixed tuples need an ordinary column
    expect(() => f64({ xy: [1, 'z'] })).toThrow();
    // @ts-expect-error Pair data has no column
    expect(() => relation({ store: f32({ weight: 0 }) })).toThrow(/relation/);
    const Vector = trait(f32({ xy: [0, 0] }));
    // @ts-expect-error The tuple width is fixed
    Vector({ xy: [0] });
  });
});
