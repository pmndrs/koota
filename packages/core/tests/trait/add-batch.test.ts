import { afterEach, expect, it, vi } from 'vitest';
import { createWorld, Not, relation, trait } from '../../src';

const Position = trait({ x: 0 });
const Velocity = trait({ dx: 0 });

const world = createWorld();
afterEach(() => world.reset());

it('shows every trait to its hooks, in argument order', () => {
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
  world.onAdd(Velocity, () => observe('add velocity'));

  entity.add(Position({ x: 2 }), Velocity({ dx: 3 }));

  expect(events).toEqual(['enter', 'add position', 'add velocity']);
});

it('skips queries that only part of the add would match', () => {
  const transient = vi.fn();
  world.onEnter([Position, Not(Velocity)], transient);
  world.onExit([Position, Not(Velocity)], transient);

  world.spawn().add(Position, Velocity);
  world.spawn(Position, Velocity);

  expect(transient).not.toHaveBeenCalled();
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
