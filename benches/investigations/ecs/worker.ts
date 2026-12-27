import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { warmTraits } from '../../warm-traits';
import { warmWalks } from '../../warm-walks';

const [engine, name, ...numbers] = process.argv.slice(2);
const [kind, count, warm, samples, batch] = numbers.map(Number);

function rust() {
  const code = readFileSync(new URL('../../../packages/wasm/.kernel/ecs.wasm', import.meta.url));
  const { exports } = new WebAssembly.Instance(new WebAssembly.Module(code), {
    env: { own() {}, emit() {} },
  });
  const sim = exports as WebAssembly.Exports & {
    ecs_init: (kind: number, count: number) => void;
    ecs_frame: () => void;
    ecs_state: () => number;
    memory: { buffer: ArrayBuffer };
  };
  sim.ecs_init(kind, count);
  return {
    frame: sim.ecs_frame,
    checksum: () => Array.from(new Float64Array(sim.memory.buffer, sim.ecs_state(), 4)),
    storage: () => undefined,
    check: () => {},
  };
}

async function typescript() {
  const { createScenario } = await import(
    engine === 'optimized'
      ? join(process.cwd(), '.labs/ecs/optimized', `${name}.js`)
      : `./scenarios/${name}.ts`
  );
  if (name !== 'unit-lookup') warmWalks();
  warmTraits();
  return createScenario(engine === 'table' ? 'table' : undefined);
}

const { frame, checksum, check, storage } = engine === 'rust' ? rust() : await typescript();
for (let i = 0; i < warm; i++) frame();
const times = [];
for (let i = 0; i < samples; i++) {
  const start = performance.now();
  for (let j = 0; j < batch; j++) frame();
  times.push(((performance.now() - start) * 1000) / batch);
}
const placement = storage();
// Reading components can change the callbacks and queries V8 optimizes during warmup.
const measured = checksum();
frame();
const next = checksum();
// The crowd snapshot performs an extra walk, so run it after collecting the final totals.
check();
console.log(JSON.stringify([measured, next, times, placement]));
