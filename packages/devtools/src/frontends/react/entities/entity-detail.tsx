import type { Entity } from '@koota/core';
import { useActions } from '@koota/react';
import { getEntityArchetype } from '../../../archetypes/archetypes';
import { destroyEntity } from '../../../entities/edits';
import { getEntityInfo } from '../../../entities/entity-info';
import { navigationActions } from '../../../navigation/actions';
import { readRowSize } from '../../../storage/memory';
import { ArchetypeList } from '../archetypes/archetype-list';
import { useLive } from '../use-app-data';
import { useAppWorld } from '../use-app-world';
import { Button } from '../ui/button';
import { formatSize } from '../ui/format-size';
import { DestroyIcon } from '../ui/icons';
import { Fact, PageActions, PageBody, PageFacts, PageHeader, Section } from '../ui/page';
import { PageTitle } from '../page-title';
import { EntityTraits } from './entity-traits';
import { AddTrait } from './trait-picker';

export function EntityDetail({ entity }: { entity: Entity }) {
  const world = useAppWorld();
  const { goBack } = useActions(navigationActions);
  useLive(() => getEntityInfo(world, entity).name);
  const info = getEntityInfo(world, entity);

  const destroy = () => {
    destroyEntity(world, entity);
    goBack();
  };

  const archetype = useLive(() => (world.has(entity) ? getEntityArchetype(world, entity) : null));
  const size = archetype && readRowSize(archetype);

  return (
    <>
      <PageHeader>
        <PageTitle>{info.label}</PageTitle>
        <PageActions>
          <Button icon danger tooltip="Destroy entity" onClick={destroy}>
            <DestroyIcon />
          </Button>
          <AddTrait entity={entity} />
        </PageActions>
      </PageHeader>
      <PageBody>
        <PageFacts>
          <Fact label="id" title={`Handle ${entity} in world ${info.worldId}`}>
            {info.id}
          </Fact>
          <Fact label="gen">{info.generation}</Fact>
          {size && size.bytes > 0 && (
            <Fact label="size" title="Its row in the table, without sparse traits and objects">
              {formatSize(size)}
            </Fact>
          )}
        </PageFacts>
        {archetype && (
          <Section label="Archetype">
            <ArchetypeList whole archetypes={[archetype]} />
          </Section>
        )}
        <EntityTraits entity={entity} label="Traits" />
      </PageBody>
    </>
  );
}
