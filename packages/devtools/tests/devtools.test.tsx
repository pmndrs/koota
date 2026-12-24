import { createWorld, type Entity, getEntityId, identifier, trait } from '@koota/core';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { StrictMode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { IsDevtoolsHovered, IsDevtoolsInspecting, IsDevtoolsSelected } from '../src';
import { Devtools } from '../src/devtools/devtools';
import { getTraitName } from '../src/devtools/model/trait-info';

const Health = trait({ amount: 100, max: 100 });
const IsPlayer = trait();
const Name = identifier();
const WireId = identifier<number>();

const getCount = (tab: string) => Number(screen.getByLabelText(tab).textContent);
const openTab = (tab: string) => fireEvent.click(screen.getByLabelText(tab));

const pressAlt = (code: string) => fireEvent.keyDown(window, { code, altKey: true });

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
    const pill = screen.getByTitle(/^Show Entities/);
    expect(Number(pill.textContent)).toBe(world.entities.length);

    fireEvent.click(pill);
    expect(screen.getByLabelText('Traits')).toBeTruthy();
  });

  it('shows the entity the app selects', () => {
    const world = createWorld();
    const [first, second] = [world.spawn(IsDevtoolsSelected), world.spawn()];
    const getTitle = (entity: Entity) => screen.queryByText(`Entity ${getEntityId(entity)}`);

    // Selected before the panel was there.
    render(<Devtools world={world} />, { wrapper: StrictMode });
    expect(getTitle(first)).toBeTruthy();

    openTab('Traits');
    refresh();
    act(() => second.add(IsDevtoolsSelected));
    expect(getTitle(second)).toBeTruthy();
    expect([...world.query(IsDevtoolsSelected)]).toEqual([second]);

    second.remove(IsDevtoolsSelected);
    refresh();
    expect(getTitle(second)).toBeNull();
    expect(screen.getByText('+ Add')).toBeTruthy();
  });

  it('names an entity by its identifier and finds it by name or id', () => {
    const world = createWorld();
    const kris = world.spawn(WireId(123), Name('kris'));
    const { container } = render(<Devtools world={world} />);

    const search = (text: string) =>
      fireEvent.change(screen.getByPlaceholderText(/^Search/), { target: { value: text } });
    search('nobody');
    expect(screen.getByText('No entities')).toBeTruthy();
    for (const text of ['KRIS', `entity ${getEntityId(kris)}`]) {
      search(text);
      expect(screen.queryByText('No entities')).toBeNull();
    }

    act(() => kris.add(IsDevtoolsSelected));
    expect(screen.getByText('kris', { selector: 'h2, [class*=title]' })).toBeTruthy();
    kris.add(Name('sam'));
    refresh();
    expect(container.textContent).not.toContain('kris');
    expect(container.textContent).toContain('sam');
  });

  it('keeps what is typed in the panel from the app', () => {
    render(<Devtools world={createWorld()} />);
    const onKeyDown = vi.fn();
    window.addEventListener('keydown', onKeyDown);

    fireEvent.keyDown(screen.getByPlaceholderText(/^Search/), { key: 'w' });
    expect(onKeyDown).not.toHaveBeenCalled();
    window.removeEventListener('keydown', onKeyDown);
  });

  it('inspects with a hotkey until an entity is picked in the app', () => {
    const world = createWorld();
    const entity = world.spawn();
    render(<Devtools world={world} defaultOpen={false} />);

    pressAlt('KeyI');
    expect(world.has(IsDevtoolsInspecting)).toBe(true);
    expect(screen.getByPlaceholderText('Click one, Esc to stop')).toBeTruthy();

    act(() => entity.add(IsDevtoolsHovered));
    fireEvent.keyDown(window, { code: 'Escape' });
    expect(world.has(IsDevtoolsInspecting)).toBe(false);
    expect(screen.getByPlaceholderText('Search or Alt+I to inspect')).toBeTruthy();
    expect(entity.has(IsDevtoolsHovered)).toBe(false);

    pressAlt('KeyI');
    act(() => entity.add(IsDevtoolsSelected));
    expect(screen.getByText(`Entity ${getEntityId(entity)}`)).toBeTruthy();
    expect(world.has(IsDevtoolsInspecting)).toBe(false);
  });

  it('minimizes with a hotkey, which ends inspecting', () => {
    const world = createWorld();
    render(<Devtools world={world} />);

    pressAlt('KeyI');
    pressAlt('KeyM');
    expect(screen.queryByText('+ Add')).toBeNull();
    expect(world.has(IsDevtoolsInspecting)).toBe(false);

    pressAlt('KeyM');
    expect(screen.getByText('+ Add')).toBeTruthy();
  });

  it('spawns an entity from the list and destroys it from its page', () => {
    const world = createWorld();
    render(<Devtools world={world} />);
    const before = [...world.entities];

    fireEvent.click(screen.getByText('+ Add'));
    const [spawned] = world.entities.filter((entity) => !before.includes(entity));
    expect(screen.getByText(`Entity ${getEntityId(spawned)}`)).toBeTruthy();

    fireEvent.click(screen.getByText('Destroy'));
    expect(world.has(spawned)).toBe(false);
    expect(screen.queryByText('Destroy')).toBeNull();
    refresh();
    expect(getCount('Entities')).toBe(before.length);
  });

  it('shows how the rows of a world are split between its archetypes', () => {
    const world = createWorld();
    for (let i = 0; i < 5; i++) world.spawn(Health);
    render(<Devtools world={world} />);

    openTab('World');
    expect(screen.getByText(/^\d+ of \d+ rows$/)).toBeTruthy();
    const part = screen.getByLabelText(getTraitName(Health));
    fireEvent.mouseEnter(part);
    expect(screen.getByText(`${getTraitName(Health)}, 5 rows`)).toBeTruthy();

    fireEvent.click(part);
    expect(screen.getByText('amount, max')).toBeTruthy();
    expect(screen.queryByText('Storage')).toBeNull();
  });

  it('shows what a sparse trait has made room for', () => {
    const world = createWorld();
    const Selected = trait({ since: 0 }).setStorage('sparse');
    world.spawn(Selected);
    render(<Devtools world={world} />);

    openTab('World');
    fireEvent.click(screen.getByText('Sparse'));
    expect(screen.getByText('1 of 64').parentElement!.textContent).toContain(getTraitName(Selected));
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
