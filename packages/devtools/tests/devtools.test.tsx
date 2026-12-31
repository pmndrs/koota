import {
  $internal,
  createChanged,
  createRemoved,
  createWorld,
  type Entity,
  f32,
  getEntityId,
  Global,
  identifier,
  machine,
  Read,
  relation,
  system,
  type Trait,
  trait,
} from '@koota/core';
import {
  act,
  cleanup,
  fireEvent,
  render as renderReact,
  screen,
  within,
} from '@testing-library/react';
import { StrictMode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { replaceableSystem } from '@koota/core/src/system/replace';
import { replaceableTrait } from '@koota/core/src/trait/replace';
import { IsDevtoolsHovered, IsDevtoolsInspecting, IsDevtoolsSelected } from '../src';
import { createDevtools } from '../src/frontends/html';
import { Devtools } from '../src/frontends/react/devtools';
import { cardBox } from '../src/frontends/webgpu/cards';
import type { mountGraph } from '../src/frontends/webgpu/main';
import { Card, Circle } from '../src/frontends/webgpu/traits';
import { graphActions } from '../src/graph/actions';
import { Graph, Node, Revision } from '../src/graph/traits';
import { compareTraitNames, getTraitName } from '../src/traits/trait-info';

/** Stands in for the graph on the GPU, which jsdom has none of, with a button for each node. */
vi.mock('../src/frontends/webgpu/main', () => ({
  mountGraph: ((world, { canvas, onPick }) => {
    const nodes = canvas.parentElement!.appendChild(document.createElement('div'));
    const { hover, preview, moveNode, dropNode } = graphActions(world);
    const draw = () => {
      nodes.replaceChildren();
      for (const node of world.query(Node).toArray()) {
        const {
          label,
          lines = [],
          capacityLabel = '',
          more,
          moreTitle = '',
        } = { ...world.get(node, Circle), ...world.get(node, Card) };
        const rows = world.has(node, Card) ? cardBox(world, node).rows : [];
        const button = nodes.appendChild(document.createElement('button'));
        button.onclick = () => onPick(node);
        button.ondrag = ({ clientX: x, clientY: y }) => moveNode(node, { x, y });
        button.ondragend = dropNode;
        button.onmouseenter = () => {
          hover(node);
          preview();
        };
        button.onmouseleave = () => hover();
        for (const text of [label + capacityLabel, ...lines, ...rows.map(({ name }) => name)])
          button.appendChild(document.createElement('span')).textContent = text;
        if (more) {
          const toggle = nodes.appendChild(document.createElement('button'));
          toggle.setAttribute('aria-label', moreTitle);
          toggle.onclick = () => onPick(node, 'more');
        }
      }
    };
    draw();
    return world.onChange(world.queryFirst(Graph)!, Revision, draw);
  }) satisfies typeof mountGraph,
}));

const Health = trait({ amount: 100, max: 100 });
const IsPlayer = trait();
const Name = identifier();
const WireId = identifier<number>();

/** The panels on the page. */
const panels = new Set<ReturnType<typeof createDevtools>>();
const closeAll = () => {
  for (const panel of panels) panel.unmount();
  panels.clear();
};
/** Puts the panel on the page. */
const render = (...options: Parameters<typeof createDevtools>) => {
  panels.add(createDevtools(...options));
};

const getCount = (tab: string) => Number(screen.getByLabelText(tab).textContent);
/** Picks a tab, from behind the more button when it is not in the row. */
const openTab = (tab: string) => {
  if (!screen.queryByLabelText(tab)) fireEvent.click(screen.getByLabelText('More'));
  fireEvent.click(screen.queryByLabelText(tab) ?? screen.getByText(tab));
};

/** Drags the corner of the panel, which has no size of its own in jsdom. */
function resizeTo(width: number) {
  Object.assign(Element.prototype, { hasPointerCapture: () => true });
  fireEvent.pointerDown(screen.getByLabelText('Resize'), { button: 0, clientX: 0, clientY: 0 });
  fireEvent.pointerMove(window, { clientX: width, clientY: 0 });
  fireEvent.pointerUp(window);
}

/** The block under the title with this label. */
const getFact = (label: string) => screen.getByText(label).parentElement!;

/** A field and its values share a row, which has inputs only while it is edited. */
const row = (name: string) => screen.getByText(name).parentElement!;
const edit = (clicked: HTMLElement, label: string, value: string, key: string) => {
  fireEvent.click(clicked);
  const input = screen.getByLabelText<HTMLInputElement>(label);
  expect(document.activeElement).toBe(input);
  fireEvent.input(input, { target: { value } });
  fireEvent.keyDown(input, { key });
  expect(screen.queryByLabelText(label)).toBeNull();
};

const pressAlt = (code: string) => fireEvent.keyDown(window, { code, altKey: true });

/** Lets the panel catch up with the world. */
const refresh = () => {
  vi.advanceTimersByTime(100);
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
  // Lists only render the rows in view.
  vi.spyOn(Element.prototype, 'clientHeight', 'get').mockReturnValue(500);
});
afterEach(() => {
  cleanup();
  closeAll();
  localStorage.clear();
  sessionStorage.clear();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('Devtools', () => {
  it('follows the entities and traits of a world', () => {
    const world = createWorld();
    render(world);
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

  it('counts the world itself among the entities that hold a trait', () => {
    const world = createWorld();
    world.add(IsPlayer);
    world.spawn(IsPlayer);
    render(world);
    openTab('Traits');
    const row = screen.getByText(getTraitName(IsPlayer)).closest('[role=button]')!;
    expect(row.textContent).toMatch(/2$/);
  });

  it('moves on to the next world of a list when the one on screen is destroyed', () => {
    const [first, second] = [createWorld(), createWorld()];
    second.spawn(Health);

    render([first, second]);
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
    render(world);
    for (const tab of ['Entities', 'Archetypes', 'Traits', 'World', 'Queries']) openTab(tab);
    refresh();
    expect(getCount('Queries')).toBe(0);

    world.query(Health);
    refresh();
    expect(getCount('Queries')).toBe(1);
  });

  it('shrinks to the tab on screen when that tab is picked again', () => {
    const world = createWorld();
    render(world);

    openTab('Entities');
    expect(screen.getByLabelText('Traits')).toBeTruthy();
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
    render(world);
    expect(getTitle(first)).toBeTruthy();

    openTab('Traits');
    refresh();
    second.add(IsDevtoolsSelected);
    refresh();
    expect(getTitle(second)).toBeTruthy();
    expect([...world.query(IsDevtoolsSelected)]).toEqual([second]);

    second.remove(IsDevtoolsSelected);
    refresh();
    expect(getTitle(second)).toBeNull();
    // Back on the list of the tab it was selected from.
    expect(screen.getByLabelText('Filter traits')).toBeTruthy();
  });

  it('filters traits from a sheet that stays open while values are picked', () => {
    const world = createWorld();
    world.spawn(IsPlayer);
    world.spawn(Health).destroy();
    render(world);
    openTab('Traits');

    fireEvent.click(screen.getByLabelText('Filter traits'));
    fireEvent.click(screen.getByRole('button', { name: /^tag/, pressed: false }));
    expect(screen.queryByText(getTraitName(Health))).toBeNull();
    expect(screen.getByText(getTraitName(IsPlayer))).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: /struct of arrays/, pressed: false }));
    expect(screen.getByText(getTraitName(Health))).toBeTruthy();

    // No entity has it any more.
    fireEvent.click(screen.getByRole('button', { name: /hide unused/, pressed: false }));
    expect(screen.queryByText(getTraitName(Health))).toBeNull();
    fireEvent.click(screen.getByText('clear'));
    expect(screen.getByText(getTraitName(Health))).toBeTruthy();
  });

  it('greys out traits and queries that have had no entities for a while', () => {
    const world = createWorld();
    const [player] = [world.spawn(IsPlayer), world.spawn(Health)];
    world.query(IsPlayer);
    world.query(Health);
    render(world);
    const isGrey = (trait: Trait) => /quiet/.test(screen.getByText(getTraitName(trait)).className);

    openTab('Traits');
    player.destroy();
    refresh();
    // It can be back in a moment.
    expect([IsPlayer, Health].map(isGrey)).toEqual([false, false]);
    vi.advanceTimersByTime(3000);
    expect([IsPlayer, Health].map(isGrey)).toEqual([true, false]);

    openTab('Queries');
    expect([IsPlayer, Health].map(isGrey)).toEqual([true, false]);
    world.spawn(IsPlayer);
    refresh();
    expect([IsPlayer, Health].map(isGrey)).toEqual([false, false]);
  });

  it('filters queries by what they look for and hides those that find nothing', () => {
    const world = createWorld();
    const Changed = createChanged();
    world.spawn(Health);
    world.query(Health);
    world.query(IsPlayer);
    world.query(Changed(Health));
    // Finds no entities, so it is left out.
    world.query(Global(Health));
    render(world);
    openTab('Queries');
    expect(getCount('Queries')).toBe(3);
    const [health, player] = [getTraitName(Health), getTraitName(IsPlayer)];
    const isListed = (name: string) => screen.queryByText(name) !== null;
    const listed = () => [health, player, `Changed(${health})`].map(isListed);

    fireEvent.click(screen.getByLabelText('Filter queries'));
    fireEvent.click(screen.getByRole('button', { name: /^changes/ }));
    expect(listed()).toEqual([false, false, true]);
    fireEvent.click(screen.getByRole('button', { name: /^entities/ }));
    expect(listed()).toEqual([true, true, true]);

    fireEvent.click(screen.getByText('clear'));
    fireEvent.click(screen.getByRole('button', { name: /hide empty/ }));
    expect(isListed(health)).toBe(true);
    expect(isListed(player)).toBe(false);
  });

  it('opens a filter at its button in a larger panel, where a click outside closes it', () => {
    const world = createWorld();
    world.spawn(IsPlayer);
    render(world);
    openTab('Traits');
    resizeTo(400);

    fireEvent.click(screen.getByLabelText('Filter traits'));
    const tag = screen.getByRole('button', { name: /^tag/, pressed: false });
    fireEvent.pointerDown(tag);
    fireEvent.click(tag);
    expect(screen.getByText('clear')).toBeTruthy();
    fireEvent.pointerDown(screen.getByText(getTraitName(IsPlayer)));
    expect(screen.queryByText('clear')).toBeNull();
  });

  it('names an entity by its identifier and finds it by name or id', () => {
    const world = createWorld();
    const kris = world.spawn(WireId(123), Name('kris'));
    render(world);
    openTab('Entities');

    const search = (text: string) =>
      fireEvent.input(screen.getByPlaceholderText(/^Search/), { target: { value: text } });
    search('nobody');
    expect(screen.getByText('No entities')).toBeTruthy();
    fireEvent.click(screen.getByLabelText('Clear'));
    expect(screen.queryByText('No entities')).toBeNull();
    expect(screen.queryByLabelText('Clear')).toBeNull();
    for (const text of ['KRIS', `entity ${getEntityId(kris)}`]) {
      search(text);
      expect(screen.queryByText('No entities')).toBeNull();
    }

    kris.add(IsDevtoolsSelected);
    refresh();
    expect(screen.getByText('kris', { selector: 'h2, [class*=title]' })).toBeTruthy();
    kris.add(Name('sam'));
    refresh();
    expect(document.body.textContent).not.toContain('kris');
    expect(document.body.textContent).toContain('sam');
  });

  it('edits the fields of a trait', () => {
    const world = createWorld();
    const Ship = trait({ speed: 1, isFiring: false, position: [1, 2, 3] });
    const ship = world.spawn(Ship, IsDevtoolsSelected);
    render(world);
    fireEvent.click(screen.getByText(getTraitName(Ship), { selector: '[aria-expanded] *' }));

    edit(row('speed'), 'speed', '2.5', 'Enter');
    edit(row('speed'), 'speed', '9', 'Escape');
    edit(row('speed'), 'speed', 'fast', 'Enter');
    edit(within(row('position')).getByText('2'), 'position 1', '-4', 'Enter');
    // It opens to a line for each value.
    fireEvent.click(screen.getByText('position'));
    edit(screen.getByText('2', { selector: '[class*=fields] *' }), '2', '8.123456', 'Enter');
    fireEvent.click(screen.getByRole('checkbox', { name: 'isFiring' }));
    expect(ship.get(Ship)).toEqual({ speed: 2.5, isFiring: true, position: [1, -4, 8.123456] });

    // Follows the app.
    ship.set(Ship, { speed: 7 });
    refresh();
    expect(within(row('speed')).getByText('7')).toBeTruthy();
  });

  it('edits the values of a table that an entity owns but not how many rows it has', () => {
    const Cells = trait([{ heat: f32(0) }]);
    const world = createWorld();
    const cells = world.spawn(Cells, IsDevtoolsSelected).get(Cells)!;
    cells.resize(3);
    render(world);
    fireEvent.click(screen.getByText(getTraitName(Cells), { selector: '[aria-expanded] *' }));

    fireEvent.click(within(row('count')).getByText('3'));
    expect(screen.queryByLabelText('count')).toBeNull();
    fireEvent.click(screen.getByText('columns'));
    fireEvent.click(screen.getByText('heat'));
    edit(screen.getByText('2', { selector: '[class*=fields] *' }), '2', '0.5', 'Enter');
    expect(cells.columns.heat[2]).toBe(0.5);
  });

  it('shows what the fields of a trait start as, which cannot be edited', () => {
    const Ship = trait({ speed: f32(1.5), position: [1, 2, 3], crew: () => [] });
    const world = createWorld();
    world.spawn(Ship);
    render(world);
    openTab('Traits');
    fireEvent.click(screen.getByText(getTraitName(Ship)));

    expect(row('position').textContent).toBe('position123');
    expect(row('crew').textContent).toBe('crewfn()');
    fireEvent.click(within(row('speed')).getByText('1.5'));
    expect(screen.queryByLabelText('speed')).toBeNull();
  });

  it('shows what a row starts as for a trait that gives each entity a table', () => {
    const Cells = trait([{ heat: f32(0.5), flow: f32([1, 2]) }]);
    const world = createWorld();
    world.spawn(Cells);
    render(world);
    openTab('Traits');
    fireEvent.click(screen.getByText(getTraitName(Cells)));

    expect(screen.getByText('type').parentElement!.textContent).toBe('typetable');
    screen.getByText('Row schema');
    expect(row('heat').textContent).toBe('heat0.5');
    expect(row('flow').textContent).toBe('flow12');
  });

  it('keeps the place of a trait that comes and goes', () => {
    const world = createWorld();
    const Shield = trait({ strength: 5 });
    const ship = world.spawn(Health, Shield, IsDevtoolsSelected);
    render(world);
    const getName = () => screen.queryByText(getTraitName(Shield), { selector: '[aria-expanded] *' });
    fireEvent.click(getName()!);

    // An edit that is under way when it goes has nowhere to go.
    fireEvent.click(row('strength'));
    const input = screen.getByLabelText<HTMLInputElement>('strength');
    fireEvent.input(input, { target: { value: '9' } });
    ship.remove(Shield);
    refresh();
    fireEvent.keyDown(input, { key: 'Enter' });
    expect(input.value).toBe('5');
    expect(ship.has(Shield)).toBe(false);
    ship.add(Shield({ strength: 6 }));
    vi.advanceTimersByTime(3000);
    expect(within(row('strength')).getByText('6')).toBeTruthy();

    ship.remove(Shield);
    vi.advanceTimersByTime(3000);
    expect(getName()).toBeNull();

    // One that is removed here goes right away.
    ship.add(Shield);
    refresh();
    fireEvent.click(within(getName()!.closest('[role=button]')!).getByLabelText('Remove trait'));
    expect(getName()).toBeNull();
  });

  it('replaces and removes the targets of a relation, which goes with the last one', () => {
    const world = createWorld();
    const ChildOf = relation({ exclusive: true });
    const Label = identifier({ scope: ChildOf });
    const Holds = relation({ store: { amount: 0 } });
    const [gold, wood, iron] = ['gold', 'wood', 'iron'].map((name) => world.spawn(Name(name)));
    const chest = world.spawn(Label('chest'), ChildOf(gold), IsDevtoolsSelected);
    chest.add(Holds(gold, { amount: 5 }), Holds(wood));
    world.spawn(Label('chest'), ChildOf(iron));
    render(world);
    const open = (trait: Trait) =>
      fireEvent.click(screen.getByText(getTraitName(trait), { selector: '[aria-expanded] *' }));
    const press = (name: string, action: string) =>
      fireEvent.click(within(row(name)).getByLabelText(action));

    // Another entity that is not a target yet takes over the data.
    open(Holds[$internal].trait);
    press('gold', 'Replace target');
    expect(screen.getAllByText('wood')).toHaveLength(1);
    fireEvent.click(screen.getByText('iron'));
    refresh();
    expect(chest.targetsFor(Holds)).toEqual([iron, wood]);
    expect(chest.get(Holds(iron))).toEqual({ amount: 5 });

    press('iron', 'Remove target');
    refresh();
    expect(screen.queryByText('iron')).toBeNull();
    press('wood', 'Remove target');
    expect(chest.has(Holds('*'))).toBe(false);
    expect(screen.queryByText(getTraitName(Holds[$internal].trait))).toBeNull();

    // There is another chest under the iron.
    open(ChildOf[$internal].trait);
    press('gold', 'Replace target');
    expect(screen.queryByText('iron')).toBeNull();
    fireEvent.click(screen.getByText('wood'));
    expect(chest.targetFor(ChildOf)).toBe(wood);
  });

  it('opens a large array a hundred values at a time', () => {
    const world = createWorld();
    const Heights = trait(() => new Float32Array(16_000).fill(1));
    const map = world.spawn(Heights, IsDevtoolsSelected);
    render(world);
    fireEvent.click(screen.getByText(getTraitName(Heights), { selector: '[aria-expanded] *' }));

    expect(screen.getByText('0 … 9999')).toBeTruthy();
    fireEvent.click(screen.getByText('10000 … 15999'));
    fireEvent.click(screen.getByText('15900 … 15999'));
    expect(screen.getByText('15900')).toBeTruthy();
    expect(screen.queryByText('10000')).toBeNull();

    edit(row('15999'), '15999', '2', 'Enter');
    expect(map.get(Heights)![15_999]).toBe(2);
  });

  it('follows the state of a machine', () => {
    const world = createWorld();
    const [Idle, Running] = [trait(), trait()];
    const Gait = machine({ states: { Idle, Running }, initial: Idle });
    const horse = world.spawn(Gait, IsDevtoolsSelected);
    render(world);
    const getState = () => screen.getByText('fsm').parentElement!.textContent;
    expect(getState()).toContain('Idle');

    Gait.enter(world, horse, Running);
    refresh();
    expect(getState()).toContain('Running');
  });

  it('leaves out what a machine does not allow', () => {
    const world = createWorld();
    const [Red, Green, Yellow] = [trait(), trait(), trait()];
    const Light = machine({
      states: { Red, Green, Yellow },
      initial: Red,
      transitions: { Red: [Green], Green: [Yellow], Yellow: [Red] },
    });
    Light.enter(world, world.spawn(Light), Green);
    const yellow = world.spawn(Light);
    Light.enter(world, yellow, Green);
    Light.enter(world, yellow, Yellow);
    const light = world.spawn(Light, IsDevtoolsSelected);
    render(world);

    // It can be removed as a whole, but is never without a state.
    const getRow = (trait: Trait) => screen.getByText(getTraitName(trait)).parentElement!;
    expect(within(getRow(Light as unknown as Trait)).getByLabelText('Remove trait')).toBeTruthy();
    expect(within(getRow(Red)).queryByLabelText('Remove trait')).toBeNull();

    fireEvent.click(screen.getByLabelText('Add trait'));
    fireEvent.click(getRow(Yellow));
    expect(Light.current(world, light)).toBe(Red);
    fireEvent.click(getRow(Green));
    expect(Light.current(world, light)).toBe(Green);
  });

  it('edits the key of an identifier, which stays as it was when another entity has the new one', () => {
    const world = createWorld();
    const kris = world.spawn(Name('kris'), IsDevtoolsSelected);
    const sam = world.spawn(Name('sam'));
    render(world);
    const name = getTraitName(Name[$internal].trait);
    fireEvent.click(screen.getByText(name, { selector: '[aria-expanded] *' }));

    edit(row('key'), 'key', 'ada', 'Enter');
    expect(world.lookup(Name('ada'))).toBe(kris);
    refresh();
    expect(document.body.textContent).not.toContain('kris');

    edit(row('key'), 'key', 'sam', 'Enter');
    expect(world.lookup(Name('sam'))).toBe(sam);
    expect(world.lookup(Name('ada'))).toBe(kris);
  });

  it('gives an entity a key that no other one has', () => {
    const world = createWorld();
    const sam = world.spawn(Name('sam'));
    const other = world.spawn(IsDevtoolsSelected);
    render(world);

    fireEvent.click(screen.getByLabelText('Add trait'));
    fireEvent.click(screen.getByText(getTraitName(Name[$internal].trait)));
    const pick = (key: string) => {
      fireEvent.input(screen.getByPlaceholderText('Key'), { target: { value: key } });
      fireEvent.click(screen.getByText(key, { selector: '[class] *' }));
    };
    pick('sam');
    expect(screen.getByText('taken')).toBeTruthy();
    expect(world.lookup(Name('sam'))).toBe(sam);
    pick('ada');
    expect(world.lookup(Name('ada'))).toBe(other);
  });

  it('gives a number as the key when an identifier uses numbers within a scope', () => {
    const ChildOf = relation({ exclusive: true });
    const Slot = identifier<number>({ scope: ChildOf });
    const world = createWorld();
    const parent = world.spawn();
    world.spawn(ChildOf(parent), Slot(1));
    const child = world.spawn(ChildOf(parent), IsDevtoolsSelected);
    render(world);

    fireEvent.click(screen.getByLabelText('Add trait'));
    fireEvent.click(screen.getByText(getTraitName(Slot[$internal].trait)));
    fireEvent.input(screen.getByPlaceholderText('Key'), { target: { value: '2' } });
    fireEvent.click(screen.getByText('2', { selector: '[class] *' }));
    expect(world.lookup(parent, Slot(2))).toBe(child);
  });

  it('keeps what is typed in the panel from the app', () => {
    render(createWorld());
    openTab('Entities');
    const onKeyDown = vi.fn();
    window.addEventListener('keydown', onKeyDown);

    fireEvent.keyDown(screen.getByPlaceholderText(/^Search/), { key: 'w' });
    expect(onKeyDown).not.toHaveBeenCalled();
    window.removeEventListener('keydown', onKeyDown);
  });

  it('inspects with a hotkey until an entity is picked in the app', () => {
    const world = createWorld();
    const entity = world.spawn();
    render(world, { defaultOpen: false });

    pressAlt('KeyI');
    expect(world.has(IsDevtoolsInspecting)).toBe(true);
    expect(screen.getByPlaceholderText('Click one, Esc to stop')).toBeTruthy();

    entity.add(IsDevtoolsHovered);
    refresh();
    fireEvent.keyDown(window, { code: 'Escape' });
    expect(world.has(IsDevtoolsInspecting)).toBe(false);
    expect(screen.getByPlaceholderText('Search or Alt+I to inspect')).toBeTruthy();
    expect(entity.has(IsDevtoolsHovered)).toBe(false);

    pressAlt('KeyI');
    entity.add(IsDevtoolsSelected);
    refresh();
    expect(screen.getByText(`Entity ${getEntityId(entity)}`)).toBeTruthy();
    expect(world.has(IsDevtoolsInspecting)).toBe(false);
  });

  it('minimizes with a hotkey, which ends inspecting', () => {
    const world = createWorld();
    render(world);

    pressAlt('KeyI');
    pressAlt('KeyM');
    expect(screen.queryByLabelText('Spawn entity')).toBeNull();
    expect(world.has(IsDevtoolsInspecting)).toBe(false);

    pressAlt('KeyM');
    expect(screen.getByLabelText('Spawn entity')).toBeTruthy();
  });

  it('spawns an entity from the list and destroys it from its page', () => {
    const world = createWorld();
    render(world);
    const before = [...world.entities];

    openTab('Entities');
    fireEvent.click(screen.getByLabelText('Spawn entity'));
    const [spawned] = world.entities.filter((entity) => !before.includes(entity));
    expect(screen.getByText(`Entity ${getEntityId(spawned)}`)).toBeTruthy();

    fireEvent.click(screen.getByLabelText('Destroy entity'));
    expect(world.has(spawned)).toBe(false);
    expect(screen.queryByLabelText('Destroy entity')).toBeNull();
    refresh();
    expect(getCount('Entities')).toBe(before.length);
  });

  it('shows all of a text that is cut once the mouse rests on it', () => {
    const world = createWorld();
    const Canvas = trait({ label: 'the canvas of the frame rate panel' });
    world.spawn(Canvas, IsDevtoolsSelected);
    render(world);
    fireEvent.click(screen.getByText(getTraitName(Canvas), { selector: '[aria-expanded] *' }));
    // jsdom has no layout, so nothing is ever cut.
    vi.spyOn(HTMLElement.prototype, 'scrollWidth', 'get').mockReturnValue(100);

    const value = screen.getByText('"the canvas of the frame rate panel"');
    fireEvent.mouseEnter(value);
    fireEvent.mouseMove(value);
    const isShown = () => screen.queryByText('the canvas of the frame rate panel') !== null;
    vi.advanceTimersByTime(300);
    expect(isShown()).toBe(false);
    vi.advanceTimersByTime(200);
    expect(isShown()).toBe(true);
  });

  it('leads from an entity to its archetype', () => {
    const world = createWorld();
    const entity = world.spawn(Health, IsDevtoolsSelected);
    world.spawn(Health);
    render(world);
    expect(within(getFact('id')).getByText(getEntityId(entity))).toBeTruthy();

    entity.add(IsPlayer);
    refresh();
    fireEvent.click(screen.getByTitle(`${getTraitName(Health)}, ${getTraitName(IsPlayer)}`));
    expect(within(getFact('rows')).getByText('1')).toBeTruthy();
  });

  it('shows the archetypes an entity moves between by the traits they add', () => {
    const world = createWorld();
    const [Shield, IsWalking, IsRunning] = [trait(), trait(), trait()];
    const entity = world.spawn(Health, IsDevtoolsSelected);
    render(world);
    const [health, shield, walking, running] = [Health, Shield, IsWalking, IsRunning].map(
      getTraitName
    );
    const getSteps = () =>
      [...screen.getByText('Archetype').closest('[role=button]')!.parentElement!.children]
        .slice(1)
        .map((step) => step.textContent);

    // Each has the number of its entities.
    expect(getSteps()).toEqual([`${health}1`]);
    entity.add(Shield);
    refresh();
    expect(getSteps()).toEqual([`${health}0`, `${shield}1`]);
    entity.remove(Shield);
    refresh();
    expect(getSteps()).toEqual([`${health}1`, `${shield}0`]);
    const title = [Health, Shield].sort(compareTraitNames).map(getTraitName).join(', ');
    fireEvent.click(screen.getByTitle(title));
    expect(within(getFact('rows')).getByText('0')).toBeTruthy();

    // None of these holds only what they share.
    const walker = world.spawn(Health, IsWalking, IsDevtoolsSelected);
    refresh();
    walker.remove(IsWalking);
    walker.add(IsRunning);
    refresh();
    expect(getSteps()).toEqual([health, `${walking}0`, `${running}1`]);
  });

  it('goes back to a query as it was left', () => {
    const world = createWorld();
    world.spawn(Health, IsPlayer);
    world.query(Health, IsPlayer);
    render(world);

    openTab('Queries');
    const name = `${getTraitName(Health)}, ${getTraitName(IsPlayer)}`;
    refresh();
    fireEvent.click(screen.getByText(name));
    fireEvent.click(screen.getByText('Archetypes'));
    expect(screen.queryByTitle(name)).toBeNull();
    fireEvent.click(screen.getByText(getTraitName(Health)));
    expect(getFact('storage')).toBeTruthy();

    fireEvent.click(screen.getByLabelText(`Back to ${name}`));
    expect(screen.getByText('Terms')).toBeTruthy();
    expect(screen.queryByTitle(name)).toBeNull();
    fireEvent.click(screen.getByLabelText('Back to Queries'));
    expect(screen.getByPlaceholderText('Search by trait')).toBeTruthy();
    expect(screen.queryByLabelText(/^Back/)).toBeNull();
  });

  it('shows how full and how large each table is and which of its entities have sparse traits', () => {
    const world = createWorld();
    const IsPicked = trait().setStorage('sparse');
    for (let i = 0; i < 5; i++) world.spawn(Health);
    world.spawn(Health, IsPicked);
    render(world);

    // The world's own entity has a table too.
    expect(within(getFact('tables')).getByText('2')).toBeTruthy();
    expect(within(getFact('sparse')).getByText('1')).toBeTruthy();
    const box = screen.getByLabelText(`${getTraitName(Health)}, 6 rows, 2 spare`);
    fireEvent.mouseMove(box);
    expect(screen.getByText('6 rows, 2 spare')).toBeTruthy();
    fireEvent.mouseMove(box.querySelector('[data-part=marks]')!);
    expect(screen.getByText(`${getTraitName(IsPicked)}, 1 of 6 rows`)).toBeTruthy();

    fireEvent.click(box);
    expect(within(getFact('rows')).getByText('6')).toBeTruthy();
    // Two numbers of about 8 bytes in each of the 8 rows.
    expect(within(getFact('size')).getByText('~130 B')).toBeTruthy();
    const table = screen.getByLabelText('6 of 8 rows in use');
    fireEvent.mouseMove(table.querySelector('[data-part=used]')!);
    expect(screen.getByText('6 of 8 rows in use, ~96 B')).toBeTruthy();
    fireEvent.mouseMove(table.querySelector('[data-part=spare]')!);
    expect(screen.getByText('2 spare rows, ~32 B')).toBeTruthy();
    // A sparse trait is no part of an archetype, so its page leaves it out.
    expect(table.querySelector('[data-part=marks]')).toBeNull();
    expect(screen.queryByText('Sparse')).toBeNull();
    expect(screen.queryByText('World traits')).toBeNull();
  });

  it('shows which traits split a kind of entity over several tables', () => {
    const world = createWorld();
    const [IsEnemy, Position, Loot, Shield] = [trait(), trait({ x: 0 }), trait({ n: 0 }), trait()];
    for (let i = 0; i < 3; i++) world.spawn(IsEnemy, Health, Position);
    for (let i = 0; i < 2; i++) world.spawn(IsEnemy, Health, Position, Loot);
    world.spawn(IsEnemy, Health, Position, Loot, Shield);
    world.spawn(IsPlayer, Health);
    // It leaves a table behind that nothing is in.
    world.spawn(IsEnemy, Health).destroy();
    world.spawn(IsPlayer, Health, Position).destroy();
    render(world);

    fireEvent.click(screen.getByText('Tables'));
    const [enemy, health, position, loot, shield] = [IsEnemy, Health, Position, Loot, Shield].map(
      getTraitName
    );
    const listed = () => screen.getAllByRole('button').map((row) => row.textContent);
    // The first table lists its traits and the others what they add to the one above.
    expect(listed()).toEqual(
      expect.arrayContaining([`${enemy} ${health}0`, `${position}3`, `${loot}2`, `${shield}1`])
    );
    expect(listed()).toContain(`${getTraitName(IsPlayer)} ${health}1`);
    // The world's own entity is in an archetype like any other.
    expect(listed()).toContain('IsExcluded1');
    expect(screen.getByLabelText(`${enemy}, ${health}, ${position}, 3 rows, 1 spare`)).toBeTruthy();
    // Koota steps through the enemies' first trait to spawn them, but none was ever just that.
    expect(listed()).not.toContain(`${enemy}0`);

    // No entity is ever found in a table that they leave at once for the next.
    world.spawn(IsEnemy, Health).add(Position);
    // At the end of a path there is no next.
    world.spawn(IsPlayer, Health, Position).destroy();
    refresh();
    expect(listed()).toEqual(
      expect.arrayContaining([`${enemy} ${health}passthru`, `${position}4`, `${position}0`])
    );

    fireEvent.click(screen.getByText(shield));
    expect(screen.getByText(/^Archetype \d+$/)).toBeTruthy();
  });

  it('draws how the tables in use differ and opens one', () => {
    const world = createWorld();
    const [Position, Loot, Shield] = [trait({ x: 0 }), trait({ n: 0 }), trait()];
    const [thief] = [1, 2, 3].map(() => world.spawn(Health, Position, Loot));
    world.spawn(Health, Position, Loot, IsPlayer);
    // The table it was in without either of the two is empty again.
    thief.remove(Loot);
    thief.add(Shield);
    render(world);
    openTab('Archetypes');

    const [health, loot, shield, player] = [Health, Loot, Shield, IsPlayer].map(getTraitName);
    const table = (trait: string) => screen.getByText(trait).closest<HTMLElement>('button')!;
    const getTable = (trait: string) => within(table(trait));
    expect(getTable(health).getByText('2/4')).toBeTruthy();
    expect(getTable(player).queryByText(loot)).toBeNull();
    expect(getTable(shield).getByText(loot)).toBeTruthy();
    // Only the first table lists the traits that all of them have.
    expect(screen.getAllByText(health)).toHaveLength(1);
    fireEvent.mouseEnter(table(shield));
    expect(getTable(shield).getByText(health)).toBeTruthy();
    fireEvent.mouseLeave(table(shield));
    expect(getTable(shield).queryByText(health)).toBeNull();

    // Keep both sets of changes open to compare their shared traits.
    fireEvent.click(screen.getByRole('button', { name: 'Show 2 more traits' }));
    fireEvent.click(screen.getByRole('button', { name: 'Show 3 more traits' }));
    expect(getTable(shield).getByText(health)).toBeTruthy();
    expect(getTable(player).getByText(health)).toBeTruthy();
    expect(screen.getAllByRole('button', { name: 'Show fewer traits' })).toHaveLength(2);

    fireEvent.click(screen.getByText(shield));
    expect(within(getFact('rows')).getByText('1')).toBeTruthy();

    fireEvent.click(screen.getByLabelText('Back to Archetypes'));
    expect(screen.getByLabelText('Fit to view')).toBeTruthy();
    fireEvent.click(screen.getByLabelText('List'));
    expect(screen.queryByLabelText('Fit to view')).toBeNull();
  });

  it('closes details to give the graph its full width again', () => {
    const world = createWorld();
    world.spawn(Health);
    render(world);
    resizeTo(500);
    openTab('Archetypes');

    const health = getTraitName(Health);
    expect(screen.queryByLabelText('Divider')).toBeNull();
    fireEvent.click(screen.getByText(health));
    expect(screen.getByLabelText('Divider')).toBeTruthy();
    expect(screen.getByLabelText('Close details')).toBeTruthy();

    fireEvent.click(screen.getAllByText(health)[1]);
    expect(screen.getByLabelText(/^Back to Archetype /)).toBeTruthy();
    fireEvent.click(screen.getByLabelText('Close details'));
    expect(screen.queryByLabelText('Divider')).toBeNull();
    expect(screen.queryByLabelText('Close details')).toBeNull();
    expect(screen.getByLabelText('The graph')).toBeTruthy();
  });

  it('keeps a node of the graph where it was moved to until the layout is reset', () => {
    const world = createWorld();
    world.spawn(Health);
    render(world);
    openTab('Archetypes');
    expect(screen.queryByLabelText('Reset layout')).toBeNull();

    const getCard = () => screen.getByText(getTraitName(Health));
    fireEvent.drag(getCard(), { clientX: 80, clientY: 40 });
    fireEvent.dragEnd(getCard());
    refresh();
    expect(screen.getByLabelText('Reset layout')).toBeTruthy();

    fireEvent.click(getCard());
    fireEvent.click(screen.getByLabelText('Back to Archetypes'));
    refresh();
    fireEvent.click(screen.getByLabelText('Reset layout'));
    expect(screen.queryByLabelText('Reset layout')).toBeNull();
  });

  it('unfolds long trait lists in place on the graph and in the tree', () => {
    const world = createWorld();
    const traits = Array.from({ length: 10 }, () => trait());
    world.spawn(...traits);
    render(world);
    openTab('Archetypes');

    const last = getTraitName(traits[9]);
    expect(screen.queryByText(last)).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Show 7 more traits' }));
    expect(screen.getByText(last)).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Show fewer traits' }));
    expect(screen.queryByText(last)).toBeNull();

    fireEvent.click(screen.getByLabelText('List'));
    const row = screen.getByRole('button', { name: `${traits.map(getTraitName).join(', ')}, 1 row` });
    expect(row.textContent).toContain(traits.slice(0, 3).map(getTraitName).join(' '));
    expect(row.textContent).toContain('...');
    expect(row.textContent).not.toContain(last);
    const toggle = within(row).getByRole('button', { name: /Show \d+ more traits/ });
    fireEvent.click(toggle);
    expect(row.textContent).not.toContain('...');
    expect(row.textContent).toContain(last);
    expect(within(row).getByRole('button', { name: 'Show fewer traits' })).toBeTruthy();
    fireEvent.click(toggle);
    expect(row.textContent).not.toContain(last);
    fireEvent.click(row);
    expect(within(getFact('rows')).getByText('1')).toBeTruthy();
  });

  it('lists the tag that keeps the world out of queries, which cannot be removed', () => {
    const world = createWorld();
    world.add(IsPlayer);
    render(world);

    const getRow = (name: string) => screen.getByText(name).closest<HTMLElement>('div')!;
    expect(within(getRow('IsExcluded')).queryByLabelText('Remove trait')).toBeNull();
    fireEvent.click(within(getRow(getTraitName(IsPlayer))).getByLabelText('Remove trait'));
    expect(world.has(IsPlayer)).toBe(false);
  });

  it('shows what a Removed query finds and not the tag that koota finds it by', () => {
    const world = createWorld();
    const Removed = createRemoved();
    const entity = world.spawn(Health, IsPlayer);
    world.query(Removed(Health));
    world.remove(entity, Health);
    world.query(Removed(Health));
    const tag = getTraitName(Health[$internal].loss!);
    render(world);
    openTab('Traits');
    expect(screen.getByText(getTraitName(Health))).toBeTruthy();
    expect(screen.queryByText(tag)).toBeNull();

    openTab('Queries');
    expect(getCount('Queries')).toBe(1);
    fireEvent.click(screen.getByText(`Removed(${getTraitName(Health)})`));
    fireEvent.click(screen.getByText(`Entity ${getEntityId(entity)}`));
    expect(screen.getAllByLabelText('Remove trait')).toHaveLength(1);
    fireEvent.click(screen.getByLabelText('Add trait'));
    expect(screen.getByText(getTraitName(Health))).toBeTruthy();
    expect(screen.queryByText(tag)).toBeNull();
  });

  it('lists what each sparse trait and relation keeps', () => {
    const world = createWorld();
    const Selected = trait({ since: f32(0) }).setStorage('sparse');
    const Likes = relation();
    const ChildOf = relation({ exclusive: true });
    const Idle = trait();
    const Work = machine({ states: { Idle }, initial: Idle });
    const [a, b] = [world.spawn(Selected, Work), world.spawn()];
    world.spawn(Likes(a), Likes(b), ChildOf(a));
    render(world);

    fireEvent.click(screen.getByText('Sparse'));
    const getRow = (trait: Trait) =>
      screen.getByText(getTraitName(trait)).closest<HTMLElement>('[role=button]')!;
    expect(getRow(Selected).textContent).toMatch(/1$/);
    // The world has an entity too.
    expect(within(getRow(Selected)).getByTitle(/^1 of 4 entities/)).toBeTruthy();
    // One entity is linked to two others by one relation, and never to more than one by the other.
    expect(getRow(Likes[$internal].trait).textContent).toMatch(/1$/);
    expect(getFact('links').textContent).toBe('links2');
    // The state of a machine starts out here.
    expect(getRow(Idle).textContent).not.toContain('moved here');

    fireEvent.click(screen.getByText('Sparse'));
    expect(screen.queryByText('links')).toBeNull();
  });

  it('shows how much a trait churns until koota makes it sparse', () => {
    const world = createWorld();
    const IsStunned = trait();
    const entity = world.spawn(Health);
    const stun = (times: number) => {
      for (let i = 0; i < times; i++) {
        entity.add(IsStunned);
        entity.remove(IsStunned);
      }
    };
    stun(48);
    render(world);

    const getHeading = (label: string) => screen.getByText(label).closest('[role=button]')!;
    expect(getHeading('Churning').textContent).toBe('Churning1');
    fireEvent.mouseEnter(screen.getByLabelText('About churn'));
    expect(screen.getByText(/Koota makes it sparse/)).toBeTruthy();
    fireEvent.mouseLeave(screen.getByLabelText('About churn'));

    fireEvent.click(screen.getByText('Churning'));
    expect(screen.getByText('75%')).toBeTruthy();

    stun(16);
    refresh();
    expect(getHeading('Churning').textContent).toBe('Churning0');
    fireEvent.click(screen.getByText('Sparse'));
    expect(screen.getByText('moved here')).toBeTruthy();
  });

  it('shows the hooks of the app and who they follow', () => {
    const world = createWorld();
    const Position = trait({ x: 0 });
    const [first, second] = [world.spawn(Health), world.spawn(Health)];
    const onEvent = () => {};
    world.onEntitySpawn(onEvent);
    world.onRemove(Health, onEvent);
    world.onChange(first, Health, onEvent);
    world.onEnter([Health, Position], onEvent);
    const stop = world.onExit([Health, Position], onEvent);
    render(world);

    const getRow = (text: string) => screen.getByText(text).closest('[class*=row]')!.textContent;
    expect(getRow('Hooks')).toBe('Hooks5');
    fireEvent.click(screen.getByText('Hooks'));
    expect(getRow('onEntitySpawn')).toBe('WorldonEntitySpawn');
    expect(getRow('onRemove onChange')).toContain(getTraitName(Health));

    stop();
    refresh();
    fireEvent.click(screen.getByText('onEnter'));
    expect(getRow('onEnter')).toBe('onEnterevery entity');
    expect(screen.queryByText('onExit')).toBeNull();

    fireEvent.click(screen.getByLabelText(/^Back to/));
    fireEvent.click(screen.getByText('onRemove onChange'));
    expect(getRow('onRemove')).toBe('onRemoveevery entity');
    expect(getRow('onChange')).toBe(`onChangeEntity ${getEntityId(first)}`);

    world.onChange(second, Health, onEvent);
    refresh();
    expect(getRow('onChange')).toBe('onChange2 entities');

    // A query on a target of a relation follows that target.
    const Targeting = relation();
    world.onEnter([Targeting(first)], onEvent);
    fireEvent.click(screen.getByLabelText(/^Back to/));
    refresh();
    fireEvent.click(screen.getAllByText('onEnter').at(-1)!);
    expect(getRow('onEnter')).toBe(`onEnterEntity ${getEntityId(first)}`);
  });

  it('leads from a sparse trait to the archetypes of its entities and back', () => {
    const world = createWorld();
    const IsPicked = trait().setStorage('sparse');
    for (let i = 0; i < 4; i++) world.spawn(Health, IsPicked);
    world.spawn(Health);
    world.spawn(IsPlayer, IsPicked);
    render(world);

    fireEvent.click(screen.getByText('Sparse'));
    fireEvent.click(screen.getByText(getTraitName(IsPicked)));
    fireEvent.click(screen.getByText('Archetypes'));
    // Only those that have the trait are counted.
    const getRow = (trait: Trait) => screen.getByTitle(getTraitName(trait)).textContent;
    expect([getRow(Health), getRow(IsPlayer)]).toEqual([
      `${getTraitName(Health)}4`,
      `${getTraitName(IsPlayer)}1`,
    ]);
    fireEvent.click(screen.getByTitle(getTraitName(Health)));

    expect(within(getFact('rows')).getByText('5')).toBeTruthy();
    fireEvent.click(screen.getByLabelText(`Back to ${getTraitName(IsPicked)}`));
    expect(within(getFact('storage')).getByText('sparse')).toBeTruthy();
  });

  it('shortens a large count in its tab', () => {
    const world = createWorld();
    for (let i = 0; i < 1234; i++) world.spawn();
    render(world);
    expect(screen.getByLabelText('Entities').textContent).toBe('1.2k');
  });

  it('keeps the tabs used less behind a more button until one is on screen', () => {
    render(createWorld());
    expect(screen.queryByLabelText('Relations')).toBeNull();

    fireEvent.click(screen.getByLabelText('More'));
    fireEvent.click(screen.getByText('Relations'));
    expect(screen.getByLabelText('Graph')).toBeTruthy();
    expect(screen.getByLabelText('Relations')).toBeTruthy();

    openTab('World');
    expect(screen.queryByLabelText('Relations')).toBeNull();
  });

  it('says what each circle is, and leads from entities that relate alike to their archetype and back', () => {
    const world = createWorld();
    const ChildOf = relation();
    const parent = world.spawn(Name('parent'));
    for (let i = 0; i < 3; i++) world.spawn(Health, ChildOf(parent));
    render(world);
    openTab('Relations');

    // A number is always a count, so one entity only has its name.
    const getCircle = (text: string) => screen.getByText(text).parentElement!.textContent;
    expect(getCircle('parent')).toBe('parent');
    expect(getCircle('3')).toBe(`3${getTraitName(Health)}`);

    fireEvent.click(screen.getByText('3'));
    expect(screen.getByText('3 entities')).toBeTruthy();
    fireEvent.click(screen.getByTitle(getTraitName(Health)));
    expect(screen.getByText(/^Archetype \d+$/)).toBeTruthy();
    expect(within(getFact('rows')).getByText('3')).toBeTruthy();

    fireEvent.click(screen.getByLabelText('Back to Relations'));
    expect(screen.getByLabelText('Graph')).toBeTruthy();
    expect(screen.queryByText('3 entities')).toBeNull();
  });

  it('lists a relation as a tree, with what is under an entity in one place only', () => {
    const world = createWorld();
    const Near = relation();
    const named = (name: string, ...targets: Entity[]) =>
      world.spawn(Name(name), ...targets.map((target) => Near(target)));
    const top = named('top');
    const [left, right] = [named('left', top), named('right', top)];
    named('under', named('shared', left, right));
    // Around in a circle, under nothing else.
    const [one, two] = [named('one'), named('two')];
    one.add(Near(two));
    two.add(Near(one));
    render(world);
    openTab('Relations');
    fireEvent.click(screen.getByLabelText('Tree'));

    const list = 'top|left|right|shared|under|one|two';
    const getRows = () =>
      screen.getAllByText(new RegExp(`^(${list})$`)).map(({ textContent }) => textContent);
    const all = ['top', 'left', 'shared', 'under', 'right', 'shared', 'one', 'two', 'one'];
    expect(getRows()).toEqual(all);
    expect(screen.getAllByText('shown above')).toHaveLength(2);

    // A long chain opens a few levels at first, and further by hand.
    let last = right;
    for (let i = 0; i < 12_000; i++) last = world.spawn(Near(last));
    refresh();
    expect(screen.getAllByLabelText('Expand')).toHaveLength(1);
    fireEvent.click(screen.getByLabelText('Expand'));
    expect(screen.getAllByLabelText('Expand')).toHaveLength(1);
  });

  it('keeps groups that relate as they are while a trait of what they target comes and goes', () => {
    const world = createWorld();
    const [Targeting, IsDrone, Shield] = [relation(), trait(), trait()];
    const player = world.spawn(IsPlayer);
    const enemies = Array.from({ length: 5 }, () => world.spawn(Health, Targeting(player)));
    for (const enemy of enemies.slice(0, 2)) world.spawn(IsDrone, Targeting(enemy));
    render(world);
    openTab('Relations');

    for (let i = 0; i < 3; i++) {
      if (i % 2 === 0) player.add(Shield);
      else player.remove(Shield);
      refresh();
      expect(screen.getAllByText('3')).toHaveLength(1);
    }
  });

  it('groups entities that relate by archetype when there are too many kinds to draw', () => {
    const world = createWorld();
    const Targeting = relation();
    const tags = Array.from({ length: 7 }, () => trait().setStorage('sparse'));
    const player = world.spawn(IsPlayer);
    for (let i = 0; i < 70; i++) {
      world.spawn(Health, Targeting(player), ...tags.filter((_, bit) => (i & (1 << bit)) !== 0));
    }
    render(world);
    openTab('Relations');
    expect(screen.getByText('70')).toBeTruthy();
  });

  it('shows the systems of an app in the order they run, and what each does', () => {
    const Position = trait({ x: 0 });
    const Velocity = trait({ x: 1 });
    const Damage = trait({ amount: 1 });
    const world = createWorld();
    const target = world.spawn(Health);
    const [Targeting, Aim] = [relation(), trait({ angle: 0 })];
    world.spawn(Targeting(target), Aim);

    const hit = system((world) => {
      world.query(Read(Damage)).each(({ amount }) => {
        target.set(Health, (health) => ({ ...health, amount: health.amount - amount }));
      });
    });
    const move = system((world) => {
      world.query(Position, Read(Velocity)).each((position, velocity) => {
        position.x += velocity.x;
      });
    });
    const shoot = system((world) => {
      world.spawn(Position, Velocity, Damage);
      world.query(Targeting(target), Aim).each((aim) => {
        aim.angle += 1;
      });
    });
    const accelerate = system((world) => {
      world.query(Velocity).each((velocity) => {
        velocity.x += 1;
      });
    });
    const frame = system((world) => {
      hit(world);
      move(world);
      accelerate(world);
      shoot(world);
    });
    const names = { frame, hit, move, accelerate, shoot };
    // The koota Vite plugin names the systems and has them tell what their code does.
    const spawnShot = Object.assign(() => {}, {
      [Symbol.for('koota.effects')]: () => ({ adds: [Position, Velocity, Damage] }),
    });
    const effects = { hit: { sets: [Health] }, shoot: { calls: [spawnShot] } };
    for (const [name, system] of Object.entries(names)) {
      Object.assign(system, {
        meta: { name, source: { file: '/app.ts', line: 1, column: 1 } },
        [Symbol.for('koota.effects')]: () => ({ ...effects[name as keyof typeof effects] }),
      });
    }

    render(world);
    expect(screen.queryByLabelText('Systems')).toBeNull();
    for (let i = 0; i < 20; i++) {
      frame(world);
      refresh();
    }
    expect(getCount('Systems')).toBe(5);

    openTab('Systems');
    const rows = screen.getAllByText(/^(frame|hit|move|accelerate|shoot)$/);
    expect(rows.map((row) => row.textContent)).toEqual(Object.keys(names));

    fireEvent.click(screen.getByText('move'));
    const getSection = (label: string) =>
      within(screen.getByText(label).closest('div')!.parentElement!);
    expect(getSection('Writes').getByText(getTraitName(Position))).toBeTruthy();
    // The system that writes it runs later.
    const read = getSection('Reads').getByText(getTraitName(Velocity));
    expect(read.parentElement!.textContent).toContain('last frame');

    // A write to a single entity counts as well, and so does what a function it calls does.
    fireEvent.click(screen.getByLabelText('Back to Systems'));
    fireEvent.click(screen.getByText('hit'));
    expect(getSection('Writes').getByText(getTraitName(Health))).toBeTruthy();
    fireEvent.click(screen.getByLabelText('Back to Systems'));
    fireEvent.click(screen.getByText('shoot'));
    expect(getSection('Changes').getByText('10 a second')).toBeTruthy();
    expect(getSection('Changes').getByText(getTraitName(Damage))).toBeTruthy();
    expect(getSection('Writes').getByText(getTraitName(Aim))).toBeTruthy();
  });

  it('marks a system that takes far more time than the others', () => {
    let clock = 0;
    vi.spyOn(performance, 'now').mockImplementation(() => clock);
    const world = createWorld();
    const make = (name: string, time: number) =>
      Object.assign(
        system(() => void (clock += time)),
        {
          meta: { name, source: { file: '/app.ts', line: 1, column: 1 } },
        }
      );
    const systems = [make('input', 1), make('collide', 20), make('move', 2), make('draw', 3)];
    const frame = system((world) => systems.forEach((run) => run(world)));

    render(world);
    frame(world);
    refresh();
    openTab('Systems');
    const hot = screen.getAllByLabelText('Hot');
    expect(hot.map((mark) => mark.closest('[role=button]')!.textContent)).toEqual(['collide20 ms']);

    // Without times there is nothing to tell it by.
    openTab('Settings');
    fireEvent.click(screen.getByRole('switch', { name: 'Record systems' }));
    openTab('Systems');
    expect(screen.queryByLabelText('Hot')).toBeNull();
  });

  it('greys out a system while there is nothing for it to work on', () => {
    const world = createWorld();
    const Time = trait({ delta: 0 });
    world.add(Time);
    const make = (name: string, run: Parameters<typeof system<[], void>>[0]) =>
      Object.assign(system(run), {
        meta: { name, source: { file: '/app.ts', line: 1, column: 1 } },
      });
    const systems = [
      make('heal', (world) => void world.query(Health).each(() => {})),
      make('tick', (world) => void world.query(Global(Time)).each(() => {})),
      make('draw', () => {}),
    ];
    render(world);
    const run = () => {
      systems.forEach((run) => run(world));
      vi.advanceTimersByTime(1100);
    };
    const isGrey = (name: string) => /quiet/.test(screen.getByText(name).className);

    run();
    openTab('Systems');
    expect(['heal', 'tick', 'draw'].map(isGrey)).toEqual([true, false, false]);
    world.spawn(Health);
    world.remove(Time);
    run();
    expect(['heal', 'tick', 'draw'].map(isGrey)).toEqual([false, true, false]);
  });

  it('follows the systems of an app that is edited while it runs', () => {
    const [Position, Velocity] = [trait({ x: 0 }), trait({ x: 1 })];
    const world = createWorld();
    world.spawn(Position, Velocity);

    const make = (name: string, run: Parameters<typeof system>[0]) => {
      const declared = replaceableSystem(run);
      const meta = { name, source: { file: '/app.ts', line: 1, column: 0 } };
      Object.assign(declared.value, { meta });
      return declared;
    };
    const move = make('move', (world) => {
      world.query(Position).each((position) => void (position.x += 1));
    });
    const steer = make('steer', (world) => {
      world.query(Read(Velocity)).each(() => {});
    });
    const frame = make('frame', (world) => {
      move.value(world);
      steer.value(world);
    });
    const save = (edited: typeof move, run: Parameters<typeof system>[0]) => {
      edited.prepare(run, 'app.ts')();
      const detail = { definitions: [edited.value] };
      globalThis.dispatchEvent(new CustomEvent('koota:afterUpdate', { detail }));
    };
    const play = () => {
      for (let i = 0; i < 20; i++) {
        frame.value(world);
        refresh();
      }
    };
    const getNames = () => screen.getAllByText(/^(frame|move|steer)$/).map((row) => row.textContent);

    render(world);
    play();
    openTab('Systems');
    expect(getNames()).toEqual(['frame', 'move', 'steer']);

    // The page of an edited system stays, with what the new code does.
    fireEvent.click(screen.getByText('move'));
    expect(screen.getByText('Writes')).toBeTruthy();
    save(move, (world) => {
      world.query(Read(Position)).each(() => {});
    });
    play();
    expect(screen.queryByText('Writes')).toBeNull();
    expect(screen.getByText('Reads')).toBeTruthy();
    fireEvent.click(screen.getByLabelText('Back to Systems'));

    save(frame, (world) => {
      steer.value(world);
      move.value(world);
    });
    play();
    expect(getNames()).toEqual(['frame', 'steer', 'move']);

    save(frame, (world) => void steer.value(world));
    play();
    expect(getNames()).toEqual(['frame', 'steer']);
    expect(getCount('Systems')).toBe(2);

    // The query that only the old code ran is gone as well.
    openTab('Queries');
    expect(getCount('Queries')).toBe(1);
    openTab('Traits');
    fireEvent.click(screen.getByText(getTraitName(Position)));
    expect(screen.queryByText('Queries')).toBeNull();
  });

  it('shows the new fields of a trait that is edited while the app is paused', () => {
    const declared = replaceableTrait({ x: 0 });
    const Position = declared.value;
    const world = createWorld();
    world.spawn(Position);
    render(world);
    refresh();
    const size = getFact('size').textContent;

    declared.prepare({ x: 0, y: 0, z: 0 }, 'app.ts')();
    refresh();
    expect(getFact('size').textContent).not.toBe(size);
    openTab('Traits');
    fireEvent.click(screen.getByText(getTraitName(Position)));
    expect(screen.getByText('z')).toBeTruthy();
  });

  it('has settings that last', () => {
    const world = createWorld();
    const move = system(() => {});
    render(world);
    openTab('Settings');
    const typeScale = (value: string) => {
      fireEvent.click(screen.getByText('Scale'));
      fireEvent.input(document.activeElement!, { target: { value } });
      fireEvent.keyDown(document.activeElement!, { key: 'Enter' });
    };
    typeScale('5000');
    expect(screen.getByDisplayValue('300%')).toBeTruthy();
    typeScale('150');
    typeScale('large');
    expect(screen.getByDisplayValue('150%')).toBeTruthy();
    fireEvent.click(screen.getByText('Record systems'));
    closeAll();

    render(world);
    move(world);
    refresh();
    // The systems are still listed, only without their times.
    expect(getCount('Systems')).toBe(1);
    fireEvent.click(screen.getByLabelText('Systems'));
    expect(screen.queryByText(/^[\d.]+ (ms|µs)$/)).toBeNull();

    openTab('Settings');
    expect(screen.getByDisplayValue('150%')).toBeTruthy();
    fireEvent.click(screen.getByRole('switch', { name: 'Record systems' }));
    expect(getCount('Systems')).toBe(1);
    move(world);
    refresh();
    openTab('Systems');
    expect(screen.getByText(/^[\d.]+ (ms|µs)$/)).toBeTruthy();
  });

  it('shows a page beside its list once it is dragged wide enough', () => {
    const world = createWorld();
    const [first, second] = [world.spawn(Health), world.spawn(IsPlayer)];
    render(world);
    const isListShown = () => screen.queryByPlaceholderText(/^Search or/) !== null;
    const open = (entity: Entity) =>
      fireEvent.click(screen.getAllByText(`Entity ${getEntityId(entity)}`)[0]);
    openTab('Entities');
    refresh();
    open(first);
    expect(isListShown()).toBe(false);

    // With some more room the list is beside its page, and still has all of it without one.
    resizeTo(400);
    expect(isListShown()).toBe(true);
    expect(within(getFact('id')).getByText(getEntityId(first))).toBeTruthy();
    fireEvent.click(screen.getByLabelText('Back to Entities'));
    expect(isListShown()).toBe(true);
    expect(screen.queryByText('Pick an entity')).toBeNull();
    refresh();
    open(first);

    resizeTo(410);
    expect(isListShown()).toBe(true);
    expect(within(getFact('id')).getByText(getEntityId(first))).toBeTruthy();
    refresh();
    open(second);
    expect(within(getFact('id')).getByText(getEntityId(second))).toBeTruthy();
    expect(screen.queryByLabelText(/^Back/)).toBeNull();

    // Another visit starts on the first tab, with the panel as large as it was.
    closeAll();
    sessionStorage.clear();
    render(world);
    openTab('Entities');
    expect(screen.getByText('Pick an entity')).toBeTruthy();
    fireEvent.doubleClick(screen.getByLabelText('Resize'));
    expect(screen.queryByText('Pick an entity')).toBeNull();
    expect(isListShown()).toBe(true);
  });

  it('keeps the line between a list and its page where it was dragged', () => {
    const world = createWorld();
    world.spawn(Health, IsDevtoolsSelected);
    // An element has no size in jsdom, nor one off the page anywhere.
    vi.spyOn(HTMLElement.prototype, 'offsetWidth', 'get').mockImplementation(function (
      this: HTMLElement
    ) {
      return this.isConnected ? 200 : 0;
    });
    render(world);
    resizeTo(500);
    const drag = () => {
      fireEvent.pointerDown(screen.getByLabelText('Divider'), { button: 0, clientX: 0, clientY: 0 });
      fireEvent.pointerMove(window, { clientX: 20, clientY: 0 });
    };
    const getKept = () => JSON.parse(localStorage.getItem('koota-devtools:settings')!).divider;

    drag();
    fireEvent.pointerUp(window);
    expect(getKept()).toEqual({ list: 200, graph: null });

    // The panel can go in the middle of a drag.
    drag();
    pressAlt('KeyM');
    fireEvent.pointerUp(window);
    expect(getKept()).toEqual({ list: 200, graph: null });
  });

  it('comes back as it was when the page is reloaded', () => {
    const world = createWorld();
    const reload = () => {
      closeAll();
      render(world);
      refresh();
    };
    render(world);
    openTab('Queries');
    reload();
    expect(screen.getByPlaceholderText('Search by trait')).toBeTruthy();

    pressAlt('KeyM');
    reload();
    expect(screen.queryByPlaceholderText('Search by trait')).toBeNull();
    pressAlt('KeyM');
    expect(screen.getByPlaceholderText('Search by trait')).toBeTruthy();
  });

  it('opens as new when what it has kept makes no sense', () => {
    sessionStorage.setItem('koota-devtools:panel', 'null');
    localStorage.setItem(
      'koota-devtools:settings',
      '{"divider":220,"scale":0,"recordsSystems":true}'
    );
    render(createWorld());
    expect(getCount('Entities')).toBe(1);
  });

  it('stays as it is when an edit mounts the component of a React app again', async () => {
    const world = createWorld();
    const load = () => act(() => vi.dynamicImportSettled());
    const { rerender, unmount } = renderReact(<Devtools key="before" world={world} />, {
      wrapper: StrictMode,
    });
    await load();
    openTab('Traits');
    expect(screen.getByPlaceholderText('Search traits')).toBeTruthy();

    rerender(<Devtools key="after" world={world} />);
    await load();
    refresh();
    expect(screen.getByPlaceholderText('Search traits')).toBeTruthy();

    unmount();
    refresh();
    expect(screen.queryByPlaceholderText('Search traits')).toBeNull();
  });

  describe('opening source', () => {
    const Tracked = Object.assign(trait(), {
      meta: { name: 'Tracked', source: { file: '/src/traits.ts', line: 4, column: 23 } },
    });
    const openSource = async () => {
      openTab('Traits');
      fireEvent.click(screen.getByText('Tracked'));
      fireEvent.click(screen.getByLabelText('Open source'));
      // The editor that is open is asked for first.
      await vi.advanceTimersByTimeAsync(0);
    };

    it('uses the editor that is open until another is picked', async () => {
      const open = vi.spyOn(window, 'open').mockReturnValue(null);
      vi.spyOn(globalThis, 'fetch').mockImplementation(async () => new Response('cursor'));
      const world = createWorld();
      world.spawn(Tracked);
      render(world);
      refresh();
      await openSource();
      expect(open).toHaveBeenLastCalledWith('cursor://file/src/traits.ts:4:24', '_self');

      openTab('Settings');
      await vi.advanceTimersByTimeAsync(0);
      fireEvent.click(screen.getByText('Cursor'));
      expect(screen.getByRole('button', { name: /^Cursor/, pressed: true })).toBeTruthy();
      fireEvent.click(screen.getByText('Zed'));
      closeAll();

      render(world);
      refresh();
      await openSource();
      expect(open).toHaveBeenLastCalledWith('zed://file/src/traits.ts:4:24', '_self');
    });

    it('asks when no editor is open', async () => {
      const open = vi.spyOn(window, 'open').mockReturnValue(null);
      vi.spyOn(globalThis, 'fetch').mockImplementation(async () => new Response(''));
      const world = createWorld();
      world.spawn(Tracked);
      render(world);
      refresh();
      await openSource();
      expect(open).not.toHaveBeenCalled();
      fireEvent.click(screen.getByText('VS Code'));
      await vi.advanceTimersByTimeAsync(0);
      expect(open).toHaveBeenLastCalledWith('vscode://file/src/traits.ts:4:24', '_self');
    });

    it('leaves the link to the plugin when it can open it', async () => {
      const open = vi.spyOn(window, 'open').mockReturnValue(null);
      const posted: unknown[] = [];
      vi.spyOn(globalThis, 'fetch').mockImplementation(async (_, init) => {
        if (init?.method !== 'POST') return new Response('vscode');
        posted.push(init.body);
        return new Response(null, { status: 204 });
      });
      const world = createWorld();
      world.spawn(Tracked);
      render(world);
      refresh();
      await openSource();
      expect(posted).toEqual(['vscode://file/src/traits.ts:4:24']);
      expect(open).not.toHaveBeenCalled();
    });
  });
});
