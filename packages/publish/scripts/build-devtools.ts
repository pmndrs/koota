import { readFile, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from 'tsdown';
import { inlineCssModules } from './inline-css-modules.ts';

const resolveModule = (specifier: string) => fileURLToPath(import.meta.resolve(specifier));
const currentDir = dirname(fileURLToPath(import.meta.url));
const ROOT = join(currentDir, '..');
const OUT_DIR = join(ROOT, 'dist');
/** The parts of the core that the bundle shares with the host, by the published entry of each. */
const CORE_ENTRIES = { '@koota/core': 'index', '@koota/core/src/isolated': 'isolated' };

/**
 * The standalone devtools entry ships its own renderer so it can mount without
 * React in the host app. React and react-dom are aliased to preact/compat and
 * bundled in, while core stays external so the devtools share one world
 * instance with the host.
 */
async function bundleDevtools() {
  console.log('\n> Bundling standalone devtools...');

  await build({
    config: false,
    cwd: ROOT,
    entry: { devtools: 'src/devtools.ts' },
    tsconfig: join(ROOT, '../tsconfig-publish.json'),
    outDir: OUT_DIR,
    format: ['esm', 'cjs'],
    fixedExtension: false,
    clean: false,
    platform: 'browser',
    alias: {
      'react/jsx-runtime': resolveModule('preact/jsx-runtime'),
      'react-dom/client': resolveModule('preact/compat/client'),
      'react-dom': resolveModule('preact/compat'),
      react: resolveModule('preact/compat'),
    },
    deps: {
      alwaysBundle: [/^react(-dom)?(\/|$)/, /^preact(\/|$)/],
      neverBundle: Object.keys(CORE_ENTRIES),
    },
    dts: { eager: true },
    report: false,
    plugins: [inlineCssModules()],
  });
}

/**
 * @koota/core is a workspace package that is never published on its own, so the
 * bundle has to point at the published entry of the matching format.
 */
async function rewriteCoreImports() {
  console.log('\n> Rewriting @koota/core imports...');

  const files: Array<[string, string]> = [
    ['devtools.js', 'js'],
    ['devtools.d.ts', 'js'],
    ['devtools.cjs', 'cjs'],
    ['devtools.d.cts', 'cjs'],
  ];

  await Promise.all(
    files.map(async ([name, extension]) => {
      const file = join(OUT_DIR, name);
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

/**
 * The alias and rewrite above fail silently, so check the emitted specifiers
 * rather than trusting the transforms.
 */
async function verifyOutput() {
  console.log('\n> Verifying emitted specifiers...');

  const problems: string[] = [];

  for (const name of ['devtools.js', 'devtools.cjs', 'devtools.d.ts', 'devtools.d.cts']) {
    const source = await readFile(join(OUT_DIR, name), 'utf8');

    for (const [, specifier] of source.matchAll(/(?:from|require\()\s*['"]([^'"]+)['"]/g)) {
      if (specifier.startsWith('@koota/')) {
        problems.push(`${name}: '${specifier}' is a workspace package that is never published`);
      } else if (/^(react|react-dom|preact)(\/|$)/.test(specifier)) {
        problems.push(`${name}: '${specifier}' should have been bundled with preact`);
      }
    }
  }

  if (problems.length > 0) {
    console.error(`\n> Invalid devtools output:\n${problems.map((p) => `  - ${p}`).join('\n')}`);
    process.exit(1);
  }
}

await bundleDevtools();
await rewriteCoreImports();
await verifyOutput();
console.log('✓ Standalone devtools bundled successfully\n');
