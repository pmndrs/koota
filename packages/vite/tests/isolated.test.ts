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
      Mode.enter(entity, Running)
      const running = Mode.current(entity) === Running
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

it.each(['entity?.destroy()', 'entity["destroy"]()', 'const { destroy } = entity'])(
  'rejects indirect calls in isolated builds (%s)',
  async (expression) => {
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
  }
);
