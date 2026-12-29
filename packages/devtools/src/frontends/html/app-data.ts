import type { Entity, Trait, World } from '@koota/core';
import { stampArchetypes } from '@koota/core/src/query/archetypes';
import { type Archetype, readArchetypes } from '../../archetypes/archetypes';
import {
  churnRevision,
  holderRevision,
  linkRevision,
  membershipRevision,
  type Revision,
  rowRevision,
  sparseRevision,
  trackRevision,
} from '../../changes/revision';
import { readEntityTraits, readTraitCounts, readTraitEntities } from '../../entities/membership';
import {
  type Hook,
  hookRevision,
  readHooked,
  readQueryHooks,
  readTraitHooks,
} from '../../hooks/hooks';
import { type Query, readQueries, readQueryCount } from '../../queries/queries';
import {
  findHolders,
  getEntities,
  readLinkCount,
  readSparseHolders,
  readStorageSizes,
  readStorageStrip,
  type StorageBox,
  stripRevision,
} from '../../storage/storage';
import { getRecording } from '../../systems/recorded';
import type { Recording } from '../../systems/recording';
import { readQueriesInUse } from '../../systems/system-info';
import { readChurn } from '../../traits/churn';
import { readTraits } from '../../traits/trait-info';
import { getDevtools } from './panel';
import { derive, oncePerReading } from './ui/refresh';

// What a view reads from the app is a function that gives what there is now. However often it is
// called, it reads the app at most once for each time that everything is read again.

const versions = new WeakMap<World, WeakMap<Revision, () => number>>();

/** A number that is another one once the revision has moved. All that follow a revision share it. */
export function followVersion(world: World, revision: Revision): () => number {
  let ofWorld = versions.get(world);
  if (!ofWorld) versions.set(world, (ofWorld = new WeakMap()));
  let getVersion = ofWorld.get(revision);
  if (!getVersion) {
    const hasMoved = trackRevision(world, revision);
    let version = 0;
    getVersion = oncePerReading(() => (hasMoved() ? ++version : version));
    ofWorld.set(revision, getVersion);
  }
  return getVersion;
}

/** Reads something again only once its revision has moved. */
function follow<T>(world: World, revision: Revision, read: (world: World) => T): () => T {
  const getVersion = followVersion(world, revision);
  return derive(
    () => [getVersion()],
    () => read(world)
  );
}

/** Follows a short list. It stays the same one for as long as it has the same items. */
export function followList<T>(read: () => T[]): () => T[] {
  let last: T[] = [];
  return oncePerReading(() => {
    const next = read();
    const isSame = next.length === last.length && next.every((item, i) => item === last[i]);
    return isSame ? last : (last = next);
  });
}

export function followTraits(world: World) {
  return followList(() => readTraits(world));
}

export function followArchetypes(world: World) {
  return followList(() => readArchetypes(world));
}

export function followEntities(world: World) {
  return follow(world, rowRevision, (w) => w.entities);
}

export function followStorageSizes(world: World) {
  return follow(world, membershipRevision, readStorageSizes);
}

/** The boxes that the storage is drawn as. What is in them is followed box by box. */
export function followStorageStrip(world: World) {
  return follow(world, stripRevision, readStorageStrip);
}

/**
 * A number that rises when rows of the tables come or go, or when an entity gains or loses the trait
 * that is given or else any sparse one. A table that nothing happens in is so read only once.
 */
export function followRows(world: World, getTables: () => Archetype[], trait?: Trait): () => number {
  const readHolders = trait && holderRevision(trait);
  const getHolders = readHolders ? () => readHolders(world) : followVersion(world, sparseRevision);
  return () => stampArchetypes(getTables()) + Number(getHolders());
}

/**
 * Where along the rows of a box an entity has any sparse trait. The room is how many rows a bar as
 * wide as the panel has.
 */
export function followSparseShares(
  world: World,
  getBox: () => StorageBox,
  getRoom: () => number
): () => number[] {
  const getRows = followRows(world, () => getBox().tables);
  const readShares = derive(
    () => [getBox(), getRoom(), getRows()],
    ({ tables }, room) => {
      const entities = getEntities(tables);
      return findHolders(world, entities, entities.length / room).shares;
    }
  );
  return followList(readShares);
}

/** How many targets a relation has over all of the entities. */
export function followLinkCount(world: World, trait: Trait) {
  return follow(world, linkRevision(trait), (w) => readLinkCount(w, trait));
}

/** How much each trait churns that koota could make sparse for it. */
export function followChurn(world: World) {
  return follow(world, churnRevision, readChurn);
}

/** The sparse traits of the entities in some tables, along a bar of a width from 0 to 1. */
export function followSparseHolders(world: World, tables: Archetype[], getWidth: () => number) {
  const getRows = followRows(world, () => tables);
  return derive(
    () => [getWidth(), getRows()],
    (width) => readSparseHolders(world, getEntities(tables), width)
  );
}

/** How many entities a query finds. */
export function followQueryCount(world: World, query: Query) {
  return oncePerReading(() => readQueryCount(world, query));
}

/**
 * Reads something of what the systems do, again with every new system and each second. There is
 * nothing to read while the systems are not followed.
 */
export function followRecording<T>(read: (recording: Recording) => T): () => T | undefined {
  const devtools = getDevtools();
  return derive(
    () => {
      const recording = getRecording(devtools);
      return [recording, recording?.version];
    },
    (recording) => recording && read(recording)
  );
}

/** The queries that the app runs. */
export function followQueries(world: World): () => Query[] {
  const devtools = getDevtools();
  return followList(() => {
    const recording = getRecording(devtools);
    return recording ? readQueriesInUse(recording) : readQueries(world);
  });
}

export function followTraitEntities(world: World, trait: Trait) {
  return follow(world, membershipRevision, (w) => readTraitEntities(w, trait));
}

const counts = new WeakMap<World, () => Map<Trait, number>>();

/** How many entities have each trait, which is counted once for all that show it. */
export function followTraitCounts(world: World): () => Map<Trait, number> {
  let getCounts = counts.get(world);
  if (!getCounts) counts.set(world, (getCounts = follow(world, membershipRevision, readTraitCounts)));
  return getCounts;
}

export function followEntityTraits(world: World, entity: Entity) {
  return followList(() => readEntityTraits(world, entity));
}

/** Whatever in the world has hooks. */
export function followHooked(world: World) {
  return follow(world, hookRevision, readHooked);
}

export function followTraitHooks(world: World, trait: Trait): () => Hook[] {
  return follow(world, hookRevision, (w) => readTraitHooks(w, trait));
}

export function followQueryHooks(world: World, query: Query): () => Hook[] {
  return follow(world, hookRevision, () => readQueryHooks(query));
}
