import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createWorld, trait, type Entity } from '../../src';

describe('destroy', () => {
  const Point = trait({ x: 0 });
  const Fixed = trait();
  let world: ReturnType<typeof createWorld>;

  beforeEach(() => {
    world = createWorld();
    // Two tables hold a Point.
    for (let i = 0; i < 6; i++) world.spawn(Point);
    for (let i = 0; i < 4; i++) world.spawn(Point, Fixed);
  });

  afterEach(() => {
    world.destroy();
  });

  it('destroys the count asked for among the matches and no other entity', () => {
    const points = world.query(Point);
    const other = world.spawn(Fixed);

    points.destroy(7);
    expect(points).toHaveLength(3);
    expect(other.isAlive()).toBe(true);

    points.destroy(0);
    expect(points).toHaveLength(3);
    for (const count of [-1, 0.5, NaN, Infinity]) {
      expect(() => points.destroy(count)).toThrow(RangeError);
    }

    // A count past the matches takes them all.
    points.destroy(1000);
    expect(points).toHaveLength(0);
    expect(other.isAlive()).toBe(true);
  });

  it('waits for the outermost scope to end', () => {
    const points = world.query(Point);

    world.defer(() => {
      points.destroy(4);
      expect(points).toHaveLength(10);
    });

    expect(points).toHaveLength(6);
  });

  it('takes only the matches of a sparse trait and tells the hooks', () => {
    const IsActive = trait().setStorage('sparse');
    const active = world
      .query(Point)
      .toArray()
      .filter((_, index) => index % 2 === 0);
    for (const entity of active) entity.add(IsActive);
    const removed: Entity[] = [];
    world.onRemove(Point, (entity) => removed.push(entity));

    world.query(Point, IsActive).destroy(3);

    expect(removed).toHaveLength(3);
    expect(removed.every((entity) => active.includes(entity))).toBe(true);
    expect(world.query(Point, IsActive)).toHaveLength(2);
    expect(world.query(Point)).toHaveLength(7);
  });

  it('leaves no sparse match behind on a row that is used again', () => {
    const IsActive = trait().setStorage('sparse');
    world.query(Point).add(IsActive);
    const active = world.query(Point, IsActive);

    world.query(Point).destroy(8);
    const fresh = Array.from({ length: 8 }, () => world.spawn(Point));

    expect(active).toHaveLength(2);
    expect(fresh.some((entity) => active.has(entity))).toBe(false);
  });
});
