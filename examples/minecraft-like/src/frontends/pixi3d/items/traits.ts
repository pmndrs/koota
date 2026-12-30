import { required, trait } from 'koota';
import type { Container3D } from 'pixi3d/pixi7';

// The two objects that show an item, on the arm of its holder and in the first-person hand.
export const ItemObjects = trait(required<{ carried: Container3D; inHand: Container3D }>());
// How far the player walked, how much the view sways and how far the hand has come up, from 0 to 1.
export const HandMotion = trait({ walked: 0, sway: 0, raised: 0 });
