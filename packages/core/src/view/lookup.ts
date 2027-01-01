import { compileRowLookup } from '../archetype/entity-rows';
import { assertsEnabled } from '../build-flags';
import { compileFunction } from '../compile-function';
import { ENTITY_ID_MASK } from '../entity/handle';
import type { Entity } from '../entity/types';
import { requiresTrait } from '../query/sources';
import { readArchetype } from '../query/tables';
import { readAoS } from '../storage/accessors';
import { bindFlatColumns, isFlatSchema } from '../storage/flat';
import type { Schema } from '../storage/types';
import { notifyTraitChanged } from '../trait/hooks';
import { isMovable, storageEpoch } from '../trait/trait';
import type { TraitInstance } from '../trait/types';
import { refreshViewBinding } from './binding';
import type { Lookup, LookupView } from './types';

/**
 * A view's get finds one entity by its handle and hands over what each hands its callback for
 * the selected traits: a cursor for a schema trait and the stored value for any other. An
 * entity's row names its archetype and its place there, which the lookup finds once for every
 * selected table trait. A trait stored by entity id is found at the entity's id, in the world's
 * flat columns when it keeps them. A selected Row is that same place and a selected Archetype its
 * handle.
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
 * A trait that changes storage retires the lookups that read it, and so do flat columns that are
 * replaced. The first call to a retired lookup gives the view a new one and every call is handed
 * on to it, so a function read off the view earlier still works. A lookup's state is written
 * once, when it is retired, which lets V8 take the test as settled until then.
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
  // a trait by its place among them, -1 for the row or -2 for the archetype. Self and Index belong
  // only to each.
  const reads: boolean[] = [];
  const places: number[] = [];
  for (const part of projection) {
    if (typeof part === 'function' || part.type === 'read') {
      places.push(reads.length);
      reads.push(typeof part !== 'function');
    } else if (part.type === 'row') places.push(-1);
    else if (part.type === 'archetype') places.push(-2);
    else if ('instance' in part && part.type !== 'globalAbsent') return unreadable;
  }
  if (places.length === 0) return unreadable;

  let key =
    places.map((place) => (place >= 0 ? '' : place === -1 ? 'row' : 'archetype')).join('|') + ':';
  const guaranteed: boolean[] = [];
  const flats: boolean[] = [];
  const bound: unknown[] = [];
  const state = { moved: false };
  for (let i = 0; i < traits.length; i++) {
    const trait = traits[i];
    const instance = instances[i];
    const context = instance.context;
    const table = context.storage === 'table';
    // An exposed tracking batch can outlive changes to the traits an entity holds.
    const required = !scope.isTracking && requiresTrait(scope.masks, instance);
    guaranteed.push(required);
    // Tuple offsets are compiled into the lookup and can change when a schema is replaced.
    const cursor = context.cursor;
    // The lookup is told when the world replaces the columns or gives them up.
    const flat =
      table || cursor === undefined
        ? undefined
        : bindFlatColumns(ctx, trait.schema as Schema, stores[i] as object, state);
    flats.push(flat !== undefined);
    key += `${context.schemaId ?? trait.id}${table ? 't' : flat ? 'f' : 's'}${reads[i] ? 'r' : ''}${required ? '' : '?'},`;
    const from = flat ? flat.columns : stores[i];
    bound.push(
      stores[i],
      instance,
      table ? instance.inArchetype : instance.masks,
      instance.bitflag,
      context.get,
      cursor?.createLookup(reads[i] ? 'read' : 'plain', from, undefined, flat !== undefined),
      // A written trait that is watched hands out the cursor that tells of its writes.
      reads[i]
        ? undefined
        : cursor?.createLookup(
            'write',
            from,
            (entity) => notifyTraitChanged(ctx, entity, instance),
            flat !== undefined
          ),
      flat?.first
    );
  }

  view.lookupState = state;
  return ensureLookupFactory(key, instances, reads, guaranteed, places, flats)(
    ctx,
    ctx.archetypes.rows,
    view,
    view.lookupState,
    renewLookup,
    memberError,
    missingError,
    readArchetype,
    ...bound
  );
}

/** Serves a call to a retired lookup. The first one gives the view its new lookup. */
function renewLookup(view: LookupView, entity: Entity) {
  if (view.lookupState === undefined || view.lookupState.moved) view.get = createLookup(view);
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
 * the row. Traits stored by entity id share the page pg and the offset off, and one in flat
 * columns has the place of the id in them. Every check runs before a cursor moves, so a lookup
 * that throws leaves the last one as it was.
 *
 * The lookup of watched traits is a function of its own, so a call site that inlines get takes
 * in only the path nobody watches.
 *
 * The key line keeps every source distinct, since V8 hands identical sources one shared function
 * and feedback vector, and lookups of other traits would then be read as one.
 */
function ensureLookupFactory(
  key: string,
  instances: TraitInstance[],
  reads: boolean[],
  guaranteed: boolean[],
  places: number[],
  flats: boolean[]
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
    'readArchetype',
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
  // A row lookup gives both the archetype and the row.
  let tables = places.some((place) => place < 0);
  let sparse = false;
  let canMove = false;
  const ids: string[] = [];
  for (let t = 0; t < instances.length; t++) {
    const context = instances[t].context;
    const flat = flats[t];
    const table = context.storage === 'table';
    canMove ||= isMovable(context) || context.schemaId !== undefined;
    // A world takes up flat columns with its first page of the trait and may give them up later.
    canMove ||= !table && isFlatSchema(instances[t].trait.schema as Schema);
    if (table) tables = true;
    // A check of a flat trait reads the page of its marks.
    else if (!flat || (assertsEnabled && !guaranteed[t])) sparse = true;
    if (flat) ids.push(`id${t}`);
    // The store, the instance, what tells whether an entity has the trait, the accessor of a
    // value kept another way, the two cursors and the id flat columns start at.
    names.push(`s${t}`, `i${t}`, `h${t}`, `f${t}`, `g${t}`, `c${t}`, `x${t}`, `b${t}`);
    const at = table ? 'ta' : flat ? '' : 'pg';
    const slot = table ? 'row' : flat ? `id${t}` : 'off';
    if (assertsEnabled && !guaranteed[t]) {
      checks.push(
        table
          ? `if (h${t}[ta] !== true) throw missingError(entity, ${instances[t].trait.id});`
          : `if ((h${t}[pg][off << 2] & f${t}) === 0) throw missingError(entity, ${instances[t].trait.id});`
      );
    }
    if (!reads[t]) written.push(t);
    const cursor = context.cursor;
    if (cursor === undefined) {
      // The stored value itself is handed over, as a walk hands it.
      const value =
        table || context.get === readAoS
          ? `s${t}[${at}][${slot}]`
          : `g${t}(ctx, entity & ${ENTITY_ID_MASK}, s${t})`;
      values.push(value);
      watchedValues.push(value);
      continue;
    }
    const held = cursor.compileLookup(`c${t}`, at, slot);
    hoist.push(held.init);
    plain.push(held.seek);
    values.push(`c${t}`);
    if (reads[t]) {
      // A read cursor serves both paths.
      watched.push(held.seek);
      watchedValues.push(`c${t}`);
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
  // What is handed over, in selection order. A cursor is held for good.
  const handOver = (values: string[]) => (place: number) =>
    place === -1 ? 'row' : place === -2 ? 'readArchetype(ctx, ta)' : values[place];
  const handed = places.map(handOver(values));
  const handedWatched = places.map(handOver(watchedValues));
  const kept = places.map((place) => place >= 0 && instances[place].context.cursor !== undefined);
  const single = places.length === 1;
  const place = `${tables ? ', ta, row' : ''}${sparse ? ', pg, off' : ''}${ids.map((id) => `, ${id}`).join('')}`;
  const counts = written.map((t) => `i${t}.version++;`).join(' ');
  // Several values are handed over in one list for each path, which holds its cursors for good.
  const list = (values: string[]) =>
    `[${values.map((value, k) => (kept[k] ? value : 'undefined')).join(', ')}]`;
  const hand = (out: string, values: string[]) =>
    single
      ? `return ${values[0]};`
      : `${values.map((value, k) => (kept[k] ? '' : `${out}[${k}] = ${value};`)).join(' ')} return ${out};`;
  const body = `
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
    ${canMove ? 'if (state.moved) return renew(view, entity);' : ''}
    ${assertsEnabled ? 'if (!view.has(entity)) throw memberError(entity);' : ''}
    ${sparse ? `var pg = ${page}, off = ${offset};` : ''}
    ${ids.map((id) => `var ${id} = (entity & ${ENTITY_ID_MASK}) - b${id.slice(2)};`).join(' ')}
    ${tables ? compileRowLookup('rows', `entity & ${ENTITY_ID_MASK}`, 'ta', 'row') : ''}
    ${checks.join('\n    ')}
    ${told.length === 0 ? '' : `if (${told.map((t) => `i${t}.watched`).join(' || ')}) return watch(entity${place});`}
    ${plain.join('\n    ')}
    ${counts}
    ${hand('out', handed)}
  };`;
  factory = compileFunction(...names, body) as LookupFactory;
  factories.set(key, factory);
  return factory;
}
