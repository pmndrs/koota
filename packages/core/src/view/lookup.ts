import { assertsEnabled } from '../build-flags';
import { ENTITY_ID_MASK } from '../entity/handle';
import type { Entity } from '../entity/types';
import { $internal } from '../internal';
import { requiresTrait } from '../query/sources';
import { readAoS } from '../storage/accessors';
import { notifyChangeSubscribers } from '../trait/hooks';
import { isMovable, storageEpoch } from '../trait/trait';
import type { Trait } from '../trait/types';
import { refreshViewBinding } from './binding';
import type { Lookup, LookupView } from './types';

/**
 * A view's get finds one entity by its handle and hands over what each hands its callback for
 * the selected traits: a cursor for a schema trait and the stored value for any other. An
 * entity's row names its archetype and its place there, which the lookup finds once for every
 * selected table trait. A trait stored by entity id is found at the entity's id.
 *
 * There is no callback to end after, so a cursor stays on its row until the next lookup and
 * writes in place. A trait nobody watches is counted as written by the lookup itself, and its
 * cursor has setters small enough that V8 always inlines them. A watched trait gets a cursor
 * that tells of each write that changes a value, after the write. A read trait gets a cursor
 * without setters and is never counted.
 *
 * The source is compiled once for each list of traits and where they are stored, and each view
 * binds its own function from it. A call site that reads one view sees one function, which V8
 * can inline.
 *
 * A trait that changes storage retires the lookups that read it, and the view makes a new one
 * the next time its get is read. A retired lookup hands every call on to the view, so a function
 * read off the view earlier still works. Its state is written once, when it is retired, which
 * lets V8 take the test as settled until then.
 *
 * A trait the view does not guarantee is checked on every lookup. Development builds also check
 * that the entity is in the view. Production lookups of guaranteed traits go straight to storage.
 */
export function createLookup(view: LookupView): Lookup {
  const { ctx, binding } = view;
  const { traits, instances, stores, projection, scope } = binding;
  if (binding.epoch !== storageEpoch) refreshViewBinding(binding);
  // Whether each selected trait is only read, in trait order. Anything else a walk is handed
  // comes from outside the entity's row.
  const reads: boolean[] = [];
  for (const part of projection) {
    if (typeof part === 'function') reads.push(false);
    else if (part.mode === 'read') reads.push(true);
    else return unreadable;
  }
  if (scope === null || traits.length === 0) return unreadable;

  let key = assertsEnabled ? 'a' : '';
  let dynamic = false;
  const guaranteed: boolean[] = [];
  const bound: unknown[] = [];
  for (let i = 0; i < traits.length; i++) {
    const trait = traits[i];
    const context = trait[$internal];
    const instance = instances[i];
    const table = context.storage === 'table';
    // An exposed tracking batch can outlive changes to the traits an entity holds.
    const required = !scope.isTracking && requiresTrait(scope.masks, instance);
    guaranteed.push(required);
    if (isMovable(context)) dynamic = true;
    key += `${trait.id}${table ? 't' : 's'}${reads[i] ? 'r' : ''}${required ? '' : '?'},`;
    const cursor = context.cursor;
    bound.push(
      stores[i],
      instance,
      table ? instance.inArchetype : instance.masks,
      instance.bitflag,
      context.get,
      cursor?.createLookup(reads[i] ? 'read' : 'plain', stores[i]),
      // A written trait that is watched hands out the cursor that tells of its writes.
      reads[i]
        ? undefined
        : cursor?.createLookup('write', stores[i], (entity) => {
            if (instance.watched) notifyChangeSubscribers(ctx, entity, instance);
          })
    );
  }
  if (dynamic) key += 'd';

  view.lookupState = { moved: false };
  return ensureLookupFactory(key, traits, reads, guaranteed, dynamic)(
    ctx,
    ctx.archetypes.rows,
    view,
    view.lookupState,
    memberError,
    missingError,
    ...bound
  );
}

function unreadable(): never {
  throw new Error(
    'Koota: [VIEW_GET] get finds the data traits of an entity in a query. Select one or more data traits and no relation target or world trait.'
  );
}

function memberError(entity: Entity): Error {
  return new Error(
    `Koota: [VIEW_MEMBER] get finds only entities in its view. Check with has first. Entity ${entity}.`
  );
}

function missingError(entity: Entity, trait: number): Error {
  return new Error(`Koota: [TRAIT_PRESENT] No value for trait ${trait} on entity ${entity}.`);
}

type LookupFactory = (...bound: unknown[]) => Lookup;

const factories = new Map<string, LookupFactory>();

/**
 * Compiles the source of a lookup for a list of traits. Table traits share the archetype tp and
 * the row. Traits stored by entity id share the page pg and the offset off. Every check runs
 * before a cursor moves, so a lookup that throws leaves the last one as it was.
 *
 * The lookup of watched traits is a function of its own, so a call site that inlines get takes
 * in only the path nobody watches.
 */
function ensureLookupFactory(
  key: string,
  traits: Trait[],
  reads: boolean[],
  guaranteed: boolean[],
  dynamic: boolean
): LookupFactory {
  let factory = factories.get(key);
  if (factory !== undefined) return factory;
  const names = ['ctx', 'rows', 'view', 'state', 'memberError', 'missingError'];
  const checks: string[] = [];
  const hoist: string[] = [];
  const written: number[] = [];
  // The steps and the values handed over for the path nobody watches and for the watched one.
  const plain: string[] = [];
  const watched: string[] = [];
  const values: string[] = [];
  const watchedValues: string[] = [];
  let tables = false;
  let sparse = false;
  for (let t = 0; t < traits.length; t++) {
    const context = traits[t][$internal];
    const table = context.storage === 'table';
    if (table) tables = true;
    else sparse = true;
    // The store, the instance, what tells whether an entity has the trait, the accessor of a
    // value kept another way and the two cursors.
    names.push(`s${t}`, `i${t}`, `h${t}`, `f${t}`, `g${t}`, `c${t}`, `x${t}`);
    const page = table ? 'tp' : 'pg';
    const offset = table ? 'row' : 'off';
    if (!guaranteed[t]) {
      checks.push(
        table
          ? `if (h${t}[tp] !== true) throw missingError(entity, ${traits[t].id});`
          : `if ((h${t}[pg][(entity << 22) >>> 20] & f${t}) === 0) throw missingError(entity, ${traits[t].id});`
      );
    }
    if (!reads[t]) written.push(t);
    const cursor = context.cursor;
    if (cursor === undefined) {
      // The stored value itself is handed over, as a walk hands it.
      const value =
        table || context.get === readAoS
          ? `s${t}[${page}][${offset}]`
          : `g${t}(ctx, entity & ${ENTITY_ID_MASK}, s${t})`;
      values.push(value);
      watchedValues.push(value);
      continue;
    }
    const held = cursor.compileLookup(`c${t}`, page, offset);
    hoist.push(held.init);
    plain.push(held.seek);
    values.push(`c${t}`);
    if (reads[t]) {
      // A read cursor serves both paths.
      watched.push(held.seek);
      watchedValues.push(`c${t}`);
      continue;
    }
    const told = cursor.compileLookup(`x${t}`, page, offset);
    hoist.push(told.init);
    watched.push(told.seek, `${told.entity} = entity;`);
    watchedValues.push(`x${t}`);
  }
  const single = traits.length === 1;
  const place = [tables ? 'tp, row' : '', sparse ? 'pg, off' : ''].filter(Boolean).join(', ');
  const counts = written.map((t) => `i${t}.version++;`).join(' ');
  // Several values are handed over in one list for each path, which holds its cursors for good.
  const hand = (list: string, handed: string[]) =>
    single
      ? `return ${handed[0]};`
      : `${handed.map((value, t) => (traits[t][$internal].cursor === undefined ? `${list}[${t}] = ${value};` : '')).join(' ')} return ${list};`;
  const body = `'use strict';
  ${hoist.join('\n  ')}
  ${single ? '' : `var out = [${values.map((value, t) => (traits[t][$internal].cursor === undefined ? 'undefined' : value)).join(', ')}];`}
  ${single || written.length === 0 ? '' : `var outWatched = [${watchedValues.map((value, t) => (traits[t][$internal].cursor === undefined ? 'undefined' : value)).join(', ')}];`}
  ${
    written.length === 0
      ? ''
      : `function watch(entity${place ? `, ${place}` : ''}) {
    ${watched.join('\n    ')}
    ${counts}
    ${hand('outWatched', watchedValues)}
  }`
  }
  return function get(entity) {
    ${dynamic ? 'if (state.moved) return view.get(entity);' : ''}
    ${assertsEnabled ? 'if (!view.has(entity)) throw memberError(entity);' : ''}
    ${tables ? 'var w = rows[(entity << 8) >>> 18], s = (entity << 22) >>> 21, tp = w[s], row = w[s + 1];' : ''}
    ${sparse ? 'var pg = (entity << 8) >>> 18, off = entity & 1023;' : ''}
    ${checks.join('\n    ')}
    ${written.length === 0 ? '' : `if (${written.map((t) => `i${t}.watched`).join(' || ')}) return watch(entity${place ? `, ${place}` : ''});`}
    ${plain.join('\n    ')}
    ${counts}
    ${hand('out', values)}
  };`;
  factory = new Function(...names, body) as LookupFactory;
  factories.set(key, factory);
  return factory;
}
