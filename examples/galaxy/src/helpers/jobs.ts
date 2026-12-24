import { type GasWork, solveGas } from '../gas/forces';
import { type GravityWork, solveGravity } from '../gravity/forces';
import { refitBranches, type RefitWork } from '../gravity/tree/refit';
import { type Assignment, help } from '../workers/pool';

type Job = GasWork | GravityWork | RefitWork;

/** Pick the solver once per assignment, before the worker starts claiming chunks. */
export function assist({ work, control }: Assignment<Job>) {
  switch (work.kind) {
    case 'gravity':
      return help({ work, control }, solveGravity);
    case 'refit':
      return help({ work, control }, refitBranches);
    case 'density':
    case 'pairs':
      return help({ work, control }, solveGas);
  }
  // A mismatched worker must still signal failure and release the waiting coordinator.
  return help({ work: work satisfies never, control }, () => {
    throw new Error('Unknown galaxy worker job');
  });
}
