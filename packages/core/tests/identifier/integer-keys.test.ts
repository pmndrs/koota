import { describe, expect, it } from 'vitest';
import { createWorld, identifier, relation, trait, type Entity } from '../../src';

/** Keys that are easily taken for each other, and the ends of the range an integer key has. */
const unlike = [
  0,
  1,
  '1',
  -1,
  '-1',
  0.5,
  '',
  'NaN',
  2 ** 30,
  2 ** 31 - 1,
  -(2 ** 31),
  2 ** 31,
  -(2 ** 31) - 1,
  2 ** 32,
  2 ** 32 + 1,
  Number.MAX_SAFE_INTEGER,
];

function createRandom(seed: number) {
  return () => (seed = (seed * 48271) % 2147483647) / 2147483647;
}

describe('Identifiers with integer keys', () => {
  it.each([
    ['exclusive', true],
    ['shared', false],
  ])('tell keys of any kind apart: %s', (_, exclusive) => {
    const Key = identifier<string | number>({ exclusive });
    const world = createWorld();
    const owners = unlike.map((key) => world.spawn(Key(key)));
    expect(unlike.map((key) => world.lookup(Key(key)))).toEqual(owners);
    expect(unlike.map((key) => world.lookupAll(Key(key)))).toEqual(owners.map((owner) => [owner]));
    expect(owners.map((owner) => owner.targetFor(Key))).toEqual(unlike);
    expect(world.lookup(Key(-0))).toBe(owners[0]);
    for (let i = 0; i < owners.length; i++) {
      owners[i].destroy();
      expect(unlike.map((key) => world.lookup(Key(key)) !== undefined)).toEqual(
        unlike.map((_, k) => k > i)
      );
    }
    world.destroy();
  });

  // Few keys collide and move often. A wide span makes the table grow, and losing keys shrinks it.
  it.each([
    ['a few', 12, 1],
    ['in a row', 400, 1],
    ['tiles', 900, 65537],
    ['far apart', 5000, 429496],
  ])('find every owner while keys come, change and go: %s', (_, span, step) => {
    const Key = identifier<number>();
    const world = createWorld();
    const random = createRandom(span);
    const pick = () => (Math.floor(random() * span) - (span >> 2)) * step;
    const expected = new Map<number, Entity>();
    const keys = new Set<number>();
    for (let i = 0; i < 4000; i++) {
      const key = pick();
      const owner = expected.get(key);
      keys.add(key);
      expect(world.lookup(Key(key))).toBe(owner);
      // Waves of more spawns and more destroys.
      if (owner === undefined && Math.sin(i / 300) + random() > 0) {
        expected.set(key, world.spawn(Key(key)));
      } else if (owner !== undefined) {
        const next = pick();
        expected.delete(key);
        if (random() < 0.3 && next !== key && !expected.has(next)) {
          owner.add(Key(next));
          expected.set(next, owner);
          keys.add(next);
        } else owner.destroy();
      }
      if (i % 200 === 0) {
        for (const each of keys) expect(world.lookup(Key(each))).toBe(expected.get(each));
      }
    }
    for (const owner of expected.values()) owner.destroy();
    for (const key of keys) expect(world.lookup(Key(key))).toBeUndefined();
    world.destroy();
  });

  it('keep the owners of a shared key together', () => {
    const TileAt = identifier<number>({ exclusive: false });
    const world = createWorld();
    const tiles = Array.from({ length: 60 }, (_, i) => world.spawn(TileAt(i % 20)));
    for (const tile of tiles.slice(20, 40)) tile.destroy();
    tiles[45].add(TileAt(6));
    for (let key = 0; key < 20; key++) {
      const owners = [tiles[key], tiles[key + 40]].filter((tile) => tile !== tiles[45]);
      if (key === 6) owners.push(tiles[45]);
      expect(new Set(world.lookupAll(TileAt(key)))).toEqual(new Set(owners));
    }
    world.destroy();
  });

  it('hold a key once in each scope, next to keys of another kind', () => {
    const ChildOf = relation({ exclusive: true, autoDestroy: 'orphan' });
    const Slot = identifier<string | number>({ scope: ChildOf });
    const world = createWorld();
    const parents = [world.spawn(Slot(0)), world.spawn(Slot('0'))];
    const keys = [0, 1, 2, 3, 4, '0', '1'];
    const children = parents.map((parent) =>
      keys.map((key) => world.spawn(Slot(key), ChildOf(parent)))
    );
    const read = () =>
      parents.map((parent) => keys.map((key) => parent.isAlive() && world.lookup(parent, Slot(key))));
    expect(read()).toEqual(children);
    expect(world.lookup(Slot('0'), Slot(3))).toBe(children[1][3]);
    for (const [k, key] of keys.entries()) {
      const root = parents.filter((parent) => parent.targetFor(Slot) === key);
      const local = children.map((scope) => scope[k]);
      expect(new Set(world.query(Slot(key)))).toEqual(new Set([...root, ...local]));
    }
    expect(() => children[0][2].add(ChildOf(parents[1]))).toThrow('IDENTIFIER_TAKEN');

    // A child changes to a key of the other kind, and the scope it empties makes room again.
    children[0][1].add(Slot('one'));
    expect(world.lookup(parents[0], Slot(1))).toBeUndefined();
    expect(world.lookup(parents[0], Slot('one'))).toBe(children[0][1]);
    children[0][1].add(Slot(1));
    expect(read()).toEqual(children);

    children[1][2].destroy();
    children[0][2].add(ChildOf(parents[1]));
    expect(world.lookup(parents[0], Slot(2))).toBeUndefined();
    expect(world.lookup(parents[1], Slot(2))).toBe(children[0][2]);

    parents[0].destroy();
    expect(world.lookup(parents[1], Slot(2))).toBe(children[0][2]);
    const again = world.spawn(Slot(2), ChildOf(world.spawn(Slot(0))));
    expect(world.lookup(Slot(0), Slot(2))).toBe(again);
    world.destroy();
  });

  it('reserve a key at a deferred spawn', () => {
    const Peer = identifier<number>();
    const Seen = trait();
    const world = createWorld();
    world.defer(() => {
      for (let i = 0; i < 40; i++) {
        const peer = world.lookup(Peer(i % 10)) ?? world.spawn(Peer(i % 10));
        peer.add(Seen);
      }
    });
    expect(world.query(Seen)).toHaveLength(10);
    world.reset();
    expect(world.lookup(Peer(3))).toBeUndefined();
    world.destroy();
  });
});
