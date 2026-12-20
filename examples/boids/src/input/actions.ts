import { createActions, type TraitRecord } from 'koota';
import { Pointer } from './traits';

export const pointerActions = createActions((world) => ({
  move: (pointer: TraitRecord<typeof Pointer>) => world.upsert(Pointer, pointer),
  clear: () => world.remove(Pointer),
}));
