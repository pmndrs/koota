import { beforeEach, describe, expect, expectTypeOf, it } from 'vitest';
import { createWorld, f64, Global, Read, system, trait, type Entity, type World } from '../../src';
import { members } from '../utils/members';

const Position = trait({ x: 0, y: 0 });
const Velocity = trait({ x: 1, y: 2 });
const Time = trait({ delta: 0.5 });

describe('System', () => {
  let world: World;

  beforeEach(() => {
    world = createWorld();
  });

  it('runs with the world and its arguments and returns the result', () => {
    const scale = system((given: World, factor: number, offset: number) => {
      expect(given).toBe(world);
      return factor * 2 + offset;
    });

    expectTypeOf(scale).toEqualTypeOf<(world: World, factor: number, offset: number) => number>();
    expect(scale(world, 3, 1)).toBe(7);
  });

  it('walks its queries as a plain function does', () => {
    world.add(Time);
    const moving = world.spawn(Position, Velocity);
    const still = world.spawn(Position);

    const move = system((world: World) => {
      world.query(Position, Read(Velocity, Global(Time))).each((position, velocity, { delta }) => {
        position.x += velocity.x * delta;
        position.y += velocity.y * delta;
      });
    });
    move(world);
    move(world);

    expect(moving.get(Position)).toEqual({ x: 1, y: 2 });
    expect(still.get(Position)).toEqual({ x: 0, y: 0 });
    expect(members(world.query(Position, Velocity))).toEqual([moving]);
  });

  it('keeps the walks of systems and plain code on one query apart', () => {
    const entities = [world.spawn(Position, Velocity), world.spawn(Position, Velocity)];
    const right = system((world: World) => {
      world.query(Position, Velocity).each((position) => {
        position.x += 1;
      });
    });
    const up = system((world: World) => {
      world.query(Position, Velocity).each((position, velocity, entity) => {
        position.y += velocity.y + entities.indexOf(entity);
      });
    });

    for (let frame = 0; frame < 3; frame++) {
      right(world);
      up(world);
      world.query(Position, Velocity).each((position, _, entity, index) => {
        position.x += index === entities.indexOf(entity) ? 10 : NaN;
      });
    }

    expect(entities.map((entity) => entity.get(Position))).toEqual([
      { x: 33, y: 6 },
      { x: 33, y: 9 },
    ]);
  });

  it('passes the entity and the index to every callback that takes them', () => {
    const entities = [world.spawn(Position({ x: 5 })), world.spawn(Position({ x: 6 }))];
    const seen: unknown[][] = [];
    const walk = system((world: World, callback: (...args: any[]) => void) => {
      world.query(Position).each(callback);
    });

    // A callback that declares only the trait comes first, so the walk starts out passing less.
    walk(world, (position: { x: number }) => seen.push([position.x]));
    walk(world, (position: { x: number }, entity: Entity) => seen.push([position.x, entity]));
    walk(world, (_: unknown, entity: Entity, index: number) => seen.push([entity, index]));
    walk(world, (_: unknown, ...rest: unknown[]) => seen.push(rest));
    walk(world, (_: unknown, entity: Entity = 0 as Entity, index = -1) => seen.push([entity, index]));
    walk(world, function () {
      // oxlint-disable-next-line prefer-rest-params -- The arguments object is what is tested.
      seen.push([arguments[1], arguments[2]]);
    });

    expect(seen).toEqual([
      [5],
      [6],
      [5, entities[0]],
      [6, entities[1]],
      [entities[0], 0],
      [entities[1], 1],
      [entities[0], 0],
      [entities[1], 1],
      [entities[0], 0],
      [entities[1], 1],
      [entities[0], 0],
      [entities[1], 1],
    ]);
  });

  it('gives a selection inside a system the selected traits', () => {
    const entity = world.spawn(Position({ x: 1 }), Velocity);
    const read = system((world: World) => {
      let sum = 0;
      const moving = world.query(Position, Velocity);
      moving.select(Velocity).each((velocity) => (sum += velocity.y));
      moving
        .select(Position, Velocity)
        .each((position, velocity) => (sum += position.x + velocity.x));
      return sum;
    });

    expect(read(world)).toBe(4);
    expect(read(world)).toBe(4);
    expect(entity.get(Position)).toEqual({ x: 1, y: 0 });
  });

  it('nests systems and still runs after one throws', () => {
    world.spawn(Position);
    let fail = true;
    const inner = system((world: World) => {
      world.query(Position).each((position) => {
        position.y += 1;
      });
      if (fail) throw new Error('inner failed');
    });
    const outer = system((world: World) => {
      world.query(Position).each((position) => {
        position.x += 1;
      });
      inner(world);
    });

    expect(() => outer(world)).toThrow('inner failed');
    fail = false;
    outer(world);

    expect(world.queryFirst(Position)!.get(Position)).toEqual({ x: 2, y: 2 });
  });

  it('runs in every world and after a reset', () => {
    const other = createWorld();
    const count = system((world: World) => {
      let rows = 0;
      world.query(Position).each(() => rows++);
      return rows;
    });
    world.spawn(Position);
    other.spawn(Position);
    other.spawn(Position);

    expect([count(world), count(other)]).toEqual([1, 2]);
    world.reset();
    expect(count(world)).toBe(0);
    world.spawn(Position);
    expect([count(world), count(other)]).toEqual([1, 2]);
    other.destroy();
  });

  it('hands out the tables of a system until it returns', () => {
    const Mass = trait({ value: f64(1) });
    for (let i = 0; i < 8; i++) world.spawn(Mass({ value: i }));
    const sum = system((world: World) => {
      let total = 0;
      for (const [mass, { count }] of world.query(Mass).tables()) {
        for (let row = 0; row < count; row++) total += mass.value[row];
      }
      return total;
    });

    expect(sum(world)).toBe(28);
    world.spawn(Mass({ value: 2 }));
    expect(sum(world)).toBe(30);
  });

  describe('storage', () => {
    // Churn sends a trait to sparse storage. Then it settles on every point.
    function settleHeat() {
      const Heat = trait({ value: 0 });
      const points = Array.from({ length: 64 }, () => world.spawn(Position));
      for (let frame = 0; frame < 40; frame++) {
        for (const point of points) {
          point.add(Heat);
          point.remove(Heat);
        }
      }
      for (const point of points) point.add(Heat({ value: 1 }));
      expect(Heat.storage).toBe('sparse');
      const warm = system((world: World) => {
        world.query(Position, Heat).each((position, heat) => {
          position.x += heat.value;
        });
      });
      return { Heat, points, warm };
    }

    it('lets a trait return to tables at the end of a system in a world at rest', () => {
      const { Heat, points, warm } = settleHeat();
      for (let frame = 0; frame < 10_000; frame++) warm(world);

      expect(Heat.storage).toBe('table');
      expect(points[63].get(Position)!.x).toBe(10_000);
    });

    it('leaves tables taken outside a system alone until a row moves', () => {
      const { Heat, warm } = settleHeat();
      const [held, { count }] = world.query(Position).tables()[0];
      for (let frame = 0; frame < 10_000; frame++) warm(world);

      expect(Heat.storage).toBe('sparse');
      expect(count).toBe(64);
      expect(held.x[63]).toBe(10_000);

      world.spawn();
      warm(world);
      expect(Heat.storage).toBe('table');
    });
  });
});
