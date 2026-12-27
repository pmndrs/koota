import { createSettledCallback } from '../command/settled';
import { getEntityId } from '../entity/handle';
import type { Entity } from '../entity/types';
import { subscribeRemove } from '../trait/hooks';
import type { WorldContext } from '../world/types';
import { subscribeQueryInstance } from './hooks';
import { ensureQueryInstance } from './registry';
import { readQueryVersion } from './sources';
import { IsExcluded } from './terms';
import type { Query, QueryInstance, QueryView } from './types';
import { runQuery } from './view';

// A tracking query consumes its batch on read. All hook readers of that revision share the view.
const batches = new WeakMap<QueryInstance, { version: number; view: QueryView }>();

export function createQueryStore(this: WorldContext, query: Query) {
  let source: QueryInstance | undefined;
  let version: number | undefined;
  let revision = 0;
  let copiedRevision = -1;
  let entities: Entity[] = [];

  const getSnapshot = () => {
    const current = this.queriesHashMap.get(query.hash);
    const currentVersion = current && readQueryVersion(current);
    if (source !== current || version !== currentVersion) {
      source = current;
      version = currentVersion;
      revision++;
    }
    return revision;
  };

  return {
    getSnapshot,
    // Copy in render so a burst of membership changes only materializes the final list.
    read: (revision: number) => {
      if (copiedRevision !== revision) {
        if (this.destroyed) {
          copiedRevision = revision;
          entities = [];
          return entities;
        }

        const batch = source?.isTracking ? batches.get(source) : undefined;
        const view = batch && batch.version === source?.version ? batch.view : runQuery(this, query);
        // The hook keeps its own list. toArray hands over one the caller owns and makes the
        // query keep none.
        entities = view.toArray().sort((a, b) => getEntityId(a) - getEntityId(b));
        // Running a tracking query advances its batch and version.
        source = this.queriesHashMap.get(query.hash)!;
        copiedRevision = revision;
        // Reading the version settles it for a query that is not told of changes, so the copy
        // just made is not taken for a change.
        version = readQueryVersion(source);
        if (source.isTracking) batches.set(source, { version, view });
      }
      return entities;
    },
    subscribe: (notify: () => void) => {
      let subscribed = true;
      let detach: (() => void) | undefined;
      // A callback that is waiting when the subscription ends still runs, so each one checks.
      const refresh = createSettledCallback(this, () => {
        if (subscribed) notify();
      });
      const bind = () => {
        detach = undefined;
        if (this.destroyed) return;
        const instance = ensureQueryInstance(this, query);
        const stopEnter = subscribeQueryInstance(instance, true, refresh);
        const stopExit = subscribeQueryInstance(instance, false, refresh);
        // A reset drops these with every other hook. It destroys the world entity last, so the
        // loss of its marker is the last event, and the store binds again once that has settled.
        const stopReset = subscribeRemove(this, this.worldEntity!, IsExcluded, rebind);
        detach = () => {
          stopEnter();
          stopExit();
          stopReset();
        };
      };
      const rebind = createSettledCallback(this, () => {
        if (!subscribed) return;
        detach?.();
        bind();
        refresh();
      });
      refresh();
      bind();
      return () => {
        subscribed = false;
        detach?.();
      };
    },
  };
}
