import { relation, trait } from 'koota';

export const Position = trait({ x: 0, y: 0 });
export const Velocity = trait({ x: 0, y: 0 });
export const Health = trait({ value: 0 });

// A unit holds one role and one armor, which makes 12 sets of traits.
export const Rifle = trait({ ammo: 30 });
export const Medic = trait({ supplies: 5 });
export const Scout = trait({ range: 8 });
export const Engineer = trait({ parts: 3 });
export const roles = [Rifle, Medic, Scout, Engineer] as const;

export const Light = trait({ rating: 1 });
export const Medium = trait({ rating: 2 });
export const Heavy = trait({ rating: 3 });
export const armors = [Light, Medium, Heavy] as const;

// What a squad holds
export const Rally = trait({ x: 0, y: 0 });
export const Supply = trait({ value: 0 });

/** The squad of a unit as a relation. */
export const MemberOf = relation({ exclusive: true });
/** The squad of a unit as a plain field, which sits in the table beside the other traits. */
export const Squad = trait({ entity: 0 });
