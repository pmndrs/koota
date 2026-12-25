import { getEntityId } from '../entity/handle';
import type { Entity } from '../entity/types';
import type { IdentifierIndex, IdentifierKey, KeyEntry, KeyScope } from './types';

/*
 * The owners of keys and the keys of entities. A key's entry outlives its owner, so a key that is
 * given back is found again where it was. An entry without an owner is vacant, and a new key takes
 * the place of one once more than half of a scope is vacant. The scope of a parent outlives its
 * last owned key in the same way and waits for the next parent that needs one.
 */

export function createKeyScope(parent: Entity | undefined): KeyScope {
  return { parent, entries: new Map(), owned: 0, sweep: undefined };
}

/** The keys under a parent, or the root scope. Undefined when no key under the parent is owned. */
/* @inline @pure */ function findKeyScope(
  index: IdentifierIndex,
  parent: Entity | undefined
): KeyScope | undefined {
  if (parent === undefined) return index.root;
  const eid = getEntityId(parent);
  const scope = index.scopePages![eid >>> 10]?.[eid & 1023];
  return scope?.parent === parent ? scope : undefined;
}

/** The entry of a key, which can be vacant. */
export function findKeyEntry(
  index: IdentifierIndex,
  parent: Entity | undefined,
  key: IdentifierKey
): KeyEntry | undefined {
  return findKeyScope(index, parent)?.entries.get(key);
}

/** The entry of a key, made when there is none. A vacant one is for the caller to take at once. */
export function ensureKeyEntry(
  index: IdentifierIndex,
  parent: Entity | undefined,
  key: IdentifierKey
): KeyEntry {
  const scope = findKeyScope(index, parent) ?? takeVacantScope(index, parent);
  return scope.entries.get(key) ?? addKeyEntry(scope, key);
}

function takeVacantScope(index: IdentifierIndex, parent: Entity | undefined): KeyScope {
  const scope = index.vacantScopes.pop();
  if (scope === undefined) return createKeyScope(parent);
  scope.parent = parent;
  return scope;
}

function addKeyEntry(scope: KeyScope, key: IdentifierKey): KeyEntry {
  const { entries } = scope;
  let entry: KeyEntry;
  if (entries.size > scope.owned * 2) {
    entry = findVacantEntry(scope);
    entries.delete(entry.key);
    entry.key = key;
  } else entry = { key, owner: undefined, owners: undefined, scope };
  entries.set(key, entry);
  return entry;
}

/** The next vacant entry after the last one found. More than half are vacant, so it is close. */
function findVacantEntry(scope: KeyScope): KeyEntry {
  for (;;) {
    const entry = scope.sweep?.next().value;
    if (entry === undefined) scope.sweep = scope.entries.values();
    else if (entry.owner === undefined) return entry;
  }
}

/** The entry of the key an entity owns. */
export /* @inline @pure */ function getKeyEntry(
  index: IdentifierIndex,
  eid: number
): KeyEntry | undefined {
  return index.targets[eid >>> 10]?.[eid & 1023];
}

/** Gives an entity the key of an entry in place of the one it has, written in both directions. */
export function takeKey(index: IdentifierIndex, entity: Entity, entry: KeyEntry, exclusive: boolean) {
  const eid = getEntityId(entity);
  const page = (index.targets[eid >>> 10] ??= []);
  const held = page[eid & 1023];
  const left = held !== undefined && leaveOwners(index, eid, held);
  reserveKey(index, entity, entry, exclusive);
  page[eid & 1023] = entry;
  if (left) vacateKey(index, held);
}

/** Takes the key of an entity away in both directions and returns it. */
export function releaseKey(index: IdentifierIndex, entity: Entity): IdentifierKey {
  const eid = getEntityId(entity);
  const page = index.targets[eid >>> 10];
  const entry = page[eid & 1023]!;
  page[eid & 1023] = undefined;
  if (leaveOwners(index, eid, entry)) vacateKey(index, entry);
  return entry.key;
}

/**
 * Names an entity in an entry alone, so the key is found to be its own before the entity has it.
 * It joins the owners of a shared key. An exclusive key was found free to claim, so whoever the
 * entry still names has lost it.
 */
export function reserveKey(
  index: IdentifierIndex,
  entity: Entity,
  entry: KeyEntry,
  exclusive: boolean
) {
  const { owner, scope } = entry;
  if (owner !== undefined && !exclusive) return shareKey(index, entity, entry, owner);
  entry.owner = entity;
  if (owner === undefined && scope.owned++ === 0) attachKeyScope(index, scope);
}

/** Leaves an entry without an owner. */
export function vacateKey(index: IdentifierIndex, entry: KeyEntry) {
  const { scope } = entry;
  entry.owner = undefined;
  entry.owners = undefined;
  if (--scope.owned === 0) detachKeyScope(index, scope);
}

/** The scope of a parent is found while it has an owned key. The root scope always is. */
function attachKeyScope(index: IdentifierIndex, scope: KeyScope) {
  const { parent } = scope;
  if (parent === undefined) return;
  index.scopes!.add(scope);
  const eid = getEntityId(parent);
  (index.scopePages![eid >>> 10] ??= [])[eid & 1023] = scope;
}

function detachKeyScope(index: IdentifierIndex, scope: KeyScope) {
  const { parent } = scope;
  if (parent === undefined) return;
  index.scopes!.delete(scope);
  index.vacantScopes.push(scope);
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

/** Takes an entity off the list of a shared key and answers whether its key has no other owner. */
function leaveOwners(index: IdentifierIndex, eid: number, entry: KeyEntry): boolean {
  const { owners } = entry;
  if (owners === undefined) return true;
  const positions = index.positions!;
  const position = positions[eid >>> 10][eid & 1023];
  const last = owners.pop()!;
  if (position < owners.length) {
    owners[position] = last;
    const lastId = getEntityId(last);
    positions[lastId >>> 10][lastId & 1023] = position;
  }
  entry.owner = owners[0];
  return owners.length === 0;
}
