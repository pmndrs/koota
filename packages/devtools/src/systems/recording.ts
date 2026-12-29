import { $internal, type System as AppSystem, type World } from '@koota/core';
import { isQuery } from '@koota/core/src/query/query';
import type { SystemWatcher } from '@koota/core/src/system/types';
import { readAllQueries, readSelections, type Selection } from '../queries/queries';

export type System = AppSystem<any[], any>;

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
  /** False if only the systems and their order are known, and not how long they take. */
  readonly measures: boolean;
  systems: ReadonlyMap<System, SystemRecord>;
  /** The systems that no other calls, in order. */
  steps: readonly Step[];
  /** False for what is left of code that was edited or is no longer called. */
  isInUse(selection: Selection): boolean;
  /**
   * Whether a system was handed what the selection holds. A query that is only narrowed, or gone
   * through for its entities, hands over nothing.
   */
  hasHandedOver(selection: Selection): boolean;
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
 * here. The time that has passed since the last start or end is that of the system in between, so
 * a system never answers for those it calls. Reading the clock is most of what a recording costs,
 * and one that does not measure leaves it out.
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

  // The time and how many entities there were at the last start or end.
  let time = 0;
  let alive = ctx.entityIndex.aliveCount;

  /**
   * Puts the time since the last start or end down to the step that ran, and the entities that came
   * or went. The next start or end counts from here.
   */
  const settle = () => {
    if (!measures) return;
    const now = performance.now();
    current.elapsed += now - time;
    current.time.total += now - time;
    time = now;

    const change = ctx.entityIndex.aliveCount - alive;
    if (change > 0) current.record.spawned.total += change;
    else current.record.destroyed.total -= change;
    alive += change;
  };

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
  /** Systems that have not run since the last edit of what they walk, by id. */
  const behind = new Set<number>();
  const walked = new WeakSet<Selection>();
  /** What was walked before an edit and not since. */
  const old = new WeakSet<Selection>();
  const selections = () => readAllQueries(world).flatMap(readSelections);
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
      behind.add(id);
    }
    // Koota drops the buffers of an edited system, and they come back with its next walk. The
    // same tells whether a system still walks the old terms of an edited query.
    if (definitions.some(isQuery)) {
      markWalked();
      for (const { walkBuffers, system } of selections()) {
        walkBuffers.length = 0;
        behind.add(system?.id ?? -1);
      }
    }
    for (const selection of selections()) {
      if (walked.has(selection) && !isWalked(selection)) old.add(selection);
    }
  };
  // There is no such event outside of a page or a worker.
  globalThis.addEventListener?.('koota:afterUpdate', onEdit);

  const watcher: SystemWatcher = {
    start(system) {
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
      settle();
      current = steps[at];
      current.cursor = -1;
      current.elapsed = 0;
    },

    end() {
      if (current.again > 0) {
        current.again--;
        return;
      }
      settle();
      const { elapsed, parent, record } = current;
      if (measures) record.times.push(elapsed);
      if (record.times.length > 100) record.times.shift();
      record.calls++;
      if (behind.size > 0) behind.delete(record.id);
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

  const forgetTimes = (steps: Call[]) => {
    for (const step of steps) {
      step.time = createTally();
      forgetTimes(step.steps);
    }
  };

  return {
    world,
    get measures() {
      return measures;
    },
    systems,
    steps: outside.steps,
    isInUse(selection) {
      const id = selection.system?.id ?? -1;
      if (dropped.has(id)) return false;
      // Nothing is known of a system until it has run again, such as while the app is paused.
      return isWalked(selection) || !old.has(selection) || behind.has(id);
    },
    hasHandedOver(selection) {
      return isWalked(selection) || walked.has(selection) || !!selection.layout?.tables;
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
      forgetTimes(outside.steps);
      // What came and went in the meantime is nobody's.
      alive = ctx.entityIndex.aliveCount;
      version++;
    },
    tick() {
      // Another panel took over, and has left.
      ctx.systemWatcher ??= watcher;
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
