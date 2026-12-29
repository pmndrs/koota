/**
 * Runs one bench of a scenario file as Koota. The file is loaded as it is, with a stand-in for
 * Labs, so the frame timed here is the frame Labs times.
 */
import { registerHooks } from 'node:module';
import { pathToFileURL } from 'node:url';
import { resolve } from 'node:path';

const [file, group, name, ...counts] = process.argv.slice(2);
const [warm, samples, batch] = counts.map(Number);
const stub = new URL('./labs-stub.ts', import.meta.url).href;

registerHooks({
  resolve(specifier, context, nextResolve) {
    return nextResolve(specifier === '@pmndrs/labs' ? stub : specifier, context);
  },
});

const { entries } = await import(stub);
await import(pathToFileURL(resolve(file)).href);
const entry = entries.find((e: { group: string; name: string }) => {
  return e.group.startsWith(group) && e.name === name;
});
if (!entry) throw new Error(`No bench ${name} in a group that starts with ${group}`);

// Everything up to the yield is setup, as it is under Labs.
const { step, snapshot } = entry.run().next().value;
for (let i = 0; i < warm; i++) step();
const times = [];
for (let i = 0; i < samples; i++) {
  const start = performance.now();
  for (let j = 0; j < batch; j++) step();
  times.push(((performance.now() - start) * 1000) / batch);
}
// The snapshot checks the world against what the frames must have left.
console.log(JSON.stringify([snapshot?.() ?? null, times]));
