import { isArchetypeQuiet } from '../archetype/graph';
import { holdPlacedTrait, stampPlacement } from '../archetype/move';
import { compileRow, type RowRecord } from '../archetype/row-writer';
import { failDefer } from '../command/buffer';
import { compileFunction } from '../compile-function';
import { $identifier } from '../identifier/identifier';
import { findIdentifierOwners } from '../identifier/ownership';
import type { Identifier } from '../identifier/types';
import { $internal } from '../internal';
import { commitRelationPair } from '../relation/pairs';
import { preparePairRecord } from '../relation/records';
import { $relation } from '../relation/relation';
import type { Relation } from '../relation/types';
import { noop } from '../storage/accessors';
import type { ConfigurableTrait, Trait } from '../trait/types';
import type { WorldContext } from '../world/types';
import { releaseUnpublishedEntity } from './destroy';
import { activateEntity, reserveEntity } from './entity-index';
import { ENTITY_ID_MASK } from './handle';
import { discardPart, holdWatchers, prepareInitialState } from './placement';
import { isSpawnQuiet, publishPlaced } from './spawn';
import { getSpawnPlan, type SpawnPart, type SpawnPlan } from './spawn-plan';
import type { Entity } from './types';

/**
 * A trait spawned bare, with one value, or with a literal that has the fields named. A machine is
 * spawned bare. A relation or an identifier stands for a pair of it, which is the value itself.
 */
export type SpawnTerm =
  Trait | [trait: Trait] | [trait: Trait, ...fields: string[]] | [pairs: Relation | Identifier];

/** One spawn in the app's source. Each world compiles it for its own columns. */
export type SpawnSite = {
  id: number;
  /** The trait behind each term. */
  traits: Trait[];
  /** Source of the value each trait is given, by the names in params, or undefined for a bare one. */
  values: ({ source: string; fields: Map<string, string> | undefined } | undefined)[];
  /** The names of the values, each after a comma. */
  params: string;
};

let siteId = 0;

function isPairMaker(term: Trait | Relation | Identifier): term is Relation | Identifier {
  return $relation in term || $identifier in term;
}

/**
 * The code the Vite plugin puts in place of world.spawn(...) when every argument names a trait, a
 * machine or a pair. It takes the world and then the values, so no trait makes a config that spawn
 * has to match and unpack. It is no public API.
 *
 * World.spawn itself runs the first spawn in each world, which registers the traits. It also
 * takes a spawn that has to wait for a walk or a hook and one that places a trait stored by
 * entity id. What is no world gets the call as it was written. Every build spawns this way, so
 * development runs the code production does.
 */
export function createSpawner(...terms: SpawnTerm[]) {
  const named = terms.map((term) => (Array.isArray(term) ? term[0] : term));
  const traits = named.map((term) => (isPairMaker(term) ? term[$internal].trait : term));
  let count = 0;
  const values: SpawnSite['values'] = terms.map((term) => {
    if (!Array.isArray(term)) return undefined;
    if (term.length === 1) return { source: `a${count++}`, fields: undefined };
    const fields = new Map((term.slice(1) as string[]).map((field) => [field, `a${count++}`]));
    const entries = Array.from(fields, ([field, param]) => `${JSON.stringify(field)}: ${param}`);
    return { source: `{ ${entries.join(', ')} }`, fields };
  });
  const params = Array.from({ length: count }, (_, i) => `, a${i}`).join('');
  const configs = values.map((value, t) => {
    if (value === undefined) return `traits[${t}]`;
    return isPairMaker(named[t]) ? value.source : `[traits[${t}], ${value.source}]`;
  });
  const site: SpawnSite = { id: siteId++, traits, values, params };
  const spawn = `world.spawn(${configs.join(', ')})`;
  return compileFunction(
    'internal',
    'traits',
    'site',
    'compile',
    `function spawn(world, ctx${params}) {
      var entity = ${spawn};
      if (ctx !== undefined && ctx.spawnPlans.spawners[${site.id}] === undefined) compile(ctx, site);
      return entity;
    }
    return function (world${params}) {
      var ctx = world[internal], compiled;
      return ctx !== undefined && ctx.deferDepth === 0 && (compiled = ctx.spawnPlans.spawners[${site.id}])
        ? compiled(ctx${params})
        : spawn(world, ctx${params});
    };`
  )($internal, traits, site, compileSpawner);
}

/**
 * Compiles a spawn whose plain traits are all in tables into one function that follows the steps
 * of world.spawn and writes the row's columns itself. The archetype, its columns, the parts and
 * the values are known by name, so nothing is looked up. The world forgets it with its spawn
 * plans, and keeps false for a spawn that places a plain trait by entity id.
 */
export function compileSpawner(ctx: WorldContext, site: SpawnSite) {
  // The spawn that led here may have waited, been undone by a hook or ended the world.
  if (ctx.deferDepth !== 0 || ctx.destroyed) return;
  const { spawners } = ctx.spawnPlans;
  const { traits, values } = site;
  // A list that names a trait twice has a value too many.
  const distinct = new Set(traits).size === traits.length;
  const plan = distinct ? getSpawnPlan(ctx, traits.slice() as ConfigurableTrait[]) : undefined;
  if (
    plan === undefined ||
    plan.named.length !== traits.length ||
    plan.archetype.instances.length !== plan.instances.length
  ) {
    spawners[site.id] = false;
    return;
  }

  const { archetype, instances, partIndices } = plan;
  const records: RowRecord[] = [];
  values.forEach((value, t) => {
    if (partIndices.includes(t)) return;
    const instance = instances[records.length];
    // A record's fields are taken from the literal. Any other value is read as spawn reads it.
    const known = value === undefined || value.fields !== undefined;
    if (!known || typeof instance.schema === 'function') {
      records.push({ instance, value: value?.source ?? 'undefined' });
    } else records.push({ instance, given: value?.fields ?? new Map() });
  });
  const { bound, binds, reads, writes } = compileRow(archetype, records);
  Object.assign(bound, {
    reserve: reserveEntity,
    release: releaseUnpublishedEntity,
    publish: publishPlaced,
    fail: failDefer,
    settle: ctx.settle,
    hold: holdPlacedTrait,
    activate: activateEntity,
    isSpawnQuiet,
    isHeard,
    plan,
  });
  const parts = compileParts(plan, site, bound);

  spawners[site.id] = compileFunction(
    ...Object.keys(bound),
    `// ${site.id}
    ${binds}
    return function (ctx${site.params}) {
      var graph = ctx.archetypes, entity = reserve(ctx.entityIndex), eid = entity & ${ENTITY_ID_MASK}, prepared = 0;
      ctx.deferDepth = 1;
      try {
        try {
          ${parts.prepare}
          ${reads}
          ${parts.check}
          ${writes}
          prepared = 0;
          var quiet = ${plan.parts === undefined} && isSpawnQuiet(ctx, archetype), heard = !quiet && isHeard(ctx, entity, plan);
          ${parts.commit}
        } catch (error) {
          ${parts.discard}
          release(ctx, entity);
          throw error;
        }
        if (quiet) activate(ctx.entityIndex, entity); else publish(ctx, entity);
      } catch (error) {
        fail(ctx, error);
      }
      ctx.deferDepth = 0;
      if (ctx.unsettled) settle(ctx);
      return entity;
    };`
  )(...Object.values(bound));
}

/**
 * Whether the plain traits of an entity whose row is written are still to be held. Stamps and a
 * list of watched queries are seen to here, and leave nothing to hold when they are all there is.
 */
function isHeard(ctx: WorldContext, entity: Entity, plan: SpawnPlan) {
  return (
    !isArchetypeQuiet(plan.archetype) &&
    !stampPlacement(ctx, entity, plan) &&
    !(plan.parts === undefined && holdWatchers(ctx, entity, plan))
  );
}

/**
 * Source for the steps of each state, pair and key, as placeWithParts takes them. A refused pair
 * or key is dropped by its name. The plain traits are held for the batch before the parts they
 * are named ahead of.
 */
function compileParts(
  { parts = [], instances, partIndices }: SpawnPlan,
  { values }: SpawnSite,
  bound: Record<string, unknown>
) {
  const sourceAt = (slot: number) => values[partIndices[slot - instances.length]]?.source;
  const prepare: string[] = [];
  const check: string[] = [];
  const commit: string[] = [];
  const holds = instances.map((_, t) => `hold(ctx, instance${t}_);`);
  const holdTraits = (from: number, to: number) =>
    from === to ? '' : `if (heard) { ${holds.slice(from, to).join(' ')} }`;
  let told = 0;
  if (parts.length !== 0) {
    Object.assign(bound, { parts, discardParts, prepareInitialState });
    Object.assign(bound, { preparePairRecord, commitRelationPair, findIdentifierOwners });
  }
  parts.forEach(({ instance, slot, scopeSlot, traitsBefore }, i) => {
    const part = `part${i}`;
    const value = sourceAt(slot);
    const { relation } = instance.context;
    bound[part] = instance;
    commit.push(holdTraits(told, (told = traitsBefore)));
    if (relation !== null) {
      const { exclusive } = relation[$internal];
      prepare.push(
        `if (!preparePairRecord(ctx, entity, ${part}, ${value}, 0)) ${value} = undefined;`
      );
      commit.push(
        `if (${value} !== undefined) commitRelationPair(ctx, ${part}, entity, ${value}.target, ${exclusive}, undefined, ctx.writeBatch);`
      );
    } else if (instance.identifier === undefined) {
      // A state without a value has no record to make.
      if (instance.context.add !== noop) {
        prepare.push(`prepareInitialState(ctx, entity, ${part}, ${value});`);
      }
      // The definition of a machine or an identifier hands over what the source calls of it.
      bound.commitInitialState = instance.context.machine!.commitInitial;
      commit.push(`commitInitialState(ctx, entity, ${part}, ctx.writeBatch);`);
    } else {
      const parent = scopeSlot === -1 ? undefined : sourceAt(scopeSlot);
      const scope = parent === undefined ? 'undefined' : `(${parent} && ${parent}.target)`;
      const { canClaim, take } = instance.context.identifier![$internal];
      Object.assign(bound, { canClaimIdentifier: canClaim, takeIdentifier: take });
      check.push(
        `var owners${i} = findIdentifierOwners(${part}.identifier, ${scope});`,
        `if (!canClaimIdentifier(ctx, entity, ${value}, owners${i} && owners${i}.get(${value}.target))) ${value} = undefined;`
      );
      commit.push(
        `if (${value} !== undefined) takeIdentifier(ctx, entity, ${part}, ${value}, ${scope}, ctx.writeBatch);`
      );
    }
    prepare.push(`prepared = ${i + 1};`);
  });
  commit.push(holdTraits(told, holds.length));
  return {
    prepare: prepare.join('\n'),
    check: check.join('\n'),
    commit: commit.join('\n'),
    discard: parts.length === 0 ? '' : 'discardParts(eid, parts, prepared);',
  };
}

function discardParts(eid: number, parts: SpawnPart[], prepared: number) {
  for (let i = 0; i < prepared; i++) discardPart(eid, parts[i].instance);
}
