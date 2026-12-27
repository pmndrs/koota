import {
  $identifier,
  $identifierPair,
  $internal,
  $relationPair,
  type Entity,
  getEntityId,
  type Trait,
  type World,
} from '@koota/core';
import { type Archetype, getEntityArchetype } from '../archetypes/archetypes';
import { getEntityInfo } from '../entities/entity-info';
import { getTraitName } from '../traits/trait-info';

/**
 * A query the world has run. Queries are read from where koota keeps them and never run here,
 * since a run would take the changes that a Changed or Added query holds for the app.
 */
export type Query = NonNullable<World[typeof $internal]['queryInstances'][number]>;
type Parameter = Query['parameters'][number];

/** Every query of the world in the order the app first ran them. */
export function readQueries(world: World): Query[] {
  const { queriesHashMap, destroyed } = world[$internal];
  return destroyed ? [] : [...queriesHashMap.values()];
}

/** False once a target the query names was destroyed, or the world was reset. */
export function hasQuery(world: World, query: Query): boolean {
  return world[$internal].queriesHashMap.get(query.hash) === query;
}

/* Results ------------------------------------------------------------------------------------- */

/** Tests an entity of an archetype the query has already accepted, for terms on sparse traits. */
function matchesRow(world: World, { masks }: Query, archetype: Archetype, entity: Entity) {
  const { entityMasks } = world[$internal];
  const id = getEntityId(entity);
  let needsAny = false;
  let hasAny = false;

  for (let i = 0; i < masks.length; i += 4) {
    const generation = masks[i];
    const any = masks[i + 3];
    const held =
      entityMasks[generation][id >>> 10][(id & 1023) << 2] | (archetype.words[generation] ?? 0);
    // What the query requires, and then what it forbids.
    if ((held & masks[i + 1]) !== masks[i + 1] || (held & masks[i + 2]) !== 0) return false;
    if (any !== 0) needsAny = true;
    if ((held & any) !== 0) hasAny = true;
  }
  return !needsAny || hasAny;
}

/**
 * The entities that match. Koota lists them only for a query on relations, keys, values or
 * changes. Any other query is the rows of its archetypes.
 */
export function readQueryEntities(world: World, query: Query): Entity[] {
  if (query.nodes === null) {
    const { dense, length } = query.exposed;
    return (dense.slice(0, length) as Entity[]).filter((entity) => world.has(entity));
  }
  return query.nodes.flatMap((archetype) =>
    query.rowFilter === null
      ? archetype.entities
      : archetype.entities.filter((entity) => matchesRow(world, query, archetype, entity))
  );
}

export function readQueryCount(world: World, query: Query): number {
  if (query.nodes === null) return readQueryEntities(world, query).length;
  let count = 0;
  for (const archetype of query.nodes) {
    if (query.rowFilter === null) count += archetype.entities.length;
    else
      for (const entity of archetype.entities)
        if (matchesRow(world, query, archetype, entity)) count++;
  }
  return count;
}

/** The archetypes the query finds its entities in, without the ones that are empty now. */
export function readQueryArchetypes(world: World, query: Query): Archetype[] {
  if (query.nodes !== null) return query.nodes.filter(({ entities }) => entities.length > 0);
  const entities = readQueryEntities(world, query);
  return [...new Set(entities.map((entity) => getEntityArchetype(world, entity)))];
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

/** What a modifier was given: traits, pairs, modifiers nested in an Or, or the trait of a Where. */
function getInputs(modifier: Extract<Parameter, { traits: unknown }>): Parameter[] {
  if (modifier.type === 'where') return [modifier.inputs![0] as Trait];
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
  if (query.parameters.length > 0) return formatParameters(world, query.parameters);
  return query.ofWorld ? 'World terms' : 'No terms';
}
