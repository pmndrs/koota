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
  export const join = (node, tile) => node.add(PartOf(tile))
  export const leave = (node, tile) => node.remove(PartOf(tile))
  export const leaveAll = (node) => node.remove(PartOf('*'))
  export const tileOf = (node) => node.targetFor(PartOf)
  export const give = (owner, item) => owner.add(Owns(item))
  export const take = (owner, item) => owner.remove(Owns(item))
  export const firstOf = (owner) => owner.targetFor(Owns)
`;

it.each(['production', 'development'])('adds, reads and removes pairs in %s', async (mode) => {
  vi.stubEnv('NODE_ENV', mode);
  vi.resetModules();
  const core = await import('@koota/core');
  const play = async (optimize: boolean) => {
    const { app, code } = await compileWith(core)(source, traits, optimize);
    const world = core.createWorld();
    const [grass, sand] = [world.spawn(), world.spawn()];
    const nodes = [world.spawn(), world.spawn(), world.spawn()];
    const names = new Map<unknown, string>(
      [grass, sand, ...nodes].map((entity, i) => [entity, 'gsabc'[i]])
    );
    const name = (entity: unknown) => names.get(entity);
    const tiles = () => nodes.map((node) => name(app.tileOf(node)));
    const log: unknown[] = [];

    for (const node of nodes) app.join(node, grass);
    app.join(nodes[2], sand);
    log.push(tiles());
    for (const node of nodes) app.leave(node, grass);
    log.push(tiles());
    for (const node of nodes) app.join(node, grass);
    for (const node of nodes) app.leaveAll(node);
    log.push(tiles());

    // The same calls once a query and a hook follow the relation.
    const onGrass = world.query(app.PartOf(grass));
    world.onAdd(app.PartOf, (node: unknown, tile: unknown) =>
      log.push(['joined', name(node), name(tile)])
    );
    world.onRemove(app.PartOf, (node: unknown, tile: unknown) =>
      log.push(['left', name(node), name(tile)])
    );
    for (const node of nodes) app.join(node, grass);
    log.push(onGrass.map(name));
    app.leaveAll(nodes[1]);
    log.push(onGrass.map(name), tiles());

    app.give(nodes[0], grass);
    app.give(nodes[0], sand);
    app.take(nodes[0], grass);
    log.push(name(app.firstOf(nodes[0])));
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
  expect(code).toContain('tileOf = (node) => node.targetFor(PartOf)');
  expect(code).toContain('join = (node, tile) => node.add(PartOf(tile))');
});
