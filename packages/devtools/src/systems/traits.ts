import { trait } from '@koota/core';
import type { Recording as SystemRecording } from './recording';

/**
 * On the world of the devtools while they measure what the systems of the app do. Without it they
 * only list them.
 */
export const RecordsSystems = trait();

/** On the world of the app that is followed: what its systems do. */
export const Recording = trait(() => null as unknown as SystemRecording);
