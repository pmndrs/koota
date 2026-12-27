import { beforeEach, describe, expect, expectTypeOf, it, vi } from 'vitest';
import { createWorld, trait, type Entity, type OrderedView, type SortKeySelector } from '../../src';
import { members } from '../utils/members';

describe('Query sortBy', () => {
  const world = createWorld();
  const Position = trait({ x: 0 });
  const byX: SortKeySelector<typeof Position> = (position) => position.x;
  beforeEach(() => world.reset());

  it('reads each key once and shares the cached view and its selections', () => {
    const Rank = trait({ value: 0 });
    const a = world.spawn(Position({ x: 2 }), Rank);
    const b = world.spawn(Position({ x: 1 }), Rank);
    const query = world.query(Position, Rank);
    const selector = vi.fn(byX);
    const sorted = query.sortBy(Position, selector);
    expectTypeOf(sorted).toEqualTypeOf<OrderedView<[typeof Position, typeof Rank]>>();
    expectTypeOf(sorted.entities).toEqualTypeOf<readonly Entity[]>();
    const entities = sorted.entities;
    expect(entities).toEqual([b, a]);
    expect(selector).toHaveBeenCalledTimes(2);
    expect(query.sortBy(Position, selector)).toBe(sorted);
    expect(sorted.entities).toBe(entities);
    expect(sorted.select(Rank).entities).toBe(entities);
    expect(members(query.toArray())).toEqual(members([a, b]));
    a.set(Rank, { value: 1 });
    sorted.select(Rank).each((rank) => rank.value++);
    expect(sorted.entities).toBe(entities);
    expect(selector).toHaveBeenCalledTimes(2);
    a.set(Position, { x: 0 });
    const values: number[] = [];
    sorted.select(Rank).each((rank) => values.push(rank.value));
    expect(values).toEqual([2, 1]);
    sorted.each((position) => expectTypeOf(position).toEqualTypeOf<{ x: number }>());
  });

  it('refreshes after key writes, membership changes, and emptying and refilling the query', () => {
    const query = world.query(Position);
    const sorted = query.sortBy(Position, byX);
    expect(sorted.entities).toEqual([]);
    const a = world.spawn(Position({ x: 2 }));
    const b = world.spawn(Position({ x: 1 }));
    expect(sorted.entities).toEqual([b, a]);
    a.set(Position, { x: 0 });
    expect(sorted.entities).toEqual([a, b]);
    query.each((position) => {
      position.x = -position.x;
    });
    expect(sorted.entities).toEqual([b, a]);
    b.remove(Position);
    expect(sorted.entities).toEqual([a]);
    a.destroy();
    expect(sorted.entities).toEqual([]);
    b.add(Position({ x: 3 }));
    const c = world.spawn(Position({ x: -1 }));
    expect(sorted.entities).toEqual([c, b]);
  });

  it('sorts fractional keys stably across storage pages in either direction', () => {
    const Point = trait({ xy: [0, 0], scale: 1 });
    const key: SortKeySelector<typeof Point> = (point) => point.xy.$1 * point.scale;
    const keyOf = (entity: Entity) => entity.get(Point)!.xy[1] * entity.get(Point)!.scale;
    const entities = Array.from({ length: 2050 }, (_, i) =>
      world.spawn(Point({ xy: [i, ((i * 7919) % 31) / 10 - 1.5], scale: 1 + (i % 3) }))
    );
    const query = world.query(Point);
    const sorted = query.sortBy(Point, key);
    const compare = (a: Entity, b: Entity) => keyOf(a) - keyOf(b);
    const expected = entities.slice().sort(compare);
    expect(sorted.entities).toEqual(expected);
    expect(query.sortBy(Point, (point) => -key(point)).entities).toEqual(
      entities.slice().sort((a, b) => compare(b, a))
    );
    query.each((point) => {
      point.xy.$1 = -point.xy.$1;
    });
    expected.sort(compare);
    expect(sorted.entities).toEqual(expected);
  });

  it('rejects NaN keys with assertions enabled', () => {
    world.spawn(Position({ x: NaN }));
    const sorted = world.query(Position).sortBy(Position, byX);
    expect(() => sorted.entities).toThrow('[SORT_KEY]');
  });

  it('keeps caches separate for different traits and selectors', () => {
    const Other = trait({ x: 0 });
    const a = world.spawn(Position({ x: 2 }), Other({ x: 0 }));
    const b = world.spawn(Position({ x: 1 }), Other({ x: 3 }));
    const query = world.query(Position, Other);
    const sorted = query.sortBy(Position, byX);
    const other = query.sortBy(Other, byX);
    expect(sorted.entities).toEqual([b, a]);
    expect(other.entities).toEqual([a, b]);
    expect(other).not.toBe(sorted);
    expect(query.sortBy(Position, (position) => -position.x).entities).toEqual([a, b]);
  });

  it('sorts keys from atomic trait values', () => {
    const Atomic = trait(() => ({ rank: 0 }));
    const a = world.spawn(Atomic({ rank: 2 }));
    const b = world.spawn(Atomic({ rank: 1 }));
    expect(world.query(Atomic).sortBy(Atomic, (value) => value.rank).entities).toEqual([b, a]);
  });

  it('passes undefined for a tag key and preserves the order of equal keys', () => {
    const Tag = trait();
    const entities = Array.from({ length: 9 }, () => world.spawn(Tag));
    const selector = vi.fn((_value: undefined) => 0);

    expect(world.query(Tag).sortBy(Tag, selector).entities).toEqual(entities);
    expect(selector.mock.calls).toEqual(entities.map(() => [undefined]));
  });

  it('shares manual invalidation with selections and keeps equal keys in their prior order', () => {
    const a = world.spawn(Position({ x: 2 }));
    const b = world.spawn(Position({ x: 1 }));
    let direction = 1;
    const sorted = world.query(Position).sortBy(Position, (position) => direction * position.x);
    expect(sorted.entities).toEqual([b, a]);
    direction = -1;
    expect(sorted.entities).toEqual([b, a]);
    sorted.select().invalidate();
    expect(sorted.entities).toEqual([a, b]);
    a.set(Position, { x: 1 });
    expect(sorted.entities).toEqual([a, b]);
  });

  it('stores the order in the rows at the next structural change, never on a read', () => {
    const Tag = trait();
    const a = world.spawn(Position({ x: 3 }));
    const b = world.spawn(Position({ x: 1 }));
    const c = world.spawn(Position({ x: 2 }));
    const query = world.query(Position);
    const sorted = query.sortBy(Position, byX);
    const stored = () => query.tables()[0][1].entities;

    // A read gives the order and leaves the rows where they are.
    expect(sorted.entities).toEqual([b, c, a]);
    expect(stored()).toEqual([a, b, c]);

    // A change elsewhere in the world is when the rows move.
    world.spawn(Tag);
    expect(stored()).toEqual([b, c, a]);
    expect(Array.from(query.tables()[0][0].x.slice(0, 3))).toEqual([1, 2, 3]);
    expect(a.get(Position)).toEqual({ x: 3 });
    const walked: number[] = [];
    sorted.each((position) => walked.push(position.x));
    expect(walked).toEqual([1, 2, 3]);

    // A key write puts the view back on its list until the next change.
    b.set(Position, { x: 4 });
    expect(sorted.entities).toEqual([c, a, b]);
    expect(stored()).toEqual([b, c, a]);
    world.spawn(Tag);
    expect(stored()).toEqual([c, a, b]);
  });
});
