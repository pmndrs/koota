import { describe, expect, it } from 'vitest';
import { createAdded, R, relation, Self, trait, Where, type Entity } from '../../src';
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
      expect(flags.some((flag) => world.getStorage(flag) === 'sparse')).toBe(true);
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
    const dense = createWorld();
    const busy = createWorld();
    const hot = dense.spawn(Heat({ value: 10 }));
    const warm = busy.spawn(Heat({ value: 3 }));
    const toggled = busy.spawn();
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
      expect(busy.getStorage(Heat)).toBe('sparse');
      expect(dense.getStorage(Heat)).toBe('table');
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

    busy.reset();
    expect(busy.getStorage(Heat)).toBe('table');
    expect(busy.query(Heat).tables()).toHaveLength(0);
    expect(createWorld().getStorage(Heat)).toBe('table');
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
    expect(world.getStorage(Body)).toBe('table');
    // Inspecting a trait leaves the application free to declare its storage.
    Body.setStorage('table');
    const held = world.spawn(Body, Flag, Mark);
    const other = world.spawn(Body);
    const flagged = world.query(Body, Flag);
    const marked = world.query(Body, Mark);
    expect(flagged.tables()).toHaveLength(1);
    for (let i = 0; i < 128; i++) {
      world.add(other, Flag, Mark);
      world.remove(other, Flag, Mark);
    }

    // The request keeps Flag in tables. Nothing asked for Mark, so it moved.
    expect(world.getStorage(Flag)).toBe('table');
    expect(world.getStorage(Mark)).toBe('sparse');
    expect(flagged.tables()).toHaveLength(1);
    // A busy reader is no request.
    for (let i = 0; i < 2048; i++) marked.each(() => {});
    world.spawn(Body);
    expect(world.getStorage(Mark)).toBe('sparse');
    // The first request brings the trait back.
    const [[body, table]] = marked.tables();
    expect(world.getStorage(Mark)).toBe('table');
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
      for (let i = 0; i < 3; i++) {
        bodies.remove(Flag);
        bodies.add(Flag);
      }
      return { storage: world.getStorage(Flag), order: bodies.toArray() };
    }

    const baseline = run(false);
    expect(baseline.storage).toBe('sparse');
    expect(run(true)).toEqual(baseline);
  });

  it('keeps removal and exit hooks in order when a reader registers a trait early', () => {
    const A = trait();
    const B = trait();
    function run(observe: boolean) {
      const world = createWorld();
      const events: string[] = [];
      if (observe) expect(world.query(B)).toHaveLength(0);
      world.onRemove(A, () => events.push('remove A'));
      world.onRemove(B, () => events.push('remove B'));
      world.onExit([A], () => events.push('exit A'));
      world.onExit([B], () => events.push('exit B'));
      world.destroy(world.spawn(A, B));
      return events;
    }
    expect(run(true)).toEqual(run(false));
  });

  it.each(['source', 'target'] as const)(
    'keeps %s cascades in order after a relation query',
    (autoDestroy) => {
      const A = relation({ autoDestroy });
      const B = relation({ autoDestroy });
      function run(observe: boolean) {
        const world = createWorld();
        if (observe) expect(world.query(B('*'))).toHaveLength(0);
        const parent = world.spawn();
        const left = world.spawn();
        const right = world.spawn();
        if (autoDestroy === 'source') {
          world.add(left, A(parent));
          world.add(right, B(parent));
        } else {
          world.add(parent, A(left));
          world.add(parent, B(right));
        }
        world.destroy(parent);
        expect(world.has(left)).toBe(false);
        expect(world.has(right)).toBe(false);
        return [world.spawn(), world.spawn(), world.spawn()];
      }
      expect(run(true)).toEqual(run(false));
    }
  );

  it('reuses handles in the same order when a listener observes a partial destroy', () => {
    const Body = trait();
    function run(observe: boolean) {
      const world = createWorld();
      if (observe) world.onEntityDestroy(() => {});
      for (let i = 0; i < 5; i++) world.spawn(Body);
      world.query(Body).destroy(3);
      return [world.spawn(), world.spawn(), world.spawn()];
    }
    expect(run(true)).toEqual(run(false));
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
