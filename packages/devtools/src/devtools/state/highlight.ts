import type { Entity, TagTrait, World } from '@koota/core';
import {
  IsDevtoolsHighlighting,
  IsDevtoolsHovered,
  IsDevtoolsHovering,
  IsDevtoolsInspecting,
  IsDevtoolsSelected,
  IsDevtoolsSelecting,
} from '../../traits';
import { isWorldDestroyed } from '../model/entity-info';
import { readTraitEntities } from '../model/membership';
import { trackRevision } from '../model/revision';
import type { NavEvent } from './nav';

export interface Highlight {
  hover: (entity: Entity) => void;
  unhover: (entity: Entity) => void;
  select: (entity: Entity | null) => void;
  /** Tells the app whether to point at and select what is under the mouse. */
  inspect: (on: boolean) => void;
  /** The entity the app points at, by tagging it as hovered itself. */
  getPointed: () => Entity | null;
  /** Calls back when the app points at another entity. */
  subscribe: (listener: () => void) => () => void;
  /** Follows the tags the app adds. Returns a function that stops and takes every tag away. */
  connect: () => () => void;
  /** Catches up with the tags that are gone and with a reset of the world. */
  sync: () => void;
}

/**
 * Mirrors what the panel points at onto the world as tags an app can query, and follows the same
 * tags when the app adds them. At most one entity is hovered and one selected at a time, and tags
 * on the world itself say whether any is.
 *
 * Rows report enter and leave here, so the tags stay right when a row unmounts mid hover or two
 * overlap. An entity the app selects is sent to the navigation machine, which opens its page.
 */
export function createHighlight(world: World, send: (event: NavEvent) => void): Highlight {
  let pointed: Entity | null = null;
  let isInspecting = false;
  let stops: (() => void)[] = [];
  const listeners = new Set<() => void>();
  const hasReset = trackRevision(world, () => 0);

  const hovered = createSingleTag(world, IsDevtoolsHovered, (entity, _, isFromApp) => {
    pointed = isFromApp ? entity : null;
    tagWorld();
    for (const listener of listeners) listener();
  });

  const selected = createSingleTag(world, IsDevtoolsSelected, (entity, previous, isFromApp) => {
    tagWorld();
    if (!isFromApp) return;
    if (entity !== null) send({ type: 'open-entity', entity });
    else send({ type: 'entity-deselected', entity: previous! });
  });

  const tagWorld = () => {
    if (isWorldDestroyed(world)) return;
    const isHovering = hovered.get() !== null;
    const isSelecting = selected.get() !== null;
    const tags = [
      [IsDevtoolsInspecting, isInspecting],
      [IsDevtoolsHovering, isHovering],
      [IsDevtoolsSelecting, isSelecting],
      [IsDevtoolsHighlighting, isHovering || isSelecting],
    ] as const;
    for (const [tag, on] of tags) {
      if (on) world.add(tag);
      else world.remove(tag);
    }
  };

  const listen = () => {
    if (!isWorldDestroyed(world)) stops = [hovered.listen(), selected.listen()];
  };

  const unhover = (entity: Entity) => {
    // The app lets go of what it points at itself.
    if (entity === hovered.get() && entity !== pointed) hovered.set(null);
  };

  const inspect = (on: boolean) => {
    if (on === isInspecting) return;
    isInspecting = on;
    // The mouse may still be over the entity the app points at.
    if (!on && pointed !== null) hovered.set(null);
    tagWorld();
  };

  const sync = () => {
    hovered.sync();
    selected.sync();
    if (!hasReset() || stops.length === 0) return;
    // A reset drops every hook of the world and every tag on it.
    listen();
    tagWorld();
  };

  return {
    hover: hovered.set,
    unhover,
    select: (entity) => {
      if (entity !== null) unhover(entity);
      selected.set(entity);
    },
    inspect,
    getPointed: () => pointed,
    subscribe: (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    connect: () => {
      listen();
      return () => {
        for (const stop of stops) stop();
        stops = [];
        inspect(false);
        hovered.set(null);
        selected.set(null);
      };
    },
    sync,
  };
}

/**
 * Keeps a tag on one entity at a time, whoever adds it. A hook sees the app add the tag and takes
 * it from the entity that had it, so the app never finds two. Nothing hooks its removal, since that
 * would make the world destroy its entities one by one on reset. `sync` notices it instead.
 */
function createSingleTag(
  world: World,
  tag: TagTrait,
  onMove: (entity: Entity | null, previous: Entity | null, isFromApp: boolean) => void
) {
  let current: Entity | null = null;

  const isTagged = (entity: Entity) => world.has(entity) && world.has(entity, tag);

  const move = (entity: Entity | null, isFromApp: boolean) => {
    if (entity === current) return;
    const previous = current;
    // The hook runs inside add and ignores the entity that is already current.
    current = entity;
    if (previous !== null && isTagged(previous)) world.remove(previous, tag);
    if (entity !== null && world.has(entity)) world.add(entity, tag);
    onMove(entity, previous, isFromApp);
  };

  return {
    get: () => current,
    set: (entity: Entity | null) => move(entity, false),
    listen: () => {
      const stop = world.onAdd(tag, (entity) => move(entity, true));
      for (const entity of readTraitEntities(world, tag)) move(entity, true);
      return stop;
    },
    sync: () => {
      if (current !== null && !isTagged(current)) move(null, true);
    },
  };
}
