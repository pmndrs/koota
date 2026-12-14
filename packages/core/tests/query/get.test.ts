import { describe, expect, it } from 'vitest';
import { createChanged, createWorld, f32, Or, Read, relation, trait } from '../../src';

describe('query get', () => {
  it('reads and writes the selected trait of an entity', () => {
    const world = createWorld();
    const Position = trait({ x: 0, y: 0 });
    const Velocity = trait({ x: f32(0), y: f32(0) });
    const a = world.spawn(Position({ x: 1, y: 2 }));
    const b = world.spawn(Position({ x: 3, y: 4 }), Velocity({ x: 5, y: 6 }));
    const positions = world.query(Position);

    const position = positions.get(a);
    expect(position.x).toBe(1);
    position.x += 10;
    expect(a.get(Position)).toEqual({ x: 11, y: 2 });

    positions.get(b).y = 9;
    expect(b.get(Position)).toEqual({ x: 3, y: 9 });
    expect(a.get(Position)).toEqual({ x: 11, y: 2 });

    const velocity = world.query(Velocity).get(b);
    velocity.x = 0.5;
    expect(b.get(Velocity)).toEqual({ x: 0.5, y: 6 });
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
    const positions = world.query(Read(Position));
    const hits = world.query(Hits);

    world.query(Position, Follows('*')).each((position, target) => {
      position.x += (positions.get(target).x - position.x) * 0.5;
      hits.get(target).count++;
    });

    expect(follower.get(Position)).toEqual({ x: 5 });
    expect(leader.get(Hits)).toEqual({ count: 1 });
    world.destroy();
  });

  it('detects a write to an observed trait like a write in each', () => {
    const world = createWorld();
    const Position = trait({ x: 0 });
    const Mass = trait({ value: 1 });
    const Changed = createChanged();
    const entity = world.spawn(Position({ x: 1 }), Mass);
    const other = world.spawn(Position({ x: 2 }), Mass);
    const bodies = world.query(Position, Read(Mass));
    world.query(Changed(Position));

    const heard: number[] = [];
    world.onChange(Position, (changed) => heard.push(changed.get(Position)!.x));
    let weighed = 0;
    world.onChange(Mass, () => weighed++);

    const [position] = bodies.get(entity);
    // Writing the value a field already has is no change.
    position.x = 1;
    expect(heard).toEqual([]);
    position.x = 5;
    expect(heard).toEqual([5]);

    bodies.get(other);
    expect(world.query(Changed(Position)).toArray()).toEqual([entity]);
    expect(weighed).toBe(0);
    world.destroy();
  });

  it('reads a tuple field as a copy and writes it by assignment', () => {
    const world = createWorld();
    const Color = trait({ rgb: [0, 0, 0] });
    const Changed = createChanged();
    const entity = world.spawn(Color({ rgb: [9, 8, 7] }));
    const colors = world.query(Color);

    const color = colors.get(entity);
    expect(color.rgb).toEqual([9, 8, 7]);
    color.rgb = [1, 2, 3];
    expect(color.rgb).toEqual([1, 2, 3]);
    expect(entity.get(Color)).toEqual({ rgb: [1, 2, 3] });

    world.query(Changed(Color));
    colors.get(entity).rgb = [1, 2, 3];
    expect(world.query(Changed(Color)).toArray()).toEqual([]);
    colors.get(entity).rgb = [1, 2, 4];
    expect(entity.get(Color)).toEqual({ rgb: [1, 2, 4] });
    expect(world.query(Changed(Color)).toArray()).toEqual([entity]);
    world.destroy();
  });

  it('finds traits whether they are stored in tables or by entity id', () => {
    const world = createWorld();
    const Position = trait({ x: 0 }).setStorage('table');
    const Glow = trait({ strength: 0 }).setStorage('sparse');
    const entities = Array.from({ length: 8 }, (_, i) =>
      world.spawn(Position({ x: i }), Glow({ strength: i * 10 }))
    );
    const glowing = world.query(Position, Glow);

    const [position, glow] = glowing.get(entities[5]);
    expect([position.x, glow.strength]).toEqual([5, 50]);
    glow.strength = position.x;
    expect(entities[5].get(Glow)).toEqual({ strength: 5 });

    entities[2].destroy();
    glowing.get(entities[7]);
    expect([position.x, glow.strength]).toEqual([7, 70]);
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

  it('throws for an entity outside the query', () => {
    const world = createWorld();
    const Position = trait({ x: 0 });
    const outsider = world.spawn();
    const positions = world.query(Position);

    expect(() => positions.get(outsider)).toThrow(/VIEW_MEMBER/);
    world.destroy();
  });

  it('checks a trait the query does not guarantee', () => {
    const world = createWorld();
    const Position = trait({ x: 0 });
    const Link = trait({ to: 0 });
    const entity = world.spawn(Position({ x: 4 }), Link({ to: 7 }));
    const either = world.query(Or(Position, Link));

    expect(either.get(entity)[1].to).toBe(7);
    entity.remove(Link);
    expect(either.select(Position).get(entity).x).toBe(4);
    expect(() => either.get(entity)).toThrow(/TRAIT_PRESENT/);
    world.destroy();
  });

  it('throws when the selection has nothing of the entity to find', () => {
    const world = createWorld();
    const IsTagged = trait();
    const ChildOf = relation();
    const parent = world.spawn();
    const child = world.spawn(IsTagged, ChildOf(parent));

    // @ts-expect-error A tag has no data to find.
    expect(() => world.query(IsTagged).get(child)).toThrow(/VIEW_GET/);
    world.destroy();
  });
});
