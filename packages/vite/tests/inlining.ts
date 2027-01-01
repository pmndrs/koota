import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { build } from 'vite';
import { COUNT } from '../../../benches/size';
import { koota } from '../src/index.ts';

// Each query has its own compiled walk. All six calls compete for one system's inline budget.
const root = mkdtempSync(join(tmpdir(), 'koota-inlining-'));
try {
  await check(false);
  await check(true);
} finally {
  rmSync(root, { recursive: true, force: true });
}

async function check(reduce: boolean) {
  const input = join(root, 'movement.js');
  const groups = Array.from({ length: 6 }, (_, i) => `Disabled${i}`);
  writeFileSync(
    input,
    `
    import { system, trait, createWorld, R, Not } from 'koota'
    const Position = trait({ x: 0, y: 0 }).setStorage('table'), Velocity = trait({ x: 0.5, y: 0.25 })
    ${groups.map((name) => 'const ' + name + ' = trait()').join('\n')}
    const tick = system(function movementStep(world) {
      ${reduce ? 'let total = 0' : ''}
      ${groups
        .map(
          (name) => `
        world.query(Position, ${reduce ? 'Velocity' : 'R(Velocity)'}, Not(${name})).each((p, v) => {
          p.x += v.x
          p.y += v.y
          ${reduce ? 'total += v.x' : ''}
        })
      `
        )
        .join('\n')}
      ${reduce ? 'return total' : ''}
    })
    const world = createWorld()
    const player = world.spawn(Position, Velocity)
    for (let i = 1; i < ${COUNT}; i++) world.spawn(Position, Velocity)
    let result
    for (let i = 0; i < 12000; i++) result = tick(world)
    ${reduce ? `if (result !== ${COUNT * 3}) throw Error('Unexpected sum')` : ''}
    if (player.get(Position).x !== 36000) throw Error('Unexpected movement')
  `
  );

  const baseline = new Map<string | number, { bytes: number; callbacks: number }>();
  for (const optimize of [false, true]) {
    const result = await build({
      root,
      configFile: false,
      logLevel: 'error',
      // A walk that runs as a loop over columns calls no callback, so that is left off here.
      plugins: [koota({ optimize: optimize && { columns: false } })],
      resolve: {
        alias: {
          'koota/compiler': resolve(import.meta.dirname, '../../core/src/compiler.ts'),
          koota: resolve(import.meta.dirname, '../../core/src/index.ts'),
        },
      },
      build: {
        minify: false,
        lib: { entry: input, formats: ['es'], fileName: () => 'movement.mjs' },
      },
    });
    const bundle = [result].flat()[0];
    if (!('output' in bundle)) throw new Error('Expected a bundle');
    for (const budget of ['default', 300]) {
      const trace = execFileSync(
        process.execPath,
        [
          ...(budget === 'default' ? [] : ['--max-inlined-bytecode-size-cumulative=' + budget]),
          '--print-bytecode',
          '--print-bytecode-filter=movementStep',
          '--trace-turbo-inlining',
          join(root, 'dist', bundle.output[0].fileName),
        ],
        { encoding: 'utf8', maxBuffer: 16 * 1024 * 1024 }
      );
      const bytes = /Bytecode length: (\d+)/.exec(trace)?.[1];
      // V8 can compile a walk more than once. Count distinct inlined callback functions.
      const callbacks = new Set(
        [
          ...trace.matchAll(
            /Inlining .*?\{(0x\w+) <SharedFunctionInfo(?: __koota\d+)?>\} into .*<SharedFunctionInfo dense>/g
          ),
        ].map((match) => match[1])
      );
      if (!bytes) throw new Error('V8 did not report bytecode for movementStep');
      if (callbacks.size === 0) throw new Error('V8 did not report any inlined callbacks');
      const queryInlines =
        trace.match(
          /Inlining .*<SharedFunctionInfo query>\} into .*<SharedFunctionInfo movementStep>/g
        )?.length ?? 0;
      console.log({
        reduce,
        optimize,
        budget,
        systemBytes: Number(bytes),
        inlinedCallbacks: callbacks.size,
        queryInlines,
      });
      if (process.env.KOOTA_TRACE) console.log(trace);
      if (!optimize) baseline.set(budget, { bytes: Number(bytes), callbacks: callbacks.size });
      else {
        const before = baseline.get(budget)!;
        if (Number(bytes) > before.bytes || callbacks.size < before.callbacks)
          throw new Error('The optimized system grew or inlined fewer callbacks');
      }
    }
  }
}
