import { required, trait } from 'koota';
import type { Rig } from './rig';

export const CharacterRig = trait(required<Rig>());
