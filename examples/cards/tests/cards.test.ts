import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  cardActions,
  createWorld,
  dragActions,
  Dragging,
  handActions,
  HeldBy,
  OrderedCards,
  Pointer,
  runSchedule,
  Viewport,
} from '../src';
import { Position, Rotation, Scale, Velocity } from '../src/cards/traits';
import { ReducedMotion } from '../src/input/traits';
import { Time } from '../src/time/traits';

await test('quick drops commit in gesture order and only one card owns the pointer', (t) => {
  const world = createWorld();
  t.after(() => world.destroy());
  world.set(Viewport, { width: 1000, height: 720 });
  const cards = handActions(world).initialize().get(OrderedCards)!;
  runSchedule(world, 0);
  const [first, second, ...rest] = Array.from(cards);
  const drag = dragActions(world);
  const origin = first.get(Position)!;
  assert.ok(drag.start(first, origin, origin));
  assert.equal(drag.start(second, { x: 0, y: 0 }, second.get(Position)!), false);
  drag.end(second);
  assert.equal(world.queryFirst(Dragging), first);

  world.set(Pointer, { x: 990, y: 300 });
  cardActions(world).endDrag(first);
  assert.ok(drag.start(second, second.get(Position)!, second.get(Position)!));
  drag.end(second, { x: 990, y: 300 });
  world.set(Pointer, { x: 0, y: 0 });
  runSchedule(world, 16);

  assert.deepEqual(Array.from(cards), [...rest, first, second]);
  assert.equal(world.queryFirst(Dragging), undefined);
});

await test('a loose card follows its grab offset and cancellation ignores later pointer movement', (t) => {
  const world = createWorld();
  t.after(() => world.destroy());
  const card = cardActions(world).spawn({ name: 'Loose card', cost: 1, description: '' });
  const drag = dragActions(world);
  drag.start(card, { x: 120, y: 80 }, { x: 100, y: 100 });
  drag.move(card, { x: 220, y: 180 });
  runSchedule(world, 0);
  assert.deepEqual(card.get(Position), { x: 200, y: 200, z: 50 });

  drag.move(card, { x: 400, y: 400 });
  drag.cancel(card);
  runSchedule(world, 16);
  assert.deepEqual(card.get(Position), { x: 200, y: 200, z: 0 });

  drag.start(card, { x: 210, y: 190 }, { x: 200, y: 200 });
  drag.end(card, { x: 310, y: 290 });
  world.set(Pointer, { x: 0, y: 0 });
  runSchedule(world, 32);
  assert.deepEqual(card.get(Position), { x: 300, y: 300, z: 0 });
});

await test('moving a card between hands transfers order and lifetime to its new owner', (t) => {
  const world = createWorld();
  t.after(() => world.destroy());
  const first = handActions(world).initialize();
  const second = handActions(world).initialize([]);
  const original = first.get(OrderedCards)!;
  const card = original.at(0)!;
  const sibling = original.at(1)!;

  second.get(OrderedCards)!.add(card);
  assert.equal(original.has(card), false);
  assert.equal(original.at(0), sibling);
  assert.deepEqual(Array.from(second.get(OrderedCards)!), [card]);
  assert.equal(card.targetFor(HeldBy), second);
  first.destroy();
  assert.ok(card.isAlive());
  assert.equal(sibling.isAlive(), false);
  second.destroy();
  assert.equal(card.isAlive(), false);
});

await test('dropping a card over a fan slot uses the same position as the hand layout', (t) => {
  const world = createWorld();
  t.after(() => world.destroy());
  world.set(Viewport, { width: 390, height: 760 });
  world.add(ReducedMotion);
  const hand = handActions(world).initialize([
    { name: 'Left', cost: 1, description: '' },
    { name: 'Middle', cost: 2, description: '' },
    { name: 'Right', cost: 3, description: '' },
  ]);
  const cards = hand.get(OrderedCards)!;
  runSchedule(world, 0);
  const [left, middle, right] = Array.from(cards);
  const origin = left.get(Position)!;
  const target = middle.get(Position)!;
  assert.ok(origin.x < target.x && target.x < right.get(Position)!.x);

  const drag = dragActions(world);
  drag.start(left, origin, origin);
  drag.end(left, target);
  runSchedule(world, 16);
  assert.deepEqual(Array.from(cards), [middle, left, right]);
  assert.deepEqual(left.get(Position), target);
});

await test('card motion leaves other draggable entities free to use the same transform traits', (t) => {
  const world = createWorld();
  t.after(() => world.destroy());
  const position = { x: 7, y: 9, z: 11 };
  const velocity = { x: 100, y: 20 };
  const rotation = { x: 2, y: 3, z: 4 };
  const scale = { x: 2, y: 3, z: 4 };
  const sprite = world.spawn(
    Position(position),
    Velocity(velocity),
    Rotation(rotation),
    Scale(scale)
  );
  const loose = cardActions(world).spawn({ name: 'Loose card', cost: 1, description: '' });
  loose.set(Velocity, velocity);

  const drag = dragActions(world);
  drag.start(sprite, position, position);
  drag.end(sprite, { x: 500, y: 400 });
  world.set(Time, { current: 0 });
  runSchedule(world, 40);

  assert.deepEqual(sprite.get(Position), position);
  assert.deepEqual(sprite.get(Velocity), velocity);
  assert.deepEqual(sprite.get(Rotation), rotation);
  assert.deepEqual(sprite.get(Scale), scale);
  assert.ok(loose.get(Velocity)!.x < velocity.x);
});
