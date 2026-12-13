export const $internal = Symbol.for('koota.internal');

/**
 * Set on a parameter that is the same object wherever it is written: a query, a modifier shared
 * by its inputs, a wildcard pair, a pair whose target terms are all stable. Whoever makes the
 * object knows and sets it, so a reader needs to know nothing about the kind it holds.
 */
export const $stable = Symbol.for('koota.stable');

/** Whether a parameter is the same object on every call. A definition is a function and always is. */
export /* @inline @pure */ function isStable(param: unknown): boolean {
  return typeof param === 'function' || (param as { [$stable]?: boolean } | null)?.[$stable] === true;
}

/**
 * Set on a trait once a world with entity methods registers it: a reader, writer, table
 * membership list, and sparse flag. They sit on the trait itself and are written once in a
 * uniform order so every trait shares one V8 hidden class and keeps constant-field tracking.
 * When a table trait promotes to sparse storage, its new slots are written once onto the
 * separate moved symbols so unpromoted traits never lose constant-field tracking. The last of
 * them turns false if the trait comes back to the tables, and the moved slots are passed over.
 */
export const $read = Symbol.for('koota.read');
export const $write = Symbol.for('koota.write');
export const $held = Symbol.for('koota.held');
export const $sparse = Symbol.for('koota.sparse');
export const $movedRead = Symbol.for('koota.movedRead');
export const $movedWrite = Symbol.for('koota.movedWrite');
export const $movedSparse = Symbol.for('koota.movedSparse');
