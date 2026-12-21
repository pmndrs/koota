import { runDeferred } from '../command/buffer';
import { getEntityId } from '../entity/handle';
import type { Entity } from '../entity/types';
import { emitSubscribers } from '../hook/hook';
import { $internal } from '../internal';
import { ensureInlineQuery } from '../query/registry';
import type { QuerySubscriptions } from '../query/types';
import type { Relation } from '../relation/types';
import { holdsTrait } from '../trait/membership';
import type { Trait } from '../trait/types';
import type { World } from '../world/types';
import type { HeldListeners } from './listeners';

/**
 * What the listeners of a world can tell apart: who is alive, who holds each trait that is
 * listened to, and who matches each query that is. A holder of a relation is kept with its
 * targets and a holder of a key with its key, which their listeners are told.
 */
export type Heard = {
  alive: Set<Entity>;
  traits: Map<Entity, unknown>[];
  queries: (Set<Entity> | null)[];
};

/** Reads what the held listeners could tell of the world as it is. */
export function readHeard(world: World, held: HeldListeners): Heard {
  const ctx = world[$internal];
  const index = ctx.entityIndex;
  const entities = index.dense.slice(0, index.aliveCount);
  return {
    alive: new Set(entities),
    traits: held.traits.map(({ trait }) => {
      const holders = new Map<Entity, unknown>();
      const instance = ctx.traitInstances[trait.id];
      if (instance === undefined) return holders;
      const relation = trait[$internal].relation as Relation<Trait> | null;
      const keyed = instance.identifier;
      for (const entity of entities) {
        const eid = getEntityId(entity);
        if (!holdsTrait(ctx, eid, instance)) continue;
        if (relation !== null) holders.set(entity, world.targetsFor(entity, relation));
        else if (keyed !== undefined) holders.set(entity, keyed.targets[eid >>> 10][eid & 1023]);
        else holders.set(entity, true);
      }
      return holders;
    }),
    // Reading a tracking query takes what it has to report, which a load restores as it was.
    queries: held.queries.map(({ parameters }) => {
      const dead = parameters.some(
        (term) =>
          typeof term === 'object' &&
          term !== null &&
          'target' in term &&
          typeof term.target === 'number' &&
          !world.has(term.target as Entity)
      );
      if (dead || ensureInlineQuery(ctx, parameters).isTracking) return null;
      return new Set(world.query(...parameters).toArray());
    }),
  };
}

function tell(subs: QuerySubscriptions | null, from: Set<Entity> | null, not: Set<Entity> | null) {
  if (subs === null || from === null) return;
  for (const entity of from) {
    if (not?.has(entity)) continue;
    for (const callback of subs.keys()) callback(entity);
  }
}

/** The targets or the key a holder has that it lacks on the other side of the load. */
function listOwn(mark: unknown, other: unknown): unknown[] {
  if (mark === true) return other === undefined ? [undefined] : [];
  if (!Array.isArray(mark)) return mark === other ? [] : [mark];
  const others = Array.isArray(other) ? other : [];
  return mark.filter((target) => !others.includes(target));
}

/**
 * Tells the listeners what a load took away, as the removals and destroys it stands for: the
 * exits of each query, the traits each entity holds no more and the entities that are gone. The
 * world holds the loaded state by now, so a listener reads that and not what was removed.
 */
export function reportRemoved(world: World, held: HeldListeners, before: Heard, after: Heard) {
  runDeferred(world[$internal], () => {
    for (let i = 0; i < held.queries.length; i++) {
      tell(held.queries[i].removed, before.queries[i], after.queries[i]);
    }
    for (let i = 0; i < held.traits.length; i++) {
      const hook = held.traits[i].hooks[1];
      if (hook.count === 0) continue;
      for (const [entity, mark] of before.traits[i]) {
        for (const lost of listOwn(mark, after.traits[i].get(entity))) {
          emitSubscribers(hook, entity, lost as never);
        }
      }
    }
    for (const entity of before.alive) {
      if (!after.alive.has(entity)) for (const callback of held.destroy) callback(entity);
    }
  });
}

/**
 * Tells the listeners what a load brought, as the spawns, additions and writes it stands for:
 * the entities that are new, the traits each entity has gained, a change of every record the
 * load wrote and the entries of each query.
 */
export function reportAdded(world: World, held: HeldListeners, before: Heard, after: Heard) {
  runDeferred(world[$internal], () => {
    for (const entity of after.alive) {
      if (!before.alive.has(entity)) for (const callback of held.spawn) callback(entity);
    }
    for (let i = 0; i < held.traits.length; i++) {
      const { trait, hooks } = held.traits[i];
      const [add, , change] = hooks;
      if (add.count === 0 && change.count === 0) continue;
      const context = trait[$internal];
      for (const [entity, mark] of after.traits[i]) {
        const gained = listOwn(mark, before.traits[i].get(entity));
        for (const target of gained) {
          if (add.count !== 0) emitSubscribers(add, entity, target as never);
          if (change.count !== 0) emitSubscribers(change, entity, target as never);
        }
        // An external record is the app's and a tag has none, so a load wrote neither.
        const wrote = mark === true && context.type !== 'tag' && !context.external;
        if (wrote && gained.length === 0 && change.count !== 0) emitSubscribers(change, entity);
      }
    }
    for (let i = 0; i < held.queries.length; i++) {
      tell(held.queries[i].added, after.queries[i], before.queries[i]);
    }
  });
}
