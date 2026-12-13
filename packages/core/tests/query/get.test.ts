import { describe, expect, it } from 'vitest';
import { createChanged, createWorld, f32, Or, record, relation, trait } from '../../src';

describe('query get', () => {
  it('reads the selected trait of an entity as a snapshot or into a record', () => {
    const world = createWorld();
    const Position = trait({ x: 0, y: 0 });
    const Velocity = trait({ x: f32(0), y: f32(0) });
    const a = world.spawn(Position({ x: 1, y: 2 }));
    const b = world.spawn(Position({ x: 3, y: 4 }), Velocity({ x: 5, y: 6 }));
    const positions = world.query(Position);

    const snapshot = positions.get(a);
    expect(snapshot).toEqual({ x: 1, y: 2 });
    snapshot.x = 99;
    expect(a.get(Position)).toEqual({ x: 1, y: 2 });

    const out = record(Position);
    expect(positions.get(b, out)).toBe(out);
    expect(out).toEqual({ x: 3, y: 4 });

    b.set(Position, { x: 7 });
    expect(positions.get(b).x).toBe(7);
    world.destroy();
  });

  it('reads several traits as a tuple in selection order', () => {
    const world = createWorld();
    const Position = trait({ x: 0, y: 0 });
    const Color = trait({ rgb: [0, 0, 0] });
    const Mesh = trait(() => ({ vertices: 3 }));
    const IsVisible = trait();
    const entity = world.spawn(Position({ x: 1, y: 2 }), Color({ rgb: [9, 8, 7] }), Mesh, IsVisible);
    const other = world.spawn(Position({ x: 5 }), Color, Mesh, IsVisible);
    const visible = world.query(IsVisible, Position, Color, Mesh);

    const [position, color, mesh] = visible.get(entity);
    expect(position).toEqual({ x: 1, y: 2 });
    expect(color).toEqual({ rgb: [9, 8, 7] });
    expect(mesh).toBe(entity.get(Mesh));

    const out = visible.get(entity);
    expect(visible.get(other, out)).toBe(out);
    expect(out[0]).toEqual({ x: 5, y: 0 });
    expect(out[1]).toEqual({ rgb: [0, 0, 0] });
    expect(out[2]).toBe(other.get(Mesh));

    expect(visible.select(Color).get(entity)).toEqual({ rgb: [9, 8, 7] });
    world.destroy();
  });

  it('reads an entity found during a walk, such as the target of a relation', () => {
    const world = createWorld();
    const Position = trait({ x: 0 });
    const Follows = relation({ exclusive: true });
    const leader = world.spawn(Position({ x: 10 }));
    const follower = world.spawn(Position({ x: 0 }), Follows(leader));
    const positions = world.query(Position);

    world.query(Position, Follows('*')).each((position, target) => {
      position.x += (positions.get(target).x - position.x) * 0.5;
    });

    expect(follower.get(Position)).toEqual({ x: 5 });
    world.destroy();
  });

  it('reads through an ordered view and its selections', () => {
    const world = createWorld();
    const Position = trait({ x: 0 });
    const Mass = trait({ value: 1 });
    const byX = (position: Readonly<{ x: number }>) => position.x;
    const entities = [3, 1, 2].map((x) => world.spawn(Position({ x }), Mass({ value: x * 10 })));
    const sorted = world.query(Position, Mass).sortBy(Position, byX);

    expect(sorted.get(sorted.at(0)!)).toEqual([{ x: 1 }, { value: 10 }]);
    expect(sorted.select(Mass).get(entities[0])).toEqual({ value: 30 });
    world.destroy();
  });

  it('reads traits whether they are stored in tables or by entity id', () => {
    const world = createWorld();
    const Position = trait({ x: 0 }).setStorage('table');
    const Glow = trait({ strength: 0 }).setStorage('sparse');
    const entities = Array.from({ length: 8 }, (_, i) =>
      world.spawn(Position({ x: i }), Glow({ strength: i * 10 }))
    );
    const glowing = world.query(Position, Glow);

    expect(glowing.get(entities[5])).toEqual([{ x: 5 }, { strength: 50 }]);
    entities[2].destroy();
    expect(glowing.get(entities[7])).toEqual([{ x: 7 }, { strength: 70 }]);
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
    const Changed = createChanged();
    const entity = world.spawn(Position({ x: 4 }), Link({ to: 7 }));
    const either = world.query(Or(Position, Link));
    const changed = world.query(Link, Changed(Position));

    const out = either.get(entity);
    expect(out[1].to).toBe(7);
    out[0].x = -1;
    entity.remove(Link);
    expect(either.select(Position).get(entity).x).toBe(4);
    expect(() => either.get(entity, out)).toThrow(/TRAIT_PRESENT/);
    expect(out[0].x).toBe(-1);
    expect(changed.has(entity)).toBe(true);
    expect(() => changed.get(entity)).toThrow(/TRAIT_PRESENT/);
    world.destroy();
  });

  it('throws when the selection has nothing of the entity to read', () => {
    const world = createWorld();
    const IsTagged = trait();
    const ChildOf = relation();
    const parent = world.spawn();
    const child = world.spawn(IsTagged, ChildOf(parent));

    // @ts-expect-error A tag has no data to read.
    expect(() => world.query(IsTagged).get(child)).toThrow(/VIEW_GET/);
    world.destroy();
  });
});
