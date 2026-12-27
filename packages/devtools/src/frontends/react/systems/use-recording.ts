import { useTarget, useTrait } from '@koota/react';
import { useSyncExternalStore } from 'react';
import type { Recording as SystemRecording } from '../../../systems/recording';
import { Recording } from '../../../systems/traits';
import { Inspects } from '../../../worlds/traits';
import { onTick } from '../clock';
import { usePanel } from '../use-panel';

/** What the systems of the app do, to read from. */
export function useRecording(): SystemRecording | undefined {
  return useTrait(useTarget(usePanel(), Inspects), Recording);
}

/** The same for what shows it, which renders with every new system and each second. */
export function useLiveRecording(): SystemRecording | undefined {
  const recording = useRecording();
  useSyncExternalStore(onTick, () => recording?.version);
  return recording;
}
