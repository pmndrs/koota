import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  createAdded,
  createChanged,
  createQuery,
  createWorld,
  identifier,
  machine,
  Or,
  relation,
  Self,
  trait,
  Where,
  type Entity,
} from '../../src';

describe('query settlement', () => {
  const world = createWorld();
  afterEach(() => world.reset());

  it.each([
    ['Added', createAdded],
    ['Changed', createChanged],
  ] as const)(
    'reports one %s entry when an unread gain is removed and added again',
    (_, createTracker) => {
      const Position = trait({ x: 0 });
      const Active = trait();
      const Tracked = createTracker();
      const query = createQuery(Tracked(Position), Active);
      const entered = vi.fn();
      world.onEnter(query, entered);

      const entity = world.spawn(Position);
      entity.remove(Position);
      entity.add(Active, Position);

      expect(entered).toHaveBeenCalledExactlyOnceWith(entity);
      expect(world.query(query).toArray()).toEqual([entity]);
    }
  );

  it('settles both Or branches together and reports later writes separately', () => {
    const Position = trait({ x: 0 });
    const Active = trait();
    const Changed = createChanged();
    const entered = vi.fn();
    world.onEnter([Or(Changed(Position), Active)], entered);

    const first = world.spawn(Position, Active);
    const second = world.spawn();
    second.add(Active, Position);
    expect(entered.mock.calls).toEqual([[first], [second]]);

    entered.mockClear();
    first.set(Position, { x: 1 });
    first.set(Position, { x: 2 });
    expect(entered.mock.calls).toEqual([[first], [first]]);
  });

  it('repeats entries only for the rows whose tracked value changed in this walk', () => {
    const Position = trait({ x: 0 });
    const Health = trait({ hp: 10 });
    const Changed = createChanged();
    const query = createQuery(
      Changed(Position),
      Where(Health, (h) => h.hp > 0)
    );
    const first = world.spawn(Health, Position);
    const second = world.spawn(Health, Position);
    const entered = vi.fn();
    world.onEnter(query, entered);

    const units = world.query(Health, Position, Self);
    units.each((health, position) => {
      health.hp--;
      position.x++;
    });
    expect(entered.mock.calls).toEqual([[first], [second]]);

    entered.mockClear();
    units.each((health, position, entity) => {
      health.hp--;
      if (entity === second) position.x++;
    });
    expect(entered).toHaveBeenCalledExactlyOnceWith(second);
    expect(world.query(query).toArray()).toEqual([first, second]);
  });

  it('keeps an Or match through a read while its plain branch holds', () => {
    const Position = trait({ x: 0 });
    const Active = trait();
    const query = createQuery(Or(createAdded()(Position), Active));
    const enter = vi.fn();
    const exit = vi.fn();
    world.onEnter(query, enter);
    world.onExit(query, exit);

    const entity = world.spawn(Position, Active);
    expect(world.query(query).toArray()).toEqual([entity]);
    entity.remove(Position);
    expect(enter).toHaveBeenCalledExactlyOnceWith(entity);
    expect(exit).not.toHaveBeenCalled();
    entity.remove(Active);
    expect(exit).toHaveBeenCalledExactlyOnceWith(entity);
  });

  it('ignores events on other targets while a tracked pair is pending', () => {
    const Link = relation({ store: { weight: 0 } });
    const target = world.spawn();
    const other = world.spawn();
    const Changed = createChanged();
    const entered = vi.fn();
    world.onEnter([Changed(Link(target))], entered);
    const entity = world.spawn(Link(target));
    entity.add(Link(other));
    entity.set(Link(other), { weight: 1 });
    entity.remove(Link(other));
    expect(entered).toHaveBeenCalledExactlyOnceWith(entity);
    entity.set(Link(target), { weight: 2 });
    expect(entered).toHaveBeenCalledTimes(2);
  });

  it('keeps a pending match when a machine switches between matching states', () => {
    const Idle = trait();
    const Busy = trait();
    const State = machine({ states: { Idle, Busy }, initial: Idle });
    const Active = trait();
    const Added = createAdded();
    const entered = vi.fn();
    world.onEnter([Added(Active), Or(Idle, Busy)], entered);
    const entity = world.spawn(Active, State);
    State.enter(entity, Busy);
    expect(entered).toHaveBeenCalledExactlyOnceWith(entity);
  });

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

  it('settles sibling views when a listener subscribes after both queries exist', () => {
    const Active = trait();
    const Local = trait();
    const entity = world.spawn(Local);
    world.query(Active);
    const localActive = world.query(Active, Local);
    const seen: Entity[][] = [];
    const read = () => seen.push(localActive.toArray());
    const stop = world.onEnter([Active], read);
    entity.add(Active);
    stop();
    entity.remove(Active);
    const Link = relation();
    world.spawn(Link(entity));
    world.onEnter([Link(Active)], read);
    world.defer(() => entity.add(Active));
    world.onExit([Active], read);
    entity.remove(Active);
    expect(seen).toEqual([[entity], [entity], []]);
  });

  it('settles the pair and its wildcard before reporting the last edge leaving', () => {
    const Parent = relation();
    const Follows = relation();
    const Pinned = trait();
    const target = world.spawn();
    const parent = world.spawn(Parent(target));
    const child = world.spawn(Follows(parent));
    const parents = world.query(Parent('*'));
    const followed = createQuery(Follows(createQuery(Or(Pinned, Parent(target)))));
    const seen: [Entity, Entity[]][] = [];
    world.onExit([Parent(target)], (entity) => seen.push([entity, parents.toArray()]));
    world.onExit(followed, (entity) => seen.push([entity, parents.toArray()]));

    parent.remove(Parent(target));
    expect(seen).toEqual([
      [parent, []],
      [child, []],
    ]);
  });

  it('settles both parents before reporting a scoped move', () => {
    const Parent = relation({ exclusive: true });
    const Name = identifier({ scope: Parent });
    const old = world.spawn();
    const next = world.spawn();
    const child = world.spawn(Parent(old), Name('child'));
    const either = createQuery(Or(Parent(old), Parent(next)));
    const entered = vi.fn();
    const exited = vi.fn();
    world.onEnter(either, entered);
    world.onExit(either, exited);
    const atNext = world.query(Parent(next));
    const seen: Entity[][] = [];
    world.onExit([Parent(old)], () => seen.push(atNext.toArray()));

    child.add(Parent(next));
    expect(seen).toEqual([[child]]);
    expect(entered).not.toHaveBeenCalled();
    expect(exited).not.toHaveBeenCalled();
  });

  it('settles both parents before reporting an exclusive move', () => {
    const Parent = relation({ exclusive: true });
    const Active = trait();
    const old = world.spawn(Active);
    const next = world.spawn(Active);
    const child = world.spawn(Parent(old));
    const moved = vi.fn();
    world.onEnter([Parent(Active)], moved);
    world.onExit([Parent(Active)], moved);
    const atNext = world.query(Parent(next));
    const seen: Entity[][] = [];
    world.onExit([Parent(old)], () => seen.push(atNext.toArray()));

    child.add(Parent(next));
    expect(seen).toEqual([[child]]);
    expect(moved).not.toHaveBeenCalled();
  });

  it('reports the exit from the old target before the enter on the new one', () => {
    const Parent = relation({ exclusive: true });
    const old = world.spawn();
    const next = world.spawn();
    const child = world.spawn(Parent(old));
    const events: string[] = [];
    world.onEnter([Parent(next)], () => events.push('enter'));
    world.onExit([Parent(old)], () => events.push('exit'));

    child.add(Parent(next));
    expect(events).toEqual(['exit', 'enter']);
  });

  it('applies a set inside a callback at once and defers a structural change', () => {
    const Active = trait();
    const Marked = trait();
    const Value = trait({ n: 0 });
    const other = world.spawn(Value);
    const marked = world.query(Marked);
    const changed = createQuery(createChanged()(Value));
    world.query(changed);
    const seen: number[][] = [];
    world.onEnter([Active], () => {
      other.set(Value, { n: 1 });
      other.add(Marked);
      seen.push([world.query(changed).length, marked.length]);
    });

    world.spawn(Active);
    expect(seen).toEqual([[1, 0]]);
    expect(marked.first).toBe(other);
  });

  it('reports a write made inside a walk when the walk ends', () => {
    const Value = trait({ n: 0 });
    world.spawn(Value);
    world.spawn(Value);
    const changed = createQuery(createChanged()(Value));
    const events: string[] = [];
    world.onEnter(changed, (entity) => events.push(`changed ${entity.get(Value)!.n}`));

    world.query(Value).forEach((entity, index) => {
      entity.set(Value, { n: index + 1 });
      events.push(`row ${index}`);
    });
    expect(events).toEqual(['row 0', 'row 1', 'changed 1', 'changed 2']);
  });

  it('reports a callback write in call order with the changes it deferred', () => {
    const Active = trait();
    const Marked = trait();
    const Value = trait({ n: 0 });
    const other = world.spawn(Value);
    const changed = createQuery(createChanged()(Value));
    const events: string[] = [];
    world.onEnter(changed, () => events.push('changed'));
    world.onEnter([Marked], () => events.push('marked'));
    world.onEnter([Active], () => {
      other.add(Marked);
      other.set(Value, { n: 1 });
      events.push('callback returned');
    });

    world.spawn(Active);
    expect(events).toEqual(['callback returned', 'marked', 'changed']);
  });

  it('drops events still waiting when the world resets', () => {
    const Active = trait();
    const Value = trait({ n: 0 });
    const changed = createQuery(createChanged()(Value));
    const stale = vi.fn();
    world.spawn(Active);
    const other = world.spawn(Value);
    world.onEnter(changed, stale);
    world.onExit([Active], () => {
      if (other.isAlive()) other.set(Value, { n: 1 });
    });
    world.reset();

    const fresh = vi.fn();
    const entity = world.spawn(Value);
    world.onEnter(changed, fresh);
    world.defer(() => entity.set(Value, { n: 2 }));
    expect(stale).not.toHaveBeenCalled();
    expect(fresh).toHaveBeenCalledExactlyOnceWith(entity);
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

  it('still reports a nested write after the listener that made it throws', () => {
    const Value = trait({ n: 0 });
    const entity = world.spawn(Value);
    const changed = createQuery(createChanged()(Value));
    const received = vi.fn();
    const stop = world.onEnter(changed, () => {
      stop();
      entity.set(Value, { n: 2 });
      throw new Error('stop delivery');
    });
    world.onEnter(changed, received);

    expect(() => entity.set(Value, { n: 1 })).toThrow('stop delivery');
    expect(entity.get(Value)?.n).toBe(2);
    expect(received).toHaveBeenCalledExactlyOnceWith(entity);
    entity.set(Value, { n: 3 });
    expect(received).toHaveBeenCalledTimes(2);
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

  it('reports a pair write once when the same query tracks the relation and the pair', () => {
    const Link = relation({ store: { weight: 0 } });
    const target = world.spawn();
    const entity = world.spawn(Link(target));
    const changed = createChanged();
    const query = createQuery(changed(Link('*')), changed(Link(target)));
    world.query(query);
    const entered = vi.fn();
    world.onEnter(query, entered);

    entity.set(Link(target), { weight: 1 });
    entity.set(Link(target), { weight: 2 });
    expect(entered.mock.calls).toEqual([[entity], [entity]]);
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
