/** A field of a trait. A scalar has length 0 and an array its element count. */
export type FieldSchema = {
  name: string;
  type: string;
  len: number;
  /** The value a new entity gets, when it is not zero. */
  default?: number | boolean | (number | boolean)[];
};

export type TraitSchema = {
  /** Rust path, unique across the app. */
  path: string;
  name: string;
  file: string;
  fields: FieldSchema[];
};

export type TermSchema = { access: 'read' | 'write'; trait: string } | { access: 'entity' };

export type ParamSchema =
  | {
      kind: 'query';
      terms: TermSchema[];
      filters: { kind: 'with' | 'not'; trait: string }[];
      /** The system reaches single entities by handle through this query. */
      lookup?: boolean;
    }
  | { kind: 'shared'; name: string }
  | { kind: 'resource'; access: 'read' | 'write'; trait: string }
  | { kind: 'commands' };

export type SystemSchema = { path: string; name: string; file: string; params: ParamSchema[] };

export type Schema = { traits: TraitSchema[]; systems: SystemSchema[] };

type Line =
  | { kind: 'trait'; module: string; name: string; fields: FieldSchema[] }
  | { kind: 'system'; module: string; name: string; params: ParamSchema[] };

/** Parses the lines the macros wrote into the module and ties each to the file that declared it. */
export function parseSchema(text: string, modules: Map<string, string>): Schema {
  const schema: Schema = { traits: [], systems: [] };
  for (const raw of text.split('\n')) {
    if (raw === '') continue;
    const line = JSON.parse(raw) as Line;
    const file = modules.get(line.module);
    if (file === undefined) {
      throw new Error(
        `Koota: ${line.name} is declared in ${line.module}, which is not a source file. Declare traits and systems at the top level of a file.`
      );
    }
    const path = `${line.module}::${line.name}`;
    if (line.kind === 'trait')
      schema.traits.push({ path, name: line.name, file, fields: line.fields });
    else schema.systems.push({ path, name: line.name, file, params: line.params });
  }
  // Section order follows codegen units, so sort for stable output.
  schema.traits.sort((a, b) => a.path.localeCompare(b.path));
  schema.systems.sort((a, b) => a.path.localeCompare(b.path));
  return schema;
}

type Access = { param: number; write: boolean; requires: Set<string>; excludes: Set<string> };

/** Two parameters can reach the same entity unless one requires a trait the other excludes. */
function overlaps(a: Access, b: Access): boolean {
  for (const trait of a.requires) if (b.excludes.has(trait)) return false;
  for (const trait of b.requires) if (a.excludes.has(trait)) return false;
  return true;
}

/**
 * Rejects systems that could hold a mutable and another reference to the same column at once.
 * Rust assumes that never happens, and a query hands out whole columns.
 */
export function checkAccess(schema: Schema) {
  for (const system of schema.systems) {
    /** Every access to a trait's columns, by trait. */
    const accesses = new Map<string, Access[]>();
    const shared = new Set<string>();
    system.params.forEach((param, index) => {
      if (param.kind === 'commands') return;
      if (param.kind === 'shared') {
        // Each parameter is a mutable reference to the block.
        if (shared.has(param.name)) {
          throw new Error(
            `Koota: system ${system.path} takes ${param.name.split('::').pop()} twice. A scratch block can only be borrowed once.`
          );
        }
        shared.add(param.name);
        return;
      }
      if (param.kind === 'resource') {
        // The world entity can match a query, so a world trait overlaps everything.
        const access = {
          param: index,
          write: param.access === 'write',
          requires: new Set<string>(),
          excludes: new Set<string>(),
        };
        accesses.set(param.trait, [...(accesses.get(param.trait) ?? []), access]);
        return;
      }
      const requires = new Set<string>();
      const excludes = new Set<string>();
      for (const term of param.terms) if (term.access !== 'entity') requires.add(term.trait);
      for (const filter of param.filters) {
        (filter.kind === 'with' ? requires : excludes).add(filter.trait);
      }
      for (const term of param.terms) {
        if (term.access === 'entity') continue;
        const access = { param: index, write: term.access === 'write', requires, excludes };
        accesses.set(term.trait, [...(accesses.get(term.trait) ?? []), access]);
      }
    });

    for (const [trait, list] of accesses) {
      for (let a = 0; a < list.length; a++) {
        for (let b = a + 1; b < list.length; b++) {
          if (!list[a].write && !list[b].write) continue;
          if (list[a].param !== list[b].param && !overlaps(list[a], list[b])) continue;
          const name = trait.split('::').pop();
          const where =
            list[a].param === list[b].param
              ? `twice in parameter ${list[a].param + 1}`
              : `in parameters ${list[a].param + 1} and ${list[b].param + 1}`;
          throw new Error(
            `Koota: system ${system.path} borrows ${name} mutably ${where}. Read it through one of them, or make the queries disjoint with With and Not.`
          );
        }
      }
    }
  }
}

/**
 * Whether `next` still has every trait and system of `previous` unchanged. A build like that only
 * added things, so a running world can take its module without starting over.
 */
export function extendsSchema(previous: Schema, next: Schema): boolean {
  const traits = new Map(next.traits.map((trait) => [trait.path, JSON.stringify(trait.fields)]));
  const systems = new Map(next.systems.map((system) => [system.path, JSON.stringify(system.params)]));
  return (
    previous.traits.every((trait) => traits.get(trait.path) === JSON.stringify(trait.fields)) &&
    previous.systems.every((system) => systems.get(system.path) === JSON.stringify(system.params))
  );
}
