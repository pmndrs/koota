import { expect, it, vi } from 'vitest';
import { compileWith } from './compile';

const traits = `
  import { relation } from 'koota'
  export const PartOf = relation({ exclusive: true })
  export const Owned = relation({ exclusive: true, store: { rank: 1 } })
  export const Link = relation()
`;

it.each(['production', 'development'])(
  'adds, removes, and reads exclusive pairs identically in %s',
  async (mode) => {
    vi.stubEnv('NODE_ENV', mode);
    vi.resetModules();
    const core = await import('@koota/core');
    const source = `
      import { PartOf, Owned, Link } from './traits'
      export { PartOf, Owned, Link }
      export const addPart = (e, t) => e.add(PartOf(t))
      export const removePartAll = (e) => e.remove(PartOf('*'))
      export const removePartTarget = (e, t) => e.remove(PartOf(t))
      export const readPart = (e) => e.targetFor(PartOf)
      export const addOwned = (e, t) => e.add(Owned(t))
      export const removeOwned = (e) => e.remove(Owned('*'))
      export const readOwned = (e) => e.targetFor(Owned)
      export const addLink = (e, t) => e.add(Link(t))
      export const removeLink = (e, t) => e.remove(Link(t))
      export const readLink = (e) => e.targetFor(Link)
    `;

    const run = async (optimize: boolean) => {
      const { app, code } = await compileWith(core)(source, traits, optimize);
      expect(code.includes('createPairAdder(')).toBe(optimize);
      expect(code.includes('createPairRemover(')).toBe(optimize);
      expect(code.includes('createPairTargetRemover(')).toBe(optimize);
      expect(code.includes('createTargetReader(')).toBe(optimize);

      const world = core.createWorld();
      const other = core.createWorld();
      const tileA = world.spawn();
      const tileB = world.spawn();
      const farTile = other.spawn();
      const nodes = Array.from({ length: 4 }, () => world.spawn());
      const otherNode = other.spawn();
      const custom = {
        added: [] as unknown[],
        removed: [] as unknown[],
        add(pair: unknown) {
          this.added.push(pair);
        },
        remove(pair: unknown) {
          this.removed.push(pair);
        },
        targetFor() {
          return 'custom';
        },
      };

      const log: unknown[] = [];
      const attempt = (fn: () => unknown) => {
        try {
          return fn();
        } catch (error) {
          if (error instanceof TypeError) return 'TypeError';
          return (error as Error).message.replace(/\d+/g, '#');
        }
      };

      // Add, replace, read, and remove across quiet exclusive tag, data, and shared relations.
      for (const node of nodes) app.addPart(node, tileA);
      log.push(nodes.map((n) => app.readPart(n) === tileA));
      app.addPart(nodes[0], tileB);
      app.addPart(nodes[1], tileA);
      log.push(
        nodes.map((n) => (app.readPart(n) === tileB ? 'B' : app.readPart(n) === tileA ? 'A' : null))
      );

      // Targeted remove only clears matching targets.
      app.removePartTarget(nodes[0], tileA);
      log.push(app.readPart(nodes[0]) === tileB);
      app.removePartTarget(nodes[0], tileB);
      log.push(app.readPart(nodes[0]) === undefined);
      app.removePartAll(nodes[1]);
      log.push(app.readPart(nodes[1]) === undefined);

      // Materializing reverse queries keeps all live pairs accurate.
      log.push(world.query(app.PartOf(tileA)).length);
      app.addPart(nodes[0], tileA);
      app.removePartTarget(nodes[0], tileA);
      log.push(world.query(app.PartOf(tileA)).length);

      // Exclusive relation with data store and non-exclusive relation fall back cleanly.
      app.addOwned(nodes[0], tileA);
      log.push(app.readOwned(nodes[0]) === tileA);
      app.removeOwned(nodes[0]);
      log.push(app.readOwned(nodes[0]) === undefined);

      app.addLink(nodes[0], tileA);
      app.addLink(nodes[0], tileB);
      log.push(app.readLink(nodes[0]) === tileA);
      app.removeLink(nodes[0], tileA);
      log.push(app.readLink(nodes[0]) === tileB);

      // Hooks, deferred scopes, second world, and non-entity receivers.
      const events: string[] = [];
      world.onAdd(app.PartOf, () => events.push('add'));
      world.onRemove(app.PartOf, () => events.push('remove'));
      world.defer(() => {
        app.addPart(nodes[0], tileA);
        log.push(app.readPart(nodes[0]) === undefined);
      });
      log.push(app.readPart(nodes[0]) === tileA, events);
      app.removePartAll(nodes[0]);
      log.push(events.slice());

      app.addPart(otherNode, farTile);
      log.push(app.readPart(otherNode) === farTile);
      app.removePartAll(otherNode);
      log.push(app.readPart(otherNode) === undefined);

      app.addPart(custom, tileA);
      app.removePartAll(custom);
      log.push(custom.added.length, custom.removed.length, app.readPart(custom));

      // Edge receivers and targets.
      log.push(
        attempt(() => app.addPart(undefined, tileA)),
        attempt(() => app.addPart(nodes[0], undefined)),
        attempt(() => app.addPart(nodes[0], 1.5)),
        attempt(() => app.readPart(undefined)),
        attempt(() => app.readPart(1.5)),
        attempt(() => app.removePartAll(undefined))
      );

      // Destroyed world and dead target handling.
      const dead = world.spawn();
      dead.destroy();
      log.push(attempt(() => app.addPart(nodes[0], dead)));
      log.push(attempt(() => app.readPart(dead)));
      other.destroy();
      log.push(attempt(() => app.readPart(otherNode)));
      world.destroy();
      return log;
    };

    expect(await run(true)).toEqual(await run(false));
  }
);

it('runs quiet exclusive pair ops without calling entity methods in production', async () => {
  vi.stubEnv('NODE_ENV', 'production');
  vi.resetModules();
  const core = await import('@koota/core');
  const source = `
    import { PartOf } from './traits'
    export { PartOf }
    export const add = (e, t) => e.add(PartOf(t))
    export const read = (e) => e.targetFor(PartOf)
    export const remove = (e) => e.remove(PartOf('*'))
    export const removeOne = (e, t) => e.remove(PartOf(t))
  `;
  const { app } = await compileWith(core)(source, traits, true);
  const world = core.createWorld();
  const tileA = world.spawn();
  const tileB = world.spawn();
  const nodes = Array.from({ length: 10 }, () => world.spawn());

  // First call initializes the target page and binds the active world cache.
  app.add(nodes[0], tileA);
  app.remove(nodes[0]);
  app.add(nodes[0], tileA);
  app.removeOne(nodes[0], tileA);

  const addSpy = vi.spyOn(Number.prototype as unknown as { add(): void }, 'add');
  const removeSpy = vi.spyOn(Number.prototype as unknown as { remove(): void }, 'remove');
  const targetSpy = vi.spyOn(Number.prototype as unknown as { targetFor(): unknown }, 'targetFor');

  for (const node of nodes) app.add(node, tileA);
  for (const node of nodes) app.add(node, tileB);
  for (const node of nodes) expect(app.read(node)).toBe(tileB);
  for (let i = 0; i < 5; i++) app.remove(nodes[i]);
  for (let i = 5; i < 10; i++) app.removeOne(nodes[i], tileB);
  for (const node of nodes) expect(app.read(node)).toBeUndefined();

  expect(addSpy).not.toHaveBeenCalled();
  expect(removeSpy).not.toHaveBeenCalled();
  expect(targetSpy).not.toHaveBeenCalled();

  addSpy.mockRestore();
  removeSpy.mockRestore();
  targetSpy.mockRestore();
  world.destroy();
});

it('handles cyclic imports and skips side-effecting target expressions', async () => {
  vi.stubEnv('NODE_ENV', 'production');
  vi.resetModules();
  const core = await import('@koota/core');
  const files = {
    'traits.ts': traits,
    'early.ts': `
      import { createWorld } from 'koota'
      import { PartOf } from './traits'
      import { attach, ownerOf } from './systems'
      const world = createWorld(), tile = world.spawn(), node = world.spawn()
      attach(node, tile)
      export const earlyMatch = ownerOf(node) === tile
      world.destroy()
    `,
  };
  const source = `
    import { PartOf } from './traits'
    import { earlyMatch } from './early'
    export { PartOf, earlyMatch }
    export function attach(e, t) { e.add(PartOf(t)) }
    export function ownerOf(e) { return e.targetFor(PartOf) }
    export function withCall(e, next) { e.add(PartOf(next())) }
  `;
  const { app, code } = await compileWith(core)(source, files, true);
  expect(app.earlyMatch).toBe(true);
  // Non-reference target expression stays untouched so a missing receiver throws first.
  const next = vi.fn();
  expect(() => app.withCall(undefined, next)).toThrow(TypeError);
  expect(next).not.toHaveBeenCalled();
  expect(code).toContain('e.add(PartOf(next()))');
});

it('can be turned off with the entities option', async () => {
  const core = await import('@koota/core');
  const source = `
    import { PartOf } from './traits'
    export const add = (e, t) => e.add(PartOf(t))
    export const read = (e) => e.targetFor(PartOf)
    export const remove = (e) => e.remove(PartOf('*'))
  `;
  const { code } = await compileWith(core)(source, traits, { entities: false });
  expect(code).not.toContain('createPairAdder');
  expect(code).not.toContain('createPairRemover');
  expect(code).not.toContain('createTargetReader');
});
