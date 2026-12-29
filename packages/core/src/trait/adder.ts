import { assertsEnabled } from '../build-flags';
import { compileFunction } from '../compile-function';
import { ENTITY_ID_MASK } from '../entity/handle';
import { sharedPageOwners } from '../entity/page-allocator';
import type { Entity } from '../entity/types';
import { $internal } from '../internal';
import { compileFieldRow } from '../storage/accessors';
import { NumericField } from '../storage/numeric';
import { getStride } from '../storage/schema';
import type { Schema } from '../storage/types';
import { attachEntityTrait } from './add';
import { holdEntityMembership } from './membership';
import type { Trait } from './types';

/**
 * The code the Vite plugin puts in place of entity.add(Trait({ field: value })). It takes an
 * entity and then the values of the fields named. It is no public API.
 *
 * A quiet trait stored by entity id is written where the entity's columns exist, which makes no
 * config. That runs no code of the app, so it needs no defer scope. Any other add of a plain trait
 * is attached as the method attaches it. A machine can claim the trait after this is made, and its
 * states go to the method, so the kind is read on each call. The world is too, so nothing here
 * outlives a reset.
 */
export function createTraitAdder(
  trait: Trait,
  ...fields: string[]
): (entity: Entity, ...values: unknown[]) => void {
  const schema = trait.schema as Schema & Record<string, unknown>;
  const keys = Object.keys(schema);
  const context = trait[$internal];
  const given = new Map(fields.map((key, i) => [key, `a${i}`]));
  const params = ['entity', ...given.values()].join(', ');
  const value = Array.from(given, ([key, param]) => `${JSON.stringify(key)}: ${param}`).join(', ');
  const add = `entity.add([trait, { ${value} }]);`;
  // The elements of a tuple are read by the app's code, as a factory is.
  const direct =
    !assertsEnabled && context.direct && keys.every((key) => getStride(schema, key) === 0);
  if (!direct) return compileFunction('trait', `return function (${params}) { ${add} };`)(trait);

  const { binds, reads, columns, writes } = compileFieldRow(schema, '', given);
  // A typed column turns what it is given into a number, which can run code of the app.
  const numbers = fields.filter((key) => schema[key] instanceof NumericField);
  const plain = numbers.map((key) => ` && typeof ${given.get(key)} === 'number'`).join('');
  return compileFunction(
    'owners',
    'schema',
    'trait',
    'context',
    'hold',
    'attach',
    `${binds}
    function method(${params}) { ${add} }
    function other(${params}) {
      var value = { ${value} };
      attach(entity, trait, value, [trait, value]);
    }
    return function (${params}) {
      var eid = entity & ${ENTITY_ID_MASK}, id = eid >>> 10, row = eid & 1023, ctx = owners[id], instance, store;
      if (ctx == null || context.kind !== 'trait') return method(${params});
      if (
        ctx.deferDepth === 0 && !ctx.unsettled${plain} &&
        (instance = ctx.traitInstances[${trait.id}]) !== undefined && instance.quiet && !instance.splits
      ) {
        store = instance.store;
        var ${columns.map(({ name, source }) => `${name} = ${source}`).join(', ')};
        if (${columns[0].name} !== undefined && row < ${columns[0].name}.length) {
          if ((instance.masks[id][row << 2] & instance.bitflag) !== 0) return;
          ${reads}
          ${writes}
          hold(eid, instance);
          return;
        }
      }
      other(${params});
    };`
  )(sharedPageOwners, schema, trait, context, holdEntityMembership, attachEntityTrait);
}
