import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import react from '@vitejs/plugin-react';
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
  plugins: [react(), koota({ optimize: true })],
  server: {
    host: '127.0.0.1',
    port: 0,
    fs: { allow: [root, workspace] },
    // Consecutive saves in the test can fall inside the file watcher's change throttle.
    watch: { awaitWriteFinish: { stabilityThreshold: 60, pollInterval: 10 } },
  },
});

try {
  mkdirSync(join(root, 'node_modules'));
  symlinkSync(join(workspace, 'packages/publish'), join(root, 'node_modules/koota'), 'dir');
  for (const name of ['react', 'react-dom']) {
    symlinkSync(
      join(workspace, 'packages/vite/node_modules', name),
      join(root, 'node_modules', name),
      'dir'
    );
  }
  write(
    'index.html',
    '<link rel="icon" href="data:,"><div id="root"></div><script type="module" src="/main.tsx"></script>'
  );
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
    export const score = ecs.system(world => {
      let total = 0
      world.query(Position, ecs.Self).each((p, entity) => {
        const { x } = entity.get(Position)!
        total += x * ${speed}
      })
      return total
    })
    export const bodies = ecs.createQuery(Position${activeOnly ? ', Active' : ''})
    export const Follows = ecs.relation()
    export const followers = ecs.createQuery(Follows(bodies))
    const terms = bodies.parameters
    export const selected = ecs.createQuery(...terms)
    const asyncQuery = ecs.createQuery(await Promise.resolve(Position))
    export const advance = ecs.system((world, time) => time + ${speed})
    export const commands = ecs.createActions(world => {
      const view = world.query(bodies)
      return {
        spawn: () => world.spawn(Position({x:${speed}})),
        countBodies: () => view.length,
        readY: entity => view.get(entity).y
      }
    })
  `;
  const schedule = (steps: string, imports = '') => `
    import {system} from 'koota'
    import {advance} from './logic'
    ${imports}
    const steps = [${steps}]
    export const runSchedule = system((world, time: number) => {
      for (const step of steps) time = step(world, time)
      return time
    })
  `;
  const setup = (x: number) => `
    import {createWorld} from 'koota'
    import {Position} from './traits'
    import {offset} from './offset'
    import {origin} from './origin'
    window.starts = (window.starts ?? 0) + 1
    export const world = createWorld()
    world.spawn()
    export const player = world.spawn(Position({x:${x} + offset + origin}))
  `;
  const arena = (size: number) => `
    import {createWorld} from 'koota'
    import {Position} from './traits'
    export function createArena() {
      const world = createWorld()
      world.spawn(Position({x:${size}}))
      return world
    }
  `;
  const events = (weight: number) => `
    import {world as simulation} from './world'
    import {Position} from './traits'
    simulation.onAdd(Position, () => { window.added += ${weight} })
    simulation.onEntitySpawn(() => window.spawned++)
  `;
  const hud = (label: string) => `
    import {useState} from 'react'
    import {system} from 'koota'
    import {useActions, useQuery, useTrait} from 'koota/react'
    import {commands} from './logic'
    import {Position} from './traits'
    import {world, player} from './world'
    const label = system(() => '${label}')
    export function Hud() {
      const [clicks, setClicks] = useState(0)
      const {spawn} = useActions(commands)
      const players = useQuery(Position)
      const point = useTrait(player, Position)
      return <button onClick={() => { setClicks(n => n + 1); spawn() }}>
        {[label(world), clicks, players.length, point?.y ?? '-'].join('/')}
      </button>
    }
  `;
  write('hud.tsx', hud('Score'));
  write('traits.ts', traits('x:0'));
  write('logic.ts', logic(1));
  write('schedule.ts', schedule('advance'));
  write('offset.ts', 'export const offset = 0');
  write('origin.ts', "import {offset} from './offset'; export const origin = offset");
  write('world.ts', setup(10));
  write('arena.ts', arena(1));
  write(
    'arena-host.ts',
    `
    import {createArena} from './arena'
    import {Position} from './traits'
    window.arenaSize = () => {
      const world = createArena()
      const size = world.queryFirst(Position).get(Position).x
      world.destroy()
      return size
    }
    import.meta.hot.accept()
  `
  );
  write('events.ts', events(1));
  const workerLogic = (speed: number, x = '0') => `
    import {system, trait} from 'koota'
    export const Position = trait({x:${x}})
    export const step = system(world => world.get(Position).x + ${speed})
  `;
  write('worker-logic.ts', workerLogic(1));
  const workerWorld = `
    import {createWorld as createKootaWorld} from 'koota'
    import {Position} from './worker-logic'
    export function createWorld() {
      const world = createKootaWorld()
      world.add(Position({x:10}))
      return world
    }
  `;
  write('worker-world.ts', workerWorld);
  write(
    'worker.ts',
    `
    import {createWorld} from './worker-world'
    import {step} from './worker-logic'
    const world = createWorld()
    globalThis.addEventListener('koota:beforeReload', event => {
      event.preventDefault()
      postMessage({ request: event.detail, saved: step(world) })
    }, { once: true })
    import.meta.hot.on('vite:beforeFullReload', () => postMessage({ reload: true }))
    const report = () => postMessage({ value: step(world) })
    import.meta.hot.on('vite:afterUpdate', report)
    report()
  `
  );
  write(
    'main.tsx',
    `
    import { Position, Added } from './traits'
    import { StrictMode } from 'react'
    import { createRoot } from 'react-dom/client'
    import { WorldProvider } from 'koota/react'
    import { Hud } from './hud'
    import { move, score, commands, selected, Follows, bodies, followers } from './logic'
    import { runSchedule } from './schedule'
    import { world, player } from './world'
    import './events'
    import './arena-host'
    window.updates = []
    window.addEventListener('koota:afterUpdate', ({detail}) => {
      window.updates.push(detail.definitions.map(value => value.meta.name))
      window.sawMove = detail.definitions.includes(move)
    })
    createRoot(document.getElementById('root')).render(
      <StrictMode><WorldProvider world={world}><Hud /></WorldProvider></StrictMode>
    )
    window.startWorker = () => {
      window.workerState = {}
      const worker = new Worker(new URL('./worker.ts', import.meta.url), { type: 'module' })
      worker.onmessage = ({data}) => Object.assign(window.workerState, data)
    }
    import.meta.hot.on('vite:beforeFullReload', () => {
      sessionStorage.setItem('savedTime', String(window.time))
    })
    window.time = 0
    window.scheduleFrames = []
    let captureFrame = false
    import.meta.hot.on('vite:afterUpdate', ({updates}) => {
      if (updates.some(update => update.path === '/schedule.ts')) captureFrame = true
    })
    function frame() {
      const next = runSchedule(world, window.time)
      window.step = next - window.time
      window.time = next
      if (captureFrame) {
        const others = world.query(Position).toArray().filter(entity => entity !== player)
        window.scheduleFrames.push({
          time: next,
          others: others.map(entity => ({entity, x: entity.get(Position).x}))
        })
        captureFrame = false
      }
      requestAnimationFrame(frame)
    }
    requestAnimationFrame(frame)
    const {spawn, countBodies, readY} = commands(world)
    world.spawn(Follows(player))
    window.added = 0
    window.spawned = 0
    window.game = {
      meta: Position.meta,
      names: [Position, Added, move, commands, world].map(value => value.meta.name),
      tick: () => move(world, 1), read: () => player.get(Position),
      score: () => score(world),
      selected: () => world.query(selected).length,
      followers: () => [world.query(followers).length, world.query(Follows(bodies)).length],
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
  const restarts: string[] = [];
  page.on('pageerror', (error) => errors.push(error));
  page.on('console', (msg) => {
    if (msg.type() === 'warning' && msg.text().startsWith('[koota]')) restarts.push(msg.text());
    if (process.env.DEBUG_HMR) console.log(msg.text());
  });
  page.setDefaultTimeout(15000);
  async function edit(file: string, code: string, message = `hot updated: /${file}`) {
    const done = page.waitForEvent('console', { predicate: (msg) => msg.text().includes(message) });
    write(file, code);
    await done;
  }
  await page.goto(server.resolvedUrls!.local[0]);
  const button = page.getByRole('button');
  await page.waitForFunction('window.step === 1');
  await page.getByText('Score/0/1/-').waitFor();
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
  assert.equal(await page.evaluate('game.score()'), 11);
  write('logic.ts', logic(2));
  await page.waitForFunction('window.step === 2 && game.tick() === 2');
  assert.equal(await page.evaluate('game.read().x'), 13);
  assert.equal(await page.evaluate('game.score()'), 26);
  // The app hears which of the declarations it holds were replaced.
  await page.waitForFunction('window.updates.length > 0');
  assert.deepEqual(await page.evaluate('window.updates.splice(0)'), [
    ['move', 'score', 'advance', 'commands'],
  ]);
  assert.equal(await page.evaluate('window.sawMove'), true);
  await edit('schedule.ts', schedule('advance, advance'));
  await page.waitForFunction('window.step === 4');
  await page.waitForFunction('window.updates.length > 0');
  assert.deepEqual(await page.evaluate('window.updates.splice(0)'), [['runSchedule']]);
  assert.equal(await page.evaluate('window.sawMove'), false);
  await edit('schedule.ts', schedule('advance'));
  await page.waitForFunction('window.step === 2');
  assert.equal(await page.evaluate('game.spawn()'), 2);
  assert.equal(await page.evaluate('game.countBodies()'), 2);
  assert.equal(await page.evaluate('game.selected()'), 2);
  assert.deepEqual(await page.evaluate('game.followers()'), [1, 1]);
  assert.equal(await page.evaluate('game.readY()'), undefined);
  assert.equal(await page.evaluate('added'), 1);
  const before = await page.evaluate('game.read().x');
  write('traits.ts', '\n\n' + traits('x:1, y:7'));
  await page.waitForFunction('game.read().y === 7');
  assert.equal(await page.evaluate('game.meta.source.line'), 6);
  assert.equal(await page.evaluate('game.readY()'), 7);
  assert.equal(await page.evaluate('game.score()'), 30);
  await page.getByText('Score/0/2/7').waitFor();
  assert.deepEqual(await page.evaluate('game.read()'), { x: before, y: 7 });
  assert.equal(await page.evaluate('game.entries()'), 1);
  assert.equal(await page.evaluate('added'), 1);
  const count = await page.evaluate('game.count()');
  await edit('events.ts', events(40));
  assert.equal(await page.evaluate('window.starts'), 1);
  assert.equal(await page.evaluate('game.count()'), count);
  assert.equal(await page.evaluate('game.spawn()'), 2);
  assert.equal(await page.evaluate('added'), 41);
  assert.equal(await page.evaluate('spawned'), 2);
  await edit('events.ts', 'export {}');
  await page.evaluate('game.spawn()');
  assert.equal(await page.evaluate('spawned'), 2);
  await edit('traits.ts', traits('x:0') + '\nthrow new Error("broken module")', 'broken module');
  assert.equal(await page.evaluate('game.meta.source.line'), 6);
  assert.deepEqual(await page.evaluate('game.read()'), { x: before, y: 7 });
  await edit('traits.ts', traits('x:1, y:7, z:9'));
  assert.equal(await page.evaluate('game.read().z'), 9);
  assert.equal(await page.evaluate('game.meta.source.line'), 4);
  await button.click();
  await page.getByText('Score/1/5/7').waitFor();
  await edit('hud.tsx', hud('Players'));
  await page.getByText('Players/1/5/7').waitFor();
  const elapsed = await page.evaluate<number>('window.time');
  await edit(
    'logic.ts',
    logic(8, true).replace('const view', 'throw new Error("incomplete edit"); const view'),
    'incomplete edit'
  );
  assert.equal(await page.evaluate('game.tick()'), 2);
  assert.deepEqual(await page.evaluate('game.followers()'), [1, 1]);
  write('logic.ts', logic(3, true));
  await page.waitForFunction('window.step === 3 && game.tick() === 3');
  assert.ok((await page.evaluate<number>('window.time')) > elapsed);
  await page.getByText('Players/1/5/7').waitFor();
  assert.equal(await page.evaluate('game.spawn()'), 3);
  assert.equal(await page.evaluate('game.countBodies()'), 0);
  assert.equal(await page.evaluate('game.selected()'), 0);
  assert.deepEqual(await page.evaluate('game.followers()'), [0, 0]);
  // A function that creates a world is replaced like any other and used on its next call.
  assert.equal(await page.evaluate('arenaSize()'), 1);
  await edit('arena.ts', arena(2), 'hot updated: /arena-host.ts');
  assert.equal(await page.evaluate('arenaSize()'), 2);
  assert.equal(await page.evaluate('window.starts'), 1);
  assert.deepEqual(errors, []);
  assert.equal(loads, 1);
  assert.deepEqual(restarts, []);
  console.log(
    'Koota and React Fast Refresh preserved the running game through compatible edits and errors.'
  );

  async function interceptRestart(file: string, code: string) {
    await page.evaluate(`
      window.request = undefined
      window.addEventListener('koota:beforeReload', event => {
        event.preventDefault()
        window.request = event.detail
        window.snapshot = game.read()
      }, { once: true })
    `);
    write(file, code);
    await page.waitForFunction('window.request');
    const request = await page.evaluate<{ url: string; reason: string }>('window.request');
    assert.equal(new URL(request.url).pathname, '/' + file);
    return request.reason;
  }

  const removed = await interceptRestart('logic.ts', logic(4).replace('spawn: ()', 'create: ()'));
  assert.match(removed, /"spawn" was removed or renamed/);
  assert.equal(await page.evaluate('game.spawn()'), 3);
  assert.equal(await page.evaluate('game.tick()'), 3);
  await edit('logic.ts', logic(3, true));

  // A host can keep the current game available while it takes a snapshot or replaces a frame.
  const snapshot = await page.evaluate('game.read()');
  const incompatible = await interceptRestart('traits.ts', traits('x:1, y:"host"'));
  assert.match(incompatible, /incompatible field "y"/);
  assert.deepEqual(await page.evaluate('window.snapshot'), snapshot);
  assert.deepEqual(await page.evaluate('game.read()'), snapshot);
  assert.equal(await page.evaluate("sessionStorage.getItem('savedTime')"), null);
  assert.deepEqual(restarts, []);
  assert.equal(loads, 1);

  const restarted = page.waitForEvent('load');
  write('traits.ts', traits('x:1, y:"reset"'));
  await restarted;
  await page.getByText('Players/0/1/reset').waitFor();
  assert.equal(loads, 2);
  assert.ok(await page.evaluate("Number(sessionStorage.getItem('savedTime')) > 0"));
  assert.equal(restarts.length, 1);
  assert.match(restarts[0], /incompatible field "y"/);
  assert.match(await interceptRestart('world.ts', setup(20)), /World initialization/);
  assert.equal(await page.evaluate('window.starts'), 1);
  assert.equal(await page.evaluate('game.read().x'), 10);
  assert.equal(loads, 2);

  const initialized = page.waitForEvent('load');
  write('world.ts', setup(30));
  await initialized;
  await page.waitForFunction('window.game?.read().x === 30');
  assert.equal(await page.evaluate('window.starts'), 1);
  assert.equal(restarts.length, 2);
  assert.match(restarts[1], /World initialization/);
  assert.equal(loads, 3);
  // One edit can reach the world module through two of its imports.
  await page.evaluate(`
    window.requests = []
    window.collect = event => {
      event.preventDefault()
      window.requests.push(event.detail)
    }
    window.addEventListener('koota:beforeReload', window.collect)
  `);
  await edit('offset.ts', 'export const offset = 5', 'hot updated: /offset.ts via /world.ts');
  await page.waitForFunction('window.requests.length > 0');
  const requests =
    await page.evaluate<{ url: string; reason: string; dependencies: string[] }[]>('window.requests');
  assert.equal(requests.length, 1);
  assert.equal(new URL(requests[0].url).pathname, '/world.ts');
  assert.deepEqual(requests[0].dependencies.toSorted(), ['./offset', './origin']);
  assert.match(requests[0].reason, /World initialization depends on/);
  await page.evaluate("window.removeEventListener('koota:beforeReload', window.collect)");
  assert.equal(await page.evaluate('game.read().x'), 30);
  assert.equal(loads, 3);
  console.log('Startup edits only ran in a fresh game.');

  await edit('logic.ts', logic(4));
  await page.waitForFunction('window.step === 4');
  assert.equal(loads, 3);
  assert.deepEqual(errors, []);
  console.log('An incompatible edit restarted once and the next hot update worked.');

  mkdirSync(join(root, 'comets'));
  write('comets/traits.ts', "import {trait} from 'koota'; export const Comet = trait()");
  write(
    'comets/actions.ts',
    `
    import {createActions} from 'koota'
    import {Position} from '../traits'
    import {Comet} from './traits'
    export const comets = createActions(world => ({
      launch: () => world.spawn(Comet, Position)
    }))
  `
  );
  write(
    'comets/systems.ts',
    `
    import {system} from 'koota'
    import {Position} from '../traits'
    import {comets} from './actions'
    import {Comet} from './traits'
    export const fly = system((world, time) => {
      const comet = world.queryFirst(Comet) ?? comets(world).launch()
      comet.set(Position, {x: time})
      return time
    })
  `
  );
  const withComets = "import {fly} from './comets/systems'";
  await edit('schedule.ts', schedule('advance, fly', withComets));
  await page.waitForFunction('scheduleFrames.length === 1');
  await page.getByText('Players/0/2/reset').waitFor();
  await edit('schedule.ts', schedule('fly, advance', withComets));
  await page.waitForFunction('scheduleFrames.length === 2');
  const [afterAdvance, beforeAdvance] =
    await page.evaluate<{ time: number; others: { entity: number; x: number }[] }[]>(
      'scheduleFrames'
    );
  assert.equal(afterAdvance.others.length, 1);
  const [comet] = afterAdvance.others;
  assert.equal(comet.x, afterAdvance.time);
  assert.deepEqual(beforeAdvance.others, [{ entity: comet.entity, x: beforeAdvance.time - 4 }]);
  assert.ok(beforeAdvance.time > afterAdvance.time);
  assert.equal(await page.evaluate('game.read().x'), 30);
  assert.equal(loads, 3);
  assert.deepEqual(errors, []);
  console.log('A new domain spawned once and the first frame used each new system order.');

  await page.evaluate('startWorker()');
  await page.waitForFunction('workerState.value === 11');
  write('worker-logic.ts', workerLogic(2));
  await page.waitForFunction('workerState.value === 12');
  await edit('worker-logic.ts', workerLogic(3, '"host"'));
  await page.waitForFunction('workerState.request');
  assert.match(await page.evaluate<string>('workerState.request.url'), /worker-logic\.ts/);
  assert.match(await page.evaluate<string>('workerState.request.reason'), /incompatible field "x"/);
  assert.equal(await page.evaluate('workerState.saved'), 12);
  assert.equal(await page.evaluate('workerState.reload'), undefined);
  assert.equal(restarts.length, 2);

  // Without a host, Vite notifies the worker and leaves its owner alone.
  write('worker-logic.ts', workerLogic(4, '"alone"'));
  await page.waitForFunction('workerState.reload');
  assert.match(restarts[2], /Restart the worker/);
  assert.match(restarts[2], /incompatible field "x"/);
  write('worker-logic.ts', workerLogic(5));
  await page.waitForFunction('workerState.value === 15');
  assert.equal(loads, 3);
  assert.deepEqual(errors, []);
  console.log('A worker kept its world and could hand off a restart without reloading the page.');
} finally {
  await browser.close();
  await server.close();
  rmSync(root, { force: true, recursive: true });
}
