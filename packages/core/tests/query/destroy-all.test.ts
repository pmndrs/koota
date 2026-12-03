import { describe, expect, it } from 'vitest';
import { createRemoved, createWorld, relation, trait, whenSettled, type Entity } from '../../src';

describe('destroyAll', () => {
  it('destroys matching entities and their dependents, leaving unrelated entities alive', () => {
    const world = createWorld();
    const Expired = trait();
    const ChildOf = relation({ autoDestroy: 'source' });
    const parent = world.spawn(Expired);
    world.spawn(ChildOf(parent));
    world.spawn(Expired);
    const survivor = world.spawn();

    world.query(Expired).destroyAll();

    expect(world.query().toArray()).toEqual([survivor]);
    world.destroy();
  });

  it('destroys the current matches in view order when a defer scope ends', () => {
    const world = createWorld();
    const Rank = trait({ value: 0 });
    const second = world.spawn(Rank({ value: 2 }));
    const first = world.spawn(Rank({ value: 1 }));
    const survivor = world.spawn();
    const ranked = world.query(Rank).sortBy(Rank, (rank) => rank.value);
    const destroyed: Entity[] = [];
    world.onEntityDestroy((entity) => {
      if (entity === second) expect(world.has(first)).toBe(false);
      destroyed.push(entity);
    });

    world.defer(() => {
      survivor.add(Rank);
      ranked.destroyAll();
      expect(destroyed).toEqual([]);
    });

    expect(destroyed).toEqual([first, second]);
    expect(ranked.toArray()).toEqual([survivor]);
    world.destroy();
  });

  it.each([2, 32])('keeps query and removal order with retention %i', (retain) => {
    const world = createWorld({ retain });
    const Rank = trait({ value: 0 });
    const entities = Array.from({ length: 24 }, (_, value) => world.spawn(Rank({ value })));
    const ranks = world.query(Rank);
    const Visible = trait();
    const visible = world.query(Visible);
    entities[0].add(Visible);
    entities[4].add(Visible);
    const first = world.spawn(Visible);
    entities[8].add(Visible);
    const second = world.spawn(Visible);
    const settled: number[] = [];
    const refresh = whenSettled(() => settled.push(ranks.length));
    world.onRemove(Rank, refresh);
    world.onExit([Rank], refresh);

    ranks.sortBy(Rank, (rank) => -rank.value).destroyAll();

    expect(settled).toEqual([0]);
    expect(visible.toArray()).toEqual([first, second]);
    const Removed = createRemoved();
    expect(world.query(Removed(Rank)).toArray()).toEqual(entities.slice(0, retain).reverse());
    world.destroy();
  });
});
