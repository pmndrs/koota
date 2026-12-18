import { getEntityId, type Columns, type Entity, type TraitRecord } from 'koota';
import type { Positions } from './pool';
import type { PointOrder, Tree, TreePoint } from './traits';

type State = TraitRecord<typeof Tree>;
type Order = Columns<typeof PointOrder>;

/** Look up a body in the last tree, even if its table row has since changed. */
export function slotOf({ state, order }: { state: State; order: Order }, body: Entity) {
  const slot = state.pointById[getEntityId(body)];
  return slot < state.builtCount && order.entity[slot] === body && order.sourceIndex[slot] >= 0
    ? slot
    : -1;
}

/** Preserve leaf slots across table moves. The full handle distinguishes a reused id. */
export function repairOrder(
  state: State,
  order: Order,
  sources: Positions
): 'stable' | 'moved' | 'build' {
  let result: 'stable' | 'moved' = 'stable';
  const { entity, pointIndex, sourceIndex } = order;
  for (const [, { entities, count }, offset] of sources.tables()) {
    for (let row = 0; row < count; row++) {
      const i = offset + row;
      const body = entities[row];
      const n = pointIndex[i];
      if (sourceIndex[n] === i && entity[n] === body && n < state.builtCount) continue;
      const slot = state.pointById[getEntityId(body)];
      if (slot >= state.builtCount || entity[slot] !== body) return 'build';
      result = 'moved';
      pointIndex[i] = slot;
      sourceIndex[slot] = i;
    }
  }
  return result;
}

/** Save the permutation in both directions and remember the body that owns each slot. */
export function indexPoints(state: State, order: Order, sources: Positions) {
  for (let n = 0; n < state.count; n++) order.pointIndex[order.sourceIndex[n]] = n;
  for (const [, { entities, count }, offset] of sources.tables()) {
    for (let row = 0; row < count; row++) {
      const n = order.pointIndex[offset + row];
      const body = entities[row];
      const id = getEntityId(body);
      if (id >= state.pointById.length) {
        const places = new Int32Array(Math.max(1024, 2 * id));
        places.set(state.pointById);
        state.pointById = places;
      }
      state.pointById[id] = n;
      order.entity[n] = body;
    }
  }
}

/** Empty the leaf slots whose body left, so a search passes over them. */
export function dropDeparted(state: State, order: Order, positions: Columns<typeof TreePoint>) {
  const { count } = state;
  const { sourceIndex, pointIndex } = order;
  for (let n = 0; n < state.builtCount; n++) {
    const i = sourceIndex[n];
    if (i >= 0 && i < count && pointIndex[i] === n) continue;
    sourceIndex[n] = -1;
    positions.x[n] = positions.y[n] = positions.z[n] = NaN;
  }
}
