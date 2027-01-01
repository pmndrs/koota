import { describe, expect, it, vi } from 'vitest';
import { createWorld, identifier, Not, Or, relation, Self, trait, type Entity } from '../../src';
import { members } from '../utils/members';

describe('queries that name a relation target', () => {
  const Position = trait({ x: 0 });
  const Hidden = trait();
  const ChildOf = relation({ exclusive: true });
  const Likes = relation();

  it('reads the sources of the target that pass the other terms', () => {
    const world = createWorld();
    const parent = world.spawn();
    const placed = world.spawn(ChildOf(parent), Position);
    const bare = world.spawn(ChildOf(parent));
    world.spawn(ChildOf(world.spawn()), Position);

    expect(members(world.query(ChildOf(parent)))).toEqual([placed, bare]);
    expect(members(world.query(ChildOf(parent), Position))).toEqual([placed]);
    expect(members(world.query(ChildOf(parent), Not(Position)))).toEqual([bare]);

    bare.add(Position);
    placed.add(Hidden);
    expect(members(world.query(ChildOf(parent), Position, Not(Hidden)))).toEqual([bare]);
    expect(world.query(ChildOf(parent), Position).length).toBe(2);
    expect(world.queryFirst(ChildOf(parent), Hidden)).toBe(placed);

    placed.remove(ChildOf(parent));
    expect(members(world.query(ChildOf(parent), Position))).toEqual([bare]);
  });

  it('follows a source that gains or loses the pair while it lacks another term', () => {
    const world = createWorld();
    const parent = world.spawn();
    const placed = [1, 2, 3, 4].map(() => world.spawn(ChildOf(parent), Position));
    const bare = world.spawn();
    expect(world.query(ChildOf(parent), Position).length).toBe(4);

    bare.add(ChildOf(parent));
    expect(world.query(ChildOf(parent), Position).length).toBe(4);
    expect(members(world.query(ChildOf(parent), Position))).toEqual(placed);

    bare.remove(ChildOf(parent));
    expect(world.query(ChildOf(parent), Position).length).toBe(4);
  });

  it('visits nothing when no source passes the other terms', () => {
    const world = createWorld();
    const Health = trait({ value: 1 });
    Health.setStorage('sparse');
    const parent = world.spawn();
    world.spawn(ChildOf(parent), Health);

    // The callback throws because a walk that misses its end would never return.
    world.query(Hidden, ChildOf(parent), Health).each(() => {
      throw new Error('visited');
    });
  });

  it('visits each source once while the loop takes them from the target', () => {
    const world = createWorld();
    const parent = world.spawn();
    const children = Array.from({ length: 5 }, () => world.spawn(ChildOf(parent), Position));
    const visited: Entity[] = [];

    for (const child of world.query(ChildOf(parent))) {
      visited.push(child);
      child.remove(ChildOf(parent));
    }
    expect(members(visited)).toEqual(children);
    expect(world.query(ChildOf(parent)).length).toBe(0);

    for (const child of children) child.add(ChildOf(parent));
    visited.length = 0;
    world.query(ChildOf(parent), Position, Self).each((position, child) => {
      visited.push(child);
      position.x += 1;
      child.destroy();
    });
    expect(members(visited)).toEqual(children);
    expect(world.query(ChildOf(parent), Position).length).toBe(0);
  });

  it('walks a tree down from its root', () => {
    const world = createWorld();
    const root = world.spawn(Position);
    const branches = [world.spawn(ChildOf(root), Position), world.spawn(ChildOf(root), Position)];
    const leaves = branches.map((branch) => world.spawn(ChildOf(branch), Position));
    const visit = (parent: Entity, depth: number) => {
      world.query(ChildOf(parent), Position, Self).each((position, child) => {
        position.x = depth;
        visit(child, depth + 1);
      });
    };

    visit(root, 1);
    expect(branches.map((branch) => branch.get(Position)!.x)).toEqual([1, 1]);
    expect(leaves.map((leaf) => leaf.get(Position)!.x)).toEqual([2, 2]);
  });

  it('changes only the sources of its target through the view', () => {
    const world = createWorld();
    const first = world.spawn();
    const second = world.spawn();
    const placed = world.spawn(ChildOf(first), Position);
    const bare = world.spawn(ChildOf(first));
    const other = world.spawn(ChildOf(second), Position);

    world.query(ChildOf(first), Position).add(Hidden);
    expect([placed, bare, other].map((entity) => entity.has(Hidden))).toEqual([true, false, false]);

    world.query(ChildOf(first), Position).destroy('all');
    expect([placed, bare, other].map((entity) => entity.isAlive())).toEqual([false, true, true]);
  });

  it('selects and sorts the sources of its target', () => {
    const world = createWorld();
    const parent = world.spawn();
    world.spawn(ChildOf(world.spawn()), Position({ x: 0 }));
    const far = world.spawn(ChildOf(parent), Position({ x: 3 }));
    const near = world.spawn(ChildOf(parent), Position({ x: 1 }));

    const sorted = world.query(ChildOf(parent), Position).sortBy(Position, (position) => position.x);
    expect(sorted.toArray()).toEqual([near, far]);
    const between = world.spawn(ChildOf(parent), Position({ x: 2 }));
    expect(sorted.toArray()).toEqual([near, between, far]);

    const seen: number[] = [];
    world
      .query(ChildOf(parent))
      .select(Position)
      .each((position) => seen.push(position.x));
    expect(seen.sort((a, b) => a - b)).toEqual([1, 2, 3]);
  });

  it('keeps the terms of a target apart from an identifier key', () => {
    const NetId = identifier<number>();
    const world = createWorld();
    const first = world.spawn();
    const second = world.spawn();
    world.spawn(ChildOf(first), Position, NetId(7));
    // The key of this one is the handle of the first target.
    const keyed = world.spawn(ChildOf(second), Position, NetId(first));

    expect(world.query(ChildOf(first), Or(Position, Hidden), NetId)).toHaveLength(1);
    expect(world.query(ChildOf(second), Or(Position, Hidden), NetId(first)).toArray()).toEqual([
      keyed,
    ]);
  });

  it('tells a listener when a source gains or loses the pair or another term', () => {
    const world = createWorld();
    const parent = world.spawn();
    const other = world.spawn();
    const child = world.spawn(Position);
    const events: string[] = [];
    const stop = world.onEnter([ChildOf(parent), Position], () => events.push('enter'));
    world.onExit([ChildOf(parent), Position], () => events.push('exit'));

    child.add(ChildOf(parent));
    expect(events.splice(0)).toEqual(['enter']);
    child.remove(Position);
    expect(events.splice(0)).toEqual(['exit']);
    child.add(Position);
    expect(events.splice(0)).toEqual(['enter']);
    child.add(ChildOf(other));
    expect(events.splice(0)).toEqual(['exit']);
    child.add(Position({ x: 1 }), ChildOf(parent));
    expect(events.splice(0)).toEqual(['enter']);
    child.destroy();
    expect(events.splice(0)).toEqual(['exit']);

    stop();
    world.spawn(ChildOf(parent), Position);
    expect(events).toEqual([]);
  });

  it('tells only the target a source ends on when one write names two', () => {
    const world = createWorld();
    const first = world.spawn();
    const second = world.spawn();
    const enteredFirst = vi.fn();
    const enteredSecond = vi.fn();
    world.onEnter([ChildOf(first)], enteredFirst);
    world.onEnter([ChildOf(second)], enteredSecond);

    const child = world.spawn();
    child.add(ChildOf(first), ChildOf(second));
    expect(enteredFirst).not.toHaveBeenCalled();
    expect(enteredSecond).toHaveBeenCalledExactlyOnceWith(child);
  });

  it('tells the listeners of every target a source holds', () => {
    const world = createWorld();
    const first = world.spawn();
    const second = world.spawn();
    const fan = world.spawn(Likes(first), Likes(second));
    const events: [string, Entity][] = [];
    world.onEnter([Likes(first), Position], () => events.push(['enter', first]));
    world.onEnter([Likes(second), Position], () => events.push(['enter', second]));
    world.onExit([Likes(first), Position], () => events.push(['exit', first]));
    world.onExit([Likes(second), Position], () => events.push(['exit', second]));

    fan.add(Position);
    // The order between targets is not promised.
    const entered = events.splice(0);
    expect(entered).toHaveLength(2);
    expect(entered).toContainEqual(['enter', first]);
    expect(entered).toContainEqual(['enter', second]);
    fan.remove(Likes(first));
    expect(events.splice(0)).toEqual([['exit', first]]);
    fan.remove(Position);
    expect(events.splice(0)).toEqual([['exit', second]]);
  });

  it('tells a listener of each source that leaves when the world is destroyed', () => {
    const world = createWorld();
    const parent = world.spawn();
    const children = [world.spawn(ChildOf(parent)), world.spawn(ChildOf(parent))];
    const exited: Entity[] = [];
    world.onExit([ChildOf(parent)], (child) => exited.push(child));

    world.destroy();
    expect(members(exited)).toEqual(children);
  });

  it('lets go of the listeners of a destroyed target', () => {
    const world = createWorld();
    const parent = world.spawn();
    const entered = vi.fn();
    const stop = world.onEnter([ChildOf(parent), Position], entered);

    parent.destroy();
    // The next entity takes the id of the one destroyed.
    const next = world.spawn();
    world.spawn(ChildOf(next), Position);
    expect(entered).not.toHaveBeenCalled();
    expect(() => stop()).not.toThrow();

    const enteredNext = vi.fn();
    world.onEnter([ChildOf(next), Position], enteredNext);
    const child = world.spawn(ChildOf(next), Position);
    expect(enteredNext).toHaveBeenCalledExactlyOnceWith(child);
  });
});
