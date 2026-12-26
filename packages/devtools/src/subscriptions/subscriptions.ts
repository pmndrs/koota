import { $internal, IsExcluded, type Trait, type World } from '@koota/core';
import type { Revision } from '../changes/revision';
import { type Query, readQueries } from '../queries/queries';
import { devtoolsTraits } from '../tags/traits';
import { compareTraitNames } from '../traits/trait-info';

/** The callbacks an app has on one event. */
export interface Subscription {
  /** Named after the method that subscribes to it, so onAdd is add. */
  event: string;
  count: number;
  /** Each callback follows a single entity, and the count is of those entities. */
  perEntity?: boolean;
}

/** What has subscriptions. Without a trait or a query it is the world itself. */
export interface Subscribed {
  trait?: Trait;
  query?: Query;
  subscriptions: Subscription[];
}

const isUsed = ({ count }: Subscription) => count > 0;

export function readTraitSubscriptions(world: World, trait: Trait): Subscription[] {
  const instance = world[$internal].traitInstances[trait.id];
  if (instance === undefined) return [];
  const { addHook, removeHook, changeHook, machine } = instance;

  const subscriptions = [
    { event: 'add', all: addHook.all.size, entities: addHook.entityCount },
    { event: 'remove', all: removeHook.all.size, entities: removeHook.entityCount },
    { event: 'change', all: changeHook.all.size, entities: changeHook.entityCount },
    {
      event: 'transition',
      all: machine?.subscribers.size ?? 0,
      entities: machine?.byEntity.size ?? 0,
    },
  ].flatMap(({ event, all, entities }) => [
    { event, count: all },
    // The React and Svelte hooks follow this tag to hear that an entity is gone.
    { event, count: trait === IsExcluded ? 0 : entities, perEntity: true },
  ]);
  return subscriptions.filter(isUsed);
}

export function readQuerySubscriptions({
  addSubscriptions,
  removeSubscriptions,
}: Query): Subscription[] {
  return [
    { event: 'enter', count: addSubscriptions?.size ?? 0 },
    { event: 'exit', count: removeSubscriptions?.size ?? 0 },
  ].filter(isUsed);
}

/** Everything the app subscribes to: the world itself, then traits by name, then queries. */
export function readSubscribed(world: World): Subscribed[] {
  const ctx = world[$internal];
  if (ctx.destroyed) return [];
  const traits = [...world.traits].filter((trait) => !devtoolsTraits.has(trait));

  const subscribed: Subscribed[] = [
    {
      subscriptions: [
        { event: 'spawn', count: ctx.entitySpawnSubscriptions.size },
        { event: 'destroy', count: ctx.entityDestroySubscriptions.size },
        { event: 'register', count: ctx.traitRegisteredSubscriptions.size },
      ].filter(isUsed),
    },
    ...traits
      .sort(compareTraitNames)
      .map((trait) => ({ trait, subscriptions: readTraitSubscriptions(world, trait) })),
    ...readQueries(world).map((query) => ({
      query,
      subscriptions: readQuerySubscriptions(query),
    })),
  ];
  return subscribed.filter(({ subscriptions }) => subscriptions.length > 0);
}

/** Moves when there are more or fewer subscriptions to anything. */
export const subscriptionRevision: Revision = (world) =>
  JSON.stringify(
    readSubscribed(world).map(({ trait, query, subscriptions }) => [
      trait?.id ?? query?.hash,
      subscriptions,
    ])
  );
