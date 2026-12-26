import type { DefinitionMeta } from '../meta';
import type { ViewBinding } from '../view/types';
import type { World } from '../world/types';

/** A unit of work the app calls with a world and any additional arguments. */
export type System<A extends unknown[] = [], R = void> = {
  readonly meta?: DefinitionMeta;
  (world: World, ...args: A): R;
};

declare const $systemScope: unique symbol;

/** A stable identity that cached views can keep without retaining the system's callback. */
export type SystemScope = {
  readonly [$systemScope]: true;
  readonly id: number;
  /**
   * Replaceable systems track their compiled walks, and their bindings of lists that belong to
   * one place in the code, without keeping their worlds alive.
   */
  readonly walks?: { add(binding: ViewBinding): void };
};

/** Hears of each run of a system on a world, for tools such as the devtools. Koota has none itself. */
export type SystemWatcher = {
  start(system: System<any[], any>): void;
  end(): void;
};
