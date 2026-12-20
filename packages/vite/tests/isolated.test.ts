import { execFileSync } from 'node:child_process';
import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { svelte } from '@sveltejs/vite-plugin-svelte';
import { build, type PluginOption } from 'vite';
import { expect, it, vi } from 'vitest';
import { koota } from '../src/index';

// Each test bundles an app several times and runs it in a new process.
vi.setConfig({ testTimeout: 30_000 });

async function run(source: string | Record<string, string>, plugins: PluginOption = koota()) {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'koota-isolated-')));
  try {
    mkdirSync(join(root, 'node_modules'));
    symlinkSync(
      resolve(import.meta.dirname, '../../publish'),
      join(root, 'node_modules/koota'),
      'dir'
    );
    for (const name of [
      'svelte',
      '@sveltejs/ts-content-mapper',
      'typescript',
      'react',
      'react-dom',
    ]) {
      mkdirSync(dirname(join(root, 'node_modules', name)), { recursive: true });
      symlinkSync(
        resolve(import.meta.dirname, '../node_modules', name),
        join(root, 'node_modules', name),
        'dir'
      );
    }
    const files = typeof source === 'string' ? { 'main.ts': source } : source;
    const entry = 'main.ts' in files ? 'main.ts' : 'main.js';
    if (entry === 'main.ts' && !('tsconfig.json' in files))
      writeFileSync(
        join(root, 'tsconfig.json'),
        JSON.stringify({
          compilerOptions: {
            target: 'esnext',
            module: 'esnext',
            moduleResolution: 'bundler',
            strict: true,
          },
        })
      );
    for (const [name, contents] of Object.entries(files)) {
      const file = join(root, name);
      mkdirSync(dirname(file), { recursive: true });
      writeFileSync(file, contents);
    }
    const warnings: string[] = [];
    await build({
      root,
      configFile: false,
      logLevel: 'silent',
      plugins: [plugins],
      build: {
        rolldownOptions: { onwarn: (warning) => void warnings.push(warning.message) },
        minify: false,
        lib: { entry: join(root, entry), formats: ['es'], fileName: () => 'main.mjs' },
      },
    });
    const file = join(root, 'dist/main.mjs');
    // An earlier shared world in the test runner can mask a missed entity call.
    return {
      warnings,
      result: JSON.parse(
        execFileSync(process.execPath, ['--import', resolve(import.meta.dirname, 'dom.mjs'), file], {
          encoding: 'utf8',
        })
      ),
      code: readFileSync(file, 'utf8'),
    };
  } finally {
    rmSync(root, { force: true, recursive: true });
  }
}

it('keeps two games independent with and without the compiler', async () => {
  const source = `
    import { createWorld, trait, machine, Self, system } from 'koota'
    const Position = trait({x: 0})
    const Idle = trait(), Running = trait()
    const Mode = machine({states: { Idle, Running }, initial: Idle})
    const double = system(world => {
      world.query(Position, Self).each((p, entity) => { p.x += entity.get(Position)!.x })
    })
    function play(value: number) {
      const game = createWorld()
      const entity = game.spawn(Position, Mode)
      let changes = 0
      entity.onChange(Position, () => { changes++ })
      entity.set(Position, { x: value })
      function isRunning(mode?: typeof Mode) { return mode?.current(entity) === Running }
      Mode.enter(entity, Running)
      const running = isRunning(Mode) && !isRunning()
      const names = new Map([[entity, 'player']])
      const ids = [entity]
      let i = 0
      return {entity, read() {
        double(game)
        const x = ids[i++].get(Position)!.x
        const id = entity.id(), generation = entity.generation()
        const alive = entity.isAlive()
        entity.destroy()
        return [x, names.get(entity), i, id >= 0, generation >= 0, running, changes, alive, entity.isAlive()]
      }}
    }
    const a = play(2), b = play(7)
    console.log(JSON.stringify({
      patched: Object.hasOwn(Number.prototype, 'get'),
      sameId: a.entity === b.entity,
      games: [a.read(), b.read()]
    }))
  `;
  const plain = await run(source, []);
  expect(plain.result.patched).toBe(true);
  expect(plain.result.games).toEqual(
    [4, 14].map((x) => [x, 'player', 1, true, true, true, 2, true, false])
  );
  for (const { plugins, isolated } of [
    { plugins: koota(), isolated: true },
    { plugins: koota({ isolated: false }), isolated: false },
  ]) {
    const { result, code } = await run(source, plugins);
    expect(result.games).toEqual(plain.result.games);
    expect(result.patched).toBe(!isolated);
    expect(code.includes('installEntityMethods')).toBe(!isolated);
    // Exercise a collision without requiring shared worlds to allocate distinct handles.
    if (isolated) expect(result.sameId).toBe(true);
  }
});

it('preserves deferred changes, relation targets, subscriptions and cleanup across worlds', async () => {
  const source = `
    import { createWorld, trait, relation, createActions } from 'koota'
    const Parent = relation()
    const Score = trait({ points: 0 }).setStorage('sparse')
    const round = createActions(world => ({
      play(points: number) {
        const parent = world.spawn()
        const child = world.defer(() => {
          const e = world.spawn(Parent(parent))
          e.upsert(Score, { points })
          return e
        })
        const events: string[] = []
        child.onRemove(Score, () => events.push('remove'))
        child.onAdd(Score, () => events.push('add'))
        child.onChange(Score, () => events.push('change'))
        child.set(Score, prev => ({ points: prev.points + 1 }))
        const out = { points: 0 }
        child.get(Score, out)
        child.remove(Score)
        child.add(Score(out))
        child.changed(Score)
        const related = child.targetFor(Parent) === parent && child.targetsFor(Parent)[0] === parent
        return () => {
          const result = [related, child.has(Score), child.get(Score)?.points, events.slice()]
          world.reset()
          return [...result, child.isAlive(), world.query(Score).length]
        }
      }
    }))
    const first = round(createWorld()).play(3)
    const second = round(createWorld()).play(8)
    console.log(JSON.stringify([first(), second()]))
  `;
  const plain = await run(source, []);
  expect(plain.result).toEqual(
    [4, 9].map((points) => [
      true,
      true,
      points,
      ['change', 'remove', 'add', 'change', 'change'],
      false,
      0,
    ])
  );
  expect((await run(source)).result).toEqual(plain.result);
});

it('finds the client project and Koota types through a re-export', async () => {
  const { result } = await run({
    'tsconfig.json': JSON.stringify({ files: [], references: [{ path: './tsconfig.app.json' }] }),
    'tsconfig.app.json': JSON.stringify({
      compilerOptions: { module: 'esnext', moduleResolution: 'bundler', strict: true },
      include: ['*.ts'],
    }),
    'game.ts': "export {createWorld} from 'koota'",
    'main.ts': `
      import {createWorld} from './game'
      const w = createWorld()
      const e = w.spawn()
      console.log(JSON.stringify([e.isAlive(), Object.hasOwn(Number.prototype, 'get')]))
    `,
  });
  expect(result).toEqual([true, false]);
});

it('keeps world methods portable across a package boundary', async () => {
  const app = {
    'node_modules/game-tools/package.json': JSON.stringify({
      name: 'game-tools',
      type: 'module',
      main: 'index.js',
    }),
    'node_modules/game-tools/index.js': `
      export {createWorld} from 'koota'
      export function heal(world, e, Health) {
        world.set(e, Health, { hp: world.get(e, Health).hp + 1 })
      }
    `,
    'node_modules/game-tools/index.d.ts': `
      import type {World, Entity, Trait} from 'koota'
      export {createWorld} from 'koota'
      export function heal(world: World, entity: Entity, health: Trait): void
    `,
    'main.ts': `
      import {trait} from 'koota'
      import {createWorld, heal} from 'game-tools'
      const Health = trait({hp: 1})
      const world = createWorld()
      const player = world.spawn(Health)
      heal(world, player, Health)
      console.log(JSON.stringify([player.get(Health)!.hp, Object.hasOwn(Number.prototype, 'get')]))
    `,
  };
  expect((await run(app, [])).result).toEqual([2, true]);
  expect((await run(app)).result).toEqual([2, false]);
});

it('compiles entity calls in the script and markup of a Svelte component', async () => {
  const mapped = (contentMappers: object[]) => ({
    'tsconfig.json': JSON.stringify({
      compilerOptions: { module: 'esnext', moduleResolution: 'bundler', strict: true },
      contentMappers,
      include: ['*.ts', '*.svelte'],
    }),
    'game.ts': `
      import { createWorld, trait, relation } from 'koota'
      export const Health = trait({ hp: 3 })
      export const Parent = relation()
      export const world = createWorld()
    `,
    'App.svelte': `
      <script lang="ts">
        import type { Entity } from 'koota'
        import { Health, Parent, world } from './game'
        let { player, pet }: { player: Entity; pet?: Entity } = $props()
        const start = player.get(Health)!.hp
        function hit() {
          const hp = player.get(Health)!.hp - 1
          player.set(Health, { hp })
          pet?.set(Health, { hp })
        }
      </script>
      <button onclick={hit}>hit</button>
      <p>{start} {player.has(Health)} {pet?.targetFor(Parent)?.get(Health)?.hp} {pet?.id() === player.id()}</p>
      {#each world.query(Health) as entity}<i>{entity.get(Health)!.hp}</i>{/each}
    `,
    'main.ts': `
      import { flushSync, mount } from 'svelte'
      import App from './App.svelte'
      import { Health, Parent, world } from './game'
      function play(pet: boolean) {
        const player = world.spawn(Health)
        const target = document.createElement('div')
        mount(App, { target, props: { player, pet: pet ? world.spawn(Health, Parent(player)) : undefined } })
        flushSync()
        target.querySelector('button')!.click()
        const result = [target.textContent, world.query(Health).map((e) => e.get(Health)!.hp)]
        world.reset()
        return result
      }
      console.log(JSON.stringify({
        patched: Object.hasOwn(Number.prototype, 'get'),
        games: [play(false), play(true)],
      }))
    `,
  });
  const app = mapped([{ package: '@sveltejs/ts-content-mapper' }]);
  const plain = await run(app, [svelte()]);
  expect(plain.result).toEqual({
    patched: true,
    games: [
      ['hit 3 true  false 3', [2]],
      ['hit 3 true 3 false 33', [2, 2]],
    ],
  });
  const isolated = await run(app, [svelte(), koota()]);
  expect(isolated.result).toEqual({ ...plain.result, patched: false });
  expect(isolated.warnings).toEqual([]);
  // A component TypeScript cannot read keeps its entity methods in shared worlds.
  const fallback = await run(mapped([]), [svelte(), koota()]);
  expect(fallback.result).toEqual(plain.result);
  expect(fallback.warnings).toEqual([
    expect.stringMatching(/App\.svelte has no types.*content mapper/),
  ]);
});

it('gives a callback the world it is called with when it declares no parameters', async () => {
  const source = `
    import { createActions, createWorld, system, trait, type Entity } from 'koota'
    const Health = trait({ hp: 3 })
    const combat = createActions(() => ({
      hit(entity: Entity) {
        entity.set(Health, { hp: entity.get(Health)!.hp - 1 })
      },
    }))
    function play(hp: number) {
      const game = createWorld()
      const player = game.spawn(Health({ hp }))
      const heal = system(() => player.set(Health, { hp: player.get(Health)!.hp + 10 }))
      return () => {
        combat(game).hit(player)
        heal(game)
        return player.get(Health)!.hp
      }
    }
    const games = [play(3), play(8)]
    console.log(JSON.stringify([games.map((turn) => turn()), Object.hasOwn(Number.prototype, 'get')]))
  `;
  expect((await run(source, [])).result).toEqual([[12, 17], true]);
  const { result, code } = await run(source);
  expect(result).toEqual([[12, 17], false]);
  expect(code).toMatch(/createActions\(\(__kootaWorld\) =>/);
});

it('flows the world of its callers into a local function', async () => {
  const source = `
    import { createWorld, system, trait, type Entity } from 'koota'
    const Health = trait({ hp: 3 })
    const heal = system((world, amount: number) => {
      world.query(Health).forEach((entity) => restore(entity, amount))
    })
    function restore(entity: Entity, amount = 1) {
      raise(entity, amount)
      if (entity.get(Health)!.hp < 10) restore(entity)
    }
    const raise = (entity: Entity, amount: number) =>
      entity.set(Health, { hp: entity.get(Health)!.hp + amount })
    const read = (entity: Entity) => [entity].map(entity => entity.get(Health)!.hp)[0]
    function play(hp: number) {
      const world = createWorld()
      const player = world.spawn(Health({ hp }))
      heal(world, 5)
      return read(player)
    }
    console.log(JSON.stringify([play(3), play(20), Object.hasOwn(Number.prototype, 'get')]))
  `;
  expect((await run(source, [])).result).toEqual([10, 25, true]);
  expect((await run(source)).result).toEqual([10, 25, false]);
  // A function that escapes as a value could be called without a world.
  const escaped = await run(
    source.replace('restore(entity, amount))', 'restore(entity, amount)); [].forEach(restore)')
  );
  expect(escaped.result).toEqual([10, 25, true]);
  expect(escaped.warnings).toEqual([expect.stringMatching(/one World in scope.*shared worlds/)]);
});

it('reads the world from context in components that have none in scope', async () => {
  const app = {
    'tsconfig.json': JSON.stringify({
      compilerOptions: {
        module: 'esnext',
        moduleResolution: 'bundler',
        strict: true,
        jsx: 'react-jsx',
      },
      contentMappers: [{ package: '@sveltejs/ts-content-mapper' }],
      include: ['*.ts', '*.tsx', '*.svelte'],
    }),
    'traits.ts': "import { trait } from 'koota'; export const Health = trait({ hp: 3 })",
    'Hp.svelte': `
      <script lang="ts">
        import type { Entity } from 'koota'
        import { Health } from './traits'
        let { entity }: { entity: Entity } = $props()
        const start = entity.get(Health)!.hp
      </script>
      <b>{start} {entity.has(Health)}</b>
    `,
    'Root.svelte': `
      <script lang="ts">
        import type { Entity, World } from 'koota'
        import { provideWorld } from 'koota/svelte'
        import Hp from './Hp.svelte'
        let { world, entity }: { world: World; entity: Entity } = $props()
        provideWorld(world)
      </script>
      <Hp {entity} />
    `,
    'hp.tsx': `
      import type { Entity } from 'koota'
      import { memo } from 'react'
      import { Health } from './traits'
      function useHp(entity: Entity) {
        return entity.get(Health)!.hp
      }
      export const Hp = memo(({ entity }: { entity: Entity }) => {
        const hp = useHp(entity)
        const alive = () => entity.isAlive()
        return <b>{hp} {String(alive())}</b>
      })
    `,
    'main.ts': `
      import { createWorld } from 'koota'
      import { WorldProvider } from 'koota/react'
      import { createElement } from 'react'
      import { renderToString } from 'react-dom/server'
      import { flushSync, mount } from 'svelte'
      import { Hp } from './hp'
      import Root from './Root.svelte'
      import { Health } from './traits'
      // Each world gives its first entity the same handle and a different value.
      const games = [3, 8].map((hp) => {
        const world = createWorld()
        return { world, entity: world.spawn(Health({ hp })) }
      })
      console.log(JSON.stringify({
        patched: Object.hasOwn(Number.prototype, 'get'),
        react: games.map(({ world, entity }) =>
          renderToString(createElement(WorldProvider, { world }, createElement(Hp, { entity })))
        ),
        svelte: games.map((props) => {
          const target = document.createElement('div')
          mount(Root, { target, props })
          flushSync()
          return target.textContent
        }),
      }))
      // React's server renderer holds a message port open.
      ;(globalThis as any).process.exit(0)
    `,
  };
  const plain = await run(app, [svelte()]);
  expect(plain.result).toEqual({
    patched: true,
    react: ['<b>3<!-- --> <!-- -->true</b>', '<b>8<!-- --> <!-- -->true</b>'],
    svelte: ['3 true', '8 true'],
  });
  const isolated = await run(app, [svelte(), koota()]);
  expect(isolated.result).toEqual({ ...plain.result, patched: false });
  expect(isolated.warnings).toEqual([]);
});

it('falls back to shared worlds with a warning when the client has JavaScript', async () => {
  const app = {
    'main.js': `
    import {createWorld} from 'koota'
    const world = createWorld()
    console.log(JSON.stringify([world.spawn().isAlive(), Object.hasOwn(Number.prototype, 'get')]))
  `,
  };
  expect((await run(app, [])).result).toEqual([true, true]);
  const explicit = await run(app, koota({ isolated: false }));
  expect(explicit.result).toEqual([true, true]);
  expect(explicit.warnings).toEqual([]);
  const fallback = await run(app);
  expect(fallback.result).toEqual([true, true]);
  expect(fallback.warnings).toEqual([expect.stringMatching(/main\.js has no types.*shared worlds/)]);

  // The helper never imports koota and loads after TypeScript that already did.
  const mixed = await run({
    'main.ts': `
      import {createWorld, trait} from 'koota'
      import {Health} from './traits'
      const world = createWorld()
      const player = world.spawn(Health)
      player.set(Health, { hp: 2 })
      const {read} = await import('./deep/read')
      console.log(JSON.stringify([read(player, Health), Object.hasOwn(Number.prototype, 'get')]))
    `,
    'traits.ts': "import {trait} from 'koota'; export const Health = trait({ hp: 1 })",
    'deep/read.ts': "export {read} from './helper.js'",
    'deep/helper.js': 'export const read = (entity, Health) => entity.get(Health).hp',
    'deep/helper.d.ts':
      "import type {Entity, Trait} from 'koota'; export function read(entity: Entity, health: Trait): number",
  });
  expect(mixed.result).toEqual([2, true]);
  expect(mixed.warnings).toEqual([expect.stringMatching(/helper\.js has no types/)]);
});

it.each([
  [
    'missing',
    'import type { Entity } from "koota"; export function read(e:Entity){ return e.isAlive() }; console.log(1)',
  ],
  [
    'ambiguous',
    'import {createWorld} from "koota"; const a=createWorld(), b=createWorld(); a.spawn().destroy(); console.log(1)',
  ],
])('falls back to shared worlds for a %s world', async (_, source) => {
  const { warnings, result } = await run(source);
  expect(result).toBe(1);
  expect(warnings).toEqual([expect.stringMatching(/main\.ts:1 .*one World in scope.*shared worlds/)]);
});

it('names the worlds it cannot choose between', async () => {
  const { warnings } = await run(`
    import { createWorld, system, trait } from 'koota'
    const Health = trait()
    const world = createWorld()
    export const cull = system((w) => w.query(Health).forEach((entity) => entity.destroy()))
    console.log(1)
  `);
  expect(warnings).toEqual([expect.stringMatching(/found world and w\./)]);
});

it('compiles a function declared before the world it uses', async () => {
  const { result } = await run(`
    import { createWorld, trait, type Entity } from 'koota'
    const Health = trait({ hp: 3 })
    function hit(entity: Entity) { entity.set(Health, { hp: entity.get(Health)!.hp - 1 }) }
    const world = createWorld()
    const player = world.spawn(Health)
    hit(player)
    console.log(JSON.stringify([player.get(Health)!.hp, Object.hasOwn(Number.prototype, 'get')]))
  `);
  expect(result).toEqual([2, false]);
});

it('recognizes mapped entity methods and leaves unrelated mapped methods alone', async () => {
  const { result } = await run(
    `
    import { createWorld, trait, type Entity } from 'koota'
    const world = createWorld()
    const Position = trait({ x: 7 })
    const entity = world.spawn(Position)
    function read(e: Readonly<Entity>) { return e.get(Position)?.x }
    function alive(e: Pick<Entity, 'isAlive'>) { return e.isAlive() }
    const other: Readonly<{ get(): number }> = { get: () => 42 }
    function narrow(e: Entity | { isAlive(): boolean }) {
      return typeof e === 'number' ? e.isAlive() : e.isAlive()
    }
    console.log(JSON.stringify([read(entity), alive(entity), other.get(), narrow(entity), narrow({isAlive: () => false})]))
  `
  );
  expect(result).toEqual([7, true, 42, true, false]);
});

it('short-circuits optional chains and evaluates each receiver and argument once', async () => {
  const source = `
    import { createWorld, relation, trait, type Entity } from 'koota'
    const world = createWorld()
    const Position = trait({ x: 7 })
    const Parent = relation()
    const parent = world.spawn(Position)
    const child = world.spawn(Position, Parent(parent))
    let reads = 0, writes = 0
    const next = (e?: Entity) => { reads++; return e }
    function play(e?: Entity) {
      const x = next(e)?.targetFor(Parent)?.get(Position)!.x
      const id = e?.targetFor(Parent)?.id()
      const generation = e?.generation()
      next(e)?.set(Position, { x: ++writes })
      return [x, id === parent.id(), generation === child.generation(), reads, writes]
    }
    console.log(JSON.stringify([play(), play(child), play(parent), parent.get(Position)!.x]))
  `;
  for (const plugins of [[], koota()]) {
    const { result } = await run(source, plugins);
    expect(result).toEqual([
      [null, false, false, 2, 0],
      [7, true, true, 4, 1],
      [null, false, true, 6, 2],
      2,
    ]);
  }
});

it('preserves unbraced control flow and deletion of an optional record property', async () => {
  const { result } = await run(
    `
    import { createWorld, trait, type Entity } from 'koota'
    const world = createWorld()
    const Data = trait(() => ({ name: 'player' } as { name?: string }))
    const entity = world.spawn(Data)
    function edit(e: Entity | undefined, remove: boolean) {
      if (remove) e?.destroy()
      else delete e?.get(Data)?.name
    }
    edit(entity, false)
    console.log(JSON.stringify([entity.isAlive(), entity.get(Data)?.name]))
  `
  );
  expect(result).toEqual([true, null]);
});

it.each([
  ['an untyped', 'any', /Type the receiver/],
  ['a mixed', 'Entity | { isAlive(): boolean }', /Narrow the receiver/],
])('falls back to shared worlds for %s receiver', async (_, type, error) => {
  const { warnings, result } = await run(`
    import { createWorld, type Entity } from 'koota'
    const world = createWorld()
    function alive(e: ${type}) { return e.isAlive() }
    console.log(alive(world.spawn()))
  `);
  expect(result).toBe(true);
  expect(warnings).toEqual([expect.stringMatching(error)]);
});

it.each([
  'entity.destroy(); const world = game.world',
  'const world: World = (entity.destroy(), game.world)',
  'let world = game.world; entity.destroy()',
  'function run(e: Entity, ok = e.isAlive(), world = game.world) {}',
])('requires an initialized world binding (%s)', async (statement) => {
  const { warnings } = await run(`
    import { createWorld, type Entity, type World } from 'koota'
    function start() { const w = createWorld(); return { world: w, entity: w.spawn() } }
    const game = start()
    const entity = game.entity
    ${statement}
    console.log(1)
  `);
  expect(warnings).toEqual([expect.stringMatching(/Initialize the World/)]);
});

it.each([
  'entity["destroy"]()',
  'const { destroy } = entity',
  'const { get } = entity as Readonly<typeof entity>',
  'let get: unknown; ({ get } = entity)',
])('falls back to shared worlds for indirect calls (%s)', async (expression) => {
  const { warnings } = await run(`
    import {createWorld} from 'koota'
    const world = createWorld()
    const entity = world.spawn()
    ${expression}
    console.log(1)
  `);
  expect(warnings).toEqual([expect.stringMatching(/Use a direct.*shared worlds/)]);
});

it('passes the world into exported helpers that every caller can supply', async () => {
  const files = {
    'tsconfig.json': JSON.stringify({
      compilerOptions: {
        target: 'esnext',
        module: 'esnext',
        moduleResolution: 'bundler',
        strict: true,
        jsx: 'react-jsx',
      },
    }),
    'traits.ts': `
      import { trait } from 'koota'
      export const Health = trait({ hp: 0 })
    `,
    'helpers.ts': `
      import type { Entity } from 'koota'
      import { Health } from './traits'
      export function damage(entity: Entity, amount = 1) {
        return () => entity.set(Health, { hp: entity.get(Health)!.hp - amount })
      }
      export const read = (entity: Entity) => entity.get(Health)!.hp
    `,
    'helpers.test.ts': `
      import { createWorld, type World } from 'koota'
      import { damage, read } from './helpers'
      import { Health } from './traits'
      let world: World
      world = createWorld()
      const mock = [damage, read]
      damage(world.spawn(Health))()
    `,
    'bar.tsx': `
      import type { Entity } from 'koota'
      import { read } from './helpers'
      export function Bar({ entity }: { entity: Entity }) { return <b>{read(entity)}</b> }
    `,
  };
  const source = `
    import { createElement } from 'react'
    import { renderToString } from 'react-dom/server'
    import { createActions, createWorld } from 'koota'
    import { WorldProvider } from 'koota/react'
    import { Bar } from './bar'
    import { damage, read } from './helpers'
    import { Health } from './traits'
    const actions = createActions((world) => ({
      hurt: () => world.query(Health).forEach((entity) => damage(entity, 2)()),
    }))
    function play(hp: number) {
      const world = createWorld()
      const player = world.spawn(Health({ hp }))
      actions(world).hurt()
      damage(player)()
      const html = renderToString(createElement(WorldProvider, { world }, createElement(Bar, { entity: player })))
      return [read(player), html]
    }
    console.log(JSON.stringify([play(10), play(20), Object.hasOwn(Number.prototype, 'get')]))
    ;(globalThis as any).process.exit(0)
  `;
  const { warnings, result, code } = await run({ ...files, 'main.ts': source });
  expect(warnings).toEqual([]);
  expect(result).toEqual([[7, '<b>7</b>'], [17, '<b>17</b>'], false]);
  expect(code).toMatch(/function damage\(__kootaWorld, entity/);
  // A caller that would need the world passed down to it is one level too deep.
  const deep = await run({
    ...files,
    'main.ts':
      source.replace('return [read(player), html]', 'return [peek(player), html]') +
      '\nfunction peek(entity: import("koota").Entity) { return read(entity) }',
  });
  expect(deep.result).toEqual([[7, '<b>7</b>'], [17, '<b>17</b>'], true]);
  expect(deep.warnings).toEqual([expect.stringMatching(/one World in scope.*shared worlds/)]);
});

it('keeps the world of whoever constructs a class on the instance', async () => {
  const files = {
    'traits.ts': `
      import { trait } from 'koota'
      export const Health = trait({ hp: 0 })
    `,
    'views.ts': `
      import type { Entity, World } from 'koota'
      import { Health } from './traits'
      export class Views {
        seen = new Map<Entity, number>()
        constructor(readonly label: string) {}
        subscribe(world: World) {
          world.query(Health).forEach(this.add)
          return world.onChange(Health, this.add)
        }
        private add = (entity: Entity) => void this.seen.set(entity, this.read(entity))
        read(entity: Entity) { return entity.get(Health)!.hp }
      }
      class Tally {
        total(entities: Iterable<Entity>) { let sum = 0; for (const e of entities) sum += e.get(Health)!.hp; return sum }
      }
      export function total(world: World) { return new Tally().total(world.query(Health)) }
    `,
  };
  const source = `
    import { createWorld } from 'koota'
    import { Health } from './traits'
    import { total, Views } from './views'
    function play(hp: number) {
      const world = createWorld()
      const player = world.spawn(Health({ hp }))
      const views = new Views('main')
      views.subscribe(world)
      player.set(Health, { hp: hp + 1 })
      return [views.seen.get(player), views.label, total(world)]
    }
    console.log(JSON.stringify([play(3), play(20), Object.hasOwn(Number.prototype, 'get')]))
  `;
  const expected = (shared: boolean) => [[4, 'main', 4], [21, 'main', 21], shared];
  const { warnings, result, code } = await run({ ...files, 'main.ts': source });
  expect(warnings).toEqual([]);
  expect(result).toEqual(expected(false));
  expect(code).toMatch(/new Views\(world, ['"]main['"]\)/);
  // A subclass or an instance made with no world at hand is out of reach.
  for (const edit of ['class More extends Views {}', 'export const early = new Views("early")']) {
    const other = await run({ ...files, 'main.ts': source + '\n' + edit });
    expect(other.result).toEqual(expected(true));
    expect(other.warnings).toEqual([expect.stringMatching(/(views|main)\.ts.*one World in scope/)]);
  }
});

it('keeps compiled modules in step after a fallback to shared worlds', async () => {
  const { warnings, result } = await run({
    'tsconfig.json': JSON.stringify({
      compilerOptions: {
        target: 'esnext',
        module: 'esnext',
        moduleResolution: 'bundler',
        strict: true,
        jsx: 'react-jsx',
      },
    }),
    'traits.ts': `
      import { trait } from 'koota'
      export const Health = trait({ hp: 0 })
    `,
    'helpers.tsx': `
      import type { Entity } from 'koota'
      import { Health } from './traits'
      export function restore(entity: Entity) { entity.set(Health, { hp: 100 }) }
      // Named like a hook and called like any other function.
      export function usePotion(entity: Entity) { entity.set(Health, { hp: entity.get(Health)!.hp + 1 }) }
      export class Views {
        last = 0
        watch(entity: Entity) { this.last = entity.get(Health)!.hp }
      }
    `,
    'legacy.js': `export const label = 'legacy'`,
    'main.ts': `
      import { createWorld } from 'koota'
      import { restore, usePotion, Views } from './helpers'
      import { label } from './legacy.js'
      import { Health } from './traits'
      import 'node:path'
      function play(hp: number) {
        const world = createWorld()
        const player = world.spawn(Health({ hp }))
        const views = new Views()
        restore(player)
        usePotion(player)
        // A method passed around without its instance cannot read a stored world.
        world.onChange(Health, views.watch.bind(views))
        usePotion(player)
        return [player.get(Health)!.hp, views.last, label]
      }
      console.log(JSON.stringify([play(3), play(20)]))
    `,
  });
  expect(result).toEqual([
    [102, 102, 'legacy'],
    [102, 102, 'legacy'],
  ]);
  expect(warnings).toEqual([expect.stringMatching(/legacy\.js has no types/)]);
});

it('builds an app whose only Koota imports are in components it cannot read', async () => {
  const { warnings, result } = await run(
    {
      'tsconfig.json': JSON.stringify({
        compilerOptions: { module: 'esnext', moduleResolution: 'bundler', strict: true },
        include: ['*.ts'],
      }),
      'App.svelte': `
        <script lang="ts">
          import { createWorld, trait } from 'koota'
          const Health = trait({ hp: 3 })
          const player = createWorld().spawn(Health)
        </script>
        <p>{player.get(Health)!.hp}</p>
      `,
      'main.ts': `
        import { flushSync, mount } from 'svelte'
        import App from './App.svelte'
        const target = document.createElement('div')
        mount(App, { target })
        flushSync()
        console.log(JSON.stringify(target.textContent))
      `,
    },
    [svelte(), koota()]
  );
  expect(result).toBe('3');
  expect(warnings).toEqual([expect.stringMatching(/App\.svelte has no types/)]);
});

it('leaves external imports to the bundler', async () => {
  const { result } = await run(
    `
      import { createWorld, trait } from 'koota'
      import { version } from 'react'
      const Health = trait({ hp: 3 })
      console.log(JSON.stringify([createWorld().spawn(Health).get(Health)!.hp, typeof version]))
    `,
    [
      koota(),
      { name: 'external', config: () => ({ build: { rolldownOptions: { external: ['react'] } } }) },
    ]
  );
  expect(result).toEqual([3, 'string']);
});

it('keeps the signature of a function it does not own every use of', async () => {
  const tsconfig = JSON.stringify({
    compilerOptions: {
      target: 'esnext',
      module: 'esnext',
      moduleResolution: 'bundler',
      strict: true,
      jsx: 'react-jsx',
    },
  });
  const files = (helpers: string, use: string) => ({
    'tsconfig.json': tsconfig,
    'traits.ts': `
      import { trait } from 'koota'
      export const Health = trait({ hp: 0 })
    `,
    'helpers.ts': `
      import type { Entity } from 'koota'
      import { Health } from './traits'
      ${helpers}
    `,
    'main.ts': `
      import { createWorld } from 'koota'
      import { Health } from './traits'
      async function play(hp: number) {
        const world = createWorld()
        const player = world.spawn(Health({ hp }))
        ${use}
        return player.get(Health)!.hp
      }
      console.log(JSON.stringify([await play(3), await play(20)]))
    `,
  });
  const restore = 'function restore(entity: Entity) { entity.set(Health, { hp: 100 }) }';
  for (const [helpers, use] of [
    // Returned in an object
    [
      `export function tools() { const heal = (entity: Entity) => entity.set(Health, { hp: 100 }); heal; return { heal } }`,
      `const { tools } = await import('./helpers'); tools().heal(player)`,
    ],
    // Listed in an export statement
    [`${restore}; export { restore }`, `;(await import('./helpers')).restore(player)`],
    // Reached through a namespace or a dynamic import
    [
      `export ${restore}; export const again = (entity: Entity) => restore(entity)`,
      `const { restore } = await import('./helpers'); restore(player)`,
    ],
  ]) {
    const { result, warnings } = await run(files(helpers, use));
    expect(result).toEqual([100, 100]);
    expect(warnings).toEqual([expect.stringMatching(/one World in scope.*shared worlds/)]);
  }
});

it('compiles components that return their markup directly and helpers used in one file', async () => {
  const { warnings, result } = await run({
    'tsconfig.json': JSON.stringify({
      compilerOptions: {
        target: 'esnext',
        module: 'esnext',
        moduleResolution: 'bundler',
        strict: true,
        jsx: 'react-jsx',
      },
    }),
    'bar.tsx': `
      import { trait, type Entity } from 'koota'
      export const Health = trait({ hp: 0 })
      export const Bar = ({ entity }: { entity: Entity }) => <b>{entity.get(Health)!.hp}</b>
    `,
    'main.ts': `
      import { createElement } from 'react'
      import { renderToString } from 'react-dom/server'
      import { createWorld, system, type Entity } from 'koota'
      import { WorldProvider } from 'koota/react'
      import { Bar, Health } from './bar'
      export function restore(entity: Entity) { entity.set(Health, { hp: 100 }) }
      const heal = system((world) => world.query(Health).forEach((entity) => restore(entity)))
      function play(hp: number) {
        const world = createWorld()
        const player = world.spawn(Health({ hp }))
        const before = renderToString(createElement(WorldProvider, { world }, createElement(Bar, { entity: player })))
        heal(world)
        return [before, player.get(Health)!.hp]
      }
      console.log(JSON.stringify([play(3), play(20), Object.hasOwn(Number.prototype, 'get')]))
      ;(globalThis as any).process.exit(0)
    `,
  });
  expect(warnings).toEqual([]);
  expect(result).toEqual([['<b>3</b>', 100], ['<b>20</b>', 100], false]);
});

it('falls back to shared worlds when the project cannot be compiled', async () => {
  const { warnings, result } = await run({
    'tsconfig.json': JSON.stringify({ include: ['other.ts'] }),
    'other.ts': 'export {}',
    'main.ts': `
      import { createWorld, trait } from 'koota'
      const Health = trait({ hp: 3 })
      console.log(JSON.stringify(createWorld().spawn(Health).get(Health)!.hp))
    `,
  });
  expect(result).toBe(3);
  expect(warnings).toEqual([
    expect.stringMatching(/main\.ts is not part of a tsconfig.*shared worlds/),
  ]);
});
