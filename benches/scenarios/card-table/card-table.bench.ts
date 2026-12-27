/**
 * A busy simulation should leave room for a front end. Polling pays for extra walks,
 * while a reactive view pays to mount cards and hear about changes.
 *
 * Dimensions: heavy and hot data, uniform and dynamic traits, one parent in order, every
 * projection.
 * Axes tested: projection, from headless to polled and to reactive, with subscriptions that come
 * and go.
 *
 * This is the cards example with a table full of hands. Hands hold 8 cards each in order. A frame
 * picks up 1 card in 64 and moves it to another slot of its hand, changes the cost of another 1
 * in 64, discards 1 in 128 and draws as many, then moves every card toward its slot.
 *
 * The simulation is the same in every row, so the difference to the headless row is the cost of a
 * front end. Both front ends copy the position of every card with a walk, as the examples do. The
 * polled one also walks the cards and hands each frame to copy the rest. The reactive one mounts
 * a card when it enters a query and subscribes to it the way the framework hooks do, so it only
 * hears of the cards that changed.
 *
 * No framework runs here. A view is an object on the card, so this is the part Koota pays for.
 */
import { assert, bench, group } from '@pmndrs/labs';
import { createWorld, Index, Not, R, system, type Entity, type World } from 'koota';
import { COUNT } from '../../size';
import { warmTraits } from '../../warm-traits';
import { warmWalks } from '../../warm-walks';
import {
  Card,
  CardView,
  Dragging,
  Hand,
  HandView,
  HeldBy,
  OrderedCards,
  Position,
  Rotation,
  Scale,
  Velocity,
} from './traits';

type FrontEnd = 'headless' | 'polled' | 'reactive';

type State = ReturnType<typeof createTable>;

function draw(world: World, state: { drawn: number }, hand: Entity) {
  const card = world.spawn(
    Card({ name: 'card', cost: state.drawn % 10, description: 'A card' }),
    Position({ x: 0, y: 100, z: 0 }),
    Rotation,
    Scale,
    Velocity
  );
  state.drawn++;
  hand.get(OrderedCards)!.add(card);
}

/** Every kind of change takes other hands, spread over the table. */
function handAt({ hands, frames }: State, i: number, offset: number) {
  return hands[(frames * 5 + i * 7 + offset) & (hands.length - 1)];
}

const drag = system((world, state: State) => {
  const { frames } = state;
  for (const card of state.held) if (world.has(card)) card.remove(Dragging);
  state.held = [];
  for (let i = 0; i < COUNT / 64; i++) {
    const cards = handAt(state, i, 0).get(OrderedCards)!;
    const card = cards.at(frames & 7)!;
    card.add(Dragging({ offsetX: 4, offsetY: 2 }));
    cards.moveTo(card, (frames + 3) & 7);
    state.held.push(card);
  }
});

const play = system((world, state: State) => {
  const { frames } = state;
  for (let i = 0; i < COUNT / 64; i++) {
    const card = handAt(state, i, 1)
      .get(OrderedCards)!
      .at(frames & 7)!;
    card.set(Card, { cost: (card.get(Card)!.cost + 1) % 10 });
  }
  for (let i = 0; i < COUNT / 128; i++) {
    const hand = handAt(state, i, 2);
    hand
      .get(OrderedCards)!
      .at(frames & 7)!
      .destroy();
    draw(world, state, hand);
  }
});

const layout = system((world) => {
  world.query(R(Hand, OrderedCards)).each(({ spread, radius }, cards) => {
    cards.select(Position, Rotation, Velocity, Index).each((position, rotation, velocity, index) => {
      const angle = ((index - 3.5) / 8) * spread * (Math.PI / 180);
      velocity.x = velocity.x * 0.5 + (angle * radius - position.x) * 0.125;
      velocity.y = velocity.y * 0.5 + (angle * angle * radius * 0.5 - position.y) * 0.125;
      position.x += velocity.x;
      position.y += velocity.y;
      rotation.z = angle;
    });
  });
});

const syncPositions = system((world) => {
  world.query(CardView, R(Position)).each((view, position) => {
    view.x = position.x;
    view.y = position.y;
  });
});

const poll = system((world) => {
  for (const card of world.query(Card, Not(CardView)).toArray()) card.add(CardView);
  world.query(CardView, R(Card)).each((view, card) => {
    view.cost = card.cost;
    view.isDragging = false;
  });
  world.query(CardView, Dragging).each((view) => {
    view.isDragging = true;
  });
  world.query(HandView, R(OrderedCards)).each((view, cards) => {
    view.cards = cards.toArray();
  });
});

const frame = system((world, state: State) => {
  drag(world, state);
  play(world, state);
  layout(world);
  if (state.frontEnd === 'polled') poll(world);
  if (state.frontEnd !== 'headless') syncPositions(world);
  state.frames = (state.frames + 1) & 0xffff;
});

function createTable(frontEnd: FrontEnd) {
  const world = createWorld();
  const mounted = new Map<Entity, (() => void)[]>();
  const state = {
    world,
    frontEnd,
    hands: [] as Entity[],
    held: [] as Entity[],
    drawn: 0,
    frames: 0,
  };

  /** Follows one card as useTrait(card, Card) and useHas(card, Dragging) do. */
  const mountCard = (card: Entity) => {
    const view = { cost: card.get(Card)!.cost, isDragging: card.has(Dragging), x: 0, y: 0 };
    card.add(CardView(view));
    const refreshCard = world.whenSettled(() => {
      if (world.has(card)) view.cost = card.get(Card)!.cost;
    });
    const refreshDragging = world.whenSettled(() => {
      view.isDragging = world.has(card) && card.has(Dragging);
    });
    mounted.set(card, [
      card.onChange(Card, refreshCard),
      card.onRemove(Card, refreshCard),
      card.onAdd(Dragging, refreshDragging),
      card.onRemove(Dragging, refreshDragging),
    ]);
  };
  if (frontEnd === 'reactive') {
    world.onEnter([Card], mountCard);
    world.onExit([Card], (card) => {
      for (const stop of mounted.get(card)!) stop();
      mounted.delete(card);
    });
  }

  for (let n = 0; n < COUNT / 8; n++) {
    const hand = world.spawn(Hand, OrderedCards);
    for (let i = 0; i < 8; i++) draw(world, state, hand);
    state.hands.push(hand);
    if (frontEnd === 'headless') continue;
    const view = { cards: hand.get(OrderedCards)!.toArray() as readonly Entity[] };
    hand.add(HandView(view));
    if (frontEnd === 'reactive') {
      const refresh = world.whenSettled(() => {
        if (world.has(hand)) view.cards = hand.get(OrderedCards)!.toArray();
      });
      hand.onChange(OrderedCards, refresh);
    }
  }
  return state;
}

function checksum({ hands }: State) {
  let sum = 0;
  for (const hand of hands) {
    hand.get(OrderedCards)!.forEach((card, i) => {
      const position = card.get(Position)!;
      sum += position.x * (i + 1) + position.y + card.get(Card)!.cost * 3;
    });
  }
  return sum;
}

/** Everything on screen must match the world. */
function check({ world, frontEnd, hands }: State) {
  assert.equal(world.query(Card, HeldBy('*')).length, COUNT);
  assert.equal(world.query(CardView).length, frontEnd === 'headless' ? 0 : COUNT);
  if (frontEnd === 'headless') return COUNT;
  for (const hand of hands) {
    assert.equal(hand.get(HandView)!.cards, hand.get(OrderedCards)!.toArray());
  }
  for (const card of world.query(Card)) {
    const { x, y } = card.get(Position)!;
    const { cost } = card.get(Card)!;
    assert.equal({ ...card.get(CardView)! }, { cost, isDragging: card.has(Dragging), x, y });
  }
  return COUNT;
}

group(`card table ${COUNT} @card-table @projection @relation`, () => {
  for (const frontEnd of ['headless', 'polled', 'reactive'] as const) {
    bench(frontEnd, { baseline: frontEnd === 'headless' }, function* () {
      warmWalks();
      warmTraits();
      const state = createTable(frontEnd);
      const { world } = state;
      for (let i = 0; i < 96; i++) frame(world, state);
      assert.equal(checksum(state), COUNT === 512 ? 251387.75746124974 : 8043304.785024428);
      yield { step: () => frame(world, state), snapshot: () => check(state) };
      world.destroy();
    });
  }
});
