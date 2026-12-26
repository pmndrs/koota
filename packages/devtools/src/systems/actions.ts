import { createActions } from '@koota/core';
import { RecordsSystems } from './traits';

export const recordingActions = createActions((world) => ({
  setRecording: (isOn: boolean) => {
    if (isOn) world.add(RecordsSystems);
    else world.remove(RecordsSystems);
  },
}));
