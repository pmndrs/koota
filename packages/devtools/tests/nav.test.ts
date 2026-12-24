import { $internal, createWorld, trait } from '@koota/core';
import { describe, expect, it } from 'vitest';
import {
  getTab,
  INITIAL_NAV,
  isInspecting,
  transition,
  type NavState,
} from '../src/devtools/state/nav';

const world = createWorld();
const otherWorld = createWorld();
const entityA = world.spawn();
const entityB = world.spawn();
const TraitA = trait();
const TraitB = trait();
world.spawn(TraitA);
world.query(TraitA);
world.query(TraitB);
const [archetypeA, archetypeB] = world[$internal].archetypes.nodes;
const [queryA, queryB] = world[$internal].queriesHashMap.values();

const worldList: NavState = { screen: 'world-list' };
const worldDetail: NavState = { screen: 'world-detail', world };
const entityList: NavState = { screen: 'entity-list' };
const entityDetail: NavState = { screen: 'entity-detail', entity: entityA };
const archetypeList: NavState = { screen: 'archetype-list' };
const archetypeDetail: NavState = { screen: 'archetype-detail', archetype: archetypeA };
const traitList: NavState = { screen: 'trait-list' };
const traitDetail: NavState = { screen: 'trait-detail', trait: TraitA };
const queryList: NavState = { screen: 'query-list' };
const queryDetail: NavState = { screen: 'query-detail', query: queryA };
const graph: NavState = { screen: 'graph' };
const everyScreen = [
  worldList,
  worldDetail,
  entityList,
  entityDetail,
  archetypeList,
  archetypeDetail,
  traitList,
  traitDetail,
  queryList,
  queryDetail,
  graph,
];

describe('navigation machine', () => {
  it('starts on the entity list', () => {
    expect(INITIAL_NAV).toEqual(entityList);
    expect(getTab(INITIAL_NAV)).toBe('entities');
  });

  it('lands on the tab home from every screen', () => {
    for (const state of everyScreen) {
      expect(transition(state, { type: 'show-tab', tab: 'worlds' })).toEqual(worldList);
      expect(transition(state, { type: 'show-tab', tab: 'entities' })).toEqual(entityList);
      expect(transition(state, { type: 'show-tab', tab: 'archetypes' })).toEqual(archetypeList);
      expect(transition(state, { type: 'show-tab', tab: 'traits' })).toEqual(traitList);
      expect(transition(state, { type: 'show-tab', tab: 'queries' })).toEqual(queryList);
      expect(transition(state, { type: 'show-tab', tab: 'graph' })).toEqual(graph);
    }
  });

  it('inspects from every screen until something is picked or it is turned off', () => {
    for (const state of everyScreen) {
      const inspecting = transition(state, { type: 'toggle-inspect' });
      expect(isInspecting(inspecting)).toBe(true);
      expect(getTab(inspecting)).toBe('entities');
      expect(transition(inspecting, { type: 'toggle-inspect' })).toEqual(entityList);
      expect(transition(inspecting, { type: 'open-entity', entity: entityA })).toEqual(entityDetail);
      expect(isInspecting(transition(inspecting, { type: 'show-tab', tab: 'traits' }))).toBe(false);
    }
  });

  it('opens a world from every screen and shows the worlds tab', () => {
    for (const state of everyScreen) {
      const next = transition(state, { type: 'open-world', world: otherWorld });
      expect(next).toEqual({ screen: 'world-detail', world: otherWorld });
      expect(getTab(next)).toBe('worlds');
    }
  });

  it('leaves world detail when its world is destroyed', () => {
    expect(transition(worldDetail, { type: 'world-destroyed', world })).toEqual(worldList);
  });

  it('ignores destroyed worlds that are not on screen', () => {
    for (const state of everyScreen) {
      expect(transition(state, { type: 'world-destroyed', world: otherWorld })).toBe(state);
    }
  });

  it('opens an entity from every screen and shows the entities tab', () => {
    for (const state of everyScreen) {
      const next = transition(state, { type: 'open-entity', entity: entityB });
      expect(next).toEqual({ screen: 'entity-detail', entity: entityB });
      expect(getTab(next)).toBe('entities');
    }
  });

  it('opens a trait from every screen and shows the traits tab', () => {
    for (const state of everyScreen) {
      const next = transition(state, { type: 'open-trait', trait: TraitB });
      expect(next).toEqual({ screen: 'trait-detail', trait: TraitB });
      expect(getTab(next)).toBe('traits');
    }
  });

  it('leaves entity detail when its entity is destroyed', () => {
    expect(transition(entityDetail, { type: 'entity-destroyed', entity: entityA })).toEqual(
      entityList
    );
  });

  it('ignores destroyed entities that are not on screen', () => {
    for (const state of everyScreen) {
      expect(transition(state, { type: 'entity-destroyed', entity: entityB })).toBe(state);
    }
  });

  it('leaves entity detail only when the entity on screen is deselected', () => {
    expect(transition(entityDetail, { type: 'entity-deselected', entity: entityA })).toEqual(
      entityList
    );
    for (const state of everyScreen) {
      expect(transition(state, { type: 'entity-deselected', entity: entityB })).toBe(state);
    }
  });

  it('leaves trait detail when its trait is unregistered', () => {
    expect(transition(traitDetail, { type: 'trait-unregistered', trait: TraitA })).toEqual(traitList);
  });

  it('ignores unregistered traits that are not on screen', () => {
    for (const state of everyScreen) {
      expect(transition(state, { type: 'trait-unregistered', trait: TraitB })).toBe(state);
    }
  });

  it('opens an archetype and a query from every screen and shows their tabs', () => {
    for (const state of everyScreen) {
      const archetype = transition(state, { type: 'open-archetype', archetype: archetypeB });
      expect(archetype).toEqual({ screen: 'archetype-detail', archetype: archetypeB });
      expect(getTab(archetype)).toBe('archetypes');

      const query = transition(state, { type: 'open-query', query: queryB });
      expect(query).toEqual({ screen: 'query-detail', query: queryB });
      expect(getTab(query)).toBe('queries');
    }
  });

  it('leaves an archetype or a query only when the one on screen is dropped', () => {
    expect(transition(archetypeDetail, { type: 'archetype-dropped', archetype: archetypeA })).toEqual(
      archetypeList
    );
    expect(transition(queryDetail, { type: 'query-dropped', query: queryA })).toEqual(queryList);
    for (const state of everyScreen) {
      expect(transition(state, { type: 'archetype-dropped', archetype: archetypeB })).toBe(state);
      expect(transition(state, { type: 'query-dropped', query: queryB })).toBe(state);
    }
  });

  it('returns to a list by picking the current tab', () => {
    expect(transition(worldDetail, { type: 'show-tab', tab: 'worlds' })).toEqual(worldList);
    expect(transition(entityDetail, { type: 'show-tab', tab: 'entities' })).toEqual(entityList);
    expect(transition(traitDetail, { type: 'show-tab', tab: 'traits' })).toEqual(traitList);
  });

  it('walks a full round trip through every screen', () => {
    let state = INITIAL_NAV;
    state = transition(state, { type: 'open-entity', entity: entityA });
    state = transition(state, { type: 'open-trait', trait: TraitA });
    expect(state).toEqual(traitDetail);
    state = transition(state, { type: 'open-entity', entity: entityB });
    expect(state).toEqual({ screen: 'entity-detail', entity: entityB });
    state = transition(state, { type: 'show-tab', tab: 'graph' });
    expect(state).toEqual(graph);
    state = transition(state, { type: 'open-entity', entity: entityA });
    expect(state).toEqual(entityDetail);
    state = transition(state, { type: 'entity-destroyed', entity: entityA });
    expect(state).toEqual(entityList);
  });
});
