import type { Entity } from '@koota/core';
import { useActions } from '@koota/react';
import { useEffect, useState } from 'react';
import { searchEntities } from '../../../entities/entity-info';
import { getWorldEntity } from '../../../worlds/world-info';
import { usePointed } from '../use-panel';
import { navigationActions } from '../../../navigation/actions';
import { useWorldEntities } from '../use-app-data';
import { useAppWorld } from '../use-app-world';
import { Button } from '../ui/button';
import { AddIcon } from '../ui/icons';
import { TextInput } from '../ui/text-input';
import { Toolbar } from '../ui/toolbar';
import { formatAltKey } from '../ui/use-hotkeys';
import { VirtualList } from '../ui/virtual-list';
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
export function WorldEntityList({ isInspecting }: { isInspecting: boolean }) {
  const world = useAppWorld();
  const { openEntity } = useActions(navigationActions);
  const entities = useWorldEntities(world);
  const pointed = usePointed();
  const [text, setText] = useState('');

  // Whatever the mouse can point at has to be in the list.
  useEffect(() => {
    if (isInspecting) setText('');
  }, [isInspecting]);

  return (
    <>
      <Toolbar>
        <TextInput
          value={text}
          onChange={setText}
          active={isInspecting}
          placeholder={
            isInspecting ? 'Click one, Esc to stop' : `Search or ${formatAltKey('I')} to inspect`
          }
        />
        {getWorldEntity(world) !== null && (
          <Button icon tooltip="Spawn entity" onClick={() => openEntity(world.spawn())}>
            <AddIcon />
          </Button>
        )}
      </Toolbar>
      <EntityList entities={searchEntities(world, entities, text)} active={pointed} />
    </>
  );
}
