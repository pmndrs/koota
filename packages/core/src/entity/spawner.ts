import { isArchetypeQuiet } from '../archetype/graph';
import { stampPlacement } from '../archetype/move';
import { placeRow } from '../archetype/rows';
import { failDefer, settleWorld } from '../command/buffer';
import { compileFunction } from '../compile-function';
import { compileFieldReads, compileFieldWrites } from '../storage/accessors';
import type { Schema } from '../storage/types';
import type { SpawnSite } from '../trait/spawner';
import type { ConfigurableTrait } from '../trait/types';
import type { WorldContext } from '../world/types';
import { releaseUnpublishedEntity } from './destroy';
import { reserveEntity } from './entity-index';
import { ENTITY_ID_MASK } from './handle';
import { holdPlacedTraits } from './placement';
import { publishPlaced } from './spawn';
import { getSpawnPlan, type SpawnPlan } from './spawn-plan';
import type { Entity } from './types';

/**
 * Compiles a spawn whose traits are all in tables into one function that follows the steps of
 * world.spawn and writes the row's columns itself. The archetype, its columns and the values are
 * known by name, so nothing is looked up. The world forgets it with its spawn plans, and keeps
 * false for a spawn that places a trait by entity id.
 */
export function compileSpawner(ctx: WorldContext, site: SpawnSite) {
  // The spawn that led here may have waited, been undone by a hook or ended the world.
  if (ctx.deferDepth !== 0 || ctx.destroyed) return;
  const { spawners } = ctx.spawnPlans;
  // A list that repeats a trait is reduced to a shorter plan, whose values are not the site's.
  const plan = getSpawnPlan(ctx, site.traits.slice() as ConfigurableTrait[]);
  const { archetype, instances, parts } = plan;
  if (
    parts !== undefined ||
    instances.length !== site.traits.length ||
    archetype.instances.length !== instances.length
  ) {
    spawners[site.id] = false;
    return;
  }

  const names = ['reserve', 'place', 'release', 'publish', 'fail', 'settle', 'plan', 'archetype'];
  const bound: unknown[] = [
    reserveEntity,
    placeRow,
    releaseUnpublishedEntity,
    publishSpawner,
    failDefer,
    settleWorld,
    plan,
    archetype,
  ];
  const binds: string[] = [];
  const reads: string[] = [];
  const writes: string[] = [];
  instances.forEach((instance, t) => {
    const schema = instance.schema as Schema;
    const value = site.values[t];
    const tag = `${t}_`;
    names.push(`instance${tag}`, `schema${tag}`, `store${tag}`);
    bound.push(instance, schema, instance.store);
    // A record's fields are taken from the literal. Any other value is read as spawn reads it.
    const known = value === undefined || value.fields !== undefined;
    const given = known && typeof schema !== 'function' ? (value?.fields ?? new Map()) : undefined;
    if (given === undefined) reads.push(`var value${tag} = ${value?.source};`);
    const source = compileFieldReads(schema, tag, given);
    binds.push(source.binds);
    reads.push(source.reads);
    writes.push(compileFieldWrites(schema, tag), `instance${tag}.version++;`);
  });

  spawners[site.id] = compileFunction(
    ...names,
    `// ${site.id}
    ${binds.join('\n')}
    return function (ctx${site.params}) {
      var entity = reserve(ctx.entityIndex), eid = entity & ${ENTITY_ID_MASK};
      ctx.deferDepth = 1;
      try {
        try {
          ${reads.join('\n')}
          var row = place(ctx.archetypes, archetype, entity, eid), id = archetype.id, column, base;
          ${writes.join('\n')}
        } catch (error) {
          release(ctx, entity);
          throw error;
        }
        publish(ctx, entity, plan);
      } catch (error) {
        fail(ctx, error);
      }
      ctx.deferDepth = 0;
      if (ctx.unsettled) settle(ctx);
      return entity;
    };`
  )(...bound);
}

function publishSpawner(ctx: WorldContext, entity: Entity, plan: SpawnPlan) {
  if (!isArchetypeQuiet(plan.archetype) && !stampPlacement(ctx, entity, plan)) {
    holdPlacedTraits(ctx, plan.instances);
  }
  publishPlaced(ctx, entity);
}
