import { describe, expect, it } from 'vitest';
import { createAdded, R, Self, trait, type Entity } from '../../src';
import { createWorld } from '../../src/isolated';

describe('Storage in isolated worlds', () => {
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
        world.onRemove(flags[1], () => {});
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
        for (const { table, archetype } of world.query(R(Body), flags[0]).tables()) {
          for (let row = 0; row < table.count; row++) trace.push(archetype.entities[row]);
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

  it('walks a trait stored by entity id in the same order however often it is read', () => {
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
});
