import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  createAdded,
  createChanged,
  createQuery,
  createWorld,
  identifier,
  Or,
  relation,
  trait,
  type Entity,
} from '../../src';

describe('query settlement', () => {
  const world = createWorld();
  afterEach(() => world.reset());

  it('updates both keys before recording a filtered pair entering or leaving', () => {
    const Name = identifier();
    const Link = relation();
    const parent = world.spawn(Name('open'));
    const child = world.spawn(Link(parent));
    const open = Link(createQuery(Name('open')));
    const closed = Link(createQuery(Name('closed')));
    const either = createQuery(Or(open, closed));
    const added = createQuery(createAdded()(closed, open));
    const event = vi.fn();
    world.query(added);
    world.onEnter(either, event);
    world.onExit(either, event);
    world.onEnter(added, event);
    world.onExit(added, event);

    parent.add(Name('closed'));
    parent.add(Name('open'));
    expect(world.query(either).first).toBe(child);
    expect(world.query(added)).toHaveLength(0);
    expect(event).not.toHaveBeenCalled();
    parent.add(Name('archived'));
    expect(event).toHaveBeenCalledExactlyOnceWith(child);
  });

  it('delivers a nested write after both listeners finish the earlier event', () => {
    const Value = trait({ n: 0 });
    const entity = world.spawn(Value);
    const changed = createQuery(createChanged()(Value));
    const events: string[] = [];
    world.onEnter(changed, () => {
      events.push('first');
      if (events.length === 1) entity.set(Value, { n: 2 });
    });
    world.onEnter(changed, () => events.push('second'));

    entity.set(Value, { n: 1 });
    expect(events).toEqual(['first', 'second', 'first', 'second']);
  });

  it('only delivers pending events to listeners still subscribed to that event', () => {
    const Value = trait({ n: 0 });
    const entity = world.spawn(Value);
    const changed = createQuery(createChanged()(Value));
    const late = vi.fn();
    const replace = world.onEnter(changed, () => {
      replace();
      stop();
      world.onEnter(changed, late);
      entity.set(Value, { n: 2 });
    });
    const stop = world.onEnter(changed, late);

    entity.set(Value, { n: 1 });
    expect(late).toHaveBeenCalledExactlyOnceWith(entity);
  });

  it('settles the pair and its wildcard before reporting the last edge leaving', () => {
    const Link = relation();
    const target = world.spawn();
    const entity = world.spawn(Link(target));
    const any = world.query(Link('*'));
    const seen: Entity[][] = [];
    world.onExit([Link(target)], () => seen.push(any.toArray()));

    entity.remove(Link(target));
    expect(seen).toEqual([[]]);
  });

  it('makes all rows written by each visible to the first change listener', () => {
    const Value = trait({ n: 0 });
    const changed = createQuery(createChanged()(Value));
    const rows = [world.spawn(Value), world.spawn(Value)];
    world.query(changed);
    const seen: Entity[][] = [];
    world.onChange(Value, () => seen.push(world.query(changed).toArray()));

    world.query(Value).each((v) => {
      v.n++;
    });
    expect(seen).toEqual([rows, []]);
  });
});
