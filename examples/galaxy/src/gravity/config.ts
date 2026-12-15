import { DARK_MATTER_COUNT, VIRIAL_RADIUS } from '../cosmos/config';

// How small a node must look from a body before its mass pulls as one point, the Barnes & Hut 1986
// criterion. Lower is more exact
export const OPENING_ANGLE = 0.7;
// Each body's mass is spread over this many kiloparsecs, so two bodies passing close don't fling
// each other apart. A body stands for millions of stars, not one, so the spread is physical. The
// fewer the particles in a halo, the larger it must be before close passes stop dominating. This
// is the smallest that keeps them from doing so, the virial radius over the square root of their
// number, Power et al. 2003. About one kiloparsec
export const SOFTENING = VIRIAL_RADIUS / Math.sqrt(DARK_MATTER_COUNT);
// The share of the softening a body may fall in one step, from GADGET-2
export const ACCURACY = 0.025;
