import {
  createQuery,
  Index,
  Self,
  type InstancesFromParameters,
  type QueryParameter,
  type World,
} from '@koota/core';
import { isSystem, resolveWorld, runSystems, type System } from './systems.ts';

/** One step of a frame: a Rust system or a TS function given the same context. */
export type Step<C extends World | { world: World } = World | { world: World }> = (ctx: C) => void;

/** A frame is a step itself, and can hand over to a newer version of itself during development. */
export type Frame<C extends World | { world: World } = World | { world: World }> = Step<C> & {
  /**
   * Runs the steps of `next` from now on. Call it from a hot update of the module that builds the
   * frame, so everything that already holds this frame picks up the new list without a reload.
   */
  adopt(next: Step<C>): void;
};

const $steps = Symbol('koota.frame');

type Groups<C extends World | { world: World }> = (Step<C> | System[])[];

type FrameState<C extends World | { world: World }> = {
  groups: Groups<C>;
  /** The frame that replaced this one, if any. */
  successor: FrameState<C> | undefined;
};

function group<C extends World | { world: World }>(steps: Step<C>[]): Groups<C> {
  const groups: Groups<C> = [];
  for (const step of steps) {
    const last = groups[groups.length - 1];
    if (!isSystem(step)) groups.push(step);
    else if (Array.isArray(last)) last.push(step);
    else groups.push([step]);
  }
  return groups;
}

/**
 * Builds a frame from an ordered list of steps in both languages. Neighbouring Rust systems fuse
 * into one call into the module, so each TS step is where Wasm yields.
 */
export function frame<C extends World | { world: World }>(...steps: Step<C>[]): Frame<C> {
  const state: FrameState<C> = { groups: group(steps), successor: undefined };
  const run = ((ctx: C) => {
    // Each hot update adopts one version further, so follow the chain to the newest.
    let current = state;
    while (current.successor !== undefined) current = current.successor;
    for (const entry of current.groups) {
      if (Array.isArray(entry)) runSystems(resolveWorld(ctx), entry);
      else entry(ctx);
    }
  }) as Frame<C> & { [$steps]: FrameState<C> };
  run[$steps] = state;
  run.adopt = (next) => {
    const adopted = (next as Partial<typeof run>)[$steps];
    state.successor = adopted ?? { groups: [next], successor: undefined };
  };
  return run;
}

/**
 * A step that does nothing. Between two Rust systems it ends the call into Wasm, so the commands
 * recorded so far apply before the next system runs.
 */
export const flush: Step = () => {};

/** A TS step that visits every entity matching the parameters. Records read and write Wasm memory. */
export function script<T extends QueryParameter[]>(
  parameters: [...T],
  callback: (...args: InstancesFromParameters<[...T, typeof Self, typeof Index]>) => void
): Step {
  const query = createQuery(...parameters, Self, Index);
  return (ctx) => {
    resolveWorld(ctx).query(query).each(callback);
  };
}
