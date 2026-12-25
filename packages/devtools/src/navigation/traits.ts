import { type Entity, machine, required, type Trait, trait } from '@koota/core';
import type { Archetype } from '../archetypes/archetypes';
import type { Query } from '../queries/queries';

// A list and the page of a world are about the world that the panel inspects. Any other page keeps
// what it is about.

export const ShowsWorlds = trait();
export const ShowsWorld = trait();
export const ShowsEntities = trait();
/** The entity list while the next entity picked in the app opens. */
export const PicksEntity = trait();
export const ShowsEntity = trait({ entity: required<Entity>() });
export const ShowsTraits = trait();
export const ShowsTrait = trait({ trait: required<Trait>() });
export const ShowsArchetypes = trait();
export const ShowsArchetype = trait({ archetype: required<Archetype>() });
export const ShowsQueries = trait();
export const ShowsQuery = trait({ query: required<Query>() });
export const ShowsRelations = trait();

/** The screens of each tab. */
export const tabs = {
  worlds: [ShowsWorlds, ShowsWorld],
  entities: [ShowsEntities, PicksEntity, ShowsEntity],
  traits: [ShowsTraits, ShowsTrait],
  archetypes: [ShowsArchetypes, ShowsArchetype],
  queries: [ShowsQueries, ShowsQuery],
  relations: [ShowsRelations],
} as const;

export type Tab = keyof typeof tabs;

/** The tabs are always there, and the app can select an entity at any time. */
const anywhere = [
  ShowsWorlds,
  ShowsWorld,
  ShowsEntities,
  PicksEntity,
  ShowsEntity,
  ShowsTraits,
  ShowsArchetypes,
  ShowsQueries,
  ShowsRelations,
];

/** The screen of the panel, and the screens each one can lead to. */
export const Screen = machine({
  states: {
    worlds: ShowsWorlds,
    world: ShowsWorld,
    entities: ShowsEntities,
    picker: PicksEntity,
    entity: ShowsEntity,
    traits: ShowsTraits,
    trait: ShowsTrait,
    archetypes: ShowsArchetypes,
    archetype: ShowsArchetype,
    queries: ShowsQueries,
    query: ShowsQuery,
    relations: ShowsRelations,
  },
  initial: ShowsWorlds,
  transitions: {
    worlds: anywhere,
    world: [...anywhere, ShowsTrait, ShowsArchetype],
    entities: anywhere,
    picker: anywhere,
    entity: [...anywhere, ShowsTrait, ShowsArchetype],
    traits: [...anywhere, ShowsTrait],
    trait: [...anywhere, ShowsArchetype],
    archetypes: [...anywhere, ShowsArchetype],
    archetype: [...anywhere, ShowsTrait],
    queries: [...anywhere, ShowsQuery],
    query: [...anywhere, ShowsTrait, ShowsArchetype],
    relations: anywhere,
  },
});

export type ScreenState = (typeof Screen.states)[keyof typeof Screen.states];
