import { createActions } from 'koota';
import { cardActions } from '../cards/actions';
import { openingHand } from './config';
import { Hand, OrderedCards } from './traits';

export const handActions = createActions((world) => ({
  initialize: (contents = openingHand) => {
    const hand = world.spawn(Hand, OrderedCards);
    const cards = hand.get(OrderedCards)!;
    const { spawn } = cardActions(world);
    for (const data of contents) cards.add(spawn(data));
    return hand;
  },
}));
