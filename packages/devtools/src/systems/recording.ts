import { $internal, type System as AppSystem, type Trait, type World } from '@koota/core';
import { isQuery } from '@koota/core/src/query/query';
import type { SystemWatcher } from '@koota/core/src/system/types';
import { type Query, readQueries } from '../queries/queries';

export type System = AppSystem<any[], any>;
/** What a system asks of a query. Koota keeps one for each system and selection. */
export type Selection = Query['viewBindings'][number];

/** What one system does, wherever it is called. */
export interface SystemRecord {
  system: System;
  /** What koota knows the system by, on the queries it runs. */
  id: number;
  /** How many times it ran, wherever it was called. */
  calls: number;
  /**
   * How long the last calls took in milliseconds, with the systems they called. The latest is at the
   * end, and there are none while nothing is measured.
   */
  times: number[];
  /** Traits it was seen to write, by a query or on one entity. */
  written: Set<Trait>;
  /** Traits it was seen to remove from entities that live on. */
  removed: Set<Trait>;
  spawned: Tally;
  destroyed: Tally;
}

/** Counts something for a second at a time. */
export interface Tally {
  total: number;
  perSecond: number;
  /** The total when the last second ended. */
  mark: number;
}

const createTally = (): Tally => ({ total: 0, perSecond: 0, mark: 0 });

/** A place in the schedule: a system, below the one that calls it there. */
export interface Step {
  record: SystemRecord;
  parent: Step | null;
  /** The systems it calls, in order. */
  steps: Step[];
  calls: Tally;
  /** Milliseconds spent in the system itself. */
  time: Tally;
}

/** A step while the recorder follows the calls. */
interface Call extends Step {
  parent: Call | null;
  steps: Call[];
  /** The step that was called last, by its place in the list. */
  cursor: number;
  /** Milliseconds of the current call so far. */
  elapsed: number;
  /** How many times the step is called again by what it calls, which joins the call it is in. */
  again: number;
  /** The call of its parent that it last ran in. */
  ranIn: number;
}

const createRecord = (system: System, id: number): SystemRecord => ({
  system,
  id,
  calls: 0,
  times: [],
  written: new Set(),
  removed: new Set(),
  spawned: createTally(),
  destroyed: createTally(),
});

const createCall = (record: SystemRecord, parent: Call | null): Call => ({
  record,
  parent,
  steps: [],
  calls: createTally(),
  time: createTally(),
  cursor: -1,
  elapsed: 0,
  again: 0,
  ranIn: -1,
});

/** What the systems of a world have done since the recording started. */
export interface Recording {
  world: World;
  /** False if only the systems and their order are known, and not their times and changes. */
  readonly measures: boolean;
  systems: ReadonlyMap<System, SystemRecord>;
  /** The systems that no other calls, in order. */
  steps: readonly Step[];
  /** Traits that were written while no system ran. */
  writtenOutside: ReadonlySet<Trait>;
  /** False for what is left of code that was edited or is no longer called. */
  isInUse(selection: Selection): boolean;
  /** Moves when a step comes or moves, and when a second ends. */
  readonly version: number;
  /** Starts or stops measuring. The systems stay, and what was measured of them goes. */
  measure(isOn: boolean): void;
  /** Ends the second once it is over. */
  tick(): void;
  stop(): void;
}

/**
 * Follows the systems of a world. Koota says when one starts and ends, and the rest is worked out
 * here. Whatever has changed since the last start or end is the work of the system in between, so
 * a system never answers for those it calls. That is most of what a recording costs, and one that
 * does not measure leaves it out.
 */
export function recordSystems(world: World, measures: boolean): Recording {
  const ctx = world[$internal];
  const systems = new Map<System, SystemRecord>();
  /** Systems that edited code no longer calls, by id. */
  const dropped = new Set<number>();

  const getRecord = (system: System): SystemRecord => {
    let record = systems.get(system);
    if (record === undefined) {
      record = createRecord(system, ctx.system!.id);
      systems.set(system, record);
      dropped.delete(record.id);
    }
    return record;
  };

  /** Stands for the app outside of any system. */
  const outside = createCall(
    createRecord(() => {}, -1),
    null
  );
  let current = outside;
  let version = 0;

  // What koota had counted at the last start or end.
  let revision = -1;
  let alive = 0;
  let time = 0;
  const versions: number[] = [];
  const removes: number[] = [];

  /** Puts what has changed since the last start or end down to the step that ran. */
  const settle = () => {
    if (!measures) return;
    const passed = performance.now() - time;
    const { record } = current;
    current.elapsed += passed;
    current.time.total += passed;

    const change = ctx.entityIndex.aliveCount - alive;
    if (change > 0) record.spawned.total += change;
    else record.destroyed.total -= change;
    alive += change;

    // A row that comes or goes moves the version of every trait in it, so a write shows only while
    // no row does.
    const hasSameRows = ctx.archetypes.revision === revision;
    revision = ctx.archetypes.revision;
    for (let id = 0; id < ctx.traitInstances.length; id++) {
      const instance = ctx.traitInstances[id];
      if (instance === undefined || instance.version === (versions[id] ?? 0)) continue;
      if (instance.removes > (removes[id] ?? 0)) record.removed.add(instance.trait);
      else if (hasSameRows) record.written.add(instance.trait);
      versions[id] = instance.version;
      removes[id] = instance.removes;
    }
    // The time that this took is nobody's.
    time = performance.now();
  };
  settle();

  /** Whether the app is still in the same task, such as a frame, as the last system it called. */
  let isInTask = false;
  const startTask = () => {
    isInTask = true;
    outside.calls.total++;
    outside.cursor = -1;
    queueMicrotask(() => {
      isInTask = false;
    });
  };

  /** Systems that were edited, until they run again. */
  const edited = new Set<System>();
  /** Systems that have run since the last edit of what they walk, by id. */
  const caughtUp = new Set<number>();
  const walked = new WeakSet<Selection>();
  /** What was walked before an edit and not since. */
  const old = new WeakSet<Selection>();
  const selections = () => readQueries(world).flatMap(({ viewBindings }) => viewBindings);
  const isWalked = ({ walkBuffers }: Selection) => walkBuffers.length > 0;
  const markWalked = () => {
    for (const selection of selections()) {
      if (!isWalked(selection)) continue;
      walked.add(selection);
      old.delete(selection);
    }
  };

  const forget = (steps: Call[]) => {
    for (const { record, calls, steps: inner } of steps.splice(0)) {
      record.calls -= calls.total;
      forget(inner);
    }
  };
  /** Forgets what the old code of a system did and called, wherever it runs. */
  const startOver = (system: System, steps = outside.steps) => {
    for (const step of steps) {
      if (step.record.system === system) {
        forget(step.steps);
        Object.assign(step.record, createRecord(system, step.record.id));
        Object.assign(step, createCall(step.record, step.parent));
      } else startOver(system, step.steps);
    }
  };

  /** Koota announces the declarations that a hot update replaced. They keep their identity. */
  const onEdit = (event: Event) => {
    const { definitions } = (event as CustomEvent<{ definitions: readonly unknown[] }>).detail;
    for (const [system, { id }] of systems) {
      if (!definitions.includes(system)) continue;
      edited.add(system);
      caughtUp.delete(id);
    }
    // An edited trait moves its version, which is no write.
    settle();
    outside.record.written.clear();
    // Koota drops the buffers of an edited system, and they come back with its next walk. The
    // same tells whether a system still walks the old terms of an edited query.
    if (definitions.some(isQuery)) {
      markWalked();
      caughtUp.clear();
      for (const { walkBuffers } of selections()) walkBuffers.length = 0;
    }
    for (const selection of selections()) {
      if (walked.has(selection) && !isWalked(selection)) old.add(selection);
    }
  };
  // There is no such event outside of a page or a worker.
  globalThis.addEventListener?.('koota:afterUpdate', onEdit);

  const watcher: SystemWatcher = {
    start(system) {
      settle();
      if (edited.delete(system)) startOver(system);
      for (let step: Call | null = current; step !== null; step = step.parent) {
        if (step.record.system !== system) continue;
        current.again++;
        return;
      }

      if (current === outside && !isInTask) startTask();
      const { steps, cursor, calls } = current;
      // The systems of a schedule run in the same order nearly every time.
      let at = cursor + 1;
      if (steps[at]?.record.system !== system) {
        at = steps.findIndex((step) => step.record.system === system);
      }
      if (at === -1) {
        // The first of a call has nothing to go after. What runs after it moves behind it below.
        at = cursor === -1 ? steps.length : cursor + 1;
        steps.splice(at, 0, createCall(getRecord(system), current));
        version++;
      } else if (at < cursor && steps[at].ranIn !== calls.total) {
        // It used to run before the last one, and now runs after it.
        steps.splice(cursor, 0, ...steps.splice(at, 1));
        at = cursor;
        version++;
      }
      current.cursor = at;
      steps[at].ranIn = calls.total;
      current = steps[at];
      current.cursor = -1;
      current.elapsed = 0;
    },

    end() {
      settle();
      if (current.again > 0) {
        current.again--;
        return;
      }
      const { elapsed, parent, record } = current;
      if (measures) record.times.push(elapsed);
      if (record.times.length > 100) record.times.shift();
      record.calls++;
      caughtUp.add(record.id);
      current.calls.total++;
      parent!.elapsed += elapsed;
      current = parent!;
    },
  };
  ctx.systemWatcher = watcher;

  let second = performance.now();
  const endSecond = (tally: Tally, seconds: number) => {
    tally.perSecond = (tally.total - tally.mark) / seconds;
    tally.mark = tally.total;
  };
  const endSteps = (steps: Call[], seconds: number) => {
    for (const { calls, time, steps: inner } of steps) {
      endSecond(calls, seconds);
      endSecond(time, seconds);
      endSteps(inner, seconds);
    }
  };

  return {
    world,
    get measures() {
      return measures;
    },
    systems,
    steps: outside.steps,
    writtenOutside: outside.record.written,
    isInUse(selection) {
      const id = selection.system?.id ?? -1;
      if (dropped.has(id)) return false;
      // Nothing is known of a system until it has run again, such as while the app is paused.
      return isWalked(selection) || !old.has(selection) || !caughtUp.has(id);
    },
    get version() {
      return version;
    },
    measure(isOn) {
      measures = isOn;
      for (const record of systems.values()) {
        const { system, id, calls } = record;
        Object.assign(record, createRecord(system, id), { calls });
      }
      // What changed in the meantime is nobody's.
      settle();
      outside.record.written.clear();
      version++;
    },
    tick() {
      const seconds = (performance.now() - second) / 1000;
      if (seconds < 1) return;
      second = performance.now();
      endSteps(outside.steps, seconds);
      for (const { system, id, calls, spawned, destroyed } of systems.values()) {
        if (calls === 0) {
          systems.delete(system);
          edited.delete(system);
          dropped.add(id);
        }
        endSecond(spawned, seconds);
        endSecond(destroyed, seconds);
      }
      markWalked();
      version++;
    },
    stop() {
      if (ctx.systemWatcher === watcher) ctx.systemWatcher = null;
      globalThis.removeEventListener?.('koota:afterUpdate', onEdit);
    },
  };
}
