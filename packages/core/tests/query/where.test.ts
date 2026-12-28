import { afterEach, describe, expect, expectTypeOf, it, vi } from 'vitest';
import {
  createAdded,
  createChanged,
  createQuery,
  createWorld,
  machine,
  Not,
  Or,
  relation,
  Self,
  trait,
  Where,
  type Entity,
  type ValuePredicate,
} from '../../src';

const Health = trait({ current: 100, max: 100 });
const Position = trait({ x: 0 });
const isLow: ValuePredicate<typeof Health> = (h) => h.current < h.max / 4;
const LowHealth = Where(Health, isLow);

describe('Where', () => {
  const world = createWorld();
  afterEach(() => world.reset());

  it('reuses cached matches for the same predicate', () => {
    const unit = world.spawn(Health({ current: 10 }));
    const check = vi.fn(isLow);
    const view = world.query(Where(Health, check));
    expect(view.first).toBe(unit);

    check.mockClear();
    expect(world.query(Where(Health, check))).toBe(view);
    expect(check).not.toHaveBeenCalled();
    const high = Where(Health, (h) => {
      expectTypeOf(h).toEqualTypeOf<Readonly<{ current: number; max: number }>>();
      return h.current > 50;
    });
    expect(world.query(high)).toHaveLength(0);
  });

  it('passes only matching handles to Self and shares the live Where filter', () => {
    const low = world.spawn(Health({ current: 10 }));
    const healthy = world.spawn(Health);
    const check = vi.fn(isLow);
    const filter = Where(Health, check);
    const handles = world.query(Self, filter);
    check.mockClear();
    const matches = world.query(filter);
    const visit = vi.fn();
    handles.each(visit);
    expect(visit).toHaveBeenCalledExactlyOnceWith(low);
    expect(check).not.toHaveBeenCalled();

    const { columns: health, archetype: table } = world.query(Health).tables()[0];
    health.current[table.entities.indexOf(healthy)] = 1;
    healthy.changed(Health);
    low.set(Health, { current: 100 });
    visit.mockClear();
    handles.each(visit);
    expect(visit).toHaveBeenCalledExactlyOnceWith(healthy);
    expect(matches.toArray()).toEqual([healthy]);
  });

  it('warns when new predicates keep registering queries on one trait', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    for (let i = 0; i < 31; i++) world.query(Where(Health, (h) => h.current < 25));
    expect(warn).not.toHaveBeenCalled();

    world.query(Where(Health, (h) => h.current < 25));
    expect(warn).toHaveBeenCalledTimes(1);
    expect(warn.mock.calls[0][0]).toMatch(/Define the predicate once/);
    warn.mockRestore();
  });

  it('reports entry and exit only when membership changes', () => {
    const query = createQuery(LowHealth);
    const enter = vi.fn();
    const exit = vi.fn();
    world.onEnter(query, enter);
    world.onExit(query, exit);
    const unit = world.spawn(Health);
    unit.set(Health, { current: 10 });
    unit.set(Health, { current: 5 });
    expect(world.query(query).first).toBe(unit);
    unit.set(Health, { current: 25 });
    expect(world.query(query)).toHaveLength(0);
    expect(enter).toHaveBeenCalledExactlyOnceWith(unit);
    expect(exit).toHaveBeenCalledExactlyOnceWith(unit);
  });

  it('retries after a predicate throws while finding initial matches', () => {
    const first = world.spawn(Health({ current: 3 }));
    const second = world.spawn(Health({ current: -1 }));
    const filter = Where(Health, (h) => {
      if (h.current < 0) throw new RangeError('Negative health');
      return isLow(h);
    });
    expect(() => world.query(filter)).toThrow('Negative health');
    second.set(Health, { current: 5 });
    expect(new Set(world.query(filter))).toEqual(new Set([first, second]));
  });

  it('observes new data when an entity re-enters its current state', () => {
    const Moving = trait({ speed: 0 });
    const Motion = machine({ states: { Moving }, initial: Moving });
    const unit = world.spawn(Motion);
    const fast = world.query(Where(Moving, (m) => m.speed > 5));
    Motion.enter(unit, Moving({ speed: 8 }));
    expect(fast.first).toBe(unit);
    Motion.enter(unit, Moving({ speed: 2 }));
    expect(fast).toHaveLength(0);
  });

  it('observes writes in each and projects only the requested traits', () => {
    const unit = world.spawn(Health, Position);
    const health = world.query(Health);
    const injure = () =>
      health.each((h) => {
        h.current -= 40;
      });
    injure();
    const view = world.query(Position, LowHealth, Self);
    injure();
    expect(view.first).toBe(unit);
    view.each((p, entity) => {
      expectTypeOf(entity).toEqualTypeOf<Entity>();
      expect(entity).toBe(unit);
      p.x = 4;
    });
    expect(unit.get(Position)!.x).toBe(4);
  });

  it('combines value filters and updates them after a signaled mutation', () => {
    const Bag = trait(() => ({ items: [] as string[] }));
    const HasLoot = Where(Bag, (bag) => bag.items.length > 0);
    const unit = world.spawn(Health({ current: 10 }), Bag);
    const both = world.query(LowHealth, HasLoot);
    const either = world.query(Or(LowHealth, HasLoot));
    expect(either.first).toBe(unit);
    expect(both).toHaveLength(0);
    unit.get(Bag)!.items.push('potion');
    unit.changed(Bag);
    expect(both.first).toBe(unit);
    unit.remove(Health);
    expect(both).toHaveLength(0);
    expect(either.first).toBe(unit);
  });

  it.each(['each', 'forEach'] as const)(
    'visits the starting matches in %s when a later entity leaves',
    (walk) => {
      const units = Array.from({ length: 4 }, () => world.spawn(Health({ current: 1 })));
      const view = world.query(Self, LowHealth);
      const seen: Entity[] = [];
      view[walk]((entity) => {
        seen.push(entity);
        if (entity === units[0]) units[1].set(Health, { current: 100 });
      });
      expect(seen).toEqual(units);
      expect(new Set(view)).toEqual(new Set([units[0], units[2], units[3]]));
    }
  );

  it('updates relation queries when the source or target crosses the threshold', () => {
    const Parent = relation();
    const parent = world.spawn(Health);
    const other = world.spawn(Health);
    const child = world.spawn(Parent(parent), Parent(other), Health({ current: 10 }));
    const lowChildren = world.query(Parent(parent), LowHealth);
    const children = world.query(Parent(LowHealth));
    expect(lowChildren.first).toBe(child);
    expect(children).toHaveLength(0);
    parent.set(Health, { current: 5 });
    child.set(Health, { current: 100 });
    expect(children.first).toBe(child);
    expect(lowChildren).toHaveLength(0);
    other.set(Health, { current: 10 });
    parent.set(Health, { current: 100 });
    expect(children.first).toBe(child);
    other.set(Health, { current: 100 });
    expect(children).toHaveLength(0);
  });

  it('keeps value matches across tracking reads in Or', () => {
    const unit = world.spawn(Health, Position);
    const query = createQuery(Or(createChanged()(Position), LowHealth));
    expect(world.query(query).first).toBe(unit);
    expect(world.query(query)).toHaveLength(0);
    unit.set(Health, { current: 10 });
    expect(world.query(query).first).toBe(unit);
    expect(world.query(query).first).toBe(unit);
    unit.set(Health, { current: 100 });
    expect(world.query(query)).toHaveLength(0);
  });

  it.each(['healthy first', 'low first'] as const)(
    'keeps a child matched when its parent switches Or branches (%s)',
    (order) => {
      const Parent = relation();
      const Healthy = Where(Health, (health) => !isLow(health));
      const parent = world.spawn(Health);
      const child = world.spawn(Parent(parent));
      const filter =
        order === 'healthy first'
          ? Or(Parent(Healthy), Parent(LowHealth))
          : Or(Parent(LowHealth), Parent(Healthy));
      const view = world.query(filter);
      const enter = vi.fn();
      const exit = vi.fn();
      world.onEnter([filter], enter);
      world.onExit([filter], exit);

      parent.set(Health, { current: 10 });
      parent.set(Health, { current: 100 });
      expect(view.toArray()).toEqual([child]);
      expect(enter).not.toHaveBeenCalled();
      expect(exit).not.toHaveBeenCalled();
      parent.remove(Health);
      expect(exit).toHaveBeenCalledExactlyOnceWith(child);
      parent.add(Health);
      expect(enter).toHaveBeenCalledExactlyOnceWith(child);
    }
  );

  it('keeps a switch between short and long relation paths out of tracking history', () => {
    const Parent = relation();
    const Healthy = Where(Health, (h) => !isLow(h));
    const parent = world.spawn(Health);
    const middle = world.spawn(Parent(parent));
    const child = world.spawn(Parent(parent), Parent(middle));
    const grandchild = world.spawn(Parent(child));
    const reachable = createQuery(Or(Parent(Healthy), Parent(Parent(LowHealth))));
    const added = createQuery(createAdded()(Parent(reachable)));
    const enter = vi.fn();
    world.query(added);
    world.onEnter(added, enter);

    parent.set(Health, { current: 5 });
    expect(world.query(reachable).toArray()).toContain(child);
    expect(enter).not.toHaveBeenCalledWith(grandchild);
    expect(world.query(added).toArray()).not.toContain(grandchild);

    parent.remove(Health);
    parent.add(Health);
    expect(enter).toHaveBeenCalledWith(grandchild);
  });

  it.each(['value trait', 'required tag'] as const)(
    'keeps a child matched when adding or removing a %s switches its branch',
    (term) => {
      const Parent = relation();
      const Tag = trait();
      const parent = world.spawn();
      const child = world.spawn(Parent(parent));
      const belowMax = Where(Health, (h) => h.current < h.max);
      const low = createQuery(Tag, LowHealth);
      const injured = createQuery(Tag, belowMax);
      const filter = createQuery(Or(Parent(low), Not(Parent(injured))));
      const enter = vi.fn();
      const exit = vi.fn();
      world.onEnter(filter, enter);
      world.onExit(filter, exit);

      if (term === 'value trait') {
        parent.add(Tag);
        parent.add(Health({ current: 5 }));
        parent.remove(Health);
      } else {
        parent.add(Health({ current: 5 }));
        parent.add(Tag);
        parent.remove(Tag);
      }
      expect(world.query(filter).toArray()).toContain(child);
      expect(exit).not.toHaveBeenCalledWith(child);
      expect(enter).not.toHaveBeenCalledWith(child);
    }
  );

  it('settles local and related predicates before recording a change', () => {
    const Parent = relation();
    const Healthy = Where(Health, (h) => !isLow(h));
    const unit = world.spawn(Health);
    unit.add(Parent(unit));
    const either = createQuery(Or(Healthy, Parent(LowHealth)));
    const changed = createQuery(createChanged()(Health), Parent(Healthy));
    const exit = vi.fn();
    const enter = vi.fn();
    world.onExit(either, exit);
    world.query(changed);
    world.onEnter(changed, enter);

    unit.set(Health, { current: 5 });
    expect(world.query(either).first).toBe(unit);
    expect(exit).not.toHaveBeenCalled();
    expect(enter).not.toHaveBeenCalled();
    unit.set(Health, { current: 100 });
    expect(enter).toHaveBeenCalledExactlyOnceWith(unit);
    unit.set(Health, { current: 80 });
    expect(enter).toHaveBeenCalledTimes(2);
  });

  it('treats a write inside a query callback as its own update', () => {
    const Parent = relation();
    const parent = world.spawn(Health);
    const child = world.spawn(Parent(parent));
    const children = world.query(Parent(LowHealth));
    const healthy = world.query(Where(Health, (h) => !isLow(h)));
    const seen: Entity[][] = [];
    const read = () => seen.push([...children, ...healthy]);
    world.onEnter([LowHealth], () => {
      read();
      parent.set(Health, { current: 100 });
      read();
    });
    world.onExit([LowHealth], read);

    parent.set(Health, { current: 5 });
    expect(seen).toEqual([[child], [parent], [parent]]);
  });

  it('publishes a value change after dependent views settle', () => {
    const Parent = relation();
    const parent = world.spawn(Health);
    const child = world.spawn(Parent(parent));
    const lowParent = Parent(LowHealth);
    const seen: Entity[][] = [];
    const readChildren = () => seen.push(world.query(lowParent).toArray());
    world.onEnter([LowHealth], readChildren);
    world.onAdd(lowParent, readChildren);
    world.query(lowParent);

    parent.set(Health, { current: 10 });
    expect(seen).toEqual([[child], [child]]);
  });

  it('publishes disjoint relation changes after both views update', () => {
    const Parent = relation();
    const parent = world.spawn(Health);
    const child = world.spawn(Parent(parent));
    const healthy = Parent(Where(Health, (health) => !isLow(health)));
    const low = Parent(LowHealth);
    const readLow = vi.fn(() => world.query(low).toArray());
    const readHealthy = vi.fn(() => world.query(healthy).toArray());
    world.onExit([healthy], readLow);
    world.onEnter([low], readHealthy);

    parent.set(Health, { current: 5 });
    expect(readLow).toHaveReturnedWith([child]);
    expect(readHealthy).toHaveReturnedWith([]);
  });

  it('settles every source before a Changed callback reads a filtered relation', () => {
    const Parent = relation();
    const parent = world.spawn(Health);
    const children = [world.spawn(Parent(parent)), world.spawn(Parent(parent))];
    const changed = createQuery(createChanged()(Health), LowHealth);
    const matching = Parent(changed);
    const seen: Entity[][] = [];
    world.onEnter(changed, () => seen.push(world.query(matching).toArray()));
    world.query(matching);

    parent.set(Health, { current: 5 });
    expect(seen).toEqual([children]);
  });

  it.each([true, false])(
    'records both filtered pair changes before matching Added (%s)',
    (lowFirst) => {
      const Parent = relation();
      const Healthy = Where(Health, (h) => !isLow(h));
      const parent = world.spawn(Health);
      const child = world.spawn(Parent(parent));
      const low = Parent(LowHealth);
      const high = Parent(Healthy);
      const added = createAdded();
      const query = createQuery(lowFirst ? added(low, high) : added(high, low));
      const event = vi.fn();
      world.query(query);
      world.onEnter(query, event);
      world.onExit(query, event);

      parent.set(Health, { current: 5 });
      parent.set(Health, { current: 100 });
      expect(world.query(query)).toHaveLength(0);
      expect(event).not.toHaveBeenCalled();

      child.add(Parent(world.spawn(Health({ current: 5 }))));
      expect(world.query(query).first).toBe(child);
    }
  );

  it.each(['same query', 'sibling query'] as const)(
    'delivers a nested write after earlier transitions for the %s',
    (kind) => {
      const unit = world.spawn(Health);
      world.onEnter([LowHealth], () => unit.set(Health, { current: 100 }));
      const query = kind === 'same query' ? LowHealth : Where(Health, (h) => h.current < 10);
      const view = world.query(query);
      const events: string[] = [];
      world.onEnter([query], () => events.push('enter'));
      world.onExit([query], () => events.push('exit'));

      unit.set(Health, { current: 5 });
      expect(events).toEqual(['enter', 'exit']);
      expect(view).toHaveLength(0);
    }
  );

  it('settles all traits and targets written by each before publishing changes', () => {
    const Parent = relation();
    const first = world.spawn(Health({ current: 5 }), Position);
    const second = world.spawn(Health);
    const child = world.spawn(Parent(first), Parent(second));
    const byHealth = Parent(LowHealth);
    const either = Or(byHealth, Parent(Where(Position, (p) => p.x > 0)));
    const event = vi.fn();
    for (const query of [either, byHealth]) {
      world.onEnter([query], event);
      world.onExit([query], event);
    }
    const observed: Entity[][] = [];
    world.onChange(Health, () => observed.push(world.query(byHealth).toArray()));

    world.query(Health).each((h) => {
      h.current = isLow(h) ? 100 : 5;
    });
    expect(observed).toEqual([[child], [child]]);
    expect(event).not.toHaveBeenCalled();

    second.add(Position);
    world.query(Health, Position).each((h, p) => {
      p.x = 1;
      h.current = 100;
    });
    expect(world.query(either).first).toBe(child);
    expect(event).toHaveBeenCalledExactlyOnceWith(child);
  });

  it('reports each subject of repeated tracked walks through a filtered relation', () => {
    const Parent = relation();
    const parent = world.spawn(Health({ current: 5 }));
    const first = world.spawn(Parent(parent), Position);
    const second = world.spawn(Parent(parent), Position);
    const changed = createQuery(createChanged()(Position), Parent(LowHealth));
    world.query(changed);
    const entered = vi.fn();
    world.onEnter(changed, entered);

    const move = () =>
      world.query(Position).each((p) => {
        p.x++;
      });
    move();
    move();
    expect(entered.mock.calls).toEqual([[first], [second], [first], [second]]);
  });

  it.each([true, false])(
    'settles a Where first read inside each (already tracking: %s)',
    (tracked) => {
      const first = world.spawn(Health, Position);
      const second = world.spawn(Health, Position);
      if (tracked) world.onChange(Position, () => {});
      const entered = vi.fn();
      world.query(Health, Position, Self).each((h, _p, unit) => {
        if (unit === first) world.onEnter([LowHealth], entered);
        h.current = 5;
      });
      expect(world.query(LowHealth).toArray()).toEqual([first, second]);
      expect(entered.mock.calls).toEqual([[first], [second]]);
    }
  );

  it('filters changed entities by value', () => {
    const unit = world.spawn(Health, Position);
    const changed = createQuery(createChanged()(Health), LowHealth);
    expect(world.query(changed)).toHaveLength(0);
    unit.set(Health, { current: 10 });
    expect(world.query(changed).first).toBe(unit);
    expect(world.query(changed)).toHaveLength(0);
  });
});
