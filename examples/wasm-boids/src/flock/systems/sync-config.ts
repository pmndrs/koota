import type { World } from 'koota';
import { CONFIG } from '../config';
import { Config } from '../traits';

/** Rust cannot read TS objects, so the settings its systems use travel as a trait on the world. */
export const syncConfig = ({ world }: { world: World }) => {
  world.set(Config, CONFIG);
};
