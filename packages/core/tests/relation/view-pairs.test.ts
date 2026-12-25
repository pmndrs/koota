import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createWorld, identifier, ordered, relation, trait } from '../../src';
import { members } from '../utils/members';

describe('Pairs added to and removed from a view', () => {
  const Unit = trait();
  const Tag = trait();
  const world = createWorld();
  beforeEach(() => world.reset());

  it('reach every entity of the view', () => {
    const MemberOf = relation({ store: { rank: 1 } });
    const red = world.spawn();
    const blue = world.spawn();
    const other = world.spawn(Tag);
    const units = [
      world.spawn(Unit),
      world.spawn(Unit, Tag),
      world.spawn(Unit, MemberOf(red, { rank: 5 })),
    ];

    world.query(Unit).add(MemberOf(red));
    // A pair that is already there keeps its data.
    expect(units.map((unit) => unit.get(MemberOf(red))!.rank)).toEqual([1, 1, 5]);
    expect(other.has(MemberOf(red))).toBe(false);

    world.query(Unit).add(MemberOf(blue, { rank: 2 }));
    world.query(Unit).remove(MemberOf(red));
    expect(units.map((unit) => unit.targetsFor(MemberOf))).toEqual([[blue], [blue], [blue]]);
    expect(units.map((unit) => unit.get(MemberOf(blue))!.rank)).toEqual([2, 2, 2]);

    world.query(Unit).remove(MemberOf('*'));
    expect(units.some((unit) => unit.has(MemberOf('*')))).toBe(false);
    expect(world.query(MemberOf('*')).length).toBe(0);
  });

  it('move every entity to another exclusive target', () => {
    const ChildOf = relation({ exclusive: true, autoDestroy: 'orphan' });
    const first = world.spawn();
    const second = world.spawn();
    const units = [world.spawn(Unit), world.spawn(Unit, Tag)];

    world.query(Unit).add(ChildOf(first));
    world.query(Unit).add(ChildOf(second));
    expect(units.map((unit) => unit.targetFor(ChildOf))).toEqual([second, second]);

    first.destroy();
    expect(units.every((unit) => unit.isAlive())).toBe(true);
    second.destroy();
    expect(units.some((unit) => unit.isAlive())).toBe(false);
  });

  it('change together with traits', () => {
    const MemberOf = relation();
    const Active = trait({ since: 3 });
    const team = world.spawn();
    const units = [world.spawn(Unit), world.spawn(Unit, Tag)];

    world.query(Unit).add(Active, MemberOf(team));
    expect(units.map((unit) => unit.get(Active))).toEqual([{ since: 3 }, { since: 3 }]);
    expect(units.every((unit) => unit.has(MemberOf(team)))).toBe(true);

    world.query(Unit).remove(Active, MemberOf(team));
    expect(units.some((unit) => unit.has(Active) || unit.has(MemberOf(team)))).toBe(false);
  });

  it('call the hooks of the relation', () => {
    const MemberOf = relation();
    const added = vi.fn();
    const removed = vi.fn();
    const team = world.spawn();
    const unit = world.spawn(Unit);
    world.onAdd(MemberOf, added);
    world.onRemove(MemberOf, removed);

    world.query(Unit).add(MemberOf(team));
    expect(added.mock.calls).toEqual([[unit, team]]);
    world.query(Unit).remove(MemberOf(team));
    expect(removed.mock.calls).toEqual([[unit, team]]);
  });

  it('update the queries that read them', () => {
    const MemberOf = relation();
    const team = world.spawn();
    const units = [world.spawn(Unit), world.spawn(Unit, Tag)];
    const roster = world.query(MemberOf(team));

    world.query(Unit).add(MemberOf(team));
    expect(members(roster)).toEqual(members(units));
    world.query(Unit).remove(MemberOf(team));
    expect(roster.length).toBe(0);
  });

  it('update the ordered list of their target', () => {
    const MemberOf = relation();
    const Members = ordered(MemberOf);
    const team = world.spawn(Members);
    const units = [world.spawn(Unit), world.spawn(Unit, Tag)];

    world.query(Unit).add(MemberOf(team));
    expect(members(team.get(Members)!)).toEqual(members(units));
    world.query(Unit).remove(MemberOf(team));
    expect(team.get(Members)).toHaveLength(0);
  });

  it('bring named children under their new parent', () => {
    const ChildOf = relation({ exclusive: true });
    const Name = identifier({ scope: ChildOf });
    const parent = world.spawn();
    const arm = world.spawn(Unit, Name('arm'));

    world.query(Unit).add(ChildOf(parent));
    expect(world.lookup(parent, Name('arm'))).toBe(arm);
  });

  it('remove exclusive pairs from a view after moves and when empty', () => {
    const ChildOf = relation({ exclusive: true });
    const first = world.spawn();
    const second = world.spawn();
    const units = [world.spawn(Unit), world.spawn(Unit, Tag)];

    units[0].add(ChildOf(first));
    units[0].add(ChildOf(second));
    units[1].add(ChildOf(second));

    world.query(Unit).remove(ChildOf('*'));
    expect(units.map((unit) => unit.targetFor(ChildOf))).toEqual([undefined, undefined]);
    expect(world.query(ChildOf('*')).length).toBe(0);

    // Removing again when no pairs remain leaves the view clean.
    world.query(Unit).remove(ChildOf('*'));
    expect(units.every((unit) => !unit.has(ChildOf('*')))).toBe(true);
  });

  it('build reverse lookups and cascade destroys across pages on demand', () => {
    const ChildOf = relation({ exclusive: true, autoDestroy: 'orphan' });
    const first = world.spawn();
    const second = world.spawn();
    // Push the tracked units onto a later entity page.
    for (let i = 0; i < 1100; i++) world.spawn();
    const a = world.spawn(Unit);
    const b = world.spawn(Unit);
    const c = world.spawn(Unit);

    a.add(ChildOf(first));
    b.add(ChildOf(first));
    c.add(ChildOf(first));
    b.add(ChildOf(second));
    c.remove(ChildOf('*'));

    expect(a.targetFor(ChildOf)).toBe(first);
    expect(b.targetFor(ChildOf)).toBe(second);
    expect(c.targetFor(ChildOf)).toBeUndefined();
    expect(members(world.query(ChildOf(first)))).toEqual([a]);
    expect(members(world.query(ChildOf(second)))).toEqual([b]);

    first.destroy();
    expect(a.isAlive()).toBe(false);
    expect(b.isAlive()).toBe(true);
    expect(c.isAlive()).toBe(true);
  });
});
