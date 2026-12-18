import { HEAP_START } from '../layout.ts';
import { configure, getHeap, type MemoryOptions } from './memory.ts';

/** Signatures by Rust path. A signature changes when a trait's layout or a system's parameters do. */
type Signatures = Record<string, string>;

export type ModuleSource = MemoryOptions & {
  /** The compiled module. */
  module: WebAssembly.Module;
  /** Every trait the module was built with. */
  traits: Signatures;
  /** Every system the module exports. */
  systems: Signatures;
  /** Build count from the dev server. A module that is not newer than the loaded one is ignored. */
  sequence?: number;
};

type Loaded = {
  exports: Record<string, any>;
  traits: Signatures;
  systems: Signatures;
  sequence: number;
  /** Bumped on every swap so systems look their exports up again. */
  generation: number;
  /** Where the module's stack starts. A trap leaves the pointer wherever the failing call had it. */
  stackTop: number;
};

let loaded: Loaded | undefined;

/** What the running page has defined. A new module has to provide all of it unchanged. */
const defined = { traits: new Map<string, string>(), systems: new Map<string, string>() };

/**
 * Records a trait or system a generated module defines. Throws when the loaded Wasm was built
 * with another version of it, which means the generated module is left over from another build.
 */
export function register(kind: 'traits' | 'systems', path: string, signature: string) {
  const known = defined[kind].get(path);
  const built = loaded === undefined ? signature : loaded[kind][path];
  if ((known !== undefined && known !== signature) || built !== signature) {
    throw new Error(
      `Koota: ${path} does not match the loaded Wasm module. Generated files and the module come from different builds, reload to pick up the current one.`
    );
  }
  defined[kind].set(path, signature);
}

/**
 * Instantiates the app's module over the world's memory. Loading again swaps the code and keeps
 * the memory, so a running world survives a rebuild. A rebuild may add traits and systems. It
 * returns false when the new module changed or dropped something the page already uses, in which
 * case the world has to be rebuilt.
 */
export function loadModule(source: ModuleSource): boolean {
  // Two hot updates can finish compiling out of order, and a module can be evaluated twice.
  if (loaded !== undefined && (source.sequence ?? 0) <= loaded.sequence) return true;
  for (const kind of ['traits', 'systems'] as const) {
    for (const [path, signature] of defined[kind]) {
      if (source[kind][path] !== signature) return false;
    }
  }
  configure(source);
  const { module } = source;
  for (const entry of WebAssembly.Module.imports(module)) {
    if (entry.module !== 'env' || entry.name !== 'memory') {
      throw new Error(
        `Koota: the module imports ${entry.module}.${entry.name}. It may only import its memory.`
      );
    }
  }
  const instance = new WebAssembly.Instance(module, { env: { memory: getHeap().memory } });
  const exports = instance.exports as Record<string, any>;
  // The build rejects a module this large. This catches one that did not come from the build.
  if (exports.__heap_base.value > HEAP_START) {
    throw new Error(
      'Koota: the module statics and stack overflow the space reserved below the heap.'
    );
  }
  loaded = {
    exports,
    traits: source.traits,
    systems: source.systems,
    sequence: source.sequence ?? 0,
    generation: (loaded?.generation ?? 0) + 1,
    stackTop: exports.__stack_pointer.value,
  };
  return true;
}

export function getModule(): Loaded {
  if (loaded === undefined) throw new Error('Koota: no Wasm module is loaded.');
  return loaded;
}

/** Turns a trap into an error that names the Rust location, and makes the module callable again. */
export function describeTrap(error: unknown, what: string): unknown {
  if (loaded === undefined) return error;
  const { exports } = loaded;
  // Any error that unwinds through the module skips the code that would restore its stack.
  exports.__stack_pointer.value = loaded.stackTop;
  if (!(error instanceof WebAssembly.RuntimeError)) return error;
  const length = exports.koota_take_panic();
  if (length === 0) return new Error(`Koota: ${what} trapped: ${error.message}`, { cause: error });
  const address = exports.koota_panic_message();
  const text = new TextDecoder().decode(getHeap().u8.slice(address, address + length));
  return new Error(`Koota: ${what} panicked at ${text}`, { cause: error });
}
