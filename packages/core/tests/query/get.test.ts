import { afterEach, beforeEach, describe, expect, expectTypeOf, it } from 'vitest';
import {
  createRemoved,
  createWorld,
  Global,
  Not,
  ordered,
  Read,
  relation,
  trait,
  Where,
  type Entity,
} from '../../src';

describe('Query get', () => {
  let world: ReturnType<typeof createWorld>;
  const Position = trait({ x: 0, y: 0 });
  const Link = trait({ to: 0 });

  beforeEach(() => {
    world = createWorld();
  });

  afterEach(() => {
    world.destroy();
  });

  it('reads the row of a linked entity from inside a walk', () => {
    const entities: Entity[] = [];
    for (let i = 0; i < 2100; i++) {
      entities.push(world.spawn(Position({ x: i, y: -i }), Link({ to: 2099 - i })));
    }
    const positions = world.query(Position);

    let checked = 0;
    world.query(Position, Link).each((position, link) => {
      const other = positions.get(entities[link.to]);
      expect(other.x).toBe(link.to);
      expect(other.y).toBe(-link.to);
      expect(position.x).toBe(2099 - link.to);
      checked++;
    });
    expect(checked).toBe(2100);
  });

  it('returns independent snapshots and fills a caller-owned record', () => {
    const a = world.spawn(Position({ x: 1 }));
    const b = world.spawn(Position({ x: 2 }));
    const positions = world.query(Read(Position));
    const { get } = positions;
    const snapshot = get(a);
    const compiled = positions.get;
    a.set(Position, { x: 5 });
    expect(snapshot.x).toBe(1);
    snapshot.x = 8;
    expect(get(a).x).toBe(5);

    const out = { ...Position.record(), label: 'target' };
    const result = get(b, out);
    expectTypeOf(result).toEqualTypeOf<typeof out>();
    expect(result).toBe(out);
    expect(out.x).toBe(2);
    expect(positions.get(a, out)).toBe(out);
    expect(out.x).toBe(5);
    expect(snapshot.x).toBe(8);
    expect(positions.get).toBe(compiled);
  });

  it('reuses tuple slots for schema records and updates factory references', () => {
    const Transform = trait({ position: [0, 0, 0] as [number, number, number] });
    const Ref = trait(() => ({ value: 1 }));
    const firstRef = { value: 7 };
    const nextRef = { value: 9 };
    const a = world.spawn(Transform({ position: [1, 2, 3] }), Ref(firstRef));
    const b = world.spawn(Transform({ position: [4, 5, 6] }), Ref(nextRef));
    const rows = world.query(Transform, Ref);

    const row = rows.get(a);
    expectTypeOf(row).toEqualTypeOf<[{ position: [number, number, number] }, { value: number }]>();
    const [transform, ref] = row;
    const coords = transform.position;
    expect(ref).toBe(firstRef);
    const fresh = rows.get(b);
    expect(fresh).not.toBe(row);
    expect(fresh[0].position).not.toBe(coords);
    expect(coords).toEqual([1, 2, 3]);

    expect(rows.get(b, row)).toBe(row);
    expect(row[0]).toBe(transform);
    expect(row[0].position).toBe(coords);
    expect(coords).toEqual([4, 5, 6]);
    expect(row[1]).toBe(nextRef);
    coords[0] = 99;
    expect(b.get(Transform)!.position[0]).toBe(4);

    const refs = world.query(Ref);
    expect(refs.get(a)).toBe(firstRef);
    // @ts-expect-error Factory traits return the stored value and take no output record.
    refs.get(a, firstRef);
  });

  it('asserts membership and leaves misses to has', () => {
    const IsFrozen = trait();
    const moving = world.spawn(Position);
    const frozen = world.spawn(Position, IsFrozen);
    const bare = world.spawn();
    const gone = world.spawn(Position);
    gone.destroy();
    const positions = world.query(Position, Not(IsFrozen));

    expect(positions.get(moving).x).toBe(0);
    for (const entity of [frozen, bare, gone]) {
      expect(positions.has(entity)).toBe(false);
      expect(() => positions.get(entity)).toThrow(/VIEW_MEMBER/);
    }
    expect(positions.has(moving)).toBe(true);
  });

  it('reads removed values and traits held at destruction from a Removed batch', () => {
    const Removed = createRemoved();
    const live = world.spawn(Position({ x: 3 }), Link({ to: 1 }));
    const dead = world.spawn(Position({ x: 5 }), Link({ to: 2 }));
    world.query(Removed(Position));
    live.remove(Link);
    live.remove(Position);
    dead.destroy();

    const removed = world.query(Removed(Position));
    const out = Position.record();
    expect(removed.get(live, out)).toBe(out);
    expect(out.x).toBe(3);
    expect(removed.get(dead).x).toBe(5);
    expect(removed.select(Link).get(dead).to).toBe(2);
    expect(() => removed.select(Link).get(live)).toThrow(/TRAIT_PRESENT/);
  });

  it('reads by entity through sorted views', () => {
    const IsFrozen = trait();
    const a = world.spawn(Position({ x: 2 }));
    const b = world.spawn(Position({ x: 1 }));
    const frozen = world.spawn(Position, IsFrozen);
    const sorted = world.query(Position, Not(IsFrozen)).sortBy(Position, (p) => p.x);

    expect(sorted.entities).toEqual([b, a]);
    expect(sorted.get(a).x).toBe(2);
    expect(sorted.has(frozen)).toBe(false);
    expect(() => sorted.get(frozen)).toThrow(/VIEW_MEMBER/);
  });

  it('keeps the starting order while has follows the base query', () => {
    const a = world.spawn(Position({ x: 1 }));
    const b = world.spawn(Position({ x: 2 }));
    const positive = world.query(
      Position,
      Where(Position, (p) => p.x > 0)
    );
    const sorted = positive.sortBy(Position, (p) => p.x);

    const visited = sorted.map((entity) => {
      if (entity === a) b.set(Position, { x: -1 });
      expect(sorted.has(b)).toBe(false);
      expect(() => sorted.get(b)).toThrow(/VIEW_MEMBER/);
      return entity;
    });

    expect(visited).toEqual([a, b]);
    expect(sorted.entities).toEqual([a]);
  });

  it('reads by entity through relation lists and checks their traits', () => {
    const ChildOf = relation();
    const Children = ordered(ChildOf);
    const parent = world.spawn(Children);
    const placed = world.spawn(Position({ x: 4 }));
    const bare = world.spawn();
    const children = parent.get(Children)!;
    children.add(placed);
    children.add(bare);
    const positions = children.select(Position);

    expect(positions.get(placed).x).toBe(4);
    expect(positions.has(bare)).toBe(true);
    expect(() => positions.get(bare)).toThrow(/TRAIT_PRESENT/);
    expect(() => positions.get(world.spawn(Position))).toThrow(/VIEW_MEMBER/);
  });

  it('rejects recycled entity handles on a detached relation list', () => {
    world.destroy();
    world = createWorld({ retain: 0 });
    const ChildOf = relation();
    const Children = ordered(ChildOf);
    const parent = world.spawn(Children);
    const child = world.spawn(ChildOf(parent), Position);
    const positions = world.get(parent, Children)!.select(Position);
    world.remove(parent, Children);
    world.destroy(child);
    world.spawn(Position({ x: 99 }));
    expect(() => positions.get(child)).toThrow(/ENTITY_ALIVE/);
  });

  it('requires a row selection for projected targets, world traits and empty rows', () => {
    const ChildOf = relation({ exclusive: true });
    const Marker = trait();
    const parent = world.spawn(Marker);
    const child = world.spawn(Position({ x: 3 }), ChildOf(parent));
    const family = world.query(Position, ChildOf('*'));

    expect(() => {
      // @ts-expect-error A wildcard projects the target alongside Position.
      family.get(child);
    }).toThrow(/traits of a row/);
    expect(family.select(Position).get(child).x).toBe(3);
    expect(world.query(Position, ChildOf(parent)).get(child).x).toBe(3);

    expectTypeOf(world.query(Position, ChildOf(Marker)).get).toBeNever();
    expectTypeOf(world.query(Position, Global(Link)).get).toBeNever();
    const terms = [Position, Global(Link)];
    expectTypeOf(world.query(...terms).get).toBeNever();
    expectTypeOf(world.query(Position, Read(Global(Marker))).get).toBeNever();
    expectTypeOf(world.query(Marker).get).toBeNever();
  });
});
