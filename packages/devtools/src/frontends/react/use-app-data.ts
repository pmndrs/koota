import type { Entity, Trait, World } from '@koota/core';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { readTraits } from '../../traits/trait-info';
import { type Archetype, readArchetypeCount, readArchetypes } from '../../archetypes/archetypes';
import {
  readEntityCount,
  readEntityTraits,
  readTraitCounts,
  readTraitEntities,
} from '../../entities/membership';
import { readChurn } from '../../traits/churn';
import {
  churnRevision,
  countRevision,
  membershipRevision,
  queryRevision,
  type Revision,
  rowRevision,
  trackRevision,
  traitRevision,
} from '../../changes/revision';
import { readQueries, type Query } from '../../queries/queries';
import { readQueriesInUse } from '../../systems/system-info';
import { readSparseHolders, readStorage } from '../../storage/storage';
import {
  readQuerySubscriptions,
  readSubscribed,
  readTraitSubscriptions,
  type Subscription,
  subscriptionRevision,
} from '../../subscriptions/subscriptions';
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

/** Reads a value from the world again whenever its revision moves. Both functions must be stable. */
function useWorldValue<T>(world: World, revision: Revision, read: (world: World) => T): T {
  const version = useWorldVersion(world, revision);
  // The version stands for the state of the world that read looks at.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  return useMemo(() => read(world), [world, read, version]);
}

export function useWorldTraits(world: World): Trait[] {
  return useWorldValue(world, traitRevision, readTraits);
}

const readEntities = (world: World) => world.entities;

export function useWorldEntities(world: World): Entity[] {
  return useWorldValue(world, rowRevision, readEntities);
}

/** Only reads lengths, so it can follow every change. */
const readCounts = (world: World) => ({
  entities: readEntityCount(world),
  archetypes: readArchetypeCount(world),
  queries: readQueries(world).length,
});

export function useWorldCounts(world: World) {
  return useWorldValue(world, countRevision, readCounts);
}

export function useWorldStorage(world: World) {
  return useWorldValue(world, membershipRevision, readStorage);
}

/** How much each trait churns that koota could make sparse for it. */
export function useWorldChurn(world: World) {
  return useWorldValue(world, churnRevision, readChurn);
}

export function useWorldArchetypes(world: World): Archetype[] {
  return useWorldValue(world, rowRevision, readArchetypes);
}

/** The sparse traits of the entities in an archetype. */
export function useArchetypeSparse(world: World, archetype: Archetype) {
  const read = useCallback((w: World) => readSparseHolders(w, archetype.entities), [archetype]);
  return useWorldValue(world, membershipRevision, read);
}

/** The queries that the app runs. The list is new whenever the result of one may have changed. */
export function useWorldQueries(world: World): Query[] {
  const queries = useWorldValue(world, queryRevision, readQueries);
  const recording = useRecording();
  return recording ? readQueriesInUse(recording) : queries;
}

export function useTraitEntities(world: World, trait: Trait): Entity[] {
  const read = useCallback((w: World) => readTraitEntities(w, trait), [trait]);
  return useWorldValue(world, membershipRevision, read);
}

/** How many entities hold each trait, for every trait in the world. */
export function useTraitCounts(world: World): Map<Trait, number> {
  return useWorldValue(world, membershipRevision, readTraitCounts);
}

/** The traits on one entity. The list is new whenever a target, key or state may have changed. */
export function useEntityTraits(world: World, entity: Entity): Trait[] {
  const read = useCallback((w: World) => readEntityTraits(w, entity), [entity]);
  return useWorldValue(world, membershipRevision, read);
}

/** Whatever the app subscribes to in the world. */
export function useWorldSubscribed(world: World) {
  return useWorldValue(world, subscriptionRevision, readSubscribed);
}

export function useTraitSubscriptions(world: World, trait: Trait): Subscription[] {
  const read = useCallback((w: World) => readTraitSubscriptions(w, trait), [trait]);
  return useWorldValue(world, subscriptionRevision, read);
}

export function useQuerySubscriptions(world: World, query: Query): Subscription[] {
  const read = useCallback(() => readQuerySubscriptions(query), [query]);
  return useWorldValue(world, subscriptionRevision, read);
}
