import { trait } from 'koota';

// Shared data traits spanning scalar SoA, strided tuple, and AoS object layouts.
export const Position = trait({ x: 0, y: 0 });
export const Velocity = trait({ x: 0.5, y: 0.25 });
export const Transform = trait({ pos: [0, 0, 0] as const, scale: 1 });
export const Mesh = trait(() => ({ px: 0, py: 0, visible: true }));

// Permanent disjoint entity traits (5 roles x 4 behaviors = 20 steady dungeon archetypes).
export const Health = trait({ value: 100 });
export const Damage = trait({ amount: 10 });
export const Armor = trait({ rating: 5 });
export const Mana = trait({ level: 50 });
export const Loot = trait({ gold: 1 });

export const Patrol = trait({ range: 4 });
export const Guard = trait({ radius: 2 });
export const Hazard = trait({ dps: 5 });
export const Prop = trait({ weight: 1 });

export const roles = [Health, Damage, Armor, Mana, Loot] as const;
export const behaviors = [Patrol, Guard, Hazard, Prop] as const;

// Short-lived spark spawned and destroyed each frame outside the main queries.
export const Spark = trait({ ttl: 1 });

/** The outline of a few entities, which moves on every frame. */
export const Highlighted = trait();

export const CastsShadow = trait();
export const Flammable = trait();
export const BlocksLight = trait();
export const Climbable = trait();
export const levelFlags = [CastsShadow, Flammable, BlocksLight, Climbable] as const;
