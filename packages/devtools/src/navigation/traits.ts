import { type Entity, machine, ordered, relation, required, type Trait, trait } from '@koota/core';
import type { Archetype } from '../archetypes/archetypes';
import type { Query } from '../queries/queries';
import type { System } from '../systems/recording';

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
export const ShowsSystems = trait();
export const ShowsSystem = trait({ system: required<System>() });
/** All of them as a graph, or as a list. */
export const ShowsArchetypes = trait({ isGraph: true });
export const ShowsArchetype = trait({ archetype: required<Archetype>() });
export const ShowsQueries = trait();
export const ShowsQuery = trait({ query: required<Query>() });
/** All of them as a graph, or one as a tree. */
export const ShowsRelations = trait({ isGraph: true });
export const ShowsSettings = trait();

/** A graph shares the panel with what was picked in it, when there is room for both. */
export const SplitsGraphs = trait();

/** The screens of each tab: its list, and the pages of what is in it. */
export const tabs = {
  worlds: [ShowsWorlds, ShowsWorld],
  entities: [ShowsEntities, PicksEntity, ShowsEntity],
  traits: [ShowsTraits, ShowsTrait],
  systems: [ShowsSystems, ShowsSystem],
  archetypes: [ShowsArchetypes, ShowsArchetype],
  queries: [ShowsQueries, ShowsQuery],
  relations: [ShowsRelations],
  settings: [ShowsSettings],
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
  ShowsSystems,
  ShowsArchetypes,
  ShowsQueries,
  ShowsRelations,
  ShowsSettings,
];

/** A page can lead to any other, by what it lists or on the way back. */
const fromPage = [...anywhere, ShowsTrait, ShowsSystem, ShowsArchetype, ShowsQuery];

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
    systems: ShowsSystems,
    system: ShowsSystem,
    archetypes: ShowsArchetypes,
    archetype: ShowsArchetype,
    queries: ShowsQueries,
    query: ShowsQuery,
    relations: ShowsRelations,
    settings: ShowsSettings,
  },
  initial: ShowsWorlds,
  transitions: {
    worlds: anywhere,
    world: fromPage,
    entities: anywhere,
    picker: anywhere,
    entity: fromPage,
    traits: [...anywhere, ShowsTrait],
    trait: fromPage,
    systems: [...anywhere, ShowsSystem],
    system: fromPage,
    archetypes: [...anywhere, ShowsArchetype],
    archetype: fromPage,
    queries: [...anywhere, ShowsQuery],
    query: fromPage,
    relations: [...anywhere, ShowsArchetype],
    settings: anywhere,
  },
});

export type ScreenState = (typeof Screen.states)[keyof typeof Screen.states];

/** What a frontend wants back when the panel returns to a screen, such as how far down it was. */
export const ScreenMemory = trait(() => new Map<string, unknown>());

/** From a screen that was left, which is an entity in that state of `Screen`, to the panel. */
export const LeftBy = relation({ exclusive: true });
/** The screens that led to the one on screen, the last of them at the end. */
export const Trail = ordered(LeftBy);
