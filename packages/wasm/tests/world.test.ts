import { createChanged, createWorld, trait } from '@koota/core';
import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  configure,
  defineSystem,
  defineTrait,
  frame,
  loadModule,
  memoryUsage,
  script,
} from '../src/index.ts';
import { getModule } from '../src/runtime/module.ts';
import {
  arm,
  bury,
  count,
  crowd,
  damage,
  explode,
  follow,
  freeze,
  index,
  integrate,
  lift,
  noop,
  overrun,
  split,
  thaw,
  tick,
  toggle,
} from './world/game/systems.rs';
import {
  Clock,
  Counter,
  Engine,
  Frozen,
  Health,
  Lamp,
  Leader,
  Link,
  Position,
  Transform,
  Velocity,
} from './world/game/traits.rs';

describe('Rust systems over a Koota world', () => {
  it('stores Rust traits with their declared types', () => {
    const world = createWorld();
    const entity = world.spawn(Position({ x: 0.1, y: 2 }), Transform({ position: [1, 2, 3] }));

    // An f32 column rounds, an f64 column does not.
    expect(entity.get(Position)).toEqual({ x: Math.fround(0.1), y: 2 });
    entity.set(Transform, { scale: 0.1 });
    expect(entity.get(Transform)).toEqual({ position: [1, 2, 3], scale: 0.1 });
  });

  it('compares a watched cursor after rounding to the Rust field type', () => {
    const world = createWorld();
    const Changed = createChanged();
    world.spawn(Position({ x: 0.1 }));
    world.query(Changed(Position));

    world.query(Position).each((position) => {
      position.x = 0.1;
    });

    expect(world.query(Changed(Position)).length).toBe(0);
  });

  it('uses the new table rows when one matching entity replaces another', () => {
    const world = createWorld();
    const first = world.spawn(Position, Velocity);
    const next = world.spawn(Position);
    const last = world.spawn(Position, Velocity);

    const members = () =>
      new Set(
        world
          .query(Position, Velocity)
          .tables()
          .flatMap(({ archetype }) => archetype.entities)
      );
    expect(members()).toEqual(new Set([first, last]));
    first.remove(Velocity);
    next.add(Velocity);
    expect(members()).toEqual(new Set([next, last]));

    for (const { table } of world.query(Position, Velocity).tables()) {
      const [position] = table.columns;
      for (let row = 0; row < table.count; row++) position.x[row] = 12;
    }
    expect(first.get(Position)!.x).toBe(0);
    expect(next.get(Position)!.x).toBe(12);
    expect(last.get(Position)!.x).toBe(12);
    world.destroy();
  });

  it('runs a query with a filter and a world trait', () => {
    const world = createWorld();
    world.add(Clock({ delta: 0.5 }));
    const moving = world.spawn(Position({ x: 1, y: 1 }), Velocity({ x: 2, y: 4 }));
    const frozen = world.spawn(Position({ x: 1, y: 1 }), Velocity({ x: 2, y: 4 }), Frozen);

    integrate(world);
    integrate({ world });

    expect(moving.get(Position)).toEqual({ x: 3, y: 5 });
    expect(frozen.get(Position)).toEqual({ x: 1, y: 1 });
  });

  it('follows membership changes between runs', () => {
    const world = createWorld();
    world.add(Clock({ delta: 1 }));
    const entities = Array.from({ length: 3000 }, () =>
      world.spawn(Position, Velocity({ x: 1, y: 0 }))
    );

    integrate(world);
    entities[10].remove(Velocity);
    entities[2500].destroy();
    const late = world.spawn(Position, Velocity({ x: 5, y: 0 }));
    integrate(world);

    expect(entities[0].get(Position)!.x).toBe(2);
    expect(entities[10].get(Position)!.x).toBe(1);
    expect(entities[2999].get(Position)!.x).toBe(2);
    expect(late.get(Position)!.x).toBe(5);
  });

  it('writes a world trait back', () => {
    const world = createWorld();
    world.add(Clock);
    tick(world);
    tick(world);
    expect(world.get(Clock)!.ticks).toBe(2);
  });

  it('reads and writes tuple fields in place', () => {
    const world = createWorld();
    const entity = world.spawn(Transform({ position: [1, 2, 3], scale: 1.5 }));
    lift(world);
    expect(entity.get(Transform)).toEqual({ position: [1, 3, 3], scale: 3 });
  });

  it('stores bool fields as booleans', () => {
    const world = createWorld();
    const entity = world.spawn(Lamp({ lit: true }));
    expect(entity.get(Lamp)).toEqual({ lit: true, wired: true, fuses: [false, true], flips: 0 });

    entity.set(Lamp, { lit: false, fuses: [true, true] });
    expect(entity.get(Lamp)).toEqual({ lit: false, wired: true, fuses: [true, true], flips: 0 });
  });

  it('reports a bool written in a walk only when it changes', () => {
    const world = createWorld();
    const entity = world.spawn(Lamp);
    const Changed = createChanged();
    world.query(Changed(Lamp));

    world.query(Lamp).each((lamp) => {
      lamp.lit = false;
      lamp.fuses.write([false, true]);
    });
    expect(world.query(Changed(Lamp)).toArray()).toEqual([]);

    world.query(Lamp).each((lamp) => {
      lamp.lit = !lamp.lit;
    });
    expect(world.query(Changed(Lamp)).toArray()).toEqual([entity]);
    expect(entity.get(Lamp)!.lit).toBe(true);
  });

  it('reads and writes bool fields in Rust', () => {
    const world = createWorld();
    const lamp = world.spawn(Lamp);
    const unwired = world.spawn(Lamp({ wired: false }));

    toggle(world);

    expect(lamp.get(Lamp)).toMatchObject({ lit: true, flips: 1 });
    expect(unwired.get(Lamp)).toMatchObject({ lit: false, flips: 0 });
  });

  it('applies recorded commands after the systems return', () => {
    const world = createWorld();
    const weak = world.spawn(Health({ value: 10 }));
    const strong = world.spawn(Health({ value: 100 }));

    frame(damage, bury)(world);

    expect(world.has(weak)).toBe(false);
    expect(strong.get(Health)!.value).toBe(90);
  });

  it('fuses neighbouring Rust systems and yields to TS steps between them', () => {
    const world = createWorld();
    world.add(Clock({ delta: 1 }));
    const entity = world.spawn(Position, Velocity({ x: 1, y: 0 }));
    const seen: number[] = [];

    const step = frame(
      tick,
      integrate,
      script([Position], (position, current, index) => {
        expect(current).toBe(entity);
        expect(index).toBe(0);
        seen.push(position.x);
        position.x = 10;
      }),
      integrate
    );
    step({ world });

    expect(seen).toEqual([1]);
    expect(entity.get(Position)!.x).toBe(11);
    expect(world.get(Clock)!.ticks).toBe(1);
  });

  it('reports writes to Changed queries', () => {
    const world = createWorld();
    world.add(Clock({ delta: 1 }));
    const Changed = createChanged();
    const entity = world.spawn(Position, Velocity({ x: 1, y: 0 }));
    world.spawn(Position);
    world.query(Changed(Position));

    integrate(world);

    expect(world.query(Changed(Position)).toArray()).toEqual([entity]);
  });

  it('keeps number fields of TS traits in JS unless asked to move them', () => {
    const world = createWorld();
    const Plain = trait({ points: 0 });
    const before = memoryUsage().used;
    world.spawn(Plain({ points: 0.1 }));
    expect(memoryUsage().used).toBe(before);

    configure({ numbers: 'f64' });
    const Score = trait({ points: 0, label: 'none' });
    const entity = world.spawn(Score({ points: 0.1, label: 'first' }), Position);
    configure({ numbers: 'js' });

    expect(entity.get(Score)).toEqual({ points: 0.1, label: 'first' });
    const [{ table }] = world.query(Score, Position).tables();
    const [score, position] = table.columns;
    if (!(score.points instanceof Float64Array && position.x instanceof Float32Array)) {
      throw new Error('Expected numeric columns in Wasm memory.');
    }
    expect(score.points.buffer).toBe(position.x.buffer);
    expect(Array.isArray(score.label)).toBe(true);
  });

  it('publishes every write before it applies commands', () => {
    const world = createWorld();
    const Changed = createChanged();
    world.query(Changed(Health));
    const weak = world.spawn(Health({ value: 0 }));
    const strong = world.spawn(Health({ value: 100 }));

    // bury records the destroy first, and damage then writes the entity it is about to lose.
    frame(bury, damage)(world);

    expect(world.has(weak)).toBe(false);
    expect(world.query(Changed(Health)).toArray()).toEqual([strong]);
  });

  it('refuses to run on a world trait the world does not hold', () => {
    const world = createWorld();
    const other = world.spawn(Clock({ delta: 5, ticks: 7 }));

    expect(() => tick(world)).toThrow(/tick reads Clock from the world/);
    expect(other.get(Clock)).toEqual({ delta: 5, ticks: 7 });
  });

  it('stores entity fields as the handles TS holds', () => {
    const world = createWorld();
    let target = world.spawn();
    // Handles turn negative once a slot has been reused 128 times.
    while (target >= 0) {
      target.destroy();
      target = world.spawn();
    }
    const holder = world.spawn(Link({ target }));

    expect(holder.get(Link)!.target).toBe(target);
    expect(world.has(holder.get(Link)!.target)).toBe(true);
  });

  it('returns memory when a world is destroyed or reset', () => {
    const cycle = (reset: boolean) => {
      const world = createWorld();
      world.add(Clock({ delta: 1 }));
      world.spawn(Position, Velocity, Health, Transform);
      frame(integrate, damage, bury)(world);
      if (reset) {
        world.reset();
        world.add(Clock({ delta: 1 }));
        world.spawn(Position, Velocity);
        integrate(world);
      }
      world.destroy();
    };
    cycle(true);
    const settled = memoryUsage().used;
    for (let i = 0; i < 2000; i++) cycle(i % 2 === 0);

    expect(memoryUsage().used).toBe(settled);
  });

  it('reports where a Rust system panicked and stays usable', () => {
    const world = createWorld();
    world.add(Clock({ delta: 1, ticks: 3 }));
    world.spawn(Position);

    expect(() => explode(world)).toThrow(
      /explode panicked at world\/game\/systems\.rs:\d+:\d+ ticks must stay zero/
    );
    world.set(Clock, { ticks: 5000 });
    expect(() => overrun(world)).toThrow(/overrun panicked at world\/game\/systems\.rs:\d+:\d+/);
    // Each trap leaves the stack where it failed, so many of them would exhaust it if not reset.
    for (let i = 0; i < 5000; i++) expect(() => explode(world)).toThrow(/panicked/);

    world.set(Clock, { ticks: 0 });
    explode(world);
    tick(world);
    expect(world.get(Clock)!.ticks).toBe(1);
  });

  it('skips entities a change listener destroyed while writes are published', () => {
    const world = createWorld();
    const entities = Array.from({ length: 4 }, () => world.spawn(Health({ value: 100 })));
    world.onChange(Health, (entity) => {
      if (entity === entities[0]) entities[3].destroy();
    });

    damage(world);

    expect(world.has(entities[3])).toBe(false);
    expect(entities[1].get(Health)!.value).toBe(90);
  });

  it('publishes the writes of systems that ran before one panicked', () => {
    const world = createWorld();
    world.add(Clock({ ticks: 1 }));
    const Changed = createChanged();
    const entity = world.spawn(Health({ value: 100 }));
    world.query(Changed(Health));

    expect(() => frame(damage, explode)(world)).toThrow(/panicked/);

    expect(entity.get(Health)!.value).toBe(90);
    expect(world.query(Changed(Health)).toArray()).toEqual([entity]);
  });

  it('names fields in camel case and keeps a leading underscore', () => {
    const world = createWorld();
    expect(Object.keys(Counter.schema)).toEqual(['total', '_reserved', 'stepSize']);

    const entity = world.spawn(Counter({ total: 5n, stepSize: 3 }));
    count(world);

    expect(entity.get(Counter)).toEqual({ total: 8n, _reserved: 0, stepSize: 3 });
    entity.remove(Counter);
    expect(entity.has(Counter)).toBe(false);
  });

  it('runs a system without parameters and a system listed twice', () => {
    const world = createWorld();
    world.add(Clock);
    const weak = world.spawn(Health({ value: 0 }));
    let removed = 0;
    world.onRemove(Health, () => removed++);

    frame(noop, bury, tick, bury)(world);

    expect(world.has(weak)).toBe(false);
    expect(removed).toBe(1);
    expect(world.get(Clock)!.ticks).toBe(1);
  });

  it('starts fields at the defaults declared in Rust', () => {
    const world = createWorld();
    const entity = world.spawn(Engine({ heat: 2 }));

    expect(entity.get(Engine)).toEqual({
      speed: 60,
      quaternion: [0, 0, 0, 1],
      gear: -3,
      rpm: 1400n,
      heat: 2,
    });
  });

  it('records a command for every entity of a large query without dropping any', () => {
    const world = createWorld();
    const doomed = Array.from({ length: 5000 }, () => world.spawn(Health({ value: 0 })));
    const warn = console.warn;
    const warnings: unknown[] = [];
    console.warn = (...args) => warnings.push(args);

    bury(world);
    console.warn = warn;

    expect(doomed.filter((entity) => world.has(entity))).toEqual([]);
    expect(warnings).toEqual([]);
  });

  it('adds and removes traits through commands', () => {
    const world = createWorld();
    const near = world.spawn(Position({ x: 1, y: 0 }));
    const far = world.spawn(Position({ x: 50, y: 0 }));

    freeze(world);
    expect(near.has(Frozen)).toBe(false);
    expect(far.has(Frozen)).toBe(true);

    // The query that feeds freeze excludes frozen bodies, so a second run records nothing.
    freeze(world);
    thaw(world);
    expect(far.has(Frozen)).toBe(false);
  });

  it('inserts a trait with values from Rust, and sets them when it is already there', () => {
    const world = createWorld();
    const entity = world.spawn(Position({ x: 7, y: 0 }));

    arm(world);
    expect(entity.get(Engine)).toEqual({
      speed: 7,
      quaternion: [0, 0, 0, 1],
      gear: 4,
      rpm: 1400n,
      heat: 0,
    });
  });

  it('spawns entities with values from Rust', () => {
    const world = createWorld();
    const parent = world.spawn(Position({ x: 3, y: 9 }), Frozen);

    split(world);

    const children = world.query(Link).toArray();
    expect(children.length).toBe(1);
    expect(children[0].get(Position)).toEqual({ x: 4, y: 9 });
    expect(children[0].get(Velocity)).toEqual({ x: 0.5, y: 0 });
    expect(children[0].get(Link)).toEqual({ target: parent });
    // The second spawn was a lone tag.
    expect(world.query(Frozen).length).toBe(2);
  });

  it('reaches another entity by its handle', () => {
    const world = createWorld();
    const leader = world.spawn(Position({ x: 5, y: 6 }), Health({ value: 1 }), Frozen);
    const stranger = world.spawn(Position({ x: 50, y: 60 }), Health({ value: 1 }));
    const follower = world.spawn(Position, Leader({ entity: leader }));
    const lost = world.spawn(Position({ x: 1, y: 1 }), Leader({ entity: stranger }));

    follow(world);

    expect(follower.get(Position)).toEqual({ x: 5, y: 6 });
    expect(leader.get(Health)!.value).toBe(2);
    // The stranger is not frozen, so the lookup does not match it.
    expect(lost.get(Position)).toEqual({ x: 1, y: 1 });
    expect(stranger.get(Health)!.value).toBe(1);

    // A handle that outlived its entity finds nothing either.
    leader.destroy();
    world.spawn(Position({ x: 99, y: 99 }), Health, Frozen);
    follower.set(Position, { x: 0, y: 0 });
    follow(world);
    expect(follower.get(Position)).toEqual({ x: 0, y: 0 });
  });

  it('shares a scratch grid between systems, one per world', () => {
    const world = createWorld();
    const cluster = [0, 1, 2].map((i) => world.spawn(Position({ x: i, y: 0 }), Health));
    const far = world.spawn(Position({ x: 500, y: 500 }), Health);
    const other = createWorld();
    const alone = other.spawn(Position({ x: 0, y: 0 }), Health);

    frame(index, crowd)(world);
    frame(index, crowd)(other);
    frame(index, crowd)(world);

    // Two neighbors each in the cluster, none far away, and the second build of this world.
    expect(cluster.map((entity) => entity.get(Health)!.value)).toEqual([202, 202, 202]);
    expect(far.get(Health)!.value).toBe(2);
    // The other world built its own grid once.
    expect(alone.get(Health)!.value).toBe(1);
  });

  it('keeps the newer module when hot updates finish out of order', () => {
    const generated = path.resolve(import.meta.dirname, '../.world/gen');
    const file = fs.readdirSync(generated).find((name) => name.endsWith('.wasm'))!;
    const module = new WebAssembly.Module(fs.readFileSync(path.join(generated, file)));
    const { traits, systems, sequence, generation } = getModule();

    // An older build that finishes late is dropped without asking for a reload.
    expect(loadModule({ module, traits: {}, systems: {}, sequence: sequence - 1 })).toBe(true);
    expect(getModule().generation).toBe(generation);

    // A newer build swaps in.
    expect(loadModule({ module, traits, systems, sequence: sequence + 1 })).toBe(true);
    expect(getModule().generation).toBe(generation + 1);

    const world = createWorld();
    world.add(Clock);
    tick(world);
    expect(world.get(Clock)!.ticks).toBe(1);
  });

  it('takes a module that adds traits and systems and refuses one that changes them', () => {
    const generated = path.resolve(import.meta.dirname, '../.world/gen');
    const file = fs.readdirSync(generated).find((name) => name.endsWith('.wasm'))!;
    const module = new WebAssembly.Module(fs.readFileSync(path.join(generated, file)));
    const { traits, systems, sequence, generation } = getModule();
    const world = createWorld();
    world.add(Clock);
    tick(world);

    const added = {
      module,
      traits: { ...traits, 'app::game::traits::Fresh': 'aaaaaaaaaa' },
      systems: { ...systems, 'app::game::systems::fresh': 'bbbbbbbbbb' },
    };
    expect(loadModule({ ...added, sequence: sequence + 1 })).toBe(true);
    expect(getModule().generation).toBe(generation + 1);

    // The page has run tick and holds Clock, so a module without them cannot take over.
    const { 'app::game::systems::tick': _tick, ...withoutTick } = systems;
    expect(loadModule({ module, traits, systems: withoutTick, sequence: sequence + 2 })).toBe(false);
    const changedClock = { ...traits, 'app::game::traits::Clock': 'cccccccccc' };
    expect(loadModule({ module, traits: changedClock, systems, sequence: sequence + 2 })).toBe(false);
    expect(getModule().generation).toBe(generation + 1);

    // The world carried on through all of it.
    tick(world);
    expect(world.get(Clock)!.ticks).toBe(2);
  });

  it('returns the same traits and systems when a generated module is evaluated again', async () => {
    const specifier = '../.world/gen/game/systems.rs.js?again';
    const again = await import(/* @vite-ignore */ specifier);
    expect(again.tick).toBe(tick);

    const traitsSpecifier = '../.world/gen/game/traits.rs.js?again';
    const traits = await import(/* @vite-ignore */ traitsSpecifier);
    expect(traits.Clock).toBe(Clock);
  });

  it('rejects a generated module left over from another build', () => {
    expect(() =>
      defineTrait('app::game::traits::Clock', [['delta', 'f32', 0]], '0000000000')
    ).toThrow(/different builds/);
    expect(() =>
      defineSystem({ name: 'app::game::systems::gone', signature: '0000000000', params: [] })
    ).toThrow(/different builds/);
  });

  it('lets a frame hand over to a newer version of itself', () => {
    const world = createWorld();
    world.add(Clock);
    const calls: string[] = [];
    const first = frame(tick, () => calls.push('first'));
    const holder = frame(first);

    const second = frame(tick, tick, () => calls.push('second'));
    first.adopt(second);
    const third = frame(() => calls.push('third'));
    second.adopt(third);
    holder(world);
    first(world);

    // Each version follows the chain to the newest list.
    expect(calls).toEqual(['third', 'third']);
    expect(world.get(Clock)!.ticks).toBe(0);
  });
});
