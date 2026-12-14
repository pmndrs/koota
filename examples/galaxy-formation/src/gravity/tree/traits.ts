import { trait } from 'koota';
import { doubles, indices } from '../../workers/buffers';
import { sharedF64 } from '../../workers/fields';

// Body masses in table order and in leaf order.
export const GravityMasses = trait(() => ({
  added: new Float64Array(0),
  sorted: doubles(0),
}));

// Each node represents its bodies by their total mass and center of mass.
export const GravityNode = trait({
  mass: sharedF64(0),
  comX: sharedF64(0),
  comY: sharedF64(0),
  comZ: sharedF64(0),
  // The opening test uses the wider of the original cube and the refitted box.
  width: sharedF64(0),
});

// Active rows of one body table, in the order workers will visit them.
export const GravityTargets = trait(() => ({ rows: indices(0) }));
