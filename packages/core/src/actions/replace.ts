import { IncompatibleEdit } from '../replace';
import { $internal } from '../internal';
import type { World, WorldContext } from '../world/types';
import { createActions, type ActionRecord, type ActionsInitializer } from './actions';

type Initialize = ActionsInitializer<ActionRecord>;
type Step = () => void;
type Edit = { refresh: Step[]; undo: Step[]; changingDefinitions: boolean };
type Instance = ReturnType<typeof bindCommands>;
export type ActionChange = (edit: Edit) => Step;

/** A world owns one ordinary object. Existing functions keep calling through the same binding. */
function bindCommands(world: World, initial: ActionRecord) {
  const commands: ActionRecord = {};
  let current = initial;
  function replace(record: ActionRecord) {
    const names = Object.keys(record);
    const removed = Object.keys(commands).filter((name) => !Object.hasOwn(record, name));
    const added = names.filter((name) => !Object.hasOwn(commands, name));
    if (names.some((name) => typeof record[name] !== 'function'))
      throw new TypeError('Koota: Actions must return a record of functions.');
    if (
      ((added.length || removed.length) && !Object.isExtensible(commands)) ||
      removed.some((name) => !Object.getOwnPropertyDescriptor(commands, name)?.configurable)
    )
      throw new IncompatibleEdit('Cannot change the keys of a sealed action record.');

    const previous = current;
    const descriptors = removed.map((name) => Object.getOwnPropertyDescriptor(commands, name)!);
    current = record;
    for (const name of removed) delete commands[name];
    for (const name of added) {
      Object.defineProperty(commands, name, {
        configurable: true,
        enumerable: true,
        writable: true,
        value(this: unknown, ...args: unknown[]) {
          return Reflect.apply(current[name], this === commands ? current : this, args);
        },
      });
    }
    return () => {
      current = previous;
      for (const name of added) delete commands[name];
      removed.forEach((name, i) => Object.defineProperty(commands, name, descriptors[i]));
    };
  }
  replace(initial);
  return { world, commands, replace };
}

/** Invalidate the whole group first. The normal world cache then resolves dependencies on demand. */
export function refreshActions(changes: ActionChange[], changingDefinitions: boolean) {
  if (!changes.length) return;
  const edit: Edit = { refresh: [], undo: [], changingDefinitions };
  try {
    const finish = changes.map((stage) => stage(edit));
    for (const refresh of edit.refresh) refresh();
    for (const done of finish) done();
  } catch (error) {
    for (const undo of edit.undo.reverse()) undo();
    throw error;
  }
}

export function replaceableActions(initialize: Initialize) {
  const worlds = new Set<WeakRef<WorldContext>>();
  const instances = new WeakMap<ActionRecord, Instance>();
  let pending: { active: Map<World, Instance>; undo: Step[] } | undefined;

  const value = createActions((world) => {
    const ctx = world[$internal];
    const record = initialize(world);
    if (pending) {
      const live = pending.active.get(world);
      if (live) {
        pending.undo.push(live.replace(record));
        return live.commands;
      }
      // The first use of a dependency must also be undone if another initializer fails.
      pending.undo.push(() => {
        ctx.actionInstances[value.id] = undefined;
      });
    }
    const instance = bindCommands(world, record);
    worlds.add((ctx.ref ??= new WeakRef(ctx)));
    instances.set(instance.commands, instance);
    return instance.commands;
  });

  function stage(next: Initialize, label: string, edit: Edit) {
    if (typeof next !== 'function') throw new TypeError(`${label} needs a function.`);
    const active = new Map<World, Instance>();
    for (const ref of worlds) {
      // Reset and destroy both clear the world's action cache.
      const ctx = ref.deref();
      const commands = ctx?.actionInstances[value.id];
      const instance = commands && instances.get(commands);
      if (!ctx || !instance) {
        worlds.delete(ref);
        continue;
      }
      if (edit.changingDefinitions) {
        throw new IncompatibleEdit(
          `${label} could read the previous schema or register a state before its machine.`
        );
      }
      active.set(instance.world, instance);
      ctx.actionInstances[value.id] = undefined;
      edit.undo.push(() => {
        ctx.actionInstances[value.id] = commands;
      });
      edit.refresh.push(() => value(instance.world));
    }

    const previous = initialize;
    initialize = next;
    pending = { active, undo: edit.undo };
    edit.undo.push(() => {
      initialize = previous;
      pending = undefined;
    });
    return () => {
      pending = undefined;
    };
  }
  return { value, stage };
}
