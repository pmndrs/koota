import { compileFunction } from '../compile-function';
import { compileFieldReads, compileFieldWrites } from '../storage/accessors';
import type { Schema } from '../storage/types';
import type { TraitInstance } from '../trait/types';
import { placeRow } from './rows';
import type { Archetype, RowWriter } from './types';

/**
 * Read each table record into locals in input order. A getter or factory can throw, so the
 * entity gets its row only after the last read. Placing the row can grow the columns, so the
 * writer holds the stores and looks up each column after placement.
 */
export function createRowWriter(archetype: Archetype, instances: TraitInstance[]): RowWriter {
  const names = ['place', 'archetype'];
  const bound: unknown[] = [placeRow, archetype];
  const binds: string[] = [];
  const reads: string[] = [];
  const writes: string[] = [];
  for (let t = 0; t < instances.length; t++) {
    const instance = instances[t];
    const schema = instance.schema as Schema;
    const tag = `${t}_`;
    names.push(`instance${tag}`, `schema${tag}`, `store${tag}`);
    bound.push(instance, schema, instance.store);
    const source = compileFieldReads(schema, tag);
    binds.push(source.binds);
    reads.push(
      `config = configs[${t}];
      var value${tag} = typeof config === 'function' ? undefined : config[1];`,
      source.reads
    );
    writes.push(compileFieldWrites(schema, tag), `instance${tag}.version++;`);
  }
  return compileFunction(
    ...names,
    `${binds.join('\n')}
    return function (graph, entity, eid, configs, check) {
      var config, column, base;
      ${reads.join('\n')}
      if (check !== undefined) check(entity, configs);
      var row = place(graph, archetype, entity, eid), id = archetype.id;
      ${writes.join('\n')}
    };`
  )(...bound);
}
