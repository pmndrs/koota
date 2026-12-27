import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import { stripTypeScriptTypes } from 'node:module';
import os from 'node:os';
import path from 'node:path';

const crate = path.resolve(import.meta.dirname, '../../crates/kernel');

/** Bytes of memory the engine reserves. */
const kernelMemory = 256 << 20;

/** Where the built engine lands. */
export const kernelPath = path.resolve(import.meta.dirname, '../../.kernel/kernel.wasm');

/** Compiles the prototype engine. Cargo skips the work when nothing changed. */
export function buildKernel(ecs = false): string {
  const output = ecs ? path.join(path.dirname(kernelPath), 'ecs.wasm') : kernelPath;
  const args = ['build', '--release', '--target', 'wasm32-unknown-unknown'];
  if (ecs) args.push('--features', 'ecs-bench');
  const result = spawnSync('cargo', args, {
    cwd: crate,
    encoding: 'utf8',
    env: {
      ...process.env,
      PATH: `${process.env.PATH}${path.delimiter}${path.join(os.homedir(), '.cargo/bin')}`,
      // The memory is reserved up front and never grows, so views into it never detach.
      CARGO_ENCODED_RUSTFLAGS: [
        `-Ctarget-feature=${ecs ? '-simd128,-relaxed-simd' : '+simd128'},+bulk-memory,+nontrapping-fptoint,+sign-ext`,
        ...(ecs ? ['-Cno-vectorize-loops', '-Cno-vectorize-slp'] : []),
        `-Clink-arg=--initial-memory=${kernelMemory}`,
        `-Clink-arg=--max-memory=${kernelMemory}`,
      ].join('\x1f'),
    },
  });
  if (result.status !== 0) throw new Error(`Koota: the kernel build failed.\n${result.stderr}`);
  fs.mkdirSync(path.dirname(kernelPath), { recursive: true });
  fs.writeFileSync(path.join(path.dirname(kernelPath), '.gitignore'), '*\n');
  fs.copyFileSync(
    path.join(crate, 'target/wasm32-unknown-unknown/release/koota_kernel.wasm'),
    output
  );
  if (ecs) return output;
  // The TS side as plain JS, with its types removed and nothing else changed. A bench then runs
  // it as written, the way it runs Koota's own build, and not through a loader's transform.
  for (const name of ['index', 'sims']) {
    const source = fs.readFileSync(path.join(import.meta.dirname, `${name}.ts`), 'utf8');
    fs.writeFileSync(
      path.join(path.dirname(kernelPath), `${name}.js`),
      stripTypeScriptTypes(source, { mode: 'strip' })
    );
  }
  // The control engine goes through the build Koota's hot paths go through, which splices the
  // helpers marked inline into their callers. The tools are the ones the publish package has.
  const tsdown = path.resolve(import.meta.dirname, '../../../publish/node_modules/.bin/tsdown');
  const built = spawnSync(tsdown, ['--config', 'src/kernel/control-build.config.ts'], {
    cwd: path.resolve(import.meta.dirname, '../..'),
    encoding: 'utf8',
  });
  if (built.status !== 0) {
    throw new Error(`Koota: the control engine build failed.\n${built.stdout}${built.stderr}`);
  }
  return output;
}

// Run directly to build: node src/kernel/build.ts
if (import.meta.main) console.log(buildKernel(process.argv.includes('--ecs')));
