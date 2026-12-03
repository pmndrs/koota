import { afterEach, beforeEach, describe, expect, expectTypeOf, it, vi } from 'vitest';
import { createQuery, createWorld, Global, trait, type Entity } from '../../src';

const Position = trait({ x: 0 });
const Velocity = trait({ x: 1 });
const Time = trait({ delta: 0, elapsed: 0 });
const IsMoving = trait();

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

    world.query(Position, Global(Time), Velocity).each((position, time, velocity, entity) => {
      expectTypeOf(time).toEqualTypeOf<Readonly<{ delta: number; elapsed: number }>>();
      expectTypeOf(entity).toEqualTypeOf<Entity>();
      position.x += velocity.x * time.delta;
    });

    expect(a.get(Position)!.x).toBe(2);
    expect(b.get(Position)!.x).toBe(12);
  });

  it('does not filter the entities of the query', () => {
    const moving = world.spawn(Position, IsMoving);
    world.spawn(Position);

    expect(world.query(Position, Global(Time))).toHaveLength(2);
    expect(world.query(Position, IsMoving, Global(Time)).toArray()).toEqual([moving]);
    // The world's own entity holds Time and is not a result.
    expect(world.query(Time, Global(Time))).toHaveLength(0);
  });

  it('reads the value again for every walk', () => {
    world.spawn(Position);
    const seen: number[] = [];
    const walk = () => world.query(Position, Global(Time)).each((_, time) => seen.push(time.delta));

    walk();
    world.set(Time, { delta: 2 });
    walk();

    expect(seen).toEqual([0.5, 2]);
  });

  it('works through select, a defined query and a nested walk', () => {
    world.spawn(Position({ x: 1 }));
    world.spawn(Position({ x: 2 }));
    const withTime = createQuery(Position, Global(Time));
    const pairs: number[] = [];

    world.query(withTime).each((position, time) => {
      world
        .query(Position)
        .select(Global(Time), Position)
        .each((inner, other) => {
          pairs.push(position.x * 10 + other.x + time.delta + inner.delta);
        });
    });

    expect(pairs.sort((a, b) => a - b)).toEqual([12, 13, 22, 23]);
  });

  it('hands over the stored value of a trait made from a callback', () => {
    const Config = trait(() => ({ gravity: 9.8 }));
    world.add(Config);
    world.spawn(Position);
    const stored = world.get(Config);

    let seen: unknown;
    world.query(Position, Global(Config)).each((_, config) => {
      expectTypeOf(config).toEqualTypeOf<{ gravity: number }>();
      seen = config;
    });

    expect(seen).toBe(stored);
  });

  it('leaves the world trait out of change detection', () => {
    world.spawn(Position);
    const timeChanged = vi.fn();
    const positionChanged = vi.fn();
    world.onChange(Time, timeChanged);
    world.onChange(Position, positionChanged);

    world.query(Position, Global(Time)).each((position, time) => {
      position.x += time.delta;
    });

    expect(positionChanged).toHaveBeenCalledTimes(1);
    expect(timeChanged).not.toHaveBeenCalled();
  });

  it('throws when the world does not hold the trait and leaves the world usable', () => {
    const entity = world.spawn(Position);
    world.remove(Time);

    expect(() => world.query(Position, Global(Time)).each(() => {})).toThrow(/GLOBAL_MISSING/);

    entity.add(Velocity);
    expect(entity.has(Velocity)).toBe(true);
    world.add(Time({ delta: 3 }));
    let delta = 0;
    world.query(Position, Global(Time)).each((_, time) => (delta = time.delta));
    expect(delta).toBe(3);
  });

  it('refuses a tag', () => {
    // @ts-expect-error A tag has no value to hand over.
    expect(() => Global(IsMoving)).toThrow(/GLOBAL_TRAIT/);
  });
});
