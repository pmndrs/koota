import type { Entity } from '@koota/core';
import { useActions } from '@koota/react';
import { getArchetypeName } from '../../../archetypes/archetype-groups';
import { getEntityArchetype } from '../../../archetypes/archetypes';
import { destroyEntity } from '../../../entities/edits';
import { getEntityInfo } from '../../../entities/entity-info';
import { navigationActions } from '../../../navigation/actions';
import { useAppWorld } from '../use-app-world';
import { Button } from '../ui/button';
import { DestroyIcon } from '../ui/icons';
import { Link } from '../ui/link';
import { Fact, PageActions, PageFacts, PageHeader, PageTitle } from '../ui/page';
import { EntityGlyph } from './entity-glyph';
import { EntityTraits } from './entity-traits';
import { AddTrait } from './trait-picker';

export function EntityDetail({ entity }: { entity: Entity }) {
  const world = useAppWorld();
  const { openArchetype, close } = useActions(navigationActions);
  const info = getEntityInfo(world, entity);

  const destroy = () => {
    destroyEntity(world, entity);
    close();
  };

  const archetype = world.has(entity) ? getEntityArchetype(world, entity) : null;
  const name = archetype && getArchetypeName(world, archetype);

  return (
    <>
      <PageHeader>
        <EntityGlyph isWorld={info.isWorld} />
        <PageTitle>{info.label}</PageTitle>
        <PageActions>
          <Button icon danger tooltip="Destroy entity" onClick={destroy}>
            <DestroyIcon />
          </Button>
          <AddTrait entity={entity} />
        </PageActions>
      </PageHeader>
      <PageFacts>
        <Fact label="id" title={`Handle ${entity} in world ${info.worldId}`}>
          {info.id}
        </Fact>
        <Fact label="gen">{info.generation}</Fact>
        {archetype && name && (
          <Fact label="archetype" title={name.title}>
            <Link onClick={() => openArchetype(archetype)}>{name.label}</Link>
          </Fact>
        )}
      </PageFacts>
      <EntityTraits entity={entity} label="Traits" />
    </>
  );
}
