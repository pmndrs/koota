import type { Entity, TagTrait, World } from '@koota/core';
import { trackRevision } from '../changes/revision';
import { readTraitEntities } from '../entities/membership';
import { navigationActions } from '../navigation/actions';
import { isInspecting } from '../navigation/screen';
import { getPanel } from '../panel/panel';
import {
  IsDevtoolsHighlighting,
  IsDevtoolsHovered,
  IsDevtoolsHovering,
  IsDevtoolsInspecting,
  IsDevtoolsSelected,
  IsDevtoolsSelecting,
} from '../tags/traits';
import { AppWorld, Inspects } from '../worlds/traits';
import { isWorldDestroyed } from '../worlds/world-info';
import { getHovered, getSelected } from './highlighted';
import { Connection, IsFollowing, Pointer, PointsFromApp, PointsNowhere } from './traits';

/**
 * What the panel points at and has selected is tagged on the entities of the app, and an app adds
 * the same tags to point the panel at something. At most one entity is hovered and one selected at
 * a time, whoever added the tag.
 */

interface Highlighted {
  hovered?: Entity;
  selected?: Entity;
}

function setTag(app: World, entity: Entity | undefined, tag: TagTrait, on: boolean) {
  if (entity === undefined || !app.has(entity) || app.has(entity, tag) === on) return;
  if (on) app.add(entity, tag);
  else app.remove(entity, tag);
}

/** Moves the tags of the app from the entities that had them, and says on the world itself what is on. */
function moveTags(app: World, from: Highlighted, to: Highlighted, isInspecting: boolean) {
  if (isWorldDestroyed(app)) return;
  if (from.hovered !== to.hovered) setTag(app, from.hovered, IsDevtoolsHovered, false);
  if (from.selected !== to.selected) setTag(app, from.selected, IsDevtoolsSelected, false);
  setTag(app, to.hovered, IsDevtoolsHovered, true);
  setTag(app, to.selected, IsDevtoolsSelected, true);

  const [isHovering, isSelecting] = [to.hovered !== undefined, to.selected !== undefined];
  for (const [tag, on] of [
    [IsDevtoolsInspecting, isInspecting],
    [IsDevtoolsHovering, isHovering],
    [IsDevtoolsSelecting, isSelecting],
    [IsDevtoolsHighlighting, isHovering || isSelecting],
  ] as const) {
    if (on) app.add(tag);
    else app.remove(tag);
  }
}

/** Tags what the panel points at and has selected now, and lets go of what it did before. */
export function tagApp(world: World, before: Highlighted = {}) {
  const followed = world.queryFirst(Connection);
  if (followed === undefined) return;
  const now = { hovered: getHovered(world), selected: getSelected(world) };
  moveTags(world.get(followed, AppWorld)!, before, now, isInspecting(world));
}

function connect(world: World, appWorld: Entity) {
  const app = world.get(appWorld, AppWorld)!;
  if (isWorldDestroyed(app)) return;

  // The hooks also hear of the tags that the panel adds.
  const hover = (entity: Entity) => {
    if (entity === getHovered(world)) return;
    Pointer.enter(world, getPanel(world), PointsFromApp({ entity }));
  };
  const select = (entity: Entity) => {
    if (entity === getSelected(world)) return;
    navigationActions(world).openEntity(entity);
    // The world itself opens on a page of its own and is never selected.
    if (entity !== getSelected(world)) setTag(app, entity, IsDevtoolsSelected, false);
  };
  const stops = [app.onAdd(IsDevtoolsHovered, hover), app.onAdd(IsDevtoolsSelected, select)];
  const stop = () => {
    for (const stop of stops) stop();
  };
  world.add(appWorld, Connection({ stop, hasReset: trackRevision(app, () => 0) }));

  // The app may have tagged something before the panel was there.
  for (const entity of readTraitEntities(app, IsDevtoolsHovered)) hover(entity);
  for (const entity of readTraitEntities(app, IsDevtoolsSelected)) select(entity);
  tagApp(world);
}

/** Takes the hooks and every tag off the world, while it still has its connection. */
export function disconnect(world: World, appWorld: Entity) {
  world.get(appWorld, Connection)!.stop();
  const last = { hovered: getHovered(world), selected: getSelected(world) };
  moveTags(world.get(appWorld, AppWorld)!, last, {}, false);
}

/** Connects to the world that is inspected and to no other. */
export function followInspected(world: World) {
  const panel = getPanel(world);
  const appWorld = world.has(panel, IsFollowing) ? world.targetFor(panel, Inspects) : undefined;
  const followed = world.queryFirst(Connection);
  if (followed === appWorld) return;
  // What the mouse was on is in the world it leaves.
  Pointer.enter(world, panel, PointsNowhere);
  if (followed !== undefined) world.remove(followed, Connection);
  if (appWorld !== undefined) connect(world, appWorld);
}
