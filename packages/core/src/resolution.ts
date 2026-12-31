/**
 * What a place in the code resolved from a query holds until this number moves: the archetypes
 * that match, where each trait is stored, the columns there and that nobody observes a trait the
 * place writes. A new archetype, a trait that moves, a first observer and a cleared world each
 * advance it, so a place compares one number whatever its query is made of.
 */
export let resolution = 0;

/** Ends everything resolved so far, in every world. */
export function endResolutions() {
  resolution++;
}
