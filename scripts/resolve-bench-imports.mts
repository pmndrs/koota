import { existsSync } from 'node:fs';
import { registerHooks } from 'node:module';
import { extname, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

// Labs runs each side in its own benches directory. Only the candidate uses the kernel.
const kernel =
  process.env.KOOTA_BENCH_KERNEL && process.cwd() === resolve(import.meta.dirname, '../benches');

registerHooks({
  resolve(specifier, context, nextResolve) {
    if (kernel && specifier === 'koota') {
      return nextResolve(
        new URL('../benches/investigations/kernel.ts', import.meta.url).href,
        context
      );
    }
    const build = process.env.KOOTA_BENCH_BUILD;
    if (
      build &&
      (specifier === 'koota' || specifier === 'koota/isolated' || specifier === 'koota/react')
    ) {
      const entry = specifier === 'koota' ? 'index' : specifier.slice('koota/'.length);
      return nextResolve(pathToFileURL(resolve(build, `${entry}.js`)).href, context);
    }

    // Benchmarks in comparison checkouts can import TypeScript helpers without an extension.
    if (context.parentURL?.endsWith('.ts') && specifier.startsWith('.') && !extname(specifier)) {
      const file = new URL(`${specifier}.ts`, context.parentURL);
      if (existsSync(file)) return nextResolve(file.href, context);
    }
    return nextResolve(specifier, context);
  },
});
