import { compileRowAt } from '../archetype/row-pages';
import { assertsEnabled } from '../build-flags';
import { ENTITY_ID_MASK } from '../entity/handle';
import type { Entity } from '../entity/types';
import { $internal } from '../internal';
import { requiresTrait } from '../query/sources';
import { readTable } from '../query/tables';
import { readAoS } from '../storage/accessors';
import { notifyChangeSubscribers } from '../trait/hooks';
import { isMovable, storageEpoch } from '../trait/trait';
import type { Trait } from '../trait/types';
import { createRow, refreshViewBinding } from './binding';
import type { Lookup, LookupView, ViewBinding } from './types';

/**
 * A view's get finds one entity by its handle and hands over what each hands its callback for
 * the selected traits: a cursor for a schema trait and the stored value for any other. An
 * entity's row names its archetype and its place there, which the lookup finds once for every
 * selected table trait. A trait stored by entity id is found at the entity's id. A selected Row
 * is that same row, handed over in a record the lookup keeps.
 *
 * There is no callback to end after and no walk to hold structural changes back. A cursor names
 * a row and writes in place, so it stands for its entity until the next lookup on the view or
 * the next add, remove or destroy in the world.
 *
 * A trait nobody watches is counted as written when its cursor is handed out, and its cursor has
 * setters small enough that V8 always inlines them. What orders by the trait is read after the
 * write. A watched trait gets a cursor that tells of each assignment that changes a field, at
 * once, as set does. Whether a trait is watched is asked at the lookup. A read trait gets a
 * cursor without setters and is never counted. A value that is no cursor is handed over as
 * stored, and a change made inside it is not seen.
 *
 * The source is compiled once for each list of traits and where they are stored, and each view
 * binds its own function from it when the view is made. Reading a view's get is then a plain
 * load, and a call site that reads one view sees one function, which V8 can inline.
 *
 * A trait that changes storage retires the lookups that read it. The first call to a retired
 * lookup gives the view a new one and every call is handed on to it, so a function read off the
 * view earlier still works. A lookup's state is written once, when it is retired, which lets V8
 * take the test as settled until then.
 *
 * The lookup takes the entity to be in the view and to hold every selected trait. Development
 * builds check both.
 */
export function createLookup(view: LookupView): Lookup {
  const { ctx, binding } = view;
  const { traits, instances, stores, projection } = binding;
  // Only a query view has a get, so its scope is the query.
  const scope = binding.scope!;
  if (binding.epoch !== storageEpoch) refreshViewBinding(binding);
  // Whether each selected trait is only read, in trait order, and what each value handed over is:
  // a trait by its place among them, or -1 for the row. Self and Index belong only to each.
  const reads: boolean[] = [];
  const places: number[] = [];
  for (const part of projection) {
    if (typeof part === 'function' || part.type === 'read') {
      places.push(reads.length);
      reads.push(typeof part !== 'function');
    } else if (part.type === 'row') places.push(-1);
    else if ('instance' in part) return unreadable;
  }
  if (places.length === 0) return unreadable;

  let key = places.map((place) => (place === -1 ? 'row' : '')).join('|') + ':';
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
    key += `${trait.id}${table ? 't' : 's'}${reads[i] ? 'r' : ''}${required ? '' : '?'},`;
    const field = binding.fields?.[i];
    if (field) key += `f${field.id},`;
    const scalar = field?.stride === 0;
    const cursor = scalar ? undefined : context.cursor;
    bound.push(
      scalar ? (stores[i] as Record<string, unknown>)[field.key] : stores[i],
      instance,
      table ? instance.inArchetype : instance.masks,
      instance.bitflag,
      context.get,
      cursor?.createLookup(reads[i] ? 'read' : 'plain', stores[i]),
      // A written trait that is watched hands out the cursor that tells of its writes.
      reads[i]
        ? undefined
        : cursor?.createLookup('write', stores[i], (entity) =>
            notifyChangeSubscribers(ctx, entity, instance)
          )
    );
  }

  view.lookupState = { moved: false };
  return ensureLookupFactory(key, traits, binding.fields, reads, guaranteed, places)(
    ctx,
    ctx.archetypes.rows,
    view,
    view.lookupState,
    renewLookup,
    memberError,
    missingError,
    places.includes(-1) ? createRow() : undefined,
    readTable,
    ...bound
  );
}

/** Serves a call to a retired lookup. The first one gives the view its new lookup. */
function renewLookup(view: LookupView, entity: Entity) {
  if (view.lookupState === undefined) view.get = createLookup(view);
  return view.get(entity);
}

function unreadable(): never {
  throw new Error(
    'Koota: [VIEW_GET] get finds the data traits and the row of an entity in a query. Select one or more of them and no relation target or world trait.'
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
 * Compiles the source of a lookup for a list of traits. Table traits share the archetype ta and
 * the row. Traits stored by entity id share the page pg and the offset off. Every check runs
 * before a cursor moves, so a lookup that throws leaves the last one as it was.
 *
 * The lookup of watched traits is a function of its own, so a call site that inlines get takes
 * in only the path nobody watches.
 *
 * The key line keeps every source distinct, since V8 hands identical sources one shared function
 * and feedback vector, and lookups of other traits would then be read as one.
 */
function ensureLookupFactory(
  key: string,
  traits: Trait[],
  fields: ViewBinding['fields'],
  reads: boolean[],
  guaranteed: boolean[],
  places: number[]
): LookupFactory {
  let factory = factories.get(key);
  if (factory !== undefined) return factory;
  const names = [
    'ctx',
    'rows',
    'view',
    'state',
    'renew',
    'memberError',
    'missingError',
    'rw',
    'readTable',
  ];
  const checks: string[] = [];
  const hoist: string[] = [];
  const written: number[] = [];
  const told: number[] = [];
  // The steps and the values handed over for the path nobody watches and for the watched one.
  const plain: string[] = [];
  const watched: string[] = [];
  const values: string[] = [];
  const watchedValues: string[] = [];
  // The row is found as a table trait's is.
  const rowed = places.includes(-1);
  let tables = rowed;
  let sparse = false;
  if (rowed) {
    plain.push('rw.table = readTable(ctx, ta); rw.index = row;');
    watched.push('rw.table = readTable(ctx, ta); rw.index = row;');
  }
  for (let t = 0; t < traits.length; t++) {
    const context = traits[t][$internal];
    const table = context.storage === 'table';
    if (table) tables = true;
    else sparse = true;
    // The store, the instance, what tells whether an entity has the trait, the accessor of a
    // value kept another way and the two cursors.
    names.push(`s${t}`, `i${t}`, `h${t}`, `f${t}`, `g${t}`, `c${t}`, `x${t}`);
    const at = table ? 'ta' : 'pg';
    const slot = table ? 'row' : 'off';
    if (assertsEnabled && !guaranteed[t]) {
      checks.push(
        table
          ? `if (h${t}[ta] !== true) throw missingError(entity, ${traits[t].id});`
          : `if ((h${t}[pg][off << 2] & f${t}) === 0) throw missingError(entity, ${traits[t].id});`
      );
    }
    const field = fields?.[t];
    if (!reads[t]) written.push(t);
    const cursor = field?.stride === 0 ? undefined : context.cursor;
    if (cursor === undefined) {
      // The stored value itself is handed over, as a walk hands it.
      const value =
        table || field || context.get === readAoS
          ? `s${t}[${at}][${slot}]`
          : `g${t}(ctx, entity & ${ENTITY_ID_MASK}, s${t})`;
      values.push(value);
      watchedValues.push(value);
      continue;
    }
    const held = cursor.compileLookup(`c${t}`, at, slot);
    hoist.push(held.init);
    plain.push(held.seek);
    const value = field ? `c${t}[${JSON.stringify(field.key)}]` : `c${t}`;
    values.push(value);
    if (reads[t]) {
      // A read cursor serves both paths.
      watched.push(held.seek);
      watchedValues.push(value);
      continue;
    }
    told.push(t);
    const telling = cursor.compileLookup(`x${t}`, at, slot);
    hoist.push(telling.init);
    watched.push(telling.seek, `${telling.entity} = entity;`);
    watchedValues.push(`x${t}`);
  }
  // An entity's page and its offset there, read off the handle.
  const page = '(entity << 8) >>> 18';
  const offset = '(entity & 1023)';
  // What is handed over, in selection order. A cursor and the row are held for good.
  const handed = places.map((place) => (place === -1 ? 'rw' : values[place]));
  const handedWatched = places.map((place) => (place === -1 ? 'rw' : watchedValues[place]));
  const kept = places.map(
    (place) =>
      place === -1 || (fields?.[place]?.stride !== 0 && traits[place][$internal].cursor !== undefined)
  );
  const single = places.length === 1;
  const place = `${tables ? ', ta, row' : ''}${sparse ? ', pg, off' : ''}`;
  const counts = written.map((t) => `i${t}.version++;`).join(' ');
  // Several values are handed over in one list for each path, which holds its cursors for good.
  const list = (values: string[]) =>
    `[${values.map((value, k) => (kept[k] ? value : 'undefined')).join(', ')}]`;
  const hand = (out: string, values: string[]) =>
    single
      ? `return ${values[0]};`
      : `${values.map((value, k) => (kept[k] ? '' : `${out}[${k}] = ${value};`)).join(' ')} return ${out};`;
  const body = `'use strict';
  // ${key}
  ${hoist.join('\n  ')}
  ${single ? '' : `var out = ${list(handed)};`}
  ${single || told.length === 0 ? '' : `var outWatched = ${list(handedWatched)};`}
  ${
    told.length === 0
      ? ''
      : `function watch(entity${place}) {
    ${watched.join('\n    ')}
    ${counts}
    ${hand('outWatched', handedWatched)}
  }`
  }
  return function get(entity) {
    ${traits.some((trait) => isMovable(trait[$internal])) ? 'if (state.moved) return renew(view, entity);' : ''}
    ${assertsEnabled ? 'if (!view.has(entity)) throw memberError(entity);' : ''}
    ${sparse ? `var pg = ${page}, off = ${offset};` : ''}
    ${tables ? `var w = rows[${sparse ? 'pg' : page}]; ${compileRowAt('w', sparse ? 'off' : offset)}` : ''}
    ${checks.join('\n    ')}
    ${told.length === 0 ? '' : `if (${told.map((t) => `i${t}.watched`).join(' || ')}) return watch(entity${place});`}
    ${plain.join('\n    ')}
    ${counts}
    ${hand('out', handed)}
  };`;
  factory = new Function(...names, body) as LookupFactory;
  factories.set(key, factory);
  return factory;
}
