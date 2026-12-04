import { afterEach, expect, it, vi } from 'vitest';
import { createAdded, createWorld, Not, relation, trait, type Entity } from '../../src';

const Position = trait({ x: 0 });
const Velocity = trait({ dx: 0 });

const world = createWorld();
afterEach(() => world.reset());

it.each(['immediate', 'deferred'])(
  '%s add shows every trait to its hooks, in argument order',
  (mode) => {
    const entity = world.spawn();
    const moving = world.query(Position, Velocity);
    const events: string[] = [];
    const observe = (event: string) => {
      expect(moving.first).toBe(entity);
      expect(entity.get(Position)?.x).toBe(2);
      expect(entity.get(Velocity)?.dx).toBe(3);
      events.push(event);
    };
    world.onEnter([Position], () => observe('enter'));
    world.onAdd(Position, () => observe('add position'));
    world.onChange(Position, () => observe('change position'));
    world.onAdd(Velocity, () => observe('add velocity'));
    const add = () => entity.add(Position({ x: 2 }), Velocity({ dx: 3 }));

    if (mode === 'deferred') {
      world.defer(() => {
        add();
        expect(events).toEqual([]);
      });
    } else add();

    expect(events).toEqual(['enter', 'add position', 'change position', 'add velocity']);
  }
);

it('skips queries that only part of the add would match', () => {
  const entity = world.spawn();
  const transient = vi.fn();
  world.onEnter([Position, Not(Velocity)], transient);
  world.onExit([Position, Not(Velocity)], transient);

  entity.add(Position, Velocity);

  expect(transient).not.toHaveBeenCalled();
});

it('spawns with several traits as one change', () => {
  const transient = vi.fn();
  world.onEnter([Position, Not(Velocity)], transient);
  const seen = vi.fn((entity) => entity.get(Velocity)?.dx);
  world.onAdd(Position, seen);

  world.spawn(Position, Velocity({ dx: 3 }));

  expect(transient).not.toHaveBeenCalled();
  expect(seen).toHaveReturnedWith(3);
});

it('keeps a spawn made inside a hook apart from the add that called it', () => {
  const Health = trait({ hp: 1 });
  const Shield = trait({ hp: 1 });
  const added: [string, Entity][] = [];
  let pet!: Entity;
  world.onAdd(Position, (entity) => {
    added.push(['position', entity]);
    pet = world.spawn(Health, Shield);
  });
  world.onAdd(Velocity, (entity) => added.push(['velocity', entity]));
  world.onAdd(Health, (entity) => added.push(['health', entity]));

  const owner = world.spawn(Position, Velocity);

  expect(added).toEqual([
    ['position', owner],
    ['health', pet],
    ['velocity', owner],
  ]);
});

it('reports the add once to a tracking query', () => {
  const Added = createAdded();
  const entity = world.spawn();
  const entered = vi.fn();
  world.onEnter([Added(Position), Velocity], entered);

  entity.add(Position, Velocity);

  expect(entered).toHaveBeenCalledTimes(1);
});

it('shows the traits added after a relation pair to the hook of that pair', () => {
  const ChildOf = relation();
  const parent = world.spawn();
  const child = world.spawn();
  const children = world.query(Position, ChildOf(parent));
  const seen: unknown[] = [];
  world.onAdd(ChildOf, (entity, target) => seen.push([entity, target, children.first]));

  child.add(ChildOf(parent), Position);

  expect(seen).toEqual([[child, parent, child]]);
});
