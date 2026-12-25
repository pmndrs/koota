import type { Entity, Trait, World } from '@koota/core';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { devtoolsTraits } from '../../traits';
import { type Archetype, readArchetypes } from '../model/archetypes';
import { readEntityTraits, readTraitCounts, readTraitEntities } from '../model/membership';
import { readChurn } from '../model/churn';
import {
  churnRevision,
  countRevision,
  membershipRevision,
  queryRevision,
  type Revision,
  rowRevision,
  trackRevision,
  traitRevision,
} from '../model/revision';
import { readCounts } from '../model/counts';
import { readQueries, type Query } from '../model/queries';
import { readSparseHolders, readStorage } from '../model/storage';
import { onTick } from './clock';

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

const readTraits = (world: World) => [...world.traits].filter((trait) => !devtoolsTraits.has(trait));

export function useWorldTraits(world: World): Trait[] {
  return useWorldValue(world, traitRevision, readTraits);
}

const readEntities = (world: World) => world.entities;

export function useWorldEntities(world: World): Entity[] {
  return useWorldValue(world, rowRevision, readEntities);
}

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

/** The list is new whenever the result of a query may have changed. */
export function useWorldQueries(world: World): Query[] {
  return useWorldValue(world, queryRevision, readQueries);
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
