import { describe, expect, it, vi } from 'vitest';
import { createWorld, Not, relation, Self, trait, type Entity } from '../../src';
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

  it('tells a listener when a source gains or loses the pair or another term', () => {
    const world = createWorld();
    const parent = world.spawn();
    const other = world.spawn();
    const child = world.spawn(Position);
    const events: string[] = [];
    world.onEnter([ChildOf(parent), Position], () => events.push('enter'));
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
