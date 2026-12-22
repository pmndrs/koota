import { readFile } from 'node:fs/promises';
import type { ESTree, Rolldown } from 'vite';
import { kootaImports } from './imports.ts';

export type Definition = {
  kind: string;
  // Unknown schemas are safe as query terms, but cannot establish callback positions.
  fields?: Set<string>;
  tuples?: Map<string, number>;
  tag?: boolean;
  table?: boolean;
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

/** Only literal records give us a known projection and fields that can be read by value. */
export function definition(input: ESTree.Expression, imports: Imports): Definition | undefined {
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
    const value = definition(callee.object, imports);
    const storage = input.arguments[0];
    if (value) value.table = storage?.type === 'Literal' && storage.value === 'table';
    return value;
  }
  const kind = imports.name(callee);
  if (!kind || !['trait', 'machine', 'ordered', 'identifier', 'relation'].includes(kind)) return;
  const schema = input.arguments[0];
  if (kind !== 'trait') return { kind };
  if (!schema) return { kind, tag: true };
  if (schema.type !== 'ObjectExpression') return { kind };
  const fields = new Set<string>();
  const tuples = new Map<string, number>();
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
    let value: ESTree.Node = property.value;
    if (
      value.type === 'CallExpression' &&
      /^(?:[iu](?:8|16|32)|f(?:16|32|64))$/.test(imports.name(value.callee) ?? '') &&
      value.arguments.length === 1
    )
      value = value.arguments[0];
    fields.delete(name);
    tuples.delete(name);
    if (scalar(value)) fields.add(name);
    if (value.type === 'ArrayExpression' && value.elements.every((item) => item && scalar(item)))
      tuples.set(name, value.elements.length);
  }
  return { kind, fields, tuples, tag: schema.properties.length === 0 };
}

/**
 * Follow a direct relative import to its declaration. Restrict this to modules that import only
 * packages, which never import the app, so lifting a reference never reads through a cycle. A re-export or a mutable binding stays dynamic.
 */
export async function importedDefinitions(
  context: Rolldown.PluginContext,
  id: string,
  program: ESTree.Program
) {
  const result = new Map<string, Definition>();
  await Promise.all(
    program.body.map(async (node) => {
      if (
        node.type !== 'ImportDeclaration' ||
        !node.source.value.startsWith('.') ||
        !node.specifiers.some((spec) => spec.type === 'ImportSpecifier')
      )
        return;
      const resolved = await context.resolve(node.source.value, id);
      if (
        !resolved ||
        resolved.external ||
        !/\.[cm]?[jt]sx?$/.test(resolved.id) ||
        resolved.id.includes('/node_modules/')
      )
        return;
      let source: ESTree.Program;
      try {
        const code = await readFile(resolved.id, 'utf8');
        if (!code.includes('koota')) return;
        source = context.parse(code, { lang: resolved.id.endsWith('x') ? 'tsx' : 'ts' });
      } catch {
        // Virtual modules and custom source formats have no plain declaration to inspect.
        return;
      }
      const leaf = await Promise.all(
        source.body.map(async (item) => {
          if (item.type === 'ExportAllDeclaration') return false;
          if (item.type === 'ExportNamedDeclaration') return !item.source;
          if (item.type !== 'ImportDeclaration' || item.importKind === 'type') return true;
          if (item.source.value === 'koota') return true;
          const dependency = await context.resolve(item.source.value, resolved.id);
          return !!dependency && (!!dependency.external || dependency.id.includes('/node_modules/'));
        })
      );
      if (leaf.includes(false)) return;
      context.addWatchFile(resolved.id);
      const imports = kootaImports(source);
      for (const item of source.body) {
        if (
          item.type !== 'ExportNamedDeclaration' ||
          item.declaration?.type !== 'VariableDeclaration' ||
          item.declaration.kind !== 'const'
        )
          continue;
        for (const { id: declared, init } of item.declaration.declarations) {
          if (declared.type !== 'Identifier' || !init) continue;
          const value = definition(init, imports);
          if (!value) continue;
          for (const spec of node.specifiers) {
            if (
              spec.type === 'ImportSpecifier' &&
              spec.imported.type === 'Identifier' &&
              spec.imported.name === declared.name
            )
              result.set(spec.local.name, value);
          }
        }
      }
    })
  );
  return result;
}
