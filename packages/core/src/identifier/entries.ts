import { getEntityId } from '../entity/handle';
import type { Entity } from '../entity/types';
import type { IdentifierIndex, IdentifierKey, KeyEntry, KeyScope } from './types';

/*
 * The owners of keys and the keys of entities. A key's entry outlives its owner, so a key that is
 * given back costs one write and a key that is taken again is found where it was. A new key takes
 * the place of a vacant entry once there are more of those than of owned ones.
 */

export function createKeyScope(parent: Entity | undefined): KeyScope {
  return { parent, entries: new Map(), vacant: [], owned: 0 };
}

/** The keys under a parent, or the root scope. Undefined when no key under the parent is owned. */
export /* @inline @pure */ function findKeyScope(
  index: IdentifierIndex,
  parent: Entity | undefined
): KeyScope | undefined {
  return parent === undefined ? index.root : index.scopes!.get(parent);
}

/** The entry of a key, which can be vacant. */
export function findKeyEntry(
  index: IdentifierIndex,
  parent: Entity | undefined,
  key: IdentifierKey
): KeyEntry | undefined {
  return findKeyScope(index, parent)?.entries.get(key);
}

/** The entry of the key an entity owns. */
export /* @inline @pure */ function getKeyEntry(
  index: IdentifierIndex,
  eid: number
): KeyEntry | undefined {
  return index.targets[eid >>> 10]?.[eid & 1023];
}

/**
 * Names an entity in the entry of a key, next to other owners when the key is shared. The caller
 * has looked for the entry. An exclusive key was found free to claim, so whoever its entry still
 * names has lost it.
 */
export function reserveKey(
  index: IdentifierIndex,
  entity: Entity,
  parent: Entity | undefined,
  key: IdentifierKey,
  exclusive: boolean,
  found: KeyEntry | undefined
): KeyEntry {
  const entry = found ?? addKeyEntry(findKeyScope(index, parent) ?? createKeyScope(parent), key);
  const { owner, scope } = entry;
  if (owner !== undefined && !exclusive) shareKey(index, entity, entry, owner);
  else entry.owner = entity;
  if (owner === undefined && scope.owned++ === 0 && parent !== undefined) {
    attachKeyScope(index, parent, scope);
  }
  return entry;
}

/** Gives an entity a key, written in both directions. */
export function takeKey(
  index: IdentifierIndex,
  entity: Entity,
  parent: Entity | undefined,
  key: IdentifierKey,
  exclusive: boolean,
  found: KeyEntry | undefined
) {
  const eid = getEntityId(entity);
  const entry = reserveKey(index, entity, parent, key, exclusive, found);
  (index.targets[eid >>> 10] ??= [])[eid & 1023] = entry;
}

/** Takes an entity out of the entry of its key. The caller clears or replaces the entity's side. */
export function releaseKey(index: IdentifierIndex, entity: Entity, entry: KeyEntry) {
  const { owners } = entry;
  if (owners !== undefined) {
    const positions = index.positions!;
    const eid = getEntityId(entity);
    const position = positions[eid >>> 10][eid & 1023];
    const last = owners.pop()!;
    if (position < owners.length) {
      owners[position] = last;
      const lastId = getEntityId(last);
      positions[lastId >>> 10][lastId & 1023] = position;
    }
    if (owners.length !== 0) {
      entry.owner = owners[0];
      return;
    }
  }
  vacateKey(index, entry);
}

/** Leaves an entry without an owner. The scope of a parent is found only while it has an owned key. */
export function vacateKey(index: IdentifierIndex, entry: KeyEntry) {
  const { scope } = entry;
  entry.owner = undefined;
  entry.owners = undefined;
  if (--scope.owned === 0 && scope.parent !== undefined) {
    detachKeyScope(index, scope.parent, scope);
  }
  if (entry.listed) return;
  entry.listed = true;
  scope.vacant.push(entry);
}

function addKeyEntry(scope: KeyScope, key: IdentifierKey): KeyEntry {
  const { entries, vacant } = scope;
  while (vacant.length > scope.owned) {
    const entry = vacant.pop()!;
    entry.listed = false;
    // Its own key was taken again.
    if (entry.owner !== undefined) continue;
    entries.delete(entry.key);
    entry.key = key;
    entries.set(key, entry);
    return entry;
  }
  const entry: KeyEntry = { key, owner: undefined, owners: undefined, scope, listed: false };
  entries.set(key, entry);
  return entry;
}

function attachKeyScope(index: IdentifierIndex, parent: Entity, scope: KeyScope) {
  index.scopes!.set(parent, scope);
  const eid = getEntityId(parent);
  (index.scopePages![eid >>> 10] ??= [])[eid & 1023] = scope;
}

function detachKeyScope(index: IdentifierIndex, parent: Entity, scope: KeyScope) {
  index.scopes!.delete(parent);
  const eid = getEntityId(parent);
  const page = index.scopePages![eid >>> 10];
  // The id can belong to another parent by now.
  if (page[eid & 1023] === scope) page[eid & 1023] = undefined;
}

/** One paged offset per entity finds an owner in the list of its key for a swap removal. */
function shareKey(index: IdentifierIndex, entity: Entity, entry: KeyEntry, owner: Entity) {
  const positions = (index.positions ??= []);
  const eid = getEntityId(entity);
  if (entry.owners === undefined) {
    const firstId = getEntityId(owner);
    (positions[firstId >>> 10] ??= [])[firstId & 1023] = 0;
    entry.owners = [owner];
  }
  (positions[eid >>> 10] ??= [])[eid & 1023] = entry.owners.length;
  entry.owners.push(entity);
}
