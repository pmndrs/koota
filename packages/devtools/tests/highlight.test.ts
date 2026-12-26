import { createWorld as createAppWorld, type World } from '@koota/core';
import { describe, expect, it } from 'vitest';
import {
  createWorld,
  highlightActions,
  IsDevtoolsHighlighting,
  IsDevtoolsHovered,
  IsDevtoolsHovering,
  IsDevtoolsInspecting,
  IsDevtoolsSelected,
  IsDevtoolsSelecting,
  navigationActions,
  runSchedule,
  worldActions,
} from '../src';
import { getSelected } from '../src/highlight/highlighted';
import { PointsFromApp } from '../src/highlight/traits';
import { isAtHome } from '../src/navigation/screen';
import type { Tab } from '../src/navigation/traits';
import { getPanel } from '../src/panel/panel';

/** The devtools with no frontend, following the app. */
function openDevtools(...apps: World[]) {
  const world = createWorld(apps);
  const devtools = {
    ...navigationActions(world),
    ...highlightActions(world),
    list: worldActions(world).list,
    isAtHome: (tab: Tab) => isAtHome(world, tab),
    pointed: () => world.get(getPanel(world), PointsFromApp)?.entity,
    selected: () => getSelected(world),
    tick: () => runSchedule(world),
  };
  devtools.follow();
  return devtools;
}

describe('highlight', () => {
  it('tags the hovered and selected entity, and the world while there is one', () => {
    const app = createAppWorld();
    const [a, b] = [app.spawn(), app.spawn()];
    const devtools = openDevtools(app);

    devtools.hover(a);
    devtools.hover(b);
    devtools.unhover(a);
    expect([...app.query(IsDevtoolsHovered)]).toEqual([b]);
    expect(app.has(IsDevtoolsHovering)).toBe(true);

    devtools.openEntity(b);
    expect([...app.query(IsDevtoolsHovered)]).toEqual([]);
    expect([...app.query(IsDevtoolsSelected)]).toEqual([b]);
    expect(app.has(IsDevtoolsHovering)).toBe(false);
    expect(app.has(IsDevtoolsSelecting)).toBe(true);
    expect(app.has(IsDevtoolsHighlighting)).toBe(true);

    devtools.openEntity(a);
    expect([...app.query(IsDevtoolsSelected)]).toEqual([a]);

    devtools.unfollow();
    expect([...app.query(IsDevtoolsSelected)]).toEqual([]);
    expect(app.has(IsDevtoolsHighlighting)).toBe(false);
  });

  it('follows the entity an app tags as hovered', () => {
    const app = createAppWorld();
    const [a, b] = [app.spawn(), app.spawn()];
    const devtools = openDevtools(app);

    a.add(IsDevtoolsHovered);
    expect(devtools.pointed()).toBe(a);
    expect(app.has(IsDevtoolsHovering)).toBe(true);

    b.add(IsDevtoolsHovered);
    expect(devtools.pointed()).toBe(b);
    expect([...app.query(IsDevtoolsHovered)]).toEqual([b]);

    // A row that scrolls away has no say in what the app points at.
    devtools.unhover(b);
    expect(b.has(IsDevtoolsHovered)).toBe(true);

    b.remove(IsDevtoolsHovered);
    devtools.tick();
    expect(devtools.pointed()).toBeUndefined();
    expect(app.has(IsDevtoolsHovering)).toBe(false);
  });

  it('opens the entity an app tags as selected and keeps it the only one', () => {
    const app = createAppWorld();
    const [a, b, c] = [app.spawn(), app.spawn(), app.spawn()];
    const devtools = openDevtools(app);

    devtools.showTab('entities');
    devtools.openEntity(a);
    b.add(IsDevtoolsSelected);
    expect([...app.query(IsDevtoolsSelected)]).toEqual([b]);
    expect(devtools.selected()).toBe(b);

    for (const entity of [a, b, c]) entity.add(IsDevtoolsSelected);
    expect([...app.query(IsDevtoolsSelected)]).toEqual([c]);
    expect(app.has(IsDevtoolsSelecting)).toBe(true);

    c.remove(IsDevtoolsSelected);
    devtools.tick();
    expect(devtools.selected()).toBeUndefined();
    expect(devtools.isAtHome('entities')).toBe(true);
    expect(app.has(IsDevtoolsSelecting)).toBe(false);
  });

  it('takes over an entity the app selected before the panel was there', () => {
    const app = createAppWorld();
    const entity = app.spawn(IsDevtoolsSelected);

    const devtools = openDevtools(app);
    expect(devtools.selected()).toBe(entity);
    expect(app.has(IsDevtoolsSelecting)).toBe(true);
  });

  it('opens the world when the app selects it, which leaves nothing selected', () => {
    const app = createAppWorld();
    const devtools = openDevtools(app);

    devtools.showTab('entities');
    app.add(IsDevtoolsSelected);
    expect(devtools.isAtHome('worlds')).toBe(true);
    expect(app.has(IsDevtoolsSelected)).toBe(false);
  });

  it('lets go of an entity the app destroys', () => {
    const app = createAppWorld();
    const entity = app.spawn();
    const devtools = openDevtools(app);

    devtools.hover(entity);
    entity.destroy();
    devtools.tick();
    expect(app.has(IsDevtoolsHovering)).toBe(false);
  });

  it('tells the app that it inspects, also after a reset', () => {
    const app = createAppWorld();
    const devtools = openDevtools(app);

    devtools.toggleInspect();
    expect(app.has(IsDevtoolsInspecting)).toBe(true);
    app.reset();
    devtools.tick();
    expect(app.has(IsDevtoolsInspecting)).toBe(true);

    devtools.unfollow();
    expect(app.has(IsDevtoolsInspecting)).toBe(false);
  });

  it('keeps following the app after a reset without tagging a reused handle', () => {
    const app = createAppWorld();
    const devtools = openDevtools(app);

    devtools.hover(app.spawn());
    app.reset();
    const [a, b] = [app.spawn(), app.spawn()];
    devtools.tick();
    expect(a.has(IsDevtoolsHovered)).toBe(false);
    expect(app.has(IsDevtoolsHovering)).toBe(false);

    a.add(IsDevtoolsSelected);
    b.add(IsDevtoolsSelected);
    expect([...app.query(IsDevtoolsSelected)]).toEqual([b]);
    expect(devtools.selected()).toBe(b);
  });

  it('takes its tags off a world it no longer looks into', () => {
    const [first, second] = [createAppWorld(), createAppWorld()];
    const [a, b] = [first.spawn(), second.spawn()];
    const devtools = openDevtools(first, second);

    devtools.openEntity(a);
    devtools.list([second]);
    expect(a.has(IsDevtoolsSelected)).toBe(false);
    expect(first.has(IsDevtoolsHighlighting)).toBe(false);

    a.add(IsDevtoolsSelected);
    expect(devtools.selected()).toBeUndefined();
    b.add(IsDevtoolsSelected);
    expect(devtools.selected()).toBe(b);
  });
});
