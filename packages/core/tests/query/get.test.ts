import { describe, expect, it } from 'vitest';
import {
  createChanged,
  createWorld,
  type Entity,
  f32,
  i32,
  Or,
  Read,
  relation,
  trait,
} from '../../src';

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

  it('reads and writes a trait stored by entity id while the world grows', () => {
    const world = createWorld();
    const Body = trait({ mass: f32(1), velocity: f32([0, 0]), hits: i32(0) }).setStorage('sparse');
    const bodies = world.query(Body);
    const spawned = [world.spawn(Body({ mass: 2, velocity: [3, 4] }))];
    bodies.get(spawned[0]).hits = 7;

    for (let i = 1; i < 5000; i++) {
      spawned.push(world.spawn(Body({ mass: i, hits: i })));
      if (i % 700 !== 0) continue;
      // What was written before the world grew is still there, and so is what it just took.
      const first = bodies.get(spawned[0]);
      expect([first.mass, first.velocity.$0, first.velocity.$1, first.hits]).toEqual([2, 3, 4, 7]);
      const last = bodies.get(spawned[i]);
      expect([last.mass, last.hits]).toEqual([i, i]);
      last.velocity.write([i, -i]);
      expect(spawned[i].get(Body)).toEqual({ mass: i, velocity: [i, -i], hits: i });
    }

    // A walk and a read by entity see what the lookup wrote.
    let sum = 0;
    bodies.each((body) => (sum += body.velocity.$0));
    expect(sum).toBe(3 + 700 + 1400 + 2100 + 2800 + 3500 + 4200 + 4900);
    spawned[4900].set(Body, { hits: -1 });
    expect(bodies.get(spawned[4900]).hits).toBe(-1);
    world.destroy();
  });

  it('finds a trait by entity id that few entities hold far apart', () => {
    const world = createWorld();
    const Marked = trait({ rank: i32(0) }).setStorage('sparse');
    const marked = world.query(Marked);
    const entities = Array.from({ length: 9000 }, () => world.spawn());

    entities[0].add(Marked({ rank: 1 }));
    expect(marked.get(entities[0]).rank).toBe(1);
    entities[8999].add(Marked({ rank: 2 }));
    entities[4000].add(Marked({ rank: 3 }));
    expect(marked.get(entities[8999]).rank).toBe(2);
    expect(marked.get(entities[4000]).rank).toBe(3);
    marked.get(entities[0]).rank = 4;
    expect(entities[0].get(Marked)).toEqual({ rank: 4 });
    world.destroy();
  });

  it('keeps the records of worlds that share entity ids apart', () => {
    const Score = trait({ value: i32(0) }).setStorage('sparse');
    const worlds = [createWorld(), createWorld()];
    const views = worlds.map((world) => world.query(Score));
    const spawned = worlds.map(() => [] as Entity[]);

    for (let i = 0; i < 3000; i++) {
      for (let w = 0; w < 2; w++) spawned[w].push(worlds[w].spawn(Score({ value: i * 2 + w })));
    }
    for (const i of [0, 1023, 1024, 2999]) {
      for (let w = 0; w < 2; w++) expect(views[w].get(spawned[w][i]).value).toBe(i * 2 + w);
    }
    worlds[0].destroy();
    expect(views[1].get(spawned[1][2999]).value).toBe(5999);
    worlds[1].destroy();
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
