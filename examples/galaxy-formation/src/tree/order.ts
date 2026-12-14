import { getEntityId, type Columns, type Table, type TraitRecord } from 'koota';
import type { Positions } from './pool';
import type { PointOrder, Tree, TreePoint } from './traits';

type State = TraitRecord<typeof Tree>;
type Order = Columns<typeof PointOrder>;

/** Preserve leaf slots across table moves. The full handle distinguishes a reused id. */
export function repairOrder(
  state: State,
  order: Order,
  sources: Positions
): 'stable' | 'moved' | 'build' {
  let result: 'stable' | 'moved' | 'build' = 'stable';
  const { entity, pointIndex, sourceIndex } = order;
  sources.eachTable((_, { entities, offset, count }) => {
    if (result === 'build') return;
    order.cursor[offset] = offset;
    for (let row = 0; row < count; row++) {
      const i = offset + row;
      const body = entities[row];
      const n = pointIndex[i];
      if (
        sourceIndex[n] === i &&
        entity[n] === body &&
        order.offset[i] === offset &&
        n < state.builtCount
      ) {
        continue;
      }
      const slot = state.pointById[getEntityId(body)];
      if (slot >= state.builtCount || entity[slot] !== body) {
        result = 'build';
        return;
      }
      result = 'moved';
      pointIndex[i] = slot;
      sourceIndex[slot] = i;
      order.offset[i] = offset;
    }
  });
  return result;
}

/** Save the permutation in both directions and remember the body that owns each slot. */
export function indexPoints(state: State, order: Order, sources: Positions) {
  for (let n = 0; n < state.count; n++) order.pointIndex[order.sourceIndex[n]] = n;
  sources.eachTable((_, { entities, offset, count }) => {
    order.cursor[offset] = offset;
    for (let row = 0; row < count; row++) {
      const i = offset + row;
      const n = order.pointIndex[i];
      const body = entities[row];
      const id = getEntityId(body);
      if (id >= state.pointById.length) {
        const places = new Int32Array(Math.max(1024, 2 * id));
        places.set(state.pointById);
        state.pointById = places;
      }
      state.pointById[id] = n;
      order.entity[n] = body;
      order.offset[i] = offset;
    }
  });
}

/** Group the surviving points by source table while preserving their leaf order. */
export function groupByTable(state: State, order: Order, positions: Columns<typeof TreePoint>) {
  const { count } = state;
  const { sourceIndex, pointIndex, byTable, cursor } = order;

  for (let n = 0; n < state.builtCount; n++) {
    const i = sourceIndex[n];
    if (i < 0 || i >= count || pointIndex[i] !== n) {
      sourceIndex[n] = -1;
      positions.x[n] = positions.y[n] = positions.z[n] = NaN;
      continue;
    }
    byTable[cursor[order.offset[i]]++] = n;
  }
}

// Gather one column at a time so reads from many tables stay in the same leaf order.
export function gather(
  { byTable, sourceIndex }: Order,
  { count, offset }: Table,
  source: ArrayLike<number>,
  target: Float64Array
) {
  for (let j = offset; j < offset + count; j++) {
    const n = byTable[j];
    target[n] = source[sourceIndex[n] - offset];
  }
}
