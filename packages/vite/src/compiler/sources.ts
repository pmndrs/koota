import { readFile } from 'node:fs/promises';
import type { ESTree, Rolldown } from 'vite';

/**
 * Another file as it is written, with where each statement that names a module leads: true to a
 * package, the path to a file that reads as code, and false to anything else. The plugin keeps
 * one until its file changes, so a file is read once however many modules import it.
 */
export type Source = {
  code: string;
  program: ESTree.Program;
  leads: Map<ESTree.Node, string | boolean>;
};

/** Reads a file for the module being compiled, which rests on the file from then on. */
export type ReadSource = (file: string) => Promise<Source | undefined>;

/** Where one name of a module leads, as a source keeps it. */
export async function lead(context: Rolldown.PluginContext, importer: string, source: string) {
  if (source === 'koota' || source.startsWith('koota/')) return true;
  const resolved = await context.resolve(source, importer);
  if (!resolved) return false;
  if (resolved.external || resolved.id.includes('/node_modules/')) return true;
  return /\.[cm]?[jt]sx?$/.test(resolved.id) && resolved.id;
}

/** Where the statements of a module lead. An import of a type is gone before the module runs. */
export async function leadsOf(context: Rolldown.PluginContext, id: string, program: ESTree.Program) {
  const leads: Source['leads'] = new Map();
  await Promise.all(
    program.body.map(async (node) => {
      if (!('source' in node) || !node.source) return;
      if (node.type === 'ImportDeclaration' && node.importKind === 'type') return;
      leads.set(node, await lead(context, id, node.source.value));
    })
  );
  return leads;
}

/** Nothing for a file with no plain code to read, such as a virtual module. */
export async function readSource(context: Rolldown.PluginContext, file: string) {
  try {
    const code = await readFile(file, 'utf8');
    const program = context.parse(code, { lang: file.endsWith('x') ? 'tsx' : 'ts' });
    return { code, program, leads: await leadsOf(context, file, program) };
  } catch {
    return;
  }
}

/** Whether a file imports only packages and passes nothing on from another file. */
function importsPackages({ program, leads }: Source) {
  return program.body.every(
    (item) =>
      item.type !== 'ExportAllDeclaration' &&
      !(item.type === 'ExportNamedDeclaration' && item.source) &&
      (leads.get(item) ?? true) === true
  );
}

/**
 * Whether nothing a module imports can import it back, since each import is a package or a file
 * that imports only packages. Such a module has run before any module that imports it.
 */
export async function importsLeaves(leads: Source['leads'], read: ReadSource) {
  const leaves = await Promise.all(
    [...leads.values()].map(async (lead) => {
      if (typeof lead !== 'string') return lead;
      const source = await read(lead);
      return !!source && importsPackages(source);
    })
  );
  return !leaves.includes(false);
}
