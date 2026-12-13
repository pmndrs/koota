import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { $internal, access, createWorld, getStore, Not, trait, type World } from '../../src';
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
    expect(Position[$internal].storage).toBe('table');
    expect(Selected[$internal].storage).toBe('table');
    Selected.setStorage('sparse');

    world.spawn(Position, Selected);

    expect(Selected[$internal].storage).toBe('sparse');
    expect(() => Position.setStorage('sparse')).toThrow('TRAIT_STORAGE');
    expect(() => getStore(world, Position)).toThrow(/eachRow/);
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
    const sliding = world.query(Position, Slide);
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
    const boosts = access(Boost);
    const player = world.spawn(Position, Boost({ speed: 3 }), Active);
    const moving = world.query(Position, Boost, Active);
    const move = () => moving.each((position, boost) => (position.x += boost.speed));
    move();
    expect(boosts.read(world, player).speed).toBe(3);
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

    expect(Boost[$internal].storage).toBe('sparse');
    expect(Active[$internal].storage).toBe('table');
    expect(notify).not.toHaveBeenCalled();
    expect(boosts.read(world, player).speed).toBe(3);
    boosts.write(world, player, { speed: 5 });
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
    expect([Heat[$internal].storage, Flicker[$internal].storage]).toEqual(['sparse', 'sparse']);
    entities.forEach((entity, i) => {
      if (i % 2 === 0) entity.add(Heat({ value: i }), Flicker({ value: i }));
    });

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

    expect([Heat[$internal].storage, Flicker[$internal].storage]).toEqual(['table', 'sparse']);
    expect(members(heated)).toEqual(members(entities.filter((_, i) => i % 2 === 0)));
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
      moving.eachRow((position, velocity, row) => {
        position.x[row] += velocity.x[row];
      });
    }

    expect(Position[$internal].storage).toBe('table');
    expect(Velocity[$internal].storage).toBe('table');
    expect(tags.filter((tag) => tag[$internal].storage === 'sparse').length).toBeGreaterThan(30);
    expect(moving).toHaveLength(400);
  });
});
