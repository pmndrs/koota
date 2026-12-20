import { ordered, relation, trait } from 'koota';

export const Hand = trait({
  fanSpreadDeg: 60,
  fanRadius: 790, // CSS pixels
});

// Destroying a hand also destroys the cards it holds.
export const HeldBy = relation({ exclusive: true, autoDestroy: 'orphan' });
export const OrderedCards = ordered(HeldBy);
