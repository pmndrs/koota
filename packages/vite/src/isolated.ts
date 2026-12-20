import MagicString from 'magic-string';
import * as ts from 'typescript/ast';
import {
  API,
  SignatureKind,
  SymbolFlags,
  type Project,
  type Symbol,
  type Type,
} from 'typescript/sync';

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
  throw Object.assign(Error('[koota] No typed Koota imports found in this project.'), {
    absent: true,
  });
}

export function createCompiler(root: string, entry: string) {
  // Content mappers run as external processes. They type component files such as Svelte.
  const api = new API({ cwd: root, runExternalCode: true });
  try {
    // Let TypeScript follow project references to the config that owns the client.
    const project = api.createSnapshot({ openFiles: [entry] }).getDefaultProjectForFile(entry);
    if (!project?.configFileName)
      throw Error(`[koota] Include ${entry} in a tsconfig.json or use koota({ isolated: false }).`);
    const koota = kootaSymbols(project);
    const { program, checker } = project;
    const link: Link = { root, files: new Map(), flowed: new Map(), denied: new Map(), calls };
    // Tests call app code in ways the client never does and are not part of it.
    for (const path of program.getRootFileNames()) {
      const file = /\/node_modules\/|\/__tests__\/|\.d\.[cm]?ts$|\.(test|spec)\.[cm]?[jt]sx?$/.test(
        path
      )
        ? undefined
        : program.getSourceFile(path);
      if (file) link.files.set(file.fileName, scan(file));
    }
    /** Direct calls to imported functions and classes that take the world of their callers. */
    function calls({ locals, identifiers }: Scan) {
      const imports = link.flowed.size
        ? locals.filter((name) => ts.isImportSpecifier(name.parent))
        : [];
      const aliases = checker.getSymbolAtLocation(imports);
      return imports.flatMap((name, i) => {
        const alias = aliases[i];
        const target =
          alias && alias.flags & SymbolFlags.Alias ? checker.getAliasedSymbol(alias) : alias;
        if (!alias || !target || !link.flowed.has(target.id)) return [];
        const uses = identifiers.get(name.text)!;
        return checker.getSymbolAtLocation(uses).flatMap((used, j) => {
          const call = invocation(uses[j]);
          return used?.id === alias.id && call ? [{ id: target.id, call }] : [];
        });
      });
    }
    // A function and its callers in other files must agree on who passes the world.
    // Compile the project as a whole and stop flowing into any function whose own
    // file or a caller's file cannot be compiled.
    const results = new Map<string, ReturnType<ReturnType<typeof compile>> | Error>();
    function attempt<T>(run: () => T) {
      try {
        return run();
      } catch (error) {
        return error as Error;
      }
    }
    for (let settled = false; !settled;) {
      settled = true;
      link.flowed.clear();
      const local = [...link.files.values()].filter((s) => s.file.fileName.startsWith(root + '/'));
      const started = local.map((s) => attempt(() => compile(s, project, koota, link)));
      for (const [i, s] of local.entries()) {
        const result = started[i] instanceof Error ? started[i] : attempt(started[i]);
        results.set(s.file.fileName, result);
        if (!(result instanceof Error)) continue;
        const coupled = [...link.flowed]
          .flatMap(([id, key]) => (key.startsWith(s.file.fileName + '#') ? [id] : []))
          .concat(calls(s).map((use) => use.id));
        for (const id of coupled) {
          if (link.denied.has(id)) continue;
          link.denied.set(id, result);
          settled = false;
        }
      }
    }
    return {
      close: () => api.close(),
      has: (id: string) => !!program.getSourceFile(id),
      /** A content mapper gives TypeScript a typed view of this file. */
      maps: (id: string) => !!program.getSourceFile(id)?.contentMapper,
      /** Names the functions that take the world from other files. */
      coupling: [...link.flowed.values()].sort().join(),
      transform(code: string, id: string) {
        const file = program.getSourceFile(id);
        if (!file) throw Error(`[koota] Include ${id} in ${project.configFileName}.`);
        if (code !== file.originalText)
          throw Error(`[koota] Isolated compilation needs the original source of ${id}.`);
        let result = results.get(file.fileName);
        if (!results.has(file.fileName)) {
          // A file outside the project's root files was not weighed with its callees.
          const scanned = scan(file);
          result = attempt(() => compile(scanned, project, koota, link)());
          if (result instanceof Error && calls(scanned).length)
            throw Error(`[koota] Include ${id} in the files of ${project.configFileName}.`);
        }
        if (result instanceof Error) throw result;
        return result;
      },
    };
  } catch (error) {
    api.close();
    throw error;
  }
}

type Scan = ReturnType<typeof scan>;
interface Link {
  root: string;
  /** Every source file the project lists. */
  files: Map<string, Scan>;
  /** Exported functions that take the world of their callers, by symbol. */
  flowed: Map<number, string>;
  /** Functions that cannot, with the reason. */
  denied: Map<number, Error>;
  calls(scan: Scan): { id: number; call: ts.CallExpression | ts.NewExpression }[];
}

/** The call or construction that this name is the target of. */
function invocation(use: ts.Identifier) {
  const parent = use.parent;
  if ((ts.isCallExpression(parent) || ts.isNewExpression(parent)) && parent.expression === use)
    return parent.arguments ? parent : undefined;
}

function scan(file: ts.SourceFile) {
  const locals: ts.Identifier[] = [];
  const accesses: ts.PropertyAccessExpression[] = [];
  const indirect: ts.Node[] = [];

  const identifiers = new Map<string, ts.Identifier[]>();

  function visit(node: ts.Node) {
    if (ts.isIdentifier(node)) {
      const same = identifiers.get(node.text);
      if (same) same.push(node);
      else identifiers.set(node.text, [node]);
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
  return { file, identifiers, locals, accesses, indirect };
}

/** Rewrites the file's own calls. The returned step adds calls into other files. */
function compile(
  scanned: Scan,
  { checker }: Project,
  koota: ReturnType<typeof kootaSymbols>,
  link: Link
) {
  const { file, identifiers, locals, accesses, indirect } = scanned;
  // A mapped file is checked as generated TypeScript and edited in its original source.
  const map = file.contentMapper ? file.spanMap : undefined;
  const source = file.originalText;
  const output = new MagicString(source);
  let prefix = '__koota';
  while (file.text.includes(prefix) || source.includes(prefix)) prefix += '_';
  const helpers = new Map<string, string>();
  function helper(name: string, module = 'koota') {
    helpers.set(name, module);
    return prefix + name;
  }

  // A callback that is called with the world can leave that parameter out.
  // The nearest one that declares no parameters receives it here.
  const received = new Set<ts.Node>();
  function callbackWorld(node: ts.Node) {
    for (
      let fn = ts.findAncestor(node, ts.isFunctionLike);
      fn;
      fn = ts.findAncestor(fn.parent, ts.isFunctionLike)
    ) {
      if ((!ts.isArrowFunction(fn) && !ts.isFunctionExpression(fn)) || fn.parameters.length) continue;
      const type = checker.getContextualType(fn);
      const first =
        type && checker.getSignaturesOfType(type, SignatureKind.Call)[0]?.getParameters()[0];
      if (!first || checker.getTypeOfSymbol(first).id !== koota.world) continue;
      const name = prefix + 'World';
      if (!received.has(fn))
        output.appendRight(
          fn.parameters.pos + shift(fn, fn.getStart(file), fn.parameters.end + 1),
          name
        );
      received.add(fn);
      return name;
    }
  }

  // A function that is only ever called directly takes the world of its callers
  // as a leading parameter. The nearest such function around the call receives it.
  // An exported one counts the calls in every file of the project.
  const flowed = new Map<ts.Node, string | undefined>();
  /** Why a function or class that could take the world does not. */
  let refusal: Error | undefined;
  function flowWorld(node: ts.Node, exported: boolean): string | undefined {
    for (
      let fn = ts.findAncestor(node, ts.isFunctionLike);
      fn;
      fn = ts.findAncestor(fn.parent, ts.isFunctionLike)
    ) {
      const variable = ts.isVariableDeclaration(fn.parent) ? fn.parent : undefined;
      const statement = variable ? variable.parent.parent : fn;
      const binding = ts.isFunctionDeclaration(fn)
        ? fn.name
        : (ts.isArrowFunction(fn) || ts.isFunctionExpression(fn)) &&
            variable?.initializer === fn &&
            ts.getCombinedNodeFlags(variable) & ts.NodeFlags.Const
          ? variable.name
          : undefined;
      const modifiers = ts.getCombinedModifierFlags(statement as ts.Declaration);
      if (
        !binding ||
        !ts.isIdentifier(binding) ||
        !!(modifiers & ts.ModifierFlags.Export) !== exported ||
        (exported &&
          (!!(modifiers & ts.ModifierFlags.Default) ||
            statement.parent !== file ||
            !link.files.has(file.fileName)))
      )
        continue;
      if (flowed.has(fn)) {
        if (flowed.get(fn)) return flowed.get(fn);
        continue;
      }
      flowed.set(fn, undefined);
      const uses = identifiers.get(binding.text)!;
      const symbol = checker.getSymbolAtLocation(binding);
      const references = checker
        .getSymbolAtLocation(uses)
        .flatMap((used, i) =>
          used?.id === symbol?.id && uses[i] !== binding && !ts.isFunctionDeclaration(uses[i].parent)
            ? [uses[i]]
            : []
        );
      // A reference that is not a call could run the function without a world.
      // Generated code around a mapped file has no source to rewrite.
      if (
        !symbol ||
        (exported && !remote(binding.text, symbol.id)) ||
        offset(fn.getStart(file), fn.parameters.end + 1) === undefined ||
        !references.every(
          (use) =>
            ts.isCallExpression(use.parent) &&
            use.parent.expression === use &&
            offset(use.parent.getStart(file), use.parent.end) !== undefined
        )
      )
        continue;
      // A caller that has no world at hand settles it for the whole project.
      if (exported && link.denied.has(symbol.id)) {
        refusal = link.denied.get(symbol.id);
        continue;
      }
      if (exported) link.flowed.set(symbol.id, file.fileName + '#' + binding.text);
      const name = prefix + 'World';
      flowed.set(fn, name);
      const d = shift(fn, fn.getStart(file), fn.parameters.end + 1);
      // An arrow with one bare parameter needs parentheses to take another.
      const bare = !file.text.slice(fn.getStart(file), fn.parameters.pos).includes('(');
      output.prependLeft(
        fn.parameters.pos + d,
        (bare ? '(' : '') + name + (fn.parameters.length ? ', ' : '')
      );
      if (bare) output.appendLeft(fn.parameters.end + d, ')');
      for (const use of references) {
        const call = use.parent as ts.CallExpression;
        output.prependLeft(
          call.arguments.pos + shift(call, call.getStart(file), call.end),
          owner(call) + (call.arguments.length ? ', ' : '')
        );
      }
      return name;
    }
  }

  /** A use that can never run the function or construct the class. */
  function inert(use: ts.Identifier) {
    const parent = use.parent;
    return (
      (ts.isImportSpecifier(parent) && !parent.propertyName) ||
      (ts.isTypeReferenceNode(parent) && parent.typeName === use) ||
      (ts.isBinaryExpression(parent) &&
        parent.right === use &&
        parent.operatorToken.kind === ts.SyntaxKind.InstanceOfKeyword)
    );
  }

  /**
   * Counts the calls from other files. They may only import the function or class
   * and call or construct it directly from compiled code.
   */
  function remote(name: string, id: number) {
    let count = 0;
    for (const other of link.files.values()) {
      const uses = other.file === file ? undefined : other.identifiers.get(name);
      if (!uses) continue;
      const symbols = checker.getSymbolAtLocation(uses);
      for (const [i, use] of uses.entries()) {
        const symbol = symbols[i];
        const target =
          symbol && symbol.flags & SymbolFlags.Alias ? checker.getAliasedSymbol(symbol) : symbol;
        if (target?.id !== id || inert(use)) continue;
        // JavaScript in the project is never compiled, so it cannot pass a world.
        if (
          !invocation(use) ||
          !other.file.fileName.startsWith(link.root + '/') ||
          /\.[cm]?jsx?$/.test(other.file.fileName)
        )
          return;
        count++;
      }
    }
    return count;
  }

  // A method that reads the world from its instance cannot be passed around unbound.
  const methods = new Map<ts.Node, boolean>();
  function attached(method: ts.MethodDeclaration) {
    if (methods.has(method)) return methods.get(method)!;
    const symbol = checker.getSymbolAtLocation(method.name);
    const name = ts.isIdentifier(method.name) ? method.name.text : undefined;
    const sound =
      !!symbol &&
      !!name &&
      [scanned, ...link.files.values()].every((other) => {
        const uses = other.identifiers.get(name) ?? [];
        return checker.getSymbolAtLocation(uses).every((used, i) => {
          const access = uses[i].parent;
          return (
            used?.id !== symbol.id ||
            uses[i] === method.name ||
            (ts.isPropertyAccessExpression(access) &&
              ts.isCallExpression(access.parent) &&
              access.parent.expression === access)
          );
        });
      });
    methods.set(method, sound);
    return sound;
  }

  // A class takes the world of whoever constructs it and keeps it on the instance.
  // Its methods run from subscriptions and render loops that have no world to pass.
  const classes = new Map<ts.Node, string | undefined>();
  function classWorld(node: ts.Node): string | undefined {
    // Only code that runs after construction with the instance as this can read it.
    let deferred = false;
    let member = node.parent;
    for (; member && !ts.isClassElement(member); member = member.parent) {
      if (ts.isArrowFunction(member)) deferred = true;
      else if (ts.isFunctionLike(member)) return;
    }
    const owning = member?.parent;
    if (
      !member ||
      !owning ||
      !ts.isClassDeclaration(owning) ||
      !owning.name ||
      ts.isClassStaticBlockDeclaration(member) ||
      ts.getCombinedModifierFlags(member) & ts.ModifierFlags.Static ||
      (ts.isPropertyDeclaration(member) && !deferred)
    )
      return;
    if (ts.isMethodDeclaration(member) && !attached(member)) return;
    if (classes.has(owning)) return classes.get(owning);
    classes.set(owning, undefined);
    const modifiers = ts.getCombinedModifierFlags(owning);
    const exported = !!(modifiers & ts.ModifierFlags.Export);
    const constructors = owning.members.filter(ts.isConstructorDeclaration);
    const symbol = checker.getSymbolAtLocation(owning.name);
    const d = offset(owning.getStart(file), owning.end);
    if (
      !symbol ||
      d === undefined ||
      owning.heritageClauses?.some((clause) => clause.token === ts.SyntaxKind.ExtendsKeyword) ||
      constructors.length > 1 ||
      (exported &&
        (!!(modifiers & ts.ModifierFlags.Default) ||
          owning.parent !== file ||
          !link.files.has(file.fileName)))
    )
      return;
    const uses = identifiers.get(owning.name.text)!;
    const references = checker
      .getSymbolAtLocation(uses)
      .flatMap((used, i) =>
        used?.id === symbol.id && uses[i] !== owning.name && !inert(uses[i]) ? [uses[i]] : []
      );
    const far = exported ? remote(owning.name.text, symbol.id) : 0;
    // A class that nothing constructs is an entry point for callers unknown.
    if (
      far === undefined ||
      (exported && !far && !references.length) ||
      !references.every((use) => {
        const site = invocation(use);
        return site && offset(site.getStart(file), site.end) !== undefined;
      })
    )
      return;
    if (link.denied.has(symbol.id)) {
      refusal = link.denied.get(symbol.id);
      return;
    }
    if (exported) link.flowed.set(symbol.id, file.fileName + '#' + owning.name.text);
    const name = prefix + 'World';
    classes.set(owning, 'this.' + name);
    const [constructor] = constructors;
    if (constructor?.body) {
      output.prependLeft(
        constructor.parameters.pos + d,
        name + (constructor.parameters.length ? ', ' : '')
      );
      output.appendRight(constructor.body.getStart(file) + 1 + d, ` this.${name} = ${name};`);
    } else
      output.appendRight(owning.members.pos + d, ` constructor(${name}) { this.${name} = ${name}; }`);
    for (const use of references) {
      const site = invocation(use)!;
      output.prependLeft(
        site.arguments!.pos + shift(site, site.getStart(file), site.end),
        owner(site) + (site.arguments!.length ? ', ' : '')
      );
    }
    return 'this.' + name;
  }

  // A component with no world in scope reads the one its framework provides.
  // The binding hooks resolve an entity's world the same way.
  const provided = new Set<ts.Node>();
  function contextWorld(node: ts.Node) {
    const name = prefix + 'World';
    if (map) {
      // Only the instance script of a Svelte component runs with its context.
      const script = /<script(?![^>]*\b(?:module|context)\b)[^>]*>/.exec(source);
      if (
        !script ||
        !file.fileName.endsWith('.svelte') ||
        !ts.findAncestor(node, (n) => ts.isFunctionDeclaration(n) && n.name?.text === '$$render')
      )
        return;
      if (!provided.has(file))
        output.appendRight(
          script.index + script[0].length,
          `\n  import { useWorld as ${name}Hook } from 'koota/svelte';\n  const ${name} = ${name}Hook();`
        );
      provided.add(file);
      return name;
    }
    if (!file.fileName.endsWith('.tsx') && !/['"](koota\/)?react['"]/.test(source)) return;
    // React allows hooks at the top of a component or another hook.
    const component = ts.findAncestor(node, (n) => {
      if (!ts.isFunctionDeclaration(n) && !ts.isFunctionExpression(n) && !ts.isArrowFunction(n))
        return false;
      let parent = n.parent;
      while (
        ts.isCallExpression(parent) &&
        /^(memo|forwardRef)$/.test(parent.expression.getText(file).split('.').pop()!)
      )
        parent = parent.parent;
      const named =
        (ts.isArrowFunction(n) ? undefined : n.name) ??
        (ts.isVariableDeclaration(parent) ? parent.name : undefined);
      return !!named && /^([A-Z]|use[A-Z0-9])/.test(named.getText(file));
    }) as ts.FunctionLikeDeclaration | undefined;
    const body = component?.body;
    if (!body || !ts.isBlock(body) || node.getStart(file) < body.getStart(file)) return;
    if (!provided.has(body))
      output.appendRight(
        body.getStart(file) + 1,
        ` const ${name} = ${helper('useWorld', 'koota/react')}();`
      );
    provided.add(body);
    return name;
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

  // Only files with entity calls or calls into other files need the types of their bindings.
  let scope: { types: Type[]; worlds: ts.Identifier[]; symbols: (Symbol | undefined)[] } | undefined;
  function bindings() {
    if (scope) return scope;
    const types = checker.getTypeAtLocation([...locals, ...indirect]);
    const worlds = locals.filter((_, i) => types[i].id === koota.world);
    return (scope = { types, worlds, symbols: checker.getSymbolAtLocation(worlds) });
  }
  for (const [i, node] of indirect.entries()) {
    const type = bindings().types[locals.length + i].getNonNullableType();
    if (
      type.getAliasSymbol()?.id === koota.machine ||
      checker.getPropertiesOfType(type).some((member) => entityMethod(member, node))
    )
      fail(node, 'Use a direct method call instead of indexing or destructuring.');
  }
  function fail(node: ts.Node, reason: string): never {
    const start = node.getStart(file);
    const line = source
      .slice(0, map ? map.virtualToOriginalPosition(start).position : start)
      .split('\n').length;
    // The plugin answers an unresolved call by moving the client to shared worlds.
    throw Object.assign(Error(`[koota] ${file.fileName}:${line} ${reason}`), { unresolved: true });
  }
  /** Offset from generated to original text. Only code copied verbatim can be rewritten. */
  function offset(pos: number, end: number) {
    if (!map) return 0;
    const mapped = map.virtualToOriginalSpan({ pos, end });
    if (ts.SpanMap.isExact(mapped.fidelity)) return mapped.range.pos - pos;
  }
  function shift(node: ts.Node, pos: number, end: number) {
    return (
      offset(pos, end) ??
      fail(node, 'This call cannot be rewritten here. Use the explicit world method.')
    );
  }
  function suspends(node: ts.Node): boolean {
    if (ts.isAwaitExpression(node) || ts.isYieldExpression(node)) return true;
    let found = false;
    if (!ts.isFunctionLike(node)) node.forEachChild((child) => void (found ||= suspends(child)));
    return found;
  }
  function owner(node: ts.Node, deep = true) {
    const { worlds, symbols } = bindings();
    refusal = undefined;
    const candidates = worlds.filter(
      (world, i) =>
        symbols[i] &&
        checker.resolveName(world.text, SymbolFlags.Value, node, true)?.id === symbols[i].id
    );
    const context = candidates.length
      ? undefined
      : (callbackWorld(node) ??
        (deep ? classWorld(node) : undefined) ??
        (deep ? flowWorld(node, false) : undefined) ??
        (deep ? flowWorld(node, true) : undefined) ??
        contextWorld(node));
    if (context) return context;
    if (!candidates.length && refusal) throw refusal;
    if (candidates.length !== 1)
      fail(
        node,
        `Entity calls need one World in scope${candidates.length ? ', found ' + candidates.map((world) => world.text).join(' and ') : ''}. Pass the world into this function or call the world method directly. Components and hooks read it from context.`
      );
    const world = candidates[0];
    let declaration = world.parent;
    while (ts.isBindingElement(declaration)) declaration = declaration.parent.parent;
    if (ts.isVariableDeclaration(declaration) || ts.isParameterDeclaration(declaration)) {
      // A function declared before the world still runs after it. Only code
      // in the same function body as the declaration can run too early.
      if (
        (declaration.end > node.getStart(file) &&
          ts.findAncestor(declaration, ts.isFunctionLike) ===
            ts.findAncestor(node, ts.isFunctionLike)) ||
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
    const start = target.getStart(file);
    const d = shift(access, (deletion ?? target).getStart(file), end.end);
    if (deletion) output.remove(deletion.getStart(file) + d, start + d);

    // A leading parenthesis could continue the previous statement in a statement list.
    const statement = ts.findAncestor(call, ts.isExpressionStatement);
    if (
      statement?.pos === (deletion ?? target).pos &&
      (ts.isSourceFile(statement.parent) ||
        ts.isBlock(statement.parent) ||
        ts.isCaseOrDefaultClause(statement.parent) ||
        ts.isModuleBlock(statement.parent))
    ) {
      // Markup expressions are statements in the generated code and cannot take a semicolon.
      output.prependLeft(start + d, map ? '0, ' : ';');
    }

    // The receiver is consumed before any argument can reuse the temporary.
    // A mapped file has no module scope to declare it in, so the receiver
    // becomes the default of an arrow parameter instead.
    if (map && suspends(end))
      fail(access, 'Assign the awaited entity to a const before this optional call.');
    const temp = prefix + 'Entity';
    const branch = deletion ? 'true : delete ' : 'void 0 : ';
    output.appendLeft(start + d, `((${temp} = `);
    output.overwrite(
      target.end + d,
      call.arguments.pos + d,
      `) ${map ? `=> ${temp} ` : ''}== null ? ${branch}${callee}(${temp}${call.arguments.length ? ', ' : ''}`
    );
    output.appendLeft(end.end + d, map ? ')()' : ')');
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
      output.appendLeft(
        call.arguments.pos + shift(call, call.getStart(file), call.end),
        owner(call) + ', '
      );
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
    const d = shift(access, target.getStart(file), call.end);
    if (name === 'generation') output.appendLeft(call.end + d, '.generation');
    if (ts.isOptionalChain(call)) {
      writeOptionalCall(access, call, callee);
    } else {
      output.appendLeft(target.getStart(file) + d, callee + '(');
      output.overwrite(target.end + d, call.arguments.pos + d, call.arguments.length ? ', ' : '');
    }
  }
  return () => {
    // The caller of an exported function supplies its world from the closest source only.
    for (const { call } of link.calls(scanned))
      output.prependLeft(
        call.arguments!.pos + shift(call, call.getStart(file), call.end),
        owner(call, false) + (call.arguments!.length ? ', ' : '')
      );
    // Directives such as 'use client' only count at the top of the file.
    let head = 0;
    for (const statement of file.statements) {
      if (!ts.isExpressionStatement(statement) || !ts.isStringLiteral(statement.expression)) break;
      head = statement.end;
    }
    const prepend = (line: string) => output.prependLeft(head, head ? '\n' + line.trimEnd() : line);
    if (guarded.size && !map) prepend('let ' + prefix + 'Entity;\n');
    // Imports in a mapped file belong beside an import the author wrote.
    const anchor = map && file.statements.find(ts.isImportDeclaration);
    if (helpers.size && map && !anchor) fail(file, 'Import from koota in a script block.');
    for (const [name, module] of helpers) {
      const line = `import { ${name} as ${prefix}${name} } from '${module}';\n`;
      if (anchor)
        output.prependLeft(
          anchor.getStart(file) + shift(anchor, anchor.getStart(file), anchor.end),
          line
        );
      else prepend(line);
    }
    if (output.hasChanged())
      return { code: output.toString(), map: output.generateMap({ hires: true }) };
  };
}
