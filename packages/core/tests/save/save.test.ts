import { describe, expect, it, vi } from 'vitest';
import {
  createAdded,
  createWorld,
  external,
  f32,
  f64,
  identifier,
  relation,
  required,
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

  it('loads into a new world', () => {
    const world = createIsolatedWorld();
    const parent = world.spawn(Position({ x: 1, y: 2 }), Name('parent'));
    const child = world.spawn(Position, Sleeping, ChildOf(parent), Owes(parent, { amount: 5 }));
    world.add(child, Inventory({ items: ['key'] }));
    world.destroy(world.spawn(Position));

    const restarted = createIsolatedWorld();
    restarted.load(world.save());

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
    const saved = world.save();

    world.set(kept, Position, { x: 9, y: 9 });
    world.get(kept, Inventory)!.items.push('lamp');
    const later = world.spawn(Position, Sleeping);
    entered.length = 0;
    refresh.mockClear();

    world.load(saved);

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
    world.load(saved);
    expect(world.get(kept, Inventory)).toEqual({ items: ['map'] });
    world.destroy();
  });

  it('reports after a load what a tracking query had yet to report', () => {
    const world = createIsolatedWorld();
    const old = world.spawn(Position);
    expect(world.query(Added(Position)).toArray()).toEqual([old]);
    const fresh = world.spawn(Position);
    const saved = world.save();

    const restarted = createIsolatedWorld();
    restarted.load(saved);
    expect(restarted.query(Added(Position)).toArray()).toEqual([fresh]);
    expect(restarted.query(Added(Position)).toArray()).toEqual([]);
  });

  it('keeps typed fields, tuples and objects of a table apart from the live world', () => {
    const Body = trait({ mass: f32(1), velocity: f64([0, 0]), tint: [0, 0, 0], tags: () => [''] });
    const world = createIsolatedWorld();
    const bodies = [1, 2, 3].map((n) =>
      world.spawn(Body({ mass: n, velocity: [n, -n], tint: [n, n, n], tags: [`body ${n}`] }))
    );
    world.destroy(bodies[0]);
    const before = structuredClone(bodies.slice(1).map((body) => world.get(body, Body)));
    const saved = world.save();

    for (const body of bodies.slice(1)) {
      world.set(body, Body, { mass: 9, velocity: [9, 9], tint: [9, 9, 9] });
      world.get(body, Body)!.tags.push('late');
    }
    world.load(saved);

    expect(world.query(Body).toArray()).toEqual([bodies[2], bodies[1]]);
    expect(bodies.slice(1).map((body) => world.get(body, Body))).toEqual(before);
  });

  it('keeps an object of a class as one and fills the record the world holds', () => {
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
    const saved = world.save();

    grid.cells.set(7, entity);
    world.get(entity, Cells)!.cells.set(2, entity);
    world.load(saved);

    expect(world.get(Cells)).toBe(grid);
    expect(grid.at(7)).toBeUndefined();
    expect(world.get(entity, Cells)!.at(1)).toBe(entity);
    expect(world.get(entity, Cells)!.at(2)).toBeUndefined();
  });

  it('leaves an external trait on the entities still alive', () => {
    const Mounted = external(trait(() => ({ element: 'div' })));
    const world = createIsolatedWorld();
    const entity = world.spawn(Position({ x: 1 }));
    const saved = world.save();

    const view = { element: 'canvas' };
    world.add(entity, Mounted(view));
    world.set(entity, Position, { x: 9 });
    const later = world.spawn(Position, Mounted);
    world.load(saved);

    expect(world.get(entity, Position)).toEqual({ x: 1, y: 0 });
    expect(world.get(entity, Mounted)).toBe(view);
    expect(world.has(later)).toBe(false);
    expect(world.query(Mounted).toArray()).toEqual([entity]);
  });

  it('restores every row around an external trait that is stored by entity id', () => {
    const Ref = external(trait(required<{ element: string }>())).setStorage('sparse');
    const world = createIsolatedWorld();
    const views = ['canvas', 'div', 'span', 'img'].map((element) => ({ element }));
    const entities = views.map((_, x) => world.spawn(Position({ x })));
    const bare = world.spawn(Position);
    // The views mount out of order, as a frontend mounts them.
    for (const i of [2, 0, 3, 1]) world.add(entities[i], Ref(views[i]));
    const saved = world.save();
    const order = world.query(Position).toArray();

    // The sim moves on and destroys an entity while every other view stays mounted.
    world.set(entities[0], Position, { x: 9 });
    world.destroy(entities[1]);
    world.destroy(bare);
    world.load(saved);

    // The rows are the saved ones. The entity that came back has no view until the app adds one.
    expect(world.query(Position).toArray()).toEqual(order);
    expect(world.get(entities[0], Position)).toEqual({ x: 0, y: 0 });
    expect(world.get(entities[0], Ref)).toBe(views[0]);
    expect(world.has(entities[1], Ref)).toBe(false);
    world.add(entities[1], Ref(views[1]));
    expect(world.query(Position).toArray()).toEqual(order);
    expect(world.query(Position, Ref).length).toBe(4);
  });

  it('gives an external trait in the tables to no entity that has lost it', () => {
    const Ref = external(trait(required<{ element: string }>()));
    const world = createIsolatedWorld();
    const views = ['canvas', 'div', 'span', 'img'].map((element) => ({ element }));
    const entities = views.map((view, x) => world.spawn(Position({ x }), Ref(view)));
    const saved = world.save();

    world.destroy(entities[1]);
    world.load(saved);

    // The holders keep their rows and records. The entity that came back holds no view.
    const kept = [entities[0], entities[2], entities[3]];
    expect(world.query(Position, Ref).toArray()).toEqual(kept);
    expect(world.get(entities[2], Ref)).toBe(views[2]);
    expect(world.has(entities[1], Ref)).toBe(false);
    expect(world.get(entities[1], Position)).toEqual({ x: 1, y: 0 });
    world.add(entities[1], Ref(views[1]));
    expect(world.query(Position, Ref).toArray()).toEqual([...kept, entities[1]]);
  });

  it('tells listeners what a load changed as removals, additions and writes', () => {
    const world = createIsolatedWorld();
    const mirror = new Set<Entity>();
    world.onAdd(Position, (entity) => mirror.add(entity));
    world.onRemove(Position, (entity) => mirror.delete(entity));
    const changed = vi.fn();
    const spawned = vi.fn();
    const destroyed = vi.fn();
    const entered = vi.fn();
    const exited = vi.fn();
    world.onChange(Position, changed);
    world.onEntitySpawn(spawned);
    world.onEntityDestroy(destroyed);
    world.onEnter([Position, Sleeping], entered);
    world.onExit([Position, Sleeping], exited);
    const kept = world.spawn(Position, Sleeping);
    const back = world.spawn(Position);
    const saved = world.save();

    world.destroy(back);
    world.remove(kept, Sleeping);
    const later = world.spawn(Position, Sleeping);
    for (const mock of [changed, spawned, destroyed, entered, exited]) mock.mockClear();
    world.load(saved);

    // The mirror follows the world with no knowledge of the load.
    expect([...mirror].sort((a, b) => a - b)).toEqual([kept, back].sort((a, b) => a - b));
    expect(spawned.mock.calls).toEqual([[back]]);
    expect(destroyed.mock.calls).toEqual([[later]]);
    expect(entered.mock.calls).toEqual([[kept]]);
    expect(exited.mock.calls).toEqual([[later]]);
    expect(changed.mock.calls.map(([entity]) => entity).sort((a, b) => a - b)).toEqual(
      [kept, back].sort((a, b) => a - b)
    );
  });
});
