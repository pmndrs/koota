import type { Entity } from '../entity/types';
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

// Accessors share the (ctx, index, store) prefix whatever kind of trait they belong to.
export type AddAccessor = (ctx: WorldContext, index: number, store: any, value?: any) => void;

export type SetAccessor = (ctx: WorldContext, index: number, store: any, value: any) => boolean;

export type GetAccessor = (ctx: WorldContext, index: number, store: any) => any;

export type GetIntoAccessor = (ctx: WorldContext, index: number, store: any, out: any) => any;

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
  /**
   * A read cursor of its own and a function that moves it to an entity and returns it. Moving
   * binds the entity's page and offset, so nothing is copied but tuple fields.
   */
  createAt(store: Store<any>): (entity: Entity) => object;
  compile(cursor: string, store: string): CursorSource;
  /** A read only copy of one row, which holds the values themselves. */
  createCopy(): object;
  /** Statements that fill a copy from the row the page loop locals name. */
  compileCopy(copy: string, store: string): string;
};

/** A write cursor detects changes. A plain cursor skips the checks. */
export type CursorKind = 'write' | 'plain';

/**
 * A cursor stands in for a SoA record during a walk. Scalar fields read and write the bound page
 * at the current offset, so nothing is copied per entity. A tuple field is an array the cursor
 * owns, filled when the cursor moves and stored back after the callback. A read cursor has no
 * setters and nothing of it is stored back.
 */
export type CursorSet = Record<CursorKind | 'read', object> & {
  /** Hands each cursor the store its at reads. */
  attach(store: Store<any>): void;
};
