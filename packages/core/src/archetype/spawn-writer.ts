import { compileFunction } from '../compile-function';
import { compileFieldReads, compileFieldWrites } from '../storage/accessors';
import type { Schema } from '../storage/types';
import type { TraitInstance } from '../trait/types';
import { placeRow } from './rows';
import type { SpawnWriter } from './types';

type SpawnWriterFactory = (...bound: unknown[]) => SpawnWriter;

const factories = new Map<string, SpawnWriterFactory>();

/**
 * Compiles the spawn of a list of traits. The writer declines configs that name other traits. It
 * then works in two steps. Every value is read into a local first, since reading one can run user
 * code or throw and the entity must have no row until that is over. Then the row is placed and
 * each column is written once. A trait stored by entity id stores its value during the first
 * step, under an id nothing can reach yet.
 *
 * A column is found through its field's list after the row is placed, since placing a row can
 * grow the columns. The source is compiled once for each list of traits and where they are
 * stored, and each world binds its own stores.
 */
export function createSpawnWriter(instances: TraitInstance[]): SpawnWriter {
  let key = '';
  const bound: unknown[] = [];
  for (const instance of instances) {
    const { context, schema, splits, store, trait } = instance;
    key += `${context.schemaId ?? trait.id}${splits ? 't' : 's'},`;
    bound.push(trait, instance, schema, store, context.add);
  }
  let factory = factories.get(key);
  if (factory === undefined) {
    factory = compileSpawnWriter(instances, key);
    factories.set(key, factory);
  }
  return factory(placeRow, discardSparseValues, instances.slice(), ...bound);
}

function compileSpawnWriter(instances: TraitInstance[], key: string): SpawnWriterFactory {
  const names = ['place', 'discard', 'instances'];
  const binds: string[] = [];
  const matches: string[] = [];
  const reads: string[] = [];
  const writes: string[] = [];
  let sparse = false;
  for (let t = 0; t < instances.length; t++) {
    const { schema, splits } = instances[t];
    const tag = `${t}_`;
    names.push(`trait${tag}`, `instance${tag}`, `schema${tag}`, `store${tag}`, `add${tag}`);
    matches.push(`config = configs[${t}];
      var value${tag};
      if (config !== trait${tag}) {
        if (!Array.isArray(config) || config[0] !== trait${tag}) return false;
        value${tag} = config[1];
      }`);
    if (!splits) {
      sparse = true;
      reads.push(`add${tag}(ctx, eid, store${tag}, value${tag}); stored = ${t + 1};`);
      continue;
    }
    const source = compileFieldReads(schema as Schema, tag);
    binds.push(source.binds);
    reads.push(source.reads);
    writes.push(compileFieldWrites(schema as Schema, tag), `instance${tag}.version++;`);
  }
  const read = reads.join('\n');
  return compileFunction(
    ...names,
    `// ${key}
    ${binds.join('\n')}
    return function (ctx, archetype, entity, eid, configs) {
      if (configs.length !== ${instances.length}) return false;
      var config, column, base, stored = 0;
      ${matches.join('\n')}
      ${sparse ? `try { ${read} } catch (error) { discard(eid, instances, stored); throw error; }` : read}
      var row = place(ctx.archetypes, archetype, entity, eid), id = archetype.id;
      ${writes.join('\n')}
      return true;
    };`
  ) as SpawnWriterFactory;
}

/** Lets go of the sparse values stored before a later one threw. */
function discardSparseValues(eid: number, instances: TraitInstance[], count: number) {
  for (let i = 0; i < count; i++) {
    const instance = instances[i];
    if (!instance.splits) instance.context.remove(eid, instance.store);
  }
}
