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
import { join, resolve } from 'node:path';
import { build } from 'vite';
import { expect, it } from 'vitest';
import { koota } from '../src/index';

async function run(source: string, isolated: boolean) {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'koota-isolated-')));
  try {
    mkdirSync(join(root, 'node_modules'));
    symlinkSync(
      resolve(import.meta.dirname, '../../publish'),
      join(root, 'node_modules/koota'),
      'dir'
    );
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
    writeFileSync(join(root, 'main.ts'), source);
    await build({
      root,
      configFile: false,
      logLevel: 'silent',
      plugins: [koota({ isolated, optimize: true })],
      build: {
        minify: false,
        lib: { entry: join(root, 'main.ts'), formats: ['es'], fileName: () => 'main.mjs' },
      },
    });
    const file = join(root, 'dist/main.mjs');
    // An earlier shared world in the test runner can mask a missed entity call.
    return {
      result: JSON.parse(execFileSync(process.execPath, [file], { encoding: 'utf8' })),
      code: readFileSync(file, 'utf8'),
    };
  } finally {
    rmSync(root, { force: true, recursive: true });
  }
}

it('runs the same simulation with private ids in a compiled app and shared ids by default', async () => {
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
    console.log(JSON.stringify([a.entity === b.entity, Object.hasOwn(Number.prototype, 'get'), a.read(), b.read()]))
  `;
  for (const isolated of [true, false]) {
    const { result, code } = await run(source, isolated);
    expect(result).toEqual([
      isolated,
      !isolated,
      ...[4, 14].map((x) => [x, 'player', 1, true, true, true, 2, true, false]),
    ]);
    expect(code.includes('installEntityMethods')).toBe(!isolated);
    expect(code).toMatch(/p\.x \+= p\.x/);
    expect(code).toMatch(/\.each\(__koota_*\d+\)/);
  }
});

it.each([
  [
    'missing',
    'import type { Entity } from "koota"; export function read(e:Entity){ return e.isAlive() }',
  ],
  [
    'ambiguous',
    'import {createWorld} from "koota"; const a=createWorld(), b=createWorld(); a.spawn().destroy()',
  ],
])('rejects a %s world instead of falling back to shared ids', async (_, source) => {
  await expect(run(source, true)).rejects.toThrow(/one World in scope/);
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
  `,
    true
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
  for (const isolated of [true, false]) {
    const { result } = await run(source, isolated);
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
  `,
    true
  );
  expect(result).toEqual([true, null]);
});

it.each([
  ['an untyped', 'any', /Type the receiver/],
  ['a mixed', 'Entity | { isAlive(): boolean }', /Narrow the receiver/],
])('rejects %s receiver before it can call a method on a bare id', async (_, type, error) => {
  await expect(
    run(
      `
    import { createWorld, type Entity } from 'koota'
    const world = createWorld()
    function alive(e: ${type}) { return e.isAlive() }
    alive(world.spawn())
  `,
      true
    )
  ).rejects.toThrow(error);
});

it.each([
  'entity.destroy(); const world = game.world',
  'const world: World = (entity.destroy(), game.world)',
  'let world = game.world; entity.destroy()',
  'function run(e: Entity, ok = e.isAlive(), world = game.world) {}',
])('requires an initialized world binding (%s)', async (statement) => {
  await expect(
    run(
      `
    import { createWorld, type Entity, type World } from 'koota'
    function start() { const w = createWorld(); return { world: w, entity: w.spawn() } }
    const game = start()
    const entity = game.entity
    ${statement}
  `,
      true
    )
  ).rejects.toThrow(/Initialize the World/);
});

it.each([
  'entity["destroy"]()',
  'const { destroy } = entity',
  'const { get } = entity as Readonly<typeof entity>',
  'let get: unknown; ({ get } = entity)',
])('rejects indirect calls in isolated builds (%s)', async (expression) => {
  await expect(
    run(
      `
    import {createWorld} from 'koota'
    const world = createWorld()
    const entity = world.spawn()
    ${expression}
  `,
      true
    )
  ).rejects.toThrow(/Use a direct/);
});
