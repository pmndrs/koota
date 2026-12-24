import { createWorld, type World } from '@koota/core';
import { describe, expect, it } from 'vitest';
import {
  IsDevtoolsHighlighting,
  IsDevtoolsHovered,
  IsDevtoolsHovering,
  IsDevtoolsInspecting,
  IsDevtoolsSelected,
  IsDevtoolsSelecting,
} from '../src';
import { createHighlight } from '../src/devtools/state/highlight';
import type { NavEvent } from '../src/devtools/state/nav';

function connectHighlight(world: World) {
  const events: NavEvent[] = [];
  const highlight = createHighlight(world, (event) => events.push(event));
  return { highlight, events, disconnect: highlight.connect() };
}

describe('highlight', () => {
  it('tags the hovered and selected entity, and the world while there is one', () => {
    const world = createWorld();
    const [a, b] = [world.spawn(), world.spawn()];
    const { highlight, events, disconnect } = connectHighlight(world);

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

    disconnect();
    expect([...world.query(IsDevtoolsSelected)]).toEqual([]);
    expect(world.has(IsDevtoolsHighlighting)).toBe(false);
    // The panel knows of its own selection.
    expect(events).toEqual([]);
  });

  it('follows the entity an app tags as hovered', () => {
    const world = createWorld();
    const [a, b] = [world.spawn(), world.spawn()];
    const { highlight } = connectHighlight(world);

    a.add(IsDevtoolsHovered);
    expect(highlight.getPointed()).toBe(a);
    expect(world.has(IsDevtoolsHovering)).toBe(true);

    b.add(IsDevtoolsHovered);
    expect(highlight.getPointed()).toBe(b);
    expect([...world.query(IsDevtoolsHovered)]).toEqual([b]);

    // A row that scrolls away has no say in what the app points at.
    highlight.unhover(b);
    expect(b.has(IsDevtoolsHovered)).toBe(true);

    b.remove(IsDevtoolsHovered);
    highlight.sync();
    expect(highlight.getPointed()).toBeNull();
    expect(world.has(IsDevtoolsHovering)).toBe(false);
  });

  it('opens the entity an app tags as selected and keeps it the only one', () => {
    const world = createWorld();
    const [a, b, c] = [world.spawn(), world.spawn(), world.spawn()];
    const { highlight, events } = connectHighlight(world);

    highlight.select(a);
    b.add(IsDevtoolsSelected);
    expect([...world.query(IsDevtoolsSelected)]).toEqual([b]);
    expect(events).toEqual([{ type: 'open-entity', entity: b }]);

    for (const entity of [a, b, c]) entity.add(IsDevtoolsSelected);
    expect([...world.query(IsDevtoolsSelected)]).toEqual([c]);
    expect(world.has(IsDevtoolsSelecting)).toBe(true);

    c.remove(IsDevtoolsSelected);
    highlight.sync();
    expect(events.at(-1)).toEqual({ type: 'entity-deselected', entity: c });
    expect(world.has(IsDevtoolsSelecting)).toBe(false);
  });

  it('takes over an entity the app selected before the panel was there', () => {
    const world = createWorld();
    const entity = world.spawn(IsDevtoolsSelected);

    const { events } = connectHighlight(world);
    expect(events).toEqual([{ type: 'open-entity', entity }]);
    expect(world.has(IsDevtoolsSelecting)).toBe(true);
  });

  it('lets go of an entity the app destroys', () => {
    const world = createWorld();
    const entity = world.spawn();
    const { highlight } = connectHighlight(world);

    highlight.hover(entity);
    entity.destroy();
    highlight.sync();
    expect(world.has(IsDevtoolsHovering)).toBe(false);
  });

  it('tells the app that it inspects, also after a reset', () => {
    const world = createWorld();
    const { highlight, disconnect } = connectHighlight(world);

    highlight.inspect(true);
    world.reset();
    highlight.sync();
    expect(world.has(IsDevtoolsInspecting)).toBe(true);

    disconnect();
    expect(world.has(IsDevtoolsInspecting)).toBe(false);
  });

  it('keeps following the app after a reset without tagging a reused handle', () => {
    const world = createWorld();
    const { highlight, events } = connectHighlight(world);

    highlight.hover(world.spawn());
    world.reset();
    const [a, b] = [world.spawn(), world.spawn()];
    highlight.sync();
    expect(a.has(IsDevtoolsHovered)).toBe(false);
    expect(world.has(IsDevtoolsHovering)).toBe(false);

    a.add(IsDevtoolsSelected);
    b.add(IsDevtoolsSelected);
    expect([...world.query(IsDevtoolsSelected)]).toEqual([b]);
    expect(events.at(-1)).toEqual({ type: 'open-entity', entity: b });
  });
});
