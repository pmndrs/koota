import { describe, expect, it } from 'vitest';
import { createRemoved, createWorld, relation, trait, type Entity } from '../../src';

describe('destroyAll', () => {
  it('destroys only the matches and updates overlapping views without disturbing an open iterator', () => {
    const world = createWorld({ retain: 2 });
    const Expired = trait();
    const Visible = trait();
    const expired = world.query(Expired);
    const visible = world.query(Visible);
    const matches = Array.from({ length: 24 }, () => world.spawn(Expired));
    matches[1].add(Visible);
    matches[0].add(Visible);
    const first = world.spawn(Visible);
    matches[2].add(Visible);
    const second = world.spawn(Visible);
    const iterator = visible[Symbol.iterator]();

    expired.destroyAll();

    expect(matches.every((entity) => !world.has(entity))).toBe(true);
    expect(expired).toHaveLength(0);
    expect(visible.toArray()).toEqual([first, second]);
    expect([...iterator]).toEqual([matches[1], matches[0], first, matches[2], second]);
    expect(world.query(createRemoved()(Expired)).toArray()).toEqual(matches.slice(-2));
    world.destroy();
  });

  it('destroys the captured matches in view order and cascades to dependents after a defer scope', () => {
    const world = createWorld();
    const Rank = trait({ value: 0 });
    const ChildOf = relation({ autoDestroy: 'source' });
    const second = world.spawn(Rank({ value: 2 }));
    const first = world.spawn(Rank({ value: 1 }));
    const child = world.spawn(ChildOf(first));
    const survivor = world.spawn();
    const ranked = world.query(Rank).sortBy(Rank, (rank) => rank.value);
    const removed: Entity[] = [];
    world.onRemove(Rank, (entity) => {
      if (entity === second) expect(world.has(first)).toBe(false);
      removed.push(entity);
    });

    world.defer(() => {
      survivor.add(Rank);
      ranked.destroyAll();
      expect(removed).toEqual([]);
    });

    expect(removed).toEqual([first, second]);
    expect(ranked.toArray()).toEqual([survivor]);
    expect(world.has(child)).toBe(false);
    world.destroy();
  });
});
