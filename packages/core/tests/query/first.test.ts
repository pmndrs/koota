import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { createAdded, createChanged, createWorld, Not, query, relation, trait } from '../../src';

describe('queryFirst', () => {
  const world = createWorld();

  beforeEach(() => world.reset());
  afterAll(() => world.destroy());

  it.each(['inline', 'cached'] as const)('finds the first current match (%s)', (mode) => {
    const Position = trait({ x: 0 });
    const Hidden = trait();
    const definition = query(Position, Not(Hidden));
    const first = () =>
      mode === 'cached' ? world.queryFirst(definition) : world.queryFirst(Position, Not(Hidden));

    expect(first()).toBeUndefined();
    const a = world.spawn(Position);
    const b = world.spawn(Position);
    const hidden = world.spawn(Position, Hidden);
    expect(first()).toBe(a);
    expect(first()).toBe(a);

    a.remove(Position);
    expect(first()).toBe(b);
    b.destroy();
    expect(first()).toBeUndefined();
    hidden.remove(Hidden);
    expect(first()).toBe(hidden);

    world.reset();
    expect(first()).toBeUndefined();
    const fresh = world.spawn(Position);
    expect(first()).toBe(fresh);
  });

  it.each(['inline', 'cached'] as const)('finds sources of a specific relation (%s)', (mode) => {
    const ChildOf = relation();
    const parent = world.spawn();
    const definition = query(ChildOf(parent));
    const first = () =>
      mode === 'cached' ? world.queryFirst(definition) : world.queryFirst(ChildOf(parent));

    expect(first()).toBeUndefined();
    const a = world.spawn(ChildOf(parent));
    const b = world.spawn(ChildOf(parent));
    expect(first()).toBe(a);
    a.remove(ChildOf(parent));
    expect(first()).toBe(b);
    b.destroy();
    expect(first()).toBeUndefined();

    const c = world.spawn(ChildOf(parent));
    expect(first()).toBe(c);
    parent.destroy();
    expect(first()).toBeUndefined();
  });

  it('supports wildcard relations and changing target filters', () => {
    const ChildOf = relation();
    const Active = trait();
    const parent = world.spawn();
    const child = world.spawn(ChildOf(parent));

    expect(world.queryFirst(ChildOf('*'))).toBe(child);
    expect(world.queryFirst(ChildOf(Active))).toBeUndefined();
    parent.add(Active);
    expect(world.queryFirst(ChildOf(Active))).toBe(child);
    parent.remove(Active);
    expect(world.queryFirst(ChildOf(Active))).toBeUndefined();
    child.remove(ChildOf(parent));
    expect(world.queryFirst(ChildOf('*'))).toBeUndefined();
  });

  it('updates a live tracking view without changing an open iterator', () => {
    const Item = trait();
    const added = createAdded()(Item);
    const first = world.spawn(Item);
    const view = world.query(added);
    const iterator = view[Symbol.iterator]();

    const second = world.spawn(Item);
    expect(world.queryFirst(added)).toBe(second);
    expect(view.toArray()).toEqual([second]);
    expect(Array.from(iterator)).toEqual([first]);
  });

  it.each([
    ['Added', createAdded],
    ['Changed', createChanged],
  ] as const)('keeps %s events pending for independent readers across idle polls', (_, create) => {
    const Item = trait();
    const Hidden = trait();
    const visible = query(create()(Item), Not(Hidden));
    const all = create()(Item);
    const entity = world.spawn(Hidden);
    expect(world.queryFirst(visible)).toBeUndefined();
    expect(world.queryFirst(all)).toBeUndefined();

    entity.add(Item);
    const view = world.query(visible);
    expect(view).toHaveLength(0);
    expect(world.queryFirst(visible)).toBeUndefined();
    expect(world.queryFirst(all)).toBe(entity);
    expect(world.queryFirst(all)).toBeUndefined();

    entity.remove(Hidden);
    expect(world.queryFirst(visible)).toBe(entity);
    expect(view.toArray()).toEqual([entity]);
    expect(world.queryFirst(visible)).toBeUndefined();
    expect(view).toHaveLength(0);
    expect(world.queryFirst(all)).toBeUndefined();
  });

  it.each([
    ['added', createAdded],
    ['changed', createChanged],
  ] as const)('consumes and resets the entire %s batch', (type, createTracker) => {
    const Foo = trait();
    const Bar = trait();
    const Tracked = createTracker();
    const definition = query(Tracked(Foo, Bar));
    const a = world.spawn();
    const b = world.spawn();
    if (type === 'changed') {
      a.add(Foo, Bar);
      b.add(Foo, Bar);
    }
    expect(world.queryFirst(definition)).toBe(type === 'changed' ? a : undefined);

    for (const entity of [a, b]) {
      if (type === 'added') entity.add(Foo, Bar);
      else {
        entity.markChanged(Foo);
        entity.markChanged(Bar);
      }
    }
    expect(world.queryFirst(definition)).toBe(a);
    expect(world.queryFirst(definition)).toBeUndefined();
    expect(world.query(definition)).toHaveLength(0);

    if (type === 'added') {
      b.remove(Foo, Bar);
      b.add(Foo);
    } else b.markChanged(Foo);
    expect(world.queryFirst(Tracked(Foo, Bar))).toBeUndefined();

    if (type === 'added') b.add(Bar);
    else b.markChanged(Bar);
    expect(world.queryFirst(definition)).toBe(b);
    expect(world.queryFirst(definition)).toBeUndefined();
  });
});
