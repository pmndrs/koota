import { describe, expect, it } from 'vitest';
import { $compiler, createQuery, createWorld, system, trait } from '../../src';

const { createOwnParameters, createOwnQuery, selectOwn } = $compiler;

describe('Views of a parameter list of its own', () => {
  const Position = trait({ x: 1 });
  const Velocity = trait({ x: 2 });
  type View = Parameters<typeof selectOwn>[0];

  it('finds a selection by its list and shares it with no other', () => {
    const world = createWorld();
    const entity = world.spawn(Position, Velocity);
    const view = world.query(Position, Velocity);
    const list = createOwnParameters(Velocity);
    const own = selectOwn(view as unknown as View, list) as ReturnType<
      typeof view.select<[typeof Velocity]>
    >;
    const shared = view.select(Velocity);
    const other = selectOwn(view as unknown as View, createOwnParameters(Velocity));

    expect(selectOwn(view as unknown as View, list)).toBe(own);
    expect(view.select(Velocity)).toBe(shared);
    expect(new Set([own, shared, other]).size).toBe(3);
    for (const selection of [own, shared]) {
      expect(selection.get(entity).x).toBe(2);
      expect(selection.toArray()).toEqual([entity]);
    }
    world.destroy();
  });

  it('keeps a walk of a query and any other view of the same terms apart', () => {
    const world = createWorld();
    world.spawn(Position);
    const key = createOwnQuery(Position);
    const own = world.query(key);
    const shared = world.query(Position);
    expect(world.query(key)).toBe(own);
    expect(shared).not.toBe(own);
    expect(world.query(createQuery(Position))).toBe(shared);
    expect(own.select(Position)).toBe(shared);
    world.destroy();
  });

  it('gives each system a selection of its own for one list', () => {
    const world = createWorld();
    world.spawn(Position);
    const list = createOwnParameters(Position);
    const read = () => system((world) => selectOwn(world.query(Position) as unknown as View, list));
    const [first, second] = [read(), read()];
    expect(first(world)).toBe(first(world));
    expect(first(world)).not.toBe(second(world));
    world.destroy();
  });
});
