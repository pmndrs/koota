import { expect, it, vi } from 'vitest';
import { createWorld, relation, trait } from '../../src';

it('settles once after nested removals and reads the remaining target', () => {
  const world = createWorld();
  const Link = relation();
  const [a, b, c, d] = [world.spawn(), world.spawn(), world.spawn(), world.spawn()];
  const source = world.spawn(Link(a), Link(b), Link(c), Link(d));
  const values: unknown[] = [];
  const refresh = world.whenSettled(() => values.push(source.targetFor(Link)));
  source.onRemove(Link, refresh);
  source.onRemove(Link, (_, target) => {
    if (target === a) source.remove(Link(b));
  });
  source.remove(Link(a));
  expect(values).toEqual([source.targetFor(Link)]);
  expect(
    source
      .targetsFor(Link)
      .slice()
      .sort((x, y) => x - y)
  ).toEqual([c, d]);
});

it('settles after the entire destruction cascade', () => {
  const world = createWorld();
  const ChildOf = relation({ autoDestroy: 'orphan' });
  const parent = world.spawn();
  const child = world.spawn(ChildOf(parent));
  const grandchild = world.spawn(ChildOf(child));
  const values: boolean[][] = [];
  const refresh = world.whenSettled(() => {
    values.push([parent.isAlive(), child.isAlive(), grandchild.isAlive()]);
    expect(world.query(ChildOf('*')).length).toBe(0);
  });
  world.onExit([ChildOf('*')], refresh);
  parent.destroy();
  expect(values).toEqual([[false, false, false]]);
});

it('settles after bulk additions, exclusive replacement, and query reconciliation', () => {
  const world = createWorld();
  const A = trait();
  const B = trait();
  const Link = relation({ exclusive: true });
  const a = world.spawn();
  const b = world.spawn();
  const source = world.spawn(Link(a));
  const query = world.query(A, B);
  const values: unknown[] = [];
  const refresh = world.whenSettled(() => {
    values.push([source.has(A), source.has(B), source.targetFor(Link), query.toArray()]);
  });
  source.onAdd(A, refresh);
  source.onAdd(B, refresh);
  source.onAdd(Link, refresh);
  source.add(A, B, Link(b));
  expect(values).toEqual([[true, true, b, [source]]]);
});

it('processes structural work from settled callbacks without recursive notification', () => {
  const world = createWorld();
  const A = trait();
  const Trigger = trait();
  const source = world.spawn();
  let inside = false;
  const values: boolean[] = [];
  const refresh = world.whenSettled(() => {
    expect(inside).toBe(false);
    inside = true;
    values.push(source.has(A));
    if (!source.has(A)) source.add(A);
    inside = false;
  });
  source.onAdd(Trigger, refresh);
  source.onAdd(A, refresh);
  source.add(Trigger);
  expect(values).toEqual([false, true]);
});

it('delivers queued updates when a structural callback throws', () => {
  const world = createWorld();
  const A = trait();
  const B = trait();
  const source = world.spawn();
  const values: boolean[] = [];
  const refresh = world.whenSettled(() => values.push(source.has(A)));
  source.onAdd(A, refresh);
  source.onAdd(B, () => {
    throw new Error('stop');
  });
  expect(() => source.add(A, B)).toThrow('stop');
  expect(values).toEqual([true]);
  source.remove(A);
  source.add(A);
  expect(values).toEqual([true, true]);
});

it('runs the remaining callbacks and their queued changes before rethrowing a callback error', () => {
  const world = createWorld();
  const Tag = trait();
  const entity = world.spawn();
  const seen: boolean[] = [];
  const first = world.whenSettled(() => {
    entity.add(Tag);
    throw new Error('first callback');
  });
  const second = world.whenSettled(() => {
    seen.push(entity.has(Tag));
    throw new Error('second callback');
  });

  const Trigger = trait();
  entity.onAdd(Trigger, first);
  entity.onAdd(Trigger, second);
  expect(() => entity.add(Trigger)).toThrow('first callback');
  expect(seen).toEqual([false]);
  expect(entity.has(Tag)).toBe(true);
  world.destroy();
});

it('throws when a callback keeps triggering itself', () => {
  const world = createWorld();
  const Value = trait({ value: 0 });
  const source = world.spawn();
  const refresh = world.whenSettled(() => {
    source.set(Value, (prev) => ({ value: prev.value + 1 }));
  });
  source.onChange(Value, refresh);
  expect(() => source.add(Value)).toThrow('did not settle');
  // The queue is dropped, so the world keeps working.
  expect(() => world.spawn(Value)).not.toThrow();
});

it.each([
  ['reset', 'onRemove'],
  ['destroy', 'onExit'],
] as const)('settles %s after every entity is gone', (operation, hook) => {
  const world = createWorld();
  const A = trait();
  const source = world.spawn(A);
  const values: unknown[] = [];
  // The world still answers queries while it is being reset or destroyed.
  const refresh = world.whenSettled(() => {
    values.push([source.isAlive(), world.query(A).length]);
  });
  if (hook === 'onRemove') source.onRemove(A, refresh);
  else world.onExit([A], refresh);
  world[operation]();
  expect(values).toEqual([[false, 0]]);
});

it('runs value invalidations at once outside structural changes', () => {
  const world = createWorld();
  const Value = trait({ value: 0 });
  const source = world.spawn(Value);
  const values: number[] = [];
  const refresh = world.whenSettled(() => values.push(source.get(Value)!.value));
  source.onChange(Value, refresh);
  source.set(Value, { value: 1 });
  source.set(Value, { value: 2 });
  expect(values).toEqual([1, 2]);
});

it('coalesces by wrapper when subscriptions use the same function', () => {
  const world = createWorld();
  const Tag = trait();
  const entity = world.spawn();
  const notify = vi.fn();
  const refresh = world.whenSettled(notify);
  entity.onAdd(Tag, notify);
  entity.onAdd(Tag, refresh);
  world.onEnter([Tag], refresh);
  world.onEnter([Tag], world.whenSettled(notify));

  entity.add(Tag);
  expect(notify.mock.calls).toEqual([[entity], [], []]);
  world.destroy();
});

it('runs a callback that is waiting when its subscription ends', () => {
  const world = createWorld();
  const A = trait({ x: 0 });
  const entity = world.spawn(A);
  const calls = vi.fn();
  const stop = entity.onChange(A, world.whenSettled(calls));

  world.defer(() => {
    entity.markChanged(A);
    stop();
    expect(calls).not.toHaveBeenCalled();
  });
  expect(calls.mock.calls).toEqual([[]]);
  world.destroy();
});

it('waits for the world to settle when it is called by hand', () => {
  const world = createWorld();
  const Tag = trait();
  const sizes: number[] = [];
  const refresh = world.whenSettled(() => sizes.push(world.query(Tag).length));
  refresh();
  world.defer(() => {
    world.spawn(Tag);
    refresh();
    refresh();
    world.spawn(Tag);
    expect(sizes).toEqual([0]);
  });
  expect(sizes).toEqual([0, 2]);
  world.destroy();
});
