import { afterEach, beforeEach, describe, expect, expectTypeOf, it, vi } from 'vitest';
import { access, createWorld, f32, f64, R, record, relation, trait, type World } from '../../src';

describe('float fields', () => {
  let world: World;

  beforeEach(() => {
    world = createWorld();
  });

  afterEach(() => {
    world.destroy();
  });

  it.each(['table', 'sparse'] as const)(
    'exposes typed columns and ordinary records in %s storage',
    (storage) => {
      const Body = trait({ position: f32([0.1, 2]), mass: f64(1 / 3), age: 0 }).setStorage(storage);
      const body = world.spawn(Body);
      const defaults = record(Body);
      expectTypeOf(defaults).toEqualTypeOf<{
        position: [number, number];
        mass: number;
        age: number;
      }>();
      expect(defaults).toEqual({ position: [Math.fround(0.1), 2], mass: 1 / 3, age: 0 });
      expect(body.get(Body)).toEqual(defaults);
      defaults.position[1] = -1;
      const bodies = world.query(Body);
      bodies.eachRow((columns, row) => {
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

  it('keeps cached walks and spawn defaults current when a table grows during iteration', () => {
    const Body = trait({ x: f32(1), velocity: f64([2, 3]) });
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

  it('compares writes in each at the precision of the stored value', () => {
    const Motion = trait({ x: f32(0.1), speed: f32([0.1, 0]) });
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

  it('requires numeric defaults with a fixed width', () => {
    // @ts-expect-error A tuple needs at least one number
    expect(() => f32([])).toThrow();
    // @ts-expect-error Mixed tuples need an ordinary column
    expect(() => f64([1, 'z'])).toThrow();
    // @ts-expect-error Pair data has no column
    expect(() => relation({ store: { weight: f32(0) } })).toThrow(/relation/);
    const Vector = trait({ xy: f32([0, 0]) });
    // @ts-expect-error The tuple width is fixed
    Vector({ xy: [0] });
  });
});
