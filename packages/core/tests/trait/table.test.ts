import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createWorld, getStore, Not, Self, system, trait, type Entity, type World } from '../../src';
import { members } from '../utils/members';

describe('trait storage', () => {
  let world: World;

  beforeEach(() => {
    world = createWorld();
  });

  afterEach(() => {
    world.destroy();
  });

  it('defaults to tables and lets the app choose storage before first use', () => {
    const Position = trait({ x: 0 });
    const Selected = trait();
    expect(Position.storage).toBe('table');
    expect(Selected.storage).toBe('table');
    Selected.setStorage('sparse');

    world.spawn(Position, Selected);

    expect(Selected.storage).toBe('sparse');
    expect(() => Position.setStorage('sparse')).toThrow('TRAIT_STORAGE');
    expect(() => getStore(world, Position)).toThrow(/tables/);
  });

  it('resets a re-added trait and preserves the other records on the entity', () => {
    const Position = trait({ x: 0 });
    const Sprite = trait(() => ({ frame: 0 }));
    const player = world.spawn(Position({ x: 5 }), Sprite);
    const sprite = player.get(Sprite)!;
    sprite.frame = 3;

    player.remove(Position);
    expect(player.get(Position)).toBeUndefined();
    player.add(Position);

    expect(player.get(Position)).toEqual({ x: 0 });
    expect(player.get(Sprite)).toBe(sprite);
    expect(sprite.frame).toBe(3);
  });

  it('applies a temporary sparse effect until it expires on each entity', () => {
    const Position = trait({ x: 0 });
    const Slide = trait({ speed: 0, ticks: 0 }).setStorage('sparse');
    const first = world.spawn(Position);
    const second = world.spawn(Position, Slide({ speed: 5, ticks: 1 }));
    const idle = world.spawn(Position);
    const sliding = world.query(Position, Slide, Self);
    const ended = vi.fn();
    world.onExit([Position, Slide], ended);
    const step = () =>
      sliding.each((position, slide, entity) => {
        position.x += slide.speed;
        if (--slide.ticks === 0) entity.remove(Slide);
      });

    first.add(Slide({ speed: 2, ticks: 2 }));
    step();
    expect(sliding.toArray()).toEqual([first]);
    expect(ended).toHaveBeenCalledExactlyOnceWith(second);

    step();
    expect(sliding).toHaveLength(0);
    expect([first, second, idle].map((entity) => entity.get(Position)!.x)).toEqual([4, 5, 0]);
  });

  it('finds selected entities with or without other traits as their tags change', () => {
    const Selected = trait().setStorage('sparse');
    const Hidden = trait().setStorage('sparse');
    const Position = trait({ x: 0 });
    const icon = world.spawn(Selected);
    const player = world.spawn(Selected, Position);
    const visible = world.query(Selected, Not(Hidden));

    expect(members(visible)).toEqual(members([icon, player]));
    icon.add(Hidden);
    expect(visible.toArray()).toEqual([player]);
    player.remove(Selected);
    icon.remove(Hidden);
    expect(visible.toArray()).toEqual([icon]);
  });

  it('moves a trait in one world while another world keeps it in tables', () => {
    const Position = trait({ x: 0 });
    const Boost = trait({ speed: 1 });
    const player = world.spawn(Position, Boost({ speed: 3 }));
    world.spawn(Position);
    const moving = world.query(Position, Boost);
    const move = () => moving.each((position, boost) => (position.x += boost.speed));
    move();
    const notify = vi.fn();
    world.onEnter([Boost], notify);
    world.onExit([Boost], notify);
    world.onChange(Boost, notify);

    const other = createWorld();
    try {
      const runner = other.spawn(Position);
      other.spawn(Position);
      for (let i = 0; i < 200; i++) {
        runner.add(Boost);
        runner.remove(Boost);
      }
      runner.add(Boost({ speed: 7 }));

      // A trait kept in tables splits the entities that hold it from those that do not.
      expect(world.query(Position).tables()).toHaveLength(2);
      expect(other.query(Position).tables()).toHaveLength(1);
      expect(notify).not.toHaveBeenCalled();
      expect([player.get(Boost), runner.get(Boost)]).toEqual([{ speed: 3 }, { speed: 7 }]);
      player.set(Boost, { speed: 5 });
      runner.set(Boost, (boost) => ({ speed: boost.speed + 2 }));
      move();
      expect(player.get(Position)!.x).toBe(8);
      expect(runner.get(Boost)!.speed).toBe(9);
      expect(notify).toHaveBeenCalledExactlyOnceWith(player);

      player.remove(Boost);
      runner.remove(Boost);
      expect([player.has(Boost), runner.has(Boost)]).toEqual([false, false]);
      player.add(Boost);
      runner.add(Boost);
      expect([player.get(Boost), runner.get(Boost)]).toEqual([{ speed: 1 }, { speed: 1 }]);
      expect(moving.toArray()).toEqual([player]);
    } finally {
      other.destroy();
    }
  });

  it('spawns with values where each world keeps the trait, before and after it moves', () => {
    const Position = trait({ x: 0 });
    const Heat = trait({ value: 0 });
    const spawnHot = (owner: typeof world, value: number) =>
      owner.spawn(Position({ x: value }), Heat({ value }));
    const other = createWorld();
    try {
      const before = [spawnHot(world, 1), spawnHot(other, 2)];
      const toggled = world.spawn(Position);
      for (let i = 0; i < 200; i++) {
        toggled.add(Heat);
        toggled.remove(Heat);
      }
      expect(world.query(Position).tables()).toHaveLength(1);
      expect(other.spawn(Position).has(Heat)).toBe(false);
      expect(other.query(Position).tables()).toHaveLength(2);
      const moved = [spawnHot(world, 3), spawnHot(other, 4)];
      // Asking for whole tables brings the trait back.
      expect(world.query(Position, Heat).tables()).toHaveLength(1);
      const restored = [spawnHot(world, 5), spawnHot(other, 6)];

      const hot = [...before, ...moved, ...restored];
      expect(hot.map((entity) => entity.get(Heat)!.value)).toEqual([1, 2, 3, 4, 5, 6]);
      expect(hot.map((entity) => entity.get(Position)!.x)).toEqual([1, 2, 3, 4, 5, 6]);
      expect(members(world.query(Heat))).toEqual(members([hot[0], hot[2], hot[4]]));
      expect(members(other.query(Heat))).toEqual(members([hot[1], hot[3], hot[5]]));
    } finally {
      other.destroy();
    }
  });

  it('keeps a trait in tables when setup removes it from every entity at once', () => {
    const Body = trait();
    const Flag = trait();
    for (let i = 0; i < 2000; i++) world.spawn(Body, Flag);
    const bodies = world.query(Body);
    for (let i = 0; i < 2; i++) {
      bodies.remove(Flag);
      bodies.add(Flag);
    }

    // A trait kept in tables splits the entities that hold it from those that do not.
    world.spawn(Body);
    expect(bodies.tables()).toHaveLength(2);
  });

  it('moves a trait that many entities lose in every round of systems', () => {
    const Body = trait();
    const Stunned = trait();
    const bodies = world.query(Body);
    for (let i = 0; i < 512; i++) world.spawn(Body);
    const stun = system((given: World, round: number) => {
      let index = 0;
      given.query(Body, Self).each((entity) => {
        if (index++ % 5 === round % 5) entity.add(Stunned);
      });
    });
    const recover = system((given: World) => {
      given.query(Stunned, Self).each((entity) => entity.remove(Stunned));
    });

    for (let round = 0; round < 20; round++) {
      stun(world, round);
      expect(world.query(Stunned)).toHaveLength(round % 5 < 2 ? 103 : 102);
      recover(world);
    }

    stun(world, 0);
    expect(bodies.tables()).toHaveLength(1);
    expect(world.query(Stunned)).toHaveLength(103);
  });

  it('keeps a trait in tables when few entities lose it over many rounds of systems', () => {
    const Body = trait();
    const Stunned = trait();
    const bodies = world.query(Body);
    for (let i = 0; i < 512; i++) world.spawn(Body);
    const target = world.spawn(Body);
    const stun = system(() => target.add(Stunned));
    const recover = system(() => target.remove(Stunned));

    for (let round = 0; round < 3000; round++) {
      stun(world);
      recover(world);
    }

    stun(world);
    expect(bodies.tables()).toHaveLength(2);
  });

  it('auto-promotes combinatorial unqueried tags that fragment a shared data core', () => {
    const Position = trait({ x: 0, y: 0 });
    const Velocity = trait({ x: 1, y: 2 });
    const tags = Array.from({ length: 40 }, () => trait());

    for (let i = 0; i < 400; i++) {
      const subset: ReturnType<typeof trait>[] = [];
      for (let b = 0; b < 6; b++) {
        subset.push(tags[(i * 7 + b * 11) % tags.length]);
      }
      world.spawn(Position({ x: i }), Velocity, ...subset);
    }

    const moving = world.query(Position, Velocity);
    for (let frame = 0; frame < 20; frame++) {
      moving.each((position, velocity) => {
        position.x += velocity.x;
      });
    }

    // The spawns built 40 tag combinations.
    expect(moving.tables().length).toBeLessThan(20);
    expect(moving).toHaveLength(400);
  });

  it('moves the tags that split several kinds of entity into small tables', () => {
    const Body = trait({ x: 0 });
    const kinds = Array.from({ length: 12 }, () => trait({ health: 1 }));
    const flags = [trait(), trait()];
    for (let i = 0; i < 240; i++) {
      const combination = Math.floor(i / 12) % 4;
      world.spawn(
        Body({ x: i }),
        kinds[i % 12],
        ...flags.filter((_, bit) => combination & (1 << bit))
      );
    }

    // Each kind has four flag combinations of five entities.
    expect(world.query(Body).tables()).toHaveLength(12);
    expect(world.query(Body, flags[0])).toHaveLength(120);
    expect(world.query(Body, flags[1], kinds[0])).toHaveLength(10);
  });

  it('keeps telling remove subscribers after a trait moves to sparse storage', () => {
    const Position = trait({ x: 0 });
    const tags = Array.from({ length: 40 }, () => trait());
    const [Cursed] = tags;
    const lifted = vi.fn();
    world.onRemove(Cursed, lifted);
    for (const tag of tags) world.spawn(tag);
    const player = world.spawn(Position, Cursed);
    world.spawn(Position).destroy();

    for (let i = 0; i < 400; i++) {
      const entity = world.spawn(Position);
      for (let b = 0; b < 6; b++) entity.add(tags[(i * 7 + b * 11) % tags.length]);
    }
    // The spawns built 40 tag combinations.
    expect(world.query(Position).tables().length).toBeLessThan(20);
    expect(lifted).not.toHaveBeenCalled();

    player.destroy();
    expect(lifted).toHaveBeenCalledExactlyOnceWith(player);
  });

  it.each(['unqueried', 'counted'])('moves fragmented %s tags during deferred additions', (use) => {
    const Body = trait({ x: 0 });
    const Active = trait();
    const tags = Array.from({ length: 8 }, () => trait());
    const counts = use === 'counted' ? tags.map((tag) => world.query(Body, tag)) : [];
    for (let i = 0; i < 2048; i++) world.spawn(Body, Active);
    const bodies: Entity[] = [];
    let tablesBeforeHighBit: number | undefined;
    // The first addition of the high bit follows 128 different combinations of the low bits.
    world.onAdd(tags[7], () => {
      tablesBeforeHighBit ??= world.query(Body).tables().length;
    });

    world.query(Body, Self).each((body, entity) => {
      const mask = bodies.length;
      bodies.push(entity);
      body.x = mask + 1;
      for (let bit = 0; bit < tags.length; bit++) {
        if (mask & (1 << bit)) entity.add(tags[bit]);
      }
    });

    expect(tablesBeforeHighBit).toBeLessThan(16);
    expect(world.query(Body).tables().length).toBeLessThan(16);
    expect(world.query(Body, Active)).toHaveLength(bodies.length);
    for (const [bit, tag] of tags.entries()) {
      expect(members(counts[bit] ?? world.query(Body, tag))).toEqual(
        members(bodies.filter((_, x) => x & (1 << bit)))
      );
    }
    expect(bodies.map((entity) => entity.get(Body)!.x)).toEqual(bodies.map((_, x) => x + 1));
  });

  it('keeps the tags of a whole-table query while collapsing every other flag', () => {
    const Body = trait({ x: 0 });
    const flags = Array.from({ length: 7 }, () => trait());
    const views = flags.map((tag) => world.query(Body, tag));
    const both = world.query(Body, flags[2], flags[3]);
    const first = world.spawn(Body({ x: 127 }), ...flags);
    views[0].tables();
    views[1].each((body) => body.x++);

    world.defer(() => {
      for (let x = 0; x < 127; x++) {
        world.spawn(Body({ x }), ...flags.filter((_, bit) => x & (1 << bit)));
      }
    });

    expect(world.query(Body).tables()).toHaveLength(2);
    expect(views[0].tables()).toHaveLength(1);
    for (const view of views) expect(view).toHaveLength(64);
    expect(both).toHaveLength(32);
    first.remove(flags[2]);
    expect(both).toHaveLength(31);
    expect(first.get(Body)!.x).toBe(128);
  });

  it.each(['each', 'defer'])(
    'moves fragmented tags while another world reads its rows in %s',
    (scope) => {
      const Body = trait({ x: 0 });
      const flags = Array.from({ length: 6 }, () => trait());
      const other = createWorld();
      const first = other.spawn(Body, ...flags);
      const shared = flags.map((flag) => other.query(Body, flag));
      try {
        const fragment = () => {
          world.defer(() => {
            for (let x = 0; x < 64; x++) {
              world.spawn(Body({ x }), ...flags.filter((_, bit) => x & (1 << bit)));
            }
          });
          expect(world.query(Body).tables()).toHaveLength(1);
        };
        const bodies = other.query(Body);
        if (scope === 'each') {
          bodies.each((body) => {
            fragment();
            body.x++;
          });
        } else {
          other.defer(() => {
            const [[body]] = bodies.tables();
            fragment();
            body.x[0]++;
          });
        }

        for (const view of shared) expect(view.toArray()).toEqual([first]);
        expect(first.get(Body)!.x).toBe(1);
        expect(world.query(Body, flags[0])).toHaveLength(32);
      } finally {
        other.destroy();
      }
    }
  );

  it('finishes a quiet tag addition before handing out rows', () => {
    const Body = trait({ x: 0 });
    const flags = Array.from({ length: 5 }, () => trait());
    const Selected = trait();
    const pairs = Array.from({ length: 32 }, (_, mask) => {
      const tags = flags.filter((_, bit) => mask & (1 << bit));
      world.spawn(Body, ...tags);
      return world.spawn(Body, ...tags);
    });
    const bodies = world.query(Body);
    for (const entity of pairs) {
      entity.add(Selected);
      const tables = bodies.tables().length;
      world.defer(() => bodies.length);
      expect(bodies.tables()).toHaveLength(tables);
    }
    expect(world.query(Selected)).toHaveLength(32);
  });
});
