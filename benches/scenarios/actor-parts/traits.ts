import { relation, trait } from 'koota';

// What an actor holds
export const Place = trait({ x: 0, y: 0, scale: 1 });
export const Velocity = trait({ x: 0, y: 0 });
export const Bounds = trait({ x: 0, y: 0 });

// What a part holds
export const Local = trait({ x: 0, y: 0 });
export const World = trait({ x: 0, y: 0 });

// A part holds one shape and one material, which makes 12 sets of traits.
export const Head = trait({ size: 1 });
export const Body = trait({ width: 2 });
export const Arm = trait({ reach: 3 });
export const Leg = trait({ length: 4 });
export const shapes = [Head, Body, Arm, Leg] as const;

export const Cloth = trait({ shine: 1 });
export const Leather = trait({ shine: 2 });
export const Metal = trait({ shine: 3 });
export const materials = [Cloth, Leather, Metal] as const;

/** The actor of a part as a relation. */
export const PartOf = relation({ exclusive: true });
/** The actor of a part as a plain field, which sits in the table beside the other traits. */
export const Part = trait({ actor: 0 });
