import { readFile, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from 'tsdown';
import { inlineCssModules } from './inline-css-modules.ts';
import { minifyShaders } from './minify-shaders.ts';

const currentDir = dirname(fileURLToPath(import.meta.url));
const ROOT = join(currentDir, '..');
const OUT_DIR = join(ROOT, 'dist');
/** The parts of the core that the bundle shares with the host, by the published entry of each. */
const CORE_ENTRIES = { '@koota/core': 'index', '@koota/core/src/isolated': 'isolated' };

/**
 * Builds both devtools entries around one panel. Core stays external, so the devtools share one
 * world instance with the host. The few functions of it that are not published come along, and
 * nothing else of the modules they are in, which would bring a second copy of most of the core.
 */
async function bundleDevtools(): Promise<string[]> {
  console.log('\n> Bundling devtools...');

  const { bundles } = await build({
    config: false,
    cwd: ROOT,
    entry: { devtools: 'src/devtools.ts', 'devtools-react': 'src/devtools-react.ts' },
    tsconfig: join(ROOT, '../tsconfig-publish.json'),
    outDir: OUT_DIR,
    format: ['esm', 'cjs'],
    fixedExtension: false,
    clean: false,
    platform: 'browser',
    minify: true,
    outputOptions: { comments: false },
    treeshake: {
      moduleSideEffects: [{ test: /[\\/]core[\\/]src[\\/]/, sideEffects: false }],
    },
    deps: { neverBundle: [...Object.keys(CORE_ENTRIES), 'react'] },
    dts: { eager: true },
    report: false,
    plugins: [inlineCssModules(join(ROOT, '../devtools/src')), minifyShaders()],
  });
  return bundles.flatMap(({ chunks }) => chunks.map(({ fileName }) => fileName));
}

/**
 * @koota/core is a workspace package that is never published on its own, so the
 * bundle has to point at the published entry of the matching format.
 */
async function rewriteCoreImports(files: string[]) {
  console.log('\n> Rewriting @koota/core imports...');

  await Promise.all(
    files.map(async (name) => {
      const file = join(OUT_DIR, name);
      const extension = /\.c[jt]s$/.test(name) ? 'cjs' : 'js';
      let source = await readFile(file, 'utf8');
      for (const [specifier, entry] of Object.entries(CORE_ENTRIES)) {
        const target = `./${entry}.${extension}`;
        // Minified code can quote with backticks.
        for (const quote of [`'`, `"`, '`']) {
          source = source.replaceAll(quote + specifier + quote, quote + target + quote);
        }
      }
      await writeFile(file, source);
    })
  );
}

/**
 * Whether an app that has only koota has the module. Only the component that mounts the panel in a
 * React app needs its React.
 */
function isThere(name: string, specifier: string) {
  if (specifier === 'react') return name.startsWith('devtools-react.');
  return specifier === 'koota' || specifier.startsWith('./');
}

/**
 * The steps above fail silently, so check the emitted specifiers rather than
 * trusting the transforms.
 */
async function verifyOutput(files: string[]) {
  console.log('\n> Verifying emitted specifiers...');

  const problems: string[] = [];

  // Node refuses a module that imports what another one does not export.
  await import(join(OUT_DIR, 'devtools.js')).catch((error) => problems.push(String(error)));

  for (const name of files) {
    const source = await readFile(join(OUT_DIR, name), 'utf8');

    for (const [, specifier] of source.matchAll(
      /(?:from|require\(|import\()\s*['"`]([^'"`]+)['"`]/g
    )) {
      if (specifier.startsWith('@koota/')) {
        problems.push(`${name}: '${specifier}' is a workspace package that is never published`);
      } else if (!isThere(name, specifier)) {
        problems.push(`${name}: '${specifier}' is not there for an app that has only koota`);
      }
    }
  }

  if (problems.length > 0) {
    console.error(`\n> Invalid devtools output:\n${problems.map((p) => `  - ${p}`).join('\n')}`);
    process.exit(1);
  }
}

const files = await bundleDevtools();
await rewriteCoreImports(files);
await verifyOutput(files);
console.log('✓ Devtools bundled successfully\n');
