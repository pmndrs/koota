import { afterEach, beforeEach, describe, expect, expectTypeOf, it, vi } from 'vitest';
import { createWorld, Global, R, Read, trait, type WalkRecord } from '../../src';

const Position = trait({ x: 0 });
const Velocity = trait({ x: 1 });
const Time = trait({ delta: 0 });

describe('Read', () => {
  let world: ReturnType<typeof createWorld>;

  beforeEach(() => {
    world = createWorld();
  });

  afterEach(() => {
    world.destroy();
  });

  it('requires the trait and hands each a value that cannot be written', () => {
    const moving = world.spawn(Position({ x: 1 }), Velocity({ x: 2 }));
    world.spawn(Position({ x: 5 }));

    const query = world.query(Position, Read(Velocity));
    expect(query).toHaveLength(1);

    query.each((position, velocity) => {
      expectTypeOf(velocity).toEqualTypeOf<Readonly<WalkRecord<typeof Velocity>>>();
      position.x += velocity.x;
    });
    expect(moving.get(Position)!.x).toBe(3);

    expect(() =>
      query.each((_, velocity) => {
        (velocity as { x: number }).x = 9;
      })
    ).toThrow(TypeError);
    expect(moving.get(Velocity)!.x).toBe(2);
  });

  it('is also exported as R', () => {
    expect(R(Velocity)).toBe(Read(Velocity));
  });

  it('takes several terms and hands them over in the order given', () => {
    world.add(Time({ delta: 2 }));
    const moving = world.spawn(Position({ x: 1 }), Velocity({ x: 3 }));
    world.spawn(Position({ x: 5 }));
    const seen: number[] = [];

    const query = world.query(R(Position, Global(Time), Velocity));
    expect(query).toHaveLength(1);

    query.each((position, time, velocity, entity) => {
      expectTypeOf(position).toEqualTypeOf<Readonly<WalkRecord<typeof Position>>>();
      expectTypeOf(time).toEqualTypeOf<Readonly<{ delta: number }>>();
      expectTypeOf(velocity).toEqualTypeOf<Readonly<WalkRecord<typeof Velocity>>>();
      seen.push(position.x, time.delta, velocity.x, entity);
    });

    expect(seen).toEqual([1, 2, 3, moving]);
  });

  it('reports changes to the traits it writes and none to one it only reads', () => {
    const Mesh = trait(() => ({ visible: true }));
    const entity = world.spawn(Mesh, Position);
    const meshChanged = vi.fn();
    const positionChanged = vi.fn();
    world.onChange(Mesh, meshChanged);
    world.onChange(Position, positionChanged);

    world.query(Read(Mesh), Position).each((mesh, position) => {
      // A stored object cannot be guarded, so a write through it lands and goes unnoticed.
      (mesh as { visible: boolean }).visible = false;
      position.x = 4;
    });

    expect(meshChanged).not.toHaveBeenCalled();
    expect(positionChanged).toHaveBeenCalledTimes(1);
    expect(positionChanged.mock.calls[0][0]).toBe(entity);
  });

  it('reads a world trait once, before the first row', () => {
    world.add(Time({ delta: 2 }));
    world.spawn(Position);
    world.spawn(Position);
    const seen: number[] = [];

    world.query(Position, Read(Global(Time))).each((_, time) => {
      expectTypeOf(time).toEqualTypeOf<Readonly<{ delta: number }>>();
      seen.push(time.delta);
      world.set(Time, { delta: 8 });
    });

    expect(seen).toEqual([2, 2]);
    expect(world.get(Time)!.delta).toBe(8);
  });
});
