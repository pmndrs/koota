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
 * Set on a table trait once a world with entity methods registers it: a reader and a writer of
 * its record by entity id, and whether each archetype holds it, by archetype id. They sit on the
 * trait itself and are written once. V8 then treats them as constants of the trait and inlines an entity
 * method's read through them, which it does not do for a value reached through another object.
 */
export const $read = Symbol.for('koota.read');
export const $write = Symbol.for('koota.write');
export const $held = Symbol.for('koota.held');
