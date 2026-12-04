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
