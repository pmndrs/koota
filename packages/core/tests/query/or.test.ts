import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  createAdded,
  createChanged,
  createWorld,
  Not,
  Or,
  query,
  relation,
  Self,
  trait,
  Where,
} from '../../src';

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

    const flat = query(Active, Or(U, V, A, B));
    const grouped = query(Active, Or(U, V), Or(A, B));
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

  it('includes nested Or alternatives in the enclosing group', () => {
    const Active = trait();
    const Name = trait({ value: '' });
    const Parent = relation();
    const target = world.spawn();
    const child = world.spawn(Active, Parent(target));
    const other = world.spawn(Active, Name({ value: 'player' }));
    world.spawn(Active);
    world.spawn(Name);
    const matches = world.query(Active, Or(U, Or(Name, Parent(target))), Self);
    expect(new Set(matches)).toEqual(new Set([child, other]));
    child.remove(Parent(target));
    expect(matches.toArray()).toEqual([other]);
    matches.each((name, entity) => {
      expect(name.value).toBe('player');
      expect(entity).toBe(other);
    });
  });

  it.each([
    ['Added', createAdded],
    ['Changed', createChanged],
  ] as const)('requires all inputs of one %s branch inside Or', (_, createTracker) => {
    const Track = createTracker();
    const A = trait();
    const B = trait();
    const entity = world.spawn(A, U);
    const either = query(Or(Track(A), Track(B), Track(U), Track(V)));
    const grouped = query(Or(Track(A, B), Track(U, V)));

    expect(world.query(grouped)).toHaveLength(0);
    expect(world.query(either).toArray()).toEqual([entity]);
    entity.add(B);
    expect(world.query(grouped).toArray()).toEqual([entity]);
    entity.add(V);
    expect(world.query(grouped)).toHaveLength(0);
    entity.remove(U);
    entity.add(U);
    expect(world.query(grouped).toArray()).toEqual([entity]);
  });

  it('requires both the trait and the pair in a mixed tracking branch', () => {
    const Changed = createChanged();
    const Parent = relation({ store: { order: 0 } });
    const target = world.spawn();
    const entity = world.spawn(U, Parent(target));
    const definition = query(Or(Changed(U, Parent(target)), V));
    expect(world.query(definition).toArray()).toEqual([entity]);
    entity.markChanged(U);
    expect(world.query(definition)).toHaveLength(0);
    entity.set(Parent(target), { order: 1 });
    expect(world.query(definition).toArray()).toEqual([entity]);
  });

  it('seeds Changed only for entities that already match every static Or', () => {
    const Changed = createChanged();
    const Position = trait({ x: 0 });
    const A = trait();
    const B = trait();
    const definition = query(Changed(Position), Or(U, V), Or(A, B));
    const written = world.spawn(Position, U);
    const unwritten = world.spawn(Position, U);
    expect(world.query(definition)).toHaveLength(0);

    written.set(Position, { x: 1 });
    written.add(A);
    unwritten.add(A);
    expect(world.query(definition).toArray()).toEqual([written]);
  });

  it('only carries matches across reads when every Or has a matching static branch', () => {
    const Changed = createChanged();
    const A = trait();
    const B = trait();
    const definition = query(Or(Changed(A), U), Or(Changed(B), V));
    const persistent = world.spawn(U, V);
    const tracked = world.spawn(A, B);
    world.spawn(U);

    expect(new Set(world.query(definition))).toEqual(new Set([persistent, tracked]));
    expect(world.query(definition).toArray()).toEqual([persistent]);
    tracked.markChanged(A);
    expect(world.query(definition).toArray()).toEqual([persistent]);
    tracked.markChanged(B);
    expect(new Set(world.query(definition))).toEqual(new Set([persistent, tracked]));
    expect(world.query(Or(V, Changed(B)), Or(U, Changed(A))).toArray()).toEqual([persistent]);
  });

  it('matches U or the absence of V before and after query creation', () => {
    const neither = world.spawn();
    const onlyU = world.spawn(U);
    world.spawn(V);
    const both = world.spawn(U, V);
    const definition = query(Or(U, Not(V)));
    expect(new Set(world.query(definition))).toEqual(new Set([neither, onlyU, both]));

    const late = world.spawn();
    world.spawn(V);
    expect(new Set(world.query(definition))).toEqual(new Set([neither, onlyU, both, late]));
    late.destroy();
    expect(new Set(world.query(definition))).toEqual(new Set([neither, onlyU, both]));
  });

  it('updates mixed query membership and subscriptions when traits change', () => {
    const entity = world.spawn(V);
    const definition = query(Or(U, Not(V)));
    const added = vi.fn();
    const removed = vi.fn();
    world.onEnter(definition, added);
    world.onExit(definition, removed);

    entity.remove(V);
    expect(added).toHaveBeenCalledExactlyOnceWith(entity);
    entity.add(U, V);
    expect(removed).not.toHaveBeenCalled();
    entity.remove(U);
    expect(removed).toHaveBeenCalledExactlyOnceWith(entity);

    expect(world.query(definition)).toHaveLength(0);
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
      const definition = query(Included, Or(Changed(T), branch));

      expect(new Set(world.query(definition))).toEqual(new Set([tracked, persistent]));
      expect(world.query(definition).toArray()).toEqual([persistent]);
      tracked.set(T, { value: 1 });
      expect(new Set(world.query(definition))).toEqual(new Set([tracked, persistent]));
      expect(world.query(definition).toArray()).toEqual([persistent]);

      if (kind === 'trait') persistent.remove(U);
      if (kind === 'pair') persistent.remove(Rel(target));
      if (kind === 'not') persistent.add(V);
      expect(world.query(definition)).toHaveLength(0);
      tracked.set(T, { value: 2 });
      expect(world.query(definition).toArray()).toEqual([tracked]);
      expect(world.query(definition)).toHaveLength(0);
    }
  );

  it('matches either generation during population and after membership changes', () => {
    const early = trait();
    const late = trait();
    const onlyEarly = world.spawn(early);
    const neither = world.spawn(...Array.from({ length: 40 }, () => trait()));
    const onlyLate = world.spawn(late);
    const both = world.spawn(early, late);
    const definition = query(Or(early, late));

    expect(new Set(world.query(definition))).toEqual(new Set([onlyEarly, onlyLate, both]));
    onlyEarly.remove(early);
    neither.add(late);
    expect(new Set(world.query(definition))).toEqual(new Set([onlyLate, both, neither]));
  });
});
