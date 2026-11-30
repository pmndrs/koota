export const $internal = Symbol.for('koota.internal');

/**
 * Set on a table trait once a world with entity methods registers it: a reader and a writer of
 * its record by entity id, and whether each archetype holds it, by archetype id. They sit on the
 * trait itself and are written once. V8 then treats them as constants of the trait and inlines an entity
 * method's read through them, which it does not do for a value reached through another object.
 */
export const $read = Symbol.for('koota.read');
export const $write = Symbol.for('koota.write');
export const $held = Symbol.for('koota.held');
