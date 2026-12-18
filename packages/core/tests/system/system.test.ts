import { beforeEach, describe, expect, expectTypeOf, it } from 'vitest';
import { createWorld, Global, Read, system, trait, type DefinitionMeta, type World } from '../../src';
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
});
