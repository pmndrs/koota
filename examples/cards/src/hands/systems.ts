import { Not, R, system, type Entity, type World } from 'koota';
import { spring2 } from 'math/time';
import { Card, Position, Rotation, Velocity } from '../cards/traits';
import { Dragging, DragSamples, ReducedMotion, Viewport } from '../input/traits';
import { Time } from '../time/traits';
import { fanSlots, nearestSlot, type FanSlot } from './fan';
import { Hand, HeldBy, OrderedCards } from './traits';

export const updateCardOrder = system((world) => {
  const viewport = world.get(Viewport)!;
  const heldCards = world.query(Card, HeldBy('*'));
  for (const { entity, x, pickup } of world.get(DragSamples)!.current) {
    if (pickup || !heldCards.has(entity)) continue;
    const owner = entity.targetFor(HeldBy)!;
    const hand = owner.get(Hand);
    const cards = owner.get(OrderedCards);
    if (!hand || !cards) continue;
    cards.moveTo(entity, nearestSlot(fanSlots(hand, cards.length, viewport), x));
  }
});

export const updateHandLayout = system((world) => {
  const viewport = world.get(Viewport)!;
  const { delta } = world.get(Time)!;
  const reducedMotion = world.has(ReducedMotion);

  world.query(R(Hand, OrderedCards)).each((hand, cards) => {
    const slots = fanSlots(hand, cards.length, viewport);
    cards.forEach((card, index) => placeCard(world, card, slots[index], delta, reducedMotion));
  });
});

function placeCard(world: World, card: Entity, slot: FanSlot, delta: number, reducedMotion: boolean) {
  const dragging = world.has(card, Dragging);
  card.set(Rotation, { z: dragging ? 0 : slot.rotation });
  if (dragging) return;

  const position = card.get(Position)!;
  if (reducedMotion || (position.x === 0 && position.y === 0)) {
    card.set(Position, { x: slot.x, y: slot.y });
    card.set(Velocity, { x: 0, y: 0 });
    return;
  }

  // Carry the release velocity into the spring as the card settles into its slot.
  const velocity = card.get(Velocity)!;
  const spring = spring2.update(
    { value: [position.x, position.y], velocity: [velocity.x, velocity.y] },
    [slot.x, slot.y],
    0.14,
    0.75,
    delta
  );
  card.set(Position, { x: spring.value[0], y: spring.value[1] });
  card.set(Velocity, { x: spring.velocity[0], y: spring.velocity[1] });
}

export const dampUnheldCards = system((world) => {
  const retention = Math.pow(0.0001, world.get(Time)!.delta);
  world
    .query(Card, Velocity, Not(Dragging, HeldBy('*')))
    .select(Velocity)
    .each((velocity) => {
      velocity.x *= retention;
      velocity.y *= retention;
    });
});
