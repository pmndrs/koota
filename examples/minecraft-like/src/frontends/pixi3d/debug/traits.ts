import { required, trait } from 'koota';
import type { Container3D } from 'pixi3d/pixi7';

// The outline of a collider. It follows the position of an entity but never turns.
export const ColliderOutline = trait(required<Container3D>());
export const DebugOverlay = trait(required<HTMLElement>());
