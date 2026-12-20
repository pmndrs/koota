import { join } from 'node:path';
import MagicString from 'magic-string';
import * as ts from 'typescript/ast';
import { API, SymbolFlags, type Project } from 'typescript/sync';

/** Use the application's own Koota symbols. Spelling alone cannot distinguish a Map from an entity. */
function kootaSymbols({ program, checker }: Project) {
  for (const path of program.getRootFileNames()) {
    const file = program.getSourceFile(path);
    if (!file) continue;
    for (const node of file.statements) {
      if (
        !ts.isImportDeclaration(node) ||
        !ts.isStringLiteral(node.moduleSpecifier) ||
        node.moduleSpecifier.text !== 'koota'
      )
        continue;
      const module = checker.getSymbolAtLocation(node.moduleSpecifier);
      if (!module) continue;
      const exports = checker.getExportsOfModule(module);
      function lookup(name: string) {
        const symbol = exports.find((s) => s.name === name);
        if (!symbol) throw Error(`[koota] Cannot resolve ${name} from koota.`);
        return symbol.flags & SymbolFlags.Alias ? checker.getAliasedSymbol(symbol) : symbol;
      }
      const methods = checker.getDeclaredTypeOfSymbol(lookup('EntityMethods'));
      return {
        methods: new Set(checker.getPropertiesOfType(methods).map((s) => s.id)),
        entity: lookup('Entity').id,
        world: checker.getDeclaredTypeOfSymbol(lookup('World')).id,
        machine: lookup('Machine').id,
      };
    }
  }
  throw Error('[koota] No typed Koota imports found in this project.');
}

export function createCompiler(root: string) {
  const api = new API({ cwd: root });
  try {
    const config = join(root, 'tsconfig.json');
    const project = api.createSnapshot({ openProjects: [config] }).getConfiguredProject(config);
    if (!project) throw Error(`[koota] Isolated compilation requires ${config}.`);
    const koota = kootaSymbols(project);
    return {
      close: () => api.close(),
      transform(code: string, id: string) {
        const file = project.program.getSourceFile(id);
        if (!file) throw Error(`[koota] Include ${id} in ${config}.`);
        if (code !== file.text)
          throw Error(`[koota] Isolated compilation needs original TypeScript in ${id}.`);
        return compile(file, project, koota);
      },
    };
  } catch (error) {
    api.close();
    throw error;
  }
}

function compile(file: ts.SourceFile, { checker }: Project, koota: ReturnType<typeof kootaSymbols>) {
  const output = new MagicString(file.text);
  const locals: ts.Identifier[] = [];
  const accesses: ts.PropertyAccessExpression[] = [];
  const indirect: ts.Node[] = [];

  function visit(node: ts.Node) {
    if (ts.isIdentifier(node)) {
      const parent = node.parent;
      if (
        (ts.isVariableDeclaration(parent) ||
          ts.isParameterDeclaration(parent) ||
          ts.isImportSpecifier(parent) ||
          ts.isBindingElement(parent)) &&
        parent.name === node
      )
        locals.push(node);
    }
    if (ts.isPropertyAccessExpression(node)) accesses.push(node);
    if (ts.isElementAccessExpression(node)) indirect.push(node.expression);
    if (ts.isObjectBindingPattern(node)) indirect.push(node);
    node.forEachChild(visit);
  }
  visit(file);
  if (!accesses.length && !indirect.length) return;
  let prefix = '__koota';
  while (file.text.includes(prefix)) prefix += '_';
  const helpers = new Set<string>();
  function helper(name: string) {
    helpers.add(name);
    return prefix + name;
  }

  const types = checker.getTypeAtLocation([...locals, ...indirect]);
  for (const [i, node] of indirect.entries()) {
    const symbol = types[locals.length + i].getNonNullableType().getAliasSymbol();
    if (symbol?.id === koota.entity || symbol?.id === koota.machine)
      fail(node, 'Use a direct method call instead of indexing or destructuring.');
  }
  if (!accesses.length) return;
  const worlds = locals.filter((_, i) => types[i].id === koota.world);
  const symbols = checker.getSymbolAtLocation(worlds);
  function fail(node: ts.Node, reason: string): never {
    const line = file.text.slice(0, node.getStart(file)).split('\n').length;
    throw Error(`[koota] ${file.fileName}:${line} ${reason}`);
  }
  function owner(node: ts.Node) {
    const candidates = worlds.filter(
      (world, i) =>
        symbols[i] &&
        checker.resolveName(world.text, SymbolFlags.Value, node, true)?.id === symbols[i].id
    );
    if (candidates.length !== 1)
      fail(
        node,
        'Entity calls need one World in scope. Pass the world into this function or call the world method directly.'
      );
    return candidates[0].text;
  }

  // Keep the original receiver expression intact so nested calls and side effects run once.
  const members = checker.getSymbolAtLocation(accesses.map((access) => access.name));
  for (const [i, access] of accesses.entries()) {
    const member = members[i];
    const call = access.parent;
    if (
      ts.isCallExpression(call) &&
      call.expression === access &&
      ((access.name.text === 'enter' && call.arguments.length === 2) ||
        (access.name.text === 'current' && call.arguments.length === 1)) &&
      checker.getTypeAtLocation(access.expression).getAliasSymbol()?.id === koota.machine
    ) {
      output.appendLeft(call.arguments.pos, owner(call) + ', ');
    }
    if (!member || !koota.methods.has(member.id)) continue;
    if (!ts.isCallExpression(call) || call.expression !== access || ts.isOptionalChain(call))
      fail(access, 'Use a direct entity method call or the explicit world method.');
    const target = access.expression;
    const name = member.name;
    if (name === 'id' || name === 'generation') {
      const read = name === 'id' ? 'getEntityId' : 'unpackEntity';
      output.appendLeft(target.getStart(file), helper(read) + '(');
      output.overwrite(target.end, call.end, name === 'id' ? ')' : ').generation');
    } else {
      const method = name === 'isAlive' ? 'has' : name;
      output.appendLeft(target.getStart(file), owner(call) + '.' + method + '(');
      output.overwrite(target.end, call.arguments.pos, call.arguments.length ? ', ' : '');
    }
  }
  for (const name of helpers) {
    output.prepend(`import { ${name} as ${prefix}${name} } from 'koota';\n`);
  }
  if (output.hasChanged())
    return { code: output.toString(), map: output.generateMap({ hires: true }) };
}
