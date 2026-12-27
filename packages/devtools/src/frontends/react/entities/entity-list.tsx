import type { Entity } from '@koota/core';
import { useEffect } from 'react';
import { searchEntities } from '../../../entities/entity-info';
import { ShowsEntity } from '../../../navigation/traits';
import { getWorldEntity } from '../../../worlds/world-info';
import { usePointed } from '../use-panel';
import { useNavigation, usePicked } from '../use-navigation';
import { useWorldEntities } from '../use-app-data';
import { useAppWorld } from '../use-app-world';
import { Button } from '../ui/button';
import { AddIcon } from '../ui/icons';
import { PageBody, PageHeader } from '../ui/page';
import { TextInput } from '../ui/text-input';
import { formatAltKey } from '../ui/use-hotkeys';
import { useKeptState } from '../ui/use-kept-state';
import { VirtualList } from '../ui/virtual-list';
import { EntityRow } from './entity-row';

interface EntityListProps {
  entities: Entity[];
  onSelect?: (entity: Entity) => void;
  /** The entity to bring into view. */
  active?: Entity | null;
}

export function EntityList({ entities, onSelect, active }: EntityListProps) {
  const picked = usePicked(ShowsEntity)?.entity;
  return (
    <VirtualList
      items={entities}
      keyOf={(entity) => entity}
      renderRow={(entity) => (
        <EntityRow entity={entity} isPicked={entity === picked} onSelect={onSelect} />
      )}
      emptyMessage="No entities"
      activeKey={active}
    />
  );
}

/** Every entity in the world. It keeps the one the app points at or that is picked in view. */
export function WorldEntityList({ isInspecting }: { isInspecting: boolean }) {
  const world = useAppWorld();
  const { openEntity } = useNavigation();
  const entities = useWorldEntities(world);
  const pointed = usePointed();
  const picked = usePicked(ShowsEntity)?.entity;
  const [text, setText] = useKeptState('search', '');

  // Whatever the mouse can point at has to be in the list.
  useEffect(() => {
    if (isInspecting) setText('');
  }, [isInspecting]);

  return (
    <>
      <PageHeader>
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
      </PageHeader>
      <PageBody>
        <EntityList entities={searchEntities(world, entities, text)} active={pointed ?? picked} />
      </PageBody>
    </>
  );
}
