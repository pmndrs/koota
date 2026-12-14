import { describe, expect, expectTypeOf, it } from 'vitest';
import { createChanged, createWorld, f32, Or, Read, relation, trait, u8 } from '../../src';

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
    world.destroy();
  });

  it.each(['table', 'sparse'] as const)(
    'shares %s typed tuples with each and nested reads',
    (storage) => {
      const world = createWorld();
      const Point = trait({ xy: f32([0, 0]) }).setStorage(storage);
      const first = world.spawn(Point);
      const second = world.spawn(Point({ xy: [3, 4] }));
      const points = world.query(Point);
      const read = world.query(Read(Point));
      const snapshot = first.get(Point)!;

      points.each(({ xy }, entity) => {
        if (entity !== first) return;
        xy[0] = 0.1;
        expect(entity.get(Point)!.xy[0]).toBe(Math.fround(0.1));
        const point = read.get(entity);
        expectTypeOf(point.xy).toEqualTypeOf<readonly [number, number]>();
        read.each((point, other) => {
          if (other === entity) expect(point.xy[0]).toBe(Math.fround(0.1));
        });
        points.get(entity).xy[1] = 2;
        expect(xy[1]).toBe(2);
        expect(point.xy[1]).toBe(2);
      });

      expect(first.get(Point)!.xy).toEqual([Math.fround(0.1), 2]);
      expect(snapshot.xy).toEqual([0, 0]);
      const next = points.get(second);
      next.xy = [5, 6];
      next.xy[0]++;
      expect(second.get(Point)!.xy).toEqual([6, 6]);
      world.destroy();
    }
  );

  it('reports changed typed tuple components and whole assignments at stored precision', () => {
    const world = createWorld();
    const Color = trait({ rgb: u8([0, 0, 0]) });
    const first = world.spawn(Color);
    const second = world.spawn(Color);
    const colors = world.query(Color);
    const seen: number[][] = [];
    world.onChange(Color, (entity) => seen.push(entity.get(Color)!.rgb));

    const color = colors.get(first);
    color.rgb[0] = 256;
    color.rgb[1] = 5;
    color.rgb = [1, 2, 3];
    expect(seen).toEqual([
      [0, 5, 0],
      [1, 2, 3],
    ]);
    colors.get(second).rgb[2]++;
    expect(seen[2]).toEqual([0, 0, 1]);
    expect(first.get(Color)!.rgb).toEqual([1, 2, 3]);
    world.destroy();
  });

  it('batches observed typed tuple writes and preserves nested changes', () => {
    const world = createWorld();
    const Transform = trait({ xy: f32([0.1, 0]), angle: 0 });
    const entity = world.spawn(Transform);
    const transforms = world.query(Transform);
    const seen: number[][] = [];
    world.onChange(Transform, (changed) => seen.push(changed.get(Transform)!.xy));

    transforms.each((t) => {
      t.xy[0] = 0.1;
    });
    expect(seen).toEqual([]);
    transforms.each((t) => {
      t.xy = [1, 2];
      expect(seen).toEqual([]);
      transforms.each((inner) => {
        inner.xy[1]++;
      });
      expect(t.xy[1]).toBe(3);
      expect(entity.get(Transform)!.xy).toEqual([1, 3]);
      t.xy[0]++;
    });
    expect(entity.get(Transform)!.xy).toEqual([2, 3]);
    expect(seen.at(-1)).toEqual([2, 3]);
    world.destroy();
  });

  it('finds the current typed columns after a table grows or a row moves', () => {
    const world = createWorld();
    const Point = trait({ xy: f32.shared([1, 2]) });
    const Marker = trait();
    const first = world.spawn(Point);
    const points = world.query(Point);
    points.get(first).xy[0]++;
    for (let i = 0; i < 1023; i++) world.spawn(Point);
    const last = world.spawn(Point);
    points.get(last).xy[1] = 7;
    points.each(({ xy }) => {
      xy[1]++;
    });
    expect(last.get(Point)!.xy).toEqual([1, 8]);
    points.get(first).xy[0]++;
    first.add(Marker);
    points.get(first).xy[0]++;
    expect(first.get(Point)!.xy).toEqual([4, 3]);
    expect(points.get(last).xy[1]).toBe(8);
    world.destroy();
  });

  it('reads a plain tuple as a copy and writes it by assignment', () => {
    const world = createWorld();
    const Color = trait({ rgb: [0, 0, 0] });
    const entity = world.spawn(Color({ rgb: [9, 8, 7] }));
    const colors = world.query(Color);

    const color = colors.get(entity);
    expect(color.rgb).toEqual([9, 8, 7]);
    color.rgb = [1, 2, 3];
    expect(color.rgb).toEqual([1, 2, 3]);
    expect(entity.get(Color)).toEqual({ rgb: [1, 2, 3] });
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
