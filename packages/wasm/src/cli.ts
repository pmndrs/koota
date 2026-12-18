#!/usr/bin/env node
import { buildWorld } from './build/index.ts';

// Builds the world of the app in the current directory, for type checks and CI.
const result = await buildWorld(process.cwd());
const { traits, systems } = result.schema;
console.log(
  `koota-world: ${traits.length} traits, ${systems.length} systems, ${result.wasmBytes} bytes of Wasm in ${result.milliseconds.toFixed(0)} ms`
);
