import type { Entity } from '../entity/types';
import type { TraitAccessors, TraitInstance } from '../trait/types';
import type { WorldContext } from '../world/types';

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
      [P in keyof T]: T[P] extends (...args: never[]) => unknown
        ? ReturnType<T[P]>[][]
        : T[P] extends Tuple
          ? T[P][number][][]
          : T[P][][];
    };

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
export type Schema = SoASchema | AoSFactory | Record<string, never>;

type SoASchema = {
  [key: string]: number | bigint | string | boolean | null | undefined | Tuple | (() => unknown);
};

/**
 * Schemas accepted by trait(). Factories return an object, or null for a reference slot that is
 * empty until set. Primitive data belongs in a field.
 */
export type TraitSchema = SoASchema | (() => object | null) | Record<string, never>;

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
                ? T[K] extends ((...args: never[]) => unknown) | Tuple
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

// Add may create what the value lives in, so it takes the world. Set and the gets run only for
// members, whose storage is already there, so they take only where the value lives.
export type AddAccessor = (ctx: WorldContext, index: number, store: any, value?: any) => void;

export type SetAccessor = (index: number, store: any, value: any) => boolean;

export type GetAccessor = (index: number, store: any) => any;

export type GetIntoAccessor = (index: number, store: any, out: any) => any;

/**
 * Source for one cursor in one generated walk. Initialize once, bind before seek, seek before flush.
 * The fragments share locals derived from the cursor name, which must be unique in the walk, and
 * read the page and slot locals of the page loop that runs them.
 */
export type CursorSource = {
  /** Statements that capture cursor-owned data once per walk. */
  init: string;
  bind: string;
  seek: Record<CursorKind, string>;
  /** Empty for schemas whose fields are all written in place. */
  flush: Record<CursorKind, string>;
  /** Expression for whether a write cursor changed anything since seek. */
  changed: string;
};

/** Creates runtime cursors and compiles the storage code that drives them during a walk. */
export type CursorCompiler = {
  create(): CursorSet;
  /** A write cursor for one row that stays bound for a whole walk. */
  createFixed(): object;
  /** Reads one borrowed schema record per entity, in the given order. */
  createReader(
    store: Store<any>,
    visit: (record: object, index: number) => void
  ): (entities: readonly Entity[]) => void;
  compile(cursor: string, store: string, page?: string, offset?: string): CursorSource;
};

/**
 * Source for one table trait in a generated walk. The bind reads the chunk local tb plus the
 * cursor's index and the body reads the row local to plus that index. The probe is an expression
 * for the trait's column in the chunk local tp, undefined when the chunk's table lacks the trait.
 */
export type TableCursor = { index: number; bind: string; probe: string };

/** A write cursor detects changes. A plain cursor skips the checks. */
export type CursorKind = 'write' | 'plain';

/**
 * A cursor stands in for a SoA record during a walk. Scalar fields read and write the bound page
 * at the current offset, so nothing is copied per entity. A tuple field is an array the cursor
 * owns, filled when the cursor moves and stored back after the callback. A read cursor has no
 * setters and nothing of it is stored back.
 */
export type CursorSet = Record<CursorKind, object>;

/**
 * Entities that hold the same set of table traits, in adjacent rows. A row's address is its
 * chunk id times the chunk size plus its offset, and it indexes the store of every trait here.
 */
export type Table = {
  traits: TraitInstance[];
  /** The row accessors of each trait, kept beside it so moving a row loads nothing else. */
  accessors: RowAccessors[];
  /** The table reached by adding or removing one trait. */
  edges: Map<TraitInstance, Table>;
  /** Its chunks in row order. */
  chunks: Chunk[];
  length: number;
};

/** What table storage compiles for a trait's schema: how to copy a row and how to empty one. */
export type RowAccessors = {
  /** Undefined for a tag, which stores nothing. */
  copy: ((store: any, from: number, to: number) => void) | undefined;
  /** Releases the references a vacated row held. Undefined when it holds none. */
  clear: ((address: number, store: any) => void) | undefined;
};

/** The accessor set of a table trait, with the setup its world needs before the first row. */
export type TableAccessors = TraitAccessors & {
  onRegister: (ctx: WorldContext, instance: TraitInstance) => void;
  rowAccessors: RowAccessors;
};

/** The rows a list of entities has in one chunk, with their entity page when the list is split by it. */
export type RowGroup = {
  chunk: number;
  page: number;
  entities: Entity[];
  rows: number[];
  ids: number[];
};

/** Up to 1024 rows of one table. Its id indexes the store of every trait in the table. */
export type Chunk = { id: number; table: Table; entities: Entity[] };

/** The tables of one world and the row each entity occupies in them. */
export type TableStorage = {
  tables: Map<string, Table>;
  /** One plus the address of an entity's row, by entity page. Zero means it has no row. */
  rows: Uint32Array[];
  /** Chunk 0 belongs to no table. Its rows stand in for a trait an entity lacks. */
  chunks: (Chunk | undefined)[];
  /** The table of no traits, which holds no rows. */
  origin: Table;
  /**
   * The entity id whose row sits in a table wider than the traits it holds, or -1. A spawn
   * places its row before the traits arrive and a destroy keeps its row until the last one
   * leaves, so each moves the row once. Only that spawn or destroy finishes the move. Its
   * table is not exact until then.
   */
  moving: number;
  /** The traits of that table the moving entity does not hold. */
  unheld: TraitInstance[];
  /** Advances whenever a row is added, moved or removed. */
  version: number;
};
