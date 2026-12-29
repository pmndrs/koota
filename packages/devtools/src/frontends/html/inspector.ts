import type { Entity } from '@koota/core';
import { navigationActions } from '../../navigation/actions';
import { getScreen, getStart, getTab, isInspecting, readTrail } from '../../navigation/screen';
import { ScreenMemory, ShowsWorld, type Tab } from '../../navigation/traits';
import { panelActions } from '../../panel/actions';
import { getPanel } from '../../panel/panel';
import { Divider, IsOpen, IsRoomy, Scale, Size } from '../../panel/traits';
import { getInspectedWorld } from '../../worlds/inspected-world';
import { AppWorldContext } from './app-world';
import { Header } from './header';
import { keptPanel, keptSettings } from './kept';
import { isDrawing, isSplit } from './layout';
import { ListContext } from './navigation';
import { getPage } from './pages';
import { getDevtools } from './panel';
import { Button } from './ui/button';
import { listenToHotkeys } from './ui/hotkeys';
import { ClearIcon } from './ui/icons';
import { KeptState } from './ui/kept-state';
import { PageActions, PageHeaderEnd, PagePrompt } from './ui/page';
import { PageStack } from './ui/page-stack';
import { SidePane, Split } from './ui/pane';
import { Panel } from './ui/panel';
import { PopsOver } from './ui/picker';
import { derive, invalidate } from './ui/refresh';
import { bind, type Child, onRefresh, when } from './ui/view';
import { WorldTraits } from './worlds/world-detail';

/** The panel, once there is a world to inspect. */
export function Inspector(defaultPosition: { x: number; y: number }): Child {
  const world = getDevtools();
  const panel = getPanel(world);
  const { resize, toggle } = panelActions(world);
  const { toggleInspect } = navigationActions(world);
  const isOpen = () => world.has(panel, IsOpen);

  listenToHotkeys({
    'Alt+KeyI': toggleInspect,
    'Alt+KeyM': toggle,
    Escape: () => isInspecting(world) && toggleInspect(),
  });
  const getKept = derive(
    () => [isOpen(), getTab(world)],
    (isOpen, tab) => ({ isOpen, tab })
  );
  bind(getKept, keptPanel.keep);

  return when(
    () => getInspectedWorld(world) !== undefined,
    () =>
      Panel(
        {
          defaultPosition: keptPanel.read().position ?? defaultPosition,
          onMoved: (position) => keptPanel.keep({ position }),
          isOpen,
          scale: () => world.get(panel, Scale)!.value,
          size: () => world.get(panel, Size)!,
          onResize: (size, isDone) => {
            resize(size);
            invalidate();
            if (isDone) keptSettings.keep({ size });
          },
        },
        () => InApp(Header),
        () => PopsOver.give(() => world.has(panel, IsRoomy), Screens)
      )
  );
}

/** Shows something of the world that is inspected, and builds it again for another one. */
function InApp(build: () => Child): Child {
  const world = getDevtools();
  return when(
    () => getInspectedWorld(world),
    (app) => AppWorldContext.give(app, build)
  );
}

/** Shows the screen that is on an entity, with what it had kept when the panel left it. */
function Screen(getOn: () => Entity, build: () => Child): Child {
  const world = getDevtools();
  const getMemory = () => world.get(getOn(), ScreenMemory)!;
  return InApp(() => {
    const kept = { map: getMemory() };
    // Entering the same screen again starts another memory for what is still on the page.
    onRefresh(() => {
      const next = getMemory();
      if (next === kept.map) return;
      for (const [key, value] of kept.map) if (!next.has(key)) next.set(key, value);
      kept.map = next;
    });
    return KeptState.give(kept, build);
  });
}

/** The page on screen, beside what it started from if there is room for both. */
function Screens(): Child {
  const world = getDevtools();
  const panel = getPanel(world);
  const isAtStart = () => getStart(world) === panel;
  const { moveDivider } = panelActions(world);
  const getSide = () => (isDrawing(world) ? 'graph' : 'list');

  /** Slides from one page to the next that it leads to. */
  const Pages = (path: () => string) => {
    const page = () => getPage(world, panel).key;
    const depth = () => readTrail(world).length;
    return PageStack({ page, path, depth }, () =>
      ListContext.give(isAtStart() ? new Map() : null, () =>
        Screen(() => panel, getPage(world, panel).build)
      )
    );
  };

  return when(
    () => isSplit(world),
    () =>
      Split(
        {
          width: () => world.get(panel, Divider)![getSide()],
          // Only a list can do with room for names.
          minWidth: () =>
            isDrawing(world) || getScreen(world, getStart(world)) === ShowsWorld ? 188 : 120,
          onResize: (width, isDone) => {
            moveDivider(getSide(), width);
            invalidate();
            if (isDone) keptSettings.keep({ divider: world.get(panel, Divider)! });
          },
        },
        Start,
        () => Side(Pages)
      ),
    () => Pages(() => getTab(world))
  );
}

/** The list, the graph or the world that pages start from. */
function Start(): Child {
  const world = getDevtools();
  const getOn = () => getStart(world);
  return when(
    () => getPage(world, getOn()).key,
    () => ListContext.give(new Map(), () => Screen(getOn, getPage(world, getOn()).build))
  );
}

/** The page beside that, or what stands in for it until something is picked. */
function Side(Pages: (path: () => string) => Child): Child {
  const world = getDevtools();
  const panel = getPanel(world);
  // A graph has all of the room until then.
  const prompts: Partial<Record<Tab, string>> = {
    worlds: 'Pick a world',
    entities: 'Pick an entity',
    traits: 'Pick a trait',
    systems: 'Pick a system',
    archetypes: 'Pick an archetype',
    queries: 'Pick a query',
    relations: 'Pick an entity',
  };
  const getPrompt = () => (isDrawing(world) ? undefined : prompts[getTab(world)]);
  const { closePages } = navigationActions(world);
  const CloseDetails = () =>
    when(
      () => isDrawing(world),
      () =>
        PageActions(
          Button({ icon: true, tooltip: 'Close details', onclick: closePages }, ClearIcon())
        )
    );

  /** Another pick from the list does not follow from the last one. */
  const getPath = () => {
    const trail = readTrail(world);
    return getPage(world, trail[trail.indexOf(getStart(world)) + 1] ?? panel).key;
  };

  const getContent = () => {
    if (getStart(world) !== panel) return 'pages';
    if (getScreen(world) === ShowsWorld) return 'traits';
    return getPrompt() !== undefined && 'prompt';
  };
  return when(getContent, (content) =>
    SidePane(
      () => (isDrawing(world) ? 'part' : 'half'),
      () => {
        if (content === 'pages') return PageHeaderEnd.give(CloseDetails, () => Pages(getPath));
        if (content === 'traits') return Screen(() => panel, WorldTraits);
        return PagePrompt(() => getPrompt() ?? '');
      }
    )
  );
}
