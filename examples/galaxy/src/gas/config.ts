// Monaghan 1997 artificial viscosity, which turns the kinetic energy of colliding flows into heat
// in shocks the way real gas does in a thin shock front
export const VISCOSITY = 1;
// The share of the time a signal takes to cross a kernel that one step may last. GADGET-2 allows
// twice this between approaching particles, which halves the steps here but thickens the disk
export const COURANT = 0.15;
// During a force solve, cap each neighbor's step at this multiple of the active particle's
// limit, Saitoh & Makino 2009. Sleepers can wake early. Feedback can shorten steps again.
export const NEIGHBOR_RATIO = 4;
