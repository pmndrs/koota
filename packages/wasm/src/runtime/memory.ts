import { unstable_setColumnAllocator } from '@koota/core';
import { HEAP_START } from '../layout.ts';

export type ColumnType =
  'f32' | 'f64' | 'i8' | 'u8' | 'i16' | 'u16' | 'i32' | 'u32' | 'i64' | 'u64' | 'bool';

/** A field's element type and tuple length. Scalars have length 0. */
export type Column = { type: ColumnType; len: number };

export type MemoryOptions = {
  /** Bytes reserved for the world. The memory never grows, so views never detach. */
  memory?: number;
  /**
   * Where number fields of traits declared in TS live. They stay in JS arrays by default, and f64
   * moves them into Wasm memory with the rest of the world.
   */
  numbers?: 'f64' | 'js';
};

export type Block = { address: number; bytes: number };

const arrays = {
  f32: Float32Array,
  f64: Float64Array,
  i8: Int8Array,
  u8: Uint8Array,
  i16: Int16Array,
  u16: Uint16Array,
  i32: Int32Array,
  u32: Uint32Array,
  i64: BigInt64Array,
  u64: BigUint64Array,
  // A byte that is 0 or 1, which is how Rust lays out a bool.
  bool: Uint8Array,
};

type Heap = {
  memory: WebAssembly.Memory;
  u8: Uint8Array;
  u16: Uint16Array;
  u32: Uint32Array;
  top: number;
  /** Released blocks by byte size. Columns and tables come in few sizes, so exact fit is enough. */
  free: Map<number, number[]>;
};

let options: Required<MemoryOptions> = { memory: 64 << 20, numbers: 'js' };
let heap: Heap | undefined;

/** Declared layouts by schema object. Fields without one fall back to the numbers option. */
const layouts = new WeakMap<object, Record<string, Column>>();

/** Applies before the memory exists. Later calls cannot move or resize it. */
export function configure(next: MemoryOptions) {
  if (heap) {
    if (next.memory !== undefined && next.memory !== options.memory) {
      console.warn('Koota: world memory already exists, its size cannot change until reload.');
    }
    options = { ...options, numbers: next.numbers ?? options.numbers };
    return;
  }
  options = { ...options, ...next };
}

export function getHeap(): Heap {
  if (heap) return heap;
  const pages = Math.ceil(options.memory / 65536);
  const memory = new WebAssembly.Memory({ initial: pages, maximum: pages });
  heap = {
    memory,
    u8: new Uint8Array(memory.buffer),
    u16: new Uint16Array(memory.buffer),
    u32: new Uint32Array(memory.buffer),
    top: HEAP_START,
    free: new Map(),
  };
  return heap;
}

/** Returns the address of a block aligned to 16 bytes. Its contents are unspecified. */
export function alloc(bytes: number): number {
  const heap = getHeap();
  const size = (bytes + 15) & ~15;
  const released = heap.free.get(size);
  if (released !== undefined && released.length > 0) return released.pop()!;
  const address = heap.top;
  if (address + size > heap.memory.buffer.byteLength) {
    throw new Error(
      `Koota: world memory is full (${heap.memory.buffer.byteLength} bytes). Raise memory in world.config.ts.`
    );
  }
  heap.top = address + size;
  return address;
}

export function free(address: number, bytes: number) {
  const heap = getHeap();
  const size = (bytes + 15) & ~15;
  let released = heap.free.get(size);
  if (released === undefined) heap.free.set(size, (released = []));
  released.push(address);
}

/**
 * Allocates a block for data whose size varies, such as a query's table list. Sizes round up to
 * a power of two, so blocks released by one table fit the next.
 */
export function allocBlock(bytes: number): Block {
  const size = Math.max(64, 2 ** (32 - Math.clz32(Math.max(bytes, 1) - 1)));
  return { address: alloc(size), bytes: size };
}

export function freeBlock(block: Block) {
  if (block.bytes > 0) free(block.address, block.bytes);
  block.bytes = 0;
}

/** Bytes handed out and bytes reserved. */
export function memoryUsage() {
  const heap = getHeap();
  let released = 0;
  for (const [size, blocks] of heap.free) released += size * blocks.length;
  return { used: heap.top - HEAP_START - released, reserved: heap.memory.buffer.byteLength };
}

/** Declares the column types of a schema's fields before the trait is created. */
export function setLayout(schema: object, layout: Record<string, Column>) {
  layouts.set(schema, layout);
}

/** Each shared store can hold tables from several worlds. Only release the owner's blocks. */
const owned = new WeakMap<object, Map<number, Block>>();
const collected = new FinalizationRegistry<Block>((block) => freeBlock(block));

const releaseListeners: ((ctx: object) => void)[] = [];

/** Calls the listener with the context of every world that discards its storage. */
export function onWorldReleased(listener: (ctx: object) => void) {
  releaseListeners.push(listener);
}

function inferColumn(field: unknown): Column | undefined {
  if (typeof field === 'number') return { type: 'f64', len: 0 };
  if (Array.isArray(field) && field.every((element) => typeof element === 'number')) {
    return { type: 'f64', len: field.length };
  }
}

/** Rust stores a bool in one byte. Koota compares and returns booleans. */
function booleanColumn(view: Uint8Array) {
  return new Proxy(view, {
    get(target, key) {
      if (typeof key === 'string' && Number.isInteger(+key)) return target[+key] !== 0;
      const field = Reflect.get(target, key, target);
      return typeof field === 'function' ? field.bind(target) : field;
    },
    set(target, key, value) {
      return Reflect.set(target, key, value ? 1 : 0);
    },
  });
}

function allocateColumn(ctx: object, column: Column, capacity: number, previous?: ArrayBufferView) {
  const View = arrays[column.type];
  const length = capacity * (column.len || 1);
  const bytes = length * View.BYTES_PER_ELEMENT;
  const block = { address: alloc(bytes), bytes };
  const view = new View(getHeap().memory.buffer, block.address, length);
  let blocks = owned.get(ctx);
  if (!blocks) owned.set(ctx, (blocks = new Map()));
  blocks.set(block.address, block);
  if (previous) {
    const old = blocks.get(previous.byteOffset)!;
    const bytes = getHeap().u8;
    bytes.copyWithin(block.address, old.address, old.address + old.bytes);
    collected.unregister(old);
    blocks.delete(old.address);
    freeBlock(old);
  }
  collected.register(view, block, block);
  return column.type === 'bool' ? booleanColumn(view as Uint8Array) : view;
}

unstable_setColumnAllocator({
  bind(declared, fields) {
    let layout = layouts.get(declared);
    if (!layout) {
      if (options.numbers !== 'f64') return;
      layout = Object.create(null) as Record<string, Column>;
      for (const [key, field] of Object.entries(fields)) {
        const column = inferColumn(field);
        if (column) layout[key] = column;
      }
      if (!Object.keys(layout).length) return;
    }

    const factories = Object.create(null) as Record<
      string,
      (ctx: object, capacity: number, previous?: unknown) => ReturnType<typeof allocateColumn>
    >;
    for (const [key, column] of Object.entries(layout)) {
      factories[key] = (ctx, capacity, previous) =>
        allocateColumn(ctx, column, capacity, previous as ArrayBufferView | undefined);
    }
    return factories;
  },
  release(ctx) {
    for (const block of owned.get(ctx)?.values() ?? []) {
      collected.unregister(block);
      freeBlock(block);
    }
    owned.delete(ctx);
    for (const listener of releaseListeners) listener(ctx);
  },
});
