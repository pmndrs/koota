import type { Entity } from '@koota/core';
import { getEntityArchetype } from '../../../archetypes/archetypes';
import { destroyEntity } from '../../../entities/edits';
import { getEntityInfo } from '../../../entities/entity-info';
import { navigationActions } from '../../../navigation/actions';
import { readEntitySize } from '../../../storage/memory';
import { getAppWorld } from '../app-world';
import { ArchetypeSteps } from '../archetypes/archetype-steps';
import { PageTitle } from '../page-title';
import { getDevtools } from '../panel';
import { Button } from '../ui/button';
import { formatSize } from '../ui/format-size';
import { DestroyIcon } from '../ui/icons';
import { Fact, PageActions, PageBody, PageFacts, PageHeader, Section } from '../ui/page';
import { oncePerReading } from '../ui/refresh';
import { type Child, when } from '../ui/view';
import { EntityTraits } from './entity-traits';
import { AddTrait } from './trait-picker';

export function EntityDetail(entity: Entity): Child {
  const world = getAppWorld();
  const { goBack } = navigationActions(getDevtools());
  const { id, generation, worldId } = getEntityInfo(world, entity);
  const getArchetype = oncePerReading(() =>
    world.has(entity) ? getEntityArchetype(world, entity) : null
  );
  const getSize = () => {
    const size = world.has(entity) ? readEntitySize(world, entity) : null;
    return size ? formatSize(size) : '';
  };

  const destroy = () => {
    destroyEntity(world, entity);
    goBack();
  };

  return [
    PageHeader(
      {},
      PageTitle(oncePerReading(() => getEntityInfo(world, entity).label)),
      PageActions(
        Button(
          { icon: true, danger: true, tooltip: 'Destroy entity', onclick: destroy },
          DestroyIcon()
        ),
        AddTrait(entity)
      )
    ),
    PageBody({}, () => [
      PageFacts(
        Fact('id', id, { title: `Handle ${entity} in world ${worldId}` }),
        Fact('gen', generation),
        when(
          () => getSize() !== '',
          () =>
            Fact('size', getSize, {
              title: 'Its row and the tables it owns, without sparse traits and objects',
            })
        )
      ),
      when(
        () => getArchetype() !== null,
        () => Section({ label: 'Archetype' }, () => ArchetypeSteps(getArchetype))
      ),
      EntityTraits(entity, 'Traits'),
    ]),
  ];
}
