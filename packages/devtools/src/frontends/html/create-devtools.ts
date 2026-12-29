import { IsHovered } from '../../graph/traits';
import { runHeadless, startDevtools, type WorldInput } from '../../headless';
import { Pointer } from '../../highlight/traits';
import { Screen } from '../../navigation/traits';
import { runSchedule } from '../../schedule';
import type { Editor } from '../../source/editors';
import { onTick } from './clock';
import { Inspector } from './inspector';
import { keepSettings } from './keep-settings';
import { keptPanel, keptSettings } from './kept';
import { DevtoolsContext } from './panel';
import { act, invalidate } from './ui/refresh';
import { mount } from './ui/view';

export interface DevtoolsProps {
  /** The world to inspect, or a list to pick from. */
  world: WorldInput;
  defaultPosition?: { x: number; y: number };
  defaultOpen?: boolean;
  /** The editor that source opens in until another is picked in the settings, in place of the open one. */
  editor?: Editor;
}

export type CreateDevtoolsOptions = Omit<DevtoolsProps, 'world'>;

/**
 * Mounts the panel for one world or for a list of them. It has a world of its own, whose schedule
 * runs for as long as the panel is on the page. Without a page, such as on a server, the devtools
 * run with no panel and measure nothing, since there is nowhere to show it.
 */
export function createDevtools(
  input: WorldInput,
  { defaultPosition = { x: 16, y: 16 }, defaultOpen = true, editor }: CreateDevtoolsOptions = {}
) {
  if (typeof document === 'undefined') return runHeadless(input, { recordsSystems: false });

  const { isOpen = defaultOpen, tab } = keptPanel.read();
  const options = { editor, ...keptSettings.read(), isOpen, tab };
  const { world, update, stop } = startDevtools(input, options);

  const stops = [
    ...keepSettings(world),
    onTick(() => runSchedule(world)),
    // The app and the graph change these at any time.
    world.onTransition(Pointer, invalidate),
    world.onTransition(Screen, invalidate),
    world.onAdd(IsHovered, invalidate),
    world.onRemove(IsHovered, invalidate),
  ];

  const container = document.createElement('div');
  document.body.appendChild(container);
  const unmount = mount(container, () =>
    DevtoolsContext.give(world, () => Inspector(defaultPosition))
  );

  return {
    /** Changes the worlds the panel can inspect. A list of the same ones is no change. */
    update: (input: WorldInput) => {
      // Everything on screen can be about another world now.
      if (update(input)) act(() => {});
    },
    unmount: () => {
      unmount();
      for (const stop of stops) stop();
      stop();
      container.remove();
    },
  };
}
