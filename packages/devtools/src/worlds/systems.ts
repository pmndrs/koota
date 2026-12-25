import { system } from '@koota/core';
import { worldActions } from './actions';

export const dropDestroyedWorlds = system((world) => worldActions(world).dropDestroyed());
