import type { World } from '@koota/core';
import { getScreen, getStart, isGraph, staysBeside } from '../../navigation/screen';
import { ShowsWorld } from '../../navigation/traits';
import { getPanel } from '../../panel/panel';
import { IsRoomy, IsWide } from '../../panel/traits';

/**
 * Whether what pages start from is drawn as a graph. One that has all of the room makes way for its
 * rows once a page is open.
 */
export function isDrawing(world: World): boolean {
  const start = getStart(world);
  return isGraph(world, start) && (start === getPanel(world) || staysBeside(world, start));
}

/** Whether what pages start from is on one side, with a page on the other. */
export function isSplit(world: World): boolean {
  const panel = getPanel(world);
  const start = getStart(world);
  if (isDrawing(world)) return staysBeside(world, start);
  if (world.has(panel, IsWide)) return true;
  // With less room a list has it all as well, and only its names stay beside a page.
  return world.has(panel, IsRoomy) && start !== panel && getScreen(world, start) !== ShowsWorld;
}
