import type { World } from '@koota/core';
import type { Recording as SystemRecording } from './recording';
import { Recording } from './traits';

/** What the systems of the followed world do. There is none while the panel is not in use. */
export function getRecording(world: World): SystemRecording | undefined {
  const recorded = world.queryFirst(Recording);
  return recorded && world.get(recorded, Recording);
}
