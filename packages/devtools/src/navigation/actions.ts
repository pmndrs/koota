import { createActions, type Entity, type MachineStateInput, type Trait } from '@koota/core';
import type { Archetype } from '../archetypes/archetypes';
import { panelActions } from '../panel/actions';
import { getPanel } from '../panel/panel';
import type { Query } from '../queries/queries';
import type { System } from '../systems/recording';
import { worldActions } from '../worlds/actions';
import { getInspectedWorld } from '../worlds/inspected-world';
import { getWorldEntity } from '../worlds/world-info';
import {
  getHome,
  getLastScreen,
  getScreen,
  getStart,
  getTab,
  isAtHome,
  isGone,
  isInspecting,
  readScreen,
  readTrail,
  staysBeside,
} from './screen';
import {
  LeftBy,
  PicksEntity,
  Screen,
  ScreenMemory,
  type ScreenState,
  ShowsArchetype,
  ShowsEntities,
  ShowsEntity,
  ShowsQuery,
  ShowsSystem,
  ShowsTrait,
  ShowsWorld,
  SplitsGraphs,
  type Tab,
} from './traits';

const createNavigation = (isInList: boolean) =>
  createActions((world) => {
    const { inspect } = worldActions(world);
    const { open: openPanel, toggle: togglePanel } = panelActions(world);

    const enter = (screen: MachineStateInput<ScreenState>, memory = new Map<string, unknown>()) => {
      const panel = getPanel(world);
      world.set(panel, ScreenMemory, memory);
      Screen.enter(world, panel, screen);
    };

    /** Goes somewhere that is a start of its own, with no way back from it. */
    const startAt = (screen: MachineStateInput<ScreenState>) => {
      for (const left of readTrail(world)) world.destroy(left);
      enter(screen);
    };

    const showTab = (tab: Tab) => startAt(getHome(world, tab));

    /** Leaves a page for the list of its tab. */
    const close = () => showTab(getTab(world));

    /** Returns to a screen on the trail, as it was left. */
    const returnTo = (last: Entity) => {
      const [screen, memory] = [readScreen(world, last), world.get(last, ScreenMemory)!];
      const trail = readTrail(world);
      for (const left of trail.slice(trail.indexOf(last))) world.destroy(left);
      enter(screen, memory);
    };

    /** Returns to the screen that led to another, past those the app no longer has anything for. */
    const goBack = (from?: Entity) => {
      const last = getLastScreen(world, from);
      if (last === undefined) close();
      else returnTo(last);
    };

    /** Leaves the pages for the list or the world that they started from. */
    const closePages = () => {
      const start = getStart(world);
      if (start !== getPanel(world)) returnTo(start);
    };

    const closeGone = () => {
      if (isGone(world)) goBack();
    };

    /** A row can be a moment behind the app, so what it opens may be gone already. */
    const open = (page: MachineStateInput<ScreenState>) => {
      if (isInList) closePages();
      const panel = getPanel(world);
      const trail = readTrail(world);
      // An app can select one entity after another for as long as it runs. Where it started says
      // which tab it is in.
      if (trail.length === 50) world.destroy(trail[1]);
      // The way back is not to pick another entity in the app.
      const screen = isInspecting(world) ? ShowsEntities : readScreen(world, panel);
      world.spawn(Screen, screen, ScreenMemory(world.get(panel, ScreenMemory)!), LeftBy(panel));

      enter(page);
      closeGone();
    };

    return {
      showTab,
      close,
      closePages,
      closeGone,
      goBack,

      /** The tab that is already on screen has nowhere to go, so picking it puts the panel away. */
      pickTab: (tab: Tab) => {
        if (isAtHome(world, tab)) togglePanel();
        else showTab(tab);
      },

      /** Shows what pages start from as a graph or as rows. A graph that needs all of the room has no page. */
      showGraph: (isGraph: boolean) => {
        const start = getStart(world);
        world.set(start, getScreen(world, start), { isGraph });
        if (isGraph && !staysBeside(world, start)) closePages();
      },

      /** Has a graph share the panel with what is picked in it, or gives it all of the room. */
      splitGraphs: (isSplit: boolean) => {
        if (isSplit) return world.add(getPanel(world), SplitsGraphs);
        world.remove(getPanel(world), SplitsGraphs);
        closePages();
      },

      /** Has the next entity picked in the app open, or stops that. */
      toggleInspect: () => {
        if (isInspecting(world)) return close();
        openPanel();
        startAt(PicksEntity);
      },

      openWorld: (appWorld: Entity) => {
        inspect(appWorld);
        open(ShowsWorld);
      },

      /** The entity that a world keeps its own traits on is that world. */
      openEntity: (entity: Entity) => {
        const app = getInspectedWorld(world);
        const isWorld = app !== undefined && entity === getWorldEntity(app);
        open(isWorld ? ShowsWorld : ShowsEntity({ entity }));
      },

      openTrait: (trait: Trait) => open(ShowsTrait({ trait })),
      openSystem: (system: System) => open(ShowsSystem({ system })),
      openArchetype: (archetype: Archetype) => open(ShowsArchetype({ archetype })),
      openQuery: (query: Query) => open(ShowsQuery({ query })),
    };
  });

/**
 * Everywhere the panel can go. Rows, hotkeys and the app call these and never pick a screen
 * themselves, so a thing opens on the same screen whatever led to it.
 */
export const navigationActions = createNavigation(false);

/** The same from a list, which can be beside its pages. What it opens takes the place of those. */
export const listActions = createNavigation(true);
