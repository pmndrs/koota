import { relation, trait } from 'koota';

export const Price = trait({ value: 0 });
export const Stack = trait({ count: 1 });
export const Weight = trait({ value: 0 });
export const Durability = trait({ value: 0 });

// An item holds one category and one quality, which makes 12 sets of traits.
export const Weapon = trait({ damage: 4 });
export const Food = trait({ calories: 90 });
export const Potion = trait({ potency: 2 });
export const Tool = trait({ speed: 3 });
export const categories = [Weapon, Food, Potion, Tool] as const;

export const Common = trait({ bonus: 1 });
export const Rare = trait({ bonus: 2 });
export const Epic = trait({ bonus: 3 });
export const qualities = [Common, Rare, Epic] as const;

export const Owner = trait({ index: 0 });

/** The owner of an item as a relation. Items are destroyed with their owner. */
export const OwnedBy = relation({ exclusive: true, autoDestroy: 'orphan' });
/** The owner of an item as a plain field, which sits in the table beside the other traits. */
export const Owned = trait({ owner: 0 });
