import { assert } from '@pmndrs/labs';
import { createWorld, type Entity, type World } from 'koota';
import { CONFIG } from './config.ts';
import { propagateTotals } from './systems/propagate-totals.ts';
import { ChildOf, IsGroup, IsObject, TotalValue, Value } from './traits.ts';

/**
 * Dirties a mix of leaves and groups, then propagates ancestor totals to descendants.
 * Fixed batches balance estimated traversal cost by depth and subtree size.
 */
export type SceneGraph = ReturnType<typeof createSceneGraph>;

function buildGraph(world: World) {
  const { targetEntityCount, bottomLeafFraction, groupChildrenCycle, objectChildrenCycle } = CONFIG;
  const allEntities: Entity[] = [];
  // Groups in spawn order. A query promises no order and the graph must not depend on one.
  const groups: Entity[] = [];

  const spawnGroup = () => {
    const value = Value({ value: (allEntities.length * 37) % 65 });
    const group = world.spawn(IsGroup, value);
    allEntities.push(group);
    groups.push(group);
    return group;
  };

  const spawnLeaf = () => {
    const leaf = world.spawn(IsObject, Value({ value: (allEntities.length * 37) % 65 }), TotalValue);
    allEntities.push(leaf);
    return leaf;
  };

  let groupCycle = 0;
  let objectCycle = 0;
  let pending: Entity[] = [];

  const bottomLeafCount = Math.min(
    targetEntityCount,
    Math.floor(targetEntityCount * bottomLeafFraction)
  );
  for (let i = 0; i < bottomLeafCount; i++) {
    pending.push(spawnLeaf());
  }

  while (pending.length > 1 && allEntities.length < targetEntityCount) {
    const nextPending: Entity[] = [];
    let pendingIndex = 0;

    while (pendingIndex < pending.length && allEntities.length < targetEntityCount) {
      const adoptCount = Math.min(
        groupChildrenCycle[groupCycle++ % groupChildrenCycle.length],
        pending.length - pendingIndex
      );
      const group = spawnGroup();

      for (let i = 0; i < adoptCount; i++) {
        pending[pendingIndex++].add(ChildOf(group));
      }

      const sprinkleCount =
        allEntities.length < targetEntityCount
          ? Math.min(
              objectChildrenCycle[objectCycle++ % objectChildrenCycle.length],
              targetEntityCount - allEntities.length
            )
          : 0;
      for (let i = 0; i < sprinkleCount; i++) {
        spawnLeaf().add(ChildOf(group));
      }

      nextPending.push(group);
    }

    pending = nextPending.concat(pending.slice(pendingIndex));
  }

  const root = pending.length === 1 ? pending[0] : world.spawn(IsGroup, Value({ value: 0 }));

  if (pending.length > 1) {
    groups.push(root);
    for (const child of pending) {
      child.add(ChildOf(root));
    }
  }

  if (allEntities.length < targetEntityCount) {
    for (let i = 0; allEntities.length < targetEntityCount; i++) {
      spawnLeaf().add(ChildOf(groups[i % groups.length]));
    }
  }

  return allEntities;
}

function createBatches(allEntities: Entity[], dirtyFraction: number) {
  const dirtyCount = Math.max(1, Math.floor(allEntities.length * dirtyFraction));
  const candidatesByEntity = new Map(allEntities.map((entity) => [entity, { entity, cost: 1 }]));

  // Each ancestor step adds an upward visit here and a descendant visit at the ancestor.
  for (const candidate of candidatesByEntity.values()) {
    for (
      let parent = candidate.entity.targetFor(ChildOf);
      parent;
      parent = parent.targetFor(ChildOf)
    ) {
      candidate.cost++;
      const ancestor = candidatesByEntity.get(parent);
      if (ancestor) ancestor.cost++;
    }
  }

  const candidates = [...candidatesByEntity.values()].sort(
    (a, b) => b.cost - a.cost || a.entity - b.entity
  );
  const batches = Array.from(
    { length: Math.max(1, Math.ceil(allEntities.length / dirtyCount)) },
    () => ({
      entities: [] as Entity[],
      cost: 0,
    })
  );

  // Assign expensive nodes first to the lightest batch that still has room.
  for (const candidate of candidates) {
    let lightest = batches[0];
    for (const batch of batches) {
      if (
        batch.entities.length < dirtyCount &&
        (lightest.entities.length >= dirtyCount || batch.cost < lightest.cost)
      ) {
        lightest = batch;
      }
    }
    lightest.entities.push(candidate.entity);
    lightest.cost += candidate.cost;
  }

  // Changed reports a node only once, so fill short batches with distinct cheap nodes.
  for (const batch of batches) {
    for (let i = candidates.length - 1; batch.entities.length < dirtyCount; i--) {
      const entity = candidates[i].entity;
      if (!batch.entities.includes(entity)) batch.entities.push(entity);
    }
  }
  return batches.map((batch) => batch.entities);
}

export function createSceneGraph(dirtyFraction: number) {
  const world = createWorld();
  const batches = createBatches(buildGraph(world), dirtyFraction);
  // The initial Changed batch contains every spawned node. Start with their totals up to date.
  propagateTotals(world);
  return { world, batches, frames: 0 };
}

export function checkTotals(world: World) {
  let sum = 0;
  for (const entity of world.query(TotalValue)) {
    let expected = entity.get(Value)!.value;
    for (let parent = entity.targetFor(ChildOf); parent; parent = parent.targetFor(ChildOf)) {
      expected += parent.get(Value)!.value;
    }
    const total = entity.get(TotalValue)!.value;
    assert.equal(total, expected);
    sum += total;
  }
  return sum;
}
