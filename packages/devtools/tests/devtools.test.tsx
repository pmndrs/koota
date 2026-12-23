import { createWorld, trait } from '@koota/core';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Devtools } from '../src/devtools/devtools';
import { getTraitName } from '../src/devtools/model/trait-info';

const Health = trait({ amount: 100 });
const IsPlayer = trait();

const getCount = (tab: string) => Number(screen.getByLabelText(tab).textContent);
const openTab = (tab: string) => fireEvent.click(screen.getByLabelText(tab));

/** Lets the panel catch up with the world. */
const refresh = () => {
  act(() => {
    vi.advanceTimersByTime(100);
  });
};

beforeEach(() => {
  vi.useFakeTimers();
  // jsdom has no layout to observe.
  vi.stubGlobal(
    'ResizeObserver',
    class {
      observe() {}
      unobserve() {}
      disconnect() {}
    }
  );
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('Devtools', () => {
  it('follows the entities and traits of a world', () => {
    const world = createWorld();
    render(<Devtools world={world} />);
    const empty = getCount('Entities');

    const player = world.spawn(Health);
    world.spawn(Health, IsPlayer);
    refresh();
    expect(getCount('Entities')).toBe(empty + 2);

    openTab('Traits');
    expect(screen.getByText(getTraitName(Health))).toBeTruthy();
    expect(screen.getByText(getTraitName(IsPlayer))).toBeTruthy();

    player.destroy();
    refresh();
    expect(getCount('Entities')).toBe(empty + 1);

    world.reset();
    refresh();
    expect(getCount('Entities')).toBe(empty);

    world.destroy();
    refresh();
    expect(getCount('Entities')).toBe(0);
  });

  it('moves on to the next world of a list when the one on screen is destroyed', () => {
    const [first, second] = [createWorld(), createWorld()];
    second.spawn(Health);

    render(<Devtools world={[first, second]} />);
    expect(getCount('World')).toBe(2);
    expect(getCount('Entities')).toBe(first.entities.length);

    first.destroy();
    refresh();
    expect(getCount('World')).toBe(1);
    expect(getCount('Entities')).toBe(second.entities.length);
  });

  it('counts the queries an app runs without adding any', () => {
    const world = createWorld();
    world.spawn(Health);
    render(<Devtools world={world} />);
    for (const tab of ['World', 'Entities', 'Archetypes', 'Traits', 'Queries']) openTab(tab);
    refresh();
    expect(getCount('Queries')).toBe(0);

    world.query(Health);
    refresh();
    expect(getCount('Queries')).toBe(1);
  });

  it('shrinks to the tab on screen when that tab is picked again', () => {
    const world = createWorld();
    render(<Devtools world={world} />);

    openTab('Entities');
    expect(screen.queryByLabelText('Traits')).toBeNull();

    world.spawn();
    refresh();
    const pill = screen.getByTitle('Show Entities');
    expect(Number(pill.textContent)).toBe(world.entities.length);

    fireEvent.click(pill);
    expect(screen.getByLabelText('Traits')).toBeTruthy();
  });

  it('shortens a large count in its tab', () => {
    const world = createWorld();
    for (let i = 0; i < 1234; i++) world.spawn();
    render(<Devtools world={world} />);
    expect(screen.getByLabelText('Entities').textContent).toBe('1.2k');
  });

  it('puts the tabs that do not fit behind a more button', () => {
    const world = createWorld();
    const { unmount } = render(<Devtools world={world} />);
    expect(screen.queryByLabelText('More')).toBeNull();
    unmount();

    // The row is as wide as four of its six tabs.
    vi.spyOn(HTMLElement.prototype, 'offsetWidth', 'get').mockImplementation(function (
      this: HTMLElement
    ) {
      return this.tagName === 'BUTTON' ? 50 : 200;
    });
    render(<Devtools world={world} />);
    openTab('More');
    fireEvent.click(screen.getByText('Relations'));
    expect(screen.getByText('Graph')).toBeTruthy();
  });
});
