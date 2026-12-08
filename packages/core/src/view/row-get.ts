import { assertsEnabled } from '../build-flags';
import { getEntityId } from '../entity/handle';
import { $internal } from '../internal';
import type { WorldContext } from '../world/types';
import { bindRowGet } from './binding';
import type { EntityView } from './entity-view';
import type { RowGet, ViewBinding } from './types';

/**
 * Compiled when the view is made, so every call site of the view's get sees one function and V8
 * can inline the read. Production reads of required traits go straight to storage.
 */
export function createRowGet(view: EntityView): RowGet {
  const { ctx, binding } = view;
  const { traits, stores, projection } = binding;
  if (traits.length !== projection.length || traits.length === 0) return unreadable;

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

function unreadable(): never {
  throw new Error('Koota: get reads the traits of a row. Select one or more entity data traits.');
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
