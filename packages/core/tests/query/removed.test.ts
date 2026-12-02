import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createRemoved, createWorld, Not, relation, trait, type Entity } from '../../src';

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

  it('reads removed values through pages', () => {
    const Mesh = trait({ id: 0 });
    const Removed = createRemoved();
    world.query(Removed(Mesh));
    const live = world.spawn(Mesh({ id: 1 }));
    const dead = world.spawn(Mesh({ id: 2 }));
    live.remove(Mesh);
    dead.destroy();

    const found = new Map<Entity, number>();
    for (const {
      stores: [mesh],
      indices: [rows],
      entities,
    } of world.query(Removed(Mesh)).getPages()) {
      for (let i = 0; i < rows.length; i++) found.set(entities[i], mesh.id[rows[i]]);
    }
    expect(found).toEqual(
      new Map([
        [live, 1],
        [dead, 2],
      ])
    );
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

  it('keeps pages readable until rows next change, then lets go', () => {
    const Mesh = trait({ id: 0 });
    const Other = trait();
    const Removed = createRemoved();
    world.query(Removed(Mesh));
    const dead = world.spawn(Mesh({ id: 7 }));
    world.spawn(Other);
    dead.destroy();

    const pages = world.query(Removed(Mesh)).getPages();
    // Another walk changes no rows, so the pages are still the values that were lost.
    world.query(Other).each(() => {});
    const read = () =>
      pages.flatMap(({ stores: [mesh], indices: [rows] }) => Array.from(rows, (row) => mesh.id[row]));
    expect(read()).toEqual([7]);

    // The next change to rows is where the pages stop being promised, and the row goes.
    const next = world.spawn();
    expect([next.id(), ...Array.from({ length: 3 }, () => world.spawn().id())]).toContain(dead.id());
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
});
