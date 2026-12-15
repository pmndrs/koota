// Monaghan 1997 artificial viscosity, which turns the kinetic energy of colliding flows into heat
// in shocks the way real gas does in a thin shock front
export const VISCOSITY = 1;
// The share of the time a signal takes to cross a kernel that one step may last. GADGET-2 allows
// twice this between approaching particles, which halves the steps here but thickens the disk
export const COURANT = 0.15;
// How many times longer than its neighbor's a particle's step may be. A particle on a long step
// would not notice a neighbor that a shock or a supernova just set moving, Saitoh & Makino 2009
export const NEIGHBOR_RATIO = 4;
