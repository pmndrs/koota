import type { WorldContext } from './world/types';

/** A valid definition that needs a fresh world. Ordinary application errors remain recoverable. */
export class IncompatibleEdit extends Error {}

const refs = new WeakMap<WorldContext, WeakRef<WorldContext>>();

/** Active definitions can find a world across resets without keeping it alive. */
export function worldRef(ctx: WorldContext) {
  const existing = refs.get(ctx);
  if (existing) return existing;
  const ref = new WeakRef(ctx);
  refs.set(ctx, ref);
  return ref;
}
