import { afterEach, beforeEach, describe, expect, expectTypeOf, it } from 'vitest';
import { createWorld, trait } from '../../src';

describe('Trait cursor', () => {
  let world: ReturnType<typeof createWorld>;
  const Position = trait({ x: 0, y: 0 });

  beforeEach(() => {
    world = createWorld();
  });

  afterEach(() => {
    world.destroy();
  });

  it('reads any entity across pages from inside a walk', () => {
    const Target = trait({ index: 0 });
    const entities = Array.from({ length: 2100 }, (_, i) =>
      world.spawn(Position({ x: i, y: -i }), Target({ index: 2099 - i }))
    );
    const positions = world.query(Position).cursor(Position);
    expectTypeOf(positions.at(entities[0])).toEqualTypeOf<Readonly<{ x: number; y: number }>>();

    let matched = 0;
    world.query(Target).each((target, entity) => {
      const other = positions.at(entities[target.index]);
      if (other.x === target.index && other.y === -target.index) matched++;
      if (positions.at(entity) !== other) throw new Error('A cursor hands out one record.');
    });

    expect(matched).toBe(entities.length);
  });

  it('reads the current values of the row it was moved to', () => {
    const entity = world.spawn(Position({ x: 1 }));
    const position = world.query(Position).cursor(Position).at(entity);

    entity.set(Position, { x: 5 });

    expect(position.x).toBe(5);
  });

  it('copies a tuple field when it moves', () => {
    const Transform = trait({ position: [0, 0, 0] as [number, number, number] });
    const a = world.spawn(Transform({ position: [1, 2, 3] }));
    const b = world.spawn(Transform({ position: [4, 5, 6] }));
    const transforms = world.query(Transform).cursor(Transform);

    expect([...transforms.at(a).position]).toEqual([1, 2, 3]);
    expect([...transforms.at(b).position]).toEqual([4, 5, 6]);
  });

  it('hands out the stored value of an AoS trait', () => {
    const Ref = trait(() => ({ value: 1 }));
    const value = { value: 7 };
    const entity = world.spawn(Ref(value));

    expect(world.query(Ref).cursor(Ref).at(entity)).toBe(value);
  });

  it('is read only and refuses tags and entities without the trait', () => {
    const IsActive = trait();
    const entity = world.spawn(Position);
    const bare = world.spawn();
    const positions = world.query(Position).cursor(Position);

    expect(() => {
      (positions.at(entity) as { x: number }).x = 1;
    }).toThrow(TypeError);
    expect(() => positions.at(bare)).toThrow(/TRAIT_PRESENT/);
    expect(() => world.query(IsActive).cursor(IsActive)).toThrow(/tag has no data/);
  });
  it('reads another entity through the walk record without moving it', () => {
    const Transform = trait({ position: [0, 0, 0] as [number, number, number] });
    const Link = trait({ to: 0 });
    const entities = Array.from({ length: 2100 }, (_, i) =>
      world.spawn(
        Position({ x: i, y: -i }),
        Transform({ position: [i, i, i] }),
        Link({ to: 2099 - i })
      )
    );

    let checked = 0;
    world.query(Position, Transform, Link).each((position, transform, link) => {
      const other = position.at(entities[link.to]);
      const otherTransform = transform.at(entities[link.to]);

      expect(other.x).toBe(link.to);
      expect(otherTransform.position[0]).toBe(link.to);
      expect(position.x).toBe(2099 - link.to);
      checked++;
    });
    expect(checked).toBe(2100);
  });
});
