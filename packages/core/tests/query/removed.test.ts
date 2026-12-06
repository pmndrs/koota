import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createRemoved, createWorld, Not, Or, relation, trait, type Entity } from '../../src';

describe('Removed', () => {
  let world: ReturnType<typeof createWorld>;

  beforeEach(() => {
    world = createWorld();
  });

  afterEach(() => {
    world.destroy();
  });

  it.each([
    ['table', 'soa'],
    ['sparse', 'soa'],
    ['table', 'aos'],
    ['sparse', 'aos'],
  ] as const)('hands the value an entity lost, with %s storage and %s data', (storage, kind) => {
    const Schema = trait({ id: 0 });
    const Factory = trait(() => ({ id: 0 })) as unknown as typeof Schema;
    const Mesh = (kind === 'soa' ? Schema : Factory).setStorage(storage);
    const Removed = createRemoved();
    world.query(Removed(Mesh));
    const removed = world.spawn(Mesh({ id: 1 }));
    const destroyed = world.spawn(Mesh({ id: 2 }));
    world.spawn(Mesh({ id: 3 }));

    removed.remove(Mesh);
    destroyed.destroy();

    const seen: [number, Entity][] = [];
    world.query(Removed(Mesh)).each((mesh, entity) => {
      seen.push([mesh.id, entity]);
    });
    expect(seen).toEqual(
      expect.arrayContaining([
        [1, removed],
        [2, destroyed],
      ])
    );
    expect(seen).toHaveLength(2);
    expect(removed.has(Mesh)).toBe(false);
    expect(destroyed.isAlive()).toBe(false);
    expect(world.query(Removed(Mesh))).toHaveLength(0);
  });

  it('tests a destroyed entity as it was when it died', () => {
    const Mesh = trait({ id: 0 });
    const IsEnemy = trait();
    const Removed = createRemoved();
    world.query(Removed(Mesh), IsEnemy);
    world.query(Removed(Mesh), Not(IsEnemy));
    const enemy = world.spawn(Mesh({ id: 1 }), IsEnemy);
    const prop = world.spawn(Mesh({ id: 2 }));

    enemy.destroy();
    prop.destroy();

    expect(world.query(Removed(Mesh), IsEnemy).toArray()).toEqual([enemy]);
    expect(world.query(Removed(Mesh), Not(IsEnemy)).toArray()).toEqual([prop]);
  });

  it('does not report an entity that added the trait back before the read', () => {
    const Mesh = trait({ id: 0 });
    const Removed = createRemoved();
    world.query(Removed(Mesh));
    const entity = world.spawn(Mesh({ id: 1 }));

    entity.remove(Mesh);
    entity.add(Mesh({ id: 2 }));
    expect(world.query(Removed(Mesh))).toHaveLength(0);
    expect(entity.get(Mesh)!.id).toBe(2);

    entity.remove(Mesh);
    const ids: number[] = [];
    world.query(Removed(Mesh)).each((mesh) => ids.push(mesh.id));
    expect(ids).toEqual([2]);
  });

  it.each(['table', 'sparse'] as const)(
    'reports an entity destroyed after it lost and regained the trait, with %s storage',
    (storage) => {
      const Mesh = trait({ id: 0 }).setStorage(storage);
      const Removed = createRemoved();
      world.query(Removed(Mesh));
      const entity = world.spawn(Mesh({ id: 1 }));
      entity.remove(Mesh);
      entity.add(Mesh({ id: 2 }));
      // A read between the two finds nothing to report, since the entity holds the trait again.
      expect(world.query(Removed(Mesh))).toHaveLength(0);
      entity.destroy();

      const ids: number[] = [];
      world.query(Removed(Mesh)).each((mesh) => ids.push(mesh.id));
      expect(ids).toEqual([2]);
    }
  );

  it('keeps what a run reported readable when the world changes before the walk', () => {
    const Mesh = trait({ id: 0 });
    const Removed = createRemoved();
    world.query(Removed(Mesh));
    const removed = world.spawn(Mesh({ id: 1 }));
    const destroyed = world.spawn(Mesh({ id: 2 }));
    removed.remove(Mesh);
    destroyed.destroy();

    const lost = world.query(Removed(Mesh));
    for (let i = 0; i < 4; i++) world.spawn(Mesh({ id: 9 }));
    const ids: number[] = [];
    lost.each((mesh) => ids.push(mesh.id));
    expect(ids.sort((a, b) => a - b)).toEqual([1, 2]);
  });

  it('leaves a result empty once a walk of it has ended', () => {
    const Mesh = trait({ id: 0 });
    const Removed = createRemoved();
    world.query(Removed(Mesh));
    const removed = world.spawn(Mesh({ id: 1 }));
    const destroyed = world.spawn(Mesh({ id: 2 }));
    removed.remove(Mesh);
    destroyed.destroy();

    const lost = world.query(Removed(Mesh));
    expect(lost).toHaveLength(2);
    const ids: number[] = [];
    lost.each((mesh) => ids.push(mesh.id));
    expect(ids.sort((a, b) => a - b)).toEqual([1, 2]);

    // The walk read the values, which are let go, so the same result has nothing left to hand out.
    expect(lost).toHaveLength(0);
    lost.each((mesh) => ids.push(mesh.id));
    expect(ids).toHaveLength(2);
  });

  it('reports destroyed entities under Or as each term does alone', () => {
    const Mesh = trait({ id: 0 });
    const Body = trait({ mass: 0 });
    const Removed = createRemoved();
    world.query(Or(Removed(Mesh), Removed(Body)));
    const removed = world.spawn(Mesh);
    const mesh = world.spawn(Mesh);
    const body = world.spawn(Body);
    removed.remove(Mesh);
    mesh.destroy();
    body.destroy();

    const lost = world.query(Or(Removed(Mesh), Removed(Body))).toArray();
    expect(lost).toEqual(expect.arrayContaining([removed, mesh, body]));
    expect(lost).toHaveLength(3);
  });

  it('gives each reader its own batch and starts a new reader empty', () => {
    const Mesh = trait({ id: 0 });
    const First = createRemoved();
    const Second = createRemoved();
    world.query(First(Mesh));
    world.query(Second(Mesh));
    const a = world.spawn(Mesh({ id: 1 }));
    const b = world.spawn(Mesh({ id: 2 }));

    a.remove(Mesh);
    expect(world.query(First(Mesh)).toArray()).toEqual([a]);
    b.destroy();
    expect(world.query(First(Mesh)).toArray()).toEqual([b]);
    expect(world.query(Second(Mesh)).toArray()).toEqual(expect.arrayContaining([a, b]));

    const Late = createRemoved();
    expect(world.query(Late(Mesh))).toHaveLength(0);
  });

  it('keeps a destroyed entity out of every other query', () => {
    const Mesh = trait({ id: 0 });
    const Removed = createRemoved();
    world.query(Removed(Mesh));
    const kept = world.spawn(Mesh);
    const lost = world.spawn(Mesh);
    const dead = world.spawn(Mesh);

    lost.remove(Mesh);
    dead.destroy();

    expect(world.query(Mesh).toArray()).toEqual([kept]);
    expect(world.query(Not(Mesh)).toArray()).toContain(lost);
    expect(world.query(Not(Mesh)).toArray()).not.toContain(dead);
    expect(world.entities).not.toContain(dead);
  });

  it('lets go of a destroyed entity as soon as the walk that reads it ends', () => {
    const Mesh = trait({ id: 0 });
    const Removed = createRemoved();
    world.query(Removed(Mesh));
    const dead = world.spawn(Mesh({ id: 1 }));
    dead.destroy();
    const ids = () => Array.from({ length: 4 }, () => world.spawn().id());

    let read = 0;
    world.query(Removed(Mesh)).each((mesh) => {
      read = mesh.id;
      // The row is still there while the walk reads it.
      expect(ids()).not.toContain(dead.id());
    });
    expect(read).toBe(1);
    expect(ids()).toContain(dead.id());
  });

  it('lets go when the last reader has walked, and after a defer scope ends', () => {
    const Mesh = trait({ id: 0 });
    const First = createRemoved();
    const Second = createRemoved();
    world.query(First(Mesh));
    world.query(Second(Mesh));
    const dead = world.spawn(Mesh);
    dead.destroy();
    const ids = () => Array.from({ length: 4 }, () => world.spawn().id());

    world.query(First(Mesh)).each(() => {});
    expect(ids()).not.toContain(dead.id());
    world.defer(() => {
      world.query(Second(Mesh)).each(() => {});
      expect(ids()).not.toContain(dead.id());
    });
    expect(ids()).toContain(dead.id());
  });

  it('lets go of what a reader kept when the entity its query names is destroyed', () => {
    const Mesh = trait({ id: 0 });
    const ChildOf = relation();
    const Removed = createRemoved();
    const parent = world.spawn();
    world.query(Removed(Mesh), ChildOf(parent));
    const child = world.spawn(Mesh({ id: 1 }), ChildOf(parent));
    const other = world.spawn(Mesh({ id: 2 }));
    other.destroy();
    child.remove(Mesh);

    // The query that named the parent goes with it, and with it the only reader.
    parent.destroy();
    world.spawn(Mesh).destroy();
    expect(world.query(Mesh)).toHaveLength(0);

    // A new reader starts from here.
    const Late = createRemoved();
    world.query(Late(Mesh));
    const lost = world.spawn(Mesh({ id: 3 }));
    lost.remove(Mesh);
    const ids: number[] = [];
    world.query(Late(Mesh)).each((mesh) => ids.push(mesh.id));
    expect(ids).toEqual([3]);
  });

  it('keeps the id of a destroyed entity until every reader has read it', () => {
    const Mesh = trait({ id: 0 });
    const Removed = createRemoved();
    world.query(Removed(Mesh));
    const dead = world.spawn(Mesh);
    dead.destroy();

    const ids = () => Array.from({ length: 4 }, () => world.spawn().id());
    expect(ids()).not.toContain(dead.id());

    // The first read reports it and the next lets it go.
    expect(world.query(Removed(Mesh)).toArray()).toEqual([dead]);
    world.query(Removed(Mesh));
    expect(ids()).toContain(dead.id());
  });

  it.each(['table', 'sparse'] as const)(
    'keeps a destroyed entity only for the queries that report it, with a %s term',
    (storage) => {
      const Mesh = trait({ id: 0 });
      const IsEnemy = trait().setStorage(storage);
      const IsProp = trait().setStorage(storage);
      const Enemies = createRemoved();
      const Props = createRemoved();
      world.query(Enemies(Mesh), IsEnemy);
      world.query(Props(Mesh), IsProp);
      const ids = () => Array.from({ length: 4 }, () => world.spawn().id());

      // Neither query reports an entity that is no enemy and no prop, so nothing waits for it.
      const other = world.spawn(Mesh({ id: 1 }));
      other.destroy();
      expect(ids()).toContain(other.id());

      // An enemy waits for the query that reports it and not for the one that never will.
      const enemy = world.spawn(Mesh({ id: 2 }), IsEnemy);
      enemy.destroy();
      expect(ids()).not.toContain(enemy.id());
      const lost: number[] = [];
      world.query(Enemies(Mesh), IsEnemy).each((mesh) => lost.push(mesh.id));
      expect(lost).toEqual([2]);
      expect(ids()).toContain(enemy.id());
    }
  );

  it('reports an entity that came to match after it lost the trait and was then destroyed', () => {
    const Mesh = trait({ id: 0 });
    const IsEnemy = trait();
    const Removed = createRemoved();
    world.query(Removed(Mesh), IsEnemy);
    const entity = world.spawn(Mesh({ id: 1 }));
    entity.remove(Mesh);
    // It is no enemy yet, so this read holds the removal back.
    expect(world.query(Removed(Mesh), IsEnemy)).toHaveLength(0);
    entity.add(IsEnemy);
    entity.destroy();

    const lost: number[] = [];
    world.query(Removed(Mesh), IsEnemy).each((mesh) => lost.push(mesh.id));
    expect(lost).toEqual([1]);
  });
});
