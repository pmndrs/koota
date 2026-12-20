import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { chromium } from 'playwright-core';
import { createServer, normalizePath } from 'vite';
import { koota } from '../src/index.ts';

const root = mkdtempSync(join(tmpdir(), 'koota-vite-'));
const workspace = resolve(import.meta.dirname, '../../..');
const write = (file: string, code: string) => writeFileSync(join(root, file), code);
const browser = await chromium.launch({ channel: process.env.CHROME_CHANNEL ?? 'chrome' });
const server = await createServer({
  configFile: false,
  root,
  plugins: [koota()],
  server: { host: '127.0.0.1', port: 0, fs: { allow: [root, workspace] } },
});

try {
  mkdirSync(join(root, 'node_modules'));
  symlinkSync(join(workspace, 'packages/publish'), join(root, 'node_modules/koota'), 'dir');
  write('index.html', '<script type="module" src="/main.ts"></script>');
  const traits = (fields: string) => `
    import {trait as define, createAdded} from 'koota'
    type Point = { x: number }
    export const Position = define({ ${fields} }).setStorage('table')
    export const Active = define()
    export const Added = createAdded()
  `;
  const logic = (speed: number, activeOnly = false) => `
    import * as ecs from 'koota'
    import {Position, Active} from './traits'
    export const move = ecs.system((world: ecs.World, dt: number) => {
      world.query(Position).each(p => { p.x += dt * ${speed} })
      return ${speed}
    })
    export const bodies = ecs.createQuery(Position${activeOnly ? ', Active' : ''})
    export const selected = ecs.createQuery(...bodies.parameters)
    export const commands = ecs.createActions(world => {
      const view = world.query(bodies)
      return {
        spawn: () => world.spawn(Position({x:${speed}})),
        countBodies: () => view.length,
        readY: entity => view.get(entity).y
      }
    })
  `;
  const setup = (weight: number) => `
    import {createWorld} from 'koota'
    import {Position} from './traits'
    export const world = createWorld()
    const weight = ${weight}
    world.spawn()
    export const player = world.spawn(Position({x:10}))
    world.onAdd(Position, () => { window.added += weight })
  `;
  write('traits.ts', traits('x:0'));
  write('logic.ts', logic(1));
  write('world.ts', setup(1));
  write(
    'events.ts',
    `
    import {world as simulation} from './world'
    simulation.onEntitySpawn(() => window.spawned++)
  `
  );
  write(
    'main.ts',
    `
    import { Position, Added } from './traits'
    import { move, commands, selected } from './logic'
    import { world, player } from './world'
    import './events'
    const schedule = [move]
    const {spawn, countBodies, readY} = commands(world)
    window.added = 0
    window.spawned = 0
    window.game = {
      meta: Position.meta,
      names: [Position, Added, move, commands, world].map(value => value.meta.name),
      tick: () => schedule[0](world,1), read: () => player.get(Position),
      selected: () => world.query(selected).length,
      countBodies, readY: () => readY(player),
      spawn: () => spawn().get(Position).x, count: () => world.entities.length,
      entries: () => world.query(Added(Position)).length
    }
  `
  );
  await server.listen();
  const page = await browser.newPage();
  let loads = 0;
  page.on('framenavigated', (frame) => {
    if (frame === page.mainFrame()) loads++;
  });
  const errors: Error[] = [];
  page.on('pageerror', (error) => errors.push(error));
  page.on('console', (msg) => {
    if (process.env.DEBUG_HMR) console.log(msg.text());
  });
  page.setDefaultTimeout(6000);
  async function edit(file: string, code: string, message = `hot updated: /${file}`) {
    const done = page.waitForEvent('console', { predicate: (msg) => msg.text().includes(message) });
    write(file, code);
    await done;
  }
  await page.goto(server.resolvedUrls!.local[0]);
  await page.waitForFunction('window.game');
  assert.deepEqual(await page.evaluate('game.names'), [
    'Position',
    'Added',
    'move',
    'commands',
    'world',
  ]);
  assert.deepEqual(await page.evaluate('game.meta'), {
    name: 'Position',
    source: { file: normalizePath(realpathSync(join(root, 'traits.ts'))), line: 4, column: 28 },
  });
  assert.equal(await page.evaluate('game.entries()'), 1);
  assert.equal(await page.evaluate('game.tick()'), 1);
  write('logic.ts', logic(2));
  await page.waitForFunction('game.tick() === 2');
  assert.equal(await page.evaluate('game.spawn()'), 2);
  assert.equal(await page.evaluate('game.countBodies()'), 2);
  assert.equal(await page.evaluate('game.selected()'), 2);
  assert.equal(await page.evaluate('game.readY()'), undefined);
  assert.equal(await page.evaluate('added'), 1);
  const before = await page.evaluate('game.read().x');
  write('traits.ts', '\n\n' + traits('x:1, y:7'));
  await page.waitForFunction('game.read().y === 7');
  assert.equal(await page.evaluate('game.meta.source.line'), 6);
  assert.equal(await page.evaluate('game.readY()'), 7);
  assert.deepEqual(await page.evaluate('game.read()'), { x: before, y: 7 });
  assert.equal(await page.evaluate('game.entries()'), 1);
  assert.equal(await page.evaluate('added'), 1);
  const count = await page.evaluate('game.count()');
  await edit('world.ts', setup(40));
  assert.equal(await page.evaluate('game.count()'), count);
  assert.equal(await page.evaluate('game.spawn()'), 2);
  assert.equal(await page.evaluate('added'), 41);
  assert.equal(await page.evaluate('spawned'), 2);
  await edit('events.ts', 'export {}');
  await page.evaluate('game.spawn()');
  assert.equal(await page.evaluate('spawned'), 2);
  await edit('traits.ts', traits('x:"oops", y:7'), 'incompatible field');
  assert.equal(await page.evaluate('game.meta.source.line'), 6);
  assert.deepEqual(await page.evaluate('game.read()'), { x: before, y: 7 });
  await edit('traits.ts', traits('x:1, y:7, z:9'));
  assert.equal(await page.evaluate('game.read().z'), 9);
  assert.equal(await page.evaluate('game.meta.source.line'), 4);
  await edit('logic.ts', logic(8) + '\nthrow new Error("incomplete edit")', 'incomplete edit');
  assert.equal(await page.evaluate('game.tick()'), 2);
  write('logic.ts', logic(3, true));
  await page.waitForFunction('game.tick() === 3');
  assert.equal(await page.evaluate('game.spawn()'), 3);
  assert.equal(await page.evaluate('game.countBodies()'), 0);
  assert.equal(await page.evaluate('game.selected()'), 0);
  assert.deepEqual(errors, []);
  assert.equal(loads, 1);
  console.log(
    'Live schedule, actions, traits, tracking, subscriptions and recovery passed without a reload.'
  );
} finally {
  await browser.close();
  await server.close();
  rmSync(root, { force: true, recursive: true });
}
