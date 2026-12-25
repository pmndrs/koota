import { expect, it, vi } from 'vitest';
import { compileWith } from './compile';

const traits = `
  import { relation } from 'koota'
  export const PartOf = relation({ exclusive: true })
  export const Owns = relation()
`;
const source = `
  import { PartOf, Owns } from './traits'
  export { PartOf, Owns }
  export const join = (node, tile) => node?.add(PartOf(tile))
  export const move = (node, tile) => node.add(PartOf(tile))
  export const joinFirst = (node, other, tile) => (node ?? other).add(PartOf(tile))
  export const leave = (node, tile) => node.remove(PartOf(tile))
  export const leaveAll = (node) => node.remove(PartOf('*'))
  export const give = (owner, item) => owner.add(Owns(item))
  export const take = (owner, item) => owner.remove(Owns(item))
`;

it.each(['production', 'development'])('adds and removes pairs in %s', async (mode) => {
  vi.stubEnv('NODE_ENV', mode);
  vi.resetModules();
  const core = await import('@koota/core');
  const play = async (optimize: boolean) => {
    const { app, code } = await compileWith(core)(source, traits, optimize);
    const world = core.createWorld();
    const log: unknown[] = [];
    // The second game starts in the same world after a reset.
    for (let game = 0; game < 2; game++) {
      const [grass, sand] = [world.spawn(), world.spawn()];
      const nodes = [world.spawn(), world.spawn(), world.spawn()];
      const names = new Map<unknown, string>(
        [grass, sand, ...nodes].map((entity, i) => [entity, 'gsabc'[i]])
      );
      const name = (entity: unknown) => names.get(entity);
      const tiles = () => nodes.map((node) => name(node.targetFor(app.PartOf)));

      for (const node of nodes) app.move(node, grass);
      app.move(nodes[2], sand);
      log.push(tiles());
      for (const node of nodes) app.leave(node, grass);
      log.push(tiles());
      app.join(undefined, grass);
      app.joinFirst(undefined, nodes[0], sand);
      log.push(tiles());

      // Nodes keep moving after a tile is gone.
      sand.destroy();
      log.push(tiles());
      for (const node of nodes) app.move(node, grass);
      app.leaveAll(nodes[0]);
      log.push(tiles());

      // The same calls once a query and a hook follow the relation.
      const onGrass = world.query(app.PartOf(grass));
      world.onAdd(app.PartOf, (node: unknown, tile: unknown) =>
        log.push(['joined', name(node), name(tile)])
      );
      world.onRemove(app.PartOf, (node: unknown, tile: unknown) =>
        log.push(['left', name(node), name(tile)])
      );
      for (const node of nodes) app.move(node, grass);
      log.push(onGrass.map(name));
      app.leaveAll(nodes[1]);
      log.push(onGrass.map(name), tiles());

      app.give(nodes[0], grass);
      app.give(nodes[0], nodes[1]);
      app.take(nodes[0], grass);
      log.push(name(nodes[0].targetFor(app.Owns)));
      world.reset();
    }
    world.destroy();
    return { code, log };
  };
  const written = await play(false);
  const compiled = await play(true);
  expect(compiled.code).not.toBe(written.code);
  expect(compiled.log).toEqual(written.log);
});

it('leaves pairs as written with the entities option off', async () => {
  const core = await import('@koota/core');
  const { code } = await compileWith(core)(source, traits, { entities: false });
  expect(code).toContain('move = (node, tile) => node.add(PartOf(tile))');
});
