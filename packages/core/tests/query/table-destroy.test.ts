import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createWorld, f32, relation, trait, type Entity } from '../../src';

describe('Table destruction', () => {
  const Point = trait({ x: f32(0) });
  let world: ReturnType<typeof createWorld>;

  beforeEach(() => {
    world = createWorld();
  });

  afterEach(() => {
    world.destroy();
  });

  it('destroys only the last rows of the chosen table after the outermost scope', () => {
    const Fixed = trait();
    const points = world.query(Point);
    const moving = Array.from({ length: 4 }, (_, x) => world.spawn(Point({ x })));
    const fixed = world.spawn(Point, Fixed);
    let revision = 0;

    world.defer(() => {
      for (const [, table] of points.tables()) {
        if (table.entities[0] === fixed) continue;
        revision = table.revision;
        table.destroy(2);
        expect(table.count).toBe(4);
        expect(table.entities).toEqual(moving);
      }
    });

    expect(points.toArray()).toEqual([moving[0], moving[1], fixed]);
    expect(moving.map((entity) => entity.isAlive())).toEqual([true, true, false, false]);
    world.defer(() => {
      for (const [point, table] of points.tables()) {
        if (table.entities[0] === fixed) continue;
        expect(table.revision).toBeGreaterThan(revision);
        expect(point.x.slice(0, table.count)).toEqual(Float32Array.of(0, 1));
        table.destroyAll();
      }
    });
    expect(points.toArray()).toEqual([fixed]);
  });

  it('rejects a borrowed destroy method after the defer scope ends', () => {
    const point = world.spawn(Point);
    const destroy = world.defer(() => world.query(Point).tables()[0][1].destroyAll);
    expect(destroy).toThrow(/world\.defer/);
    point.destroy();
    const replacement = world.spawn(Point);
    world.defer(() => {
      expect(destroy).toThrow(/world\.defer/);
      expect(world.query(Point).tables()).toHaveLength(1);
      expect(destroy).toThrow(/world\.defer/);
    });
    expect(replacement.isAlive()).toBe(true);
  });

  it('rejects invalid counts, accepts zero and clamps the count to the table', () => {
    const points = world.query(Point);
    const survivors = [world.spawn(Point), world.spawn(Point)];
    world.spawn(Point);
    world.defer(() => {
      for (const [, { destroy }] of points.tables()) {
        // @ts-expect-error The count is required.
        expect(() => destroy()).toThrow(RangeError);
        for (const count of [-1, 0.5, NaN, Infinity]) {
          expect(() => destroy(count)).toThrow(RangeError);
        }
        destroy(0);
      }
    });
    expect(points).toHaveLength(3);
    world.defer(() => {
      for (const [, table] of points.tables()) table.destroy(1);
    });
    expect(points.toArray()).toEqual(survivors);
    world.defer(() => {
      for (const [, table] of points.tables()) table.destroy(1000);
    });
    expect(points).toHaveLength(0);
  });

  it('follows the selected entities when earlier commands move or replace rows', () => {
    const Fixed = trait();
    const points = world.query(Point);
    const first = world.spawn(Point);
    const moved = world.spawn(Point);
    const removed = world.spawn(Point);
    const added = world.spawn();
    world.defer(() => {
      moved.add(Fixed);
      removed.destroy();
      added.add(Point);
      for (const [, table] of points.tables()) table.destroy(2);
      expect(points).toHaveLength(3);
    });
    expect(moved.isAlive()).toBe(false);
    expect(points.toArray()).toEqual([first, added]);
  });

  it('keeps sparse matches on surviving rows and clears them before rows are reused', () => {
    const Active = trait().setStorage('sparse');
    const points = Array.from({ length: 66 }, () => world.spawn(Point, Active));
    const active = world.query(Point, Active);
    expect(active).toHaveLength(66);

    world.defer(() => {
      for (const [, table] of world.query(Point).tables()) table.destroy(35);
    });
    for (let i = 0; i < 35; i++) world.spawn(Point);
    expect(active.toArray()).toEqual(points.slice(0, 31));
    expect(active).toHaveLength(31);
  });

  it('runs hooks from the end and respects relationship cascades', () => {
    const ChildOf = relation({ autoDestroy: 'source' });
    const first = world.spawn(Point);
    const last = world.spawn(Point);
    const child = world.spawn(ChildOf(last));
    const removed: Entity[] = [];
    world.onRemove(Point, (entity) => removed.push(entity));

    world.defer(() => {
      for (const [, { destroyAll }] of world.query(Point).tables()) destroyAll();
    });
    expect(removed).toEqual([last, first]);
    expect(child.isAlive()).toBe(false);
  });

  it('destroys only the entities shown in a temporary table during an exit hook', () => {
    const points = world.query(Point);
    const leaving = world.spawn(Point);
    world.spawn(Point);
    world.spawn(Point);
    world.onExit([Point], (entity) => {
      if (entity !== leaving) return;
      world.defer(() => {
        for (const [, table] of points.tables()) {
          expect(table.id).toBe(0);
          expect(table.count).toBe(2);
          table.destroyAll();
        }
      });
    });

    leaving.destroy();
    expect(points).toHaveLength(0);
  });
});
