import { beforeEach, describe, expect, expectTypeOf, it } from 'vitest';
import {
  createAdded,
  createQuery,
  createWorld,
  Global,
  Index,
  Read,
  Self,
  system,
  trait,
  type DefinitionMeta,
  type World,
} from '../../src';
import { members } from '../utils/members';

const Position = trait({ x: 0, y: 0 });
const Velocity = trait({ x: 1, y: 2 });
const Time = trait({ delta: 0.5 });

describe('System', () => {
  let world: World;

  beforeEach(() => {
    world = createWorld();
    return () => world.destroy();
  });

  it('runs with the world and its arguments and returns the result', () => {
    const scale = system((given: World, factor: number, offset: number) => {
      expect(given).toBe(world);
      return factor * 2 + offset;
    });

    expectTypeOf(scale).parameters.toEqualTypeOf<[world: World, factor: number, offset: number]>();
    expectTypeOf(scale).returns.toEqualTypeOf<number>();
    expectTypeOf(scale.meta).toEqualTypeOf<DefinitionMeta | undefined>();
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

  it('decorates a method, which runs with its instance and the views of a system', () => {
    class Movement {
      speed: number;

      constructor(speed: number) {
        this.speed = speed;
      }

      update(delta: number) {
        return this.move(world, delta);
      }

      @system
      private move(world: World, delta: number) {
        const moving = world.query(Position, Read(Velocity));
        moving.each((position, velocity) => {
          position.x += velocity.x * this.speed * delta;
        });
        return moving;
      }
    }

    const entity = world.spawn(Position, Velocity);
    const walk = new Movement(1);
    const run = new Movement(3);

    const view = walk.update(2);
    expect(entity.get(Position)).toEqual({ x: 2, y: 0 });
    // Every instance runs the one system of the class.
    expect(run.update(2)).toBe(view);
    expect(entity.get(Position)).toEqual({ x: 8, y: 0 });
    expect(world.query(Position, Read(Velocity))).not.toBe(view);
  });

  it('keeps the walks of systems and plain code on one query apart', () => {
    const entities = [world.spawn(Position, Velocity), world.spawn(Position, Velocity)];
    const right = system((world: World) => {
      world.query(Position, Velocity, Self, Index).each((position) => {
        position.x += 1;
      });
    });
    const up = system((world: World) => {
      world.query(Position, Velocity, Self, Index).each((position, velocity, entity) => {
        position.y += velocity.y + entities.indexOf(entity);
      });
    });

    for (let frame = 0; frame < 3; frame++) {
      right(world);
      up(world);
      world.query(Position, Velocity, Self, Index).each((position, _, entity, index) => {
        position.x += index === entities.indexOf(entity) ? 10 : NaN;
      });
    }

    expect(entities.map((entity) => entity.get(Position))).toEqual([
      { x: 33, y: 6 },
      { x: 33, y: 9 },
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
    expect(entity.get(Position)).toEqual({ x: 1, y: 0 });
  });

  it('looks up a selected trait on a sorted system view', () => {
    const entity = world.spawn(Position, Velocity({ x: 3 }));
    const other = world.spawn(Position, Velocity({ x: 9 }));
    const byX = (position: { x: number }) => position.x;
    const select = (world: World) =>
      world.query(Position, Velocity).sortBy(Position, byX).select(Velocity);
    const first = system(select);
    const second = system(select);

    const view = first(world);
    const velocity = view.get(entity);
    expect(first(world)).toBe(view);
    expect(second(world).get(other).x).toBe(9);
    expect(velocity.x).toBe(3);
    expect(select(world).get(other).x).toBe(9);
    expect(velocity.x).toBe(3);
  });

  it('keeps selections with the system that made the view', () => {
    const moving = createQuery(Position, Velocity);
    const read = system((world) => world.query(moving));
    const view = read(world);
    const shared = world.query(moving);
    const select = system((world) => {
      expect(world.query(Position, Velocity)).not.toBe(view);
      return view.select(Position);
    });

    expect(select(world)).toBe(read(world).select(Position));
    expect(select(world)).not.toBe(shared.select(Position));
  });

  it('restores the enclosing view after a nested system returns or throws', () => {
    const shared = world.query(Position);
    const inner = system((world) => world.query(Position));
    const fail = system(() => {
      throw new Error('inner failed');
    });
    const outer = system((world) => {
      const view = world.query(Position);
      expect(inner(world)).not.toBe(view);
      expect(world.query(Position)).toBe(view);
      expect(() => fail(world)).toThrow('inner failed');
      expect(world.query(Position)).toBe(view);
      return view;
    });

    const view = outer(world);
    expect(view).not.toBe(shared);
    expect(outer(world)).toBe(view);
    expect(world.query(Position)).toBe(shared);
    expect(() => fail(world)).toThrow('inner failed');
    expect(world.query(Position)).toBe(shared);
  });

  it('shares the history of a tracking query across systems', () => {
    const Added = createAdded();
    const read = (world: World) => world.query(Added(Position)).toArray();
    const first = system(read);
    const second = system(read);

    expect(first(world)).toEqual([]);
    const entity = world.spawn(Position);
    expect(first(world)).toEqual([entity]);
    expect(second(world)).toEqual([]);
    expect(read(world)).toEqual([]);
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
});
