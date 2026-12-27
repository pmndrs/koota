import type { Entity } from '@koota/core';
import { searchEntities } from '../../../entities/entity-info';
import { ShowsEntity } from '../../../navigation/traits';
import { getWorldEntity } from '../../../worlds/world-info';
import { followEntities } from '../app-data';
import { getAppWorld } from '../app-world';
import { followPicked, getNavigation } from '../navigation';
import { followPointed } from '../panel';
import { Button } from '../ui/button';
import { formatAltKey } from '../ui/hotkeys';
import { AddIcon } from '../ui/icons';
import { createKeptState } from '../ui/kept-state';
import { PageBody, PageHeader } from '../ui/page';
import { derive } from '../ui/refresh';
import { TextInput } from '../ui/text-input';
import { bind, type Child, when } from '../ui/view';
import { VirtualList } from '../ui/virtual-list';
import { EntityRow } from './entity-row';

interface EntityListProps {
  entities: () => readonly Entity[];
  /** Opens the entity when it is left out. */
  onSelect?: (entity: Entity) => void;
  /** The entity to bring into view. */
  active?: () => Entity | undefined;
}

export function EntityList({ entities, onSelect, active }: EntityListProps): Child {
  return VirtualList(
    {
      items: entities,
      keyOf: (entity) => entity,
      emptyMessage: 'No entities',
      activeKey: active,
    },
    (entity) => EntityRow(entity, onSelect)
  );
}

/** Every entity in the world. It keeps the one the app points at or that is picked in view. */
export function WorldEntityList(isInspecting: () => boolean): Child {
  const world = getAppWorld();
  const { openEntity } = getNavigation();
  const entities = followEntities(world);
  const pointed = followPointed();
  const picked = followPicked(ShowsEntity);
  const text = createKeptState('search', '');
  const getMatches = derive(
    () => [entities(), text()],
    (entities, text) => searchEntities(world, entities, text)
  );

  // Whatever the mouse can point at has to be in the list.
  bind(isInspecting, (isInspecting) => {
    if (isInspecting) text.set('');
  });

  return [
    PageHeader(
      {},
      TextInput({
        text,
        active: isInspecting,
        placeholder: () =>
          isInspecting() ? 'Click one, Esc to stop' : `Search or ${formatAltKey('I')} to inspect`,
      }),
      when(
        () => getWorldEntity(world) !== null,
        () =>
          Button(
            { icon: true, tooltip: 'Spawn entity', onclick: () => openEntity(world.spawn()) },
            AddIcon()
          )
      )
    ),
    PageBody({}, () =>
      EntityList({ entities: getMatches, active: () => pointed() ?? picked()?.entity })
    ),
  ];
}
