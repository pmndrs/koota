import type { Entity, Trait } from '@koota/core';
import { useCallback, useMemo, useState } from 'react';
import { readValue } from '../../model/entity-data';
import { valueRevision } from '../../model/revision';
import { getTraitType } from '../../model/trait-info';
import { useWorld } from '../../state/use-world';
import { useWorldVersion } from '../../state/use-world-data';
import { ObjectInspector, type ValuePath } from './object-inspector';
import styles from './trait-value-editor.module.css';

interface TraitValueEditorProps {
  entity: Entity;
  trait: Trait;
}

/** Write one field along a path inside a value, in place. */
function assignAt(root: unknown, path: ValuePath, value: unknown) {
  let target = root as Record<string, unknown>;
  for (let i = 0; i < path.length - 1; i++) {
    target = target[path[i]] as Record<string, unknown>;
    if (typeof target !== 'object' || target === null) return;
  }
  target[path[path.length - 1]] = value;
}

/**
 * Live values of one trait on one entity, shown in the object inspector with double-click
 * editing of primitive leaves. Edits go through the world so its change tracking
 * and every subscriber, systems and devtools alike, see them as a normal update.
 */
export function TraitValueEditor({ entity, trait }: TraitValueEditorProps) {
  const world = useWorld();
  const version = useWorldVersion(
    world,
    useMemo(() => valueRevision(trait), [trait])
  );
  const [edits, setEdits] = useState(0);
  const value = useMemo(
    () => readValue(world, entity, trait),
    // The two counts stand for writes by the app and by the panel.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [world, entity, trait, version, edits]
  );

  const edit = useCallback(
    (path: ValuePath, next: unknown) => {
      if (!world.has(entity)) return;
      world.set(entity, trait, ((current: unknown) => {
        assignAt(current, path, next);
        return current;
      }) as never);
      setEdits((prev) => prev + 1);
    },
    [world, entity, trait]
  );

  if (value === undefined || value === null) return <div className={styles.empty}>No data</div>;

  return (
    <div className={styles.inspector}>
      <ObjectInspector
        data={value}
        onEdit={edit}
        hideRoot={getTraitType(trait) === 'soa'}
        defaultExpanded
      />
    </div>
  );
}
