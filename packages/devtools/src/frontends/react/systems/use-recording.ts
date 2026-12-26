import { useTarget, useTrait } from '@koota/react';
import { useEffect, useState } from 'react';
import type { Recording as SystemRecording } from '../../../systems/recording';
import { Recording } from '../../../systems/traits';
import { Inspects } from '../../../worlds/traits';
import { onTick } from '../clock';
import { usePanel } from '../use-panel';

/** What the systems of the app do. It is read again with every new system, and each second. */
export function useRecording(): SystemRecording | undefined {
  const recording = useTrait(useTarget(usePanel(), Inspects), Recording);
  const [, setVersion] = useState(recording?.version);

  useEffect(() => {
    if (recording) return onTick(() => setVersion(recording.version));
  }, [recording]);

  return recording;
}
