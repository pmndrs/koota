import { assertsEnabled } from '../build-flags';
import { getEntityId } from '../entity/handle';
import { $internal } from '../internal';
import type { WorldContext } from '../world/types';
import { bindRowGet } from './binding';
import type { EntityView } from './entity-view';
import type { RowGet, ViewBinding } from './types';

/** A get that compiles on first use and replaces itself, so each call site sees one getter. */
export function lazyRowGet(view: EntityView): RowGet {
  return function get(entity, out) {
    if (view.get === get) view.get = createRowGet(view);
    return view.get(entity, out);
  };
}

/** Bind the trait accessors and row checks once so production reads of required traits go straight to storage. */
function createRowGet(view: EntityView): RowGet {
  const { ctx, binding } = view;
  const { traits, stores, projection } = binding;
  if (traits.length !== projection.length || traits.length === 0) {
    throw new Error('Koota: get reads the traits of a row. Select one or more entity data traits.');
  }

  let get: RowGet;
  if (traits.length === 1) {
    const { get: snapshot, getInto } = traits[0][$internal];
    const store = stores[0];
    get = (entity, out) => {
      const eid = getEntityId(entity);
      return out === undefined ? snapshot(ctx, eid, store) : getInto(ctx, eid, store, out);
    };
  } else {
    get = createTupleGet(ctx, binding);
  }

  get = bindRowGet(ctx, binding, get);
  if (assertsEnabled) {
    const read = get;
    get = (entity, out) => {
      if (!view.has(entity)) {
        throw new Error(
          `Koota: [VIEW_MEMBER] get reads only entities in its view. Check with has first. Entity ${entity}.`
        );
      }
      return read(entity, out);
    };
  }
  return get;
}

/** Give each trait a fixed call site. Schema records fill in place and reference slots take the stored value. */
function createTupleGet(ctx: WorldContext, { traits, stores }: ViewBinding): RowGet {
  const names = ['ctx', 'id'];
  const bindings: unknown[] = [ctx, getEntityId];
  const snapshots: string[] = [];
  const fills: string[] = [];
  for (let i = 0; i < traits.length; i++) {
    const { get: snapshot, getInto, type } = traits[i][$internal];
    names.push(`store${i}`, `read${i}`, `fill${i}`);
    bindings.push(stores[i], snapshot, getInto);
    const read = `read${i}(ctx, eid, store${i})`;
    snapshots.push(read);
    fills.push(type === 'soa' ? `fill${i}(ctx, eid, store${i}, out[${i}]);` : `out[${i}] = ${read};`);
  }
  return new Function(
    ...names,
    `return function get(entity, out) {
      const eid = id(entity);
      if (out === undefined) return [${snapshots.join(', ')}];
      ${fills.join(' ')}
      return out;
    }`
  )(...bindings) as RowGet;
}
