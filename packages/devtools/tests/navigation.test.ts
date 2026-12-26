import {
  $internal,
  createWorld as createAppWorld,
  getEntityId,
  trait,
  type World,
} from '@koota/core';
import { createWorld as createIsolatedWorld } from '@koota/core/src/isolated';
import { describe, expect, it } from 'vitest';
import {
  createWorld,
  listActions,
  navigationActions,
  panelActions,
  runSchedule,
  Screen,
  worldActions,
} from '../src';
import { getBackName, getScreen, getTab, isAtHome } from '../src/navigation/screen';
import { ShowsEntity, tabs, type Tab } from '../src/navigation/traits';
import { getPanel } from '../src/panel/panel';
import { IsOpen } from '../src/panel/traits';
import { getQueryName } from '../src/queries/queries';
import { getTraitName } from '../src/traits/trait-info';
import { getWorldEntity } from '../src/worlds/world-info';
import { AppWorlds } from '../src/worlds/traits';

const Position = trait({ x: 0 });
const { states } = Screen;

/** The devtools with no frontend. */
function openDevtools(...apps: World[]) {
  const world = createWorld(apps);
  const panel = getPanel(world);
  return {
    ...navigationActions(world),
    list: worldActions(world).list,
    listed: () => world.get(panel, AppWorlds)!.toArray(),
    screen: () => getScreen(world),
    tab: () => getTab(world),
    isAtHome: (tab: Tab) => isAtHome(world, tab),
    togglePanel: panelActions(world).toggle,
    backName: () => getBackName(world),
    entity: () => world.get(panel, ShowsEntity)?.entity,
    isOpen: () => world.has(panel, IsOpen),
    tick: () => runSchedule(world),
  };
}

describe('navigation', () => {
  it('starts on the world, or on the list when there are several', () => {
    const app = createAppWorld();
    expect(openDevtools(app).screen()).toBe(states.world);
    expect(openDevtools(app, createAppWorld()).screen()).toBe(states.worlds);
  });

  it('opens each thing on its page and leads back to the list through its tab', () => {
    const app = createAppWorld();
    const entity = app.spawn(Position);
    app.query(Position);
    const [archetype] = app[$internal].archetypes.nodes;
    const [query] = app[$internal].queriesHashMap.values();
    const devtools = openDevtools(app);

    const pages: [Tab, () => void][] = [
      ['entities', () => devtools.openEntity(entity)],
      ['traits', () => devtools.openTrait(Position)],
      ['archetypes', () => devtools.openArchetype(archetype)],
      ['queries', () => devtools.openQuery(query)],
    ];
    for (const [tab, open] of pages) {
      devtools.showTab(tab);
      open();
      expect(devtools.tab()).toBe(tab);
      expect(devtools.isAtHome(tab)).toBe(false);
      devtools.pickTab(tab);
      expect(devtools.screen()).toBe(tabs[tab][0]);
    }
  });

  it('opens the entity of a world as that world', () => {
    const app = createAppWorld();
    const devtools = openDevtools(app);

    devtools.showTab('entities');
    devtools.openEntity(getWorldEntity(app)!);
    expect(devtools.screen()).toBe(states.world);
    expect(devtools.tab()).toBe('worlds');
    // A single world has no list to go back to.
    expect(devtools.isAtHome('worlds')).toBe(true);
  });

  it('leaves a page once the app no longer has what it is about', () => {
    const app = createAppWorld();
    const [entity, other] = [app.spawn(Position), app.spawn(Position)];
    app.query(Position);
    const [query] = app[$internal].queriesHashMap.values();
    const devtools = openDevtools(app);

    devtools.showTab('entities');
    devtools.openEntity(entity);
    other.destroy();
    devtools.tick();
    expect(devtools.entity()).toBe(entity);
    entity.destroy();
    devtools.tick();
    expect(devtools.screen()).toBe(states.entities);
    // Also when it was gone before it opened.
    devtools.openEntity(entity);
    expect(devtools.screen()).toBe(states.entities);

    for (const [tab, open] of [
      ['traits', () => devtools.openTrait(Position)],
      ['queries', () => devtools.openQuery(query)],
    ] as const) {
      app.query(Position);
      devtools.showTab(tab);
      open();
      app.reset();
      devtools.tick();
      expect(devtools.screen()).toBe(tabs[tab][0]);
    }
  });

  it('goes back one screen at a time in the tab it started from, until a tab starts over', () => {
    const app = createAppWorld();
    const entity = app.spawn(Position);
    app.query(Position);
    const [query] = app[$internal].queriesHashMap.values();
    const devtools = openDevtools(app);

    devtools.showTab('queries');
    devtools.openQuery(query);
    expect(devtools.backName()).toBe('Queries');
    devtools.openTrait(Position);
    expect(devtools.backName()).toBe(getQueryName(app, query));
    devtools.openQuery(query);
    devtools.openEntity(entity);
    for (const screen of [states.query, states.trait, states.query, states.queries]) {
      expect(devtools.tab()).toBe('queries');
      devtools.goBack();
      expect(devtools.screen()).toBe(screen);
    }

    devtools.openQuery(query);
    devtools.openEntity(entity);
    devtools.showTab('traits');
    devtools.openTrait(Position);
    devtools.goBack();
    expect(devtools.screen()).toBe(states.traits);
  });

  it('stays on the list beside the pages it opens, which only lead back to each other', () => {
    const app = createAppWorld();
    const [first, second] = [app.spawn(Position), app.spawn(Position)];
    const world = createWorld([app]);
    const pages = navigationActions(world);
    const list = listActions(world);
    panelActions(world).resize({ width: 500, height: 400 });

    pages.showTab('entities');
    list.openEntity(first);
    expect(getBackName(world)).toBeNull();
    pages.openTrait(Position);
    expect(getBackName(world)).toBe(`Entity ${getEntityId(first)}`);
    list.openEntity(second);
    expect(getBackName(world)).toBeNull();
    pages.goBack();
    expect(getScreen(world)).toBe(states.entities);
  });

  it('gives a graph all of the room when it is not split, with a way back to it', () => {
    const app = createAppWorld();
    app.spawn(Position);
    const [first, second] = app[$internal].archetypes.nodes;
    const world = createWorld([app]);
    const { showTab, splitGraphs, showGraph } = navigationActions(world);
    const { openArchetype } = listActions(world);
    panelActions(world).resize({ width: 500, height: 400 });

    showTab('archetypes');
    openArchetype(first);
    expect(getBackName(world)).toBeNull();
    splitGraphs(false);
    expect(getScreen(world)).toBe(states.archetypes);

    openArchetype(first);
    openArchetype(second);
    expect(getBackName(world)).toBe('Archetypes');
    showGraph(true);
    expect(getScreen(world)).toBe(states.archetypes);
    // A list stays beside its pages either way.
    showGraph(false);
    openArchetype(first);
    expect(getBackName(world)).toBeNull();
  });

  it('goes back past what the app no longer has', () => {
    const app = createAppWorld();
    const [first, second] = [app.spawn(Position), app.spawn(Position)];
    const devtools = openDevtools(app);

    devtools.showTab('traits');
    devtools.openTrait(Position);
    devtools.openEntity(first);
    devtools.openEntity(second);
    expect(devtools.backName()).toBe(`Entity ${getEntityId(first)}`);
    first.destroy();
    expect(devtools.backName()).toBe(getTraitName(Position));
    second.destroy();
    devtools.tick();
    expect(devtools.screen()).toBe(states.trait);
  });

  it('leaves a page of one world when it looks into another', () => {
    // Isolated worlds use the same entity ids.
    const [first, second] = [createIsolatedWorld(), createIsolatedWorld()];
    const [entity, other] = [first.spawn(), first.spawn()];
    second.spawn();
    const devtools = openDevtools(first, second);

    devtools.showTab('entities');
    devtools.openEntity(entity);
    devtools.openEntity(other);
    first.destroy();
    devtools.tick();
    expect(devtools.screen()).toBe(states.entities);
    expect(devtools.backName()).toBeNull();

    // The one world that is left is no list.
    devtools.showTab('worlds');
    expect(devtools.screen()).toBe(states.world);
  });

  it('follows the list of worlds an app gives', () => {
    const [a, b, c] = [createAppWorld(), createAppWorld(), createAppWorld()];
    const devtools = openDevtools(a, b);
    const [entityA, entityB] = devtools.listed();

    devtools.openWorld(entityB);
    devtools.list([c, b]);
    expect(devtools.listed()).toHaveLength(2);
    expect(devtools.listed()[1]).toBe(entityB);
    expect(devtools.listed()).not.toContain(entityA);
    expect(devtools.screen()).toBe(states.world);

    devtools.showTab('worlds');
    devtools.list([b]);
    devtools.tick();
    expect(devtools.screen()).toBe(states.world);
  });

  it('inspects until something is picked, it is turned off or the panel is put away', () => {
    const app = createAppWorld();
    const entity = app.spawn();
    const devtools = openDevtools(app);

    devtools.togglePanel();
    devtools.toggleInspect();
    expect(devtools.isOpen()).toBe(true);
    expect(devtools.screen()).toBe(states.picker);
    expect(devtools.tab()).toBe('entities');
    devtools.openEntity(entity);
    expect(devtools.entity()).toBe(entity);
    devtools.goBack();
    expect(devtools.screen()).toBe(states.entities);

    devtools.toggleInspect();
    devtools.toggleInspect();
    expect(devtools.screen()).toBe(states.entities);

    devtools.toggleInspect();
    devtools.togglePanel();
    expect(devtools.isOpen()).toBe(false);
    expect(devtools.screen()).toBe(states.entities);
  });
});
