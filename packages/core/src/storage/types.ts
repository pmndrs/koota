import type {
  $held,
  $movedRead,
  $movedSparse,
  $movedWrite,
  $read,
  $sparse,
  $write,
} from '../internal';
import type { Entity } from '../entity/types';
import type { TraitAccessors } from '../trait/types';
import type { WorldContext } from '../world/types';
import type { NumericArray, NumericDescriptor, NumericInfo } from './numeric';

export type NumericColumn = NumericArray['prototype'];
export type Column = unknown[] | NumericColumn;

// The prototype accepts either backing buffer. The length constructor always uses ArrayBuffer.
type NumericStorage<A extends NumericArray, S extends boolean> = S extends true
  ? A['prototype']
  : InstanceType<A>;

/**
 * Paged storage type for trait data.
 * - AoS: store[pageId][offset] = instance
 * - SoA: store.key[pageId][offset] = value
 * - SoA tuple: store.key[pageId][offset * stride + element] = value
 * SoA column capacity may grow in place. Length is capacity, not trait membership.
 */
export type Store<T extends Schema = any> = T extends AoSFactory
  ? ReturnType<T>[][]
  : {
      [P in keyof T]: T[P] extends NumericDescriptor
        ? NumericStorage<NumericInfo<T[P]>['array'], NumericInfo<T[P]>['shared']>[]
        : T[P] extends (...args: never[]) => unknown
          ? ReturnType<T[P]>[][]
          : T[P] extends Tuple
            ? T[P][number][][]
            : T[P][][];
    };

/** Typed array views share storage. Copies such as slice and map stay writable. */
type ReadonlyNumericColumn<C> = {
  readonly [
    K in keyof C as K extends 'copyWithin' | 'fill' | 'reverse' | `set${string}` | 'sort' ? never : K
  ]: K extends 'subarray' | 'valueOf'
    ? C[K] extends (...args: infer A) => unknown
      ? (...args: A) => ReadonlyNumericColumn<C>
      : never
    : K extends 'reduce' | 'reduceRight'
      ? ColumnReduce<ReadonlyNumericColumn<C>>
      : ReadonlyColumnMethod<C[K], C>;
};

/** Array callbacks receive the column as their last argument. */
type ReadonlyColumnMethod<F, C> = F extends (...args: infer A) => infer R
  ? A extends [(value: number, index: number, column: C) => infer V, ...infer Rest]
    ? (
        callback: (value: number, index: number, column: ReadonlyNumericColumn<C>) => V,
        ...args: Rest
      ) => R
    : F
  : F;

type ColumnReduce<C> = {
  (callback: (sum: number, value: number, index: number, column: C) => number): number;
  <T>(callback: (sum: T, value: number, index: number, column: C) => T, initial: T): T;
};

/** Readonly removes call signatures from function-valued fields. */
type ReadonlyValue<V> = V extends (...args: never[]) => unknown ? V : Readonly<V>;

type ReadonlyColumn<C> = C extends (infer V)[]
  ? readonly ReadonlyValue<V>[]
  : ReadonlyNumericColumn<C>;

type ReadonlyPages<P> = P extends (infer C)[] ? readonly ReadonlyColumn<C>[] : never;

export type ReadonlyStore<S> = S extends unknown[]
  ? ReadonlyPages<S>
  : { readonly [K in keyof S]: ReadonlyPages<S[K]> };

/**
 * Storage layout type.
 * - 'soa': Struct of Arrays - properties stored in separate arrays
 * - 'aos': Array of Structs - instances stored directly
 * - 'tag': No data storage - empty schema marker
 */
export type StoreType = 'aos' | 'soa' | 'tag';

/**
 * Where a trait's rows live.
 * - 'sparse': the row is the entity id, so it never moves
 * - 'table': entities holding the same table traits are packed into adjacent rows
 */
export type TraitStorage = 'sparse' | 'table';

/**
 * Schema definition for traits.
 * Can be a SoA object schema, an AoS factory function, or an empty object (tag).
 */
export type Schema = SoASchema<NumericDescriptor> | AoSFactory | Record<string, never>;

type SoASchema<Extra = never> = {
  [key: string]:
    number | bigint | string | boolean | null | undefined | Tuple | (() => unknown) | Extra;
};

/**
 * Schemas accepted by trait(). Factories return an object, or null for a reference slot that is
 * empty until set. Primitive data belongs in a field.
 */
export type TraitSchema =
  SoASchema<NumericDescriptor> | (() => object | null) | Record<string, never>;

/** Pairs store a separate record for each target and have no numeric columns. */
export type RelationSchema = SoASchema | (() => object | null) | Record<string, never>;

/**
 * A field or whole trait value that has no default and must be given on add.
 * It is typed as a factory so records and stores read its value type like any other factory.
 */
export type RequiredField<T = unknown> = (() => T) & { readonly required: true };

/**
 * A fixed-length list of primitives, such as a vector, quaternion, matrix or Euler.
 * Its length is the stride of the column that stores it.
 */
type Tuple = readonly [TupleElement, ...TupleElement[]];

type TupleElement = number | bigint | string | boolean | null | undefined;

/** Widens boolean defaults, and number and string literals in readonly tuples. */
type WidenTuple<T extends Tuple> = {
  -readonly [I in keyof T]: T[I] extends boolean
    ? boolean
    : T extends unknown[]
      ? T[I]
      : T[I] extends number
        ? number
        : T[I] extends string
          ? string
          : T[I];
};

/**
 * Factory function for AoS (Array of Structs) storage.
 * Returns a single instance that will be stored per entity.
 */
export type AoSFactory = () => unknown;

/**
 * Normalizes schema types to their primitive forms.
 * Ensures that explicit values like true, false or "string literal" are
 * normalized to their primitive types (boolean, string, etc).
 */
export type Norm<T extends Schema> =
  T extends Record<string, never>
    ? T
    : T extends RequiredField
      ? T
      : T extends AoSFactory
        ? () => ReturnType<T> extends number
            ? number
            : ReturnType<T> extends boolean
              ? boolean
              : ReturnType<T> extends string
                ? string
                : ReturnType<T>
        : {
              [K in keyof T]: T[K] extends object
                ? T[K] extends ((...args: never[]) => unknown) | Tuple | NumericDescriptor
                  ? T[K]
                  : never
                : T[K] extends boolean
                  ? boolean
                  : T[K];
            }[keyof T] extends never
          ? never
          : {
              [K in keyof T]: T[K] extends boolean
                ? boolean
                : T[K] extends Tuple
                  ? WidenTuple<T[K]>
                  : T[K];
            };

// Accessors share the (ctx, index, store) prefix whatever kind of trait they belong to. A table
// trait's accessor finds the entity's row through the world.
export type AddAccessor = (ctx: WorldContext, index: number, store: any, value?: any) => void;

export type SetAccessor = (ctx: WorldContext, index: number, store: any, value: any) => void;

export type GetAccessor = (ctx: WorldContext, index: number, store: any) => any;

export type GetIntoAccessor = (ctx: WorldContext, index: number, store: any, out: any) => any;

/**
 * Source for one cursor in one generated walk. Initialize once, bind before seek, seek before flush.
 * The fragments share locals derived from the cursor name, which must be unique in the walk, and
 * read the page and slot locals of the page loop that runs them.
 */
export type CursorSource = {
  /** Statements that capture store data once when the walk binds its stores. */
  hoist: string;
  /** Statements that capture cursor-owned data once per walk. */
  init: string;
  bind: string;
  seek: string;
  /** Empty for schemas whose fields are all written in place. */
  flush: Record<CursorKind, string>;
  /** Expression for the flag a write cursor raises when it changes anything. The walk lowers it. */
  changed: string;
};

export type LookupSource = {
  /** Statements that capture cursor-owned data once, when the lookup is made. */
  init: string;
  /** Statements that put the cursor on its row and fill its tuple copies. */
  seek: string;
  /** Expression for the slot a write cursor keeps its entity in. */
  entity: string;
};

/** Creates runtime cursors and compiles the storage code that drives them during a walk. */
export type CursorCompiler = {
  create(): CursorSet;
  /** A write cursor for one row that stays bound for a whole walk. */
  createFixed(): object;
  /**
   * A cursor a read by entity hands out, which stays on its row until the next lookup. A write
   * cursor calls tell with its entity after each write that changes a value.
   */
  createLookup(kind: CursorKind | 'read', store: Store<any>, tell?: (entity: Entity) => void): object;
  /** Source that moves a lookup cursor to the row the page and offset name. */
  compileLookup(cursor: string, page: string, offset: string): LookupSource;
  /** Reads one borrowed schema record per entity, in the given order. */
  createReader(
    store: Store<any>,
    visit: (record: object, index: number) => void
  ): (entities: readonly Entity[]) => void;
  /** Reads one borrowed table record per entity, in the given order. */
  createTableReader(
    rows: Uint32Array[],
    store: Store<any>,
    visit: (record: object | undefined, index: number) => void
  ): (entities: readonly Entity[]) => void;
  compile(cursor: string, store: string, page?: string, offset?: string): CursorSource;
  /**
   * The bind for a walk that keeps a cursor of its own for each page, in a list by page that the
   * pool local names. A page change then takes the page's cursor, where the bind of one cursor
   * stores every column into it again. A cursor takes its columns the first time its page is
   * met. Undefined when a bind stores nothing in the cursor, which leaves nothing to save.
   */
  compilePool(cursor: string, store: string, pool: string): string | undefined;
  /** A read only copy of one row, which holds the values themselves. */
  createCopy(): object;
  /** Fills a read-only copy when the walk knows the entity id instead of the row. */
  readCopy(ctx: WorldContext, index: number, store: Store<any>, copy: object): void;
  /** Statements that fill a copy from the row the page and offset locals name. */
  compileCopy(copy: string, store: string, page: string, offset: string): string;
};

/**
 * Source for one table trait in a generated walk. The bind reads the archetype local tb plus the
 * cursor's index and the body reads the row local to plus that index. The probe is an expression
 * for the trait's column in the archetype local tp, undefined when the archetype lacks the trait.
 */
export type TableCursor = { index: number; bind: string; probe: string };

/** A write cursor detects changes. A plain cursor skips the checks. */
export type CursorKind = 'write' | 'plain';

/**
 * A cursor stands in for a SoA record during a walk. Scalar fields read and write the bound page
 * at the current offset, so nothing is copied per entity. A tuple field is an array the cursor
 * owns, filled when the cursor moves or on first access for multi-field traits, and stored back
 * after the callback when touched. A read cursor has no setters and nothing of it is stored back.
 */
export type CursorSet = Record<CursorKind | 'read', object>;

/**
 * The columns that hold the rows of one archetype: every stored field of its table traits. A
 * trait's store holds one column per archetype for each field, found by the archetype's id, and a
 * row indexes it.
 */
export type ColumnSet = {
  /** For each stored field, its columns by archetype id. A row moves by going through the list. */
  columns: Column[][];
  /** How many elements a row takes in each column. */
  strides: number[];
  /** Column kinds and strides, shared by the generated row helpers. */
  layout: string;
  /** Copies one row to a row of another archetype. Compiled for the layout. */
  copy: (
    columns: Column[][],
    fromArchetype: number,
    from: number,
    toArchetype: number,
    to: number
  ) => void;
  /** Copies one row to another row of the same archetype, loading each column once. */
  swap: (columns: Column[][], archetype: number, from: number, to: number) => void;
  /** The clear functions of the traits whose rows hold references, and the store of each. */
  clears: ((archetype: number, row: number, store: any) => void)[];
  clearStores: unknown[];
  /** Writes only schema defaults for a new row when no trait values were given on spawn. */
  fillDefaults: ((row: number) => void) | undefined;
};

/**
 * What a trait carries for access by entity id alone: a reader, writer, table membership list,
 * and sparse flag. Written once on first shared registration, with promoted traits adding the
 * moved symbols so unpromoted traits retain V8 constant-field tracking.
 */
export type EntityAccess = {
  [$read]?: ((eid: number, out?: Record<string, unknown>) => unknown) | undefined;
  [$write]?: ((eid: number, value: unknown) => void) | undefined;
  [$held]?: boolean[];
  [$sparse]?: boolean | undefined;
  [$movedRead]?: ((eid: number, out?: Record<string, unknown>) => unknown) | undefined;
  [$movedWrite]?: ((eid: number, value: unknown) => void) | undefined;
  [$movedSparse]?: boolean | undefined;
};

/** What table storage compiles for a trait's schema: how to fill a row and how to empty one. */
export type RowAccessors = {
  /** Releases the references a vacated row held. Undefined when it holds none. */
  clear: ((archetype: number, row: number, store: any) => void) | undefined;
  /** Makes the record to store from the value given on add. It can run user factories. */
  init: (value: unknown) => unknown;
  /** Stores a record at a row of an archetype. Undefined for a tag. */
  write: ((store: any, archetype: number, row: number, record: unknown) => void) | undefined;
};

/** The accessor set of a table trait, with what fills and empties a row. */
export type TableAccessors = TraitAccessors & {
  rowAccessors: RowAccessors;
};
