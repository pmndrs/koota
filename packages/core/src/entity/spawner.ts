import { isArchetypeQuiet } from '../archetype/graph';
import { holdPlacedTrait, stampPlacement } from '../archetype/move';
import { placeRow } from '../archetype/rows';
import { failDefer, settleWorld } from '../command/buffer';
import { compileFunction } from '../compile-function';
import { canClaimIdentifier, findIdentifierOwners, takeIdentifier } from '../identifier/ownership';
import { $internal } from '../internal';
import { commitInitialState, prepareInitialState } from '../machine/transitions';
import { commitRelationPair } from '../relation/pairs';
import { preparePairRecord } from '../relation/records';
import { compileFieldReads, compileFieldWrites, noop } from '../storage/accessors';
import type { Schema } from '../storage/types';
import type { SpawnSite } from '../trait/spawner';
import type { ConfigurableTrait } from '../trait/types';
import type { WorldContext } from '../world/types';
import { releaseUnpublishedEntity } from './destroy';
import { reserveEntity } from './entity-index';
import { ENTITY_ID_MASK } from './handle';
import { discardPart } from './placement';
import { publishPlaced } from './spawn';
import { getSpawnPlan, type SpawnPart, type SpawnPlan } from './spawn-plan';
import type { Entity } from './types';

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
  const bound: Record<string, unknown> = {
    reserve: reserveEntity,
    place: placeRow,
    release: releaseUnpublishedEntity,
    publish: publishPlaced,
    isHeard,
    hold: holdPlacedTrait,
    fail: failDefer,
    settle: settleWorld,
    plan,
    archetype,
  };
  const binds: string[] = [];
  const reads: string[] = [];
  const writes: string[] = [];
  const holds: string[] = [];
  traits.forEach((_, t) => {
    if (partIndices.includes(t)) return;
    const instance = instances[holds.length];
    const schema = instance.schema as Schema;
    const value = values[t];
    const tag = `${t}_`;
    bound[`instance${tag}`] = instance;
    bound[`schema${tag}`] = schema;
    bound[`store${tag}`] = instance.store;
    // A record's fields are taken from the literal. Any other value is read as spawn reads it.
    const known = value === undefined || value.fields !== undefined;
    const given = known && typeof schema !== 'function' ? (value?.fields ?? new Map()) : undefined;
    if (given === undefined) reads.push(`var value${tag} = ${value?.source};`);
    const source = compileFieldReads(schema, tag, given);
    binds.push(source.binds);
    reads.push(source.reads);
    writes.push(compileFieldWrites(schema, tag), `instance${tag}.version++;`);
    holds.push(`hold(ctx, instance${tag});`);
  });
  const parts = compileParts(plan, site, bound, holds);

  spawners[site.id] = compileFunction(
    ...Object.keys(bound),
    `// ${site.id}
    ${binds.join('\n')}
    return function (ctx${site.params}) {
      var entity = reserve(ctx.entityIndex), eid = entity & ${ENTITY_ID_MASK}, prepared = 0;
      ctx.deferDepth = 1;
      try {
        try {
          ${parts.prepare}
          ${reads.join('\n')}
          ${parts.check}
          var row = place(ctx.archetypes, archetype, entity, eid), id = archetype.id, column, base;
          prepared = 0;
          ${writes.join('\n')}
          var heard = isHeard(ctx, entity, plan);
          ${parts.commit}
        } catch (error) {
          ${parts.discard}
          release(ctx, entity);
          throw error;
        }
        publish(ctx, entity);
      } catch (error) {
        fail(ctx, error);
      }
      ctx.deferDepth = 0;
      if (ctx.unsettled) settle(ctx);
      return entity;
    };`
  )(...Object.values(bound));
}

/** Whether anyone is to be told of the plain traits of an entity whose row is written. */
function isHeard(ctx: WorldContext, entity: Entity, plan: SpawnPlan) {
  return !isArchetypeQuiet(plan.archetype) && !stampPlacement(ctx, entity, plan);
}

/**
 * Source for the steps of each state, pair and key, as placeWithParts takes them. A refused pair
 * or key is dropped by its name. The plain traits are held for the batch before the parts they
 * are named ahead of.
 */
function compileParts(
  { parts = [], instances, partIndices }: SpawnPlan,
  { values }: SpawnSite,
  bound: Record<string, unknown>,
  holds: string[]
) {
  const sourceAt = (slot: number) => values[partIndices[slot - instances.length]]?.source;
  const prepare: string[] = [];
  const check: string[] = [];
  const commit: string[] = [];
  const holdTraits = (from: number, to: number) =>
    from === to ? '' : `if (heard) { ${holds.slice(from, to).join(' ')} }`;
  let told = 0;
  if (parts.length !== 0) {
    Object.assign(bound, { parts, discardParts, prepareInitialState, commitInitialState });
    Object.assign(bound, { preparePairRecord, commitRelationPair });
    Object.assign(bound, { findIdentifierOwners, canClaimIdentifier, takeIdentifier });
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
      commit.push(`commitInitialState(ctx, entity, ${part}, ctx.writeBatch);`);
    } else {
      const parent = scopeSlot === -1 ? undefined : sourceAt(scopeSlot);
      const scope = parent === undefined ? 'undefined' : `(${parent} && ${parent}.target)`;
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
