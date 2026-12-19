import { describe, expect, it } from 'vitest';
import { createAdded, R, Self, trait, Where, type Entity } from '../../src';
import { createWorld } from '../../src/isolated';

describe('Storage in isolated worlds', () => {
  it('defragments in the same order with and without observers', () => {
    const Body = trait({ x: 0 });
    const flags = Array.from({ length: 6 }, () => trait());

    function run(observe: boolean) {
      const world = createWorld();
      world.spawn(Body({ x: 63 }), ...flags);
      const bodies = world.query(R(Body));
      const active = world.query(R(Body), flags[0]);
      if (observe) {
        for (const flag of flags) expect(world.query(Body, flag)).toHaveLength(1);
        active.each(() => {});
        world.onEnter([Body, flags[1]], () => {});
      }

      // A single deferred batch builds every flag combination.
      world.defer(() => {
        for (let x = 0; x < 63; x++) {
          world.spawn(Body({ x }), ...flags.filter((_, bit) => x & (1 << bit)));
        }
      });
      // Flags left the tables, so far fewer than the 64 combinations remain.
      expect(world.query(Body).tables().length).toBeLessThan(16);
      const order: number[] = [];
      bodies.each((body) => order.push(body.x));
      const first = world.queryFirst(Body, flags[1]);
      bodies.destroy(3);
      return { order, first, survivors: bodies.toArray(), next: world.spawn() };
    }

    expect(run(true)).toEqual(run(false));
  });

  it('replays the same inputs and table requests with extra readers, listeners and a second active world', () => {
    const Body = trait({ x: 0 });
    const flags = Array.from({ length: 7 }, () => trait());
    const Added = createAdded();

    function run(observe: boolean) {
      const world = createWorld();
      const other = createWorld();
      const otherBody = other.spawn(Body);
      const hostAdded = createAdded();
      const trace: (Entity | undefined)[] = [];
      let seed = 7;
      const random = () => (seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0);
      if (observe) {
        world.onEnter([Body, flags[0]], () => {});
        world.onEntityDestroy(() => {});
      }

      for (let step = 0; step < 512; step++) {
        const flag = flags[random() % flags.length];
        if (observe) {
          world.query(R(Body), flag).each(() => {});
          world.query(hostAdded(Body)).toArray();
          other.add(otherBody, flags[0]);
          other.remove(otherBody, flags[0]);
        }

        const mask = random() >>> 25;
        const entity = world.spawn(Body({ x: step }), ...flags.filter((_, bit) => mask & (1 << bit)));
        trace.push(entity, world.queryFirst(Body, flag));
        // The simulation asks for whole tables itself, which is part of its inputs.
        for (const [, table] of world.query(R(Body), flags[0]).tables()) {
          for (let row = 0; row < table.count; row++) trace.push(table.entities[row]);
        }
        if (step % 3 === 0) world.query(Body, flag).destroy(2);
        if (step % 7 === 0) world.query(Body).remove(flag);
        world.query(R(Body), Self).each((body, current) => {
          if (body.x % 13 === 0) world.add(current, flag);
          trace.push(current);
        });
        trace.push(...world.query(Added(Body)).toArray());
      }
      return trace;
    }

    expect(run(true)).toEqual(run(false));
  });

  it('keeps a data trait dense in one world while a second world moves it during a walk', () => {
    const Heat = trait({ value: 0 });
    const Body = trait();
    const dense = createWorld();
    const busy = createWorld();
    const hot = dense.spawn(Body, Heat({ value: 10 }));
    dense.spawn(Body);
    const warm = busy.spawn(Body, Heat({ value: 3 }));
    const toggled = busy.spawn(Body);
    const temperatures = busy.query(Heat);
    const read = temperatures.get;
    const low = busy.query(Where(Heat, (h) => h.value < 5));
    const sorted = temperatures.sortBy(Heat, (h) => h.value);
    expect(read(warm).value).toBe(3);
    expect(sorted.toArray()).toEqual([warm]);

    dense.query(Heat).each((heat) => {
      for (let i = 0; i < 128; i++) {
        busy.add(toggled, Heat);
        busy.remove(toggled, Heat);
      }
      // A trait kept in tables splits the bodies that hold it from those that do not.
      expect(busy.query(Body).tables()).toHaveLength(1);
      expect(dense.query(Body).tables()).toHaveLength(2);
      heat.value += read(warm).value;
    });

    expect(dense.get(hot, Heat)).toEqual({ value: 13 });
    busy.set(warm, Heat, { value: 6 });
    busy.add(toggled, Heat({ value: 2 }));
    temperatures.each((heat) => heat.value++);
    expect(low.toArray()).toEqual([toggled]);
    expect(sorted.toArray()).toEqual([toggled, warm]);
    expect(read(warm).value).toBe(7);
    expect(busy.get(toggled, Heat)).toEqual({ value: 3 });
    expect(dense.query(Heat).tables()[0][0].value[0]).toBe(13);

    // A reset world starts with the trait in tables again.
    busy.reset();
    busy.spawn(Body, Heat);
    busy.spawn(Body);
    expect(busy.query(Body).tables()).toHaveLength(2);
  });

  it('keeps sparse walks in row order when extra reads warm up the query across pages', () => {
    const Body = trait({ x: 0 }).setStorage('sparse');
    const Selected = trait();
    const world = createWorld();
    const first = world.spawn(Body);
    for (let x = 1; x < 1400; x++) world.spawn(Body({ x }));
    // Put an early handle on the last row, so page order differs from row order.
    world.add(first, Selected);
    const bodies = world.query(R(Body));
    function walk() {
      const order: number[] = [];
      bodies.each((body) => order.push(body.x));
      return order;
    }

    const initial = walk();
    walk();
    expect(walk()).toEqual(initial);
  });

  it('keeps and restores the traits of a query that reads whole tables', () => {
    const Body = trait({ x: 0 });
    const Flag = trait();
    const Mark = trait();
    const world = createWorld();
    const held = world.spawn(Body, Flag, Mark);
    const other = world.spawn(Body);
    const flagged = world.query(Body, Flag);
    const marked = world.query(Body, Mark);
    expect(flagged.tables()).toHaveLength(1);
    for (let i = 0; i < 128; i++) {
      world.add(other, Flag, Mark);
      world.remove(other, Flag, Mark);
    }

    // The request keeps Flag in tables. Nothing asked for Mark, so it moved and no longer
    // splits the flagged bodies.
    world.spawn(Body, Flag);
    const bodies = world.query(Body);
    expect(bodies.tables()).toHaveLength(2);
    expect(flagged.tables()).toHaveLength(1);
    // A busy reader is no request.
    for (let i = 0; i < 2048; i++) marked.each(() => {});
    world.spawn(Body);
    expect(bodies.tables()).toHaveLength(2);
    // The first request brings the trait back.
    const [[body, table]] = marked.tables();
    expect(bodies.tables()).toHaveLength(3);
    expect(table.count).toBe(1);
    expect(table.entities[0]).toBe(held);
    expect(body.x[0]).toBe(0);
  });

  it('counts removals in a batch the same way with and without a listener', () => {
    const Body = trait();
    const Flag = trait();
    function run(observe: boolean) {
      const world = createWorld();
      if (observe) world.onRemove(Flag, () => {});
      for (let i = 0; i < 64; i++) world.spawn(Body, Flag);
      const bodies = world.query(Body);
      // A removal from every body at once counts a quarter of them.
      for (let i = 0; i < 8; i++) {
        bodies.remove(Flag);
        bodies.add(Flag);
      }
      // A flag stored by entity id does not split the bodies.
      world.spawn(Body);
      return { tables: bodies.tables().length, order: bodies.toArray() };
    }

    const baseline = run(false);
    expect(baseline.tables).toBe(1);
    expect(run(true)).toEqual(baseline);
  });

  it('refreshes a subscribed sequence when a row moves without leaving the query', () => {
    const Body = trait();
    const Flag = trait();
    const world = createWorld();
    const first = world.spawn(Body);
    const second = world.spawn(Body);
    world.onEnter([Body], () => {});
    const bodies = world.query(Body);
    expect([...bodies]).toEqual([first, second]);
    world.add(first, Flag);
    expect([...bodies]).toEqual([second, first]);
  });
});
