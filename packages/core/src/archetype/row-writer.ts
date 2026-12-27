import { compileFunction } from '../compile-function';
import { compileFieldRow } from '../storage/accessors';
import type { Schema } from '../storage/types';
import type { TraitInstance } from '../trait/types';
import { placeRow } from './rows';
import type { Archetype, RowWriter } from './types';

/** A table trait of a new row and where the source that writes the row finds its record. */
export type RowRecord = {
  instance: TraitInstance;
  /** The source of a whole record, for when the fields are not known. */
  value?: string;
  /** The source of each field the record is known to have. Every other one takes its default. */
  given?: Map<string, string>;
};

/**
 * Source that gives an entity its first row, with the names it uses. It reads each record into
 * locals in input order. A getter or factory can throw, so the entity gets its row only after the
 * last read. The columns are only replaced when the row makes the archetype grow, so they are held
 * for as long as the capacity stays the same.
 */
export function compileRow(archetype: Archetype, records: RowRecord[]) {
  const bound: Record<string, unknown> = { place: placeRow, archetype };
  const binds: string[] = [];
  const reads: string[] = [];
  const columns: { name: string; source: string }[] = [];
  const writes: string[] = [];
  records.forEach(({ instance, value, given }, t) => {
    const schema = instance.schema as Schema;
    const tag = `${t}_`;
    bound[`instance${tag}`] = instance;
    bound[`schema${tag}`] = schema;
    bound[`store${tag}`] = instance.store;
    const source = compileFieldRow(schema, tag, given);
    binds.push(source.binds);
    if (value !== undefined) reads.push(`var value${tag} = ${value};`);
    reads.push(source.reads);
    columns.push(...source.columns);
    writes.push(
      source.writes,
      `instance${tag}.version++;`,
      `if (instance${tag}.rowWritten !== undefined) instance${tag}.rowWritten(archetype.id, row);`
    );
  });
  return {
    bound,
    binds: `${binds.join('\n')}
      var ${['capacity = 0', ...columns.map(({ name }) => name)].join(', ')};
      function takeColumns() {
        var id = archetype.id;
        ${columns.map(({ name, source }) => `${name} = ${source};`).join(' ')}
        capacity = archetype.capacity;
      }`,
    reads: reads.join('\n'),
    writes: `var row = place(graph, archetype, entity, eid), base;
      if (archetype.capacity !== capacity) takeColumns();
      ${writes.join('\n')}`,
  };
}

/** Writes the rows of the spawns that hand over a list of configs. */
export function createRowWriter(archetype: Archetype, instances: TraitInstance[]): RowWriter {
  const { bound, binds, reads, writes } = compileRow(
    archetype,
    instances.map((instance, t) => ({
      instance,
      value: `typeof configs[${t}] === 'function' ? undefined : configs[${t}][1]`,
    }))
  );
  return compileFunction(
    ...Object.keys(bound),
    `${binds}
    return function (graph, entity, eid, configs, check) {
      ${reads}
      if (check !== undefined) check(entity, configs);
      ${writes}
    };`
  )(...Object.values(bound));
}
