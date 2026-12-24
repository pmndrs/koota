import type { Entity } from '@koota/core';
import { getWorldEntity } from '../../model/entity-info';
import { usePointed } from '../../state/use-highlight';
import { useSend } from '../../state/use-nav';
import { useWorldEntities } from '../../state/use-world-data';
import { useWorld } from '../../state/use-world';
import { Button } from '../../ui/button';
import { Spacer, Toolbar } from '../../ui/toolbar';
import { VirtualList } from '../../ui/virtual-list';
import { EntityRow } from './entity-row';

interface EntityListProps {
  entities: Entity[];
  onSelect?: (entity: Entity) => void;
  /** The entity to bring into view. */
  active?: Entity | null;
}

export function EntityList({ entities, onSelect, active }: EntityListProps) {
  return (
    <VirtualList
      items={entities}
      keyOf={(entity) => entity}
      renderRow={(entity) => <EntityRow entity={entity} onSelect={onSelect} />}
      emptyMessage="No entities"
      activeKey={active}
    />
  );
}

/** Every entity in the world. It keeps the one the app points at in view. */
export function WorldEntityList() {
  const world = useWorld();
  const send = useSend();
  const entities = useWorldEntities(world);
  const pointed = usePointed();

  return (
    <>
      {getWorldEntity(world) !== null && (
        <Toolbar>
          <Spacer />
          <Button
            title="Spawn an entity"
            onClick={() => send({ type: 'open-entity', entity: world.spawn() })}
          >
            + Add
          </Button>
        </Toolbar>
      )}
      <EntityList entities={entities} active={pointed} />
    </>
  );
}
