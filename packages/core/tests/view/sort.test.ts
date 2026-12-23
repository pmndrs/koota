import { beforeEach, describe, expect, expectTypeOf, it } from 'vitest';
import { createWorld, Index, Row, Self, trait, type Entity, type QueryView } from '../../src';
import { members } from '../utils/members';

describe('Sorted query views', () => {
  const world = createWorld();
  const Position = trait({ x: 0 });
  const ascending = (a: Entity, b: Entity) => a.get(Position)!.x - b.get(Position)!.x;
  // Orders a Position query by x through a comparator or a key selector.
  const orderByX = (query: QueryView<[typeof Position]>, method: 'sort' | 'sortBy') =>
    method === 'sort'
      ? query.sort(ascending, [Position])
      : query.sortBy(Position, (position) => position.x);
  beforeEach(() => world.reset());

  it('shares the cached read-only entity array across sorted selections', () => {
    const a = world.spawn(Position({ x: 2 }));
    const b = world.spawn(Position({ x: 1 }));
    const query = world.query(Position);
    const sorted = query.sort(ascending, [Position]);
    const entities = sorted.entities;

    expectTypeOf(entities).toEqualTypeOf<readonly Entity[]>();
    expect(Array.isArray(entities)).toBe(true);
    expect(entities).toEqual([b, a]);
    expect(sorted.entities).toBe(entities);
    expect(sorted.select().entities).toBe(entities);
    expect(members(query.toArray())).toEqual(members([a, b]));
  });

  it('reads a place in the order with array at semantics', () => {
    const a = world.spawn(Position({ x: 2 }));
    const b = world.spawn(Position({ x: 1 }));
    const sorted = world.query(Position).sort(ascending, [Position]);
    const expected = [b, a];

    for (const index of [0, 1, -1, 2]) expect(sorted.at(index)).toBe(expected.at(index));

    a.destroy();
    expect(sorted.at(-1)).toBe(b);
    expect(sorted.at(1)).toBeUndefined();
  });

  it('refreshes the borrowed entity array after dependency and membership changes', () => {
    const a = world.spawn(Position({ x: 2 }));
    const b = world.spawn(Position({ x: 1 }));
    const sorted = world.query(Position).sort(ascending, [Position]);
    expect(sorted.entities).toEqual([b, a]);

    a.set(Position, { x: 0 });
    expect(sorted.entities).toEqual([a, b]);
    const c = world.spawn(Position({ x: -1 }));
    expect(sorted.entities).toEqual([c, a, b]);
    b.remove(Position);
    expect(sorted.entities).toEqual([c, a]);
  });

  it('follows a dependency when an entity outside the view is destroyed', () => {
    const Reversed = trait().setStorage('sparse');
    const a = world.spawn(Position({ x: 1 }));
    const b = world.spawn(Position({ x: 2 }));
    const settings = world.spawn(Reversed);
    const reversed = world.query(Reversed);
    const sorted = world
      .query(Position)
      .sort((x, y) => (reversed.length === 0 ? 1 : -1) * ascending(x, y), [Position, Reversed]);
    expect(sorted.entities).toEqual([b, a]);

    settings.destroy();
    expect(sorted.entities).toEqual([a, b]);
  });

  it.each(['sort', 'sortBy'] as const)(
    'defers a removal made while the base query is walked until the walk ends (%s)',
    (method) => {
      const a = world.spawn(Position({ x: 2 }));
      const b = world.spawn(Position({ x: 1 }));
      const c = world.spawn(Position({ x: 0 }));
      const query = world.query(Position);
      const sorted = orderByX(query, method);
      expect(sorted.entities).toEqual([c, b, a]);

      query.forEach((entity) => {
        if (entity !== a) return;
        b.remove(Position);
        expect(sorted.entities).toEqual([c, b, a]);
      });

      expect(sorted.entities).toEqual([c, a]);
      b.add(Position({ x: 3 }));
      expect(sorted.entities).toEqual([c, a, b]);
    }
  );

  it('keeps the sorted position independent of the table row', () => {
    const a = world.spawn(Position({ x: 2 }));
    const b = world.spawn(Position({ x: 1 }));
    const points = world.query(Position, Self);
    const sorted = points.sort(ascending);
    const seen: Entity[] = [];

    sorted.each((...args) => expect(args).toHaveLength(2));
    const ordered = sorted.select(Index, Self, Row);
    type Visit = Parameters<typeof ordered.each>[0];
    const visit: Visit = (index, entity, row) => {
      expectTypeOf(index).toEqualTypeOf<number>();
      expect(index).toBe(seen.length);
      expect(sorted.at(index)).toBe(entity);
      expect(row.table.entities[row.index]).toBe(entity);
      seen.push(entity);
    };
    ordered.each(visit);
    expect(seen).toEqual([b, a]);
  });

  it('writes selections in sorted order and shares manual invalidation', () => {
    const Rank = trait({ value: 0 });
    const a = world.spawn(Position({ x: 2 }), Rank);
    const b = world.spawn(Position({ x: 1 }), Rank);
    let direction = 1;
    const sorted = world
      .query(Position, Rank)
      .sort((a, b) => direction * ascending(a, b), [Position]);
    const ranks = sorted.select(Rank, Index);
    ranks.each((rank, index) => {
      rank.value = index + 1;
    });
    expect(b.get(Rank)!.value).toBe(1);
    expect(a.get(Rank)!.value).toBe(2);

    direction = -1;
    expect(ranks.entities).toEqual([b, a]);
    ranks.invalidate();
    expect(sorted.entities).toEqual([a, b]);
  });

  it.each([
    ['sort', 'each'],
    ['sort', 'forEach'],
    ['sortBy', 'each'],
  ] as const)('defers sorting until re-entry after active walks finish (%s, %s)', (method, mode) => {
    const a = world.spawn(Position({ x: 2 }));
    const b = world.spawn(Position({ x: 1 }));
    const c = world.spawn();
    const sorted = orderByX(world.query(Position), method);
    const selected = sorted.select();
    const entities = sorted.entities;
    const visited: Entity[] = [];
    const visit = (entity: Entity) => {
      visited.push(entity);
      if (visited.length !== 1) return;
      a.set(Position, { x: 0 });
      c.add(Position({ x: 3 }));
      sorted.invalidate();

      expect(selected.entities).toBe(entities);
      expect([...selected]).toEqual([b, a]);
      expect(sorted.entities).toBe(entities);
    };

    switch (mode) {
      case 'each':
        sorted.select(Self).each(visit);
        break;
      case 'forEach':
        sorted.forEach(visit);
        break;
    }

    expect(visited).toEqual([b, a]);
    expect(sorted.toArray()).toEqual([a, b, c]);
  });

  it.each(['sort', 'sortBy'] as const)(
    'refreshes inside for...of while the loop keeps its starting sequence (%s)',
    (method) => {
      const a = world.spawn(Position({ x: 2 }));
      const b = world.spawn(Position({ x: 1 }));
      const c = world.spawn();
      const sorted = orderByX(world.query(Position), method);
      const visited: Entity[] = [];

      for (const entity of sorted) {
        visited.push(entity);
        if (visited.length !== 1) continue;
        a.set(Position, { x: 0 });
        c.add(Position({ x: 3 }));
        expect(sorted.entities).toEqual([a, b, c]);
      }

      expect(visited).toEqual([b, a]);
      expect([...sorted]).toEqual([a, b, c]);
    }
  );

  it('tracks every dependency and reuses views for equivalent arrays', () => {
    const Rank = trait({ value: 0 });
    const a = world.spawn(Position({ x: 2 }), Rank);
    const b = world.spawn(Position({ x: 1 }), Rank);
    const query = world.query(Position, Rank);
    const compare = (a: Entity, b: Entity) =>
      a.get(Position)!.x + a.get(Rank)!.value - b.get(Position)!.x - b.get(Rank)!.value;
    const deps = [Position, Rank] as const;
    const sorted = query.sort(compare, deps);
    expect(sorted.first).toBe(b);
    expect(query.sort(compare, [Position, Rank])).toBe(sorted);

    a.set(Position, { x: 0 });
    expect(sorted.first).toBe(a);
    a.set(Rank, { value: 3 });
    expect(sorted.first).toBe(b);
  });

  it('re-sorts when an entity the comparator reads is destroyed', () => {
    const Rank = trait({ value: 0 });
    const high = world.spawn(Rank({ value: 2 }));
    const low = world.spawn(Rank({ value: 1 }));
    const a = world.spawn(Position);
    const b = world.spawn(Position);
    const rank = (entity: Entity) => {
      const leader = entity === a ? high : low;
      return leader.isAlive() ? leader.get(Rank)!.value : 0;
    };
    const sorted = world.query(Position).sort((a, b) => rank(a) - rank(b), [Rank]);
    expect(sorted.entities).toEqual([b, a]);

    high.destroy();
    expect(sorted.entities).toEqual([a, b]);
  });

  it.each([{ deps: undefined }, { deps: [] }])(
    're-sorts without dependencies ($deps)',
    ({ deps }) => {
      const a = world.spawn(Position({ x: 1 }));
      const b = world.spawn(Position({ x: 2 }));
      let direction = 1;
      const sorted = world.query(Position).sort((a, b) => direction * ascending(a, b), deps);
      expect(sorted.first).toBe(a);
      expect(sorted.entities).toEqual([a, b]);
      direction = -1;
      expect(sorted.entities).toEqual([b, a]);
      expect(sorted.first).toBe(b);
    }
  );
});
