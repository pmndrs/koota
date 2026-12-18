import type { Column } from './types';

/** Custom columns grow with their table. The factory copies and releases the old storage. */
export type ColumnFactories = Record<
  string,
  (world: object, capacity: number, previous?: Column) => Column | BigInt64Array | BigUint64Array
>;

type ColumnAllocator = {
  bind(declared: object, fields: object): ColumnFactories | undefined;
  release(world: object): void;
};

export let columnAllocator: ColumnAllocator | undefined;

export function unstable_setColumnAllocator(allocator: ColumnAllocator | undefined) {
  columnAllocator = allocator;
}

export type TableAllocator = { world: object; fields: ColumnFactories };

/** A shared store can hold tables from several worlds. Each instance has one owner. */
export const tableAllocators = new WeakMap<object, TableAllocator>();
