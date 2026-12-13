import { describe, expect, it, vi } from 'vitest';
import {
  whenSettled,
  createChanged,
  createWorld,
  Not,
  relation,
  trait,
  type Entity,
} from '../../src';
import { members } from '../utils/members';

const Position = trait({ x: 0 });
const Velocity = trait({ dx: 0 });
const Tag = trait();

describe('deferred structural changes', () => {
  it('bounds hook-generated waves and recovers without pending commands or callbacks', () => {
    const world = createWorld();
    const entity = world.spawn();
    const observed = vi.fn();
    world.onAdd(Tag, whenSettled(observed));
    let calls = 0;
    const stopAdd = world.onAdd(Tag, (entity) => {
      // Keep a broken drain finite so this regression cannot hang the test runner.
      if (++calls < 200000) entity.remove(Tag);
    });
    const stopRemove = world.onRemove(Tag, (entity) => {
      if (++calls < 200000) entity.add(Tag);
    });

    expect(() => entity.add(Tag)).toThrow('did not settle after 100000 waves');
    expect(calls).toBeLessThan(200000);
    expect(observed).not.toHaveBeenCalled();
    stopAdd();
    stopRemove();

    const present = entity.has(Tag);
    world.defer(() => entity.add(Velocity));
    expect(entity.has(Tag)).toBe(present);
    expect(entity.has(Velocity)).toBe(true);
    expect(observed).not.toHaveBeenCalled();
    entity.remove(Tag);
    entity.add(Tag);
    expect(observed).toHaveBeenCalledTimes(1);
    world.reset();
    world.destroy();
  });

  it('finishes command waves in call order before settled callbacks even when a command throws', () => {
    const world = createWorld();
    const entities = Array.from({ length: 4 }, () => world.spawn());
    const events: Entity[] = [];
    const observed: number[] = [];
    world.onAdd(
      Tag,
      whenSettled(() => observed.push(world.query(Tag).length))
    );
    world.onAdd(Tag, (entity) => {
      events.push(entity);
      if (entity === entities[0]) {
        entities[2].add(Tag);
        throw new Error('first wave');
      }
      if (entity === entities[2]) {
        entities[3].add(Tag);
        throw new Error('second wave');
      }
    });

    expect(() =>
      world.defer(() => {
        entities[0].add(Tag);
        entities[1].add(Tag);
      })
    ).toThrow('first wave');

    expect(events).toEqual(entities);
    expect(observed).toEqual([4]);
    world.destroy();
  });

  it.each(['set', 'upsert', 'changed'] as const)(
    'defers Changed query callback edits until every %s notification completes',
    (operation) => {
      const world = createWorld();
      const entity = world.spawn(Position);
      const First = createChanged();
      const Second = createChanged();
      const events: string[] = [];
      world.onEnter([First(Position)], () => {
        events.push('first');
        entity.remove(Position);
        expect(entity.has(Position)).toBe(true);
      });
      world.onEnter([Second(Position)], () => {
        events.push('second');
        entity.destroy();
        expect(entity.isAlive()).toBe(true);
      });
      entity.onChange(Position, () => {
        events.push('change');
        expect(entity.get(Position)?.x).toBe(operation === 'changed' ? 0 : 7);
      });
      world.query(First(Position));
      world.query(Second(Position));

      if (operation === 'changed') entity.changed(Position);
      else entity[operation](Position, { x: 7 });

      expect(events).toEqual(['first', 'second', 'change']);
      expect(entity.isAlive()).toBe(false);
      world.destroy();
    }
  );

  it('applies walk changes in call order when the outermost walk ends', () => {
    const world = createWorld();
    const a = world.spawn(Position);
    const b = world.spawn(Position);
    const c = world.spawn(Position);
    const visited: Entity[] = [];

    world.query(Position).each((position, entity) => {
      visited.push(entity);
      position.x = 1;
      if (entity !== a) return;
      b.remove(Position);
      c.destroy();
      a.add(Velocity);
      a.remove(Velocity);
      // Nothing has changed yet. Every row keeps its data and the world reads as it started.
      expect(b.has(Position)).toBe(true);
      expect(c.isAlive()).toBe(true);
      expect(a.has(Velocity)).toBe(false);
      expect(world.query(Position).length).toBe(3);
    });

    expect(visited).toEqual([a, b, c]);
    expect(b.has(Position)).toBe(false);
    expect(b.get(Position)).toBeUndefined();
    expect(c.isAlive()).toBe(false);
    expect(a.has(Velocity)).toBe(false);
    expect(a.get(Position)?.x).toBe(1);
    expect(world.query(Position).toArray()).toEqual([a]);
    world.destroy();
  });

  it('flushes only when the outermost walk ends', () => {
    const world = createWorld();
    const a = world.spawn(Position, Tag);
    const b = world.spawn(Position, Tag);

    world.query(Position).forEach((entity) => {
      world.query(Tag).each((tagged) => {
        if (tagged === entity) tagged.remove(Tag);
      });
      // The nested walk ended, but the outer one still holds the scope.
      expect(entity.has(Tag)).toBe(true);
    });
    expect(a.has(Tag)).toBe(false);
    expect(b.has(Tag)).toBe(false);
    world.destroy();
  });

  it('reserves handles inside a walk and queues edits behind the spawn', () => {
    const world = createWorld();
    const parent = world.spawn(Position({ x: 5 }));
    let child!: Entity;

    world.query(Position).each((position, entity) => {
      if (entity !== parent) return;
      child = world.spawn(Position({ x: position.x + 1 }));
      child.upsert(Position, { x: 9 });
      expect(child.has(Position)).toBe(false);
      expect(child.get(Position)).toBeUndefined();
      expect(world.query(Position).toArray()).toEqual([parent]);
    });

    expect(child.get(Position)?.x).toBe(9);
    expect(members(world.query(Position).toArray())).toEqual(members([parent, child]));
    world.destroy();
  });

  it('builds a hierarchy before either entity has a row and publishes in command order', () => {
    const world = createWorld();
    const ChildOf = relation();
    const before = world.entities;
    const events: Entity[] = [];
    world.onEntitySpawn((entity) => events.push(entity));
    const added = vi.fn();
    const [parent, child] = world.defer(() => {
      const parent = world.spawn(Position);
      const child = world.defer(() => world.spawn(Position, ChildOf(parent)));
      parent.add(Velocity);
      parent.onAdd(Velocity, added);
      child.remove(Position);

      expect(parent.isAlive()).toBe(false);
      expect(world.has(child)).toBe(false);
      expect(world.entities).toEqual(before);
      expect(world.query(Not(Tag))).toHaveLength(0);
      expect(world.query(Position)).toHaveLength(0);
      expect(events).toEqual([]);
      return [parent, child];
    });

    expect(events).toEqual([parent, child]);
    expect(added).toHaveBeenCalledOnce();
    expect(child.isAlive()).toBe(true);
    expect(parent.has(Velocity)).toBe(true);
    expect(child.has(ChildOf(parent))).toBe(true);
    expect(world.query(Position).toArray()).toEqual([parent]);
    world.destroy();
  });

  it('keeps reserved handles valid across destroys, recycled ids and page boundaries', () => {
    const world = createWorld();
    const old = world.spawn(Tag);
    const recycled = world.spawn(Tag);
    recycled.destroy();
    const handles = world.defer(() => {
      old.destroy();
      const pending = Array.from({ length: 1025 }, () => world.spawn(Tag));
      pending[0].destroy();
      pending[0].add(Position);
      pending[1].add(Velocity);
      expect(pending[0].id()).toBe(recycled.id());
      expect(pending[0].has(Tag)).toBe(false);
      expect(world.query(Tag).toArray()).toEqual([old]);
      return pending;
    });

    expect(old.isAlive()).toBe(false);
    expect(recycled.isAlive()).toBe(false);
    expect(handles[0].isAlive()).toBe(false);
    expect(world.query(Position)).toHaveLength(0);
    expect(world.query(Velocity).first).toBe(handles[1]);
    expect(members(world.query(Tag))).toEqual(members(handles.slice(1)));
    world.destroy();
  });

  it('applies changes made inside for...of at once while the loop keeps its starting sequence', () => {
    const world = createWorld();
    const a = world.spawn(Position);
    const b = world.spawn(Position);
    const c = world.spawn(Position);
    const visited: Entity[] = [];

    for (const entity of world.query(Position)) {
      visited.push(entity);
      if (entity !== a) continue;
      a.remove(Position);
      b.destroy();
      expect(a.has(Position)).toBe(false);
      expect(b.isAlive()).toBe(false);
      expect(world.query(Position).toArray()).toEqual([c]);
    }

    expect(visited).toEqual([a, b, c]);
    world.destroy();
  });

  it('defers changes made inside world.defer, for...of included, and returns its result', () => {
    const world = createWorld();
    const entities = [world.spawn(Position), world.spawn(Position), world.spawn(Position)];
    const query = world.query(Position);

    const result = world.defer(() => {
      for (const entity of world.query(Position)) {
        entity.destroy();
        expect(entity.isAlive()).toBe(true);
      }
      return query.length;
    });

    expect(result).toBe(3);
    expect(entities.every((entity) => !entity.isAlive())).toBe(true);
    expect(world.query(Position).length).toBe(0);
    world.destroy();
  });

  it('leaves the world unaffected by an iterator that never finishes', () => {
    const world = createWorld();
    const a = world.spawn(Position);
    const b = world.spawn(Position);
    const iterator = world.query(Position)[Symbol.iterator]();
    expect(iterator.next().value).toBe(a);

    a.remove(Position);
    expect(a.has(Position)).toBe(false);
    expect(world.query(Position).toArray()).toEqual([b]);
    world.query(Position).each((_position, entity) => {
      entity.remove(Position);
      expect(entity.has(Position)).toBe(true);
    });
    expect(world.query(Position).length).toBe(0);
    // The abandoned iterator still reads the sequence it started with.
    expect(iterator.next().value).toBe(b);
    world.reset();
    world.destroy();
  });

  it('defers changes made by hooks until the operation that reached them completes', () => {
    const world = createWorld();
    const Link = relation();
    const a = world.spawn();
    const b = world.spawn();
    const source = world.spawn(Link(a), Link(b));
    const seen: (Entity | undefined)[] = [];

    // A relation remove hook that removes another pair, the Flecs observer pattern.
    source.onRemove(Link, (_, target) => {
      seen.push(target as Entity);
      if (target !== a) return;
      source.remove(Link(b));
      // The hook's removal waits for the one that reached it to complete.
      expect(source.has(Link(b))).toBe(true);
      expect(source.targetsFor(Link)).toEqual([a, b]);
    });

    source.remove(Link(a));
    expect(seen).toEqual([a, b]);
    expect(source.targetsFor(Link)).toEqual([]);
    world.destroy();
  });

  it('defers a removal made by an onAdd hook and a destroy made by an onChange hook', () => {
    const world = createWorld();
    const entity = world.spawn();
    entity.onAdd(Velocity, () => {
      entity.remove(Position);
      expect(entity.has(Position)).toBe(true);
    });

    entity.add(Position, Velocity);
    expect(entity.has(Position)).toBe(false);
    expect(entity.has(Velocity)).toBe(true);

    const other = world.spawn(Position);
    other.onChange(Position, () => other.destroy());
    other.set(Position, { x: 2 });
    expect(other.isAlive()).toBe(false);
    world.destroy();
  });

  it('queues hook spawns behind commands already waiting, including bulk changes', () => {
    const world = createWorld();
    const first = world.spawn();
    let spawned!: Entity;
    world.onAdd(Tag, () => {
      spawned = world.spawn(Position);
      expect(spawned.isAlive()).toBe(false);
      world.query(Position).remove(Position);
    });
    world.defer(() => {
      first.add(Tag);
      world.query(Position).add(Velocity);
    });

    expect(spawned.isAlive()).toBe(true);
    expect(spawned.has(Velocity)).toBe(false);
    expect(spawned.has(Position)).toBe(false);
    world.destroy();
  });

  it('keeps the entity and its row private until every initializer finishes', () => {
    for (const mode of ['first', 'registered', 'deferred', 'multiple']) {
      const world = createWorld();
      const Value = trait({ x: 0 });
      if (mode === 'registered') world.query(Value);
      const before = world.entities;
      const config = Value({
        get x() {
          expect(world.entities).toEqual(before);
          expect(world.query()).toHaveLength(0);
          expect(world.query(Value)).toHaveLength(0);
          return 7;
        },
      });
      const entity =
        mode === 'deferred'
          ? world.defer(() => world.spawn(config))
          : mode === 'multiple'
            ? world.spawn(Tag, config)
            : world.spawn(config);
      expect(entity.get(Value)).toEqual({ x: 7 });
      world.destroy();
    }
  });

  it('only reports negative query matches for successfully published entities', () => {
    const world = createWorld();
    const Broken = trait({
      value: () => {
        throw new Error('incomplete');
      },
    });
    const entered: Entity[] = [];
    const exited: Entity[] = [];
    world.onEnter([Not(Tag)], (entity) => entered.push(entity));
    world.onExit([Not(Tag)], (entity) => exited.push(entity));
    expect(() => world.spawn(Broken)).toThrow('incomplete');
    world.spawn(Tag);
    const visible = world.spawn(Position);
    expect(entered).toEqual([visible]);
    expect(exited).toEqual([]);
    visible.destroy();
    expect(exited).toEqual([visible]);
    world.destroy();
  });

  it('discards a failed mixed spawn without publishing an edge or accepting later edits', () => {
    const world = createWorld();
    const ChildOf = relation({ exclusive: true });
    const parent = world.spawn();
    const Broken = trait({
      value: () => {
        throw new Error('bad child');
      },
    });
    const added = vi.fn();
    world.onAdd(ChildOf, added);
    let child!: Entity;
    expect(() =>
      world.defer(() => {
        child = world.spawn(ChildOf(parent), Position, Broken);
        child.add(Tag);
        world.spawn(Velocity);
      })
    ).toThrow('bad child');
    expect(child.isAlive()).toBe(false);
    expect(added).not.toHaveBeenCalled();
    expect(world.query(ChildOf(parent))).toHaveLength(0);
    expect(world.query(Tag)).toHaveLength(0);
    expect(world.query(Position)).toHaveLength(0);
    expect(world.query(Velocity)).toHaveLength(1);
    world.destroy();
  });

  it('keeps a published entity when its add listener throws', () => {
    const world = createWorld();
    world.onAdd(Tag, (entity) => {
      entity.add(Velocity);
      throw new Error('listener');
    });
    expect(() => world.spawn(Tag, Position({ x: 5 }))).toThrow('listener');
    expect(world.query(Tag, Velocity).first?.get(Position)).toEqual({ x: 5 });
    world.destroy();
  });

  it('reports the first failure and finishes later commands for immediate and deferred writes', () => {
    for (const deferred of [false, true]) {
      const world = createWorld();
      const entity = world.spawn(Position);
      world.onAdd(Tag, (e) => {
        e.add(Velocity);
        throw new Error('first');
      });
      world.onAdd(Velocity, () => {
        throw new Error('second');
      });
      const add = () => world.query(Position).add(Tag);
      expect(() => (deferred ? world.defer(add) : add())).toThrow('first');
      expect(entity.has(Velocity)).toBe(true);
      world.destroy();
    }
  });

  it('invalidates a failed spawn before later commands and finishes the queue', () => {
    const world = createWorld();
    const Broken = trait({
      value: () => {
        throw new Error('initialization failed');
      },
    });
    const spawned: Entity[] = [];
    world.onEntitySpawn((entity) => spawned.push(entity));
    let failed!: Entity;
    let next!: Entity;
    expect(() =>
      world.defer(() => {
        failed = world.spawn(Broken);
        failed.add(Tag);
        next = world.spawn(Position);
      })
    ).toThrow('initialization failed');

    expect(spawned).toEqual([next]);
    expect(failed.isAlive()).toBe(false);
    expect(world.query(Not(Tag)).toArray()).toEqual([next]);
    const replacement = world.spawn();
    expect(replacement.id()).toBe(failed.id());
    expect(replacement).not.toBe(failed);
    world.destroy();
  });

  it('drops deferred commands for an entity destroyed earlier in the log', () => {
    const world = createWorld();
    const entity = world.spawn(Position);
    const added = vi.fn();
    world.onAdd(Velocity, added);

    world.defer(() => {
      entity.destroy();
      entity.add(Velocity);
      entity.remove(Position);
    });

    expect(entity.isAlive()).toBe(false);
    expect(added).not.toHaveBeenCalled();
    world.destroy();
  });

  it('keeps commands added by hooks during the flush in the same drain', () => {
    const world = createWorld();
    const entities = [world.spawn(Position), world.spawn(Position)];
    world.onRemove(Position, (entity) => entity.add(Tag));

    world.query(Position).each((_, entity) => entity.remove(Position));

    for (const entity of entities) {
      expect(entity.has(Position)).toBe(false);
      expect(entity.has(Tag)).toBe(true);
    }
    world.destroy();
  });

  it('refuses to reset or destroy the world inside a scope', () => {
    const world = createWorld();
    world.spawn(Position);
    expect(() => world.defer(() => world.reset())).toThrow(/DEFER_SCOPE/);
    world.query(Position).each(() => {
      expect(() => world.destroy()).toThrow(/DEFER_SCOPE/);
    });
    expect(world.query(Position).length).toBe(1);
    world.destroy();
  });

  it('defers upsert as a whole so the last upsert wins and a pending removal is honored', () => {
    const world = createWorld();
    const fresh = world.spawn();
    const present = world.spawn(Position({ x: 1 }));

    world.defer(() => {
      fresh.upsert(Position, { x: 1 });
      fresh.upsert(Position, { x: 2 });
      present.remove(Position);
      present.upsert(Position, { x: 7 });
      expect(fresh.has(Position)).toBe(false);
      expect(present.get(Position)?.x).toBe(1);
    });

    expect(fresh.get(Position)?.x).toBe(2);
    expect(present.get(Position)?.x).toBe(7);
    world.destroy();
  });

  it('drops a deferred pair add whose target died earlier in the log', () => {
    const world = createWorld();
    const Link = relation();
    const source = world.spawn();
    const target = world.spawn();

    // With assertions on the apply throws, with them off the pair is dropped. Either way the
    // target id is free for the next spawn without an incoming pair.
    expect(() =>
      world.defer(() => {
        target.destroy();
        source.add(Link(target));
      })
    ).toThrow(/ENTITY_ALIVE/);
    expect(source.targetsFor(Link)).toEqual([]);
    const recycled = world.spawn();
    expect(world.query(Link(recycled)).length).toBe(0);
    world.destroy();
  });

  it('drops a pair that a destroy hook spawns onto the dying entity', () => {
    const world = createWorld();
    const Link = relation();
    const dying = world.spawn(Tag);
    let spawned: Entity | undefined;
    world.onRemove(Tag, (entity) => {
      spawned = world.spawn(Link(entity));
    });

    dying.destroy();

    expect(spawned!.isAlive()).toBe(true);
    expect(spawned!.targetsFor(Link)).toEqual([]);
    const recycled = world.spawn();
    expect(world.query(Link(recycled)).length).toBe(0);
    world.destroy();
  });

  it('drops changes that teardown hooks log during a reset', () => {
    const world = createWorld();
    const Config = trait({ ready: false });
    world.add(Config);
    // The world entity is still alive while its own traits leave, so the add is logged. The new
    // world entity is a different handle, so the dead entity rule drops the command.
    let pending!: Entity;
    world.onRemove(Config, () => {
      world.add(Tag);
      pending = world.spawn(Tag);
    });

    world.reset();
    expect(world.has(pending)).toBe(false);
    expect(world.has(Tag)).toBe(false);
    expect(world.entities.length).toBe(1);
    world.destroy();
  });
});
