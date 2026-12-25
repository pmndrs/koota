import { createActions, type Entity, type MachineStateInput, type Trait } from '@koota/core';
import type { Archetype } from '../archetypes/archetypes';
import { panelActions } from '../panel/actions';
import { getPanel } from '../panel/panel';
import type { Query } from '../queries/queries';
import { worldActions } from '../worlds/actions';
import { getInspectedWorld } from '../worlds/inspected-world';
import { getWorldEntity } from '../worlds/world-info';
import { getHome, getTab, isAtHome, isGone, isInspecting } from './screen';
import {
  PicksEntity,
  Screen,
  type ScreenState,
  ShowsArchetype,
  ShowsEntity,
  ShowsQuery,
  ShowsTrait,
  ShowsWorld,
  type Tab,
} from './traits';

/**
 * Everywhere the panel can go. Rows, hotkeys and the app call these and never pick a screen
 * themselves, so a thing opens on the same screen whatever led to it.
 */
export const navigationActions = createActions((world) => {
  const { inspect } = worldActions(world);
  const { open: openPanel, toggle: togglePanel } = panelActions(world);

  const enter = (screen: MachineStateInput<ScreenState>) => {
    Screen.enter(world, getPanel(world), screen);
  };

  const showTab = (tab: Tab) => enter(getHome(world, tab));

  /** Leaves a page for the list it belongs to. */
  const close = () => showTab(getTab(world));

  const closeGone = () => {
    if (isGone(world)) close();
  };

  /** A row can be a moment behind the app, so what it opens may be gone already. */
  const open = (page: MachineStateInput<ScreenState>) => {
    enter(page);
    closeGone();
  };

  return {
    showTab,
    close,
    closeGone,

    /** The tab that is already on screen has nowhere to go, so picking it puts the panel away. */
    pickTab: (tab: Tab) => {
      if (isAtHome(world, tab)) togglePanel();
      else showTab(tab);
    },

    /** Has the next entity picked in the app open, or stops that. */
    toggleInspect: () => {
      if (isInspecting(world)) return close();
      openPanel();
      enter(PicksEntity);
    },

    openWorld: (appWorld: Entity) => {
      inspect(appWorld);
      enter(ShowsWorld);
    },

    /** The entity that a world keeps its own traits on is that world. */
    openEntity: (entity: Entity) => {
      const app = getInspectedWorld(world);
      const isWorld = app !== undefined && entity === getWorldEntity(app);
      open(isWorld ? ShowsWorld : ShowsEntity({ entity }));
    },

    openTrait: (trait: Trait) => open(ShowsTrait({ trait })),
    openArchetype: (archetype: Archetype) => open(ShowsArchetype({ archetype })),
    openQuery: (query: Query) => open(ShowsQuery({ query })),
  };
});
