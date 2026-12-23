import { ordered, relation, trait, type Entity } from 'koota';

export const Card = trait({ name: '', cost: 0, description: '' });
export const Position = trait({ x: 0, y: 0, z: 0 });
export const Rotation = trait({ x: 0, y: 0, z: 0 });
export const Scale = trait({ x: 1, y: 1, z: 1 });
export const Velocity = trait({ x: 0, y: 0 });
export const Dragging = trait({ offsetX: 0, offsetY: 0 });

export const Hand = trait({ spread: 60, radius: 790 });
export const HeldBy = relation({ exclusive: true, autoDestroy: 'orphan' });
export const OrderedCards = ordered(HeldBy);

/** What the front end shows of a card, in place of its element. */
export const CardView = trait(() => ({ cost: 0, isDragging: false, x: 0, y: 0 }));
/** What the front end shows of a hand, which is the order of its cards. */
export const HandView = trait(() => ({ cards: [] as readonly Entity[] }));
