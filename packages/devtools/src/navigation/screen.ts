import type { Trait, World } from '@koota/core';
import { hasArchetype } from '../archetypes/archetypes';
import { getPanel } from '../panel/panel';
import { hasQuery } from '../queries/queries';
import { getInspectedWorld } from '../worlds/inspected-world';
import { AppWorlds } from '../worlds/traits';
import {
  PicksEntity,
  Screen,
  type ScreenState,
  ShowsArchetype,
  ShowsEntity,
  ShowsQuery,
  ShowsTrait,
  ShowsWorld,
  ShowsWorlds,
  type Tab,
  tabs,
} from './traits';

export function getScreen(world: World): ScreenState {
  return Screen.current(world, getPanel(world))!;
}

export function getTab(world: World): Tab {
  const screen = getScreen(world);
  const names = Object.keys(tabs) as Tab[];
  return names.find((tab) => (tabs[tab] as readonly Trait[]).includes(screen))!;
}

function hasOneWorld(world: World): boolean {
  return world.get(getPanel(world), AppWorlds)!.length === 1;
}

/** Where a tab leads. A single world leaves nothing to pick, so its page stands in for the list. */
export function getHome(world: World, tab: Tab) {
  return tab === 'worlds' && hasOneWorld(world) ? ShowsWorld : tabs[tab][0];
}

export function isAtHome(world: World, tab: Tab): boolean {
  return getScreen(world) === getHome(world, tab);
}

export function isInspecting(world: World): boolean {
  return getScreen(world) === PicksEntity;
}

/** Whether the app no longer has what the screen is about. */
export function isGone(world: World): boolean {
  const panel = getPanel(world);
  const app = getInspectedWorld(world);
  if (app === undefined) return false;
  switch (getScreen(world)) {
    case ShowsWorlds:
      return hasOneWorld(world);
    case ShowsEntity:
      return !app.has(world.get(panel, ShowsEntity)!.entity);
    case ShowsTrait:
      return !app.traits.has(world.get(panel, ShowsTrait)!.trait);
    case ShowsArchetype:
      return !hasArchetype(app, world.get(panel, ShowsArchetype)!.archetype);
    case ShowsQuery:
      return !hasQuery(app, world.get(panel, ShowsQuery)!.query);
    default:
      return false;
  }
}
