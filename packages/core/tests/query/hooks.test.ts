import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createQuery, createWorld, Or, relation, trait, Where } from '../../src';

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

    it('gives every reader of a query the same entities inside enter and exit hooks', () => {
      const entity = world.spawn(Position, Value);
      const other = world.spawn(Position, Value);
      const seen: string[] = [];
      const report = () => {
        const query = world.query(Position, Value);
        const walked: number[] = [];
        query.each((_position, _value, member) => walked.push(member));
        const listed = [...query.toArray()].sort((a, b) => a - b);
        seen.push(
          JSON.stringify([listed, walked.sort((a, b) => a - b), [...query].length, query.length])
        );
      };
      world.onExit([Position], report);
      world.onEnter([Position], report);
      // The walked query has a hook of its own and is settled after the one that reports.
      world.onEnter([Position, Value], () => {});
      entity.remove(Position);
      entity.add(Position);
      entity.destroy();
      const both = [entity, other].sort((a, b) => a - b);
      expect(seen).toEqual([
        JSON.stringify([[other], [other], 1, 1]),
        JSON.stringify([both, both, 2, 2]),
        JSON.stringify([[other], [other], 1, 1]),
      ]);
    });

    it('settles a filtered query before a hook hears of traits added together', () => {
      const High = Where(Value, (value) => value.value > 0);
      const entity = world.spawn(Value({ value: 1 }));
      const seen: number[] = [];
      world.query(Bar, High);
      world.onEnter([Foo], () => seen.push(world.query(Bar, High).length));
      entity.add(Foo, Bar);
      world.spawn(Value({ value: 2 }), Foo, Bar);
      expect(seen).toEqual([1, 2]);
    });

    it('hands a hook the current entities of a query its write has yet to tell', () => {
      const entity = world.spawn(Bar);
      const seen: number[] = [];
      world.onEnter([Foo], () => seen.push([...world.query(Foo, Bar)].length));
      world.onExit([Foo], () => seen.push([...world.query(Foo, Bar)].length));
      world.onEnter([Foo, Bar], () => {});
      world.onExit([Foo, Bar], () => {});
      expect([...world.query(Foo, Bar)]).toEqual([]);
      entity.add(Foo);
      expect([...world.query(Foo, Bar)]).toEqual([entity]);
      entity.remove(Foo);
      expect(seen).toEqual([1, 0]);
    });

    it('lets go of a dying entity when a query starts to keep its list while the entity dies', () => {
      const Linked = relation();
      const target = world.spawn();
      const dying = world.spawn(Linked(target), Value);
      const kept = world.spawn(Linked(target), Value);
      expect(world.query(Linked('*')).length).toBe(2);
      const entered: number[] = [];
      let armed = true;
      world.onRemove(Value, () => {
        if (!armed) return;
        armed = false;
        world.onEnter([Linked('*')], (member) => entered.push(member));
      });
      dying.destroy();
      expect(world.query(Linked('*')).toArray()).toEqual([kept]);
      const next = world.spawn(Linked(target), Value);
      expect(new Set(world.query(Linked('*')))).toEqual(new Set([kept, next]));
      expect(entered).toEqual([next]);
    });
  });
});
