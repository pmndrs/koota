import { DARK_MATTER_COUNT, VIRIAL_RADIUS } from '../halo/config';

// How small a node must look from a body before its mass pulls as one point, the Barnes & Hut 1986
// criterion. Lower is more exact. https://doi.org/10.1038/324446a0
export const OPENING_ANGLE = 0.7;
// Limit close encounters between massive simulation particles. Use the acceleration
// bound ε_acc in Power et al. (2003), Eq. 14. Their empirical optimum in Eq. 15 is
// four times larger. https://arxiv.org/abs/astro-ph/0201544
export const SOFTENING = VIRIAL_RADIUS / Math.sqrt(DARK_MATTER_COUNT);
// Gravity time step accuracy, GADGET-2, Springel (2005). https://arxiv.org/abs/astro-ph/0505010
export const ACCURACY = 0.025;
