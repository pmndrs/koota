import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { cpSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { homedir } from 'node:os';
import { delimiter, dirname, join } from 'node:path';

const env: NodeJS.ProcessEnv = {
  ...process.env,
  PATH: `${process.env.PATH}${delimiter}${join(homedir(), '.cargo/bin')}`,
};

/**
 * Copies the crate with the C core of Flecs into the build output, once per target. A build without
 * the safety locks writes its bindings into the crate. A manifest of its own fetches the crate,
 * since the patched one already points at the copy.
 */
function vendorFlecs(cache: string) {
  const copies = ['native', 'wasm'].map((target) => join(cache, target, 'flecs_ecs_sys'));
  if (copies.every((copy) => existsSync(copy))) return;
  const cwd = join(cache, 'fetch');
  mkdirSync(cwd, { recursive: true });
  writeFileSync(
    join(cwd, 'Cargo.toml'),
    '[package]\nname = "fetch"\nversion = "0.0.0"\n[lib]\npath = "lib.rs"\n[dependencies]\nflecs_ecs_sys = "=0.2.1"\n[workspace]\n'
  );
  writeFileSync(join(cwd, 'lib.rs'), '');
  const { packages }: { packages: { name: string; manifest_path: string }[] } = JSON.parse(
    execFileSync('cargo', ['metadata', '--format-version=1'], { cwd, env, encoding: 'utf8' })
  );
  const source = dirname(packages.find((p) => p.name === 'flecs_ecs_sys')!.manifest_path);
  for (const copy of copies) cpSync(source, copy, { recursive: true });
}

/** The headers of the C library Flecs is built against. Rust brings the library itself. */
function wasiHeaders(cache: string) {
  const name = 'wasi-sysroot-34.0';
  const headers = join(cache, 'wasi', name, 'include/wasm32-wasip1');
  if (existsSync(headers)) return headers;
  const cwd = join(cache, 'wasi');
  mkdirSync(cwd, { recursive: true });
  const url = `https://github.com/WebAssembly/wasi-sdk/releases/download/wasi-sdk-34/${name}.tar.gz`;
  execFileSync('curl', ['-fsSL', '-o', 'wasi.tar.gz', url], { cwd, stdio: 'inherit' });
  assert.equal(
    createHash('sha256')
      .update(readFileSync(join(cwd, 'wasi.tar.gz')))
      .digest('hex'),
    '9d813544eeebe38b7b8f2244ed591de46b6db812c6dd1a257ff9f0d2a905a2be'
  );
  execFileSync('tar', ['-xzf', 'wasi.tar.gz', `${name}/include/wasm32-wasip1`], { cwd });
  return headers;
}

/** Builds the Bevy and Flecs ports for the machine and for Wasm, and returns where they are. */
export function buildPorts(cache: string, names: string[]) {
  vendorFlecs(cache);
  const bins = names.flatMap((name) => ['--bin', name]);
  function cargo(target: string, args: string[], settings: NodeJS.ProcessEnv) {
    const output = join(cache, target, 'target');
    execFileSync(
      'cargo',
      ['build', '--quiet', '--locked', '--release', '--target-dir', output, ...args, ...bins],
      { cwd: import.meta.dirname, env: { ...env, ...settings }, stdio: 'inherit' }
    );
    return output;
  }
  const native = cargo('native', [], {});
  // Apple's clang has no Wasm target.
  const llvm = env.LLVM_PATH ?? '/opt/homebrew/opt/llvm';
  // Flecs does not know WASI. As Android it takes the POSIX path and leaves out backtraces.
  const flags = `-isystem ${wasiHeaders(cache)} -DECS_TARGET_POSIX -DECS_TARGET_ANDROID`;
  const crate = JSON.stringify(join(cache, 'wasm/flecs_ecs_sys'));
  const wasm = cargo(
    'wasm',
    ['--target', 'wasm32-wasip1', '--config', `patch.crates-io.flecs_ecs_sys.path=${crate}`],
    {
      CC_wasm32_wasip1: join(llvm, 'bin/clang'),
      AR_wasm32_wasip1: join(llvm, 'bin/llvm-ar'),
      CFLAGS_wasm32_wasip1: flags,
      BINDGEN_EXTRA_CLANG_ARGS_wasm32_wasip1: `${flags} -fvisibility=default`,
      LIBCLANG_PATH: join(llvm, 'lib'),
    }
  );
  return { native: join(native, 'release'), wasm: join(wasm, 'wasm32-wasip1/release') };
}

/** Builds the scenario files as an app is built, with the Vite plugin of the checkout measured. */
export async function buildOptimized(cache: string, checkout: string, names: string[]) {
  const require = createRequire(join(checkout, 'packages/vite/package.json'));
  const { build } = await import(require.resolve('vite'));
  const { koota } = await import(join(checkout, 'packages/vite/src/index.ts'));
  const outDir = join(cache, 'optimized');
  for (const name of names) {
    await build({
      root: join(import.meta.dirname, '../../scenarios'),
      configFile: false,
      logLevel: 'error',
      plugins: [koota()],
      build: {
        outDir,
        emptyOutDir: false,
        minify: false,
        target: 'esnext',
        lib: { entry: `${name}/${name}.bench.ts`, formats: ['es'], fileName: () => `${name}.js` },
        rollupOptions: { external: ['koota', '@pmndrs/labs', /^node:/] },
      },
    });
    const code = readFileSync(join(outDir, `${name}.js`), 'utf8');
    assert(/\$compiler/.test(code), `The plugin converted nothing in ${name}`);
  }
  return outDir;
}
