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
  /** Whether the user was told that the traits in the file are out of reach. */
  warned?: boolean;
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
      // The statements keep the order of the file, whichever is resolved first.
      leads.set(node, false);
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

/** The first statement that names a file, or that passes something on from anywhere. */
function strays({ program, leads }: Source) {
  return program.body.find(
    (item) =>
      item.type === 'ExportAllDeclaration' ||
      (item.type === 'ExportNamedDeclaration' && item.source) ||
      (leads.get(item) ?? true) !== true
  );
}

/**
 * The statements that lead from a module to one that could import it back. There are none when
 * each import is a package or a file that imports only packages. Such a module has run before
 * any module that imports it.
 */
export async function wayBack(leads: Source['leads'], read: ReadSource) {
  const ways = await Promise.all(
    [...leads].map(async ([node, lead]) => {
      if (lead === true) return;
      const source = lead ? await read(lead) : undefined;
      const next = source && strays(source);
      if (!source || next) return next ? [node, next] : [node];
    })
  );
  return ways.find((way) => way);
}
