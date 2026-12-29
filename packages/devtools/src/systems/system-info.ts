import type { Trait, World } from '@koota/core';
import type { Archetype } from '../archetypes/archetypes';
import {
  type Query,
  readAllQueries,
  readQueries,
  readQueryCount,
  readQueryEntities,
  readSelections,
  type Selection,
} from '../queries/queries';
import { devtoolsTraits } from '../tags/traits';
import { compareTraitNames } from '../traits/trait-info';
import type { Source } from '../source/source';
import { readEffects } from './effects';
import type { Recording, Step, System, SystemRecord } from './recording';

/** The koota Vite plugin names each declaration. */
export function getSystemName({ system, id }: SystemRecord): string {
  return system.meta?.name ?? `System ${id}`;
}

export function getSystemSource(system: System): Source | undefined {
  return system.meta?.source;
}

/**
 * How many systems the app has run. Nobody knows when a query tells of a system that has yet to run
 * since the recording started.
 */
export function countSystems(recording: Recording | undefined): number | undefined {
  if (recording === undefined) return undefined;
  const { world, systems } = recording;
  if (systems.size > 0) return systems.size;
  const isWaiting = readAllQueries(world)
    .flatMap(readSelections)
    .some((selection) => selection.system && recording.isInUse(selection));
  return isWaiting ? undefined : 0;
}

/* Time ---------------------------------------------------------------------------------------- */

/** How long a call takes on average, going by the last ones. */
export function getAverageTime({ times }: Pick<SystemRecord, 'times'>): number {
  return times.reduce((sum, time) => sum + time, 0) / Math.max(1, times.length);
}

/**
 * Whether a system is often called at this place. An app can also run its schedule from an event,
 * which says nothing about the order of a frame.
 */
function isRegular({ calls, record }: Step): boolean {
  return calls.total * 10 >= record.calls;
}

/** Every step with those below it, in the order they run. A closed step is left without them. */
export function listSteps(
  steps: readonly Step[],
  closed?: ReadonlySet<System>,
  depth = 0
): { step: Step; depth: number }[] {
  return steps
    .filter(isRegular)
    .flatMap((step) => [
      { step, depth },
      ...(closed?.has(step.record.system) ? [] : listSteps(step.steps, closed, depth + 1)),
    ]);
}

/** The systems that a system calls, in order. */
export function listCalled(steps: readonly Step[], record: SystemRecord): SystemRecord[] {
  const places = listSteps(steps).filter(({ step }) => step.record === record);
  const called = places.flatMap(({ step }) => step.steps.filter(isRegular));
  return [...new Set(called.map(({ record }) => record))];
}

/** How much of the time each step takes by itself, in order. Together they are 1. */
export function readTimeShares(steps: readonly Step[]): { step: Step; share: number }[] {
  const all = listSteps(steps).map(({ step }) => step);
  // An app that has stopped, or has only just started, has no last second to go by.
  const isRunning = all.some(({ time }) => time.perSecond > 0);
  const read = ({ time }: Step) => (isRunning ? time.perSecond : time.total);
  const total = all.reduce((sum, step) => sum + read(step), 0);
  return all.flatMap((step) => (read(step) > 0 ? [{ step, share: read(step) / total }] : []));
}

/**
 * The systems that take at least three times an even part of the time by themselves, with how much
 * they take. Of a few systems that is one with half of the time, and of many one with a tenth.
 */
export function findHot(steps: readonly Step[]): Map<SystemRecord, number> {
  const shares = new Map<SystemRecord, number>();
  for (const { step, share } of readTimeShares(steps)) {
    shares.set(step.record, (shares.get(step.record) ?? 0) + share);
  }
  const least = Math.min(0.5, Math.max(0.1, 3 / shares.size));
  return new Map([...shares].filter(([, share]) => shares.size > 1 && share >= least));
}

/* Queries ------------------------------------------------------------------------------------- */

/** What the system asks of a query, with what it is handed for reading or for writing. */
function getSelections(recording: Recording, { id }: SystemRecord, query: Query): Selection[] {
  return readSelections(query).filter(
    (selection) => selection.system?.id === id && recording.isInUse(selection)
  );
}

/** Koota keeps every query that has run. This leaves out those that only code from before an edit ran. */
export function readQueriesInUse(recording: Recording): Query[] {
  return readQueries(recording.world).filter((query) => {
    const selections = readSelections(query);
    return selections.length === 0 || selections.some((each) => recording.isInUse(each));
  });
}

/** The queries that the system runs to find entities. */
export function readSystemQueries(recording: Recording, record: SystemRecord): Query[] {
  return readQueries(recording.world).filter(
    (query) => getSelections(recording, record, query).length > 0
  );
}

/** Whether the world has the traits that a query asks of it. A walk visits nothing until it does. */
function meetsWorldTerms(world: World, { projection }: Selection): boolean {
  return projection.every((part) => {
    if (typeof part === 'function' || !('instance' in part)) return true;
    const isRequired = part.type === 'global' || part.type === 'globalRead';
    if (!isRequired && part.type !== 'globalAbsent') return true;
    return world.has(part.instance.trait) === isRequired;
  });
}

/**
 * The systems with queries that find nothing, by id. A query on changes is empty most of the time,
 * so a system that runs one only counts while the world lacks what it asks for.
 */
export function findIdle(recording: Recording): Set<number> {
  const { world } = recording;
  const idle = new Set<number>();
  const busy = new Set<number>();
  for (const query of readAllQueries(world)) {
    const hasMatches = query.isTracking || query.ofWorld || readQueryCount(world, query) > 0;
    for (const selection of readSelections(query)) {
      if (!selection.system || !recording.isInUse(selection)) continue;
      const isBusy = hasMatches && meetsWorldTerms(world, selection);
      (isBusy ? busy : idle).add(selection.system.id);
    }
  }
  for (const id of busy) idle.delete(id);
  return idle;
}

/** How many entities the queries find together. */
export function countQueryEntities(world: World, queries: Query[]): number {
  const archetypes = new Set<Archetype>();
  const others: Query[] = [];
  for (const query of queries) {
    if (query.nodes === null || query.rowFilter !== null) others.push(query);
    else for (const archetype of query.nodes) archetypes.add(archetype);
  }

  const seen = new Set(others.flatMap((query) => readQueryEntities(world, query)));
  let count = seen.size;
  for (const { entities } of archetypes) {
    count += seen.size === 0 ? entities.length : entities.filter((e) => !seen.has(e)).length;
  }
  return count;
}

/* Traits -------------------------------------------------------------------------------------- */

const sortTraits = (traits: Iterable<Trait>) =>
  [...new Set(traits)].filter((trait) => !devtoolsTraits.has(trait)).sort(compareTraitNames);

/** Traits that the system gives to entities, new ones as well. */
export function readAdds({ system }: SystemRecord): Trait[] {
  return sortTraits(readEffects(system)?.adds ?? []);
}

/** Traits that the system takes from entities that live on. */
export function readRemoves({ system }: SystemRecord): Trait[] {
  return sortTraits(readEffects(system)?.removes ?? []);
}

/** The traits that the queries of a system hand over, for writing or only for reading. */
function readHandedOver(recording: Recording, record: SystemRecord, forWriting: boolean): Trait[] {
  const selections = readAllQueries(recording.world)
    .flatMap((query) => getSelections(recording, record, query))
    .filter((selection) => recording.hasHandedOver(selection));
  const types = forWriting ? ['global'] : ['read', 'globalRead'];
  return selections.flatMap(({ written, projection }) => [
    ...(forWriting ? written.map(({ trait }) => trait) : []),
    ...projection.flatMap((part) =>
      typeof part !== 'function' && 'instance' in part && types.includes(part.type)
        ? [part.instance.trait]
        : []
    ),
  ]);
}

/** What queries hand over to be written, and what the code of the system sets in any other way. */
export function readWrites(recording: Recording, record: SystemRecord): Trait[] {
  const sets = readEffects(record.system)?.sets ?? [];
  return sortTraits([...readHandedOver(recording, record, true), ...sets]);
}

/**
 * What queries hand over only to be read, and what the code of the system gets from an entity or
 * the world. Those that it writes as well are among the writes.
 */
export function readReads(recording: Recording, record: SystemRecord): Trait[] {
  const writes = new Set(readWrites(recording, record));
  const gets = readEffects(record.system)?.gets ?? [];
  return sortTraits([...readHandedOver(recording, record, false), ...gets]).filter(
    (trait) => !writes.has(trait)
  );
}

/**
 * Of the traits a system reads, those that only systems after it write. It reads what they left
 * the last time round.
 */
export function findLateReads(recording: Recording, record: SystemRecord): Set<Trait> {
  const { systems, steps } = recording;
  // A write that no query tells of could be anywhere.
  if ([...systems.keys()].some((system) => !readEffects(system))) return new Set();
  const order = listSteps(steps).map(({ step }) => step.record);
  const last = order.lastIndexOf(record);
  const writers = [...systems.values()].map((other) => ({
    traits: readWrites(recording, other),
    isLater: order.indexOf(other) > last,
  }));

  return new Set(
    readReads(recording, record).filter((trait) => {
      const own = writers.filter(({ traits }) => traits.includes(trait));
      return own.length > 0 && own.every(({ isLater }) => isLater);
    })
  );
}
