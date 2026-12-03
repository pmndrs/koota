import { beforeEach, describe, expect, expectTypeOf, it, vi } from 'vitest';
import { createChanged, createWorld, ordered, relation, trait, type Entity } from '../../src';

describe('Ordered relation views', () => {
  const world = createWorld();
  beforeEach(() => world.reset());

  it('applies removals and clears after earlier queued additions', () => {
    const ChildOf = relation();
    const Children = ordered(ChildOf);
    const parent = world.spawn(Children);
    const children = parent.get(Children)!;
    const child = world.spawn();

    world.defer(() => {
      children.add(child);
      expect(children.remove(child)).toBe(false);
    });
    expect(children.toArray()).toEqual([]);
    expect(child.has(ChildOf(parent))).toBe(false);

    world.defer(() => {
      children.add(child);
      children.clear();
    });
    expect(children.toArray()).toEqual([]);
    expect(child.has(ChildOf(parent))).toBe(false);
  });

  it('replays reordering with membership edits in call order', () => {
    const Children = ordered(relation());
    const parent = world.spawn(Children);
    const children = parent.get(Children)!;
    const a = world.spawn();
    const b = world.spawn();
    const c = world.spawn();

    world.defer(() => {
      children.add(a).add(b).add(c);
      children.moveTo(c, 0);
      children.reverse();
      children.sort((left, right) => left.id() - right.id());
      children.insert(b, 0);
      expect(children.length).toBe(0);
    });

    expect(children.toArray()).toEqual([b, a, c]);
  });

  it('initializes the view before query observers run', () => {
    const ChildOf = relation();
    const Children = ordered(ChildOf);
    const added = vi.fn((parent: Entity) => expect(parent.get(Children)).toHaveLength(0));
    world.onEnter([Children], added);
    const parent = world.spawn(Children);
    const child = world.spawn();
    parent.get(Children)!.add(child);
    expect(added).toHaveBeenCalledExactlyOnceWith(parent);
    expect(child.has(ChildOf(parent))).toBe(true);
  });

  it('syncs membership in both directions without duplicates', () => {
    const ChildOf = relation();
    const Children = ordered(ChildOf);
    const parent = world.spawn(Children);
    const children = parent.get(Children)!;
    const a = world.spawn(ChildOf(parent));
    const b = world.spawn();
    const c = world.spawn();
    children.add(b).insert(c, 1).add(a);
    expect(children.toArray()).toEqual([a, c, b]);
    expect(children.has(c)).toBe(true);
    expect(children.indexOf(c)).toBe(1);
    expect(c.has(ChildOf(parent))).toBe(true);
    const onChange = vi.fn().mockImplementationOnce(() => {
      c.add(ChildOf(parent));
      c.remove(ChildOf(parent));
    });
    parent.onChange(Children, onChange);
    expect(children.remove(c)).toBe(true);
    expect(onChange).toHaveBeenCalled();
    expect(c.has(ChildOf(parent))).toBe(false);
    a.remove(ChildOf(parent));
    expect([...children]).toEqual([b]);
    children.clear();
    expect(children.first).toBeUndefined();
    expect(b.has(ChildOf(parent))).toBe(false);
  });

  it('reorders without changing relations', () => {
    const ChildOf = relation();
    const Children = ordered(ChildOf);
    const parent = world.spawn(Children);
    const a = world.spawn(ChildOf(parent));
    const b = world.spawn(ChildOf(parent));
    const c = world.spawn(ChildOf(parent));
    const children = parent.get(Children)!;
    const removed = vi.fn();
    world.onRemove(ChildOf(parent), removed);
    children.moveTo(a, 2);
    expect(children.toArray()).toEqual([b, c, a]);
    children.sort((left, right) => right.id() - left.id());
    expect(children.map((child) => child.id())).toEqual([c.id(), b.id(), a.id()]);
    children.reverse();
    expect(children.toArray()).toEqual([a, b, c]);
    expect(removed).not.toHaveBeenCalled();
  });

  it('collects existing children when the ordered trait is added or re-added', () => {
    const ChildOf = relation();
    const Children = ordered(ChildOf);
    const parent = world.spawn();
    const child = world.spawn(ChildOf(parent));
    parent.add(Children);
    const previous = parent.get(Children)!;
    expect(previous.toArray()).toEqual([child]);
    parent.remove(Children);
    parent.add(Children);
    const children = parent.get(Children)!;
    expect(children).not.toBe(previous);
    expect(children.toArray()).toEqual([child]);
  });

  it('updates selected traits in child order', () => {
    const Position = trait({ x: 0 });
    const ChildOf = relation();
    const Children = ordered(ChildOf);
    const parent = world.spawn(Children);
    const a = world.spawn(Position, ChildOf(parent));
    const b = world.spawn(Position, ChildOf(parent));
    const children = parent.get(Children)!;
    const selected = children.select(Position);
    expectTypeOf(selected).not.toHaveProperty('sort');
    expect(selected).not.toHaveProperty('moveTo');
    children.moveTo(b, 0);
    selected.each((position, _entity, index) => {
      position.x = index + 1;
    });
    expect(b.get(Position)!.x).toBe(1);
    expect(a.get(Position)!.x).toBe(2);
    const c = world.spawn(Position);
    world.query(Children).each((view) => view.add(c));
    expect(selected.toArray()).toEqual([b, a, c]);
    expect(c.has(ChildOf(parent))).toBe(true);
  });

  it('notifies changes to membership and order', () => {
    const Changed = createChanged();
    const ChildOf = relation();
    const Children = ordered(ChildOf);
    const parent = world.spawn(Children);
    const children = parent.get(Children)!;
    const child = world.spawn();
    expect(world.query(Changed(Children)).toArray()).toEqual([parent]);
    children.add(child).add(world.spawn());
    expect(world.query(Changed(Children)).toArray()).toEqual([parent]);
    children.reverse();
    expect(world.query(Changed(Children)).toArray()).toEqual([parent]);
    children.remove(child);
    expect(world.query(Changed(Children)).toArray()).toEqual([parent]);
    child.add(ChildOf(world.spawn()));
    child.remove(ChildOf(parent));
    expect(world.query(Changed(Children)).toArray()).toEqual([]);
  });

  it('keeps the current walk in order when children leave and rejoin', () => {
    const ChildOf = relation();
    const Children = ordered(ChildOf);
    const parent = world.spawn(Children);
    const children = parent.get(Children)!;
    const pair = ChildOf(parent);
    const [a, b, c] = Array.from({ length: 3 }, () => world.spawn(pair));
    const visited = children.map((child) => {
      if (child === a) {
        a.destroy();
        b.remove(pair);
        b.add(pair);
      }
      return child;
    });

    expect(visited).toEqual([a, b, c]);
    expect([...children]).toEqual([c, b]);
  });

  it('follows exclusive reparenting and entity destruction', () => {
    const ChildOf = relation({ exclusive: true, autoDestroy: 'orphan' });
    const Children = ordered(ChildOf);
    const a = world.spawn(Children);
    const b = world.spawn(Children);
    const child = world.spawn(ChildOf(a));
    const left = a.get(Children)!;
    const right = b.get(Children)!;
    right.add(child);
    expect(left.length).toBe(0);
    expect(right.toArray()).toEqual([child]);
    child.destroy();
    expect(right.length).toBe(0);
    const next = world.spawn(ChildOf(a));
    a.destroy();
    expect(world.has(next)).toBe(false);
  });

  it('settles ordered parents before publishing a batch that reparents a child twice', () => {
    const ChildOf = relation({ exclusive: true });
    const Children = ordered(ChildOf);
    const Ready = trait();
    const a = world.spawn(Children);
    const b = world.spawn(Children);
    const child = world.spawn();
    const Changed = createChanged();
    world.query(Changed(Children));
    const expectFinalParents = () => {
      expect(a.get(Children)!.toArray()).toEqual([]);
      expect(b.get(Children)!.toArray()).toEqual([child]);
      expect(child.has(Ready)).toBe(true);
    };
    const entered = vi.fn(() => {
      expectFinalParents();
      expect(new Set(world.query(Changed(Children)))).toEqual(new Set([a, b]));
    });
    const changed = vi.fn(expectFinalParents);
    const pairAdded = vi.fn((source: Entity) => source.targetFor(ChildOf));
    child.onAdd(ChildOf('*'), pairAdded);
    world.onEnter([Ready], entered);
    const stopA = a.onChange(Children, changed);
    const stopB = b.onChange(Children, changed);

    child.add(ChildOf(a), ChildOf(b), Ready);

    expect(entered).toHaveBeenCalledExactlyOnceWith(child);
    expect(changed.mock.calls).toEqual([[a], [b]]);
    expect(pairAdded.mock.calls).toEqual([
      [child, a],
      [child, b],
    ]);
    expect(pairAdded.mock.results.map((call) => call.value)).toEqual([b, b]);
    expectFinalParents();
    stopA();
    stopB();
  });

  it('keeps the old parent when a pre-removal hook interrupts a move', () => {
    const ChildOf = relation({ exclusive: true });
    const Children = ordered(ChildOf);
    const Ready = trait();
    const a = world.spawn(Children);
    const b = world.spawn(Children);
    const child = world.spawn(ChildOf(a));
    const stop = child.onRemove(ChildOf(a), () => {
      expect(a.get(Children)!.toArray()).toEqual([child]);
      throw new Error('move interrupted');
    });

    expect(() => child.add(Ready, ChildOf(b))).toThrow('move interrupted');
    expect(child.has(Ready)).toBe(true);
    expect(child.targetFor(ChildOf)).toBe(a);
    expect(a.get(Children)!.toArray()).toEqual([child]);
    expect(b.get(Children)!.toArray()).toEqual([]);
    stop();
  });

  it('enters a tracking query once when an ordered trait is added and written in the same batch', () => {
    const Link = relation();
    const Children = ordered(Link);
    const entity = world.spawn();
    const entered = vi.fn();
    world.onEnter([createChanged()(Children)], entered);

    entity.add(Children, Link(entity));

    expect(entered).toHaveBeenCalledExactlyOnceWith(entity);
    expect(entity.get(Children)!.toArray()).toEqual([entity]);
  });

  it('releases the old parent before initializing a replacement edge', () => {
    const record = vi.fn(() => 1);
    const ChildOf = relation({ exclusive: true, store: { weight: record } });
    const Children = ordered(ChildOf);
    const a = world.spawn(Children);
    const b = world.spawn(Children);
    const child = world.spawn(ChildOf(a));
    record.mockImplementationOnce(() => {
      expect(a.get(Children)!.toArray()).toEqual([]);
      throw new Error('edge initializer failed');
    });

    expect(() => child.add(ChildOf(b), trait())).toThrow('edge initializer failed');
    expect(child.targetFor(ChildOf)).toBeUndefined();
    expect(b.get(Children)!.toArray()).toEqual([]);
  });
});
