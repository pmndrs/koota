import { afterEach, expect, it, vi } from 'vitest';
import {
  createAdded,
  createQuery,
  createWorld,
  identifier,
  machine,
  Not,
  Or,
  relation,
  trait,
} from '../../src';

const world = createWorld();
afterEach(() => world.reset());

it.each(['immediate', 'deferred'])('publishes a complete %s add in argument order', (mode) => {
  const Position = trait({ x: 0 });
  const Velocity = trait({ dx: 0 });
  const Active = trait();
  const entity = world.spawn(Active);
  const moving = world.query(Position, Velocity);
  const events: string[] = [];
  const observe = (event: string) => {
    expect(moving.first).toBe(entity);
    expect(entity.get(Position)?.x).toBe(2);
    expect(entity.get(Velocity)?.dx).toBe(3);
    expect(entity.has(Active)).toBe(true);
    events.push(event);
  };
  world.onEnter([Position], () => observe('enter'));
  const Added = createAdded();
  const tracked = vi.fn();
  world.onEnter([Or(Added(Position), Added(Velocity))], tracked);
  const transient = vi.fn();
  world.onEnter([Position, Not(Velocity)], transient);
  world.onExit([Position, Not(Velocity)], transient);
  entity.onAdd(Position, () => {
    observe('add position');
    entity.remove(Active);
  });
  world.onChange(Position, () => observe('change position'));
  entity.onAdd(Active, () => observe('add active'));
  entity.onAdd(Position, () => entity.onAdd(Velocity, () => observe('add velocity')));
  const add = () => entity.add(Position({ x: 2 }), Active, Position({ x: 9 }), Velocity({ dx: 3 }));

  if (mode === 'deferred')
    world.defer(() => {
      add();
      expect(events).toEqual([]);
    });
  else add();

  expect(events).toEqual(['enter', 'add position', 'change position', 'add velocity']);
  expect(tracked.mock.calls).toEqual([[entity]]);
  expect(transient).not.toHaveBeenCalled();
  expect(entity.has(Active)).toBe(false);
});

it('settles tracking and dependent queries before publishing mixed additions', () => {
  const Ready = trait();
  const Idle = trait();
  const State = machine({ states: { Idle }, initial: Idle });
  const Name = identifier();
  const Link = relation();
  const target = world.spawn();
  const source = world.spawn(Link(target));
  const parent = world.spawn();
  const tracked = createQuery(createAdded()(Ready), Name('target'), State);
  const sources = world.query(Link(createQuery(Ready, State, Name('target'), Link(parent))));
  const entered = vi.fn();
  world.onEnter(tracked, entered);
  const seen: string[] = [];
  const observe = (kind: string) => {
    expect(sources.first).toBe(source);
    expect(target.has(Ready)).toBe(true);
    seen.push(kind);
  };
  target.onAdd(Link(parent), () => observe('link'));
  const stop = target.onTransition(State, () => observe('transition'));
  target.onChange(Name, () => observe('name'));

  world.add(target, Ready, Link(parent), State, Name('target'));
  expect(entered.mock.calls).toEqual([[target]]);
  expect(world.query(tracked).toArray()).toEqual([target]);
  expect(seen).toEqual(['link', 'transition', 'name']);
  stop();
});

it('delivers a batch to trait listeners installed by its query callback', () => {
  const Held = trait();
  const Position = trait({ x: 0 });
  const Name = identifier();
  const entity = world.spawn(Held);
  const events: string[] = [];
  world.onEnter([Position], () => {
    expect(entity.targetFor(Name)).toBe('runner');
    entity.onAdd(Held, () => events.push('held'));
    entity.onChange(Position, () => events.push(`position ${entity.get(Position)?.x}`));
    entity.onAdd(Name, () => events.push('name'));
  });

  entity.add(Held, Position({ x: 2 }), Position({ x: 9 }), Name('runner'));

  expect(events).toEqual(['position 2', 'name']);
});

it('reports a new pair once when the same add also makes its target match', () => {
  const Active = trait();
  const Link = relation();
  const entity = world.spawn();
  const added = vi.fn();
  const removed = vi.fn();
  entity.onAdd(Link(Active), added);
  entity.onRemove(Link(Not(Active)), removed);

  entity.add(Link(entity), Active);

  expect(added.mock.calls).toEqual([[entity, entity]]);
  expect(removed).not.toHaveBeenCalled();
});

it('publishes successful additions when a later initializer throws, then accepts another batch', () => {
  const First = trait();
  const Last = trait();
  const entity = world.spawn();
  const Fails = trait(() => {
    expect(entity.has(First)).toBe(true);
    throw new Error('initializer failed');
  });
  const first = world.query(First);
  const failed = world.query(First, Fails);
  const observed = vi.fn(() => [first.first, entity.has(Last)]);
  entity.onAdd(First, observed);

  expect(() => entity.add(First, Fails, Last)).toThrow('initializer failed');
  expect(observed.mock.results[0]?.value).toEqual([entity, false]);
  expect(entity.has(Fails)).toBe(false);
  expect(failed.length).toBe(0);
  const added = vi.fn();
  entity.onAdd(Last, added);
  entity.add(First, Last);
  expect(added.mock.calls).toEqual([[entity]]);
  expect(observed).toHaveBeenCalledTimes(1);
});

it('finishes publishing a failed batch and preserves the first error', () => {
  const First = trait();
  const Second = trait();
  const error = new Error('initializer failed');
  const Fails = trait(() => {
    throw error;
  });
  const followup = vi.fn(() => {
    throw new Error('follow-up failed');
  });
  const Followup = trait(() => followup());
  const entity = world.spawn();
  const entered = vi.fn(() => {
    throw new Error('query listener failed');
  });
  const first = vi.fn(() => {
    entity.add(Followup);
    throw new Error('trait listener failed');
  });
  const second = vi.fn();
  world.onEnter([First, Second], entered);
  entity.onAdd(First, first);
  entity.onAdd(Second, second);

  expect(() => entity.add(First, Second, Fails)).toThrow(error);
  expect(entered).toHaveBeenCalledExactlyOnceWith(entity);
  expect(first).toHaveBeenCalledExactlyOnceWith(entity);
  expect(second).toHaveBeenCalledExactlyOnceWith(entity);
  expect(followup).toHaveBeenCalledOnce();
});
