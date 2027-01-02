// @ts-nocheck
import { assertsEnabled } from '../build-flags';
import { $internal } from '../internal';
import { currentOf, tellTransition, transition } from './machine';
import { hasPair, targetOf, targetsOf } from './relation';
import { ID, isAlive, release, space } from './space';
import { BARE, NONE, change, has, vanish } from './world';

export const defOf = (trait) => trait[$internal].def ?? trait[$internal];

/** Gives an entity traits. One it has is left alone, and a pair it lacks replaces or joins. */
export function addNow(world, entity, args) {
  if (isAlive(entity)) give(world, entity, args);
}

export function give(world, entity, args) {
  if (args.length === 1) {
    const arg = args[0];
    const bare = typeof arg === 'function';
    const def = bare ? arg[$internal] : Array.isArray(arg) ? arg[0][$internal] : undefined;
    if (def !== undefined && def.machine === undefined) {
      if (has(entity, def)) return;
      const value = bare ? undefined : arg[1];
      change(
        world,
        entity,
        def.alone,
        bare && !def.makes ? BARE : [def.makes ? def.make(value) : value],
        NONE
      );
      return;
    }
  }
  giveAll(world, entity, args);
}

function giveAll(world, entity, args) {
  const adds = [];
  const values = [];
  const drops = [];
  let pairs, state, given;
  let checked = false;
  for (let i = 0; i < args.length; i++) {
    const arg = args[i];
    let def, value;
    if (typeof arg === 'function') def = arg[$internal];
    else if (arg.relation !== undefined) {
      def = arg.relation[$internal].def;
      value = arg;
    } else {
      def = arg[0][$internal];
      value = arg[1];
    }
    if (def.machine !== undefined) {
      if (has(entity, def)) continue;
      if (def !== def.machine.def) ((state = def), (given = value));
      else state ??= def.machine.initial;
      continue;
    }
    if (has(entity, def)) {
      if (def.attach !== undefined) (pairs ??= []).push(value);
      continue;
    }
    const at = args.length === 1 ? -1 : adds.indexOf(def);
    if (def.many) {
      if (at !== -1) values[at].push(value);
      else (adds.push(def), values.push([value]));
      continue;
    }
    if (def.makes)
      value = def.attach === undefined ? def.make(value) : { ...value, value: def.make(value.value) };
    checked ||= def.check !== undefined;
    if (at === -1) (adds.push(def), values.push(value));
    else if (def.attach !== undefined) values[at] = value;
  }
  if (pairs !== undefined)
    for (const pair of pairs) pair.relation[$internal].def.attach(world, entity, pair);
  if (checked)
    for (let i = 0; i < adds.length; i++) {
      const { check, scope } = adds[i];
      if (check === undefined) continue;
      const parent = scope === undefined ? -1 : adds.indexOf(scope);
      for (const { target } of adds[i].many ? values[i] : [values[i]])
        check(
          world,
          entity,
          target,
          parent === -1 ? scope && targetOf(entity, scope) : values[parent].target
        );
    }
  if (state !== undefined) transition(world, entity, state, given, adds, values, drops);
  else if (adds.length !== 0 || space.at[(entity & ID) << 1] === 0)
    change(world, entity, adds, values, drops);
}

export function removeNow(world, entity, args) {
  if (!isAlive(entity)) return;
  if (args.length === 1 && typeof args[0] === 'function') {
    const def = defOf(args[0]);
    if (def.machine === undefined && def.scoped === undefined) {
      if (has(entity, def)) change(world, entity, NONE, NONE, def.alone);
      return;
    }
  }
  removeAll(world, entity, args);
}

function removeAll(world, entity, args) {
  const drops = [];
  let pairs, left;
  for (let i = 0; i < args.length; i++) {
    const arg = args[i];
    if (arg.exact !== undefined) {
      const { def } = arg.relation[$internal];
      if (!hasPair(entity, arg)) continue;
      if (def.many) {
        (pairs ??= []).push(arg);
        continue;
      }
    }
    const def = defOf(arg.relation ?? arg);
    if (!has(entity, def) || drops.includes(def)) continue;
    if (def.machine !== undefined) {
      if (def !== def.machine.def) {
        if (assertsEnabled)
          throw new Error('Koota: [MACHINE_STATE_REQUIRED] Remove the machine, not its state.');
        continue;
      }
      left = def.machine;
      drops.push(currentOf(left, entity));
    }
    if (def.scoped !== undefined) def.checkScope(world, entity, undefined);
    drops.push(def);
  }
  if (drops.length !== 0) {
    const work = () => change(world, entity, NONE, NONE, drops);
    if (left === undefined) work();
    else
      tellTransition(
        world,
        entity,
        left,
        drops.find((def) => def.machine === left),
        undefined,
        work
      );
    for (const def of drops) if (def.scoped !== undefined) def.moveScope(world, entity, undefined);
  }
  if (pairs !== undefined)
    for (const pair of pairs) dropPair(world, entity, pair.relation[$internal].def, pair.target);
}

/** The last target an entity loses takes the relation with it. */
function dropPair(world, entity, def, target) {
  const held = targetsOf(entity, def);
  if (typeof held === 'object' && held.length > 1) {
    if (held.includes(target)) def.detach(world, entity, target);
  } else if ((typeof held === 'object' ? held[0] : held) === target) {
    // An entity that is left without its parent gives up a name that is taken at the root.
    const taken = (def.scoped ?? NONE).filter(
      (id) => has(entity, id) && id.isTaken(world, entity, targetOf(entity, id), undefined)
    );
    change(world, entity, NONE, NONE, [def, ...taken]);
    if (def.scoped !== undefined) def.moveScope(world, entity, undefined);
  }
}

export function upsertNow(world, entity, trait, value) {
  if (!isAlive(entity)) return;
  const pair = trait.relation !== undefined;
  const def = defOf(trait.relation ?? trait);
  if (pair ? hasPair(entity, trait) : has(entity, def)) world.set(entity, trait, value);
  else if (pair) give(world, entity, [{ ...trait, value }]);
  else give(world, entity, [[trait, value]]);
}

/**
 * A spawn nobody hears of, with traits that run no code of the app, follows its arguments straight
 * to the plan that an earlier one left. The arguments then become the values.
 */
function spawnPlain(world, entity, args) {
  if (world.queries.followed.length !== 0) return false;
  let node = world.nowhere.plans;
  for (let i = 0; i < args.length; i++) {
    const arg = args[i];
    const def =
      typeof arg === 'function' ? arg[$internal] : Array.isArray(arg) ? arg[0][$internal] : undefined;
    if (def === undefined || def.heard !== 0 || def.makes || def.machine !== undefined) return false;
    node = node.next[def.id << 1];
    if (node === undefined) return false;
  }
  const { plan } = node;
  if (plan === undefined || plan.layout !== space.layout) return false;
  for (let i = 0; i < args.length; i++)
    args[i] = typeof args[i] === 'function' ? undefined : args[i][1];
  plan.apply(world, entity, (entity & ID) << 1, 0, args);
  return true;
}

export function spawnNow(world, entity, args) {
  if (space.generations[entity & ID] !== entity >>> 24) return;
  try {
    if (!spawnPlain(world, entity, args)) give(world, entity, args);
  } catch (error) {
    if (!isAlive(entity)) release(world, entity);
    throw error;
  }
  if (world.hooks.spawn.size !== 0) for (const call of world.hooks.spawn) call(entity);
}

/**
 * Takes an entity and all that goes with it. Entities that depend on it go first, so none is
 * ever seen without what it depends on, and those it owns go after.
 */
export function destroyNow(world, root) {
  if (!isAlive(root)) return;
  const { relations } = world;
  let cascades = false;
  for (let i = 0; i < relations.length; i++) {
    const { autoDestroy, sources } = relations[i];
    if (
      autoDestroy === 'target' ||
      (autoDestroy === 'orphan' && sources.of(world, root).length !== 0)
    )
      cascades = true;
  }
  if (cascades) cascade(world, root);
  else destroyOne(world, root);
}

function cascade(world, root) {
  const { relations } = world;
  const stack = [root];
  const open = new Set();
  while (stack.length !== 0) {
    const entity = stack.pop();
    if (!isAlive(entity)) continue;
    if (!open.has(entity)) {
      open.add(entity);
      stack.push(entity);
      for (let i = relations.length - 1; i >= 0; i--)
        if (relations[i].autoDestroy === 'orphan')
          for (const source of relations[i].sources.of(world, entity))
            if (!open.has(source)) stack.push(source);
      continue;
    }
    const owned = [];
    for (let i = relations.length - 1; i >= 0; i--)
      if (relations[i].autoDestroy === 'target') {
        const held = targetsOf(entity, relations[i]);
        if (typeof held === 'object') owned.push(...held);
        else owned.push(held);
      }
    destroyOne(world, entity);
    stack.push(...owned);
  }
}

function destroyOne(world, entity) {
  const { hooks, relations, transitions } = world;
  if (hooks.destroy.size !== 0) for (const call of hooks.destroy) call(entity);
  for (let i = 0; i < relations.length; i++) {
    const sources = relations[i].sources.of(world, entity);
    if (sources.length !== 0)
      for (const source of sources.slice()) dropPair(world, source, relations[i], entity);
  }
  if (transitions.size === 0) vanish(world, entity);
  else vanishFrom(world, entity, [...transitions.keys()]);
  release(world, entity);
}

/** Tells each machine the entity is in that it leaves, once it has. */
function vanishFrom(world, entity, machines) {
  const machine = machines.pop();
  if (machine === undefined) return vanish(world, entity);
  const from = currentOf(machine, entity);
  const work = () => vanishFrom(world, entity, machines);
  if (from === undefined) work();
  else tellTransition(world, entity, machine, from, undefined, work);
}
