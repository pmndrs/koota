import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createChanged, createQuery, createWorld, Not, Or, relation, trait, Where } from '../../src';

describe('Or branches', () => {
  const world = createWorld();
  const U = trait();
  const V = trait();

  beforeEach(() => {
    world.reset();
  });

  it('requires the base trait and at least one trait from each Or', () => {
    const Active = trait();
    const A = trait();
    const B = trait();
    const first = world.spawn(Active, U);
    const second = world.spawn(Active, B);
    const both = world.spawn(Active, V, A);
    world.spawn(U, B);

    const flat = createQuery(Active, Or(U, V, A, B));
    const grouped = createQuery(Active, Or(U, V), Or(A, B));
    expect(new Set(world.query(flat))).toEqual(new Set([first, second, both]));
    const matches = world.query(grouped);
    expect(matches.toArray()).toEqual([both]);
    expect(world.query(Active, Or(U, B), Or(V, A))).toHaveLength(0);

    first.add(B);
    both.remove(A);
    expect(matches.toArray()).toEqual([first]);
    expect(world.query(Active, Or(V, U), Or(B, A)).toArray()).toEqual([first]);
  });

  it('keeps pairs, negated branches and value predicates in their own Or', () => {
    const Parent = relation();
    const target = world.spawn();
    const Health = trait({ hp: 100 });
    const Low = Where(Health, (h) => h.hp < 10);
    const entity = world.spawn(Health, V);
    const matches = world.query(Or(U, Parent(target)), Or(Low, Not(V)));

    entity.add(Parent(target));
    expect(matches).toHaveLength(0);
    entity.set(Health, { hp: 5 });
    expect(matches.toArray()).toEqual([entity]);
    entity.remove(Parent(target), V);
    expect(matches).toHaveLength(0);
    entity.set(Health, { hp: 100 });
    entity.add(U);
    expect(matches.toArray()).toEqual([entity]);
  });

  it('seeds Changed only for entities that already match every static Or', () => {
    const Changed = createChanged();
    const Position = trait({ x: 0 });
    const A = trait();
    const B = trait();
    const query = createQuery(Changed(Position), Or(U, V), Or(A, B));
    const written = world.spawn(Position, U);
    const unwritten = world.spawn(Position, U);
    expect(world.query(query)).toHaveLength(0);

    written.set(Position, { x: 1 });
    written.add(A);
    unwritten.add(A);
    expect(world.query(query).toArray()).toEqual([written]);
  });

  it('only carries matches across reads when every Or has a matching static branch', () => {
    const Changed = createChanged();
    const A = trait();
    const B = trait();
    const query = createQuery(Or(Changed(A), U), Or(Changed(B), V));
    const persistent = world.spawn(U, V);
    const tracked = world.spawn(A, B);
    world.spawn(U);

    expect(new Set(world.query(query))).toEqual(new Set([persistent, tracked]));
    expect(world.query(query).toArray()).toEqual([persistent]);
    tracked.changed(A);
    expect(world.query(query).toArray()).toEqual([persistent]);
    tracked.changed(B);
    expect(new Set(world.query(query))).toEqual(new Set([persistent, tracked]));
    expect(world.query(Or(V, Changed(B)), Or(U, Changed(A))).toArray()).toEqual([persistent]);
  });

  it('matches U or the absence of V before and after query creation', () => {
    const neither = world.spawn();
    const onlyU = world.spawn(U);
    world.spawn(V);
    const both = world.spawn(U, V);
    const query = createQuery(Or(U, Not(V)));
    expect(new Set(world.query(query))).toEqual(new Set([neither, onlyU, both]));

    const late = world.spawn();
    world.spawn(V);
    expect(new Set(world.query(query))).toEqual(new Set([neither, onlyU, both, late]));
    late.destroy();
    expect(new Set(world.query(query))).toEqual(new Set([neither, onlyU, both]));
  });

  it('updates mixed query membership and subscriptions when traits change', () => {
    const entity = world.spawn(V);
    const query = createQuery(Or(U, Not(V)));
    const added = vi.fn();
    const removed = vi.fn();
    world.onEnter(query, added);
    world.onExit(query, removed);

    entity.remove(V);
    expect(added).toHaveBeenCalledExactlyOnceWith(entity);
    entity.add(U, V);
    expect(removed).not.toHaveBeenCalled();
    entity.remove(U);
    expect(removed).toHaveBeenCalledExactlyOnceWith(entity);

    expect(world.query(query)).toHaveLength(0);
  });

  it.each(['trait', 'pair', 'not'] as const)(
    'keeps a static %s branch across tracking reads',
    (kind) => {
      const Included = trait();
      const T = trait({ value: 0 });
      const Changed = createChanged();
      const Rel = relation();
      const target = world.spawn();
      const branch = kind === 'trait' ? U : kind === 'pair' ? Rel(target) : Not(V);
      const tracked = world.spawn(Included, T, V);
      const persistent = world.spawn(Included);
      if (kind === 'trait') persistent.add(U);
      if (kind === 'pair') persistent.add(Rel(target));
      const query = createQuery(Included, Or(Changed(T), branch));

      expect(new Set(world.query(query))).toEqual(new Set([tracked, persistent]));
      expect(world.query(query).toArray()).toEqual([persistent]);
      tracked.set(T, { value: 1 });
      expect(new Set(world.query(query))).toEqual(new Set([tracked, persistent]));
      expect(world.query(query).toArray()).toEqual([persistent]);

      if (kind === 'trait') persistent.remove(U);
      if (kind === 'pair') persistent.remove(Rel(target));
      if (kind === 'not') persistent.add(V);
      expect(world.query(query)).toHaveLength(0);
      tracked.set(T, { value: 2 });
      expect(world.query(query).toArray()).toEqual([tracked]);
      expect(world.query(query)).toHaveLength(0);
    }
  );

  it('matches either generation during population and after membership changes', () => {
    const early = trait();
    const late = trait();
    const onlyEarly = world.spawn(early);
    const neither = world.spawn(...Array.from({ length: 40 }, () => trait()));
    const onlyLate = world.spawn(late);
    const both = world.spawn(early, late);
    const query = createQuery(Or(early, late));

    expect(new Set(world.query(query))).toEqual(new Set([onlyEarly, onlyLate, both]));
    onlyEarly.remove(early);
    neither.add(late);
    expect(new Set(world.query(query))).toEqual(new Set([onlyLate, both, neither]));
  });
});
