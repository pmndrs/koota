import type { World } from '@koota/core';
import { IsHovered } from '../../graph/traits';
import { Pointer } from '../../highlight/traits';
import { Screen } from '../../navigation/traits';
import { runSchedule } from '../../schedule';
import type { Editor } from '../../source/editors';
import { createWorld } from '../../world';
import { worldActions } from '../../worlds/actions';
import { onTick } from './clock';
import { Inspector } from './inspector';
import { keptPanel, keptSettings } from './kept';
import { DevtoolsContext } from './panel';
import { act, invalidate } from './ui/refresh';
import { mount } from './ui/view';

export interface DevtoolsProps {
  /** The world to inspect, or a list to pick from. */
  world: World | readonly World[];
  defaultPosition?: { x: number; y: number };
  defaultOpen?: boolean;
  /** The editor that source opens in until another is picked in the settings, in place of the open one. */
  editor?: Editor;
}

export type CreateDevtoolsOptions = Omit<DevtoolsProps, 'world'>;

function listApps(input: DevtoolsProps['world']): readonly World[] {
  return Array.isArray(input) ? [...input] : [input as World];
}

/**
 * Mounts the panel for one world or for a list of them. It has a world of its own, whose schedule
 * runs for as long as the panel is on the page.
 */
export function createDevtools(
  input: DevtoolsProps['world'],
  { defaultPosition = { x: 16, y: 16 }, defaultOpen = true, editor }: CreateDevtoolsOptions = {}
) {
  const { isOpen = defaultOpen, tab } = keptPanel.read();
  let apps = listApps(input);
  const world = createWorld(apps, { editor, ...keptSettings.read(), isOpen, tab });
  const { list, follow, unfollow } = worldActions(world);
  follow();

  const stops = [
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
    update: (input: DevtoolsProps['world']) => {
      const next = listApps(input);
      if (next.length === apps.length && next.every((app, i) => app === apps[i])) return;
      apps = next;
      act(() => list(apps));
    },
    unmount: () => {
      unmount();
      for (const stop of stops) stop();
      unfollow();
      container.remove();
    },
  };
}
