import { assertsEnabled } from '../build-flags';
import type { Entity } from '../entity/types';
import { $internal } from '../internal';
import { getStride } from '../storage/schema';
import type { Schema } from '../storage/types';
import type { Trait, TraitInstance } from '../trait/types';
import type { RowGet, RowGetState, RowReader } from './types';

/**
 * A view's get reads the selected traits of one entity by its handle. An entity's row names its
 * archetype and its place there, which the read finds once and uses for every selected table
 * trait. A trait stored by entity id is read at the entity's id. The store of each trait is
 * bound when the view is made, so a read loads nothing from the world.
 *
 * The source is compiled once for each list of traits and where they are stored, and each view
 * binds its own function from it. A call site that reads one view sees one function, which V8
 * can inline along with the copy.
 *
 * A trait the view does not guarantee is checked on every read. Development builds also check
 * that the entity is in the view. Production reads of guaranteed traits go straight to storage.
 */
export function createRowGet(view: RowReader): RowGet {
  const { ctx, binding } = view;
  const { traits, instances, stores, projection, scope } = binding;
  if (scope === null || traits.length !== projection.length || traits.length === 0) {
    return unreadable;
  }

  let key = assertsEnabled ? 'a' : '';
  let dynamic = false;
  const guaranteed: boolean[] = [];
  for (let i = 0; i < traits.length; i++) {
    const context = traits[i][$internal];
    const instance = instances[i];
    // An exposed tracking batch can outlive changes to the traits an entity holds.
    let required = false;
    if (!scope.isTracking) {
      const masks = scope.masks;
      for (let m = 0; m < masks.length; m += 4) {
        if (masks[m] === instance.generationId) required = (masks[m + 1] & instance.bitflag) !== 0;
      }
    }
    guaranteed.push(required);
    // A table trait the world may still move to storage by entity id.
    if (instance.splits && !context.pinned) dynamic = true;
    key += `${traits[i].id}${instance.splits ? 't' : 's'}${required ? '' : '?'},`;
  }
  if (dynamic) key += 'd';

  const state: RowGetState | undefined = dynamic ? { moved: undefined } : undefined;
  const bound: unknown[] = [ctx.archetypes.rows, state, view, memberError, missingError];
  for (let i = 0; i < traits.length; i++) {
    const instance = instances[i];
    bound.push(stores[i], instance.splits ? instance.inArchetype : instance.masks, instance.bitflag);
  }
  const get = ensureRowGetFactory(key, traits, instances, guaranteed, dynamic)(...bound);
  // A function read off the view before its traits moved goes on to the one made after.
  if (view.getState !== undefined) view.getState.moved = get;
  view.getState = state;
  return get;
}

function unreadable(): never {
  throw new Error(
    'Koota: [VIEW_GET] get reads the data traits of an entity in a query. Select one or more data traits and no relation target or world trait.'
  );
}

function memberError(entity: Entity): Error {
  return new Error(
    `Koota: [VIEW_MEMBER] get reads only entities in its view. Check with has first. Entity ${entity}.`
  );
}

function missingError(entity: Entity, trait: number): Error {
  return new Error(
    `Koota: [TRAIT_PRESENT] No readable value for trait ${trait} on entity ${entity}.`
  );
}

type RowGetFactory = (...bound: unknown[]) => RowGet;

const factories = new Map<string, RowGetFactory>();

/**
 * Compiles the source of a get for a list of traits. Table traits share the archetype p and the
 * row o. Traits stored by entity id share the page q and the offset i. Every check runs before
 * anything is written, so a read that throws leaves out as it was.
 */
function ensureRowGetFactory(
  key: string,
  traits: Trait[],
  instances: TraitInstance[],
  guaranteed: boolean[],
  dynamic: boolean
): RowGetFactory {
  let factory = factories.get(key);
  if (factory !== undefined) return factory;
  // What a get reads is bound as constants of its closure, which V8 folds into the read.
  const names = ['$rows', '$state', '$view', 'memberError', 'missingError'];
  const binds = ['rows = $rows', 'state = $state', 'view = $view'];
  const checks: string[] = [];
  const snapshots: string[] = [];
  const fills: string[] = [];
  let tables = false;
  let sparse = false;
  let tuples = false;
  const single = traits.length === 1;
  for (let t = 0; t < traits.length; t++) {
    const context = traits[t][$internal];
    const table = instances[t].splits;
    if (table) tables = true;
    else sparse = true;
    names.push(`$s${t}`, `$h${t}`, `$f${t}`);
    binds.push(`s${t} = $s${t}`, `h${t} = $h${t}`, `f${t} = $f${t}`);
    const page = table ? 'p' : 'q';
    const offset = table ? 'o' : 'i';
    if (!guaranteed[t]) {
      checks.push(
        table
          ? `if (h${t}[p] !== true) throw missingError(entity, ${traits[t].id});`
          : `if ((h${t}[q][(entity << 22) >>> 20] & f${t}) === 0) throw missingError(entity, ${traits[t].id});`
      );
    }
    if (context.type !== 'soa') {
      // A factory trait hands over the value it stores.
      snapshots.push(`s${t}[${page}][${offset}]`);
      fills.push(single ? '' : `out[${t}] = s${t}[${page}][${offset}];`);
      continue;
    }
    const schema = traits[t].schema as Schema;
    const fields: string[] = [];
    const writes: string[] = [];
    const record = single ? 'out' : 'r';
    for (const name in schema) {
      const column = `s${t}.${name}[${page}]`;
      const stride = getStride(schema, name);
      if (stride === 0) {
        fields.push(`${name}: ${column}[${offset}]`);
        writes.push(`${record}.${name} = ${column}[${offset}];`);
        continue;
      }
      tuples = true;
      const elements = Array.from({ length: stride }, (_, e) => e);
      fields.push(
        `${name}: [${elements.map((e) => `${column}[${offset} * ${stride} + ${e}]`).join(', ')}]`
      );
      writes.push(
        `c = ${column}; b = ${offset} * ${stride}; d = ${record}.${name}; ${elements
          .map((e) => `d[${e}] = c[b + ${e}];`)
          .join(' ')}`
      );
    }
    snapshots.push(`{ ${fields.join(', ')} }`);
    fills.push(`${single ? '' : `r = out[${t}];`} ${writes.join(' ')}`);
  }
  const place = [tables ? 'p, o' : '', sparse ? 'q, i' : ''].filter(Boolean).join(', ');
  // The two copies are functions of their own, so a call site that inlines get takes in only
  // the one its arguments reach.
  const body = `const ${binds.join(', ')};
  const snapshot = function (${place}) {
    return ${single ? snapshots[0] : `[${snapshots.join(', ')}]`};
  };
  const fill = function (${place}, out) {
    ${single ? '' : 'var r;'} ${tuples ? 'var c, b, d;' : ''}
    ${fills.join(' ')}
    return ${single && traits[0][$internal].type !== 'soa' ? snapshots[0] : 'out'};
  };
  return function get(entity, out) {
    ${dynamic ? 'var m = state.moved; if (m !== undefined) return m(entity, out);' : ''}
    ${assertsEnabled ? 'if (!view.has(entity)) throw memberError(entity);' : ''}
    ${tables ? 'var w = rows[(entity << 8) >>> 18], s = (entity << 22) >>> 21, p = w[s], o = w[s + 1];' : ''}
    ${sparse ? 'var q = (entity << 8) >>> 18, i = entity & 1023;' : ''}
    ${checks.join(' ')}
    return out === undefined ? snapshot(${place}) : fill(${place}, out);
  };`;
  factory = new Function(...names, body) as RowGetFactory;
  factories.set(key, factory);
  return factory;
}
