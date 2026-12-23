import type { World } from '@koota/core';
import { useEffect, useMemo, useState } from 'react';
import { isWorldDestroyed } from '../model/entity-info';
import { onTick } from './clock';

function countLive(worlds: readonly World[]): number {
  return worlds.filter((world) => !isWorldDestroyed(world)).length;
}

/**
 * The worlds that can be inspected. Koota keeps no list of its worlds, so the app names them. A
 * destroyed world can never come back, so it is dropped unless it is all there is to show.
 */
export function useWorlds(input: World | readonly World[]): World[] {
  const all = Array.isArray(input) ? (input as readonly World[]) : [input as World];
  const [, setLiveCount] = useState(() => countLive(all));

  useEffect(() => onTick(() => setLiveCount(countLive(all))));

  const live = all.filter((world) => !isWorldDestroyed(world));
  const worlds = live.length === 0 ? all.slice(0, 1) : live;
  // An app may pass a new array on every render, so the list only changes with its worlds.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  return useMemo(() => worlds, [worlds.map((world) => world.id).join()]);
}
