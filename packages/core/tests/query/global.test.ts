import { afterEach, beforeEach, describe, expect, expectTypeOf, it, vi } from 'vitest';
import {
  createAdded,
  createChanged,
  createQuery,
  createWorld,
  Global,
  Not,
  Or,
  R,
  relation,
  Self,
  trait,
} from '../../src';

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

  it('reads a trait and a tag the world stores by entity id', () => {
    const Wind = trait({ x: 3 }).setStorage('sparse');
    const IsStormy = trait().setStorage('sparse');
    world.spawn(Position({ x: 1 }));
    const seen: number[] = [];
    const walk = () =>
      world
        .query(Position, Global(Wind), Global(IsStormy))
        .each((position, wind) => seen.push(position.x + wind.x));

    walk();
    world.add(Wind);
    walk();
    expect(seen).toEqual([]);

    world.add(IsStormy);
    walk();
    expect(seen).toEqual([4]);

    world.query(Position, Not(Global(IsStormy))).each(() => seen.push(0));
    expect(seen).toEqual([4]);
  });

  it('takes several traits and requires them all', () => {
    const Wind = trait({ x: 3 });
    world.add(Wind);
    world.spawn(Position);
    const seen: number[] = [];
    const step = () =>
      world.query(Position, Global(Wind, IsRunning, Time)).each((position, wind, time) => {
        expectTypeOf(wind).toEqualTypeOf<{ x: number }>();
        expectTypeOf(time).toEqualTypeOf<{ delta: number; elapsed: number }>();
        time.elapsed += time.delta;
        seen.push(position.x, wind.x, time.delta);
      });

    // The tag is one of the required traits and hands over nothing.
    step();
    expect(seen).toEqual([]);

    world.add(IsRunning);
    step();
    expect(seen).toEqual([0, 3, 0.5]);
    expect(world.get(Time)!.elapsed).toBe(0.5);
  });

  it('reads several traits as a Global of each', () => {
    const Wind = trait({ x: 3 });
    world.add(Wind, IsRunning);
    world.spawn(Position);
    const query = world.query(Position, R(Global(Wind, IsRunning, Time)));

    query.each((_, wind, time) => {
      expectTypeOf(wind).toEqualTypeOf<Readonly<{ x: number }>>();
      expectTypeOf(time).toEqualTypeOf<Readonly<{ delta: number; elapsed: number }>>();
      expect([wind.x, time.delta]).toEqual([3, 0.5]);
      expect(() => {
        (wind as { x: number }).x = 1;
      }).toThrow(TypeError);
    });

    const {
      globals: [wind, time],
      table: { count },
    } = query.tables()[0];
    expectTypeOf(wind).toEqualTypeOf<Readonly<{ x: number }>>();
    expect([wind.x, time.delta, count]).toEqual([3, 0.5, 1]);
  });

  describe('with no other terms', () => {
    it('visits the world once, however many entities there are', () => {
      const changed = vi.fn();
      world.onChange(Time, changed);
      const step = () =>
        world.query(Global(Time)).each((time) => {
          time.elapsed += time.delta;
        });

      step();
      expect(world.get(Time)!.elapsed).toBe(0.5);

      world.spawn();
      world.spawn(Position);
      step();
      expect(world.get(Time)!.elapsed).toBe(1);
      expect(changed).toHaveBeenCalledTimes(2);
    });

    it('writes one trait while it reads another', () => {
      const Dream = trait({ wake: 0 });
      const Config = trait(() => ({ steps: 0 }));
      world.add(Dream, Config);
      const configured = vi.fn();
      world.onChange(Config, configured);

      world.query(Global(Dream, Config), R(Global(Time))).each((dream, config, time) => {
        dream.wake += time.delta;
        config.steps++;
      });

      expect(world.get(Dream)!.wake).toBe(0.5);
      expect(world.get(Config)!.steps).toBe(1);
      expect(configured).toHaveBeenCalledTimes(1);
    });

    it('visits nothing while the world lacks a trait or a tag', () => {
      world.spawn(Position);
      const visit = vi.fn();
      const step = () => world.query(Global(IsRunning), R(Global(Time))).each(visit);

      step();
      expect(visit).not.toHaveBeenCalled();
      world.add(IsRunning);
      step();
      expect(visit).toHaveBeenCalledTimes(1);
      world.remove(Time);
      step();
      expect(visit).toHaveBeenCalledTimes(1);
    });

    it('names no entities', () => {
      const entity = world.spawn(Position);
      const clock = world.query(R(Global(Time)));
      const entered = vi.fn();
      world.onEnter([Global(Time)], entered);
      world.spawn(Position);

      expect(clock).toHaveLength(0);
      expect(clock.first).toBeUndefined();
      expect(world.queryFirst(Global(Time))).toBeUndefined();
      expect([...clock]).toEqual([]);
      expect(clock.has(entity)).toBe(false);
      expect(clock.tables()).toEqual([]);
      expect(entered).not.toHaveBeenCalled();

      clock.destroyAll();
      expect(entity.isAlive()).toBe(true);
      const visit = vi.fn();
      clock.select(Position).each(visit);
      expect(visit).not.toHaveBeenCalled();
    });

    it('is a different query from one that names every entity', () => {
      const a = world.spawn(Position);
      const b = world.spawn(IsRunning);
      const count = (query: { each(callback: () => void): unknown }) => {
        const visit = vi.fn();
        query.each(visit);
        return visit.mock.calls.length;
      };

      expect(count(world.query(Global(Time)))).toBe(1);
      expect(count(world.query(createQuery(Global(Time))))).toBe(1);
      expect(count(world.query())).toBe(2);
      expect(count(world.query(Global(Time), Self))).toBe(2);
      expect(count(world.query(Global(Time), Not(IsRunning)))).toBe(1);
      expect(world.query(Global(Time), Not(IsRunning)).first).toBe(a);
      expect(world.query(Global(Time), Self).toArray()).toEqual([a, b]);
    });

    it('leaves a tracking query that also reads the world alone', () => {
      const Added = createAdded();
      const entity = world.spawn(Position);
      const either = world.query(R(Global(Time)), Or(Added(Position), Added(Velocity)));
      expect(either.toArray()).toEqual([entity]);
    });

    it('applies structural changes when the walk ends and recovers when it throws', () => {
      const Holds = relation();
      const target = world.spawn();
      world.query(Global(Time)).each(() => {
        world.spawn(Position, Holds(target));
        expect(world.query(Position)).toHaveLength(0);
      });
      expect(world.query(Position)).toHaveLength(1);

      const broken = () =>
        world.query(Global(Time)).each(() => {
          throw new Error('broken');
        });
      expect(broken).toThrow('broken');
      // The walk closed its scope, so a spawn applies at once.
      world.spawn(Position);
      expect(world.query(Position)).toHaveLength(2);
    });

    it('nests in itself and in a walk of entities', () => {
      world.spawn(Position);
      world.spawn(Position);
      const seen: number[] = [];
      world.query(Position).each(() => {
        world.query(Global(Time)).each((outer) => {
          outer.elapsed++;
          world.query(Global(Time)).each((inner) => seen.push(inner.elapsed));
        });
      });
      expect(seen).toEqual([1, 2]);
    });
  });

  describe('inside Not', () => {
    const IsPaused = trait();

    function count(query: { each(callback: (...args: any[]) => void): unknown }) {
      const visit = vi.fn();
      query.each(visit);
      return visit.mock.calls.length;
    }

    it('walks only while the world lacks the trait and leaves the entities alone', () => {
      const entity = world.spawn(Position, Velocity({ x: 2 }));
      const step = () =>
        world.query(Position, Not(Global(IsPaused)), Velocity).each((position, velocity) => {
          expectTypeOf(velocity).toEqualTypeOf<{ x: number }>();
          position.x += velocity.x;
        });

      step();
      expect(entity.get(Position)!.x).toBe(2);

      world.add(IsPaused);
      step();
      expect(entity.get(Position)!.x).toBe(2);
      expect(world.query(Position, Not(Global(IsPaused)))).toHaveLength(1);
      // The same entities walk in a query that does not ask.
      expect(count(world.query(Position, Velocity))).toBe(1);

      world.remove(IsPaused);
      step();
      expect(entity.get(Position)!.x).toBe(4);
    });

    it('gates every kind of walk', () => {
      const Added = createAdded();
      const Sparse = trait({ x: 0 }).setStorage('sparse');
      const whileRunning = Not(Global(IsPaused));
      const entity = world.spawn(Position, Sparse);
      world.onChange(Position, () => {});
      const walks = () => [
        count(world.query(Position, whileRunning)),
        count(world.query(createQuery(Position, whileRunning))),
        count(world.query(Sparse, whileRunning)),
        count(world.query(Position, whileRunning).sortBy(Position, (position) => position.x)),
        count(world.query(R(Position, Global(Time)), whileRunning)),
        world.query(R(Position), whileRunning).tables().length,
      ];

      expect(walks()).toEqual([1, 1, 1, 1, 1, 1]);
      world.add(IsPaused);
      expect(walks()).toEqual([0, 0, 0, 0, 0, 0]);
      expect(count(world.query(Added(Position), whileRunning))).toBe(0);
      world.remove(IsPaused);
      entity.destroy();
      world.spawn(Position);
      expect(count(world.query(Added(Position), whileRunning))).toBe(1);
    });

    it('excludes the world when it holds any of several traits', () => {
      const IsOver = trait();
      const running = () => count(world.query(Not(Global(IsPaused, IsOver)), R(Global(Time))));

      expect(running()).toBe(1);
      world.add(IsOver);
      expect(running()).toBe(0);
      world.add(IsPaused);
      world.remove(IsOver);
      expect(running()).toBe(0);
    });

    it('names only the world, so each visits it once', () => {
      world.spawn(Position);
      const visit = vi.fn();
      const step = () => world.query(Not(Global(IsPaused))).each(visit);

      step();
      expect(visit.mock.calls).toEqual([[]]);
      expect(world.query(Not(Global(IsPaused)))).toHaveLength(0);
      world.add(IsPaused);
      step();
      expect(visit).toHaveBeenCalledTimes(1);
    });

    it('has no world to visit once it is destroyed', () => {
      const gone = createWorld();
      const query = gone.query(Not(Global(IsPaused)));
      expect(count(query)).toBe(1);
      gone.destroy();
      expect(count(query)).toBe(0);
    });

    it('mixes with traits of the entity in one Not', () => {
      const still = world.spawn(Position);
      world.spawn(Position, Velocity);
      const query = world.query(Position, Not(Velocity, Global(IsPaused)));

      expect(query.toArray()).toEqual([still]);
      expect(count(query)).toBe(1);
      world.add(IsPaused);
      expect(query.toArray()).toEqual([still]);
      expect(count(query)).toBe(0);
    });

    it('hands over no value, so get still finds an entity', () => {
      const entity = world.spawn(Position({ x: 3 }));
      expect(world.query(Position, Not(Global(IsPaused))).get(entity).x).toBe(3);
    });
  });

  it('is refused by modifiers that test entities', () => {
    const Added = createAdded();
    const Changed = createChanged();

    // @ts-expect-error An alternative is a trait, a relation or a term that tests entities.
    expect(() => Or(Position, Global(IsRunning))).toThrow(/WORLD_TERM/);
    // @ts-expect-error Read hands over a value and is no alternative either.
    expect(() => Or(Position, R(Global(Time)))).toThrow(/WORLD_TERM/);
    expect(() => Or(Position, Not(Global(IsRunning)))).toThrow(/WORLD_TERM/);
    expect(() => Or(Position, Not(Velocity, Global(IsRunning)))).toThrow(/WORLD_TERM/);
    // @ts-expect-error A tracking modifier takes traits and relations.
    expect(() => Added(Position, Global(Time))).toThrow(/WORLD_TERM/);
    // @ts-expect-error A tracking modifier takes traits and relations.
    expect(() => Changed(Global(Time))).toThrow(/WORLD_TERM/);
  });
});
