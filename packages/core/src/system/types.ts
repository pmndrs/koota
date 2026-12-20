import type { World } from '../world/types';

/** A unit of work the app calls with a world and any additional arguments. */
export type System<A extends unknown[] = [], R = void> = (world: World, ...args: A) => R;

declare const $systemScope: unique symbol;

/** A stable identity that cached views can keep without retaining the system's callback. */
export type SystemScope = { readonly [$systemScope]: true; readonly id: number };
