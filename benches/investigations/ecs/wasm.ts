/** Runs a Bevy or Flecs port compiled to Wasm with the arguments the native one takes. */
import { readFileSync } from 'node:fs';
import { WASI } from 'node:wasi';

const [file, ...args] = process.argv.slice(2);
const wasi = new WASI({ version: 'preview1', args: [file, ...args] });
const instance = new WebAssembly.Instance(new WebAssembly.Module(readFileSync(file)), {
  ...(wasi.getImportObject() as WebAssembly.Imports),
  math: { sin: Math.sin, cos: Math.cos },
});
wasi.start(instance);
