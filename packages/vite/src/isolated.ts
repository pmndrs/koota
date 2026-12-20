import MagicString from 'magic-string';
import * as ts from 'typescript/ast';
import { API, SymbolFlags, type Project, type Symbol } from 'typescript/sync';

/** Use the application's own Koota symbols. Spelling alone cannot distinguish a Map from an entity. */
function kootaSymbols({ program, checker }: Project) {
  for (const path of program.getRootFileNames()) {
    const file = program.getSourceFile(path);
    if (!file) continue;
    for (const node of file.statements) {
      if (
        !(ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) ||
        !node.moduleSpecifier ||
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
        methods: new Map(checker.getPropertiesOfType(methods).map((s) => [s.name, s.id])),
        world: checker.getDeclaredTypeOfSymbol(lookup('World')).id,
        machine: lookup('Machine').id,
      };
    }
  }
  throw Error('[koota] No typed Koota imports found in this project.');
}

export function createCompiler(root: string, entry: string) {
  const api = new API({ cwd: root });
  try {
    // Let TypeScript follow project references to the config that owns the client.
    const project = api.createSnapshot({ openFiles: [entry] }).getDefaultProjectForFile(entry);
    if (!project?.configFileName)
      throw Error(`[koota] Include ${entry} in a tsconfig.json or use koota({ isolated: false }).`);
    const koota = kootaSymbols(project);
    return {
      close: () => api.close(),
      transform(code: string, id: string) {
        const file = project.program.getSourceFile(id);
        if (!file) throw Error(`[koota] Include ${id} in ${project.configFileName}.`);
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
          ((ts.isImportSpecifier(parent) || ts.isImportClause(parent)) &&
            !ts.isTypeOnlyImportDeclaration(parent)) ||
          ts.isBindingElement(parent)) &&
        parent.name === node
      )
        locals.push(node);
    }
    if (ts.isPropertyAccessExpression(node)) accesses.push(node);
    if (ts.isElementAccessExpression(node)) indirect.push(node.expression);
    if (ts.isObjectBindingPattern(node)) indirect.push(node);
    if (
      ts.isBinaryExpression(node) &&
      ts.isEqualsToken(node.operatorToken) &&
      ts.isObjectLiteralExpression(node.left)
    )
      indirect.push(node.right);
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

  // Mapped types and unions can give the same method a new symbol.
  function entityMethod(member: Symbol, node: ts.Node) {
    const id = koota.methods.get(member.name);
    if (id === undefined) return false;
    if (id === member.id) return true;
    if (!(member.flags & SymbolFlags.Transient)) return false;
    const roots = checker.getRootSymbols(member);
    if (!roots.some((root) => root.id === id)) return false;
    if (!roots.every((root) => root.id === id)) {
      fail(node, 'Narrow the receiver to an Entity before calling an entity method.');
    }
    return true;
  }

  const types = checker.getTypeAtLocation([...locals, ...indirect]);
  for (const [i, node] of indirect.entries()) {
    const type = types[locals.length + i].getNonNullableType();
    if (
      type.getAliasSymbol()?.id === koota.machine ||
      checker.getPropertiesOfType(type).some((member) => entityMethod(member, node))
    )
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
    const world = candidates[0];
    let declaration = world.parent;
    while (ts.isBindingElement(declaration)) declaration = declaration.parent.parent;
    if (ts.isVariableDeclaration(declaration) || ts.isParameterDeclaration(declaration)) {
      if (
        declaration.end > node.getStart(file) ||
        (ts.isVariableDeclaration(declaration) &&
          (!(ts.getCombinedNodeFlags(declaration) & ts.NodeFlags.Const) || !declaration.initializer))
      ) {
        fail(node, 'Initialize the World before this call using const, or pass it as a parameter.');
      }
    }
    return world.text;
  }

  const guarded = new Set<ts.Node>();
  function writeOptionalCall(
    access: ts.PropertyAccessExpression,
    call: ts.CallExpression,
    callee: string
  ) {
    const target = access.expression;
    // The visitor sees the outermost call first. Stop the guard at the next
    // converted receiver so each link short-circuits its own arguments.
    guarded.add(access);
    let end: ts.Node = call;
    while (
      ts.isOptionalChain(end.parent) &&
      end.parent.expression === end &&
      !guarded.has(end.parent)
    ) {
      end = end.parent;
    }

    // Keep delete on the property reference. Deleting the conditional would do nothing.
    const deletion = ts.isDeleteExpression(end.parent) ? end.parent : undefined;
    if (deletion) output.remove(deletion.getStart(file), target.getStart(file));

    // A leading parenthesis could continue the previous statement in a statement list.
    const statement = ts.findAncestor(call, ts.isExpressionStatement);
    if (
      statement?.pos === (deletion ?? target).pos &&
      (ts.isSourceFile(statement.parent) ||
        ts.isBlock(statement.parent) ||
        ts.isCaseOrDefaultClause(statement.parent) ||
        ts.isModuleBlock(statement.parent))
    ) {
      output.prependLeft(target.getStart(file), ';');
    }

    // The receiver is consumed before any argument can reuse the temporary.
    const temp = prefix + 'Entity';
    const branch = deletion ? 'true : delete ' : 'void 0 : ';
    output.appendLeft(target.getStart(file), `((${temp} = `);
    output.overwrite(
      target.end,
      call.arguments.pos,
      `) == null ? ${branch}${callee}(${temp}${call.arguments.length ? ', ' : ''}`
    );
    output.appendLeft(end.end, ')');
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
      checker.getTypeAtLocation(access.expression).getNonNullableType().getAliasSymbol()?.id ===
        koota.machine
    ) {
      output.appendLeft(call.arguments.pos, owner(call) + ', ');
    }
    if (!member) {
      if (
        ts.isCallExpression(call) &&
        call.expression === access &&
        koota.methods.has(access.name.text)
      )
        fail(access, 'Type the receiver so the compiler can identify entity methods.');
      continue;
    }
    if (!entityMethod(member, access)) continue;
    if (!ts.isCallExpression(call) || call.expression !== access)
      fail(access, 'Use a direct entity method call or the explicit world method.');
    const target = access.expression;
    const name = member.name;
    const callee =
      name === 'id'
        ? helper('getEntityId')
        : name === 'generation'
          ? helper('unpackEntity')
          : owner(call) + '.' + (name === 'isAlive' ? 'has' : name);
    if (name === 'generation') output.appendLeft(call.end, '.generation');
    if (ts.isOptionalChain(call)) {
      writeOptionalCall(access, call, callee);
    } else {
      output.appendLeft(target.getStart(file), callee + '(');
      output.overwrite(target.end, call.arguments.pos, call.arguments.length ? ', ' : '');
    }
  }
  if (guarded.size) output.prepend('let ' + prefix + 'Entity;\n');
  for (const name of helpers) {
    output.prepend(`import { ${name} as ${prefix}${name} } from 'koota';\n`);
  }
  if (output.hasChanged())
    return { code: output.toString(), map: output.generateMap({ hires: true }) };
}
