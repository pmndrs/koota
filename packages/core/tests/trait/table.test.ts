import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { access, createWorld, getStore, Not, Or, trait, type World } from '../../src';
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

  it('updates the records each entity has when it matches either branch of Or', () => {
    const Position = trait({ point: [0, 0] });
    const Body = trait(() => ({ mass: 1 }));
    const marker = world.spawn(Position({ point: [3, 5] }));
    const body = world.spawn(Body);

    world.query(Or(Position, Body)).each((position, physics, entity) => {
      if (entity.has(Position)) position.point[0]++;
      if (entity.has(Body)) physics.mass++;
    });

    expect(marker.get(Position)!.point).toEqual([4, 5]);
    expect(body.get(Body)!.mass).toBe(2);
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

    expect(Boost.storage).toBe('sparse');
    expect(Active.storage).toBe('table');
    expect(notify).not.toHaveBeenCalled();
    expect(boosts.read(world, player).speed).toBe(3);
    boosts.write(world, player, { speed: 5 });
    move();
    expect(player.get(Position)!.x).toBe(8);
    expect(notify).toHaveBeenCalledExactlyOnceWith(player);
  });

  it.each(['entity', 'world'])(
    'keeps the score when points move to sparse storage during %s.set',
    (api) => {
      const Points = trait({ value: 1 });
      const Pickup = trait();
      const player = world.spawn(Points({ value: 0 }));
      for (let i = 0; i < 1000; i++) world.spawn(Pickup, Points);

      const collect = (score: { value: number }) => {
        world.query(Pickup, Points).each((points, entity) => {
          score.value += points.value;
          entity.remove(Points);
        });
        return score;
      };
      if (api === 'entity') player.set(Points, collect);
      else world.set(player, Points, collect);

      expect(Points.storage).toBe('sparse');
      expect(player.get(Points)!.value).toBe(1000);
    }
  );

  it('keeps an initially empty eachRow query usable as entities gain and lose velocity', () => {
    const Position = trait({ x: 0 });
    const Velocity = trait({ x: 2 });
    const moving = world.query(Position, Velocity);
    const move = () =>
      moving.eachRow((position, velocity, row) => {
        position.x[row] += velocity.x[row];
      });
    move();

    const player = world.spawn(Position, Velocity);
    for (let i = 0; i < 200; i++) {
      player.remove(Velocity);
      player.add(Velocity);
    }
    move();

    expect(player.get(Position)!.x).toBe(2);
  });

  it('keeps eachRow working after its filter changes storage and another world toggles a column', () => {
    const Position = trait({ x: 0 });
    const Velocity = trait({ x: 2 });
    const Visible = trait();
    const player = world.spawn(Position, Velocity, Visible);
    const visible = world.query(Position, Velocity, Visible);
    const move = () =>
      visible.eachRow((position, velocity, row) => {
        position.x[row] += velocity.x[row];
      });
    move();
    for (let i = 0; i < 200; i++) {
      player.remove(Visible);
      player.add(Visible);
    }
    visible.each((position) => position.x++);

    const other = createWorld();
    const runner = other.spawn(Position, Velocity);
    for (let i = 0; i < 200; i++) {
      runner.remove(Velocity);
      runner.add(Velocity);
    }
    other.destroy();

    move();
    expect(player.get(Position)!.x).toBe(5);
  });

  it('can start using eachRow after many walks over different combinations of data traits', () => {
    const Health = trait({ value: 100 });
    const effects = Array.from({ length: 5 }, () => trait({ damage: 1 }));
    const units = Array.from({ length: 256 }, (_, i) =>
      world.spawn(Health, ...effects.filter((_, bit) => (i & (1 << bit)) !== 0))
    );
    const all = world.query(Health);
    for (let i = 0; i < 60; i++) all.each((health) => health.value++);

    world.query(Health, effects[0]).eachRow((health, effect, row) => {
      health.value[row] -= effect.damage[row];
    });
    expect(units.map((unit) => unit.get(Health)!.value)).toEqual(
      units.map((_, i) => (i % 2 ? 159 : 160))
    );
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

    expect(Position.storage).toBe('table');
    expect(Velocity.storage).toBe('table');
    expect(tags.filter((tag) => tag.storage === 'sparse').length).toBeGreaterThan(30);
    expect(moving).toHaveLength(400);
  });
});
