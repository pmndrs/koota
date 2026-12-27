import { readFile, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from 'tsdown';
import { inlineCssModules } from './inline-css-modules.ts';

const currentDir = dirname(fileURLToPath(import.meta.url));
const ROOT = join(currentDir, '..');
const OUT_DIR = join(ROOT, 'dist');
/** The parts of the core that the bundle shares with the host, by the published entry of each. */
const CORE_ENTRIES = { '@koota/core': 'index', '@koota/core/src/isolated': 'isolated' };

/**
 * Builds both devtools entries around one panel. Core stays external, so the devtools share one
 * world instance with the host.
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
    deps: { neverBundle: [...Object.keys(CORE_ENTRIES), 'react'] },
    dts: { eager: true },
    report: false,
    plugins: [inlineCssModules()],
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
        source = source
          .replaceAll(`'${specifier}'`, `'${target}'`)
          .replaceAll(`"${specifier}"`, `"${target}"`);
      }
      await writeFile(file, source);
    })
  );
}

/** Only the component that mounts the panel in a React app needs its React. */
function isReactEntry(name: string, specifier: string) {
  return specifier === 'react' && name.startsWith('devtools-react.');
}

/**
 * The steps above fail silently, so check the emitted specifiers rather than
 * trusting the transforms.
 */
async function verifyOutput(files: string[]) {
  console.log('\n> Verifying emitted specifiers...');

  const problems: string[] = [];

  for (const name of files) {
    const source = await readFile(join(OUT_DIR, name), 'utf8');

    for (const [, specifier] of source.matchAll(/(?:from|require\()\s*['"]([^'"]+)['"]/g)) {
      if (specifier.startsWith('@koota/')) {
        problems.push(`${name}: '${specifier}' is a workspace package that is never published`);
      } else if (!specifier.startsWith('./') && !isReactEntry(name, specifier)) {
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
