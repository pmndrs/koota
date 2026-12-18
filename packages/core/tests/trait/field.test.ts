import { afterEach, describe, expect, expectTypeOf, it, vi } from 'vitest';
import {
  createQuery,
  createWorld,
  getStore,
  Global,
  i8,
  Index,
  machine,
  R,
  Row,
  Self,
  trait,
  Where,
  type Entity,
  type World,
} from '../../src';
import { createWorld as createIsolatedWorld } from '../../src/isolated';

describe('field selectors', () => {
  const worlds: World[] = [];
  afterEach(() => {
    for (const world of worlds) world.destroy();
    worlds.length = 0;
  });

  it.each(['table', 'sparse'] as const)('reads a %s field through any owner', (storage) => {
    const Stats = trait({ id: 0, hp: i8(5), name: '', enabled: false }).setStorage(storage);
    const { hp } = Stats.field;
    const name = Stats.field.name;
    expect(hp).toBe(Stats.field.hp);
    expect(name).toBe(Stats.field.name);
    expect(Object.keys(Stats.field)).toEqual(['id', 'hp', 'name', 'enabled']);
    const world = createWorld();
    const isolated = createIsolatedWorld();
    worlds.push(world, isolated);
    const unit = world.spawn(Stats({ hp: 0, name: 'hero' }));
    const other = isolated.spawn(Stats({ hp: 2 }));
    expectTypeOf(unit.get(hp)).toEqualTypeOf<number | undefined>();
    expectTypeOf(world.get(unit, name)).toEqualTypeOf<string | undefined>();
    expect(unit.get(hp)).toBe(0);
    const values: number[] = [];
    world.query(hp).each((health) => values.push(health));
    expect(values).toEqual([0]);
    if (storage === 'sparse') {
      expect(getStore(world, hp)).toBe(getStore(world, Stats).hp);
    }
    expect(unit.get(Stats.field.enabled)).toBe(false);
    expect(world.get(unit, name)).toBe('hero');
    expect(isolated.get(other, hp)).toBe(2);
    expect(world.get(hp)).toBeUndefined();
    world.add(Stats({ hp: 3 }));
    expect(world.get(hp)).toBe(3);
    expect(unit.get(Stats)?.hp).toBe(0);
    unit.remove(Stats);
    expect(unit.get(hp)).toBeUndefined();
    expect(world.get(unit, hp)).toBeUndefined();
    unit.add(Stats);
    expect(unit.get(hp)).toBe(5);
  });

  it('selects like-named columns independently from the trait metadata', () => {
    const Health = trait({ hp: 90, id: 'player', schema: 2, storage: 3 });
    const Shield = trait({ level: 1, hp: 10 });
    const world = createWorld();
    worlds.push(world);
    const unit = world.spawn(Health, Shield);
    expectTypeOf(unit.get(Health.field.id)).toEqualTypeOf<string | undefined>();
    const selected = unit.has(Health) ? Health.field.id : Shield.field.hp;
    expectTypeOf(unit.get(selected)).toEqualTypeOf<string | number | undefined>();
    expectTypeOf(world.get(unit, selected)).toEqualTypeOf<string | number | undefined>();
    expect(Health.field).toBe(Health.field);
    expect(Health.field.hp).not.toBe(Shield.field.hp);
    expect(unit.get(Health.field.id)).toBe('player');
    expect(world.get(unit, Health.field.schema)).toBe(2);
    expect(unit.get(Health.field.storage)).toBe(3);
    expect(unit.get(Health)).toEqual({ hp: 90, id: 'player', schema: 2, storage: 3 });
    const out = { hp: 0, id: '', schema: 0, storage: 0 };
    expect(unit.get(Health, out)).toBe(out);
    expect(out.hp).toBe(90);
    expect(world.query(Health.field.hp, Shield.field.hp).get(unit)).toEqual([90, 10]);
    const low = world.query(Where(Health.field.hp, (value) => value <= 10));
    expect(low.first).toBeUndefined();
    unit.set(Health, { hp: 4 });
    expect(low.first).toBe(unit);
    expect('storage' in Shield.field).toBe(false);
    expect('level' in Health.field).toBe(false);
  });

  it('keeps machine methods available alongside fields with the same names', () => {
    const Energy = trait({ current: 10, enter: 1, states: 2 });
    const Idle = trait();
    const State = machine({ states: { Idle, Energy }, initial: Idle });
    const world = createWorld();
    worlds.push(world);
    const unit = world.spawn(State);
    State.enter(unit, Energy);
    expect(State.current(unit)).toBe(State.states.Energy);
    expect(unit.get(Energy.field.current)).toBe(10);
  });

  it('reads current world fields alongside row fields in cached walks and tables', () => {
    const Time = trait({ delta: 1, elapsed: 10 }).setStorage('sparse');
    const Speed = trait({ x: 5 });
    const world = createWorld();
    worlds.push(world);
    world.spawn(Speed);
    const delta = Global(Time.field.delta);
    const moving = world.query(Speed.field.x, delta, R(Global(Time.field.elapsed)));
    const seen: number[] = [];
    const walk = () =>
      moving.each((speed, dt, elapsed) => {
        expectTypeOf(dt).toEqualTypeOf<number>();
        seen.push(speed * dt + elapsed);
      });
    walk();
    expect(seen).toEqual([]);
    expect(moving.tables()).toEqual([]);
    world.add(Time);
    walk();
    const [, dt, elapsed] = moving.tables()[0];
    expectTypeOf(dt).toEqualTypeOf<number>();
    expect([dt, elapsed]).toEqual([1, 10]);
    world.set(Time, { delta: 3 });
    walk();
    expect(moving.tables()[0][1]).toBe(3);
    expect(seen).toEqual([15, 25]);
  });

  it('keeps membership and selection order across field and record reads', () => {
    const Stats = trait({ hp: i8(5), max: 10, name: '' });
    const { hp, max } = Stats.field;
    const name = Stats.field.name;
    const Position = trait({ x: 0 });
    const world = createWorld();
    worlds.push(world);
    const first = world.spawn(Stats({ name: 'one' }), Position);
    const last = world.spawn(Stats({ hp: 0, name: 'two' }), Position);
    world.spawn(Position);
    const points = world.query(Stats, Position);
    const values = points.select(hp, Position, name);
    expect(points.select(R(hp), Position, R(name))).toBe(values);
    expect(points.select(name, Position, hp).get(last)[0]).toBe('two');
    const hits = world.query(createQuery(hp));
    expect(hits).toBe(world.query(Stats).select(hp));
    expect(hits).not.toBe(world.query(createQuery(max)));
    expectTypeOf(hits.get(first)).toEqualTypeOf<number>();
    expect(hits.get(first)).toBe(5);
    expect(hits.get(last)).toBe(0);
    const changed = vi.fn();
    world.onChange(Position, changed);
    const [health, position, label] = values.get(first);
    expect([health, label]).toEqual([5, 'one']);
    position.x = 2;
    expect(changed).toHaveBeenCalledExactlyOnceWith(first);
    expect(values.get(last)[2]).toBe('two');
    const seen: [string, number, number, Entity][] = [];
    world.query(name, R(hp, max), Self).each((label, health, limit, entity) => {
      seen.push([label, health, limit, entity]);
    });
    expect(seen).toEqual([
      ['one', 5, 10, first],
      ['two', 0, 10, last],
    ]);
    const [column, table] = hits.tables()[0];
    expectTypeOf(column[0]).toEqualTypeOf<number>();
    expectTypeOf(column).not.toHaveProperty('fill');
    expect(column).toBeInstanceOf(Int8Array);
    expect(column[table.entities.indexOf(first)]).toBe(5);
    first.destroy();
    expect(hits.get(last)).toBe(0);
  });

  it('keeps field values in selection order with Self, Index and Row', () => {
    const Health = trait({ hp: 0, max: 10 });
    const Player = trait();
    const { hp, max } = Health.field;
    const world = createWorld();
    worlds.push(world);
    const a = world.spawn(Health({ hp: 8 }));
    const b = world.spawn(Health({ hp: 2 }), Player);
    const view = world.query(Self, hp, Row, Index, max);
    const [value, row, limit] = view.get(a);
    expectTypeOf(value).toEqualTypeOf<number>();
    expect([value, row.table.entities[row.index], limit]).toEqual([8, a, 10]);
    expect(view.get(b)[0]).toBe(2);

    const ordered = view.sortBy(Health, (health) => health.hp);
    const seen: number[][] = [];
    ordered.each((entity, value, row, index, limit) => {
      expect(row.table.entities[row.index]).toBe(entity);
      seen.push([entity, value, row.index, index, limit]);
    });
    expect(seen).toEqual([
      [b, 2, 0, 0, 10],
      [a, 8, 0, 1, 10],
    ]);
    const entries = view.tables();
    expect(entries).toHaveLength(2);
    for (const [i, [values, limits, table, offset]] of entries.entries()) {
      expect(values[0]).toBe(table.entities[0].get(hp));
      expect(limits[0]).toBe(10);
      expect(offset).toBe(i);
    }
  });

  it('tracks a field predicate through writes and keeps sibling fields separate', () => {
    const Health = trait({ hp: 1, shield: 0 });
    const { hp, shield } = Health.field;
    const empty = (value: number) => value <= 0;
    const world = createWorld();
    worlds.push(world);
    const unit = world.spawn(Health);
    const dead = world.query(Self, Where(hp, empty));
    const unshielded = world.query(Self, Where(shield, empty));
    expect(Where(hp, empty)).toBe(Where(hp, empty));
    expect(dead).toHaveLength(0);
    expect(unshielded.first).toBe(unit);
    world.query(Health).each((health) => health.hp--);
    expect(dead.first).toBe(unit);
    unit.set(Health, { shield: 1 });
    expect(unshielded).toHaveLength(0);
    const seen = vi.fn();
    dead.each(seen);
    expect(seen).toHaveBeenCalledExactlyOnceWith(unit);
    unit.set(Health, { hp: 2 });
    expect(dead).toHaveLength(0);
  });

  it('returns tuple snapshots from get and borrowed tuple cursors from views', () => {
    const Point = trait({ z: 3, velocity: [0, 0], xy: [1, 2] });
    const { xy } = Point.field;
    const world = createWorld();
    worlds.push(world);
    const a = world.spawn(Point);
    const b = world.spawn(Point({ xy: [4, 5] }));
    const snapshot = a.get(xy)!;
    snapshot[0] = 100;
    const points = world.query(xy);
    expect(points.get(a).$0).toBe(1);
    expect(points.get(b).$0).toBe(4);
    const values: number[] = [];
    points.each((pair) => values.push(pair.$1));
    expect(values).toEqual([2, 5]);
    expect(world.query(Where(xy, ([x]) => x === 1)).first).toBe(a);
  });

  it.each(['table', 'sparse'] as const)('copies a %s tuple into an array it is given', (storage) => {
    const Point = trait({ xy: [1, 2], z: 3 }).setStorage(storage);
    const { xy } = Point.field;
    const world = createWorld();
    worlds.push(world);
    world.add(Point({ xy: [8, 9] }));
    const point = world.spawn(Point({ xy: [4, 5] }));
    const bare = world.spawn();
    const out: [number, number] = [0, 0];
    expect(point.get(xy, out)).toBe(out);
    expect(out).toEqual([4, 5]);
    point.set(Point, { xy: [6, 7] });
    expect(world.get(point, xy, out)).toBe(out);
    expect(out).toEqual([6, 7]);
    expect(world.get(xy, out)).toBe(out);
    expect(out).toEqual([8, 9]);
    expect(bare.get(xy, out)).toBeUndefined();
    expect(out).toEqual([8, 9]);
  });

  it.each(['table', 'sparse'] as const)('reads a %s world tuple once per walk', (storage) => {
    const Camera = trait({ zoom: 1, eye: [2, 3], target: [4, 5] }).setStorage(storage);
    const Point = trait({ x: 1 });
    const world = createWorld();
    worlds.push(world);
    world.add(Camera);
    world.spawn(Point);
    world.spawn(Point);
    const { target, zoom } = Camera.field;
    const points = world.query(Point.field.x, Global(target), Global(zoom));
    const seen: number[] = [];
    points.each((x, focus, scale) => {
      seen.push((focus.$0 + x) * scale);
      world.set(Camera, { target: [6, 7], zoom: 2 });
    });
    expect(seen).toEqual([5, 5]);
    expect(points.tables()[0][1].read()).toEqual([6, 7]);
    world.set(Camera, { target: [8, 9] });
    expect(points.tables()[0][1].read()).toEqual([8, 9]);
  });

  it('keeps selected values live when a trait changes storage', () => {
    const Stats = trait({ hp: 5, shield: 10 });
    const { hp } = Stats.field;
    const world = createWorld();
    worlds.push(world);
    const units = Array.from({ length: 64 }, () => world.spawn());
    const hits = world.query(hp);
    const get = hits.get;
    const low = world.query(Where(hp, (value) => value < 3));
    for (let frame = 0; frame < 4; frame++) {
      for (const unit of units) {
        unit.add(Stats);
        unit.remove(Stats);
      }
    }
    const first = units[0];
    first.add(Stats({ hp: 2 }));
    expect(Stats.storage).toBe('sparse');
    expect(first.get(hp)).toBe(2);
    expect(get(first)).toBe(2);
    expect(low.first).toBe(first);
    expect(hits.tables()[0][0][0]).toBe(2);
    expect(Stats.storage).toBe('table');
    first.set(Stats, { hp: 7 });
    expect(first.get(hp)).toBe(7);
    expect(get(first)).toBe(7);
    expect(low).toHaveLength(0);
  });
});
