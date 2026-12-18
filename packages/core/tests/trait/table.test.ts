import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createWorld, getStore, Not, Self, trait, type Entity, type World } from '../../src';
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

  it('preserves live queries, accessors and values when another world changes storage', () => {
    const Position = trait({ x: 0 });
    const Boost = trait({ speed: 1 });
    const Active = trait().setStorage('table');
    const player = world.spawn(Position, Boost({ speed: 3 }), Active);
    const boostOf = world.query(Boost).get;
    const moving = world.query(Position, Boost, Active);
    const move = () => moving.each((position, boost) => (position.x += boost.speed));
    move();
    expect(boostOf(player).speed).toBe(3);
    const notify = vi.fn();
    world.onEnter([Boost], notify);
    world.onExit([Boost], notify);
    world.onChange(Boost, notify);

    const other = createWorld();
    const runner = other.spawn(Position);
    for (let i = 0; i < 200; i++) {
      runner.add(Boost, Active);
      runner.remove(Boost, Active);
    }
    other.destroy();

    expect(Boost.storage).toBe('sparse');
    expect(Active.storage).toBe('table');
    expect(notify).not.toHaveBeenCalled();
    expect(boostOf(player).speed).toBe(3);
    boostOf(player).speed = 5;
    move();
    expect(player.get(Position)!.x).toBe(8);
    expect(notify).toHaveBeenCalledExactlyOnceWith(player);
  });

  it('returns a trait that moved to sparse storage to tables once a walk that reads it outweighs its changes', () => {
    const Position = trait({ x: 0 });
    const Heat = trait({ value: 0 });
    const Flicker = trait({ value: 0 });
    const entities = Array.from({ length: 64 }, (_, x) => world.spawn(Position({ x })));
    const flicker = () => {
      for (const entity of entities) {
        entity.add(Flicker);
        entity.remove(Flicker);
      }
    };
    for (let frame = 0; frame < 3; frame++) {
      flicker();
      for (const entity of entities) {
        entity.add(Heat);
        entity.remove(Heat);
      }
    }
    expect([Heat.storage, Flicker.storage]).toEqual(['sparse', 'sparse']);
    entities.forEach((entity, i) => {
      if (i % 2 === 0) entity.add(Heat({ value: i }), Flicker({ value: i }));
    });
    const warm = world.spawn(Position, Heat({ value: 1 }));

    // Heat stops changing and is read every frame. Flicker goes on changing while it is read.
    const heated = world.query(Position, Heat);
    const flickering = world.query(Position, Flicker);
    for (let frame = 0; frame < 5000; frame++) {
      heated.each((position, heat) => {
        position.x = heat.value;
      });
      flickering.each((position, flickered) => {
        position.x = flickered.value;
      });
      for (let i = 1; i < 64; i += 2) {
        entities[i].add(Flicker);
        entities[i].remove(Flicker);
      }
    }

    // A walk moves no rows, so Heat waits for the next change that does.
    expect([Heat.storage, Flicker.storage]).toEqual(['sparse', 'sparse']);
    world.spawn(Position);

    expect([Heat.storage, Flicker.storage]).toEqual(['table', 'sparse']);
    const hot = world.spawn(Position, Heat({ value: 2 }));
    expect([warm.get(Heat), hot.get(Heat)]).toEqual([{ value: 1 }, { value: 2 }]);
    expect(members(heated)).toEqual(members([...entities.filter((_, i) => i % 2 === 0), warm, hot]));
    expect(entities[4].get(Heat)).toEqual({ value: 4 });
    expect(entities[4].get(Position)).toEqual({ x: 4 });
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

    expect(Position.storage).toBe('table');
    expect(Velocity.storage).toBe('table');
    expect(tags.filter((tag) => tag.storage === 'sparse').length).toBeGreaterThan(30);
    expect(moving).toHaveLength(400);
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

    for (let i = 0; i < 400 && Cursed.storage === 'table'; i++) {
      const entity = world.spawn(Position);
      for (let b = 0; b < 6; b++) entity.add(tags[(i * 7 + b * 11) % tags.length]);
    }
    expect(Cursed.storage).toBe('sparse');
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
    let movedBeforeHighBit: boolean | undefined;
    // The first addition of the high bit follows 128 different combinations of the low bits.
    world.onAdd(tags[7], () => {
      movedBeforeHighBit ??= tags[0].storage === 'sparse';
    });

    world.query(Body, Self).each((body, entity) => {
      const mask = bodies.length;
      bodies.push(entity);
      body.x = mask + 1;
      for (let bit = 0; bit < tags.length; bit++) {
        if (mask & (1 << bit)) entity.add(tags[bit]);
      }
    });

    expect(movedBeforeHighBit).toBe(true);
    expect(Active.storage).toBe('table');
    expect(world.query(Body, Active)).toHaveLength(bodies.length);
    for (const [bit, tag] of tags.entries()) {
      expect(members(counts[bit] ?? world.query(Body, tag))).toEqual(
        members(bodies.filter((_, x) => x & (1 << bit)))
      );
    }
    expect(bodies.map((entity) => entity.get(Body)!.x)).toEqual(bodies.map((_, x) => x + 1));
  });

  it('keeps a pending filter in tables when the other flags account for the fragmentation', () => {
    const Body = trait({ x: 0 });
    const flags = Array.from({ length: 6 }, () => trait());
    const active = world.query(Body, flags[0]);
    for (let x = 0; x < 64; x++) {
      world.spawn(Body({ x }), ...flags.filter((_, bit) => x & (1 << bit)));
    }

    expect(flags[0].storage).toBe('table');
    expect(world.query(Body).tables()).toHaveLength(2);
    expect(active).toHaveLength(32);
    active.each((body) => expect(body.x % 2).toBe(1));
  });

  it('preserves walked filters and whole tables while collapsing flags used for counts', () => {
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

    expect(world.query(Body).tables()).toHaveLength(4);
    expect(views[0].tables()).toHaveLength(2);
    expect(flags[1].storage).toBe('table');
    for (const view of views) expect(view).toHaveLength(64);
    expect(both).toHaveLength(32);
    first.remove(flags[2]);
    expect(both).toHaveLength(31);
    expect(first.get(Body)!.x).toBe(128);
  });

  it.each(['each', 'defer'])('keeps shared rows stable during %s in another world', (scope) => {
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

      expect(first.get(Body)!.x).toBe(1);
      // A blocked review must wait for a row change, even after the other world is free.
      world.query(Body).each((body) => body.x++);
      expect(flags.every((tag) => tag.storage === 'table')).toBe(true);
      world.spawn(Body);
      expect(flags.every((tag) => tag.storage === 'sparse')).toBe(true);
      for (const view of shared) expect(view.toArray()).toEqual([first]);
      expect(first.get(Body)!.x).toBe(1);
    } finally {
      other.destroy();
    }
  });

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
      const storage = Selected.storage;
      world.defer(() => bodies.length);
      expect(Selected.storage).toBe(storage);
    }
    expect(world.query(Selected)).toHaveLength(32);
  });

  it('retries blocked removal reviews only when a row changes', () => {
    const Body = trait({ x: 0 });
    const Selected = trait();
    const entity = world.spawn(Body);
    const other = createWorld();
    try {
      other.spawn(Body, Selected);
      other.query(Body).each(() => {
        for (let i = 0; i < 128; i++) {
          entity.add(Selected);
          entity.remove(Selected);
        }
      });
      world.query(Body).each((body) => body.x++);
      expect(Selected.storage).toBe('table');
      world.spawn(Body);
      expect(Selected.storage).toBe('sparse');
    } finally {
      other.destroy();
    }
  });
});
