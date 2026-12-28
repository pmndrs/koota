import type { World } from '@koota/core';
import { createWorld as createIsolatedWorld } from '@koota/core/src/isolated';
import { subscribeHighlight } from './highlight/systems';
import { Pointer } from './highlight/traits';
import { navigationActions } from './navigation/actions';
import { subscribeScreenClose } from './navigation/systems';
import { Screen, ScreenMemory, type Tab, Trail } from './navigation/traits';
import { panelActions } from './panel/actions';
import { Divider, IsMinimized, IsOpen, Panel, Scale, Size } from './panel/traits';
import { sourceActions } from './source/actions';
import type { Editor } from './source/editors';
import { recordingActions } from './systems/actions';
import { subscribeRecording } from './systems/systems';
import { worldActions } from './worlds/actions';
import { AppWorlds } from './worlds/traits';

interface WorldOptions {
  isOpen?: boolean;
  tab?: Tab;
  editor?: Editor;
  scale?: number;
  size?: { width: number; height: number };
  divider?: { list: number | null; graph: number | null };
  recordsSystems?: boolean;
  splitsGraphs?: boolean;
}

/**
 * The world the devtools keep their own state in. It is isolated, since the devtools run inside of
 * an app and must leave its entity ids alone.
 */
export function createWorld(
  apps: readonly World[],
  {
    isOpen = true,
    tab,
    editor,
    scale = 1,
    size,
    divider,
    recordsSystems = true,
    splitsGraphs = true,
  }: WorldOptions = {}
): World {
  const world = createIsolatedWorld();
  const visibility = isOpen ? IsOpen : IsMinimized;
  const panel = [Panel, Scale({ value: scale }), Size, Divider(divider), visibility];
  world.spawn(...panel, AppWorlds, Screen, ScreenMemory, Trail, Pointer);
  if (size) panelActions(world).resize(size);
  if (editor) sourceActions(world).pickEditor(editor);
  recordingActions(world).setRecording(recordsSystems);
  subscribeScreenClose(world);
  subscribeHighlight(world);
  subscribeRecording(world);
  worldActions(world).list(apps);
  navigationActions(world).splitGraphs(splitsGraphs);
  if (tab) navigationActions(world).showTab(tab);
  return world;
}
