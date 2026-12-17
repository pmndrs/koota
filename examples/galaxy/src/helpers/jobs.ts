import { solveGas } from '../gas/forces';
import { solveGravity } from '../gravity/forces';
import { refitBranches } from '../gravity/tree/refit';
import { type Assignment, help, type Solve } from '../workers/pool';

// The solver for each kind of work a helper thread can be posted
const jobs: Record<string, Solve<never>> = {
  gravity: solveGravity,
  refit: refitBranches,
  density: solveGas,
  pairs: solveGas,
};

/** Takes chunks of the work this thread was posted until none are left. */
export function assist(assignment: Assignment) {
  help(assignment, jobs[assignment.work.kind]);
}
