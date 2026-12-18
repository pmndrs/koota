import {
  $internal,
  createQuery,
  unstable_getWorldColumns,
  type Archetype,
  Not,
  R,
  type QueryParameter,
  type ConfigurableTrait,
  type Entity,
  type Query,
  type Trait,
  type World,
} from '@koota/core';
import { allocBlock, freeBlock, getHeap, onWorldReleased, type Block } from './memory.ts';
import { describeTrap, getModule, register } from './module.ts';
import { getByKey, getFields, getName, readPayload } from './traits.ts';

export type TermDefinition = { access: 'read' | 'write'; trait: Trait } | { access: 'entity' };

export type ParamDefinition =
  | {
      kind: 'query';
      terms: TermDefinition[];
      filters: { kind: 'with' | 'not'; trait: Trait }[];
      lookup?: boolean;
    }
  | { kind: 'resource'; access: 'read' | 'write'; trait: Trait }
  | { kind: 'shared'; name: string }
  | { kind: 'commands' };

export type SystemDefinition = {
  name: string;
  /** Changes when the parameters do. */
  signature: string;
  params: ParamDefinition[];
};

const $system = Symbol('koota.system');

/** A Rust system. Call it with a world, or with a context that holds one, like any TS system. */
export type System = ((ctx: World | { world: World }) => void) & {
  readonly [$system]: SystemState;
};

/** A parameter resolved once per system: the query it runs and the columns it reads. */
type Param =
  | {
      kind: 'query';
      ref: Query<any>;
      /** Traits whose columns fill a row, in term order. */
      selection: QueryParameter[];
      fields: string[][];
      written: Trait[];
      entities: boolean;
      /** Lookup needs an index from handles to table rows. */
      lookup: boolean;
      rowWords: number;
    }
  | { kind: 'resource'; trait: Trait; fields: string[]; write: boolean }
  | { kind: 'shared'; name: string }
  | { kind: 'commands' };

/** What a query parameter holds for one world. */
type Table = Block & {
  /** Each handle changes when the table gains, loses or moves a row. */
  handles: Archetype[];
  /** Entities the table lists. */
  members: number;
};

/** What a system holds for one world: its argument block and one block per parameter. */
type Binding = {
  args: Block;
  /** A table for a query, a command buffer for commands, nothing for a resource. */
  blocks: (Table | undefined)[];
  released: boolean;
};

type SystemState = {
  definition: SystemDefinition;
  label: string;
  params: Param[] | undefined;
  argWords: number;
  /** Keyed by world context, which survives a reset while its storage does not. */
  bindings: WeakMap<object, Binding>;
  generation: number;
  call: ((args: number) => void) | undefined;
  pointer: number;
};

/** Count, entity address, lookup address and lookup mask precede the column addresses. */
const ROW_HEADER = 4;
/** Command words a buffer holds on top of what its system's queries call for. */
const COMMAND_WORDS = 1024;
const DESTROY = 1;
const ADD = 2;
const REMOVE = 3;
const INSERT = 4;
const SPAWN = 5;
/** Words before the commands: how many are written, how many fit, how many were asked for. */
const COMMAND_HEADER = 3;
/** Words of the smallest command: the operation, the entity and a trait key. */
const COMMAND_SIZE = 3;
/** Commands a buffer holds for each entity the system's queries match, before it has to grow. */
const COMMANDS_PER_ENTITY = 4;

/** Bindings by world context, so all of a world's blocks go when it discards its storage. */
const bound = new WeakMap<object, Binding[]>();

function release(binding: Binding) {
  if (binding.released) return;
  binding.released = true;
  freeBlock(binding.args);
  for (const block of binding.blocks) if (block !== undefined) freeBlock(block);
}

onWorldReleased((ctx) => {
  for (const binding of bound.get(ctx) ?? []) release(binding);
  bound.delete(ctx);
  for (const block of scratch.get(ctx)?.values() ?? []) freeBlock(block);
  scratch.delete(ctx);
});

// A world that is collected without being destroyed never reports its release.
const collected = new FinalizationRegistry<Binding>(release);

/** Resolves the system's parameters to queries and column lists. They hold for every world. */
function compile(state: SystemState): Param[] {
  let words = 0;
  const params = state.definition.params.map((param): Param => {
    if (param.kind === 'resource') {
      const fields = getFields(param.trait);
      words += 1 + fields.length;
      return { kind: 'resource', trait: param.trait, fields, write: param.access === 'write' };
    }
    if (param.kind === 'commands') {
      words += 1;
      return { kind: 'commands' };
    }
    if (param.kind === 'shared') {
      words += 1;
      return { kind: 'shared', name: param.name };
    }
    words += 2;
    const data: Trait[] = [];
    const selection: QueryParameter[] = [];
    const written: Trait[] = [];
    for (const term of param.terms) {
      if (term.access === 'entity') continue;
      data.push(term.trait);
      selection.push(term.access === 'read' ? R(term.trait) : term.trait);
      if (term.access === 'write') written.push(term.trait);
    }
    const fields = data.map(getFields);
    return {
      kind: 'query',
      // Data traits come first so their stores line up with the terms.
      ref: createQuery(
        ...data,
        ...param.filters.map((filter) => (filter.kind === 'not' ? Not(filter.trait) : filter.trait))
      ),
      selection,
      fields,
      written,
      entities: param.terms.some((term) => term.access === 'entity'),
      lookup: param.lookup === true,
      rowWords: ROW_HEADER + fields.reduce((sum, names) => sum + names.length, 0),
    };
  });
  state.argWords = words;
  return params;
}

function bind(world: World, state: SystemState): Binding {
  const params = (state.params ??= compile(state));
  const binding: Binding = {
    args: allocBlock(state.argWords * 4),
    blocks: params.map((param) => {
      if (param.kind === 'query') return { address: 0, bytes: 0, handles: [], members: 0 };
      if (param.kind === 'resource' || param.kind === 'shared') return undefined;
      const buffer = allocBlock((COMMAND_HEADER + COMMAND_WORDS) * 4);
      getHeap().u32[(buffer.address >> 2) + 1] = (buffer.bytes >> 2) - COMMAND_HEADER;
      return { ...buffer, handles: [], members: 0 };
    }),
    released: false,
  };
  const ctx = world[$internal];
  let bindings = bound.get(ctx);
  if (bindings === undefined) bound.set(ctx, (bindings = []));
  bindings.push(binding);
  collected.register(world, binding);
  return binding;
}

/** Each descriptor points straight into the columns of one canary table. */
function writeTable(
  param: Extract<Param, { kind: 'query' }>,
  table: Table,
  entries: readonly { table: { columns: unknown }; archetype: Archetype }[]
) {
  const { u32, memory } = getHeap();
  let members = 0;
  let unchanged = table.handles.length === entries.length;
  for (let i = 0; i < entries.length; i++) {
    const handle = entries[i].archetype;
    if (table.handles[i] !== handle) unchanged = false;
    members += handle.count;
  }
  if (unchanged) return;
  table.handles.length = 0;
  const rowWords = entries.length * param.rowWords;
  const entityWords = param.entities ? members : 0;
  // Only Lookup needs a handle index. Keep at least half the slots empty.
  const slots = param.lookup && members ? 2 ** Math.ceil(Math.log2(2 * members)) : 0;
  const bytes = (rowWords + entityWords + slots * 3) * 4;
  if (bytes > table.bytes) {
    freeBlock(table);
    Object.assign(table, allocBlock(bytes));
  }
  let row = table.address >> 2;
  let entities = row + rowWords;
  const lookup = entities + entityWords;
  if (slots) u32.fill(0, lookup, lookup + slots * 3);
  for (const { table: rows, archetype: handle } of entries) {
    // A selection of one trait has its columns in no list.
    const stores = Array.isArray(rows.columns) ? rows.columns : [rows.columns];
    u32[row] = handle.count;
    u32[row + 1] = param.entities ? entities << 2 : 0;
    if (param.entities) {
      u32.set(handle.entities, entities);
      entities += handle.count;
    }
    u32[row + 2] = slots ? lookup << 2 : 0;
    u32[row + 3] = slots - 1;
    if (slots) {
      for (let i = 0; i < handle.count; i++) {
        const entity = handle.entities[i];
        let slot = entity & (slots - 1);
        while (u32[lookup + slot * 3 + 1]) slot = (slot + 1) & (slots - 1);
        const at = lookup + slot * 3;
        u32[at] = entity;
        u32[at + 1] = row << 2;
        u32[at + 2] = i;
      }
    }
    let word = row + ROW_HEADER;
    let columnIndex = 0;
    for (const fields of param.fields) {
      if (!fields.length) continue;
      const store = stores[columnIndex++] as Record<string, ArrayBufferView>;
      for (const field of fields) {
        const column = store[field];
        if (column.buffer !== memory.buffer)
          throw new Error(`Koota: column ${field} is outside Wasm memory.`);
        u32[word++] = column.byteOffset;
      }
    }
    table.handles.push(handle);
    row += param.rowWords;
  }
  table.members = members;
}

/** Brings the argument block up to date with the world and returns its address. */
function prepare(world: World, state: SystemState, binding: Binding): number {
  const { u32 } = getHeap();
  const params = state.params!;
  let word = binding.args.address >> 2;
  for (let i = 0; i < params.length; i++) {
    const param = params[i];
    const block = binding.blocks[i];
    if (param.kind === 'query') {
      const table = block!;
      const entries = world
        .query(param.ref)
        .select(...param.selection)
        .tables();
      writeTable(param, table, entries);
      u32[word++] = entries.length;
      u32[word++] = table.address;
    } else if (param.kind === 'resource') {
      if (!world.has(param.trait)) {
        throw new Error(
          `Koota: system ${state.label} reads ${getName(param.trait)} from the world, which does not hold it. Add it with world.add.`
        );
      }
      const { columns, row } = unstable_getWorldColumns(world[$internal], param.trait);
      const fields = columns as unknown as Record<string, ArrayBufferView>;
      u32[word++] = row;
      for (const field of param.fields) {
        if (fields[field].buffer !== getHeap().memory.buffer)
          throw new Error('Koota: world trait is outside Wasm memory.');
        u32[word++] = fields[field].byteOffset;
      }
    } else if (param.kind === 'shared') {
      u32[word++] = scratchAddress(world, param.name);
    } else {
      // Sized below, once every query of the system knows how many entities it matched.
      word++;
    }
  }

  let matched = 0;
  for (const block of binding.blocks) matched += block?.members ?? 0;
  word = binding.args.address >> 2;
  for (let i = 0; i < params.length; i++) {
    const param = params[i];
    if (param.kind === 'query') word += 2;
    else if (param.kind === 'resource') word += 1 + param.fields.length;
    else if (param.kind === 'shared') word += 1;
    else {
      // Room for a few commands per matched entity, so an ordinary frame never drops one.
      const buffer = binding.blocks[i]!;
      const needed =
        (COMMAND_HEADER + matched * COMMANDS_PER_ENTITY * COMMAND_SIZE + COMMAND_WORDS) * 4;
      if (buffer.bytes < needed) {
        freeBlock(buffer);
        Object.assign(buffer, allocBlock(needed));
        u32[(buffer.address >> 2) + 1] = (buffer.bytes >> 2) - COMMAND_HEADER;
      }
      u32[buffer.address >> 2] = 0;
      u32[(buffer.address >> 2) + 2] = 0;
      u32[word++] = buffer.address;
    }
  }
  return binding.args.address;
}

/** Publishes writes made in Wasm to change tracking. */
function publish(world: World, state: SystemState, binding: Binding) {
  const instances = world[$internal].traitInstances;
  const params = state.params!;
  for (let i = 0; i < params.length; i++) {
    const param = params[i];
    if (param.kind === 'query') {
      for (const trait of param.written) {
        const instance = instances[trait.id]!;
        // Wasm does not report which entities it wrote, so listeners hear about every match.
        if (instance.watched) {
          for (const table of binding.blocks[i]!.handles) {
            // A hook can move the last row into the slot we are visiting.
            const entities = instance.changeHook.count ? table.entities.slice() : table.entities;
            for (const entity of entities) {
              // A listener may have destroyed the entity or removed the trait a moment ago.
              if (world.has(entity) && entity.has(trait)) entity.changed(trait);
            }
          }
        }
      }
    } else if (param.kind === 'resource' && param.write && world.has(param.trait)) {
      world[$internal].worldEntity!.changed(param.trait);
    }
  }
}

/** Applies the structural changes the system recorded. */
function applyCommands(world: World, state: SystemState, binding: Binding) {
  const params = state.params!;
  for (let i = 0; i < params.length; i++) {
    if (params[i].kind !== 'commands') continue;
    const { u32, memory } = getHeap();
    const buffer = binding.blocks[i]!;
    const base = buffer.address >> 2;
    const written = u32[base];
    const wanted = u32[base + 2];
    // A system listed twice shares one buffer, so empty it before its second turn reads it.
    u32[base] = 0;
    u32[base + 2] = 0;

    const view = new DataView(memory.buffer);
    const unknown = () => new Error(`Koota: system ${state.label} named an unknown trait.`);
    let at = base + COMMAND_HEADER;
    const end = at + written;
    while (at < end) {
      const op = u32[at];
      if (op === SPAWN) {
        const count = u32[at + 1];
        const items: unknown[] = [];
        at += 2;
        for (let t = 0; t < count; t++) {
          const payload = readPayload(u32[at], view, (at + 1) * 4);
          if (payload === undefined) throw unknown();
          items.push(payload.value === undefined ? payload.trait : payload.trait(payload.value));
          at += 1 + payload.words;
        }
        world.spawn(...(items as ConfigurableTrait[]));
        continue;
      }

      const entity = (u32[at + 1] | 0) as Entity;
      if (op === INSERT) {
        const payload = readPayload(u32[at + 2], view, (at + 3) * 4);
        if (payload === undefined) throw unknown();
        at += 3 + payload.words;
        // An earlier command may have destroyed the entity.
        if (!world.has(entity)) continue;
        if (payload.value === undefined) {
          if (!entity.has(payload.trait)) entity.add(payload.trait as ConfigurableTrait);
        } else entity.upsert(payload.trait, payload.value);
        continue;
      }

      const key = u32[at + 2];
      at += COMMAND_SIZE;
      if (!world.has(entity)) continue;
      if (op === DESTROY) {
        entity.destroy();
        continue;
      }
      const trait = getByKey(key);
      if (trait === undefined) throw unknown();
      if (op === ADD && !entity.has(trait)) entity.add(trait as ConfigurableTrait);
      else if (op === REMOVE && entity.has(trait)) entity.remove(trait);
    }

    if (wanted > written) {
      console.warn(
        `Koota: system ${state.label} recorded more commands than its buffer holds. The ones that did not fit were dropped, and the buffer grows for the next run.`
      );
      freeBlock(buffer);
      Object.assign(buffer, allocBlock((COMMAND_HEADER + wanted * 2) * 4));
      u32[(buffer.address >> 2) + 1] = (buffer.bytes >> 2) - COMMAND_HEADER;
    }
  }
}

/** Scratch blocks by world context and name. */
const scratch = new WeakMap<object, Map<string, Block & { generation: number }>>();

/**
 * The address of a world's scratch block. It is zeroed when created, and again when a rebuilt
 * module gives the type another size.
 */
function scratchAddress(world: World, name: string): number {
  const ctx = world[$internal];
  let blocks = scratch.get(ctx);
  if (blocks === undefined) scratch.set(ctx, (blocks = new Map()));
  let entry = blocks.get(name);
  const module = getModule();
  if (entry === undefined || entry.generation !== module.generation) {
    const size = module.exports[`scratch:${name}`]?.();
    if (size === undefined) throw new Error(`Koota: the module has no scratch type ${name}.`);
    if (entry === undefined || entry.bytes < size) {
      if (entry !== undefined) freeBlock(entry);
      entry = { ...allocBlock(size), generation: module.generation };
      getHeap().u8.fill(0, entry.address, entry.address + entry.bytes);
      blocks.set(name, entry);
    }
    entry.generation = module.generation;
  }
  return entry.address;
}

/** Looks the system's exports up again after the module was swapped. */
function resolve(state: SystemState) {
  const module = getModule();
  if (state.generation === module.generation) return;
  const name = state.definition.name;
  state.call = module.exports[`system:${name}`];
  if (state.call === undefined) throw new Error(`Koota: the module has no system ${name}.`);
  state.pointer = module.exports[`pointer:${name}`]();
  state.generation = module.generation;
}

function getBinding(world: World, state: SystemState): Binding {
  const ctx = world[$internal];
  let binding = state.bindings.get(ctx);
  // A reset keeps the context and discards the storage the old binding pointed into.
  if (binding === undefined || binding.released) {
    state.bindings.set(ctx, (binding = bind(world, state)));
  }
  return binding;
}

/** Scratch list of `[pointer, arguments]` pairs for a fused run. */
let list: Block = { address: 0, bytes: 0 };

/** Runs the systems in order with a single call into the module. */
export function runSystems(world: World, systems: readonly System[]) {
  // Systems cannot change structure while they run, so every table stays valid for the whole list.
  for (const system of systems) resolve(system[$system]);
  let entered = false;
  try {
    if (systems.length === 1) {
      const state = systems[0][$system];
      const args = prepare(world, state, getBinding(world, state));
      entered = true;
      state.call!(args);
    } else {
      if (list.bytes < systems.length * 8) {
        freeBlock(list);
        list = allocBlock(systems.length * 8);
      }
      const { u32 } = getHeap();
      for (let i = 0; i < systems.length; i++) {
        const state = systems[i][$system];
        u32[(list.address >> 2) + i * 2] = state.pointer;
        u32[(list.address >> 2) + i * 2 + 1] = prepare(world, state, getBinding(world, state));
      }
      entered = true;
      getModule().exports.koota_run(list.address, systems.length);
    }
  } catch (error) {
    const failure = describeTrap(error, systems.map((system) => system[$system].label).join(', '));
    // Systems that ran before the failure wrote memory, so listeners still hear about every write.
    // Recorded commands are dropped.
    try {
      for (const system of entered ? systems : []) {
        const state = system[$system];
        const binding = state.bindings.get(world[$internal]);
        if (state.params !== undefined && binding !== undefined && !binding.released) {
          publish(world, state, binding);
        }
      }
    } catch {
      // The failure that stopped the systems is the one to report.
    }
    throw failure;
  }

  // Every write is published before any command runs, so no listener is told about a dead entity.
  for (const system of systems) {
    const state = system[$system];
    publish(world, state, getBinding(world, state));
  }
  for (const system of systems) {
    const state = system[$system];
    applyCommands(world, state, getBinding(world, state));
  }
}

export function resolveWorld(ctx: World | { world: World }): World {
  return $internal in ctx ? ctx : ctx.world;
}

export function isSystem(value: unknown): value is System {
  return typeof value === 'function' && $system in value;
}

/** Systems by Rust path. */
const defined = new Map<string, System>();

/** Binds a system exported by the module to the traits its parameters name. */
export function defineSystem(definition: SystemDefinition): System {
  // A generated module evaluated again gets the system it defined before, so schedules that hold
  // it and the blocks it bound to each world carry over.
  register('systems', definition.name, definition.signature);
  const existing = defined.get(definition.name);
  if (existing !== undefined) return existing;

  const system = ((ctx: World | { world: World }) =>
    runSystems(resolveWorld(ctx), [system])) as System;
  const label = definition.name.split('::').pop()!;
  const state: SystemState = {
    definition,
    label,
    params: undefined,
    argWords: 0,
    bindings: new WeakMap(),
    generation: 0,
    call: undefined,
    pointer: 0,
  };
  Object.defineProperty(system, $system, { value: state });
  Object.defineProperty(system, 'name', { value: label });
  defined.set(definition.name, system);
  return system;
}
