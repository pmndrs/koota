import fs from 'node:fs';
import path from 'node:path';
import type { Plugin, ViteDevServer } from 'vite';
import {
  buildWorld,
  configFile,
  extendsSchema,
  loadConfig,
  resolveGenerated,
  resolveSources,
  type Schema,
  type WorldConfig,
} from './build/index.ts';

/**
 * Makes Rust files importable from TS. The plugin owns the Rust build: it compiles every Rust file
 * in the app into one module and resolves each import to a generated module. Rebuilt code swaps
 * into the running world through hot module replacement.
 */
export function kootaWorld(options: WorldConfig = {}): Plugin {
  let root = process.cwd();
  let config: WorldConfig = options;
  /** What the last good build declared. A build that only adds to it needs no reload. */
  let schema: Schema | undefined;
  /** The error of the last build when it failed. The page may still show it. */
  let failure: string | undefined;

  const show = (server: ViteDevServer) => {
    if (failure === undefined) return;
    server.hot.send({ type: 'error', err: { message: failure, stack: '', plugin: 'koota-world' } });
  };

  const report = (server: ViteDevServer, error: unknown) => {
    failure = (error as Error).message;
    server.config.logger.error(failure, { timestamp: true });
    show(server);
  };

  const rebuild = async (server: ViteDevServer) => {
    try {
      const result = await buildWorld(root, config);
      const recovered = failure !== undefined;
      failure = undefined;
      if (result.changed.length === 0) {
        // Undoing a broken edit rebuilds the same output, and an empty update takes the error down.
        if (recovered) server.hot.send({ type: 'update', updates: [] });
        return;
      }
      const size = (result.wasmBytes / 1024).toFixed(1);
      server.config.logger.info(
        `koota-world rebuilt in ${result.milliseconds.toFixed(0)} ms (${size} kB)`,
        { timestamp: true }
      );
      // New code swaps into the running world through the loader, and new traits and systems
      // come with it. A build that changed or removed one the page may use needs a fresh world.
      const additive = schema !== undefined && extendsSchema(schema, result.schema);
      schema = result.schema;
      const swappable = (file: string) =>
        path.basename(file) === 'module.js' || file.endsWith('.wasm');
      if (!additive && !result.changed.every(swappable)) {
        // The watcher has not reported the rewritten files yet, so drop their transforms now.
        for (const file of result.changed) {
          for (const module of server.moduleGraph.getModulesByFile(file) ?? []) {
            server.moduleGraph.invalidateModule(module);
          }
        }
        // One reload covers the build. The watcher is about to report each rewritten file, and
        // those reports must not reload the page again or swap code into a world on its way out.
        reloading = true;
        clearTimeout(settle);
        settle = setTimeout(() => (reloading = false), 1000);
        server.hot.send({ type: 'full-reload' });
      }
    } catch (error) {
      report(server, error);
    }
  };

  // One build at a time. Saves that land during a build fold into a single build after it.
  let timer: ReturnType<typeof setTimeout> | undefined;
  let building = false;
  let queued = false;
  const schedule = (server: ViteDevServer) => {
    clearTimeout(timer);
    timer = setTimeout(async () => {
      if (building) {
        queued = true;
        return;
      }
      building = true;
      await rebuild(server);
      building = false;
      if (queued) {
        queued = false;
        schedule(server);
      }
    }, 30);
  };

  /** A reload for the last build is on its way, so the server ignores that build's file events. */
  let reloading = false;
  let settle: ReturnType<typeof setTimeout> | undefined;

  /** A failed first build, kept until the dev server exists to show it. */
  let startupError: unknown;

  return {
    name: 'koota-world',
    enforce: 'pre',
    config() {
      // Cargo churns thousands of files that no module depends on.
      return { server: { watch: { ignored: ['**/.world/target/**', '**/.world/crate/**'] } } };
    },
    async configResolved(resolved) {
      root = resolved.root;
      config = { ...(await loadConfig(root)), ...options };
      try {
        schema = (await buildWorld(root, config)).schema;
      } catch (error) {
        // A dev server should still start with broken Rust, so the fix can hot reload.
        if (resolved.command !== 'serve') throw error;
        startupError = error;
      }
    },
    resolveId(source, importer) {
      if (!source.endsWith('.rs') || importer === undefined) return;
      const file = path.resolve(path.dirname(importer), source);
      if (!fs.existsSync(file)) this.error(`${file} does not exist.`);
      const generated = resolveGenerated(root, config, file);
      if (generated === undefined) {
        this.error(
          `${file} is outside the world's source directories. Add its folder to source in world.config.ts.`
        );
      }
      if (fs.existsSync(generated)) return generated;
      this.error(`${file} has not been built. Fix the Rust build error and save again.`);
    },
    hotUpdate({ file, modules, timestamp }) {
      if (!file.includes(`${path.sep}.world${path.sep}gen${path.sep}`)) return;
      // The loader imports the Wasm file, so adding the new one or deleting the old one would
      // update the loader again. Its own rewrite already carries the swap.
      if (file.endsWith('.wasm') || reloading) return [];
      if (path.basename(file) === 'module.js') {
        // The page imports the new loader itself. A regular hot update would stamp every module
        // that imports a Rust file, and a later update would then load the app's state twice.
        if (this.environment.name === 'client') {
          for (const module of modules) {
            this.environment.hot.send({
              type: 'custom',
              event: 'koota:swap',
              data: `${module.url}?t=${timestamp}`,
            });
          }
        }
        return [];
      }
      // The generated module of a Rust file gained a trait or a system. Nothing running needs
      // it yet, so the page is left alone. The stamp makes the next module that imports the
      // file load this version, and the runtime hands it the traits and systems that exist.
      for (const module of modules) module.lastHMRTimestamp = timestamp;
      return [];
    },
    configureServer(server) {
      if (startupError !== undefined) report(server, startupError);
      // A page that opens or reloads while the build is broken has not seen the error yet.
      server.hot.on('connection', () => show(server));
      // A save just before the server closes must not build into a server that is gone.
      server.httpServer?.once('close', () => {
        clearTimeout(timer);
        clearTimeout(settle);
      });
      // Generated files are part of the module graph, so rewriting them is all the update needs.
      const changed = (file: string) => {
        if (file === configFile(root)) {
          // Sources and build flags may have moved, which only a fresh plugin picks up.
          void server.restart();
        } else if (file.endsWith('.rs') && !file.includes(`${path.sep}.world${path.sep}`)) {
          schedule(server);
        }
      };
      // Sources of library packages sit outside the root the server watches.
      server.watcher.add(resolveSources(root, config).slice(1));
      server.watcher.on('change', changed);
      server.watcher.on('add', changed);
      server.watcher.on('unlink', changed);
    },
  };
}
