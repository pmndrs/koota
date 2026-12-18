import { registerHooks } from 'node:module';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { buildWorld, loadConfig, resolveGenerated } from './build/index.ts';

// Node entry: `node --import @koota/wasm/register main.ts` builds the world and resolves Rust imports.
const root = process.cwd();
const config = await loadConfig(root);
await buildWorld(root, config);

registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier.endsWith('.rs') && context.parentURL?.startsWith('file:')) {
      const file = path.resolve(path.dirname(fileURLToPath(context.parentURL)), specifier);
      const generated = resolveGenerated(root, config, file);
      if (generated === undefined) {
        throw new Error(`Koota: ${file} is outside the world's source directories.`);
      }
      return nextResolve(pathToFileURL(generated).href, context);
    }
    return nextResolve(specifier, context);
  },
});
