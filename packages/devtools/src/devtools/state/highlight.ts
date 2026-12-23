import type { Entity, TagTrait, World } from '@koota/core';
import {
  IsDevtoolsHighlighting,
  IsDevtoolsHovered,
  IsDevtoolsHovering,
  IsDevtoolsSelected,
  IsDevtoolsSelecting,
} from '../../traits';
import { isWorldDestroyed } from '../model/entity-info';

export interface Highlight {
  hover: (entity: Entity) => void;
  unhover: (entity: Entity) => void;
  select: (entity: Entity | null) => void;
  /** Lets go of entities the app has destroyed since. */
  sync: () => void;
  clear: () => void;
}

/**
 * Mirrors what the panel points at onto the world as tags an app can query. At most one entity is
 * hovered and one selected at a time, and tags on the world itself say whether any is. Rows report
 * enter and leave here, so the tags stay right when a row unmounts mid hover or two overlap.
 */
export function createHighlight(world: World): Highlight {
  let hovered: Entity | null = null;
  let selected: Entity | null = null;

  const isTagged = (entity: Entity | null, tag: TagTrait) =>
    entity !== null && world.has(entity) && world.has(entity, tag);

  const untag = (entity: Entity | null, tag: TagTrait) => {
    if (isTagged(entity, tag)) world.remove(entity!, tag);
  };

  const setWorldTag = (tag: TagTrait, on: boolean) => {
    if (world.has(tag) === on) return;
    if (on) world.add(tag);
    else world.remove(tag);
  };

  const sync = () => {
    // A reset can give the same handle to a new entity, so the tag is what counts.
    if (!isTagged(hovered, IsDevtoolsHovered)) hovered = null;
    if (!isTagged(selected, IsDevtoolsSelected)) selected = null;
    if (isWorldDestroyed(world)) return;
    setWorldTag(IsDevtoolsHovering, hovered !== null);
    setWorldTag(IsDevtoolsSelecting, selected !== null);
    setWorldTag(IsDevtoolsHighlighting, hovered !== null || selected !== null);
  };

  const hover = (entity: Entity | null) => {
    if (entity === hovered) return;
    untag(hovered, IsDevtoolsHovered);
    hovered = entity;
    if (entity !== null && world.has(entity)) world.add(entity, IsDevtoolsHovered);
    sync();
  };

  const select = (entity: Entity | null) => {
    if (entity === selected) return;
    untag(selected, IsDevtoolsSelected);
    selected = entity;
    if (entity !== null && world.has(entity)) {
      untag(entity, IsDevtoolsHovered);
      world.add(entity, IsDevtoolsSelected);
    }
    sync();
  };

  return {
    hover,
    unhover: (entity) => {
      if (entity === hovered) hover(null);
    },
    select,
    sync,
    clear: () => {
      hover(null);
      select(null);
    },
  };
}
