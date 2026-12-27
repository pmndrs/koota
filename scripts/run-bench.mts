import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readdirSync, symlinkSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const repoDir = fileURLToPath(new URL('../', import.meta.url));
const benchDir = join(repoDir, 'benches/');
const args: string[] = [];
let asserts = 'off';
let size = 'app';
let controls = true;
let kernel: string | undefined;

for (let i = 2; i < process.argv.length; i++) {
  const arg = process.argv[i];
  if (arg === '--asserts' || arg.startsWith('--asserts=')) {
    const mode = arg === '--asserts' ? process.argv[++i] : arg.slice('--asserts='.length);
    if (mode !== 'on' && mode !== 'off') {
      console.error('Expected --asserts on or --asserts off.');
      process.exit(1);
    }
    asserts = mode;
  } else if (arg === '--size' || arg.startsWith('--size=')) {
    size = arg === '--size' ? process.argv[++i] : arg.slice('--size='.length);
    if (size !== 'app' && size !== 'large') {
      console.error('Expected --size app or --size large.');
      process.exit(1);
    }
  } else if (arg === '--no-controls') {
    controls = false;
  } else if (arg === '--kernel') {
    kernel = process.argv[++i];
    if (kernel !== 'rust' && kernel !== 'control') {
      console.error('Expected --kernel rust or --kernel control.');
      process.exit(1);
    }
  } else {
    args.push(arg);
  }
}

if (args.includes('--help') || args.includes('-h')) {
  console.log(`Usage: pnpm bench [--asserts on|off] [--size app|large] [--no-controls] [Labs arguments]

Assertions default to off. Benchmark runs compile Koota with the selected mode.

Worlds default to the size of the common app, 512 entities. A large run builds 16,384, and its
groups carry that count in their names, so results of the two sizes never compare.

  pnpm bench --size large '@query-walk'

Some scenarios carry controls, which run the same work another way, such as with a plain field in
place of a relation or with storage pinned. They are tagged @control.

  pnpm bench scenarios/ --no-controls    the scenarios alone, for regressions
  pnpm bench scenarios/ '@control'       the controls alone
  pnpm bench scenarios/crowd             a scenario beside its controls

  pnpm bench --asserts off '@accessor' -n accessors-off
  pnpm bench --asserts on '@accessor' -n accessors-on
  pnpm bench baseline accessors-off
  pnpm bench compare accessors-on

Compare two checkouts interleaved in one session, which cancels clock drift. Each side names a
checkout directory, such as a worktree, and is compiled on its own before the run.

  git worktree add ../koota-base canary
  pnpm bench --against ../koota-base '@entity' -n entity

Run the existing scenario frames with TypeScript systems over the Rust kernel. The reference
checkout still runs its own Koota build. Use file names to load only compatible scenarios.

  pnpm bench:kernel --against ../koota-base
  pnpm bench --kernel control unit-lookup tweens crowd particles --filter frame

Compare Koota TypeScript and all-Rust Koota with Bevy ECS and Flecs Rust.
Bevy and Flecs run twice, with SIMD disabled or enabled for both the core and systems.
Use --against to pick the checkout of the TypeScript engine and Vite plugin. All four scenarios run unless named.

  pnpm bench:ecs --against ../koota-base [unit-lookup tweens crowd particles] [--blocks 16]

For add-trait and sparse React comparisons, keep a baseline with the same bench definitions
before changing Koota. These commands run 12 fresh processes per side.

  git worktree add --detach ../koota-bench-base HEAD
  pnpm bench:add-trait --against ../koota-bench-base -n add-trait
  pnpm bench:react-1-in-16 --against ../koota-bench-base -n react-1-in-16

Labs arguments and result commands are forwarded unchanged.`);
  process.exit(0);
}

function run(args: string[], env = process.env) {
  const result = spawnSync('pnpm', args, { cwd: benchDir, stdio: 'inherit', env });
  if (result.error) throw result.error;
  if (result.status !== 0) process.exit(result.status ?? 1);
}

/**
 * Compile Koota into the build directory that the benchmark worker resolves in its own checkout.
 */
function compile(root: string) {
  const outDir = join(root, 'benches', '.labs', 'build', `asserts-${asserts}`);

  if (root !== repoDir) linkDependencies(root);

  const result = spawnSync(
    join(repoDir, 'packages', 'publish', 'node_modules', '.bin', 'tsdown'),
    [
      '--define.__KOOTA_ASSERTS__',
      asserts === 'on' ? 'true' : 'false',
      '--out-dir',
      outDir,
      '--format',
      'esm',
      '--no-dts',
    ],
    { cwd: join(root, 'packages', 'publish'), stdio: 'inherit' }
  );
  if (result.error) throw result.error;
  if (result.status !== 0) process.exit(result.status ?? 1);
}

/**
 * Another checkout borrows this tree's dependencies, as labs does for the bench run itself. The
 * package directories are linked entry by entry, because a workspace link such as @koota/core
 * must resolve inside the other checkout, not back into this one.
 */
function linkDependencies(root: string) {
  for (const dir of ['', 'benches']) {
    const target = join(repoDir, dir, 'node_modules');
    const link = join(root, dir, 'node_modules');
    if (existsSync(target) && !existsSync(link)) symlinkSync(target, link, 'dir');
  }
  for (const dir of ['packages/publish', 'packages/core', 'packages/react']) {
    const target = join(repoDir, dir, 'node_modules');
    const link = join(root, dir, 'node_modules');
    if (!existsSync(target) || existsSync(link)) continue;
    mkdirSync(link);
    for (const entry of readdirSync(target)) {
      if (entry !== '@koota') {
        symlinkSync(join(target, entry), join(link, entry), 'dir');
        continue;
      }
      mkdirSync(join(link, entry));
      for (const name of readdirSync(join(target, entry))) {
        symlinkSync(join('..', '..', '..', name), join(link, entry, name), 'dir');
      }
    }
  }
}

/**
 * A side named by --against or --candidate must be a checkout directory, which is compiled here
 * and handed to labs as an absolute path. A git revision would be checked out by labs after this
 * script runs, and its bench processes would then resolve koota to this tree's source instead.
 */
function compileSide(flag: string) {
  const i = args.indexOf(flag);
  if (i === -1) return;
  const spec = args[i + 1];
  const dir = spec === undefined ? undefined : resolve(process.cwd(), spec);
  if (dir === undefined || !existsSync(join(dir, 'packages', 'publish'))) {
    console.error(
      `${flag} needs a checkout directory of this repository. Create one with git worktree add ../koota-base <rev>.`
    );
    process.exit(1);
  }
  args[i + 1] = dir;
  console.log(`Koota benchmarks: compiling ${flag} ${dir}`);
  compile(dir);
  return dir;
}

if (args[0] === '--ecs') {
  args.shift();
  const root = compileSide('--against');
  if (root) args.splice(args.indexOf('--against'), 2);
  else compile(repoDir);
  run(['--filter', '@koota/wasm', 'kernel', '--ecs']);
  run(['exec', 'node', 'investigations/ecs/run.ts', ...args], {
    ...process.env,
    KOOTA_BENCH_KERNEL: undefined,
    KOOTA_BENCH_BUILD: join(root ?? repoDir, 'benches', '.labs', 'build', `asserts-${asserts}`),
    KOOTA_BENCH_SIZE: size,
  });
} else if (['baseline', 'compare', 'list', 'clear', 'delete', 'prune'].includes(args[0])) {
  run(['exec', 'labs', ...args]);
} else {
  console.log(`Koota benchmarks: asserts ${asserts} (compiled), size ${size}`);
  // A candidate directory stands in for the working tree, which then has nothing to compile.
  if (kernel) {
    if (args.includes('--candidate')) throw new Error('--kernel already selects the candidate.');
    console.log(`Koota benchmarks: ${kernel} kernel in the working tree`);
    run(['--filter', '@koota/wasm', 'kernel']);
  } else if (!args.includes('--candidate')) compile(repoDir);
  compileSide('--against');
  compileSide('--candidate');
  run(['exec', 'labs', ...args], {
    ...process.env,
    KOOTA_BENCH_BUILD: join('.labs', 'build', `asserts-${asserts}`),
    KOOTA_BENCH_KERNEL: kernel,
    KOOTA_BENCH_SIZE: size,
    KOOTA_BENCH_CONTROLS: controls ? 'on' : 'off',
  });
}
