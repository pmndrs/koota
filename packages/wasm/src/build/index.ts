import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { HEAP_START } from '../layout.ts';
import {
  checkExports,
  generateDeclarations,
  generateModule,
  generateSource,
  generateTsconfig,
} from './codegen.ts';
import { checkAccess, parseSchema, type Schema } from './schema.ts';
import { readCustomSection, removeCustomSection } from './wasm.ts';

export { extendsSchema, type Schema } from './schema.ts';

export type WorldConfig = {
  /**
   * Directories scanned for Rust files, relative to the app root. Defaults to src. Every directory
   * shares the crate root, so Rust from a library package links into the app's one module.
   */
  source?: string | string[];
  /** Bytes reserved for the world. Defaults to 64 MiB. */
  memory?: number;
  /**
   * Where number fields of traits declared in TS live. They stay in JS arrays by default, and f64
   * moves them into Wasm memory.
   */
  numbers?: 'f64' | 'js';
  /** Bytes of stack for the module. Defaults to 256 KiB. */
  stack?: number;
  /** Wasm features the module may use. */
  features?: string[];
  /**
   * Crates the Rust files may use, as Cargo would list them: a version, or an inline table as a
   * string. They must build without std and cannot import from the host.
   */
  dependencies?: Record<string, string>;
  /** Rust toolchain to build with, such as 1.97.1. Defaults to the active one. */
  toolchain?: string;
};

export type BuildResult = {
  schema: Schema;
  /** Path of the module as shipped, without the schema section. Its name carries a content hash. */
  wasm: string;
  wasmBytes: number;
  /** Generated files that changed in this build. */
  changed: string[];
  milliseconds: number;
};

const crates = path.resolve(import.meta.dirname, '../../crates');

/** Path of the app's optional config file. */
export function configFile(root: string): string {
  return path.join(root, 'world.config.ts');
}

/** Reads world.config.ts from the app root when it exists. A changed file is read again. */
export async function loadConfig(root: string): Promise<WorldConfig> {
  const file = configFile(root);
  if (!fs.existsSync(file)) return {};
  const loaded = await import(`${pathToFileURL(file).href}?t=${fs.statSync(file).mtimeMs}`);
  return loaded.default ?? loaded;
}

/** Absolute source directories. The first is the app's own. */
export function resolveSources(root: string, config: WorldConfig): string[] {
  return [config.source ?? 'src'].flat().map((dir) => path.resolve(root, dir));
}

/** A file's path within the generated folders. Files of later sources sit under a numbered folder. */
function generatedPath(root: string, config: WorldConfig, file: string): string | undefined {
  const sources = resolveSources(root, config);
  for (let i = 0; i < sources.length; i++) {
    const relative = path.relative(sources[i], file);
    if (relative.startsWith('..') || path.isAbsolute(relative)) continue;
    return i === 0 ? relative : path.join(`source-${i}`, relative);
  }
}

/** The generated module that stands in for a Rust file, if the file belongs to the world. */
export function resolveGenerated(
  root: string,
  config: WorldConfig,
  file: string
): string | undefined {
  const relative = generatedPath(root, config, file);
  if (relative !== undefined) return path.join(root, '.world/gen', `${relative}.js`);
}

function findRustFiles(dir: string, found: string[] = []): string[] {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (entry.name === 'node_modules' || entry.name.startsWith('.')) continue;
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) findRustFiles(full, found);
    else if (entry.name.endsWith('.rs')) found.push(full);
  }
  return found.sort();
}

const keywords = new Set(
  'abstract as async await become box break const continue crate do dyn else enum extern false final fn for gen if impl in let loop macro match mod move mut override priv pub ref return self static struct super trait true try type typeof unsafe unsized use virtual where while yield'.split(
    ' '
  )
);

/** File and directory names become module names, so anything outside an identifier turns to an underscore. */
function moduleName(name: string): string {
  const identifier = name.replace(/[^A-Za-z0-9_]/g, '_');
  if (keywords.has(identifier)) {
    throw new Error(
      `Koota: ${name} cannot name a Rust module because ${identifier} is a keyword. Rename the file or folder.`
    );
  }
  return /^[0-9]/.test(identifier) ? `_${identifier}` : identifier;
}

type Tree = { files: Map<string, string>; dirs: Map<string, Tree> };

/** Mirrors the source directory as nested modules, so `use crate::dir::file` follows the folders. */
function writeModules(tree: Tree, indent: string): string {
  let out = '';
  for (const [name, file] of tree.files) {
    out += `${indent}#[path = ${JSON.stringify(file)}]\n${indent}pub mod ${name};\n`;
  }
  for (const [name, child] of tree.dirs) {
    out += `${indent}pub mod ${name} {\n${writeModules(child, `${indent}    `)}${indent}}\n`;
  }
  return out;
}

function writeIfChanged(file: string, content: string | Uint8Array, changed?: string[]) {
  const next = Buffer.from(content);
  if (fs.existsSync(file) && fs.readFileSync(file).equals(next)) return;
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, next);
  changed?.push(file);
}

function removeStale(dir: string, keep: Set<string>) {
  if (!fs.existsSync(dir)) return;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true, recursive: true })) {
    const full = path.join(entry.parentPath, entry.name);
    if (entry.isFile() && !keep.has(full)) fs.rmSync(full);
  }
}

/** Runs cargo without blocking, so a dev server keeps serving while Rust compiles. */
function compile(crate: string, target: string, sources: string[], config: WorldConfig) {
  const features = config.features ?? ['simd128', 'bulk-memory', 'nontrapping-fptoint', 'sign-ext'];
  const flags = [
    `-Ctarget-feature=${features.map((feature) => `+${feature}`).join(',')}`,
    // The host owns the memory, so one buffer outlives every rebuild of the module.
    '-Clink-arg=--import-memory',
    `-Clink-arg=-zstack-size=${config.stack ?? 256 * 1024}`,
    '-Clink-arg=--export=__heap_base',
    // The host resets the stack after a trap.
    '-Clink-arg=--export=__stack_pointer',
    // Panic locations name files from the app folder down instead of leaking absolute paths.
    ...sources.map((source) => `--remap-path-prefix=${path.dirname(source)}${path.sep}=`),
    `--remap-path-prefix=${crates}${path.sep}=`,
  ];
  const cargoHome = path.join(os.homedir(), '.cargo/bin');
  return new Promise<void>((resolve, reject) => {
    const child = spawn(
      'cargo',
      ['build', '--release', '--target', 'wasm32-unknown-unknown', '--color', 'always'],
      {
        cwd: crate,
        env: {
          ...process.env,
          PATH: `${process.env.PATH}${path.delimiter}${cargoHome}`,
          CARGO_ENCODED_RUSTFLAGS: flags.join('\x1f'),
          CARGO_TARGET_DIR: target,
        },
      }
    );
    let output = '';
    child.stderr.on('data', (chunk) => (output += chunk));
    child.on('error', (error) =>
      reject(
        new Error(
          `Koota: could not run cargo. Install Rust with the wasm32-unknown-unknown target.\n${error.message}`
        )
      )
    );
    child.on('close', (status) =>
      status === 0 ? resolve() : reject(new Error(`Koota: the Rust build failed.\n${output}`))
    );
  });
}

/** Rejects a module the runtime could not load safely. */
function checkModule(bytes: Uint8Array<ArrayBuffer>, config: WorldConfig) {
  const module = new WebAssembly.Module(bytes);
  for (const entry of WebAssembly.Module.imports(module)) {
    if (entry.module !== 'env' || entry.name !== 'memory') {
      throw new Error(
        `Koota: the module imports ${entry.module}.${entry.name}. Wasm may only import its memory, so nothing in Rust can call out to JS.`
      );
    }
  }
  // Instantiating copies the module's statics to their addresses. Doing it here against a scratch
  // memory keeps a module that would overwrite world data from ever reaching a real one.
  const memory = new WebAssembly.Memory({ initial: (HEAP_START * 4) / 65536 });
  let heapBase = Infinity;
  try {
    const instance = new WebAssembly.Instance(module, { env: { memory } });
    heapBase = (instance.exports.__heap_base as WebAssembly.Global).value as number;
  } catch {
    // The module asks for more memory than the scratch one, so it is far past the limit.
  }
  if (heapBase > HEAP_START) {
    const size = Number.isFinite(heapBase) ? `${heapBase} bytes` : 'several times the space';
    throw new Error(
      `Koota: the module's stack and statics take ${size} and ${HEAP_START} bytes are reserved for them. Lower stack in world.config.ts (now ${config.stack ?? 256 * 1024}) or shrink the statics.`
    );
  }
}

/**
 * Compiles every Rust file under the source directories into one module and generates the TS side:
 * a module and a declaration file per Rust file, and the module that loads the Wasm.
 */
export async function buildWorld(root: string, given?: WorldConfig): Promise<BuildResult> {
  const config = given ?? (await loadConfig(root));
  const started = performance.now();
  const out = path.join(root, '.world');
  const crate = path.join(out, 'crate');
  const sources = resolveSources(root, config);

  const tree: Tree = { files: new Map(), dirs: new Map() };
  const files: string[] = [];
  /** Rust module path to source file. */
  const modules = new Map<string, string>();
  for (const source of sources) {
    for (const file of findRustFiles(source)) {
      const parts = path.relative(source, file).slice(0, -3).split(path.sep).map(moduleName);
      let node = tree;
      for (const dir of parts.slice(0, -1)) {
        let child = node.dirs.get(dir);
        if (child === undefined) {
          node.dirs.set(dir, (child = { files: new Map(), dirs: new Map() }));
        }
        node = child;
      }
      const modulePath = ['app', ...parts].join('::');
      if (modules.has(modulePath)) {
        throw new Error(
          `Koota: ${file} and ${modules.get(modulePath)} both declare module ${modulePath}.`
        );
      }
      node.files.set(parts[parts.length - 1], file);
      modules.set(modulePath, file);
      files.push(file);
    }
  }

  const dependencies = Object.entries(config.dependencies ?? {}).map(
    ([name, spec]) => `${name} = ${spec.trimStart().startsWith('{') ? spec : JSON.stringify(spec)}\n`
  );
  writeIfChanged(
    path.join(crate, 'Cargo.toml'),
    `# Generated by @koota/wasm. Do not edit.
[package]
name = "app"
version = "0.0.0"
edition = "2021"

[lib]
crate-type = ["cdylib"]
path = "lib.rs"

[dependencies]
koota = { path = ${JSON.stringify(path.join(crates, 'koota'))} }
${dependencies.join('')}
[profile.release]
opt-level = 3
lto = true
codegen-units = 1
panic = "abort"
strip = true

[workspace]
`
  );
  writeIfChanged(
    path.join(crate, 'lib.rs'),
    `// Generated by @koota/wasm. Do not edit.\n#![no_std]\n\n// Links the panic handler even when no file names the crate.\nextern crate koota;\n\n${writeModules(tree, '')}`
  );
  const toolchainFile = path.join(crate, 'rust-toolchain.toml');
  if (config.toolchain !== undefined) {
    writeIfChanged(
      toolchainFile,
      `[toolchain]\nchannel = ${JSON.stringify(config.toolchain)}\ntargets = ["wasm32-unknown-unknown"]\n`
    );
  } else fs.rmSync(toolchainFile, { force: true });
  writeIfChanged(path.join(out, '.gitignore'), '*\n');
  writeIfChanged(path.join(out, 'tsconfig.json'), generateTsconfig(out, sources));

  const target = path.join(out, 'target');
  await compile(crate, target, sources, config);

  const built = new Uint8Array(
    fs.readFileSync(path.join(target, 'wasm32-unknown-unknown/release/app.wasm'))
  );
  checkModule(built, config);
  const schema = parseSchema(readCustomSection(built, 'koota.schema'), modules);
  checkAccess(schema);
  const wasm = removeCustomSection(built, 'koota.schema');
  checkExports(schema);

  const changed: string[] = [];
  const keep = new Set<string>();
  const emit = (file: string, content: string) => {
    keep.add(file);
    writeIfChanged(file, content, changed);
  };
  const generated = path.join(out, 'gen');
  const types = path.join(out, 'types');
  const moduleFile = path.join(generated, 'module.js');
  for (const file of files) {
    const target = resolveGenerated(root, config, file)!;
    emit(
      target,
      generateSource(schema, file, target, moduleFile, (other) =>
        resolveGenerated(root, config, other)!
      )
    );
    const relative = generatedPath(root, config, file)!.slice(0, -3);
    emit(path.join(types, `${relative}.d.rs.ts`), generateDeclarations(schema, file));
  }
  // The file name follows the contents, so a rebuilt module is never served from a cache and the
  // module that loads it changes whenever the code does.
  const digest = createHash('sha256').update(wasm).digest('hex').slice(0, 12);
  const wasmFile = path.join(generated, `app.${digest}.wasm`);
  keep.add(wasmFile);
  writeIfChanged(wasmFile, wasm, changed);

  // The loader counts builds, so a page that receives two updates out of order keeps the newer.
  // The count only moves when the loader would change anyway.
  const previous = fs.existsSync(moduleFile) ? fs.readFileSync(moduleFile, 'utf8') : '';
  const sequence = Number(/sequence: (\d+)/.exec(previous)?.[1] ?? 0);
  const unchanged = generateModule(path.basename(wasmFile), schema, sequence, config);
  emit(
    moduleFile,
    unchanged === previous
      ? unchanged
      : generateModule(path.basename(wasmFile), schema, sequence + 1, config)
  );
  // A page may still be loading the loader from before this build, so its Wasm file stays for
  // one more build.
  const previousWasm = /app\.[0-9a-f]+\.wasm/.exec(previous)?.[0];
  if (previousWasm !== undefined) keep.add(path.join(generated, previousWasm));
  removeStale(generated, keep);
  removeStale(types, keep);

  writeIfChanged(path.join(out, 'schema.json'), `${JSON.stringify(schema, null, 2)}\n`);

  return {
    schema,
    wasm: wasmFile,
    wasmBytes: wasm.byteLength,
    changed,
    milliseconds: performance.now() - started,
  };
}
