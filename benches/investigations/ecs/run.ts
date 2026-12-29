/**
 * Times the frame of every scenario in Koota, Bevy ECS and Flecs. `pnpm bench:ecs` builds Koota and
 * runs this.
 *
 * Every engine runs in a fresh process, one at a time, for the same number of frames. A block runs
 * each engine once. The order rotates between blocks and every second block reverses it.
 */
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { writeFileSync } from 'node:fs';
import { cpus } from 'node:os';
import { join } from 'node:path';
import { parseArgs } from 'node:util';
import { buildOptimized, buildPorts } from './build.ts';

type Row = {
  /** The scenario directory, which is also the name of its port. */
  scenario: string;
  label: string;
  /** How the title of the Koota group starts. */
  group: string;
  /** The benches of that group that do the frame's work, each timed as Koota. */
  koota: string[];
  /** The variant the port is asked for. */
  variant: string;
  /** The Koota snapshot returns the state, which must equal that of the ports. */
  sameState?: boolean;
  /** The frames after which the work of the frame repeats. A sample covers whole cycles. */
  cycle?: number;
};

const { values, positionals } = parseArgs({
  options: { blocks: { type: 'string', default: '5' } },
  allowPositionals: true,
});
const blocks = Number(values.blocks);
assert(Number.isSafeInteger(blocks) && blocks > 0, '--blocks needs a positive integer');
const size = process.env.KOOTA_BENCH_SIZE;
const large = size === 'large';
const n = large ? 16384 : 512;

const rows: Row[] = [
  row('movement', 'Movement', `movement ${n}, one kind`, 'one kind'),
  row('movement', 'Movement, 12 kinds', `movement ${n}, 12 kinds`, '12 kinds'),
  row('movement', 'Movement, 1 in 16 moves', `movement ${n}, 1 in 16 moves`, '1 in 16 moves'),
  row('unit-lookup', 'Unit lookup', `unit lookup ${n}, one kind`, 'one kind'),
  row('unit-lookup', 'Unit lookup, 12 kinds', `unit lookup ${n}, 12 kinds`, '12 kinds'),
  { ...row('n-body', 'N-body', 'N-body', 'bodies', ['each', 'tables']), sameState: true },
  {
    ...row('neighbors', 'Neighbors', 'Neighbor reads', 'particles', [
      'entity.get',
      'world.get',
      'view.get',
    ]),
    sameState: true,
  },
  row('particles', 'Particles', `particles ${n / 2} @`, 'plain'),
  row('particles', 'Particles, steady', `particles ${n / 2}, steady`, 'steady'),
  row('particles', 'Particles, heavy', `particles ${n / 2}, heavy`, 'heavy'),
  row('particles', 'Particles, one kind', `particles ${n / 2}, one kind`, 'one kind'),
  row('particles', 'Particles, 12 kinds', `particles ${n / 2}, 12 kinds`, '12 kinds'),
  row('agent-states', 'Agent states', `agent states ${n}, one kind`, 'one kind'),
  row('agent-states', 'Agent states, 12 kinds', `agent states ${n}, 12 kinds`, '12 kinds'),
  row('dungeon', 'Dungeon', `dungeon ${n} @`, 'plain'),
  row('dungeon', 'Dungeon, level flags', `dungeon ${n}, static level flags`, 'static level flags'),
  row('crowd', 'Crowd', `crowd ${n} @`, 'automatic'),
  row('tweens', 'Tweens', `tweens ${n} @`, 'automatic'),
  row('actor-parts', 'Actor parts', `actor parts ${n}, one kind, actor by relation`, 'one kind'),
  row(
    'actor-parts',
    'Actor parts, 12 kinds',
    `actor parts ${n}, 12 kinds, actor by relation`,
    '12 kinds'
  ),
  row('squads', 'Squads', `squads ${n}, one kind, squad by relation`, 'one kind'),
  row('squads', 'Squads, 12 kinds', `squads ${n}, 12 kinds, squad by relation`, '12 kinds'),
  row('ownership', 'Ownership', `ownership ${n}, one kind, owner by relation`, 'one kind'),
  row('ownership', 'Ownership, 12 kinds', `ownership ${n}, 12 kinds, owner by relation`, '12 kinds'),
  row('inventory', 'Inventory', `inventory ${n}, one kind, owner by relation`, 'one kind'),
  row('inventory', 'Inventory, 12 kinds', `inventory ${n}, 12 kinds, owner by relation`, '12 kinds'),
  row('flock', 'Flock, fixed', `flock ${n}, fixed, neighbors by relation`, 'fixed'),
  row('flock', 'Flock, settled', `flock ${n}, settled, neighbors by relation`, 'settled'),
  row('flock', 'Flock, scattered', `flock ${n}, scattered, neighbors by relation`, 'scattered'),
  {
    ...row('scene-graph-propagation', 'Scene graph, 1%', `scene graph propagation ${n} @`, '1%'),
    sameState: true,
    cycle: large ? 101 : 103,
  },
  {
    ...row(
      'scene-graph-propagation',
      'Scene graph, 10%',
      `scene graph propagation ${n}, 10% dirty`,
      '10% dirty'
    ),
    sameState: true,
    cycle: 11,
  },
  row('cold-ui', 'Cold UI, headless', `cold ui ${n}`, 'headless', ['headless']),
  row('cold-ui', 'Cold UI, reactive', `cold ui ${n}`, 'reactive', ['reactive']),
  row('card-table', 'Card table, headless', `card table ${n}`, 'headless', ['headless']),
  row('card-table', 'Card table, polled', `card table ${n}`, 'polled', ['polled']),
  row('card-table', 'Card table, reactive', `card table ${n}`, 'reactive', ['reactive']),
  row('skirmish', 'Skirmish', `skirmish ${n}`, 'frame'),
  row('sandbox', 'Sandbox', `sandbox ${n}`, 'frame'),
];

function row(scenario: string, label: string, group: string, variant: string, koota = ['frame']) {
  return { scenario, label, group, koota, variant };
}

const selected = rows.filter((r) => !positionals.length || positionals.includes(r.scenario));
assert(selected.length, `No scenario named ${positionals.join(', ')}`);
const names = [...new Set(selected.map((r) => r.scenario))];

const root = process.env.KOOTA_BENCH_BUILD!;
const revision = execFileSync('git', ['-C', root, 'rev-parse', '--short', 'HEAD'], {
  encoding: 'utf8',
}).trim();
const cache = join(process.cwd(), '.labs', 'ecs');
const ports = buildPorts(cache, names);
const optimized = await buildOptimized(cache, join(root, '../../../..'), names);

type Counts = { warm: number; samples: number; batch: number };

function measure(r: Row, engine: string, { warm, samples, batch }: Counts) {
  const [id, form] = engine.split(' ');
  const counts = [warm, samples, batch].map(String);
  const node = ['--disable-warning=ExperimentalWarning'];
  const port = [id, r.variant, String(n), ...counts];
  const [file, args] =
    id === 'koota' || id === 'plugin'
      ? [
          process.execPath,
          [
            ...node,
            '--allow-natives-syntax',
            '--expose-gc',
            '--import',
            '../scripts/resolve-bench-imports.mts',
            'investigations/ecs/worker.ts',
            id === 'plugin'
              ? join(optimized, `${r.scenario}.js`)
              : `scenarios/${r.scenario}/${r.scenario}.bench.ts`,
            r.group,
            form,
            ...counts,
          ],
        ]
      : form === 'wasm'
        ? [
            process.execPath,
            [...node, 'investigations/ecs/wasm.ts', join(ports.wasm, `${r.scenario}.wasm`), ...port],
          ]
        : [join(ports.native, r.scenario), port];
  const stdout = execFileSync(file, args, {
    encoding: 'utf8',
    env: { ...process.env, KOOTA_BENCH_CONTROLS: 'off' },
    stdio: ['ignore', 'pipe', 'inherit'],
  });
  const result: [...unknown[], number | number[] | null, number[]] = JSON.parse(stdout);
  const [state, times] = result.slice(-2) as [number | number[] | null, number[]];
  assert(times.length === samples && times.every((time) => Number.isFinite(time) && time > 0));
  return { state: [state].flat(), times };
}

function median(values: number[]) {
  const sorted = values.toSorted((a, b) => a - b);
  return (sorted[sorted.length >> 1] + sorted[(sorted.length - 1) >> 1]) / 2;
}

/** A sample lasts about two milliseconds of Koota's time and the warmup about 0.4 seconds. */
function countsFor(r: Row): Counts {
  const { times } = measure(r, `koota ${r.koota[0]}`, { warm: 64, samples: 4, batch: r.cycle ?? 4 });
  const frame = median(times);
  const batch = r.cycle
    ? Math.max(1, Math.round(2000 / frame / r.cycle)) * r.cycle
    : Math.min(1024, Math.max(1, 2 ** Math.round(Math.log2(2000 / frame))));
  const warm = Math.min(262_144, Math.max(64, Math.ceil(400_000 / frame / batch) * batch));
  return { warm, samples: 32, batch };
}

console.log(`Koota ${revision}, ${n} entities, ${blocks} blocks, µs per frame`);
const results = [];
for (const r of selected) {
  const counts = countsFor(r);
  const engines = [
    ...r.koota.flatMap((bench) => [`koota ${bench}`, `plugin ${bench}`]),
    'bevy native',
    'flecs native',
    'bevy wasm',
    'flecs wasm',
  ];
  const runs: Record<string, number[][]> = Object.fromEntries(engines.map((e) => [e, []]));
  let reference;
  for (let block = 0; block < blocks; block++) {
    for (let i = 0; i < engines.length; i++) {
      const slot = block % 2 === 0 ? i : engines.length - 1 - i;
      const engine = engines[((block >> 1) + slot) % engines.length];
      const { state, times } = measure(r, engine, counts);
      runs[engine].push(times);
      // The other Koota snapshots check the world themselves and return no state.
      if (!r.sameState && /^(koota|plugin)/.test(engine)) continue;
      reference ??= state;
      assert.deepEqual(state, reference, `${r.label}: ${engine} ends in another state`);
    }
  }
  const medians = Object.fromEntries(engines.map((e) => [e, median(runs[e].map(median))]));
  results.push({ ...r, counts, runs, medians });
  console.log(
    r.label.padEnd(24),
    engines.map((engine) => `${engine} ${medians[engine].toFixed(2)}`).join('   ')
  );
}

const output = join(cache, `scenarios-${size}${positionals.map((name) => `-${name}`).join('')}.json`);
writeFileSync(
  output,
  JSON.stringify({ revision, cpu: cpus()[0].model, node: process.version, n, blocks, results })
);
console.log(`Raw samples in ${output}`);
