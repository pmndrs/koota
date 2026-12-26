import { trait } from '@koota/core';
import type { Recording as SystemRecording } from './recording';

/** On the world of the app that is followed: what its systems do. */
export const Recording = trait(() => null as unknown as SystemRecording);
