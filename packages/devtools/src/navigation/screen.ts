import type { Entity, MachineStateInput, Trait, World } from '@koota/core';
import { getArchetypeName, hasArchetype } from '../archetypes/archetypes';
import { getEntityInfo } from '../entities/entity-info';
import { getPanel } from '../panel/panel';
import { getQueryName, hasQuery } from '../queries/queries';
import { getRecording } from '../systems/recorded';
import { getSystemName } from '../systems/system-info';
import { getTraitName } from '../traits/trait-info';
import { getInspectedWorld } from '../worlds/inspected-world';
import { AppWorlds } from '../worlds/traits';
import { getWorldName } from '../worlds/world-info';
import {
  PicksEntity,
  Screen,
  type ScreenState,
  ShowsArchetype,
  ShowsEntity,
  ShowsQuery,
  ShowsSystem,
  ShowsTrait,
  ShowsWorld,
  ShowsWorlds,
  type Tab,
  tabs,
  Trail,
} from './traits';

// A screen is on the panel, or on an entity of its own once it was left.

export function getScreen(world: World, on = getPanel(world)): ScreenState {
  return Screen.current(world, on)!;
}

/** The screen with what it is about, to enter it again. */
export function readScreen(world: World, on: Entity): MachineStateInput<ScreenState> {
  const screen: Trait = getScreen(world, on);
  const about = world.get(on, screen);
  return (about === undefined ? screen : screen(about)) as MachineStateInput<ScreenState>;
}

/** The tab with the list of what a screen is about. */
function getOwnTab(world: World, on: Entity): Tab {
  const screen = getScreen(world, on);
  const names = Object.keys(tabs) as Tab[];
  return names.find((tab) => (tabs[tab] as readonly Trait[]).includes(screen))!;
}

/** The screens that led here, the last of them at the end. */
export function readTrail(world: World): Entity[] {
  return world.get(getPanel(world), Trail)!.toArray();
}

/**
 * The tab that the screen was reached from, which stays while one page leads to another. Only the
 * page of a world is always in the tab of the world.
 */
export function getTab(world: World): Tab {
  const isPage = (on: Entity) => {
    const screen: Trait = getScreen(world, on);
    const pages = [ShowsEntity, ShowsTrait, ShowsSystem, ShowsArchetype, ShowsQuery];
    return pages.some((page) => page === screen);
  };
  const panel = getPanel(world);
  const start = [...readTrail(world), panel].findLast((on) => !isPage(on));
  return getOwnTab(world, start ?? panel);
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
export function isGone(world: World, on = getPanel(world)): boolean {
  const app = getInspectedWorld(world);
  if (app === undefined) return false;
  switch (getScreen(world, on)) {
    case ShowsWorlds:
      return hasOneWorld(world);
    case ShowsEntity:
      return !app.has(world.get(on, ShowsEntity)!.entity);
    case ShowsTrait:
      return !app.traits.has(world.get(on, ShowsTrait)!.trait);
    case ShowsSystem:
      return !getRecording(world)?.systems.has(world.get(on, ShowsSystem)!.system);
    case ShowsArchetype:
      return !hasArchetype(app, world.get(on, ShowsArchetype)!.archetype);
    case ShowsQuery:
      return !hasQuery(app, world.get(on, ShowsQuery)!.query);
    default:
      return false;
  }
}

/** The last screen on the trail that is still about something. */
export function getLastScreen(world: World): Entity | undefined {
  return readTrail(world).findLast((left) => !isGone(world, left));
}

/** The name of what a screen is about, or of the list that it is. */
function getScreenName(world: World, on: Entity): string {
  const app = getInspectedWorld(world)!;
  switch (getScreen(world, on)) {
    case ShowsWorld:
      return getWorldName(app);
    case ShowsEntity:
      return getEntityInfo(app, world.get(on, ShowsEntity)!.entity).label;
    case ShowsTrait:
      return getTraitName(world.get(on, ShowsTrait)!.trait);
    case ShowsSystem:
      return getSystemName(getRecording(world)!.systems.get(world.get(on, ShowsSystem)!.system)!);
    case ShowsArchetype:
      return getArchetypeName(world.get(on, ShowsArchetype)!.archetype);
    case ShowsQuery:
      return getQueryName(app, world.get(on, ShowsQuery)!.query);
    default: {
      const tab = getOwnTab(world, on);
      return tab[0].toUpperCase() + tab.slice(1);
    }
  }
}

/** What going back leads to, for a screen that was opened from another. */
export function getBackName(world: World): string | null {
  const last = getLastScreen(world);
  return last === undefined ? null : getScreenName(world, last);
}
