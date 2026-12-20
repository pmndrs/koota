import { describe, expect, it } from 'vitest';
import { createAdded, createWorld, Not, relation, trait, type QueryParameter } from '../../src';
import { createWorld as createIsolatedWorld } from '../../src/isolated';

describe.each([
  ['a world with entity methods', createWorld],
  ['an isolated world', createIsolatedWorld],
])('Listener order in %s', (_, create) => {
  const Position = trait({ x: 0 });
  const Visible = trait();
  const Frozen = trait();
  const ChildOf = relation();
  const Likes = relation();
  const Added = createAdded();

  /** One app with its queries, listeners and changes, beside whatever a reader does first. */
  function run(read: (world: ReturnType<typeof create>, queries: QueryParameter[][]) => void) {
    const world = create();
    const parent = world.spawn();
    const friend = world.spawn();
    const queries: Record<string, QueryParameter[]> = {
      position: [Position],
      visible: [Visible],
      drawn: [Position, Visible],
      thawed: [Position, Not(Frozen)],
      orphan: [Not(ChildOf('*'))],
      child: [Position, ChildOf(parent)],
      visibleChild: [Visible, ChildOf(parent)],
      liked: [Likes(friend)],
      underVisible: [ChildOf(Visible)],
      likesVisible: [Likes(Visible)],
    };
    read(world, Object.values(queries).reverse());
    const events: string[] = [];
    for (const [name, query] of Object.entries(queries)) {
      world.onEnter(query, () => events.push(`enter ${name}`));
      world.onExit(query, () => events.push(`exit ${name}`));
    }
    world.onAdd(ChildOf(Visible), () => events.push('add child of visible'));
    world.onAdd(Likes(Visible), () => events.push('add likes visible'));
    world.onRemove(ChildOf(Visible), () => events.push('remove child of visible'));
    const entity = world.spawn(Position, Visible, ChildOf(parent), Likes(friend));
    world.add(parent, Visible);
    world.add(friend, Visible);
    world.add(entity, Frozen);
    world.remove(entity, Position, Visible);
    world.add(entity, Visible, Position);
    world.remove(parent, Visible);
    world.destroy(entity);
    return events;
  }

  it('tells queries of one change in the same order, whoever made or listened to them first', () => {
    const alone = run(() => {});
    expect(alone.length).toBeGreaterThan(0);
    expect(run((world, queries) => queries.forEach((query) => world.query(...query)))).toEqual(alone);
    expect(
      run((world, queries) => {
        for (const query of queries) {
          world.onExit(query, () => {});
          world.onEnter(query, () => {})();
        }
      })
    ).toEqual(alone);
  });

  it('runs the hooks of a relation filter in the same order, whoever hooked it first', () => {
    const beside = run((world) => {
      world.onRemove(ChildOf(Visible), () => {});
      world.onAdd(Likes(Visible), () => {});
      world.onAdd(ChildOf(Visible), () => {});
    });
    expect(beside).toEqual(run(() => {}));
  });

  it('tells them in the same order beside the queries of a reader', () => {
    const alone = run(() => {});
    const beside = run((world) => {
      const [parent, friend] = world.query(Not(Position));
      world.onEnter([Frozen, ChildOf(parent), Likes(friend)], () => {});
      world.onEnter([Visible, Likes(friend), ChildOf(parent)], () => {});
      world.onEnter([Added(ChildOf(parent)), Likes(friend)], () => {});
      world.onEnter([Position, Likes(Frozen)], () => {});
    });
    expect(beside).toEqual(alone);
  });
});
