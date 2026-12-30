import { describe, expect, it, vi } from 'vitest';
import {
  createWorld,
  identifier,
  machine,
  Not,
  Or,
  relation,
  trait,
  type Entity,
  type World,
} from '../../src';

function definitions() {
  const Tile = trait({ id: 0 });
  const Idle = trait();
  const Loading = trait({ progress: 0 });
  const Task = machine({ states: { Idle, Loading }, initial: Idle });
  const PartOf = relation({ exclusive: true, store: { order: 0 } });
  const Likes = relation({ store: { much: 1 } });
  const Near = relation();
  const Name = identifier();
  const Team = identifier({ exclusive: false });
  const Seat = identifier({ scope: PartOf });
  return { Tile, Idle, Loading, Task, PartOf, Likes, Near, Name, Team, Seat };
}

describe('destroying entities nobody follows', () => {
  it('frees their states, keys and pairs', () => {
    const { Tile, Idle, Task, PartOf, Likes, Name, Team, Seat } = definitions();
    const world = createWorld();
    const parent = world.spawn();
    const spawn = () =>
      world.spawn(Tile, Task, PartOf(parent), Likes(parent), Name('one'), Team('red'), Seat('front'));
    spawn().destroy();
    for (const term of [Tile, Idle, PartOf(parent), Likes(parent), Name('one'), Team('red')]) {
      expect(world.query(term)).toHaveLength(0);
    }
    expect(world.lookup(parent, Seat('front'))).toBeUndefined();

    // An entity on the used id starts without anything, and the keys can be taken again.
    const bare = world.spawn();
    expect([bare.has(Tile), bare.has(Task), bare.has(Likes('*'))]).toEqual([false, false, false]);
    const next = spawn();
    expect(world.lookup(Name('one'))).toBe(next);
    expect(world.lookup(parent, Seat('front'))).toBe(next);
    world.destroy();
  });

  it('tells whoever starts to listen later', () => {
    const { Tile, Idle, Task, PartOf, Near, Name, Team } = definitions();
    const heard = vi.fn();
    const listeners: ((world: World, parent: Entity, other: Entity) => () => void)[] = [
      (world) => world.onTransition(Task, heard),
      (world) => world.onRemove(Idle, heard),
      (world) => world.onRemove(Task, heard),
      (world, parent) => world.onRemove(PartOf(parent), heard),
      (world) => world.onRemove(Name, heard),
      (world) => world.onExit([Name('one')], heard),
      (world) => world.onExit([Team('red'), Tile], heard),
      (world, parent) => world.onExit([PartOf(parent)], heard),
      (world) => world.onExit([Near('*'), Tile], heard),
      (world) => world.onExit([Idle], heard),
      (world, _, other) => world.onExit([Tile, Not(Near(other))], heard),
      (world, parent, other) => world.onExit([Or(Near(parent), Near(other))], heard),
      (world, parent) => world.onExit([Name('one'), Near(parent)], heard),
    ];
    for (const listen of listeners) {
      // A query stays in its world and follows every later destroy, so each listener has its own.
      const world = createWorld();
      const parent = world.spawn();
      const other = world.spawn();
      const spawn = () =>
        world.spawn(Tile, Task, PartOf(parent), Near(parent), Name('one'), Team('red'));
      spawn().destroy();
      const stop = listen(world, parent, other);
      const entity = spawn();
      heard.mockClear();
      entity.destroy();
      expect(heard).toHaveBeenCalledOnce();
      expect(heard.mock.calls[0][0]).toBe(entity);
      stop();
      heard.mockClear();
      spawn().destroy();
      expect(heard).not.toHaveBeenCalled();
      world.destroy();
    }
  });

  it('notifies the transition subscribers of one entity', () => {
    const { Tile, Task } = definitions();
    const world = createWorld();
    const target = world.spawn(Tile, Task);
    const heard = vi.fn();
    world.onTransition(target, Task, heard);
    target.destroy();
    expect(heard).toHaveBeenCalledOnce();
    world.destroy();
  });
});
