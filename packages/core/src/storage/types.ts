import type {
  $held,
  $movedRead,
  $movedSparse,
  $movedWrite,
  $read,
  $sparse,
  $write,
} from '../internal';
import type { EntityRows } from '../archetype/entity-rows';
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
        : T[P] extends Tuple
          ? T[P][number][][]
          : FieldValue<T[P]>[][];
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
type ReadonlyValue<V> = V extends (...args: never[]) => unknown
  ? V
  : V extends ResizableTable<infer C>
    ? Table<{ readonly [K in keyof C]: ReadonlyColumn<C[K]> }>
    : Readonly<V>;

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

type TupleElement = number | bigint | string | boolean;
type Primitive = TupleElement | null | undefined;

type SoASchema<Extra = never> = {
  [key: string]: Primitive | Tuple | (() => unknown) | Extra;
};

/** Check each possible length against the whole field. Only one fixed stride can pass. */
type FixedTuple<
  Field,
  Size = Field extends readonly unknown[] ? Field['length'] : never,
> = Size extends number
  ? number extends Size
    ? never
    : [Field] extends [Tuple & { length: Size }]
      ? unknown
      : never
  : never;

/** Primitive arrays in a record describe packed tuples. Factories own their return values. */
export type CheckTuple<T> = Extract<T, readonly Primitive[]> extends never ? unknown : FixedTuple<T>;

export type CheckTuples<S> = {
  [K in keyof S]: CheckTuple<S[K]>;
};

/** A tuple literal creates a packed column. A factory creates an array per entity. */
export type RecordDefaults<T, Packed extends Tuple = never> = {
  [K in keyof T]-?: T[K] extends Primitive | Packed | AoSFactory | NumericDescriptor
    ? T[K]
    : Extract<T[K], Primitive> | ((() => T[K]) & { readonly required?: never });
};

/**
 * Schemas accepted by trait(). Factories return an object, or null for a reference slot that is
 * empty until set. Primitive data belongs in a field.
 */
export type TraitSchema =
  SoASchema<NumericDescriptor> | (() => object | null) | Record<string, never>;

/** Describes a row of a table that an entity owns. It takes the fields a trait takes. */
export type RowSchema = SoASchema<NumericDescriptor>;

/**
 * The columns of a page of a store. A factory has one array of records, a schema one array per field.
 */
export type StorePage<S> = S extends readonly unknown[]
  ? S[number]
  : { readonly [P in keyof S]: S[P] extends readonly unknown[] ? S[P][number] : never };

export type RowColumns<S extends RowSchema> = StorePage<Store<S>>;

/** Dense rows sharing one index. A tuple of length n starts at row * n in its column. */
export type Table<C = unknown> = {
  /** Only the first count rows are occupied. Columns can have spare capacity. */
  readonly count: number;
  /** Advances when the rows change, including their order. Value writes leave it alone. */
  readonly revision: number;
  readonly columns: C;
};

/** Spreading a table copies its data and leaves this method on the prototype. */
declare class TableResize {
  /** Keeps existing rows and gives new ones their defaults. Read the arrays again after growth. */
  resize(count: number): void;
}

/** A table whose owner can change the number of rows. */
export type ResizableTable<C = unknown> = Table<C> & TableResize;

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
export type Tuple = readonly [TupleElement, ...TupleElement[]];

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
 * Source for one cursor in one generated walk. Initialize once, then bind before seek. Every
 * field is read and written in place, so nothing is stored back after the callback. The
 * fragments share locals derived from the cursor name, which must be unique in the walk, and
 * read the page and slot locals of the page loop that runs them.
 */
export type CursorSource = {
  /** Statements that capture store data once when the walk binds its stores. */
  hoist: string;
  /** Statements that capture the cursor's tuple cursors once per walk. */
  init: string;
  bind: string;
  seek: string;
  /** Expression for the flag a write cursor raises when it changes anything. The walk lowers it. */
  changed: string;
};

export type LookupSource = {
  /** Statements that capture the cursor's tuple cursors once, when the lookup is made. */
  init: string;
  /** Statements that put the cursor on its row. */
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
   * cursor calls tell with its entity after each write that changes a value. A flat lookup is
   * given the column of each field where another is given the store.
   */
  createLookup(
    kind: CursorKind | 'read',
    store: Store<any> | Record<string, NumericColumn>,
    tell?: (entity: Entity) => void,
    flat?: boolean
  ): object;
  /**
   * Source that moves a lookup cursor to the row the page and offset name. A flat lookup has no
   * page, and its offset is the place in the column.
   */
  compileLookup(cursor: string, page: string, offset: string): LookupSource;
  /** Reads one borrowed schema record per entity, in the given order. */
  createReader(
    store: Store<any>,
    visit: (record: object, index: number) => void
  ): (entities: readonly Entity[]) => void;
  /** Reads one borrowed table record per entity, in the given order. */
  createTableReader(
    rows: EntityRows,
    store: Store<any>,
    visit: (record: object | undefined, index: number) => void
  ): (entities: readonly Entity[]) => void;
  compile(cursor: string, store: string, page?: string, offset?: string): CursorSource;
  /**
   * The bind for a walk that keeps a cursor of its own for each page, in a list by page that the
   * pool local names. A page change then takes the page's cursor, where the bind of one cursor
   * stores every column into it again. A cursor takes its columns the first time its page is
   * met. The source also names the page cursor's tuple cursors, as init does for one cursor.
   */
  compilePool(cursor: string, store: string, pool: string): string;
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
 * A cursor stands in for a SoA record during a walk. Its fields read and write the bound page at
 * the current offset, so nothing is copied per entity. A tuple field hands out a tuple cursor,
 * which is told where its row's elements start and does the same for them. A read cursor has no
 * setters.
 */
export type CursorSet = Record<CursorKind | 'read', object>;

/** The name a tuple cursor gives the element at an index, as in $0. */
type ElementName<I> = I extends `${number}` ? `$${I}` : never;

/**
 * The elements a tuple cursor names. A tuple of more than sixteen, or of a length the type does
 * not know, names none and is reached with at and set.
 */
type NamedElements<T extends readonly unknown[]> = T['length'] extends
  1 | 2 | 3 | 4 | 5 | 6 | 7 | 8 | 9 | 10 | 11 | 12 | 13 | 14 | 15 | 16
  ? T
  : [];

/**
 * What a tuple field of a read cursor hands out. A tuple is stored as elements of one column, so
 * there is no array to hand over. The tuple cursor reads them where they are stored, and it
 * moves with the cursor it came from, so copy with read to keep a value.
 */
export type ReadonlyTupleCursor<T extends readonly unknown[], C = readonly T[number][]> = {
  /** Each element under its index, as in $0. */
  readonly [I in keyof NamedElements<T> as ElementName<I>]: NamedElements<T>[I];
} & {
  /** The element at an index of the tuple. */
  at<I extends number>(index: I): T[I & keyof T];
  /** Copies the tuple into a new array, or into out. */
  read(): { -readonly [I in keyof T]: T[I] };
  read<O extends { [index: number]: T[number] }>(out: O): O;
  /** The column that stores the tuple and the index of its first element there. */
  readonly array: C;
  readonly offset: number;
};

/**
 * What a tuple field of a cursor hands out. It reads and writes the tuple's elements where they
 * are stored, so a write is in the world at once. It moves with the cursor it came from.
 */
export type TupleCursor<T extends readonly unknown[], C = T[number][]> = {
  /** Each element under its index, as in $0. */
  [I in keyof NamedElements<T> as ElementName<I>]: NamedElements<T>[I];
} & {
  /** The element at an index of the tuple. */
  at<I extends number>(index: I): T[I & keyof T];
  /** Stores the element at an index of the tuple. */
  set<I extends number>(index: I, value: T[I & keyof T]): void;
  /** Copies the tuple into a new array, or into out. */
  read(): { -readonly [I in keyof T]: T[I] };
  read<O extends { [index: number]: T[number] }>(out: O): O;
  /** Stores every element of the tuple from an array. */
  write(value: Readonly<T>): void;
  /**
   * The column that stores the tuple and the index of its first element there. A write made
   * through the column is not detected as a change.
   */
  readonly array: C;
  readonly offset: number;
};

/** The elements of a field stored as a tuple. Never for any other field. */
type TupleField<F> = F extends NumericDescriptor
  ? NumericInfo<F>['value'] extends infer V extends readonly unknown[]
    ? V
    : never
  : F extends (...args: never[]) => unknown
    ? never
    : F extends Tuple
      ? F
      : never;

type TupleColumn<F> = F extends NumericDescriptor
  ? NumericStorage<NumericInfo<F>['array'], NumericInfo<F>['shared']>
  : F extends Tuple
    ? F[number][]
    : never;

/** One object type for an intersection of them, with each field's modifiers kept. */
type Flatten<T> = { [K in keyof T]: T[K] };

export type FieldValue<F> = F extends NumericDescriptor
  ? NumericInfo<F>['value']
  : F extends (...args: never[]) => unknown
    ? ReturnType<F>
    : F;

/**
 * What a walk or a read by entity hands out for a trait. A schema trait gets a cursor, whose
 * fields read and write the entity's row and whose tuple fields are tuple cursors. A trait
 * stored whole hands out its stored value and a tag has nothing to hand out.
 */
export type SchemaCursor<S extends Schema> = S extends AoSFactory
  ? ReturnType<S>
  : S extends Record<string, never>
    ? undefined
    : Flatten<
        { [P in keyof S as [TupleField<S[P]>] extends [never] ? P : never]: FieldValue<S[P]> } & {
          readonly [P in keyof S as [TupleField<S[P]>] extends [never] ? never : P]: TupleCursor<
            TupleField<S[P]>,
            TupleColumn<S[P]>
          >;
        }
      >;

/** The same for a trait that is only read. */
export type ReadonlySchemaCursor<S extends Schema> = S extends AoSFactory
  ? ReadonlyValue<ReturnType<S>>
  : S extends Record<string, never>
    ? undefined
    : {
        readonly [P in keyof S]: [TupleField<S[P]>] extends [never]
          ? FieldValue<S[P]>
          : ReadonlyTupleCursor<TupleField<S[P]>, ReadonlyColumn<TupleColumn<S[P]>>>;
      };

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
  /** For each trait of the archetype, where its columns start in the list. */
  starts: number[];
  /** Copies one row to a row of another archetype. Compiled for the layout. */
  copy: (
    columns: Column[][],
    fromArchetype: number,
    from: number,
    toArchetype: number,
    to: number
  ) => void;
  /**
   * Copies one row to another row of the same archetype. It holds the archetype's columns, so it is
   * bound when first needed and again when a column is replaced.
   */
  swap: ((from: number, to: number) => void) | undefined;
  /** The kind and stride of every column, which keys the compiled functions above. */
  layout: string;
  /** The clear functions of the traits whose rows hold references, and the store of each. */
  clears: ((archetype: number, row: number, store: any) => void)[];
  clearStores: unknown[];
  /** Writes the constant defaults of the traits that have them to a new row. */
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
