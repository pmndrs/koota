import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  createWorld,
  trait,
  type ConfigurableTrait,
  type Entity,
  type Trait,
  type World,
} from '../../src';

// A production build reads and writes a trait by entity id alone, where the entity's world keeps
// it. Development builds find the world first.
vi.hoisted(() => {
  vi.stubGlobal('__KOOTA_ASSERTS__', false);
});

afterAll(() => {
  vi.unstubAllGlobals();
});

describe('access by entity with assertions disabled', () => {
  let world: World;
  let other: World;

  beforeEach(() => {
    world = createWorld();
    other = createWorld();
  });

  afterEach(() => {
    world.destroy();
    other.destroy();
  });

  /** Removes a trait from a living entity until its world stores the trait by entity id. */
  function toggle(entity: Entity, moving: Extract<ConfigurableTrait, Trait>) {
    for (let i = 0; i < 700; i++) {
      entity.remove(moving);
      entity.add(moving);
    }
  }

  it.each([
    ['fields', () => trait({ v: 0 })],
    ['a whole record', () => trait(() => ({ v: 0 }))],
  ])('reads and writes %s where each world keeps the trait', (_name, create) => {
    const Box = create();
    const Position = trait({ x: 0 });
    const moved = world.spawn(Position, Box);
    const bare = world.spawn(Position);
    const steady = other.spawn(Position, Box);
    toggle(moved, Box);
    // The trait left the tables of one world only.
    expect(world.query(Position).tables()).toHaveLength(1);
    expect(other.query(Position).tables()).toHaveLength(1);
    other.spawn(Position);
    expect(other.query(Position).tables()).toHaveLength(2);

    moved.set(Box, { v: 1 });
    steady.set(Box, { v: 2 });
    expect([moved.get(Box), steady.get(Box), bare.get(Box)]).toEqual([{ v: 1 }, { v: 2 }, undefined]);
    world.set(moved, Box, { v: 3 });
    other.set(steady, Box, (box: { v: number }) => ({ v: box.v + 2 }));
    expect([world.get(moved, Box), other.get(steady, Box)]).toEqual([{ v: 3 }, { v: 4 }]);
    expect([moved.has(Box), steady.has(Box), bare.has(Box)]).toEqual([true, true, false]);
    expect([world.has(moved, Box), other.has(steady, Box), world.has(bare, Box)]).toEqual([
      true,
      true,
      false,
    ]);
  });
});
