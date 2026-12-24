import type { Entity } from '../entity/types';
import { $internal } from '../internal';
import type { World } from '../world/types';
import type { Identifier, IdentifierKey } from './types';

/**
 * The code the Vite plugin puts in place of world.lookupAll(Id(key)) where it has shown that the
 * code only reads what it gets. A shared key keeps the copy a lookup made until its owners change,
 * so later lookups hand out the same list. That list never changes, as with a copy of one's own.
 * It is no public API.
 *
 * The receiver takes the lookup itself when it is no world, and so it does for a key without an
 * owner, which may be no key at all.
 */
export function createOwnersReader(identifier: Identifier) {
  return (world: World, key: IdentifierKey): readonly Entity[] => {
    const owners = world[$internal]?.traitInstances[identifier.id]?.identifier?.owners.get(key);
    if (owners === undefined) return world.lookupAll(identifier(key));
    if (typeof owners === 'number') return [owners];
    // V8 can leave out an array of one, which is less than keeping it.
    return owners.length === 1 ? [owners[0]] : (owners.snapshot ??= owners.slice());
  };
}
