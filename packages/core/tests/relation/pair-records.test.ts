import { beforeEach, describe, expect, it } from 'vitest';
import { createWorld, f32, identifier, record, relation, trait, type Entity } from '../../src';
import { hasNativeGc, waitForFinalization } from '../utils/gc';

describe.each([false, true])('Pair records, exclusive: %s', (exclusive) => {
  const world = createWorld();
  beforeEach(() => world.reset());

  it('fills the fields an add leaves out and writes only those a set names', () => {
    let made = 0;
    const Link = relation({ exclusive, store: { weight: 1, label: 'none', id: () => ++made } });
    const target = world.spawn();
    const source = world.spawn(Link(target, { weight: 5 }));
    expect(source.get(Link(target))).toEqual({ weight: 5, label: 'none', id: 1 });

    source.set(Link(target), { label: 'set' });
    expect(source.get(Link(target))).toEqual({ weight: 5, label: 'set', id: 1 });
    source.set(Link(target), (held) => ({ weight: held.weight * 2 }));
    expect(source.get(Link(target))).toEqual({ weight: 10, label: 'set', id: 1 });

    const other = world.spawn();
    other.add(Link(target, { id: 7 }));
    expect(other.get(Link(target))).toEqual({ weight: 1, label: 'none', id: 7 });
    expect(made).toBe(1);
  });

  it('keeps the tuples of a pair apart from every array that goes in or comes out', () => {
    const Link = relation({ exclusive, store: { at: [0, 0], size: [1, 1] } });
    const target = world.spawn();
    const at = [1, 2] as [number, number];
    const source = world.spawn(Link(target, { at }));
    const twin = world.spawn(Link(target, { at }));
    at[0] = 9;
    source.get(Link(target))!.at[1] = 9;
    expect(source.get(Link(target))).toEqual({ at: [1, 2], size: [1, 1] });

    source.set(Link(target), { at });
    at[0] = 10;
    expect(source.get(Link(target))!.at).toEqual([9, 2]);
    expect(twin.get(Link(target))!.at).toEqual([1, 2]);

    // The defaults of the store are not shared between pairs either.
    source.set(Link(target), { size: [3, 4] });
    expect(twin.get(Link(target))!.size).toEqual([1, 1]);
    expect(record(Link).size).toEqual([1, 1]);
  });

  it('fills the record and the tuples a get is given', () => {
    const Link = relation({ exclusive, store: { weight: 0, at: [0, 0] } });
    const target = world.spawn();
    const source = world.spawn(Link(target, { weight: 3, at: [4, 5] }));
    const out = record(Link);
    const { at } = out;
    expect(source.get(Link(target), out)).toBe(out);
    expect(out).toEqual({ weight: 3, at: [4, 5] });
    expect(out.at).toBe(at);
  });

  it('makes a record with any field name', () => {
    const Link = relation({ exclusive, store: { 'max weight': 1, 'at-rest': [0, 0] } });
    expect(record(Link)).toEqual({ 'max weight': 1, 'at-rest': [0, 0] });
  });

  it('rejects a tuple of another length', () => {
    const Link = relation({ exclusive, store: { at: [0, 0] } });
    const target = world.spawn();
    const source = world.spawn();
    const long = { at: [1, 2, 3] as unknown as [number, number] };
    expect(() => source.add(Link(target, long))).toThrow('TUPLE_LENGTH');
    expect(source.has(Link(target))).toBe(false);
    source.add(Link(target));
    expect(() => source.set(Link(target), long)).toThrow('TUPLE_LENGTH');
    expect(source.get(Link(target))).toEqual({ at: [0, 0] });
  });

  it('leaves no record when a default throws', () => {
    let fail = true;
    const Link = relation({
      exclusive,
      store: {
        weight: 0,
        id: () => {
          if (fail) throw new Error('no id');
          return 1;
        },
      },
    });
    const target = world.spawn();
    const source = world.spawn();
    expect(() => source.add(Link(target, { weight: 5 }))).toThrow('no id');
    expect(source.has(Link(target))).toBe(false);
    expect(source.get(Link(target))).toBeUndefined();

    fail = false;
    source.add(Link(target));
    expect(source.get(Link(target))).toEqual({ weight: 0, id: 1 });
    source.remove(Link(target));
    expect(source.get(Link(target))).toBeUndefined();
  });

  it('starts the pairs of a reused entity from the defaults', () => {
    const Marked = trait();
    const Link = relation({ exclusive, store: { weight: 0, at: [0, 0] } });
    const target = world.spawn();
    const first = world.spawn(Marked, Link(target, { weight: 1, at: [1, 1] }));
    first.destroy();
    const second = world.spawn(Marked);
    expect(second.id()).toBe(first.id());
    second.add(Link(target));
    expect(second.get(Link(target))).toEqual({ weight: 0, at: [0, 0] });
  });

  it.skipIf(!hasNativeGc()).each([
    ['an object field', (item: object | null) => ({ item })],
    ['a whole object', (item: object | null) => () => ({ item })],
  ])('releases %s once its source is gone', async (_, store) => {
    const Link = relation({ exclusive, store: store(null) as { item: () => object | null } });
    const target = world.spawn();
    const released = await waitForFinalization((registry) => {
      const item = {};
      registry.register(item, 'item');
      const source = world.spawn(Link(target, { item }));
      if (!exclusive) source.add(Link(world.spawn()));
      source.destroy();
    });
    expect(released).toBe(true);
  });

  it('hands out the object a store factory made', () => {
    const Link = relation({ exclusive, store: () => ({ weight: 1, items: [] as number[] }) });
    const target = world.spawn();
    const source = world.spawn(Link(target, { weight: 2 }));
    const held = source.get(Link(target))!;
    expect(held).toEqual({ weight: 2, items: [] });
    held.items.push(1);
    expect(source.get(Link(target))).toBe(held);

    const next = { weight: 3, items: [] };
    source.set(Link(target), next);
    expect(source.get(Link(target))).toBe(next);
    source.remove(Link(target));
    source.add(Link(target));
    expect(source.get(Link(target))).toEqual({ weight: 1, items: [] });
  });

  it('lets a pair own a table', () => {
    const Path = relation({ exclusive, store: [{ cost: f32(1), name: '' }] });
    const [home, work] = [world.spawn(), world.spawn()];
    const walker = world.spawn(Path(home));
    const path = walker.get(Path(home))!;
    path.resize(2);
    path.columns.cost[1] = 3;
    expect(walker.get(Path(home))!.columns.cost[1]).toBe(3);

    walker.remove(Path(home));
    walker.add(Path(work));
    expect(walker.get(Path(work))!.count).toBe(0);
  });
});

describe('Pair records of a source with many targets', () => {
  const world = createWorld();
  beforeEach(() => world.reset());

  it.each([
    ['fields', { weight: 0, at: [0, 0] as [number, number] }],
    ['objects', () => ({ weight: 0, at: [0, 0] as [number, number] })],
  ] as const)('keeps %s with their target as others are removed', (_, store) => {
    const Link = relation({ store: store as { weight: number; at: [number, number] } });
    const targets = Array.from({ length: 4 }, () => world.spawn());
    const source = world.spawn();
    targets.forEach((target, i) => source.add(Link(target, { weight: i, at: [i, -i] })));

    for (const gone of [1, 3, 0]) {
      source.remove(Link(targets[gone]));
      expect(source.get(Link(targets[gone]))).toBeUndefined();
      for (const target of source.targetsFor(Link)) {
        const i = targets.indexOf(target);
        expect(source.get(Link(target))).toEqual({ weight: i, at: [i, -i] });
      }
    }
    expect(source.targetsFor(Link)).toEqual([targets[2]]);

    source.add(Link(targets[0]));
    expect(source.get(Link(targets[0]))).toEqual({ weight: 0, at: [0, 0] });
    source.set(Link(targets[0]), { weight: 8, at: [8, 8] });
    expect(source.get(Link(targets[2]))).toEqual({ weight: 2, at: [2, -2] });
  });
});

describe.each([
  ['fields', (order: () => number) => ({ order })],
  ['objects', (order: () => number) => () => ({ order: order() })],
])('Pair records of a scope, stored as %s', (_, store) => {
  const world = createWorld();
  beforeEach(() => world.reset());

  it('moves a key before the changes its record makes', () => {
    let rival: Entity | undefined;
    let nested = false;
    const ChildOf = relation({
      exclusive: true,
      store: store(() => {
        if (nested) {
          nested = false;
          rival!.add(ChildOf(target));
        }
        return 2;
      }) as { order: () => number },
    });
    const Name = identifier({ scope: ChildOf });
    const target = world.spawn();
    const arm = world.spawn(Name('arm'), ChildOf(world.spawn(), { order: 7 }));
    const home = world.spawn();
    rival = world.spawn(Name('arm'), ChildOf(home, { order: 8 }));

    nested = true;
    expect(() => arm.add(ChildOf(target))).toThrow('IDENTIFIER_TAKEN');
    expect(world.lookup(target, Name('arm'))).toBe(arm);
    expect(arm.get(ChildOf(target))).toEqual({ order: 2 });
    expect(world.lookup(home, Name('arm'))).toBe(rival);
    expect(rival.get(ChildOf(home))).toEqual({ order: 8 });
  });
});
