import {
  $identifier,
  $identifierPair,
  $internal,
  $relationPair,
  type Entity,
  type Trait,
  type World,
} from '@koota/core';
import { countArchetypes } from '@koota/core/src/query/archetypes';
import { countMarkedRows, gatherQuery } from '@koota/core/src/query/sources';
import { type Archetype, countByArchetype } from '../archetypes/archetypes';
import { getEntityInfo } from '../entities/entity-info';
import { getTraitName, isLossTag } from '../traits/trait-info';

/**
 * A query the world has run. Queries are read from where koota keeps them and never run here,
 * since a run would take the changes that a Changed or Added query holds for the app.
 */
export type Query = NonNullable<World[typeof $internal]['queryInstances'][number]>;
type Parameter = Query['parameters'][number];
/** What a system asks of a query. Koota keeps one for each system and selection. */
export type Selection = Query['viewBindings'][number];

/**
 * Every query of the world, also the one that koota keeps for all that ask only for `Global` traits.
 * It finds no entities, and only the systems that run it tell which traits those are.
 */
export function readAllQueries(world: World): Query[] {
  const { queriesHashMap, destroyed } = world[$internal];
  return destroyed ? [] : [...queriesHashMap.values()];
}

/**
 * The queries that look for entities, in the order the app first ran them. Koota finds what a
 * Removed query could report with a query of its own, which asks for the loss tag as a plain trait.
 */
export function readQueries(world: World): Query[] {
  const asksForLoss = (parameter: Parameter) =>
    typeof parameter === 'function' && isLossTag(parameter as Trait);
  return readAllQueries(world).filter(
    ({ ofWorld, parameters }) => !ofWorld && !parameters.some(asksForLoss)
  );
}

/** False once a target the query names was destroyed, or the world was reset. */
export function hasQuery(world: World, query: Query): boolean {
  return world[$internal].queriesHashMap.get(query.hash) === query;
}

/** All that is asked of a query. Terms that name a target are asked of the query for any target. */
export function readSelections({ viewBindings, targetShapes }: Query): Selection[] {
  return [...viewBindings, ...(targetShapes ?? []).flatMap((shape) => shape.viewBindings)];
}

/* Results ------------------------------------------------------------------------------------- */

/**
 * The entities that match. Koota lists them only for a query on relations, keys, values or
 * changes. Any other query is the rows of its archetypes.
 */
export function readQueryEntities(world: World, query: Query): Entity[] {
  if (query.nodes !== null) return gatherQuery(query);
  const { dense, length } = query.exposed;
  return (dense.slice(0, length) as Entity[]).filter((entity) => world.has(entity));
}

/** Koota keeps the count of a query until its rows change, so most of the time this reads it. */
export function readQueryCount(world: World, query: Query): number {
  if (query.nodes === null) return readQueryEntities(world, query).length;
  return query.rowFilter === null ? countArchetypes(query) : countMarkedRows(query);
}

export type QueryKind = 'entities' | 'changes';

/** What a query looks for. */
export function getQueryKind(query: Query): QueryKind {
  return query.isTracking ? 'changes' : 'entities';
}

/** The archetypes the query finds its entities in, with how many it finds in each. */
export function readQueryArchetypes(world: World, query: Query): Map<Archetype, number> {
  if (query.nodes === null || query.rowFilter !== null) {
    return countByArchetype(world, readQueryEntities(world, query));
  }
  // It finds every row of an archetype, which knows how many there are.
  const inUse = query.nodes.filter(({ entities }) => entities.length > 0);
  return new Map(inUse.map((archetype) => [archetype, archetype.entities.length]));
}

/** Whether the query looks through the archetype, also while nothing is in there. */
export function visitsArchetype(world: World, query: Query, archetype: Archetype): boolean {
  return query.nodes?.includes(archetype) ?? readQueryArchetypes(world, query).has(archetype);
}

/* Terms --------------------------------------------------------------------------------------- */

/** One trait that a query names. */
export interface Term {
  trait: Trait;
  /** How the query uses the trait, when it does more than require it. */
  use: string;
}

/** Tracking modifiers carry the id of their reader, as in "changed-3". */
const getModifierType = (type: string) => type.split('-')[0];

/**
 * What a modifier was given: traits, pairs, modifiers nested in an Or, or the trait of a Where. A
 * Global and a Read keep their terms apart from what the query matches. A Removed keeps the tags
 * that record the loss of the traits it was given.
 */
function getInputs(modifier: Extract<Parameter, { traits: unknown }>): Parameter[] {
  if (modifier.type === 'where') return [modifier.inputs![0] as Trait];
  if (getModifierType(modifier.type) === 'removed') {
    return modifier.traits.map((tag) => tag[$internal].lossOf!);
  }
  if (modifier.type === 'global' || modifier.type === 'read') {
    return modifier.inputs as readonly unknown[] as Parameter[];
  }
  return [...modifier.traits, ...(modifier.pairs ?? []), ...(modifier.modifiers ?? [])];
}

type Pair = Extract<Parameter, { relation: unknown }>;

function getTargetName(world: World, pair: Pair): string {
  if (pair.targetQuery) return formatParameters(world, pair.targetQuery as Parameter[]);
  return typeof pair.target === 'number' ? getEntityInfo(world, pair.target).label : '*';
}

/** Lists the traits a query names, looking into its modifiers. */
export function getQueryTerms(world: World, parameters: readonly Parameter[], use = ''): Term[] {
  return parameters.flatMap((parameter): Term[] => {
    const as = (detail: string) => [use, detail].filter(Boolean).join(' ');

    if ($identifierPair in parameter) {
      const { identifier, target } = parameter;
      return [{ trait: identifier[$internal].trait, use: as(String(target)) }];
    }
    if ($relationPair in parameter) {
      const trait = parameter.relation[$internal].trait;
      return [{ trait, use: as(getTargetName(world, parameter)) }];
    }
    if ($identifier in parameter) return [{ trait: parameter[$internal].trait, use }];
    if (typeof parameter === 'function') return [{ trait: parameter, use }];
    return getQueryTerms(world, getInputs(parameter), as(getModifierType(parameter.type)));
  });
}

function formatParameter(world: World, parameter: Parameter): string {
  if ($identifierPair in parameter) {
    return `${getTraitName(parameter.identifier[$internal].trait)}(${parameter.target})`;
  }
  if ($relationPair in parameter) {
    const name = getTraitName(parameter.relation[$internal].trait);
    return `${name}(${getTargetName(world, parameter)})`;
  }
  if ($identifier in parameter) return getTraitName(parameter[$internal].trait);
  if (typeof parameter === 'function') return getTraitName(parameter);

  const type = getModifierType(parameter.type);
  const name = type[0].toUpperCase() + type.slice(1);
  return `${name}(${formatParameters(world, getInputs(parameter))})`;
}

function formatParameters(world: World, parameters: readonly Parameter[]): string {
  return parameters.map((parameter) => formatParameter(world, parameter)).join(', ');
}

/** The terms as they are written in code. The world keeps no name for a query. */
export function getQueryName(world: World, query: Query): string {
  return formatParameters(world, query.parameters) || 'No terms';
}
