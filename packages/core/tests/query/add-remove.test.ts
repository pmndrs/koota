import { describe, expect, it } from 'vitest';
import { createWorld, relation, trait, type Entity } from '../../src';
import { members } from '../utils/members';

describe('query add and remove', () => {
  it('adds missing traits to every match without overwriting existing values', () => {
    const world = createWorld();
    const Enemy = trait();
    const Health = trait({ current: 100 });
    const Hostile = trait();
    const fresh = world.spawn(Enemy);
    const wounded = world.spawn(Enemy, Health({ current: 10 }));
    const ally = world.spawn();

    world.query(Enemy).add(Health, Hostile);

    expect(members(world.query(Hostile))).toEqual(members([fresh, wounded]));
    expect(fresh.get(Health)).toEqual({ current: 100 });
    expect(wounded.get(Health)).toEqual({ current: 10 });
    expect(ally.has(Health)).toBe(false);
    world.destroy();
  });

  it('removes traits from all matches even when they leave the query', () => {
    const world = createWorld();
    const Position = trait({ x: 0 });
    const Burning = trait();
    const Wet = trait();
    const soaked = world.spawn(Position({ x: 5 }), Burning, Wet);
    world.spawn(Burning, Wet);
    const dry = world.spawn(Burning);

    world.query(Wet).remove(Burning, Wet);

    expect(world.query(Wet)).toHaveLength(0);
    expect(world.query(Burning).toArray()).toEqual([dry]);
    expect(soaked.get(Position)).toEqual({ x: 5 });
    world.destroy();
  });

  it('applies deferred edits to the entities that match at each step', () => {
    const world = createWorld();
    const Unit = trait();
    const Selected = trait();
    const first = world.spawn(Unit);
    const units = world.query(Unit);
    let early!: Entity;
    let late!: Entity;

    units.forEach(() => {
      first.remove(Unit);
      early = world.spawn(Unit);
      units.add(Selected);
      world.query(Selected).remove(Unit);
      late = world.spawn(Unit);
      expect(units.toArray()).toEqual([first]);
    });

    expect(units.toArray()).toEqual([late]);
    expect(world.query(Selected).toArray()).toEqual([early]);
    world.destroy();
  });

  it('runs add and remove hooks in the order of a sorted view', () => {
    const world = createWorld();
    const Rank = trait({ value: 0 });
    const Selected = trait({ at: 0 });
    const second = world.spawn(Rank({ value: 2 }));
    const first = world.spawn(Rank({ value: 1 }));
    const ranked = world.query(Rank).sortBy(Rank, (rank) => rank.value);
    const added: Entity[] = [];
    const removed: Entity[] = [];
    world.onAdd(Selected, (entity) => added.push(entity));
    world.onRemove(Selected, (entity) => removed.push(entity));

    ranked.add(Selected({ at: 3 }));
    expect(added).toEqual([first, second]);
    expect(first.get(Selected)).toEqual({ at: 3 });
    expect(second.get(Selected)).toEqual({ at: 3 });

    ranked.remove(Selected);
    expect(removed).toEqual([first, second]);
    expect(world.query(Selected)).toHaveLength(0);
    world.destroy();
  });

  it('adds and removes a relation for every match', () => {
    const world = createWorld();
    const Unit = trait();
    const MemberOf = relation();
    const squad = world.spawn();
    const units = [world.spawn(Unit), world.spawn(Unit)];

    world.query(Unit).add(MemberOf(squad));
    expect(members(world.query(MemberOf(squad)))).toEqual(members(units));

    world.query(Unit).remove(MemberOf(squad));
    expect(world.query(MemberOf(squad))).toHaveLength(0);
    world.destroy();
  });
});
