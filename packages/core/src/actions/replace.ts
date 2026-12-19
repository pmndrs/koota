import { $internal } from '../internal';
import type { World, WorldContext } from '../world/types';
import { createActions, type ActionRecord, type ActionsInitializer } from './actions';

type Initialize = ActionsInitializer<ActionRecord>;

/** A world owns one ordinary object. Existing functions keep calling through the same binding. */
function bindCommands(world: World, initialize: Initialize) {
  const commands: ActionRecord = {};
  let current: ActionRecord;
  function prepare(next: Initialize) {
    const record = next(world);
    const names = Object.keys(record);
    const removed = Object.keys(commands).filter((name) => !Object.hasOwn(record, name));
    const added = names.filter((name) => !Object.hasOwn(commands, name));
    if (names.some((name) => typeof record[name] !== 'function'))
      throw new TypeError('Koota: Actions must return a record of functions.');
    if (
      (added.length && !Object.isExtensible(commands)) ||
      removed.some((name) => !Object.getOwnPropertyDescriptor(commands, name)?.configurable)
    )
      throw new Error('Koota: Cannot change the keys of a sealed action record.');

    return () => {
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
    };
  }
  prepare(initialize)();
  return { commands, prepare };
}

/** Prepare every active instance before publishing any of the new commands. */
export function replaceableActions(initialize: Initialize) {
  const worlds = new Set<WeakRef<WorldContext>>();
  const instances = new WeakMap<ActionRecord, ReturnType<typeof bindCommands>>();
  const value = createActions((world) => {
    const instance = bindCommands(world, initialize);
    const ctx = world[$internal];
    worlds.add((ctx.ref ??= new WeakRef(ctx)));
    instances.set(instance.commands, instance);
    return instance.commands;
  });

  function prepare(next: Initialize, label: string, changingData: boolean) {
    if (typeof next !== 'function') throw new TypeError(`${label} needs a function.`);
    const commits: (() => void)[] = [];
    for (const ref of worlds) {
      // Reset and destroy both clear the world's action cache.
      const commands = ref.deref()?.actionInstances[value.id];
      const instance = commands && instances.get(commands);
      if (!instance) {
        worlds.delete(ref);
        continue;
      }
      if (changingData) {
        throw new Error(
          `${label} could read the previous schema or query. Keep initialized actions in a separate module from changing data definitions.`
        );
      }
      commits.push(instance.prepare(next));
    }
    return () => {
      initialize = next;
      for (const commit of commits) commit();
    };
  }
  return { value, prepare };
}
