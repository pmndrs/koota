import { describe, expect, it, vi } from 'vitest';
import { createWorld, relation, trait, type Entity } from '../../src';
import { members } from '../utils/members';

describe("destroy('all')", () => {
  it('destroys only the matches and updates overlapping views without disturbing an open iterator', () => {
    const world = createWorld();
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

    expired.destroy('all');

    expect(matches.every((entity) => !world.has(entity))).toBe(true);
    expect(expired).toHaveLength(0);
    expect(members(visible)).toEqual(members([first, second]));
    expect(members(iterator)).toEqual(members([matches[1], matches[0], first, matches[2], second]));
    world.destroy();
  });

  it('resolves matches in view order at execution and cascades to dependents', () => {
    const world = createWorld();
    const Rank = trait({ value: 0 });
    const ChildOf = relation({ autoDestroy: 'orphan' });
    const second = world.spawn(Rank({ value: 2 }));
    const first = world.spawn(Rank({ value: 1 }));
    const child = world.spawn(ChildOf(first));
    const added = world.spawn();
    const ranked = world.query(Rank).sortBy(Rank, (rank) => rank.value);
    const removed: Entity[] = [];
    world.onRemove(Rank, (entity) => {
      if (entity === second) expect(world.has(first)).toBe(false);
      removed.push(entity);
    });

    world.defer(() => {
      added.add(Rank);
      ranked.destroy('all');
      expect(removed).toEqual([]);
    });

    expect(removed).toEqual([added, first, second]);
    expect(ranked).toHaveLength(0);
    expect(world.has(child)).toBe(false);
    world.destroy();
  });

  it('leaves nothing of the destroyed entities on the ones that reuse their ids', () => {
    const world = createWorld();
    const Enemy = trait();
    const Burning = trait().setStorage('sparse');
    const burning = world.query(Burning);
    for (let i = 0; i < 4; i++) world.spawn(Enemy, Burning);

    world.query(Enemy).destroy('all');
    const spawned = Array.from({ length: 4 }, () => world.spawn(Enemy));

    expect(spawned.some((entity) => entity.has(Burning))).toBe(false);
    expect(burning).toHaveLength(0);
    world.destroy();
  });

  it('drops the subscribers of a destroyed entity so a recycled id is clean', () => {
    const world = createWorld();
    const Enemy = trait();
    const Burning = trait();
    const followed = world.spawn(Enemy);
    const heard = vi.fn();
    followed.onAdd(Burning, heard);

    world.query(Enemy).destroy('all');
    const recycled = world.spawn(Enemy);
    expect(recycled.id()).toBe(followed.id());
    recycled.add(Burning);

    expect(heard).not.toHaveBeenCalled();
    world.destroy();
  });
});
