import type { World } from '@koota/core';
import { getScreen, getStart, isGraph } from '../../navigation/screen';
import { ShowsWorld } from '../../navigation/traits';
import { getPanel } from '../../panel/panel';
import { IsRoomy, IsWide } from '../../panel/traits';

/** A graph makes way for its rows when a page opens without room for both. */
export function isDrawing(world: World): boolean {
  const panel = getPanel(world);
  const start = getStart(world);
  return isGraph(world, start) && (start === panel || world.has(panel, IsWide));
}

/** Whether what pages start from is on one side, with a page on the other. */
export function isSplit(world: World): boolean {
  const panel = getPanel(world);
  if (world.has(panel, IsWide)) return true;
  // With less room a list has it all as well, and only its names stay beside a page.
  const start = getStart(world);
  return world.has(panel, IsRoomy) && start !== panel && getScreen(world, start) !== ShowsWorld;
}
