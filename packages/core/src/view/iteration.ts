import type { SparseSet } from '@koota/collections';
import { compileMarkedRows, readRowMarks } from '../archetype/marks';
import { compileRowBlocks } from '../archetype/row-blocks';
import { compileRowLookup } from '../archetype/entity-rows';
import { endDefer } from '../command/buffer';
import { compileFunction } from '../compile-function';
import { ENTITY_ID_MASK } from '../entity/handle';
import type { Entity } from '../entity/types';
import { sameParams } from '../query/query';
import { requiresTrait } from '../query/sources';
import { readArchetype } from '../query/tables';
import { emptyTargetPage } from '../relation/target-pages';
import { readAoS } from '../storage/accessors';
import { NumericField } from '../storage/numeric';
import { compileSparseLoop, compileSparseRecord } from '../storage/cursors';
import { $pages } from '../storage/stores';
import {
  compileTableCursor,
  compileTableLoop,
  compileTableRunLoop,
} from '../storage/table-iteration';
import type { CursorKind, TableCursor } from '../storage/types';
import { notifyTraitChanged, notifyWalkChanges } from '../trait/hooks';
import { compileHoldsTrait } from '../trait/membership';
import type { TraitInstance } from '../trait/types';
import type { WorldContext } from '../world/types';
import { storageEpoch } from '../trait/trait';
import { refreshViewBinding } from './binding';
import type {
  DenseWalk,
  Callback,
  IterationBufferPool,
  IterationBuffers,
  IteratorCache,
  ViewBinding,
  ViewIterators,
} from './types';

// Weak projection keys share iterators without retaining unused traits or world relation storage.
const iteratorCache: IteratorCache = { keys: new WeakMap(), iterators: undefined };

let iteratorSerial = 0;

function ensureListIterators(binding: ViewBinding): ViewIterators {
  const { projection } = binding;
  let cache = iteratorCache;
  for (let i = 0; i < projection.length; i++) {
    // A trait is keyed by its storage, so a set compiled for storage it has left is never found.
    const part = projection[i];
    const key =
      typeof part === 'function' ? binding.ctx!.traitInstances[part.id]!.context.storageKey : part;
    let next = cache.keys.get(key);
    if (next === undefined) {
      next = { keys: new WeakMap(), iterators: undefined };
      cache.keys.set(key, next);
    }
    cache = next;
  }
  return (cache.iterators ??= compileViewIterators(binding));
}

/**
 * Compiles a fresh iterator set. The serial line keeps every source distinct, since V8 hands
 * identical sources one shared function and feedback vector.
 * Each projected SoA trait contributes its cursor operations. AoS traits bind pages of records,
 * and custom accessors have their own call sites. The loop is chosen once for the projection.
 * A read trait is handed over the same way and then left alone. Nothing is written back or
 * compared for it, and it has no place among the written traits that tracking counts by.
 * A row is the record the buffers keep, written for each entity before the callback. A walk of
 * runs has the table and the row at hand. Any other walk reads them off the entity's row.
 */
function compileViewIterators(binding: ViewBinding): ViewIterators {
  if (!binding.own) binding.system?.walks?.add(binding);
  const { traits, projection, scope, chained } = binding;
  // A tracking batch can keep an entity after it loses a required column.
  const requiredTables =
    scope !== null &&
    !scope.isTracking &&
    binding.instances.every((instance) => !instance.splits || requiresTrait(scope.masks, instance));
  const accessors: unknown[] = [];
  const bind: string[] = [];
  const hoist: string[] = [];
  const plainCursors: string[] = [];
  const tracked: string[] = [];
  const read: string[] = [];
  const rebind: string[] = [];
  const rebindPooled: string[] = [];
  const pools: number[] = [];
  const seek: string[] = [];
  const detect: ((entity: string) => string)[] = [];
  const snapshot: string[] = [];
  const args: string[] = [];
  const table: TableCursor[] = [];
  const gates: string[] = [];
  const globals: string[] = [];
  const globalBind: string[] = [];
  const globalFlush: string[] = [];
  let writes = 0;
  let tabled = false;
  let paged = false;
  let givesRow = false;
  let givesArchetype = false;

  // Whether each walked trait is only read, in trait order.
  const reads: boolean[] = [];
  for (const part of projection) {
    if (typeof part === 'function') reads.push(false);
    else if (part.type === 'read') reads.push(true);
  }

  for (let j = 0; j < traits.length; j++) {
    const traitCtx = binding.instances[j].context;
    // The trait's place among the written traits, or -1 for a read trait.
    const w = reads[j] ? -1 : writes++;
    const record = (entity: string) =>
      `{ changedEntities[changed] = ${entity}; changedTraits[changed++] = ${j}; }`;
    hoist.push(`var s${j} = stores[${j}];`);
    if (w !== -1) tracked.push(`var observed${j} = buffers.tracked[${w}];`);

    // Storage writes the source that finds a record. The walk only names its locals.
    const c = `c${j}`;
    const packed =
      traitCtx.storage === 'table'
        ? compileTableCursor(j, `s${j}`, c, `r${j}`, binding.instances[j])
        : undefined;
    const cursor = traitCtx.cursor;
    if (cursor !== undefined) {
      const source = packed ? packed.source! : cursor.compile(c, `s${j}`);
      if (source.hoist) hoist.push(source.hoist);
      if (packed) table.push(packed.column);
      else {
        rebind.push(source.bind);
        pools.push(j);
        rebindPooled.push(cursor.compilePool(c, `s${j}`, `k${j}`));
      }
      args.push(c);
      const pair = `cursors[${j}]`;
      // A read cursor has no setters and no change flag.
      if (w === -1) {
        hoist.push(`var ${c} = ${pair}.read; ${source.init}`);
        seek.push(source.seek);
        continue;
      }
      plainCursors.push(`var ${c} = ${pair}.plain; ${source.init}`);
      // The flag is lowered here and again whenever it is found raised, so a row nobody wrote
      // stores nothing.
      tracked.push(
        `var ${c} = observed${j} ? ${pair}.write : ${pair}.plain; ${source.init} if (observed${j}) ${source.changed} = false;`
      );
      seek.push(source.seek);
      // Every field is written in place, so only the flag is read after the callback.
      detect.push(
        (entity) =>
          `if (observed${j} && ${source.changed}) { ${source.changed} = false; ${record(entity)} }`
      );
      continue;
    }

    // The callback holds the stored value itself and cannot replace it, so there is nothing to
    // write back. A value mutated in place is the same reference, so its snapshot is compared.
    if (packed) {
      table.push(packed.column);
      read.push(packed.read);
    } else if (traitCtx.get === readAoS) {
      const record = compileSparseRecord(j, `s${j}`, `r${j}`);
      rebind.push(record.bind);
      rebindPooled.push(record.bind);
      read.push(record.read);
    } else {
      bind.push(`const g${j} = a[${accessors.length}];`);
      accessors.push(traitCtx.get);
      read.push(`var r${j} = g${j}(ctx, eid, s${j});`);
    }
    args.push(`r${j}`);
    if (w === -1) continue;
    snapshot.push(`if (observed${j}) snapshotAtomic(r${j}, snapshots, ${j});`);
    detect.push(
      (entity) => `if (observed${j} && atomicChanged(r${j}, snapshots[${j}])) ${record(entity)}`
    );
  }

  // Target values are passed as arguments and never enter trait writeback or tracking.
  // Match sets belong to the binding, so shared iterators read them per walk.
  const located = rebind.length > 0 || table.length > 0;
  let traitIndex = 0;
  let self = false;
  let countIndex = false;
  let needsId = accessors.length > 0;
  const projectedArgs = projection.map((part, j) => {
    if (typeof part === 'function' || part.type === 'read') return args[traitIndex++];
    if (part.type === 'row') {
      givesRow = true;
      return 'rn';
    }
    if (part.type === 'archetype') {
      givesArchetype = true;
      return 'tb';
    }
    if (part.type === 'index') {
      // Lists have i already. A walk across tables counts only the rows it visits.
      countIndex = chained;
      return chained ? 'ordinal' : 'i';
    }
    if (part.type === 'self') {
      self = true;
      return 'entity';
    }
    if (part.type === 'globalAbsent' || part.type === 'global' || part.type === 'globalRead') {
      // Whether the world holds the trait is asked of its row for a table trait and of its
      // entity id for any other.
      const instance = `instances[${j}]`;
      if (part.instance.splits) tabled = true;
      else paged = true;
      const held = compileHoldsTrait(instance, part.instance.splits, 'ga', 'gp', 'go');
      gates.push(part.type === 'globalAbsent' ? `if (${held})` : `if (!(${held}))`);
      if (part.type === 'globalAbsent') return '';
      const { cursor, type, storage } = part.instance.context;
      const once = part.type === 'globalRead';
      // A tag has no value, so it gates the walk and adds no argument.
      if (type === 'tag') return '';
      if (cursor === undefined) {
        // A trait without columns hands over its stored value. A change observer has it compared
        // after the walk, and a value only read is never compared.
        globals.push(
          `var gf${j} = ${instance}.context.get, gv${j} = (buffers.globals[${j}] = gf${j}(ctx, index, ${instance}.store));`
        );
        if (!once) {
          globals.push(
            `var gk${j} = ${instance}.watched; if (gk${j}) snapshotAtomic(gv${j}, buffers.atomicSnapshots, buffers.binding.traits.length + ${j});`
          );
          globalFlush.push(`if (gk${j}) commitAtomicGlobal(ctx, ${instance}, buffers, ${j});`);
        }
        return `gv${j}`;
      }
      // The world's row is in its archetype for a table trait and at its entity id for any other.
      const c = `gc${j}`;
      const page = storage === 'table' ? 'ga' : 'gp';
      const offset = storage === 'table' ? 'gr' : 'go';
      if (storage === 'table') tabled = true;
      else paged = true;
      // A read world trait is copied out once, so its fields are values the walk already holds.
      if (once) {
        globals.push(`var ${c} = buffers.globals[${j}], gs${j} = instances[${j}].store;`);
        globalBind.push(cursor.compileCopy(c, `gs${j}`, page, offset));
        return c;
      }
      // The world's row is bound once and its fields are written in place like any other row.
      const source = cursor.compile(c, `gs${j}`, page, offset);
      globals.push(
        `var ${c} = buffers.globals[${j}], gs${j} = instances[${j}].store; ${source.hoist} ${source.init}`
      );
      globalBind.push(`${source.bind} ${source.changed} = false; ${source.seek}`);
      globalFlush.push(`if (${source.changed}) commitGlobal(ctx, instances[${j}]);`);
      return c;
    }
    // A walk that knows the page of each entity takes a page of targets once for all of them.
    // A walk of rows does, so a scope with rows always reads its targets by page.
    const byPage = located || chained;
    if (!byPage) needsId = true;
    hoist.push(`var rt${j} = instances[${j}].relationTargets${byPage ? `, rp${j}` : ''};`);
    hoist.push(`var re${j} = emptyTargetPage(instances[${j}]);`);
    const page = `(rt${j}[${byPage ? 'pg' : 'eid >>> 10'}] ?? re${j})`;
    if (byPage) {
      rebind.push(`rp${j} = ${page};`);
      rebindPooled.push(`rp${j} = ${page};`);
    }
    const slot = byPage ? `rp${j}[off]` : `${page}[eid & 1023]`;
    // The walk's defer scope keeps every target list as it is, so the stored value is passed as is.
    // Like a trait, a pair the scope does not require is whatever its storage holds.
    if (part.type === 'slot') return slot;
    hoist.push(`var ts${j} = buffers.targetSnapshots[${j}];`);
    hoist.push(`var tf${j} = buffers.binding.targets[${j}];`);
    return `filterTargetSnapshot(${slot}, ts${j}, tf${j})`;
  });

  // World traits are read before the first row. A walk whose world lacks a required one or holds
  // a forbidden one returns with no row walked and its caller ends it as usual, and so does the
  // walk of a destroyed world. A plain walk hands back nothing and a tracked one reports no
  // changes. A tag and a trait with columns are read by code written into the walk, with no
  // call. V8 has one budget for what it inlines into a walk, and a call here would be inlined
  // ahead of the callback's own calls and leave less of it for them.
  if (tabled || paged) {
    const row = tabled ? `${compileRowLookup('ctx.archetypes.rows')} var ga = p, gr = o;` : '';
    const page = paged ? 'var gp = index >>> 10, go = index & 1023;' : '';
    gates[0] = `var index = gw & ${ENTITY_ID_MASK}; ${row} ${page} ${gates[0]}`;
    gates.unshift('var gw = ctx.worldEntity; if (gw === null)');
    globals.push(...globalBind);
  }
  if (countIndex) globals.push('var ordinal = 0;');
  // The Row term hands over the row as it is and the Archetype term the handle of the run, which is
  // read once for all its rows.
  const placed = givesRow || givesArchetype;
  if (givesArchetype) globals.push('var tb;');
  const archetypeOfRun = givesArchetype ? 'tb = readArchetype(ctx, pg);' : '';
  const rowOfRun = givesRow ? 'var rn = row;' : '';
  // A walk by entity finds the row by its id. It reads the handle again when the entity belongs
  // to a different archetype.
  const rowsOfEntities = placed
    ? `var rwp = ctx.archetypes.rows${givesArchetype ? ', rwa = 0' : ''};`
    : '';
  const rowOfEntity = placed
    ? `${compileRowLookup('rwp', `entity & ${ENTITY_ID_MASK}`, 'rwi', 'rn')}
      ${givesArchetype ? 'if (rwi !== rwa) tb = readArchetype(ctx, (rwa = rwi));' : ''}`
    : '';
  const begin = (kind: CursorKind, rows = rowsOfEntities) => {
    const miss = kind === 'write' ? 'return 0;' : 'return;';
    return [...gates.map((gate) => `${gate} ${miss}`), ...globals, rows].join('\n    ');
  };
  // A world trait the walk wrote is published once, after the last row.
  const finish = globalFlush.join('\n    ');
  // A defer scope keeps every row's entity, traits and pairs alive until the walk ends.
  const setup = (kind: CursorKind) => `
    var cursors = buffers.cursors;
    ${hoist.join('\n    ')}
    ${kind === 'plain' ? plainCursors.join('\n    ') : ''}`;
  // Each trait is passed as its own argument, so the values stay in registers.
  const call = `callback(${projectedArgs.filter(Boolean).join(', ')});`;
  // The step for one entity is the same under every loop. An observed walk adds what runs before
  // and after the callback.
  const step = (kind: CursorKind, row: string, entity = 'entity') => `
      ${seek.join('\n      ')}
      ${read.join('\n      ')}
      ${row}
      ${kind === 'write' ? snapshot.join('\n      ') : ''}
      ${call}
      ${countIndex ? 'ordinal++;' : ''}
      ${kind === 'write' ? detect.map((emit) => emit(entity)).join('\n      ') : ''}`;

  const loop = (body: string, observed = false) => {
    if (table.length > 0) return compileTableLoop(table, rebind, body, requiredTables);
    if (rebind.length > 0) return compileSparseLoop(rebind.join(' '), body);
    return `
    for (var i = 0; i < length; i++) {
      ${self || placed || needsId || observed ? 'var entity = entities[i];' : ''}
      ${needsId ? `var eid = entity & ${ENTITY_ID_MASK};` : ''}
      ${body}
    }`;
  };
  // A guarded step ends the walk when it throws, so the caller needs no try block. Around the
  // whole walk a try keeps V8 from moving checks and loads out of the loop once the walk is
  // inlined. Around one step it costs nothing.
  const guard = (body: string) => `try {${body}
      } catch (error) { endEach(ctx, buffers); throw error; }`;

  const rowed = chained && accessors.length === 0;
  const plain = step('plain', rowOfEntity);
  const observed = step('write', rowOfEntity);
  const tracking = `${tracked.join(' ')}
    var snapshots = buffers.atomicSnapshots, changedEntities = buffers.changes;
    var changedTraits = buffers.changeTraits, changed = 0;`;
  // A scope with rows is walked row by row. A table trait is read from its column in the row's
  // archetype and a trait stored by entity id from the row's entity. Marks limit the walk to the
  // rows the scope's test of traits held by entity id asks for. Any other sequence is walked by
  // entity, with the loop above.
  const marks = chained && binding.filter !== null ? compileMarkedRows(binding.filter) : null;
  // The plain walk of rows marks its traits as possibly written when it is done, so whoever
  // started it has only the scope to close. A walk that may write also takes its step of the
  // world's schedule here, as endEach does for every other walk.
  const round = `if (ctx.deferDepth === 1) {
        var stepped = buffers.binding;
        if (stepped.round === ctx.round) ctx.round++;
        stepped.round = ctx.round;
      }`;
  const written = `for (var w = 0; w < walked.length; w++) walked[w].version++;
      ${binding.written.length > 0 ? round : ''}`;
  // A walk of rows whose entities lie scattered over pages of ids changes page at nearly every
  // row, and a trait stored by entity id then has its columns stored into its cursor each time.
  // The pooled walk keeps a cursor for each page instead and only takes the page's cursor. With
  // few page changes that is the slower of the two, so both count their changes and hand the
  // buffers the other walk when the count says so.
  const swaps = pools.length > 0;
  const turn = 'turns = (turns + 1) | 0;';
  const turned = marks === null ? 'first' : 'ordinal';
  const runLoop = (kind: CursorKind, binds: string[]) => {
    // A tracked walk that needs no entity otherwise reads it only after a write.
    const handles = self || binds.length > 0 ? 'row' : kind === 'write' ? 'run' : 'none';
    // With marks, the page switch test needs the number visited. Reuse Index when requested.
    const count = kind === 'plain' && swaps && marks !== null && !countIndex;
    let body = step(kind, rowOfRun, handles === 'row' ? 'entity' : 'members[row]');
    if (count) body += 'ordinal++;';
    const loop = compileTableRunLoop(table, binds, body, marks, handles, archetypeOfRun);
    return count ? `var ordinal = 0; ${loop}` : loop;
  };
  const dense = (kind: CursorKind) => `function bind_${kind}(buffers, stores) {
    ${setup(kind)}
    ${kind === 'plain' ? 'var walked = buffers.binding.written, pooled;' : ''}
    return function dense(ctx, callback, runs) {
      ${begin(kind, '')}
      ${kind === 'write' ? tracking : swaps ? 'var turns = 0;' : ''}
      ${runLoop(kind, kind === 'plain' && swaps ? [turn, ...rebind] : rebind)}
      ${finish}
      ${kind === 'write' ? 'return changed;' : written}
      ${kind === 'plain' && swaps ? `if ((turns << 2) > ${turned}) buffers.dense = (pooled ??= bind_pooled(buffers, stores, dense));` : ''}
    }
  }`;
  // The lists of cursors grow with the world's pages before the loop, which holds no call.
  const densePooled = () => `function bind_pooled(buffers, stores, single) {
    ${setup('plain')}
    var walked = buffers.binding.written;
    ${pools.map((j) => `var k${j} = [], K${j} = c${j}.constructor;`).join(' ')}
    return function dense(ctx, callback, runs) {
      ${begin('plain', '')}
      var turns = 0;
      ${pools
        .map(
          (j) => `for (var q = k${j}.length; q < ctx.pageLimit; q++) k${j}.push(new K${j}());
      var c${j} = k${j}[0];`
        )
        .join('\n      ')}
      ${runLoop('plain', [turn, ...rebindPooled])}
      ${finish}
      ${written}
      if ((turns << 3) < ${turned}) buffers.dense = single;
    }
  }`;
  // A selection stored by entity id alone can also be walked a page of ids at a time, from the
  // list of a page's entities and their slots. The bind then runs once per page, where the walk
  // of rows runs it whenever the next row's entity is on another page. A page whose ids follow
  // one another is walked as a count from its first slot.
  const byPage = rowed && table.length === 0 && rebind.length > 0;
  const pages = `function bind_pages(buffers, stores) {
    ${setup('plain')}
    var walked = buffers.binding.written;
    return function pages(ctx, callback, layout) {
      ${begin('plain')}
      var offsets = layout.offsets, ids = layout.pageIds;
      ${self || placed ? 'var members = layout.entities;' : ''}
      var starts = layout.pageStarts, counts = layout.pageCounts, firsts = layout.pageFirsts;
      for (var p = 0, total = layout.pageCount; p < total; p++) {
        var pg = ids[p], i = starts[p], end = i + counts[p], shift = firsts[p] - i;
        ${rebind.join(' ')}
        if (firsts[p] >= 0) {
          ${compileRowBlocks('i', 'i', 'end', `${self || placed ? 'var entity = members[i];' : ''} var off = (i + shift) | 0; ${plain}`)}
        } else {
          ${compileRowBlocks('i', 'i', 'end', `${self || placed ? 'var entity = members[i];' : ''} var off = offsets[i]; ${plain}`)}
        }
      }
      ${finish}
      ${written}
    }
  }`;
  // A selection of whole columns can also be handed to a kernel, which is the loop over the rows
  // of one run written against the columns themselves. It is called once for a run, so nothing
  // rests on V8 inlining a callback into the walk.
  const columnar =
    rowed &&
    requiredTables &&
    traits.length > 0 &&
    table.length === traits.length &&
    projection.every(
      (part) =>
        typeof part === 'function' ||
        part.type === 'read' ||
        part.type === 'self' ||
        part.type === 'global' ||
        part.type === 'globalRead' ||
        part.type === 'globalAbsent'
    );
  // The kernel takes what the callback takes, with a table's columns where a record would be
  // and the entities of the table where the entity would be.
  let column = 0;
  const kernelArgs = projection.map((part, j) => {
    if (typeof part !== 'function' && part.type === 'self') return 'ctx.archetypes.byId[pg].entities';
    if (typeof part !== 'function' && part.type !== 'read') return projectedArgs[j];
    const k = column++;
    return `kp${k}[pg]`;
  });
  const enter = (range: string) => `kernel(${kernelArgs.filter(Boolean).join(', ')}, ${range});`;
  // A kernel that walks other tables at each row takes a few rows at a time. V8 then enters it often
  // enough to compile it from its start, where one long call is compiled from inside its loops.
  const span = `var inner = buffers.inner, step = inner === undefined ? limit : 4;
        for (var at = start; at < limit; at += step)
          ${enter('at, at + step < limit ? at + step : limit, tested, inner')}`;
  // V8 only drops the checks of a loop over a typed column when the column is a constant to it, so
  // a large table gets a walk of its own. The rows go to the kernel in blocks, since V8 compiles
  // one long call from inside its loop. A table replaces its typed columns together as it grows,
  // so one stands for all.
  const typed = columnar && marks === null ? findTypedField(binding.instances) : undefined;
  const own = kernelArgs.filter((arg) => arg && !arg.startsWith('kp'));
  const blocks =
    typed &&
    `var walk = limit - start < 256 ? undefined
          : findTableWalk(kernel, kp${typed.trait}[pg][${typed.key}], [${traits.map((_, j) => `kp${j}`).join(', ')}], pg);
        for (var at = start; at < limit; at += 1024) {
          var stop = at + 1024 < limit ? at + 1024 : limit;
          if (walk === undefined) ${enter('at, stop, tested')}
          else walk(${[...own, 'at, stop, tested'].join(', ')});
        }`;
  const columns = (
    name: string,
    find: string,
    run: string
  ) => `function bind_${name}(buffers, stores) {
    var walked = buffers.binding.written;
    var tested = [];
    ${traits.map((_, j) => `var kp${j} = stores[${j}][$pages] ?? stores[${j}];`).join(' ')}
    return function ${name}(ctx, kernel, runs) {
      ${begin('plain', '')}
      var first = 0, tests = buffers.tests;
      for (var r = 0; r < runs.length; r += 3) {
        var pg = runs[r], start = runs[r + 1], end = runs[r + 2], limit = start + end - first;
        first = end;
        ${find}
        if (tests !== undefined) readRowMarks(ctx, tests, pg, tested);
        ${run}
      }
      ${finish}
      ${written}
    }
  }`;
  // A kernel of a query that filters its rows takes them as words of marks. Each word stands for
  // 32 rows and comes with the first of them, and a word with no row in the walk is left out.
  // Going through bits costs the same however the rows lie, where a loop over each stretch of
  // rows would be left at every gap. A table whose rows all pass gives full words.
  const word = 'words[n] = w << 5; words[n + 1] = word; n = (n + 2) | 0;';
  const passing = `var words = buffers.words, n = 0;
        if (words.length < (limit >>> 4) + 2) words = buffers.words = new Int32Array((limit >>> 3) + 2);
        ${
          marks === null
            ? `for (var w = start >>> 5, w1 = (limit - 1) >>> 5; w <= w1; w = (w + 1) | 0) {
          var word = -1;
          if (w === start >>> 5) word &= -1 << (start & 31);
          if (w === w1) word &= -1 >>> (31 - ((limit - 1) & 31));
          ${word}
        }`
            : `${marks.bind}
        ${marks.words(`if (word !== 0) { ${word} }`)}
        if (n === 0) continue;`
        }`;
  const bound = (kind: CursorKind) =>
    `(buffers.${kind === 'plain' ? 'dense' : 'denseTracked'} ??= bind_${kind}(buffers, stores))`;
  // A callback that throws ends the walk, and so does a subscriber told of a world trait.
  const ended = finish && guard(finish);
  const each = setup('plain') + begin('plain') + loop(guard(plain)) + ended;
  // The walk of a scope with rows goes through the lists its supplier put in the buffers. Rows
  // that lie in runs come as the one list there is and are walked as rows, through guardWalk,
  // which ends the walk when the callback throws. Any other lists are walked by entity, in one
  // loop that reads the world traits once for them all.
  const several = `if (count === 0) return;
    ${
      rowed
        ? `var runs = buffers.listRuns[0];
    if (runs) { guardWalk(${bound('plain')}, ctx, callback, runs, buffers); return; }`
        : ''
    }
    ${setup('plain')}
    ${begin('plain')}
    var all = buffers.lists, lens = buffers.lengths;
    for (var n = 0; n < count; n++) {
      var entities = all[n], length = lens[n];
      ${loop(guard(plain))}
    }
    ${ended}`;
  const track =
    setup('write') + begin('write') + tracking + loop(observed, true) + finish + 'return changed;';
  // The same lists with a change observer. The changes of every list are counted together.
  const tracks = `if (count === 0) return 0;
    ${
      rowed
        ? `var runs = buffers.listRuns[0];
    if (runs) return callTrackWalk(${bound('write')}, ctx, callback, runs);`
        : ''
    }
    ${setup('write')}
    ${begin('write')}
    ${tracking}
    var all = buffers.lists, lens = buffers.lengths;
    for (var n = 0; n < count; n++) {
      var entities = all[n], length = lens[n];
      ${loop(observed, true)}
    }
    ${finish}
    return changed;`;

  return compileFunction(
    'a',
    'instances',
    'snapshotAtomic',
    'atomicChanged',
    'filterTargetSnapshot',
    'emptyTargetPage',
    'endEach',
    'guardWalk',
    'callTrackWalk',
    'readArchetype',
    'commitGlobal',
    'commitAtomicGlobal',
    '$pages',
    'readRowMarks',
    'findTableWalk',
    `
  // iterators ${iteratorSerial++}
  ${bind.join('\n  ')}
  ${rowed ? dense('plain') + dense('write') : ''}
  ${rowed && swaps ? densePooled() : ''}
  ${byPage ? pages : ''}
  ${columnar && marks === null ? columns('columns', '', span) : ''}
  ${blocks ? columns('typed', '', blocks) : ''}
  ${columnar ? columns('marked', passing, enter('words, n, tested')) : ''}
  return {
    each: function each(ctx, entities, length, callback, buffers, stores) {${each}},
    track: function track(ctx, entities, length, callback, buffers, stores) {${track}},
    lists: ${chained ? `function lists(ctx, count, callback, buffers, stores) {${several}}` : 'undefined'},
    tracks: ${chained ? `function tracks(ctx, count, callback, buffers, stores) {${tracks}}` : 'undefined'},
    bind: ${rowed ? 'bind_plain' : 'undefined'},
    ranged: ${rowed},
    bindPages: ${byPage ? 'bind_pages' : 'undefined'},
    columns: ${columnar && marks === null ? 'bind_columns' : 'undefined'},
    typed: ${blocks ? 'bind_typed' : 'undefined'},
    marked: ${columnar ? 'bind_marked' : 'undefined'},
  };`
  )(
    accessors,
    // Relation and world trait instances by projection position, so the hoists read storage
    // with one load.
    projection.map((part) => ('instance' in part ? part.instance : undefined)),
    snapshotAtomic,
    atomicChanged,
    filterTargetSnapshot,
    emptyTargetPage,
    endEach,
    guardWalk,
    callTrackWalk,
    readArchetype,
    commitGlobal,
    commitAtomicGlobal,
    $pages,
    readRowMarks,
    blocks && createTableWalks(kernelArgs, own)
  ) as ViewIterators;
}

/** The first field of a walk whose column is typed, by the place of its trait. */
function findTypedField(instances: TraitInstance[]) {
  for (let trait = 0; trait < instances.length; trait++) {
    const schema = instances[trait].schema as Record<string, unknown>;
    for (const key in schema) {
      if (schema[key] instanceof NumericField) return { trait, key: JSON.stringify(key) };
    }
  }
}

// Fields of these are written once, where a table writes its own again as it grows. V8 can then
// take them for constants, and a kernel meets one shape however many tables have a walk.
class FixedColumns {}

type TableWalk = (...args: unknown[]) => void;

/**
 * Finds the walk a kernel has of one table, which holds the columns and hands them to the kernel.
 * It is made once the table has kept its columns for a while, and goes with them. Each is compiled
 * from a source of its own, since V8 shares what it learned between functions of one source and
 * then takes nothing in them as constant.
 */
function createTableWalks(kernelArgs: string[], own: string[]) {
  const kernels = new WeakMap<Callback, WeakMap<object, { count: number; walk?: TableWalk }>>();
  const columns: string[] = [];
  const args = kernelArgs
    .filter(Boolean)
    .map((arg) => (own.includes(arg) ? `a${own.indexOf(arg)}` : `kp${columns.push(arg) - 1}`));
  const source = `const [${columns.map((_, k) => `kp${k}`).join(', ')}] = columns;
    return function walk(${[...own.map((_, i) => `a${i}`), 'from, to, tested'].join(', ')}) {
      kernel(${args.join(', ')}, from, to, tested);
    };`;
  return (kernel: Callback, key: object, pages: object[][], pg: number) => {
    let walks = kernels.get(kernel);
    if (walks === undefined) kernels.set(kernel, (walks = new WeakMap()));
    const kept = walks.get(key);
    if (kept === undefined) walks.set(key, { count: 0, walk: undefined });
    else if (kept.walk === undefined && ++kept.count === 64) {
      const make = compileFunction('kernel', 'columns', `// walk ${iteratorSerial++}\n${source}`);
      const held = pages.map(({ [pg]: page }) =>
        Array.isArray(page) ? page : Object.assign(new FixedColumns(), page)
      );
      kept.walk = make(kernel, held) as TableWalk;
    }
    return kept?.walk;
  };
}

/** Publishes a world trait a walk wrote through its cursor. */
function commitGlobal(ctx: WorldContext, instance: TraitInstance) {
  notifyTraitChanged(ctx, ctx.worldEntity!, instance);
}

/** Publishes a stored world value a walk mutated in place. */
function commitAtomicGlobal(
  ctx: WorldContext,
  instance: TraitInstance,
  buffers: IterationBuffers,
  slot: number
) {
  const snapshots = buffers.atomicSnapshots;
  const changed = atomicChanged(
    buffers.globals[slot],
    snapshots[buffers.binding!.traits.length + slot]
  );
  clearAtomicSnapshots(snapshots);
  if (changed) notifyTraitChanged(ctx, ctx.worldEntity!, instance);
}

/**
 * Runs a walk of runs and ends it when the callback throws. A loop that V8 inlines under a try
 * keeps its checks and loads inside the loop, which makes a tight walk more than twice as slow,
 * so the walk has to stay a call from here. V8 inlines a call only while it has seen a single
 * target there, and the calls below this function show it two before any walk runs. V8 starts
 * recording what a call site sees after a function has run about eight times, so they repeat
 * well past that.
 */
export function guardWalk<R>(
  walk: (ctx: WorldContext, callback: Callback, rows: R) => void,
  ctx: WorldContext,
  callback: Callback,
  runs: R,
  buffers: IterationBuffers
) {
  try {
    return walk(ctx, callback, runs);
  } catch (error) {
    endEach(ctx, buffers);
    throw error;
  }
}
for (let i = 0; i < 32; i++) {
  guardWalk(
    (i & 1 ? function first() {} : function second() {}) as DenseWalk<void>,
    undefined!,
    undefined!,
    undefined!,
    undefined!
  );
}

/** Keeps tracked row walks out of the surrounding try block so V8 hoists loop invariants. */
function callTrackWalk(
  walk: DenseWalk<number>,
  ctx: WorldContext,
  callback: Callback,
  runs: number[]
) {
  return walk(ctx, callback, runs);
}
for (let i = 0; i < 32; i++) {
  callTrackWalk(
    i & 1
      ? function first() {
          return 0;
        }
      : function second() {
          return 0;
        },
    undefined!,
    undefined!,
    undefined!
  );
}

/** Copies only the targets inside the pair's target query, so the callback sees what matched. */
function filterTargetSnapshot(
  targets: readonly Entity[],
  snapshot: Entity[],
  matches: SparseSet
): Entity[] {
  let length = 0;
  for (let i = 0; i < targets.length; i++) {
    const target = targets[i];
    if (matches.has(target)) snapshot[length++] = target;
  }
  if (snapshot.length !== length) trimTargetSnapshot(snapshot, length);
  return snapshot;
}

/** Popping keeps the backing store, which a length write would release. */
function trimTargetSnapshot(snapshot: Entity[], length: number) {
  while (snapshot.length > length) snapshot.pop();
}

// hasOwnProperty.call inside for-in hits a V8 fast path that Object.hasOwn does not.
function snapshotAtomic(value: any, snapshots: IterationBuffers['atomicSnapshots'], index: number) {
  if (typeof value !== 'object' || value === null) return;
  const snapshot = (snapshots[index] ??= { keys: [], values: [], count: 0 });
  let count = 0;
  for (const key in value) {
    if (!Object.prototype.hasOwnProperty.call(value, key)) continue;
    snapshot.keys[count] = key;
    snapshot.values[count++] = value[key];
  }
  snapshot.count = count;
}

function atomicChanged(value: any, snapshot: IterationBuffers['atomicSnapshots'][number]) {
  if (typeof value !== 'object' || value === null) return false;
  let count = 0;
  for (const key in value) {
    if (!Object.prototype.hasOwnProperty.call(value, key)) continue;
    let index = count++;
    if (snapshot.keys[index] !== key) {
      index = snapshot.keys.indexOf(key);
      if (index === -1 || index >= snapshot.count) return true;
    }
    if (value[key] !== snapshot.values[index]) return true;
  }
  return count !== snapshot.count;
}

/**
 * The each walk when a change observer may have appeared. A walk that finds nothing tracked
 * records the world's tracking revision on the binding, so later walks skip this check until
 * an observer is added. Kept apart so each itself holds no try block.
 */
export function walkDetecting(
  ctx: WorldContext,
  binding: ViewBinding,
  entities: Entity[],
  length: number,
  callback: Callback,
  buffers: IterationBuffers
) {
  const { written, stores } = binding;
  const iterators = buffers.iterators!;
  if (!trackTraits(written, buffers.tracked)) {
    binding.untracked = ctx.trackingRevision;
    // The untracked walk ends itself when the callback throws.
    iterators.each(ctx, entities, length, callback, buffers, stores);
    endEach(ctx, buffers);
    return;
  }
  try {
    reserveChanges(buffers, length * written.length);
    const changed = iterators.track(ctx, entities, length, callback, buffers, stores);
    // The loop has read its last row, so a row that leaves now can edit the list in place.
    releaseWalkReader(buffers);
    reportChanges(ctx, binding, buffers, changed);
  } finally {
    clearAtomicSnapshots(buffers.atomicSnapshots);
    endEach(ctx, buffers);
  }
}

/**
 * The each walk of a sequence that lies in several lists, which its supplier has put in the
 * buffers with the runs of each. One compiled loop goes through them all.
 */
export function walkLists(
  ctx: WorldContext,
  binding: ViewBinding,
  count: number,
  callback: Callback,
  buffers: IterationBuffers
) {
  if (binding.untracked !== ctx.trackingRevision && trackTraits(binding.written, buffers.tracked)) {
    trackLists(ctx, binding, count, callback, buffers);
    return;
  }
  binding.untracked = ctx.trackingRevision;
  // The untracked walk ends itself when the callback throws.
  buffers.iterators!.lists!(ctx, count, callback, buffers, binding.stores);
  endEach(ctx, buffers);
}

/** The same walk with a change observer. Changes are reported once every list is walked. */
function trackLists(
  ctx: WorldContext,
  binding: ViewBinding,
  count: number,
  callback: Callback,
  buffers: IterationBuffers
) {
  try {
    let rows = 0;
    for (let n = 0; n < count; n++) rows += buffers.lengths[n];
    reserveChanges(buffers, rows * binding.written.length);
    const changed = buffers.iterators!.tracks!(ctx, count, callback, buffers, binding.stores);
    reportChanges(ctx, binding, buffers, changed);
  } finally {
    clearAtomicSnapshots(buffers.atomicSnapshots);
    endEach(ctx, buffers);
  }
}

/** Makes room to note a write of every written trait at every row of a walk. */
function reserveChanges(buffers: IterationBuffers, count: number) {
  if (buffers.changes.length >= count) return;
  let capacity = 64;
  while (capacity < count) capacity *= 2;
  buffers.changes = new Int32Array(capacity);
  buffers.changeTraits = new Uint16Array(capacity);
}

/**
 * Tells of the writes a walk noted. The walk's defer scope has kept every trait where it was, so
 * an entity of a scope that requires each written trait still holds the one it wrote.
 */
function reportChanges(
  ctx: WorldContext,
  binding: ViewBinding,
  buffers: IterationBuffers,
  changed: number
) {
  if (changed === 0) return;
  const { scope, written } = binding;
  let held = scope !== null && !scope.isTracking;
  for (let i = 0; held && i < written.length; i++) held = requiresTrait(scope!.masks, written[i]);
  notifyWalkChanges(
    ctx,
    buffers.changes,
    buffers.changeTraits,
    binding.instances,
    written,
    changed,
    held
  );
}

/**
 * Says whether anyone observes a trait the walk writes. A walk that finds none records the
 * world's tracking revision, so later walks skip the check until an observer is added.
 */
export function observesWalk(ctx: WorldContext, binding: ViewBinding, buffers: IterationBuffers) {
  if (binding.untracked === ctx.trackingRevision) return false;
  if (trackTraits(binding.written, buffers.tracked)) return true;
  binding.untracked = ctx.trackingRevision;
  return false;
}

/**
 * Ends an each walk and returns its buffers to their pool. The untracked walk calls it when a
 * callback throws, and whoever started that walk calls it when it returns. Changes are reported
 * before the deferred structural changes apply.
 */
export function endEach(ctx: WorldContext, buffers: IterationBuffers) {
  const { guard, pool } = buffers;
  if (guard) {
    guard.iterating--;
    releaseWalkReader(buffers);
    buffers.guard = null;
  }
  const binding = buffers.binding!;
  bumpVersions(binding.written);
  // A walk that may write is a step of the world's schedule, and a round ends when a step comes
  // round again. A walk inside another walk, a hook or a defer scope is part of that one's step.
  if (binding.written.length !== 0 && ctx.deferDepth === 1) {
    if (binding.round === ctx.round) ctx.round++;
    binding.round = ctx.round;
  }
  pool.walkDepth--;
  endDefer(ctx);
}

/**
 * A guarded walk stops counting as a reader of its sequence. The count is only its own to lower
 * while the sequence still holds the array it read. A change that moved the sequence to a fresh
 * array has already let every reader go.
 */
function releaseWalkReader(buffers: IterationBuffers) {
  const source = buffers.source;
  if (source === null) return;
  if (source.dense === buffers.reading) buffers.guard!.readers--;
  buffers.source = null;
  buffers.reading = null;
}

/**
 * Ends a walk of rows that took no guard. The walk has marked its own traits as written, so the
 * buffers go back to their pool and the scope closes.
 */
export function endRowWalk(ctx: WorldContext, buffers: IterationBuffers) {
  buffers.pool.walkDepth--;
  endDefer(ctx);
}

/**
 * Marks every trait the walk may have written. Version readers have no change events to rely
 * on, and a nested read may cache an order before the walk's last write, so this runs after it.
 */
function bumpVersions(instances: TraitInstance[]) {
  for (let i = 0; i < instances.length; i++) instances[i].version++;
}

function addIterationBuffers(pool: IterationBufferPool): IterationBuffers {
  return (pool.walkBuffers[pool.walkDepth - 1] = {
    binding: undefined,
    built: -1,
    dense: undefined,
    denseTracked: undefined,
    paged: undefined,
    columns: undefined,
    typed: undefined,
    marked: undefined,
    words: new Int32Array(0),
    tests: undefined,
    inner: undefined,
    cursors: [],
    targetSnapshots: [],
    globals: [],
    iterators: undefined,
    tracked: [],
    atomicSnapshots: [],
    noEntities: [],
    changes: new Int32Array(0),
    changeTraits: new Uint16Array(0),
    pool,
    guard: null,
    source: null,
    reading: null,
    lists: [],
    lengths: [],
    listRuns: [],
  });
}

/**
 * Each active walk checks out its own buffers, which go back to the pool they came from. A pool
 * that belongs to one binding keeps its prepared cursors. Views that share the world pool may
 * need to rebind its buffers.
 */
export function takeIterationBuffers(
  pool: IterationBufferPool,
  binding: ViewBinding
): IterationBuffers {
  if (binding.epoch !== storageEpoch) refreshViewBinding(binding);
  let buffers = pool.walkBuffers[pool.walkDepth++];
  // A walk nested deeper than any before it gets a new set, which is rare and a call.
  if (buffers === undefined) buffers = addIterationBuffers(pool);
  if (buffers.binding !== binding || buffers.built !== binding.built) {
    prepareIterationBuffers(buffers, binding);
  }
  return buffers;
}

/**
 * Prepares buffers for a projection. Cursors already created for the same trait are kept. A
 * binding that arrives without iterators compiles its own, since every generated function with
 * the same source would otherwise share one feedback vector and its callback site would turn
 * megamorphic across queries. Relation lists share one set per projection.
 */
function prepareIterationBuffers(buffers: IterationBuffers, binding: ViewBinding) {
  const { traits, projection } = binding;
  // Buffers prepared for an earlier build of a binding hold cursors and walks for where its
  // traits were stored then. A binding that was not built again keeps the walk it bound, since
  // V8 only treats what a walk closes over as constant while the walk is bound once.
  if (buffers.built !== binding.built) {
    buffers.built = binding.built;
    buffers.binding = undefined;
    buffers.iterators = undefined;
  }
  buffers.dense = undefined;
  buffers.denseTracked = undefined;
  buffers.paged = undefined;
  buffers.columns = undefined;
  buffers.typed = undefined;
  buffers.marked = undefined;
  const cursors = buffers.cursors;
  const prepared = buffers.binding?.traits;
  if (buffers.iterators !== undefined && sameParams(buffers.binding!.projection, projection)) {
    buffers.binding = binding;
    return;
  }
  for (let i = 0; i < traits.length; i++) {
    const trait = traits[i];
    if (prepared?.[i] === trait) continue;
    cursors[i] = binding.instances[i].context.cursor?.create();
  }
  cursors.length = traits.length;
  buffers.globals.length = 0;
  for (let i = 0; i < projection.length; i++) {
    const part = projection[i];
    if (typeof part === 'function') continue;
    if (part.type === 'filter') buffers.targetSnapshots[i] ??= [];
    else if (part.type === 'global') {
      buffers.globals[i] = part.instance.context.cursor?.createFixed();
    } else if (part.type === 'globalRead') {
      buffers.globals[i] = part.instance.context.cursor?.createCopy();
    }
  }
  buffers.binding = binding;
  buffers.iterators = binding.iterators ??=
    binding.scope === null ? ensureListIterators(binding) : compileViewIterators(binding);
}

/** Only tracked walks take atomic snapshots, so only they drop the user objects held in them. */
function clearAtomicSnapshots(snapshots: IterationBuffers['atomicSnapshots']) {
  for (let s = 0; s < snapshots.length; s++) {
    const snapshot = snapshots[s];
    if (snapshot === undefined) continue;
    for (let i = 0; i < snapshot.values.length; i++) {
      const value = snapshot.values[i];
      if (value !== null && (typeof value === 'object' || typeof value === 'function')) {
        snapshot.values[i] = undefined;
      }
    }
  }
}

/** Records which traits have a change observer for this walk. */
function trackTraits(instances: TraitInstance[], tracked: boolean[]) {
  let anyTracked = false;
  for (let i = 0; i < instances.length; i++) {
    const instance = instances[i];
    tracked[i] = instance.watched;
    if (tracked[i]) anyTracked = true;
  }
  return anyTracked;
}
