import { afterEach, beforeEach, describe, expect, expectTypeOf, it, vi } from 'vitest';
import { createWorld, f32, Global, trait } from '../../src';

const Position = trait({ x: 0 });
const Velocity = trait({ x: 1 });
const Time = trait({ delta: 0, elapsed: 0 });
const IsRunning = trait();

describe('Global', () => {
  let world: ReturnType<typeof createWorld>;

  beforeEach(() => {
    world = createWorld();
    world.add(Time({ delta: 0.5 }));
  });

  afterEach(() => {
    world.destroy();
  });

  it('hands each the value the world holds, in query order', () => {
    const a = world.spawn(Position({ x: 1 }), Velocity({ x: 2 }));
    const b = world.spawn(Position({ x: 10 }), Velocity({ x: 4 }));
    const moving = world.query(Position, Global(Time), Velocity);

    moving.each((position, time, velocity) => {
      expectTypeOf(time).toEqualTypeOf<{ delta: number; elapsed: number }>();
      position.x += velocity.x * time.delta;
    });

    // Global selects data and leaves the matching entities alone.
    expect(moving).toHaveLength(2);
    expect(a.get(Position)!.x).toBe(2);
    expect(b.get(Position)!.x).toBe(12);
  });

  it('writes to the world like any other trait and reports one change per walk', () => {
    world.spawn(Position);
    world.spawn(Position);
    const changed = vi.fn();
    world.onChange(Time, changed);

    world.query(Position, Global(Time)).each((_, time) => {
      time.elapsed += time.delta;
    });

    expect(world.get(Time)!.elapsed).toBe(1);
    expect(changed).toHaveBeenCalledTimes(1);
  });

  it('shares a typed world tuple immediately and reports its changes once', () => {
    const Total = trait({ xy: f32([0, 0]) });
    world.add(Total);
    world.spawn(Position({ x: 2 }));
    world.spawn(Position({ x: 3 }));
    const changed = vi.fn();
    world.onChange(Total, changed);

    world.query(Position, Global(Total)).each((position, { xy }) => {
      xy[0] += position.x;
      expect(world.get(Total)!.xy[0]).toBe(xy[0]);
      expect(changed).not.toHaveBeenCalled();
    });

    expect(world.get(Total)!.xy).toEqual([5, 0]);
    expect(changed).toHaveBeenCalledTimes(1);
  });

  it('hands over the stored value of a trait made from a callback', () => {
    const Config = trait(() => ({ gravity: 9.8 }));
    world.add(Config);
    world.spawn(Position);

    let seen: unknown;
    world.query(Position, Global(Config)).each((_, config) => {
      seen = config;
    });

    expect(seen).toBe(world.get(Config));
  });

  it('walks nothing while the world does not hold the trait', () => {
    world.spawn(Position);
    world.remove(Time);
    const seen: number[] = [];
    const walk = () => world.query(Position, Global(Time)).each((_, time) => seen.push(time.delta));

    walk();
    expect(seen).toEqual([]);

    world.add(Time({ delta: 3 }));
    walk();
    expect(seen).toEqual([3]);
  });

  it('walks only while the world holds a tag, which adds no argument', () => {
    const entity = world.spawn(Position({ x: 1 }), Velocity({ x: 2 }));
    const step = () =>
      world.query(Position, Global(IsRunning), Velocity).each((position, velocity) => {
        position.x += velocity.x;
      });

    step();
    expect(entity.get(Position)!.x).toBe(1);

    world.add(IsRunning);
    step();
    expect(entity.get(Position)!.x).toBe(3);
  });
});
