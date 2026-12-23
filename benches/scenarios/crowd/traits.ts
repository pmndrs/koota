import { trait } from 'koota';

// What an agent holds for life
export const Position = trait({ x: 0, y: 0 });
export const Velocity = trait({ x: 0, y: 0 });
export const Fatigue = trait({ value: 0 });
export const Awareness = trait({ level: 0 });
export const Health = trait({ value: 100 });
export const Stamina = trait({ value: 1 });

export const IsIdle = trait();
export const IsAlert = trait();
export const IsFleeing = trait();
export const states = [IsIdle, IsAlert, IsFleeing] as const;

export const IsSelected = trait();
export const IsGrounded = trait();
export const IsVisible = trait();
// Status effects come and go on their own and no walk is picked by one.
export const effects = [trait(), trait(), trait(), trait()] as const;

/** Every tag that changes during play, which the controls pin to one storage. */
export const flags = [...states, IsSelected, IsGrounded, IsVisible, ...effects] as const;
