import { afterEach, beforeEach, describe, expect, expectTypeOf, it } from 'vitest';
import { access, createChanged, createWorld, record, trait, type Entity } from '../../src';
import { createWorld as createIsolatedWorld } from '../../src/isolated';

const Position = trait({ x: 0, y: 0 });
const Link = trait({ to: 0 });
const positions = access(Position);

describe('access', () => {
  let world: ReturnType<typeof createWorld>;

  beforeEach(() => {
    world = createWorld();
  });

  afterEach(() => {
    world.destroy();
  });

  it('reads a linked entity from inside a walk', () => {
    const entities: Entity[] = [];
    for (let i = 0; i < 2100; i++) {
      entities.push(world.spawn(Position({ x: i, y: -i }), Link({ to: 2099 - i })));
    }

    let checked = 0;
    world.query(Position, Link).each((position, link) => {
      const other = positions.read(world, entities[link.to]);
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
    const snapshot = positions.read(world, a);
    a.set(Position, { x: 5 });
    expect(snapshot.x).toBe(1);

    const out = { ...record(Position), label: 'target' };
    const result = positions.readInto(world, b, out);
    expectTypeOf(result).toEqualTypeOf<typeof out>();
    expect(result).toBe(out);
    expect(out.x).toBe(2);
  });

  it('returns the stored value of a factory trait', () => {
    const Ref = trait(() => ({ value: 1 }));
    const stored = { value: 7 };
    const entity = world.spawn(Ref(stored));
    expect(access(Ref).read(world, entity)).toBe(stored);
  });

  it('writes a value and reports the change', () => {
    const Changed = createChanged();
    const entity = world.spawn(Position);
    const changes: Entity[] = [];
    world.onChange(Position, (changed) => changes.push(changed));
    world.query(Changed(Position));

    positions.write(world, entity, { x: 3, y: 4 });

    expect(entity.get(Position)).toEqual({ x: 3, y: 4 });
    expect(changes).toEqual([entity]);
    expect(world.query(Changed(Position)).toArray()).toEqual([entity]);
  });

  it('reads and writes a trait with a tuple field', () => {
    const Body = trait({ point: [0, 0] as const, mass: 1 });
    const bodies = access(Body);
    const entity = world.spawn(Body);
    const other = world.spawn(Body({ point: [7, 8] }));

    bodies.write(world, entity, { point: [3, 4] });

    expect(bodies.read(world, entity)).toEqual({ point: [3, 4], mass: 1 });
    expect(entity.get(Body)).toEqual({ point: [3, 4], mass: 1 });
    expect(bodies.read(world, other)).toEqual({ point: [7, 8], mass: 1 });
  });

  it('answers whether an entity holds the trait', () => {
    const Mass = trait({ amount: 1 });
    const masses = access(Mass);
    const entity = world.spawn(Position);
    expect(masses.has(world, entity)).toBe(false);

    entity.add(Mass);
    expect(masses.has(world, entity)).toBe(true);
    expect(positions.has(world, world.spawn())).toBe(false);

    entity.remove(Mass);
    expect(masses.has(world, entity)).toBe(false);
  });

  it('serves every world and keeps working after a reset', () => {
    const other = createIsolatedWorld();
    try {
      const here = world.spawn(Position({ x: 1 }));
      const there = other.spawn(Position({ x: 2 }));
      expect(positions.read(world, here).x).toBe(1);
      expect(positions.read(other, there).x).toBe(2);
      expect(positions.read(world, here).x).toBe(1);

      world.reset();
      const again = world.spawn(Position({ x: 3 }));
      expect(positions.read(world, again).x).toBe(3);
    } finally {
      other.destroy();
    }
  });

  it('is made once per trait and refuses traits without data', () => {
    expect(access(Position)).toBe(positions);
    expect(() => access(trait())).toThrow(/tag has none/);
  });

  it('keeps working after promotion, including destructured functions and reset', () => {
    const Shield = trait({ hp: 10 });
    const shields = access(Shield);
    const { read, readInto, write, has } = shields;
    const entities = Array.from({ length: 64 }, () => world.spawn(Position, Shield({ hp: 10 })));
    const first = entities[0];
    expect(read(world, first)).toEqual({ hp: 10 });

    for (let round = 0; round < 20; round++) {
      for (const entity of entities) {
        entity.remove(Shield);
        entity.add(Shield({ hp: round }));
      }
    }
    expect(Shield.storage).toBe('sparse');

    const changed: number[] = [];
    const unsub = world.onChange(Shield, (entity) => changed.push(entity));
    write(world, first, { hp: 77 });
    expect(has(world, first)).toBe(true);
    expect(read(world, first)).toEqual({ hp: 77 });
    expect(readInto(world, first, { hp: 0 })).toEqual({ hp: 77 });
    expect(changed).toEqual([first]);
    unsub();

    world.reset();
    const fresh = world.spawn(Shield({ hp: 5 }));
    expect(has(world, fresh)).toBe(true);
    expect(read(world, fresh)).toEqual({ hp: 5 });
  });

  it('requires a live entity that holds the trait', () => {
    const bare = world.spawn();
    const gone = world.spawn(Position);
    gone.destroy();

    expect(() => positions.read(world, bare)).toThrow(/TRAIT_PRESENT/);
    expect(() => positions.write(world, bare, { x: 1 })).toThrow(/TRAIT_PRESENT/);
    expect(() => positions.read(world, gone)).toThrow(/ENTITY_ALIVE/);
  });
});
