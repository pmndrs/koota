import { describe, expect, it, vi } from 'vitest';
import {
  createWorld,
  identifier,
  machine,
  Not,
  Or,
  ordered,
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
  it.each(['one by one', 'as a view'])('releases states, keys and pairs %s', (how) => {
    const play = (followed: boolean) => {
      const { Tile, Idle, Loading, Task, PartOf, Likes, Near, Name, Team, Seat } = definitions();
      const world = createWorld();
      // Anyone who hears of every destroy sends each of them the full way.
      if (followed) world.onEntityDestroy(() => {});
      const parent = world.spawn();
      const other = world.spawn();
      const seen: unknown[] = [];
      for (let round = 0; round < 3; round++) {
        const spawned: Entity[] = [];
        for (let i = 0; i < 100; i++) {
          const entity = world.spawn(
            Tile({ id: i }),
            i % 2 ? Loading({ progress: i }) : Task,
            PartOf(i % 3 ? parent : other, { order: i }),
            Likes(parent, { much: i }),
            Likes(other),
            Name(`name ${i}`),
            Team(i % 2 ? 'odd' : 'even'),
            Seat(`seat ${i}`)
          );
          if (i % 5 === 0) entity.add(Near(parent));
          spawned.push(entity);
        }
        const survivor = world.spawn(Task, PartOf(parent), Team('odd'));
        if (how === 'as a view') world.query(Tile).destroy(60);
        else for (let i = 99; i >= 40; i--) spawned[i].destroy();
        const left = spawned.filter((entity) => entity.isAlive());
        const index = (list: readonly Entity[]) =>
          list
            .map((entity) => (entity === survivor ? -1 : spawned.indexOf(entity)))
            .sort((a, b) => a - b);
        seen.push(
          left.length,
          index([...world.query(Idle)]),
          index([...world.query(Loading)]),
          index([...world.query(PartOf(parent))]),
          index([...world.query(PartOf(other))]),
          index([...world.query(Likes(other), Near(parent))]),
          index(world.lookupAll(Team('odd'))),
          spawned.map((_, i) => world.lookup(Name(`name ${i}`)) !== undefined),
          spawned.map((_, i) => world.lookup(parent, Seat(`seat ${i}`)) !== undefined),
          left.map((entity) => [entity.get(Likes(parent)), entity.get(PartOf('*' as never))])
        );
        // An entity on a used id starts without anything.
        for (let i = 0; i < 80; i++) {
          const entity = world.spawn();
          seen.push(
            [Tile, Idle, Loading, Task, PartOf('*'), Likes('*'), Near('*'), Name('name 50')].some(
              (term) => entity.has(term as never)
            ),
            entity.targetsFor(Likes).length,
            Task.current(entity)
          );
          entity.add(Loading, Likes(other));
          seen.push(entity.get(Loading), entity.get(Likes(other)), entity.targetsFor(Likes).length);
          entity.destroy();
        }
        for (const entity of [...left, survivor]) entity.destroy();
        seen.push(world.query(Task).length, world.query(PartOf('*')).length);
      }
      parent.destroy();
      world.destroy();
      return seen;
    };
    expect(play(false)).toEqual(play(true));
  });

  it('tells whoever starts to listen after a quiet destroy', () => {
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

  it('takes a destroyed child out of an ordered list made later', () => {
    const { PartOf, Task } = definitions();
    const world = createWorld();
    const parent = world.spawn();
    world.spawn(Task, PartOf(parent)).destroy();
    const Children = ordered(PartOf);
    parent.add(Children);
    const child = world.spawn(Task, PartOf(parent));
    const kept = world.spawn(Task, PartOf(parent));
    child.destroy();
    expect([...parent.get(Children)!]).toEqual([kept]);
    world.destroy();
  });

  it('destroys the targets that go with their source', () => {
    const Contains = relation({ autoDestroy: 'target' });
    const world = createWorld();
    const item = world.spawn();
    const bag = world.spawn(Contains(item));
    bag.destroy();
    expect(item.isAlive()).toBe(false);
    world.destroy();
  });

  it('notifies per-entity transition subscribers and recovers after dropping a key query', () => {
    const { Tile, Task, Near, Name } = definitions();
    const world = createWorld();
    const parent = world.spawn();
    const target = world.spawn(Tile, Task);
    const heard = vi.fn();
    world.onTransition(target, Task, heard);
    target.destroy();
    expect(heard).toHaveBeenCalledOnce();

    // A key query anchored on a target is dropped when that target dies, freeing the key again.
    const entity = world.spawn(Tile, Name('one'), Near(parent));
    expect(world.query(Name('one'), Near(parent)).length).toBe(1);
    parent.destroy();
    entity.destroy();
    expect(world.lookup(Name('one'))).toBeUndefined();
    world.destroy();
  });
});
