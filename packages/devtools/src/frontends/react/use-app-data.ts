import type { Entity, Trait, World } from '@koota/core';
import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { readTraits } from '../../traits/trait-info';
import { type Archetype, readArchetypes } from '../../archetypes/archetypes';
import { readEntityTraits, readTraitCounts, readTraitEntities } from '../../entities/membership';
import { readChurn } from '../../traits/churn';
import {
  churnRevision,
  membershipRevision,
  queryRevision,
  type Revision,
  rowRevision,
  trackRevision,
} from '../../changes/revision';
import {
  type Hook,
  hookRevision,
  readHooked,
  readQueryHooks,
  readTraitHooks,
} from '../../hooks/hooks';
import { readQueries, readQueryCount, type Query } from '../../queries/queries';
import { readQueriesInUse } from '../../systems/system-info';
import { readSparseHolders, readStorage } from '../../storage/storage';
import { onTick } from './clock';
import { useRecording } from './systems/use-recording';

/** A number that changes, at most once per tick, when the revision of the world moves. */
export function useWorldVersion(world: World, revision: Revision): number {
  const [version, setVersion] = useState(0);
  const hasMoved = useMemo(() => trackRevision(world, revision), [world, revision]);

  useEffect(
    () =>
      onTick(() => {
        if (hasMoved()) setVersion((prev) => prev + 1);
      }),
    [hasMoved]
  );

  return version;
}

/** Returns what was read from the world last, and reads it again once the revision has moved. */
function follow<T>(world: World, revision: Revision, read: (world: World) => T): () => T {
  const hasMoved = trackRevision(world, revision);
  let value = read(world);
  return () => {
    if (hasMoved()) value = read(world);
    return value;
  };
}

/** Follows a value of the world and renders only when it is another one. Both functions must be stable. */
function useWorldValue<T>(world: World, revision: Revision, read: (world: World) => T): T {
  const getValue = useMemo(() => follow(world, revision, read), [world, revision, read]);
  return useSyncExternalStore(onTick, getValue);
}

/** Reads something small on every tick, and renders only when it is another value. */
export function useLive<T>(read: () => T): T {
  return useSyncExternalStore(onTick, read);
}

/** Reads a short list on every tick. It stays the same one for as long as it has the same items. */
export function useLiveList<T>(read: () => T[]): T[] {
  const last = useRef<T[]>([]);
  return useSyncExternalStore(onTick, () => {
    const next = read();
    const isSame =
      next.length === last.current.length && next.every((item, i) => item === last.current[i]);
    if (!isSame) last.current = next;
    return last.current;
  });
}

export function useWorldTraits(world: World): Trait[] {
  return useLiveList(() => readTraits(world));
}

const readEntities = (world: World) => world.entities;

export function useWorldEntities(world: World): Entity[] {
  return useWorldValue(world, rowRevision, readEntities);
}

export function useWorldStorage(world: World) {
  return useWorldValue(world, membershipRevision, readStorage);
}

/** How much each trait churns that koota could make sparse for it. */
export function useWorldChurn(world: World) {
  return useWorldValue(world, churnRevision, readChurn);
}

export function useWorldArchetypes(world: World): Archetype[] {
  return useLiveList(() => readArchetypes(world));
}

/** A number that moves whenever entities came to one of the archetypes or left it. */
export function useArchetypeRows(archetypes: Archetype[]): number {
  return useLive(() => archetypes.reduce((sum, { version }) => sum + version, 0));
}

/** The sparse traits of the entities in an archetype. */
export function useArchetypeSparse(world: World, archetype: Archetype) {
  const read = useCallback((w: World) => readSparseHolders(w, archetype.entities), [archetype]);
  return useWorldValue(world, membershipRevision, read);
}

/** How many entities a query finds. */
export function useQueryCount(world: World, query: Query): number {
  const read = useCallback((w: World) => readQueryCount(w, query), [query]);
  return useWorldValue(world, queryRevision, read);
}

/** The queries that the app runs. */
export function useWorldQueries(world: World): Query[] {
  const recording = useRecording();
  return useLiveList(() => (recording ? readQueriesInUse(recording) : readQueries(world)));
}

export function useTraitEntities(world: World, trait: Trait): Entity[] {
  const read = useCallback((w: World) => readTraitEntities(w, trait), [trait]);
  return useWorldValue(world, membershipRevision, read);
}

/** How many entities hold each trait of a world, counted once for all of the rows that show it. */
const countsByWorld = new WeakMap<World, () => Map<Trait, number>>();

function getTraitCount(world: World, trait: Trait): number {
  let getCounts = countsByWorld.get(world);
  if (getCounts === undefined) {
    getCounts = follow(world, membershipRevision, readTraitCounts);
    countsByWorld.set(world, getCounts);
  }
  return getCounts().get(trait) ?? 0;
}

export function useTraitCount(world: World, trait: Trait): number {
  return useLive(() => getTraitCount(world, trait));
}

/** The traits the world knows that no entity has now. */
export function useUnusedTraits(world: World): Trait[] {
  return useLiveList(() => readTraits(world).filter((trait) => getTraitCount(world, trait) === 0));
}

export function useEntityTraits(world: World, entity: Entity): Trait[] {
  return useLiveList(() => readEntityTraits(world, entity));
}

/** Whatever in the world has hooks. */
export function useWorldHooks(world: World) {
  return useWorldValue(world, hookRevision, readHooked);
}

export function useTraitHooks(world: World, trait: Trait): Hook[] {
  const read = useCallback((w: World) => readTraitHooks(w, trait), [trait]);
  return useWorldValue(world, hookRevision, read);
}

export function useQueryHooks(world: World, query: Query): Hook[] {
  const read = useCallback(() => readQueryHooks(query), [query]);
  return useWorldValue(world, hookRevision, read);
}
