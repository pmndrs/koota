import type { ScopeManager, Variable } from 'eslint-scope';
import type { Node, Program } from 'estree';
import type MagicString from 'magic-string';
import type { ESTree } from 'vite';
import type * as compiler from '@koota/core/src/compiler';
import type { kootaImports } from '../imports.ts';

/** A helper of koota/compiler, which the code the plugin writes calls. */
export type CoreHelper = keyof typeof compiler;

/** The optimizations of the plugin, each of which can be turned off. */
export type Optimizations = {
  /** Make a query written out with fixed terms once, and give each walk a walk of its own. */
  queries: boolean;
  /** Mark a trait a walk only reads as R, in a query that is made once. */
  reads: boolean;
  /** Make a walk's callback once, and keep a sum it adds to in a field. */
  callbacks: boolean;
  /** Ask an entity or a world through a function made for the form, or the walk's cursor. */
  entities: boolean;
  /** Spawn a fixed list of traits through a function made for them. */
  spawns: boolean;
  /** Query the sources of a relation's target through a function made for the terms. */
  targets: boolean;
  /** Look up the owners of a key through a function made for the identifier. */
  lookups: boolean;
  /** Compile at and set with an index shown to be inside the tuple to the element itself. */
  tuples: boolean;
  /** Run a walk of whole columns as a loop over them. */
  columns: boolean;
};

/** A function that can be given a world. */
export type Run = ESTree.ArrowFunctionExpression | ESTree.Function;

/** What is known of a trait, a relation or another definition from the code that makes it. */
export type Definition = {
  kind: string;
  /** Every field. Unknown for a schema that is not written out as a literal. */
  keys?: Set<string>;
  // Unknown schemas are safe as query terms, but cannot establish callback positions.
  fields?: Set<string>;
  tuples?: Map<string, number>;
  /** Typed fields whose default is not written out. Each is a number or a tuple of numbers. */
  typed?: Set<string>;
  /** Typed fields that keep less of a number than they are given. */
  rounded?: Set<string>;
  /** Other fields whose default is not written out. The trait knows what each holds once made. */
  open?: Set<string>;
  /** Fields that hold an object the schema writes out, each with the members that are numbers. */
  objects?: Map<string, Set<string>>;
  /** The members that are numbers, when the record is an object the schema writes out. */
  members?: Set<string>;
  tag?: boolean;
  /** Whether the record is held by reference: one a function makes, or a table. */
  held?: boolean;
  /** The storage a trait declares, where it is written out. */
  storage?: unknown;
  /** What a relation stores with each pair, as the definition of a trait with that schema. */
  store?: Definition;
};

/**
 * Another file as it is written, with where each statement that names a module leads: true to a
 * package, the path to a file that reads as code, and false to anything else. The plugin keeps
 * one until its file changes, so a file is read once however many modules import it.
 */
export type Source = {
  code: string;
  program: ESTree.Program;
  leads: Map<ESTree.Node, string | boolean>;
  /** Whether the user was told that the traits in the file are out of reach. */
  warned?: boolean;
};

/** Reads a file for the module being compiled, which rests on the file from then on. */
export type ReadSource = (file: string) => Promise<Source | undefined>;

/**
 * What is known of the module being compiled. Its tree, scopes and imported definitions are read
 * before anything is changed. Its own definitions and worlds are learned as its statements are
 * read from the top, so a function knows the ones made above it.
 */
export type Module = {
  id: string;
  program: ESTree.Program;
  /** The same tree under the types the scope analyzer names its nodes by. */
  ast: Program;
  imports: ReturnType<typeof kootaImports>;
  scopes: ScopeManager;
  /** The variable behind each name that declares or uses one. */
  variables: WeakMap<object, Variable>;
  parents: WeakMap<Node, Node>;
  /** The traits, relations and other definitions known so far, by name. */
  definitions: Map<string, Definition>;
  /** The functions the module names for good at the top. */
  functions: Map<string, ESTree.Node>;
  /** The parameter typed as a World of each function that is read as a system is. */
  worldParameters: Map<string, string>;
  /** Where each trait of this module is ready. */
  ends: Map<string, number>;
  /** Where all of these names are ready. An imported one is from the first statement on. */
  readyAt: (names: Iterable<string>) => number;
  /** The worlds given to systems and actions. */
  worlds: WeakSet<Variable>;
  /** The definition a name stands for, when the name is bound at the top of the module. */
  known: (node: ESTree.Node | Node) => Definition | undefined;
  /** Whether a query term is the same on every call, so its query can be made once. */
  constant: (node: ESTree.Argument) => boolean;
  /**
   * How many arguments a callback gets for a term that hands no record of the row. A machine only
   * filters. Every target a relation finds is one argument, and a Global is one for each trait
   * of the world that holds data.
   */
  handed: (term: ESTree.Argument) => number | undefined;
  /** The function a name stands for, when the name is given one function and never another value. */
  namedFunction: (node: ESTree.Argument) => Run | undefined;
};

/**
 * Where every rewrite writes. It keeps the names the compiler makes apart from each other and
 * from the module's own, and makes a value shared by many places once.
 */
export type Emitter = {
  output: MagicString;
  /** What every name the compiler makes starts with, so it hides no name of the module. */
  prefix: string;
  /** The module's own text at a node. */
  text: (node: ESTree.Node) => string;
  /** A name no other value has. */
  name: () => string;
  /** The name an export of Koota goes by in the module, which then imports it. */
  helper: (name: 'query' | 'Read' | 'Self' | 'Index') => string;
  /** The name a helper of koota/compiler goes by in the module, which then imports it. */
  core: (name: CoreHelper) => string;
  /**
   * Makes a value once, ahead of the statement at start, and returns its name. A value made for
   * one place in the code is given that place and shared with no other. A lazy value is made by
   * its first use and not ahead of it.
   */
  lift: (start: number, value: string, site?: number, lazy?: boolean) => string;
  /**
   * Makes a function once, ahead of the statement at start, and returns its name. The name is
   * declared as a function that makes it for each call. A module in an import cycle can be called
   * before it runs, and only such a call gets that one.
   */
  declare: (start: number, value: string) => string;
  /** Writes a function once and returns its name. It can be called before the module runs. */
  wrap: (params: string, body: string) => string;
  /** A variable declared at a place in a function, for a value used where it is read and no longer. */
  slot: (start: number) => string;
  /** Leaves an edit until every other one is in. */
  last: (edit: () => void) => void;
  /** Runs the edits left for last and imports what was named. */
  finish: () => void;
};

/** The function whose calls are being compiled: a system, a set of actions or a plain function. */
export type Host = {
  world: Variable;
  /** What is made once for the function goes ahead of the statement that starts here. */
  start: number;
  /**
   * A function declaration can be called before the statements ahead of it have run, so what is
   * made for it is made by its first use.
   */
  lazy: boolean;
  /** The callbacks of its walks, by the block of each. */
  walks: WeakSet<Node>;
};

/**
 * What the parameters of a walk's callback hold: the place of each trait that hands a record, by
 * its definition, and the parameter that takes the entity.
 */
export type Slots = {
  records: Map<Definition, { term: ESTree.Argument; index: number }>;
  entity: ESTree.Node | undefined;
};

/**
 * The fields a mark takes for something the plugin could not read from their defaults: a tuple
 * or a value for the first names and a value alone for the rest. The trait confirms them when
 * the query is made.
 */
export type Needs = { tuples: Set<string>; values: Set<string> };

/** A walk's callback that can also be written as a loop over columns. */
export type Kernel = {
  callback: ESTree.ArrowFunctionExpression;
  /**
   * What the kernel takes in each place: a table's columns or its entities under a name, or what
   * the callback takes.
   */
  takes: (string | ESTree.Node)[];
  /**
   * The columns read or written, by name, each with the place of its record, its field and how
   * many elements a row has in it.
   */
  columns: Map<string, { place: number; field: string; size: number | string }>;
  /**
   * The fields whose default is not written out, by the name their length goes by. The trait
   * knows the length once it is made. The kernel stands only while each is a tuple that reaches
   * the last element read, or a value where the code reads one.
   */
  lengths: Map<string, { term: ESTree.Node; field: string; last: number }>;
  /**
   * The copies of whole tuples, by name: a read into an array, a copy into a new one or a write
   * from one. The engine makes each for the length of its field.
   */
  copies: Map<string, { term: ESTree.Node; field: string; kind: 'read' | 'copy' | 'write' }>;
  /**
   * The names tuples are read into. A read that is given nothing makes an array, so the kernel
   * stands only when none of them is undefined.
   */
  given: Set<string>;
  /**
   * What a callback takes out in its parameters, read at the top of each row as the callback
   * reads it at each call: a value of a record, the entity, or the fields of a trait of the world.
   */
  taken: (string | { pattern: ESTree.Node; from: string })[];
  /** What stands in the body where a column takes its place, for a node or a stretch of text. */
  edits: { node: { start: number; end: number }; text: string }[];
  /** The running totals the body adds to, each of which the kernel keeps in a local of its own. */
  totals: Map<Variable, string>;
  /** Whether the query filters its rows, which the kernel then takes as words of marks. */
  marked: boolean;
  /** The views walked in the body, which the kernel goes through as loops of its own. */
  nested: (() => string)[];
  /**
   * The fields the body reads of another entity through a view. The kernel takes the view's one
   * table last, which the engine finds by what it is given after the kernel.
   */
  follows?: { fields: string[]; given: string };
  /** The traits the callback asks its own entity for, each by the name its marks go by. */
  tests: Map<Definition, { trait: ESTree.Node; name: string }>;
  /**
   * The branch that ends a row with a command, which the kernel leaves its loop over rows for.
   * It comes with the names it reads that the row made, and whether each is a const.
   */
  leaves?: { branch: ESTree.Node; carried: [name: string, fixed: boolean][] };
  /** The name a helper of the engine goes by. */
  helper: (name: CoreHelper) => string;
  /** Makes the kernel once, where the callback itself is made once. */
  lift?: (value: string) => string;
  /**
   * The source that asks the engine about a field of a trait, which the trait knows once made:
   * its length, or a copy of its tuple.
   */
  ask?: (question: CoreHelper, term: ESTree.Node, ...rest: string[]) => string;
};

/**
 * One module as it is compiled. Every rewrite reads the module and writes through the emitter.
 * What one rewrite has to tell another is a note here, written by the one rewrite its comment
 * names. A rewrite that reads a note runs after the one that writes it.
 */
export type Compilation = {
  module: Module;
  emit: Emitter;
  on: Optimizations;
  /**
   * Written by spawns: the values taken out of a literal and passed by position. A running total
   * named there by its own name needs no key put back.
   */
  positional: WeakSet<object>;
  /**
   * Written by reads: the terms whose walks only read them, each with what that takes its fields
   * for. Queries writes such a term as marked. A walk is read before the query inside it.
   */
  inputs: Map<ESTree.Argument, Needs>;
  /**
   * Written by entities: the queries whose forEach became an each, with whether the callback
   * takes the index. Queries hands such a walk the entity and the index.
   */
  converted: WeakMap<ESTree.CallExpression, boolean>;
  /**
   * Written by entities and columns: the calls about the entity of a row that the walk answers
   * from the row itself. No function is made for one.
   */
  projected: WeakSet<Node>;
  /** The spawns and the loops around them that were read, compiled or not. */
  spawns: WeakSet<ESTree.CallExpression | ESTree.ForStatement>;
  /**
   * Written by callbacks: the running totals kept in a field, each with the field's name. A
   * kernel keeps one in a local while it runs.
   */
  totals: Map<Variable, string>;
  /** Written by target-walks: the loops, each written from a copy that has every other change. */
  loops: ((copy: MagicString) => void)[];
  /** Written by columns: the kernels, which are written once every other change is in. */
  kernels: Kernel[];
};
