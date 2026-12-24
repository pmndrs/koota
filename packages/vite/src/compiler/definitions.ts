import { readFile } from 'node:fs/promises';
import { relative } from 'node:path';
import { parseSync, type ESTree, type Rolldown } from 'vite';
import { kootaImports } from '../imports.ts';
import { lead, wayBack, type ReadSource, type Source } from './sources.ts';

export type Definition = {
  kind: string;
  /** Every field. Unknown for a schema that is not written out as a literal. */
  keys?: Set<string>;
  // Unknown schemas are safe as query terms, but cannot establish callback positions.
  fields?: Set<string>;
  tuples?: Map<string, number>;
  /** Typed fields whose default is not written out. Each is a number or a tuple of numbers. */
  typed?: Set<string>;
  /** Other fields whose default is not written out. The trait knows what each holds once made. */
  open?: Set<string>;
  /** Fields that hold an object the schema writes out, each with the members that are numbers. */
  objects?: Map<string, Set<string>>;
  /** The members that are numbers, when the record is an object the schema writes out. */
  members?: Set<string>;
  tag?: boolean;
  table?: boolean;
  /** What a relation stores with each pair, as the definition of a trait with that schema. */
  store?: Definition;
};

type Imports = ReturnType<typeof kootaImports>;

function scalar(node: ESTree.Node) {
  return (
    (node.type === 'Literal' && node.value !== null && typeof node.value !== 'object') ||
    (node.type === 'UnaryExpression' &&
      node.operator === '-' &&
      node.argument.type === 'Literal' &&
      typeof node.argument.value === 'number')
  );
}

/** An imported module is read as it is written, where a value can carry a type. */
function written(node: ESTree.Node): ESTree.Node {
  switch (node.type) {
    case 'TSAsExpression':
    case 'TSSatisfiesExpression':
    case 'TSTypeAssertion':
    case 'ParenthesizedExpression':
      return written(node.expression);
  }
  return node;
}

/** The functions a file names, for good, at the top. */
export function namedFunctions(program: ESTree.Program) {
  const functions = new Map<string, ESTree.Node>();
  for (const statement of program.body) {
    const node = statement.type === 'ExportNamedDeclaration' ? statement.declaration : statement;
    if (node?.type !== 'VariableDeclaration' || node.kind !== 'const') continue;
    for (const { id, init } of node.declarations) {
      const value = init && written(init);
      if (
        id.type === 'Identifier' &&
        (value?.type === 'ArrowFunctionExpression' || value?.type === 'FunctionExpression')
      )
        functions.set(id.name, value);
    }
  }
  return functions;
}

type Functions = ReturnType<typeof namedFunctions>;

/**
 * The members that are numbers in the object a function makes, when all the function does is
 * write the object out and hand it back. Reading one of them cannot change the object.
 */
function made(node: ESTree.Node, functions?: Functions) {
  const fn = node.type === 'Identifier' ? functions?.get(node.name) : node;
  if (
    (fn?.type !== 'ArrowFunctionExpression' && fn?.type !== 'FunctionExpression') ||
    fn.async ||
    fn.generator ||
    !fn.body
  )
    return;
  let value: ESTree.Node | null | undefined = fn.body;
  if (value.type === 'BlockStatement') {
    const [only] = value.body;
    value = value.body.length === 1 && only.type === 'ReturnStatement' ? only.argument : undefined;
  }
  value = value && written(value);
  if (value?.type !== 'ObjectExpression') return;
  const members = new Set<string>();
  for (const property of value.properties) {
    if (
      property.type !== 'Property' ||
      property.computed ||
      property.key.type !== 'Identifier' ||
      property.kind !== 'init' ||
      property.key.name === '__proto__'
    )
      return;
    if (scalar(written(property.value))) members.add(property.key.name);
    else members.delete(property.key.name);
  }
  return members;
}

/**
 * Only literal records give us a known projection and fields that can be read by value. A trait
 * of any other schema is still known to hold data when the schema is a function, written in
 * place or named at the top of the file, or a required value.
 */
export function definition(
  input: ESTree.Expression,
  imports: Imports,
  functions?: Functions
): Definition | undefined {
  if (input.type !== 'CallExpression' || input.optional) return;
  const { callee } = input;
  if (
    callee.type === 'MemberExpression' &&
    !callee.computed &&
    callee.property.type === 'Identifier' &&
    callee.property.name === 'setStorage' &&
    callee.object.type === 'CallExpression' &&
    imports.name(callee.object.callee) === 'trait'
  ) {
    const value = definition(callee.object, imports, functions);
    const storage = input.arguments[0];
    if (value) value.table = storage?.type === 'Literal' && storage.value === 'table';
    return value;
  }
  const kind = imports.name(callee);
  if (!kind || !['trait', 'machine', 'ordered', 'identifier', 'relation'].includes(kind)) return;
  if (kind === 'relation') return { kind, store: pairStore(input.arguments[0], imports, functions) };
  if (kind !== 'trait') return { kind };
  return stored(input.arguments[0], imports, functions);
}

/** The store of a relation, which is a tag when its options are written out without one. */
function pairStore(
  input: ESTree.Argument | undefined,
  imports: Imports,
  functions?: Functions
): Definition {
  if (!input) return stored(undefined, imports, functions);
  const options = written(input);
  if (options.type !== 'ObjectExpression') return { kind: 'trait' };
  let store: ESTree.Expression | undefined;
  for (const property of options.properties) {
    if (
      property.type !== 'Property' ||
      property.computed ||
      property.key.type !== 'Identifier' ||
      property.kind !== 'init'
    )
      return { kind: 'trait' };
    if (property.key.name === 'store') store = property.value as ESTree.Expression;
  }
  return stored(store, imports, functions);
}

/** What is known of a trait from its schema, which can be the store of a relation. */
function stored(
  input: ESTree.Argument | undefined,
  imports: Imports,
  functions?: Functions
): Definition {
  const kind = 'trait';
  if (!input) return { kind, tag: true };
  const schema = written(input);
  // What is known to be a function, which fills a record or a field with an object, or a
  // required value, which can be given one.
  const fills = (node: ESTree.Node) =>
    node.type === 'ArrowFunctionExpression' ||
    node.type === 'FunctionExpression' ||
    (node.type === 'Identifier' && !!functions?.has(node.name)) ||
    (node.type === 'CallExpression' && imports.name(node.callee) === 'required');
  // A function makes a record for each entity, so the trait holds data whatever it returns.
  if (fills(schema)) return { kind, tag: false, members: made(schema, functions) };
  if (schema.type !== 'ObjectExpression') return { kind };
  const keys = new Set<string>();
  const fields = new Set<string>();
  const tuples = new Map<string, number>();
  const typed = new Set<string>();
  const open = new Set<string>();
  const objects = new Map<string, Set<string>>();
  for (const property of schema.properties) {
    if (
      property.type !== 'Property' ||
      property.computed ||
      property.key.type !== 'Identifier' ||
      property.kind !== 'init' ||
      property.key.name === '__proto__'
    )
      return { kind };
    const name = property.key.name;
    let value = written(property.value);
    const wrapped =
      value.type === 'CallExpression' &&
      /^(?:[iu](?:8|16|32)|f(?:16|32|64))$/.test(imports.name(value.callee) ?? '') &&
      value.arguments.length === 1;
    if (wrapped) value = written((value as ESTree.CallExpression).arguments[0]);
    keys.add(name);
    fields.delete(name);
    tuples.delete(name);
    typed.delete(name);
    open.delete(name);
    objects.delete(name);
    if (scalar(value)) fields.add(name);
    else if (value.type === 'ArrayExpression' && value.elements.every((item) => item && scalar(item)))
      tuples.set(name, value.elements.length);
    else if (wrapped) typed.add(name);
    else if (fills(value)) {
      const members = made(value, functions);
      if (members) objects.set(name, members);
    }
    // A null can stand for an object that comes later, so only a default left to run is open.
    else if (value.type !== 'Literal') open.add(name);
  }
  const tag = schema.properties.length === 0;
  return { kind, keys, fields, tuples, typed, open, objects, tag };
}

/** A file with definitions, and the statements that lead from it to one that could import it back. */
type Unfollowed = { file: string; source: Source; way: ESTree.Node[] };

/**
 * Says why code that uses the traits in a file is not optimized for them. Many modules can import
 * the file, so it is said once until the file changes.
 */
export function warnUnfollowed(context: Rolldown.PluginContext, { file, source, way }: Unfollowed) {
  if (source.warned) return;
  source.warned = true;
  const steps = way.map((node) => {
    const verb = node.type === 'ImportDeclaration' ? 'imports' : 're-exports from';
    return `${verb} '${(node as ESTree.ImportDeclaration).source.value}'`;
  });
  context.warn(
    `${relative(context.environment.config.root, file)} ${steps.join(', which ')}, so the plugin cannot optimize code for its traits. ` +
      'Import only packages there, or files that import only packages. Import types with import type.'
  );
}

/**
 * Follow a direct relative import to its declaration. Restrict this to modules that nothing they
 * import can import back, so lifting a reference never reads through a cycle. A re-export or a
 * mutable binding stays dynamic. A name declared in any other module is given with that file and
 * the statements that lead on from it.
 */
export async function importedDefinitions(
  context: Rolldown.PluginContext,
  id: string,
  program: ESTree.Program,
  read: ReadSource
) {
  const definitions = new Map<string, Definition>();
  const unfollowed = new Map<string, Unfollowed>();
  await Promise.all(
    program.body.map(async (node) => {
      if (
        node.type !== 'ImportDeclaration' ||
        !node.source.value.startsWith('.') ||
        !node.specifiers.some((spec) => spec.type === 'ImportSpecifier')
      )
        return;
      const file = await lead(context, id, node.source.value);
      if (typeof file !== 'string') return;
      const found = await read(file);
      if (!found?.code.includes('koota')) return;
      const way = await wayBack(found.leads, read);
      const source = found.program;
      const imports = kootaImports(source);
      const functions = namedFunctions(source);
      for (const item of source.body) {
        if (
          item.type !== 'ExportNamedDeclaration' ||
          item.declaration?.type !== 'VariableDeclaration' ||
          item.declaration.kind !== 'const'
        )
          continue;
        for (const { id: declared, init } of item.declaration.declarations) {
          if (declared.type !== 'Identifier' || !init) continue;
          const value = definition(init, imports, functions);
          if (!value) continue;
          for (const spec of node.specifiers) {
            if (
              spec.type === 'ImportSpecifier' &&
              spec.imported.type === 'Identifier' &&
              spec.imported.name === declared.name
            ) {
              if (way) unfollowed.set(spec.local.name, { file, source: found, way });
              else definitions.set(spec.local.name, value);
            }
          }
        }
      }
    })
  );
  return { definitions, unfollowed };
}

/**
 * The functions at the top of a TypeScript file whose first parameter is typed as Koota's World.
 * The type is gone from the code a plugin is given, so the file is read as it is written. A file
 * in JavaScript names none.
 */
export async function worldFunctions(id: string) {
  const names = new Set<string>();
  const file = id.split('?')[0];
  if (!/\.[cm]?tsx?$/.test(file)) return names;
  const source = await readFile(file, 'utf8').catch(() => '');
  if (!source.includes('World')) return names;
  let program: ESTree.Program;
  try {
    program = parseSync(file, source).program;
  } catch {
    return names;
  }
  const types = new Set<string>();
  for (const node of program.body) {
    if (node.type !== 'ImportDeclaration' || node.source.value !== 'koota') continue;
    for (const spec of node.specifiers)
      if (
        spec.type === 'ImportSpecifier' &&
        spec.imported.type === 'Identifier' &&
        spec.imported.name === 'World'
      )
        types.add(spec.local.name);
  }
  if (!types.size) return names;
  const takesWorld = (node: ESTree.Node | null | undefined) => {
    if (
      node?.type !== 'FunctionDeclaration' &&
      node?.type !== 'ArrowFunctionExpression' &&
      node?.type !== 'FunctionExpression'
    )
      return false;
    const type = node.params[0]?.type === 'Identifier' && node.params[0].typeAnnotation;
    if (!type) return false;
    const reference = type.typeAnnotation;
    return (
      reference.type === 'TSTypeReference' &&
      !reference.typeArguments &&
      reference.typeName.type === 'Identifier' &&
      types.has(reference.typeName.name)
    );
  };
  for (const statement of program.body) {
    const node =
      statement.type === 'ExportNamedDeclaration' || statement.type === 'ExportDefaultDeclaration'
        ? statement.declaration
        : statement;
    if (node?.type === 'FunctionDeclaration' && node.id && takesWorld(node)) names.add(node.id.name);
    if (node?.type !== 'VariableDeclaration' || node.kind !== 'const') continue;
    for (const { id, init } of node.declarations)
      if (id.type === 'Identifier' && init && takesWorld(written(init))) names.add(id.name);
  }
  return names;
}
