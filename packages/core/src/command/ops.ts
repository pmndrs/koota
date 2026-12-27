/** The single changes an app makes most, each logged as a number. See world/settle. */
export const ATTACH_TRAIT = 1;
export const ADD_ONE = 2;
export const DETACH_TRAIT = 3;
export const REMOVE_ONE = 4;
export const ADD_PAIR = 5;
export const REMOVE_PAIR = 6;
export const SPAWN_ONE = 7;
export const SPAWN_MANY = 8;
export const DESTROY_ENTITY = 9;
export type CommandOp = 1 | 2 | 3 | 4 | 5 | 6 | 7 | 8 | 9;
