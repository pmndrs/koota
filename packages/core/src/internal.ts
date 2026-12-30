export const $internal = Symbol.for('koota.internal');

/** The entity a world answers for when it is given none, for code that calls it as any entity. */
export const $entity = Symbol.for('koota.entity');

/** The traits of a world as it holds them, by trait id, for code that reads one in place. */
export const $instances = Symbol.for('koota.instances');

/**
 * Set on a parameter that is the same object wherever it is written: a query, a modifier shared
 * by its inputs, a wildcard pair, a pair whose target terms are all stable. Whoever makes the
 * object knows and sets it, so a reader needs to know nothing about the kind it holds.
 */
export const $stable = Symbol.for('koota.stable');

/** A live query exposes the immutable key for its current terms. */
export const $querySnapshot = Symbol.for('koota.querySnapshot');

/** Whether a parameter is the same object on every call. A definition is a function and always is. */
export /* @inline @pure */ function isStable(param: unknown): boolean {
  return typeof param === 'function' || (param as { [$stable]?: boolean } | null)?.[$stable] === true;
}

/**
 * Set on a trait once a world with entity methods registers it: a reader, writer, table
 * membership list, and sparse flag. They sit on the trait itself and are written once in a
 * uniform order so every trait shares one V8 hidden class and keeps constant-field tracking.
 * When a world first stores a table trait by entity id, the trait's sparse slots are written once
 * onto the separate moved symbols, so every other trait keeps constant-field tracking. No slot is
 * written again.
 */
export const $read = Symbol.for('koota.read');
export const $write = Symbol.for('koota.write');
export const $held = Symbol.for('koota.held');
export const $sparse = Symbol.for('koota.sparse');
export const $movedRead = Symbol.for('koota.movedRead');
export const $movedWrite = Symbol.for('koota.movedWrite');
export const $movedSparse = Symbol.for('koota.movedSparse');
