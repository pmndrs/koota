import { createWorld } from '@koota/core';
import { describe, expect, it } from 'vitest';
import {
  IsDevtoolsHighlighting,
  IsDevtoolsHovered,
  IsDevtoolsHovering,
  IsDevtoolsSelected,
  IsDevtoolsSelecting,
} from '../src';
import { createHighlight } from '../src/devtools/state/highlight';

describe('highlight', () => {
  it('tags the hovered and selected entity, and the world while there is one', () => {
    const world = createWorld();
    const [a, b] = [world.spawn(), world.spawn()];
    const highlight = createHighlight(world);

    highlight.hover(a);
    highlight.hover(b);
    highlight.unhover(a);
    expect([...world.query(IsDevtoolsHovered)]).toEqual([b]);
    expect(world.has(IsDevtoolsHovering)).toBe(true);

    highlight.select(b);
    expect([...world.query(IsDevtoolsHovered)]).toEqual([]);
    expect([...world.query(IsDevtoolsSelected)]).toEqual([b]);
    expect(world.has(IsDevtoolsHovering)).toBe(false);
    expect(world.has(IsDevtoolsSelecting)).toBe(true);
    expect(world.has(IsDevtoolsHighlighting)).toBe(true);

    highlight.clear();
    expect([...world.query(IsDevtoolsSelected)]).toEqual([]);
    expect(world.has(IsDevtoolsHighlighting)).toBe(false);
  });

  it('lets go of an entity the app destroys', () => {
    const world = createWorld();
    const entity = world.spawn();
    const highlight = createHighlight(world);

    highlight.hover(entity);
    entity.destroy();
    highlight.sync();
    expect(world.has(IsDevtoolsHovering)).toBe(false);
  });

  it('never tags an entity that reuses a handle after a reset', () => {
    const world = createWorld();
    const highlight = createHighlight(world);

    highlight.hover(world.spawn());
    world.reset();
    const next = world.spawn();
    highlight.sync();
    expect(next.has(IsDevtoolsHovered)).toBe(false);
    expect(world.has(IsDevtoolsHovering)).toBe(false);
  });
});
