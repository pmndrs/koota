import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { createRunnableDevEnvironment, createServer, type RunnableDevEnvironment } from 'vite';
import { expect, it } from 'vitest';
import { koota } from '../src/index';

it('has the systems of a dev server tell what their code does to traits', async () => {
  const root = mkdtempSync(join(tmpdir(), 'koota-effects-'));
  const files = {
    'traits.ts': `
      import { relation, trait } from 'koota'
      export const Health = trait({ amount: 1 }), Shield = trait({ amount: 1 })
      export const IsDying = trait(), IsStunned = trait(), Targeting = relation()
    `,
    'damage.ts': `
      import { Health, IsDying, Shield } from './traits'
      export function damage(entity, amount) {
        const health = entity.get(Health)
        entity.set(Health, { amount: health.amount - absorb(entity, amount) })
        if (health.amount < amount) kill(entity)
      }
      const absorb = (entity, amount) => amount - entity.get(Shield).amount
      const kill = (entity) => entity.add(IsDying)
    `,
    'actions.ts': `
      import { createActions } from 'koota'
      import { Shield, Targeting } from './traits'
      export const enemyActions = createActions((world) => ({
        spawn: (target) => world.spawn(Shield({ amount: 5 }), Targeting(target)),
        calm: (enemy) => enemy.remove(Targeting('*')),
        crack: (enemy) => enemy.markChanged(Shield),
      }))
    `,
    'systems.ts': `
      import { system } from 'koota'
      import { enemyActions } from './actions'
      import { damage } from './damage'
      import { IsStunned, Shield } from './traits'
      export const hit = system((world) => {
        world.query(Shield).each((shield, enemy) => {
          if (shield.amount === 0) damage(enemy, 1)
          else enemy.add(IsStunned)
        })
      })
      export const fill = system((world) => {
        const { spawn } = enemyActions(world)
        spawn(world.entity)
      })
    `,
    'odd.ts': `
      import { trait } from 'koota'
      const Symbol = trait()
      let stop = (entity) => entity.remove(Symbol)
      stop = undefined
      export const start = Object.freeze((entity) => entity.add(Symbol))
      export function toggle(entity) { entity.remove(Symbol) }
      Object.freeze(toggle)
    `,
  };
  for (const [name, code] of Object.entries(files)) writeFileSync(join(root, name), code);
  const server = await createServer({
    root,
    configFile: false,
    logLevel: 'silent',
    plugins: [
      koota(),
      {
        // The client of a page would connect to the server.
        name: 'offline-client',
        load: (id) =>
          id.endsWith('/vite/dist/client/client.mjs')
            ? 'export const createHotContext = () => ({ data: {}, accept() {}, prune() {} })'
            : undefined,
      },
    ],
    resolve: {
      alias: {
        'koota/compiler': resolve(import.meta.dirname, '../../core/src/compiler.ts'),
        koota: resolve(import.meta.dirname, '../../core/src/index.ts'),
      },
    },
    server: { middlewareMode: true, ws: false },
    environments: {
      // Runs what a page would run.
      page: {
        consumer: 'client',
        dev: {
          createEnvironment: (name, config) => createRunnableDevEnvironment(name, config),
          moduleRunnerTransform: true,
        },
      },
    },
  });
  try {
    const { runner } = server.environments.page as RunnableDevEnvironment;
    const [{ Health, IsDying, IsStunned, Shield, Targeting }, { damage }, { enemyActions }, systems] =
      await Promise.all(
        ['traits', 'damage', 'actions', 'systems'].map((name) => runner.import(`/${name}.ts`))
      );
    const tell = (made: any) => made[Symbol.for('koota.effects')];

    expect(tell(systems.hit)()).toEqual({ calls: [damage], adds: [IsStunned] });
    // Each function only tells of its own code, and of those it calls by name.
    const { calls, ...effects } = tell(damage)();
    expect(effects).toEqual({ gets: [Health], sets: [Health] });
    expect(calls.map((called: any) => tell(called)())).toEqual([
      { gets: [Shield] },
      { adds: [IsDying] },
    ]);
    // A command is found by its name in the set of actions.
    expect(tell(systems.fill)()).toEqual({ calls: [enemyActions, [enemyActions, 'spawn']] });
    expect(tell(enemyActions).spawn()).toMatchObject({ adds: [Shield, Targeting] });
    expect(tell(enemyActions).calm()).toMatchObject({ removes: [Targeting] });
    expect(tell(enemyActions).crack()).toMatchObject({ sets: [Shield] });
    // A module loads whatever becomes of its functions.
    expect(await runner.import('/odd.ts')).toHaveProperty('toggle');
  } finally {
    await server.close();
    rmSync(root, { recursive: true, force: true });
  }
});
