import { $internal, type Entity, IsExcluded, type Trait, type World } from '@koota/core';
import type { Revision } from '../changes/revision';
import { type Query, readQueries } from '../queries/queries';
import { devtoolsTraits } from '../tags/traits';
import { compareTraitNames } from '../traits/trait-info';

type TraitInstance = NonNullable<World[typeof $internal]['traitInstances'][number]>;
type TraitHook = TraitInstance['addHook'];

/** The callbacks of an app that run on the same event. */
export interface Hook {
  /** The method that adds one, such as onAdd. */
  name: string;
  count: number;
  /**
   * The entities they follow, each its own, which are targets on a query that names one. Without
   * any they run for every entity.
   */
  entities?: Entity[];
}

/** What has hooks. Without a trait or a query it is the world itself. */
export interface Hooked {
  trait?: Trait;
  query?: Query;
  hooks: Hook[];
}

const isUsed = ({ count }: Hook) => count > 0;
const hasHooks = ({ hooks }: Hooked) => hooks.length > 0;

/** Koota keeps the callbacks of single entities by id, in pages. */
function readFollowed(world: World, name: string, { byEntity }: TraitHook): Hook {
  const { dense, sparse } = world[$internal].entityIndex;
  const entities: Entity[] = [];
  let count = 0;
  byEntity.forEach((page, pageId) =>
    page?.forEach((slot, offset) => {
      if (slot === undefined) return;
      entities.push(dense[sparse[(pageId << 10) | offset]]);
      count += typeof slot === 'function' ? 1 : slot.size;
    })
  );
  return { name, count, entities };
}

function readTransitionHooks({ machine }: TraitInstance): Hook[] {
  if (machine === undefined) return [];
  const followed = [...machine.byEntity];
  return [
    { name: 'onTransition', count: machine.subscribers.size },
    {
      name: 'onTransition',
      count: followed.reduce((sum, [, callbacks]) => sum + callbacks.size, 0),
      entities: followed.map(([entity]) => entity),
    },
  ];
}

export function readTraitHooks(world: World, trait: Trait): Hook[] {
  const instance = world[$internal].traitInstances[trait.id];
  if (instance === undefined) return [];

  const hooks = Object.entries({
    onAdd: instance.addHook,
    onRemove: instance.removeHook,
    onChange: instance.changeHook,
  }).flatMap(([name, hook]) => {
    const every = { name, count: hook.all.size };
    // The React and Svelte hooks follow this tag to hear that an entity is gone.
    return trait === IsExcluded ? [every] : [every, readFollowed(world, name, hook)];
  });
  return [...hooks, ...readTransitionHooks(instance)].filter(isUsed);
}

/** Koota keeps the callbacks of a query that names a target by the id of the target, in pages. */
function readTargetHooks(name: string, { targetShapes }: Query, kind: 'add' | 'remove'): Hook {
  const pages = (targetShapes ?? []).flatMap(({ subscriptions }) => subscriptions ?? []);
  const followed = pages.flatMap((page) => page?.filter((slot) => slot?.[kind]) ?? []);
  return {
    name,
    count: followed.reduce((sum, slot) => sum + slot![kind]!.size, 0),
    entities: [...new Set(followed.map((slot) => slot!.target))],
  };
}

export function readQueryHooks(query: Query): Hook[] {
  return [
    { name: 'onEnter', count: query.addSubscriptions?.size ?? 0 },
    readTargetHooks('onEnter', query, 'add'),
    { name: 'onExit', count: query.removeSubscriptions?.size ?? 0 },
    readTargetHooks('onExit', query, 'remove'),
  ].filter(isUsed);
}

/** Everything with hooks: the world itself, then traits by name, then queries. */
export function readHooked(world: World): Hooked[] {
  const ctx = world[$internal];
  if (ctx.destroyed) return [];
  const traits = [...world.traits].filter((trait) => !devtoolsTraits.has(trait));

  const hooked: Hooked[] = [
    {
      hooks: [
        { name: 'onEntitySpawn', count: ctx.entitySpawnSubscriptions.size },
        { name: 'onEntityDestroy', count: ctx.entityDestroySubscriptions.size },
        { name: 'onTraitRegistered', count: ctx.traitRegisteredSubscriptions.size },
      ].filter(isUsed),
    },
    ...traits
      .map((trait) => ({ trait, hooks: readTraitHooks(world, trait) }))
      .filter(hasHooks)
      .sort((a, b) => compareTraitNames(a.trait, b.trait)),
    ...readQueries(world).map((query) => ({ query, hooks: readQueryHooks(query) })),
  ];
  return hooked.filter(hasHooks);
}

/** Moves when a hook comes or goes, or follows another entity. */
export const hookRevision: Revision = (world) =>
  JSON.stringify(
    readHooked(world).map(({ trait, query, hooks }) => [
      trait?.id ?? query?.hash,
      hooks.map(({ name, count, entities = [] }) => [
        name,
        count,
        // There can be thousands, so they are told apart by one number.
        entities.reduce((hash, entity) => (hash * 31 + entity) | 0, entities.length),
      ]),
    ])
  );
