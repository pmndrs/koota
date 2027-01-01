import { describe, expect, it } from 'vitest';
import { createChanged, createWorld, Or, Read, relation, trait } from '../../src';

describe('query get', () => {
  it('reads and writes the selected trait of an entity', () => {
    const world = createWorld();
    const Position = trait({ x: 0, y: 0 });
    const a = world.spawn(Position({ x: 1, y: 2 }));
    const b = world.spawn(Position({ x: 3, y: 4 }));
    const positions = world.query(Position);

    const position = positions.get(a);
    expect(position.x).toBe(1);
    position.x += 10;
    expect(a.get(Position)).toEqual({ x: 11, y: 2 });

    // The cursor moves to the next entity found.
    positions.get(b).y = 9;
    expect(position.x).toBe(3);
    expect(b.get(Position)).toEqual({ x: 3, y: 9 });
    expect(a.get(Position)).toEqual({ x: 11, y: 2 });
    world.destroy();
  });

  it('hands over several traits as a list in selection order', () => {
    const world = createWorld();
    const Position = trait({ x: 0, y: 0 });
    const Mass = trait({ value: 1 });
    const Mesh = trait(() => ({ vertices: 3 }));
    const IsVisible = trait();
    const entity = world.spawn(Position({ x: 1, y: 2 }), Mass({ value: 5 }), Mesh, IsVisible);
    const other = world.spawn(Position({ x: 7 }), Mass, Mesh, IsVisible);
    const visible = world.query(IsVisible, Position, Mass, Mesh);

    const [position, mass, mesh] = visible.get(entity);
    expect(position.y).toBe(2);
    expect(mesh).toBe(entity.get(Mesh));
    position.x = mass.value * 2;
    expect(entity.get(Position)).toEqual({ x: 10, y: 2 });

    const [otherPosition, , otherMesh] = visible.get(other);
    expect(otherPosition.x).toBe(7);
    expect(otherMesh).toBe(other.get(Mesh));

    expect(visible.select(Mass).get(entity).value).toBe(5);
    world.destroy();
  });

  it('hands a read trait over without setters', () => {
    const world = createWorld();
    const Position = trait({ x: 0 });
    const Mass = trait({ value: 1 });
    const entity = world.spawn(Position({ x: 2 }), Mass({ value: 4 }));
    const bodies = world.query(Position, Read(Mass));

    const [position, mass] = bodies.get(entity);
    position.x *= mass.value;
    expect(entity.get(Position)).toEqual({ x: 8 });
    expect(() => {
      // @ts-expect-error A read trait cannot be written.
      mass.value = 9;
    }).toThrow();
    expect(entity.get(Mass)).toEqual({ value: 4 });
    world.destroy();
  });

  it('finds an entity met during a walk, such as the target of a relation', () => {
    const world = createWorld();
    const Position = trait({ x: 0 });
    const Hits = trait({ count: 0 });
    const Follows = relation({ exclusive: true });
    const leader = world.spawn(Position({ x: 10 }), Hits);
    const follower = world.spawn(Position({ x: 0 }), Follows(leader));
    // The get of a view is a function of its own.
    const positionOf = world.query(Read(Position)).get;
    const hits = world.query(Hits);

    world.query(Position, Follows('*')).each((position, target) => {
      position.x += (positionOf(target).x - position.x) * 0.5;
      hits.get(target).count++;
    });

    expect(follower.get(Position)).toEqual({ x: 5 });
    expect(leader.get(Hits)).toEqual({ count: 1 });
    world.destroy();
  });

  it('tells of each assignment that changes a field of an observed trait', () => {
    const world = createWorld();
    const Position = trait({ x: 0 });
    const Changed = createChanged();
    const entity = world.spawn(Position({ x: 1 }));
    const positions = world.query(Position);
    world.query(Changed(Position));
    const heard: number[] = [];
    world.onChange(Position, (changed) => heard.push(changed.get(Position)!.x));

    const position = positions.get(entity);
    // Writing the value a field already has is no change.
    position.x = 1;
    expect(heard).toEqual([]);
    position.x = 5;
    expect(heard).toEqual([5]);
    expect(world.query(Changed(Position)).toArray()).toEqual([entity]);
    expect(world.query(Changed(Position))).toHaveLength(0);
    position.x = 8;
    expect(world.query(Changed(Position)).toArray()).toEqual([entity]);
    expect(heard).toEqual([5, 8]);
    world.destroy();
  });

  it('tells of writes from when a trait is first observed until it no longer is', () => {
    const world = createWorld();
    const Position = trait({ x: 0 });
    const entity = world.spawn(Position);
    const positions = world.query(Position);
    const heard: number[] = [];

    positions.get(entity).x = 1;
    const stop = world.onChange(Position, (changed) => heard.push(changed.get(Position)!.x));
    positions.get(entity).x = 2;
    stop();
    positions.get(entity).x = 3;
    expect(heard).toEqual([2]);
    expect(entity.get(Position)).toEqual({ x: 3 });
    world.destroy();
  });

  it('reads and writes a tuple field in place and tells of each change', () => {
    const world = createWorld();
    const Color = trait({ rgb: [0, 0, 0] });
    const entity = world.spawn(Color({ rgb: [9, 8, 7] }));
    let heard = 0;
    world.onChange(Color, () => heard++);

    const color = world.query(Color).get(entity);
    expect(color.rgb.read()).toEqual([9, 8, 7]);
    // A tuple written whole is one change.
    color.rgb.write([1, 2, 3]);
    color.rgb.$1 = 5;
    expect(entity.get(Color)).toEqual({ rgb: [1, 5, 3] });
    expect(heard).toBe(2);
    world.destroy();
  });

  it('finds entities through an ordered view and its selections', () => {
    const world = createWorld();
    const Position = trait({ x: 0 });
    const Mass = trait({ value: 1 });
    const byX = (position: Readonly<{ x: number }>) => position.x;
    const entities = [3, 1, 2].map((x) => world.spawn(Position({ x }), Mass({ value: x * 10 })));
    const sorted = world.query(Position, Mass).sortBy(Position, byX);

    const [position, mass] = sorted.get(sorted.at(0)!);
    expect([position.x, mass.value]).toEqual([1, 10]);
    expect(sorted.select(Mass).get(entities[0]).value).toBe(30);
    world.destroy();
  });

  it('throws in development for what it cannot find', () => {
    const world = createWorld();
    const Position = trait({ x: 0 });
    const Link = trait({ to: 0 });
    const IsTagged = trait();
    const entity = world.spawn(Position, IsTagged);
    const outsider = world.spawn();

    expect(() => world.query(Position).get(outsider)).toThrow(/VIEW_MEMBER/);
    // An Or query guarantees neither of its traits.
    expect(() => world.query(Or(Position, Link)).select(Link).get(entity)).toThrow(/TRAIT_PRESENT/);
    // @ts-expect-error A tag has no data to find.
    expect(() => world.query(IsTagged).get(entity)).toThrow(/VIEW_GET/);
    world.destroy();
  });
});
