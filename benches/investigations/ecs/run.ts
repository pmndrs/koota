import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { writeFileSync } from 'node:fs';
import { cpus } from 'node:os';
import { join } from 'node:path';
import { parseArgs } from 'node:util';
import { buildNative, buildOptimized } from './build.ts';

const { values, positionals } = parseArgs({
  options: { blocks: { type: 'string', default: '16' } },
  allowPositionals: true,
});
const blocks = Number(values.blocks);
assert(Number.isSafeInteger(blocks) && blocks > 0, '--blocks needs a positive integer');
const names = ['unit-lookup', 'tweens', 'crowd', 'particles'];
const selected = positionals.length ? positionals.map((name) => name.replace(/^@/, '')) : names;
for (const name of selected) assert(names.includes(name), `Unknown scenario ${name}`);
const allEngines = [
  'koota',
  'optimized',
  'table',
  'rust',
  'bevy',
  'bevy-simd',
  'flecs',
  'flecs-simd',
];
// The systems of the other two scenarios have nothing for the plugin to convert.
const optimized = ['unit-lookup', 'particles'];
const size = process.env.KOOTA_BENCH_SIZE;
const [count, warm, samples, batch] = size === 'large' ? [16384, 1061, 32, 32] : [512, 4133, 48, 256];
const root = process.env.KOOTA_BENCH_BUILD!;
const revision = execFileSync('git', ['-C', root, 'rev-parse', '--short', 'HEAD'], {
  encoding: 'utf8',
}).trim();
const cache = join(process.cwd(), '.labs', 'ecs');
const binary = buildNative(cache);
await buildOptimized(
  cache,
  join(root, '../../../..'),
  selected.filter((name) => optimized.includes(name))
);

function median(values: number[]) {
  const sorted = values.toSorted((a, b) => a - b);
  const half = sorted.length >> 1;
  return (sorted[half] + sorted[(sorted.length - 1) >> 1]) / 2;
}

function measure(engine: string, name: string) {
  const args = [names.indexOf(name), count, warm, samples, batch].map(String);
  const [id, variant] = engine.split('-');
  const native = id === 'bevy' || id === 'flecs';
  const executable = variant === 'simd' ? binary.simd : binary.scalar;
  const stdout = execFileSync(
    native ? executable : process.execPath,
    native
      ? [id, ...args]
      : [
          '--import',
          '../scripts/resolve-bench-imports.mts',
          'investigations/ecs/worker.ts',
          engine,
          name,
          ...args,
        ],
    {
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'inherit'],
    }
  );
  const [measured, next, times, storage]: [number[], number[], number[], string[]?] =
    JSON.parse(stdout);
  assert(measured.length === 4 && next.length === 4 && [...measured, ...next].every(Number.isFinite));
  assert(times.length === samples && times.every((time) => Number.isFinite(time) && time > 0));
  return { measured, next, times, storage };
}

console.log(`TypeScript ${revision}, ${size} size, ${blocks} blocks, µs/frame`);
console.log(
  'koota = TypeScript, optimized = TypeScript through the Vite plugin, table = TypeScript pinned to tables, rust = all Rust in Wasm, -simd = SIMD enabled in native cores and systems'
);
const results = [];
for (const name of selected) {
  const engines = allEngines.filter((id) => id !== 'optimized' || optimized.includes(name));
  const runs: Record<string, number[][]> = Object.fromEntries(engines.map((engine) => [engine, []]));
  let reference;
  const placement: string[][] = [];
  for (let block = 0; block < blocks; block++) {
    // Reverse each rotation to balance which member of a native pair runs first.
    const offset = Math.floor(block / 2);
    for (let i = 0; i < engines.length; i++) {
      const slot = block % 2 === 0 ? i : engines.length - 1 - i;
      const engine = engines[(offset + slot) % engines.length];
      const { measured, next, times, storage } = measure(engine, name);
      if (engine === 'koota' && storage) placement.push(storage);
      if (engine === 'table') assert(storage?.every((s) => s === 'table'));
      reference ??= { measured, next };
      assert.deepEqual(
        { measured, next },
        reference,
        `${name} ${engine} world state mismatch in block ${block + 1}`
      );
      runs[engine].push(times);
    }
  }
  const medians = Object.fromEntries(engines.map((engine) => [engine, runs[engine].map(median)]));
  const row = Object.fromEntries(
    engines.map((engine) => [engine, median(medians[engine]).toFixed(2)])
  );
  results.push({ name, reference, placement, runs, row });
  console.log(name, engines.map((engine) => `${engine} ${row[engine]}`).join('  '));
  // Compare within blocks so a slow block affects both members of a pair.
  for (const engine of ['bevy', 'flecs']) {
    const simd = medians[`${engine}-simd`];
    for (const baseline of [engine, 'koota', 'optimized']) {
      if (!medians[baseline]) continue;
      const changes = simd.map((time, i) => (time / medians[baseline][i] - 1) * 100);
      const delta = median(changes);
      const wins = changes.filter((change) => change < 0).length;
      const label =
        baseline === 'koota' ? 'Koota TS' : baseline === engine ? 'scalar' : 'optimized TS';
      console.log(
        `  ${engine} SIMD vs ${label}  ${delta > 0 ? '+' : ''}${delta.toFixed(1)}% frame time, faster in ${wins}/${blocks} blocks`
      );
    }
  }
}
const suffix = positionals.length ? '-' + selected.join('-') : '';
const output = join(cache, `results-${size}${suffix}.json`);
writeFileSync(
  output,
  JSON.stringify(
    {
      revision,
      simdCores: allEngines.filter((engine) => engine.endsWith('-simd')),
      simdSystems: allEngines.filter((engine) => engine.endsWith('-simd')),
      cpu: cpus()[0].model,
      node: process.version,
      count,
      warm,
      samples,
      batch,
      blocks,
      results,
    },
    null,
    2
  )
);
console.log(`Raw samples in ${output}`);
