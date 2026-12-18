import { createHash } from 'node:crypto';
import path from 'node:path';
import type { WorldConfig } from './index.ts';
import type { ParamSchema, Schema, TraitSchema } from './schema.ts';

/**
 * A short hash of a trait's fields or a system's parameters. The generated module of a Rust file
 * and the loader both carry it, so the runtime can tell whether a rebuilt module still fits.
 */
export function sign(value: unknown): string {
  // A module compiled for a different query layout cannot reuse these bindings.
  return createHash('sha256')
    .update('tables-v1')
    .update(JSON.stringify(value))
    .digest('hex')
    .slice(0, 10);
}

/** Rust names are snake case. Systems and fields take the camel case name TS expects. */
function camelCase(name: string): string {
  // A leading underscore marks a private or padding field and stays as it is.
  return name.replace(/(?<=[A-Za-z0-9])_+([a-z0-9])/g, (_, letter: string) => letter.toUpperCase());
}

const reserved = new Set(
  'await break case catch class const continue debugger default delete do else enum export extends false finally for function if implements import in instanceof interface let new null package private protected public return static super switch this throw true try typeof var void while with yield'.split(
    ' '
  )
);

/** Every Rust file becomes one TS module, so its traits and systems must not share an export name. */
export function checkExports(schema: Schema) {
  const taken = new Map<string, string>();
  const claim = (file: string, name: string, path: string) => {
    if (reserved.has(name)) {
      throw new Error(`Koota: ${path} would be exported as ${name}, which TS reserves. Rename it.`);
    }
    const key = `${file}\n${name}`;
    const other = taken.get(key);
    if (other !== undefined) {
      throw new Error(`Koota: ${path} and ${other} would both be exported as ${name}. Rename one.`);
    }
    taken.set(key, path);
  };
  for (const trait of schema.traits) {
    claim(trait.file, trait.name, trait.path);
    const fields = new Map<string, string>();
    for (const field of trait.fields) {
      const name = camelCase(field.name);
      if (fields.has(name)) {
        throw new Error(
          `Koota: fields ${fields.get(name)} and ${field.name} of ${trait.path} would both be named ${name} in TS. Rename one.`
        );
      }
      fields.set(name, field.name);
    }
  }
  for (const system of schema.systems) claim(system.file, camelCase(system.name), system.path);
}

function relativeImport(from: string, to: string): string {
  const relative = path.relative(path.dirname(from), to).split(path.sep).join('/');
  return relative.startsWith('.') ? relative : `./${relative}`;
}

function paramTraits(param: ParamSchema): string[] {
  if (param.kind === 'resource') return [param.trait];
  if (param.kind === 'commands' || param.kind === 'shared') return [];
  return [
    ...param.terms.flatMap((term) => (term.access === 'entity' ? [] : [term.trait])),
    ...param.filters.map((filter) => filter.trait),
  ];
}

/** The module that stands in for a Rust file: its traits and systems bound to the runtime. */
export function generateSource(
  schema: Schema,
  file: string,
  target: string,
  moduleFile: string,
  resolve: (file: string) => string
): string {
  const traits = new Map(schema.traits.map((trait) => [trait.path, trait]));
  const systems = schema.systems.filter((system) => system.file === file);

  // Traits from other files are imported under an alias, since names only have to be unique per file.
  const locals = new Map<string, string>();
  const imports = new Map<string, string[]>();
  for (const system of systems) {
    for (const traitPath of system.params.flatMap(paramTraits)) {
      if (locals.has(traitPath)) continue;
      const trait = traits.get(traitPath);
      if (trait === undefined)
        throw new Error(`Koota: system ${system.path} uses unknown trait ${traitPath}.`);
      if (trait.file === file) {
        locals.set(traitPath, trait.name);
        continue;
      }
      const alias = `${trait.name}$${locals.size}`;
      locals.set(traitPath, alias);
      const from = relativeImport(target, resolve(trait.file));
      imports.set(from, [...(imports.get(from) ?? []), `${trait.name} as ${alias}`]);
    }
  }

  const local = (traitPath: string) => locals.get(traitPath)!;
  const param = (param: ParamSchema): string => {
    if (param.kind === 'commands') return `{ kind: 'commands' }`;
    if (param.kind === 'shared') return `{ kind: 'shared', name: '${param.name}' }`;
    if (param.kind === 'resource') {
      return `{ kind: 'resource', access: '${param.access}', trait: ${local(param.trait)} }`;
    }
    const terms = param.terms.map((term) =>
      term.access === 'entity'
        ? `{ access: 'entity' }`
        : `{ access: '${term.access}', trait: ${local(term.trait)} }`
    );
    const filters = param.filters.map(
      (filter) => `{ kind: '${filter.kind}', trait: ${local(filter.trait)} }`
    );
    const lookup = param.lookup ? ', lookup: true' : '';
    return `{ kind: 'query', terms: [${terms.join(', ')}], filters: [${filters.join(', ')}]${lookup} }`;
  };

  let out = `// Generated by @koota/wasm from ${path.basename(file)}. Do not edit.\n`;
  out += `import { defineSystem, defineTrait } from '@koota/wasm';\n`;
  out += `import ${JSON.stringify(relativeImport(target, moduleFile))};\n`;
  for (const [from, names] of imports)
    out += `import { ${names.join(', ')} } from ${JSON.stringify(from)};\n`;
  // A command can name any trait, and the runtime only knows the ones a module has defined.
  if (systems.some((system) => system.params.some((entry) => entry.kind === 'commands'))) {
    const files = new Set(schema.traits.map((trait) => trait.file));
    for (const other of files) {
      const from = relativeImport(target, resolve(other));
      if (other !== file && !imports.has(from)) out += `import ${JSON.stringify(from)};\n`;
    }
  }
  out += '\n';
  for (const trait of schema.traits) {
    if (trait.file !== file) continue;
    const fields = trait.fields.map(
      (field) =>
        `['${camelCase(field.name)}', '${field.type === 'entity' ? 'i32' : field.type}', ${field.len}${field.default === undefined ? '' : `, ${JSON.stringify(field.default)}`}]`
    );
    out += `export const ${trait.name} = defineTrait('${trait.path}', [${fields.join(', ')}], '${sign(trait.fields)}');\n`;
  }
  for (const system of systems) {
    out += `export const ${camelCase(system.name)} = defineSystem({\n  name: '${system.path}',\n  signature: '${sign(system.params)}',\n  params: [\n`;
    for (const entry of system.params) out += `    ${param(entry)},\n`;
    out += `  ],\n});\n`;
  }
  return out;
}

function fieldType(trait: TraitSchema): string {
  const fields = trait.fields.map((field) => {
    const element =
      field.type === 'entity'
        ? 'Entity'
        : field.type === 'bool'
          ? 'boolean'
          : field.type === 'i64' || field.type === 'u64'
            ? 'bigint'
            : 'number';
    const type =
      field.len === 0 ? element : `[${Array.from({ length: field.len }, () => element).join(', ')}]`;
    return `${camelCase(field.name)}: ${type}`;
  });
  return `{ ${fields.join('; ')} }`;
}

/** Declarations for a Rust file, so TS checks imports from it. */
export function generateDeclarations(schema: Schema, file: string): string {
  let out = `// Generated by @koota/wasm from ${path.basename(file)}. Do not edit.\n`;
  out += `import type { Entity, TagTrait, Trait } from 'koota';\nimport type { System } from '@koota/wasm';\n\n`;
  for (const trait of schema.traits) {
    if (trait.file !== file) continue;
    const type = trait.fields.length === 0 ? 'TagTrait' : `Trait<${fieldType(trait)}>`;
    out += `export declare const ${trait.name}: ${type};\n`;
  }
  for (const system of schema.systems) {
    if (system.file === file) out += `export declare const ${camelCase(system.name)}: System;\n`;
  }
  return out;
}

/**
 * The module that loads the Wasm file next to it. A browser compiles the file while it downloads,
 * and Node reads it from disk. The module waits for that at its top level, so every module that
 * imports a Rust file runs with the Wasm ready.
 */
export function generateModule(
  wasmFile: string,
  schema: Schema,
  sequence: number,
  config: WorldConfig
): string {
  const signatures = (entries: { path: string; signature: string }[]) =>
    `{ ${entries.map((entry) => `'${entry.path}': '${entry.signature}'`).join(', ')} }`;
  const options = [
    'module',
    `traits: ${signatures(schema.traits.map((trait) => ({ path: trait.path, signature: sign(trait.fields) })))}`,
    `systems: ${signatures(schema.systems.map((system) => ({ path: system.path, signature: sign(system.params) })))}`,
    `sequence: ${sequence}`,
    ...(config.memory === undefined ? [] : [`memory: ${config.memory}`]),
    ...(config.numbers === undefined ? [] : [`numbers: '${config.numbers}'`]),
  ];
  return `// Generated by @koota/wasm. Do not edit.
import { loadModule } from '@koota/wasm';

const url = new URL('./${wasmFile}', import.meta.url);

async function compile() {
  if (url.protocol === 'file:') {
    return new WebAssembly.Module(globalThis.process.getBuiltinModule('node:fs').readFileSync(url));
  }
  try {
    return await WebAssembly.compileStreaming(fetch(url));
  } catch {
    // A server that sends the wrong content type cannot stream into the compiler.
    return WebAssembly.compile(await (await fetch(url)).arrayBuffer());
  }
}

const module = await compile();
const adopted = loadModule({ ${options.join(', ')} });

if (import.meta.hot) {
  // The dev server announces each rebuilt loader, and importing it swaps the new code into the
  // running world. The loader does not accept its own updates: that would mark every module
  // above it as stale, and the next hot update anywhere would evaluate the app a second time.
  import.meta.hot.on('koota:swap', (url) => import(/* @vite-ignore */ url));
  // New code may add traits and systems. Changing or removing one the page already uses needs
  // a fresh world.
  if (!adopted && typeof location !== 'undefined') location.reload();
}
`;
}

/**
 * A tsconfig for apps to extend. It lets TS find the declarations of a Rust file as if they sat
 * next to it, for every source directory of the world.
 */
export function generateTsconfig(out: string, sources: string[]): string {
  const relative = (to: string) => relativeImport(path.join(out, 'tsconfig.json'), to);
  const rootDirs = sources.flatMap((source, i) => [
    relative(source),
    i === 0 ? './types' : `./types/source-${i}`,
  ]);
  return `${JSON.stringify({ compilerOptions: { allowArbitraryExtensions: true, rootDirs } }, null, 2)}\n`;
}
