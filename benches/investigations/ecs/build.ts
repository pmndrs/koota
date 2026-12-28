import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { homedir } from 'node:os';
import { delimiter, dirname, join } from 'node:path';

function writeIfChanged(path: string, source: string) {
  if (!existsSync(path) || readFileSync(path, 'utf8') !== source) writeFileSync(path, source);
}

// Flecs is built without the safety locks of its Rust binding, as the binding's README says to for a
// release. The bindings it ships assume the locks are on, and writing new ones changes the crate, so
// the crate is built from a copy. A manifest of its own fetches the crate, since the patched one
// already points at the copy.
function vendorFlecs(cache: string, env: NodeJS.ProcessEnv) {
  const vendor = join(cache, 'vendor', 'flecs_ecs_sys');
  if (existsSync(vendor)) return;
  const cwd = join(cache, 'fetch');
  mkdirSync(cwd, { recursive: true });
  writeIfChanged(
    join(cwd, 'Cargo.toml'),
    '[package]\nname = "fetch"\nversion = "0.0.0"\n[lib]\npath = "lib.rs"\n[dependencies]\nflecs_ecs_sys = "=0.2.1"\n[workspace]\n'
  );
  writeIfChanged(join(cwd, 'lib.rs'), '');
  const { packages }: { packages: { name: string; manifest_path: string }[] } = JSON.parse(
    execFileSync('cargo', ['metadata', '--format-version=1'], { cwd, env, encoding: 'utf8' })
  );
  const source = packages.find((p) => p.name === 'flecs_ecs_sys')!.manifest_path;
  cpSync(dirname(source), vendor, { recursive: true });
}

// Both Rust bindings depend on hashbrown. Its explicit NEON and SSE2 probes bypass LLVM's
// vectorizer flags. Select its own generic backend in private copies of the locked crates.
function scalarManifest(cache: string, env: NodeJS.ProcessEnv) {
  const cwd = import.meta.dirname;
  const options = { cwd, env, encoding: 'utf8' as const };
  const host = execFileSync('rustc', ['-vV'], options).match(/^host: (.+)$/m)![1];
  const metadata = execFileSync(
    'cargo',
    ['metadata', '--locked', '--format-version=1', '--filter-platform', host],
    options
  );
  const { packages }: { packages: { name: string; version: string; manifest_path: string }[] } =
    JSON.parse(metadata);
  const patches = [];
  for (const pkg of packages.filter((p) => p.name === 'hashbrown')) {
    const root = join(cache, `hashbrown-${pkg.version}`);
    const source = dirname(pkg.manifest_path);
    if (!existsSync(root)) cpSync(source, root, { recursive: true });
    const module = 'src/control/group/mod.rs';
    const original = readFileSync(join(source, module), 'utf8');
    const exports = original.indexOf('pub(crate) use self::imp::Group;');
    if (exports === -1 || !original.includes('mod generic;'))
      throw new Error('Unknown hashbrown backend selection');
    writeIfChanged(
      join(root, module),
      'mod generic;\nuse generic as imp;\n' + original.slice(exports)
    );
    patches.push(
      `hashbrown${patches.length} = { package = "hashbrown", path = ${JSON.stringify(root)} }`
    );
  }
  const original = readFileSync(join(cwd, 'Cargo.toml'), 'utf8');
  const manifest = original
    .replace('"native.rs"', JSON.stringify(join(cwd, 'native.rs')))
    .replace('../../.labs/ecs/', '');
  // The manifest ends with its patches, so the copies of hashbrown join them.
  writeIfChanged(join(cache, 'Cargo.toml'), manifest + patches.join('\n') + '\n');
  const lock = readFileSync(join(cwd, 'Cargo.lock'), 'utf8');
  // Only the local hashbrown copies lose their registry source and checksum.
  writeIfChanged(
    join(cache, 'Cargo.lock'),
    lock.replace(/(name = "hashbrown"\nversion = "[^"]+"\n)source = .*\nchecksum = .*\n/g, '$1')
  );
}

export function buildNative(cache: string) {
  mkdirSync(cache, { recursive: true });
  const env = {
    ...process.env,
    PATH: `${process.env.PATH}${delimiter}${join(homedir(), '.cargo/bin')}`,
  };
  vendorFlecs(cache, env);
  scalarManifest(cache, env);

  function build(simd: boolean) {
    const target = join(cache, simd ? 'target-simd' : 'target');
    // Apply the same settings to the systems, Rust dependencies and Flecs C library.
    execFileSync(
      'cargo',
      ['build', '--offline', '--locked', '--release', '--target-dir', target, '--bin', 'ecs'],
      {
        cwd: simd ? import.meta.dirname : cache,
        env: {
          ...env,
          CARGO_ENCODED_RUSTFLAGS: simd
            ? ''
            : ['-Cno-vectorize-loops', '-Cno-vectorize-slp'].join('\x1f'),
          CFLAGS: simd
            ? '-ftree-vectorize -ftree-slp-vectorize'
            : '-fno-tree-vectorize -fno-tree-slp-vectorize',
        },
        stdio: 'inherit',
      }
    );
    return join(target, 'release', 'ecs');
  }
  return { scalar: build(false), simd: build(true) };
}

/** Builds the frames written for the Vite plugin, with the plugin and Koota of the checkout measured. */
export async function buildOptimized(cache: string, checkout: string, names: string[]) {
  const require = createRequire(join(checkout, 'packages/vite/package.json'));
  const { build } = await import(require.resolve('vite'));
  const { koota } = await import(join(checkout, 'packages/vite/src/index.ts'));
  const outDir = join(cache, 'optimized');
  for (const name of names) {
    const entry = join(import.meta.dirname, 'optimized', `${name}.ts`);
    await build({
      root: import.meta.dirname,
      configFile: false,
      logLevel: 'error',
      plugins: [koota({ optimize: true })],
      build: {
        outDir,
        emptyOutDir: false,
        minify: false,
        target: 'esnext',
        lib: { entry, formats: ['es'], fileName: () => `${name}.js` },
        rollupOptions: { external: ['koota'] },
      },
    });
    const code = readFileSync(join(outDir, `${name}.js`), 'utf8');
    assert(/\$compiler/.test(code), `The plugin converted nothing in ${name}`);
  }
}
