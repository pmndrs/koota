import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createQuery, createWorld, Not, Or, relation, trait, Where, type Entity } from '../../src';
import { members } from '../utils/members';

const Position = trait({ x: 0, y: 0 });
const Foo = trait();
const Bar = trait();
const Value = trait({ value: 0 });

describe('query hooks', () => {
  const world = createWorld();

  beforeEach(() => {
    world.reset();
  });

  describe('onEnter / onExit', () => {
    it('follows a relation target that gains or loses several traits at once', () => {
      const ChildOf = relation();
      const parent = world.spawn();
      const child = world.spawn(ChildOf(parent));
      const children = world.query(ChildOf(Foo));

      parent.add(Foo, Bar);
      expect(children.toArray()).toEqual([child]);
      parent.remove(Foo, Bar);
      expect(children.toArray()).toEqual([]);
    });

    it.each(['add', 'remove'] as const)(
      'updates every query when a subscriber destroys its relation target during %s',
      (event) => {
        const Tag = trait();
        const ChildOf = relation();
        const parent = world.spawn();
        const child = world.spawn(ChildOf(parent));
        if (event === 'remove') child.add(Tag);
        const on = event === 'add' ? 'onEnter' : 'onExit';
        const notified = vi.fn();
        world[on]([Tag, ChildOf(parent)], () => parent.destroy());
        world[on]([Tag], notified);

        child[event](Tag);

        expect(world.query(Tag).toArray()).toEqual(event === 'add' ? [child] : []);
        expect(notified.mock.calls).toEqual([[child]]);
      }
    );

    it('can be subscribed to for a stream of updates', () => {
      const event = { entity: 0 };
      const staticCb = vi.fn((entity) => {
        event.entity = entity;
      });

      // Static query subscriptions.
      const entity = world.spawn();

      // With a cache key.
      const queryKey = createQuery(Position, Foo);
      world.onEnter(queryKey, staticCb);
      world.onExit(queryKey, staticCb);

      entity.add(Position);
      expect(staticCb).toHaveBeenCalledTimes(0);

      entity.add(Foo);
      expect(staticCb).toHaveBeenCalledTimes(1);
      expect(event.entity).toBe(entity);

      entity.remove(Foo);
      expect(staticCb).toHaveBeenCalledTimes(2);
      expect(event.entity).toBe(entity);

      // With parameters.
      world.onEnter([Position, Bar], staticCb);
      world.onExit([Position, Bar], staticCb);

      entity.add(Position);
      expect(staticCb).toHaveBeenCalledTimes(2);

      entity.add(Bar);
      expect(staticCb).toHaveBeenCalledTimes(3);
      expect(event.entity).toBe(entity);

      entity.remove(Bar);
      expect(staticCb).toHaveBeenCalledTimes(4);
      expect(event.entity).toBe(entity);

      entity.remove(Position);
      expect(staticCb).toHaveBeenCalledTimes(4);
    });

    it('calls onEnter after the traits are added with data', () => {
      const values: number[] = [];
      world.onEnter([Position], (entity) => values.push(entity.get(Position)!.x));
      world.onEnter([Position, Value], (entity) => values.push(entity.get(Value)!.value));

      world.spawn(Position({ x: 10, y: 20 }), Value({ value: 5 }));
      const entity = world.spawn();
      entity.add(Position({ x: 11, y: 21 }));

      expect(values).toEqual([10, 5, 11]);
    });

    it('reports an entity once while it keeps matching in more than one way', () => {
      const Link = relation();
      const events: string[] = [];
      const either = world.spawn();
      world.onEnter([Or(Foo, Bar)], () => events.push('or enter'));
      world.onExit([Or(Foo, Bar)], () => events.push('or exit'));

      either.add(Foo);
      either.add(Bar);
      either.remove(Foo);
      either.remove(Bar);
      expect(events.splice(0)).toEqual(['or enter', 'or exit']);

      const first = world.spawn();
      const second = world.spawn();
      world.spawn(Link(first), Link(second));
      world.onEnter([Link(Position)], () => events.push('filter enter'));
      world.onExit([Link(Position)], () => events.push('filter exit'));

      first.add(Position);
      second.add(Position);
      first.remove(Position);
      second.remove(Position);
      expect(events).toEqual(['filter enter', 'filter exit']);
    });

    it('shows current matches in enter and exit hooks, including during destroy', () => {
      const player = world.spawn(Position, Value);
      const other = world.spawn(Position, Value);
      const seen: Entity[][] = [];
      const report = () => {
        const moving = world.query(Position, Value);
        const walked: Entity[] = [];
        moving.each((_position, _value, entity) => walked.push(entity));
        expect(members(walked)).toEqual(members(moving));
        expect(moving).toHaveLength(walked.length);
        seen.push(members(walked));
      };
      world.onEnter([Position], report);
      const stop = world.onExit([Position], report);
      const entered = vi.fn();
      world.onEnter([Position, Value], entered);

      player.remove(Position);
      player.add(Position);
      player.destroy();
      stop();

      expect(entered).toHaveBeenCalledExactlyOnceWith(player);
      expect(seen).toEqual([[other], members([player, other]), [other]]);
    });

    it('shows all matching traits to a filtered query inside an enter hook', () => {
      const High = Where(Value, (value) => value.value > 0);
      const entity = world.spawn(Value({ value: 1 }));
      const seen: number[] = [];
      const matching = world.query(Bar, High);
      world.onEnter([Foo], () => seen.push(matching.length));
      entity.add(Foo, Bar);
      world.spawn(Value({ value: 2 }), Foo, Bar);
      expect(seen).toEqual([1, 2]);
    });

    it('lets an exit hook read the last value while queries already exclude the dying entity', () => {
      const survivor = world.spawn(Position, Value({ value: 3 }));
      const dying = world.spawn(Position, Value({ value: 7 }));
      const remaining: Entity[] = [];
      const scores: number[] = [];
      const stop = world.onExit([Position], (entity) => {
        scores.push(entity.get(Value)!.value);
        world.query(Value).each((_value, member) => remaining.push(member));
      });

      dying.destroy();
      stop();

      expect(scores).toEqual([7]);
      expect(remaining).toEqual([survivor]);
    });

    it('finishes destroying an entity when an exit hook throws', () => {
      const other = world.spawn(Position, Value);
      const entity = world.spawn(Position, Value);
      const stop = world.onExit([Position], () => {
        throw new Error('exit failed');
      });

      expect(() => entity.destroy()).toThrow('exit failed');
      stop();

      expect(world.has(entity)).toBe(false);
      expect(world.query(Value).toArray()).toEqual([other]);
    });

    it('skips transient matches when removing several traits together', () => {
      const transient = vi.fn();
      world.onEnter([Bar, Not(Foo)], transient);
      world.onExit([Bar, Not(Foo)], transient);
      const entity = world.spawn(Foo, Bar);

      entity.remove(Foo, Bar);

      expect(transient).not.toHaveBeenCalled();
      expect(entity.has(Foo) || entity.has(Bar)).toBe(false);
    });
  });
});
