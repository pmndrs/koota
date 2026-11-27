import { ENTITY_ID_MASK, PAGE_SIZE } from '../entity/handle';
import type { Entity } from '../entity/types';
import type { TableStorage } from '../storage/table';
import type { WorldContext } from '../world/types';
import type { IterationBuffers, ViewBinding } from './types';

type RangePlan = {
  storage: TableStorage | undefined;
  revision: number;
  membership: number;
  spans: number[] | null;
};

const ranges = new WeakMap<ViewBinding, RangePlan>();

/** Appends preserve existing rows. Only removals from a chunk in this walk can move them. */
function rowsUnchanged(storage: TableStorage, spans: number[], revision: number) {
  for (let i = 0; i < spans.length; i += 3) {
    if (storage.chunks[spans[i]]!.lastRemoval > revision) return false;
  }
  return true;
}

/** Each triple describes a physical page, its first row and the exclusive end in query order. */
export function denseRuns(
  ctx: WorldContext,
  entities: Entity[],
  length: number,
  buffers: IterationBuffers,
  packed: boolean
) {
  const binding = buffers.binding!;
  const query = binding.view?.query;
  if (
    !query ||
    query !== buffers.guard ||
    query.exposed.dense !== entities ||
    query.isTracking ||
    query.rechecks
  )
    return null;
  const storage = packed ? ctx.tables : undefined;
  const revision = storage?.version ?? 0;
  const previous = ranges.get(binding);
  if (previous && previous.storage === storage && previous.membership === query.version) {
    if (previous.revision === revision) return previous.spans;
    if (storage && previous.spans && rowsUnchanged(storage, previous.spans, previous.revision)) {
      previous.revision = revision;
      return previous.spans;
    }
  }
  const plan: RangePlan = { storage, revision, membership: query.version, spans: null };
  ranges.set(binding, plan);
  const spans: number[] = [];
  const slots = packed ? binding.instances[0].table!.slots : null;
  for (let i = 0; i < length;) {
    const entity = entities[i];
    const eid = entity & ENTITY_ID_MASK;
    const slot = slots ? (slots[eid >>> 10]?.[eid & 1023] ?? 0) - 1 : eid;
    const page = slot >>> 10,
      row = slot & 1023;
    let end = i + 1;
    if (storage) {
      const chunk = storage.chunks[page];
      if (!chunk || !binding.instances.every((instance) => chunk.owner.traits.includes(instance)))
        return null;
      for (let next = row + 1; end < length && chunk.entities[next] === entities[end]; next++) end++;
    } else {
      // The dense walker can then reconstruct the full handle, including its generation.
      const limit = Math.min(length, i + PAGE_SIZE - row);
      for (let next = entity + 1; end < limit && entities[end] === next; next++) end++;
    }
    spans.push(page, row, end);
    // A scattered prefix can reject the plan before scanning the rest of a changing query.
    if (spans.length > 3 * (8 + (end >>> 5))) return null;
    i = end;
  }
  return (plan.spans = spans);
}

/** Deferred edits keep starting rows alive. Spawns append outside the captured ranges. */
export function compileDenseLoop(
  bind: string,
  offsets: string,
  packed: boolean,
  needsId: boolean,
  body: string
) {
  return `var first = 0;
    for (var r = 0; r < spans.length; r += 3) {
      var pg = spans[r], start = spans[r + 1], end = spans[r + 2];
      var delta = first - start, limit = end - delta;
      ${packed ? 'var members = ctx.tables.chunks[pg].entities;' : 'var base = entities[first] - start;'}
      ${bind}
      for (var row = start; row < limit; row = (row + 1) | 0) {
        var i = (row + delta) | 0, entity = ${packed ? 'members[row]' : '(base + row) | 0'};
        ${needsId ? `var eid = entity & ${ENTITY_ID_MASK};` : ''}
        ${offsets}
        ${body}
      }
      first = end;
    }`;
}
