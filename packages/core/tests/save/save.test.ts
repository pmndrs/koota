import { describe, expect, it, vi } from 'vitest';
import {
  createAdded,
  createWorld,
  f32,
  f64,
  identifier,
  loadWorld,
  relation,
  saveWorld,
  trait,
  whenSettled,
  type Entity,
} from '../../src';
import { createWorld as createIsolatedWorld } from '../../src/isolated';

describe('saved worlds', () => {
  const Position = trait({ x: 0, y: 0 });
  const Sleeping = trait();
  const Inventory = trait(() => ({ items: [] as string[] }));
  const ChildOf = relation({ exclusive: true });
  const Owes = relation({ store: { amount: 0 } });
  const Name = identifier();
  const Added = createAdded();
  const definitions = { Position, Sleeping, Inventory, ChildOf, Owes, Name, Added };

  it('loads into a new world of the same definitions, as another process does', () => {
    const world = createIsolatedWorld();
    const parent = world.spawn(Position({ x: 1, y: 2 }), Name('parent'));
    const child = world.spawn(Position, Sleeping, ChildOf(parent), Owes(parent, { amount: 5 }));
    world.add(child, Inventory({ items: ['key'] }));
    world.destroy(world.spawn(Position));

    const text = JSON.stringify(saveWorld(world, definitions));
    const restarted = createIsolatedWorld();
    loadWorld(restarted, JSON.parse(text), definitions);

    expect(restarted.entities).toEqual(world.entities);
    expect(restarted.get(parent, Position)).toEqual({ x: 1, y: 2 });
    expect(restarted.lookup(Name('parent'))).toBe(parent);
    expect(restarted.has(child, Sleeping)).toBe(true);
    expect(restarted.targetFor(child, ChildOf)).toBe(parent);
    expect(restarted.get(child, Owes(parent))).toEqual({ amount: 5 });
    expect(restarted.get(child, Inventory)).toEqual({ items: ['key'] });
    expect(restarted.query(Position).toArray()).toEqual(world.query(Position).toArray());
    // The next entity takes the handle it would have taken in the saved world.
    expect(restarted.spawn()).toBe(world.spawn());
  });

  it.each([
    ['a world', createWorld],
    ['an isolated world', createIsolatedWorld],
  ])('rewinds %s in place and keeps its listeners', (_name, create) => {
    const world = create();
    const entered: Entity[] = [];
    const refresh = vi.fn();
    world.onEnter([Position, Sleeping], (entity) => entered.push(entity));
    world.onAdd(Position, whenSettled(refresh));

    const kept = world.spawn(Position({ x: 1, y: 1 }), Inventory({ items: ['map'] }));
    const saved = saveWorld(world, definitions);

    world.set(kept, Position, { x: 9, y: 9 });
    world.get(kept, Inventory)!.items.push('lamp');
    const later = world.spawn(Position, Sleeping);
    entered.length = 0;
    refresh.mockClear();

    loadWorld(world, saved, definitions);

    expect(world.has(later)).toBe(false);
    expect(world.get(kept, Position)).toEqual({ x: 1, y: 1 });
    expect(world.get(kept, Inventory)).toEqual({ items: ['map'] });
    // A load is not an event. A callback that reads the world again is called once.
    expect(entered).toEqual([]);
    expect(refresh).toHaveBeenCalledTimes(1);

    world.add(kept, Sleeping);
    expect(entered).toEqual([kept]);
    // The save is still good for another load.
    world.get(kept, Inventory)!.items.push('rope');
    loadWorld(world, saved, definitions);
    expect(world.get(kept, Inventory)).toEqual({ items: ['map'] });
    world.destroy();
  });

  it('reports after a load what a tracking query had yet to report', () => {
    const world = createIsolatedWorld();
    const old = world.spawn(Position);
    expect(world.query(Added(Position)).toArray()).toEqual([old]);
    const fresh = world.spawn(Position);
    const saved = saveWorld(world, definitions);

    const restarted = createIsolatedWorld();
    loadWorld(restarted, saved, definitions);
    expect(restarted.query(Added(Position)).toArray()).toEqual([fresh]);
    expect(restarted.query(Added(Position)).toArray()).toEqual([]);
  });

  it('carries typed fields, tuples and objects of a table through JSON', () => {
    const Body = trait({ mass: f32(1), velocity: f64([0, 0]), tint: [0, 0, 0], tags: () => [''] });
    const names = { ...definitions, Body };
    const world = createIsolatedWorld();
    const bodies = [1, 2, 3].map((n) =>
      world.spawn(Body({ mass: n, velocity: [n, -n], tint: [n, n, n], tags: [`body ${n}`] }))
    );
    world.destroy(bodies[0]);

    const restarted = createIsolatedWorld();
    loadWorld(restarted, JSON.parse(JSON.stringify(saveWorld(world, names))), names);

    expect(restarted.query(Body).toArray()).toEqual(world.query(Body).toArray());
    for (const body of bodies.slice(1)) {
      expect(restarted.get(body, Body)).toEqual(world.get(body, Body));
    }
  });

  it('loads into a definition that changed, field by field', () => {
    const world = createIsolatedWorld();
    const entity = world.spawn(Position({ x: 3, y: 4 }));
    const saved = saveWorld(world, definitions);

    const Moved = trait({ x: 0, z: 7 });
    const restarted = createIsolatedWorld();
    loadWorld(restarted, saved, { ...definitions, Position: Moved });
    expect(restarted.get(entity, Moved)).toEqual({ x: 3, z: 7 });
  });

  it('refuses to save an entity that holds a trait without a name', () => {
    const world = createIsolatedWorld();
    world.spawn(Position, trait());
    expect(() => saveWorld(world, definitions)).toThrow(/SAVE_UNNAMED/);
  });

  it('brings an object of a class back as one and fills the record the world holds', () => {
    class Grid {
      cells = new Map<number, Entity>();
      at(cell: number) {
        return this.cells.get(cell);
      }
    }
    const Cells = trait(() => new Grid());
    const world = createIsolatedWorld();
    world.add(Cells);
    const grid = world.get(Cells)!;
    const entity = world.spawn(Cells);
    world.get(entity, Cells)!.cells.set(1, entity);
    const saved = saveWorld(world, { Cells });

    grid.cells.set(7, entity);
    loadWorld(world, saved, { Cells });

    expect(world.get(Cells)).toBe(grid);
    expect(grid.at(7)).toBeUndefined();
    expect(world.get(entity, Cells)!.at(1)).toBe(entity);
  });

  it('leaves a trait stored by entity that no definition names on the entities still alive', () => {
    const Mounted = trait(() => ({ element: 'div' })).setStorage('sparse');
    const world = createIsolatedWorld();
    const entity = world.spawn(Position({ x: 1 }));
    const saved = saveWorld(world, { Position });

    const view = { element: 'canvas' };
    world.add(entity, Mounted(view));
    world.set(entity, Position, { x: 9 });
    const later = world.spawn(Position, Mounted);
    expect(saveWorld(world, { Position }).sparse).toEqual([]);
    loadWorld(world, saved, { Position });

    expect(world.get(entity, Position)).toEqual({ x: 1, y: 0 });
    expect(world.get(entity, Mounted)).toBe(view);
    expect(world.has(later)).toBe(false);
  });
});
