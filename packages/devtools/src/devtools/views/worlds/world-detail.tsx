import type { Entity, Trait, World } from '@koota/core';
import { getEntityInfo, getWorldEntity, getWorldName } from '../../model/entity-info';
import { getTraitType } from '../../model/trait-info';
import { useEntityCount, useWorldTraits } from '../../state/use-world-data';
import { WorldProvider } from '../../state/use-world';
import { Page, Property, Section } from '../../ui/page';
import { Empty } from '../../ui/row';
import { EntityGlyph } from '../entities/entity-glyph';
import { EntityTraits } from '../entities/entity-traits';
import { AddTrait } from '../entities/trait-picker';
import { StorageSection } from './storage-section';

interface WorldDetailProps {
  world: World;
  onSelectTrait: (trait: Trait) => void;
  onSelectEntity: (entity: Entity) => void;
}

/** One world: its counts, and the traits on its world entity. */
export function WorldDetail({ world, onSelectTrait, onSelectEntity }: WorldDetailProps) {
  const traits = useWorldTraits(world);
  const entityCount = useEntityCount(world);
  const worldEntity = getWorldEntity(world);
  const info = worldEntity === null ? null : getEntityInfo(world, worldEntity);

  return (
    <WorldProvider value={world}>
      <Page
        icon={<EntityGlyph isWorld />}
        title={getWorldName(world)}
        action={worldEntity !== null && <AddTrait entity={worldEntity} />}
      >
        <Section label="Metadata" summary={`id:${world.id}`}>
          <Property label="ID">{world.id}</Property>
          <Property label="World entity">
            {info ? `${info.id} gen:${info.generation}` : 'destroyed'}
          </Property>
          <Property label="Entities">{entityCount}</Property>
          <Property label="Traits">{traits.length}</Property>
          <Property label="Relations">
            {traits.filter((trait) => getTraitType(trait) === 'rel').length}
          </Property>
        </Section>

        <StorageSection world={world} />

        {worldEntity === null ? (
          <Empty>This world was destroyed</Empty>
        ) : (
          <EntityTraits
            entity={worldEntity}
            onSelectTrait={onSelectTrait}
            onSelectEntity={onSelectEntity}
          />
        )}
      </Page>
    </WorldProvider>
  );
}
