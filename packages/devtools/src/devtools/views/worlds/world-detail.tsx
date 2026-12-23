import type { Entity, Trait, World } from '@koota/core';
import { useState } from 'react';
import { getEntityInfo, getWorldEntity, getWorldName } from '../../model/entity-info';
import { getTraitType } from '../../model/trait-info';
import { useEntityCount, useWorldStorage, useWorldTraits } from '../../state/use-world-data';
import { WorldProvider } from '../../state/use-world';
import { Button } from '../../ui/button';
import { Empty } from '../../ui/empty';
import { Page, PropertyList, Section } from '../../ui/page';
import { EntityGlyph } from '../entities/entity-glyph';
import { EntityTraits } from '../entities/entity-traits';
import { formatCount, formatFill, StorageView } from './storage-view';

interface WorldDetailProps {
  world: World;
  onSelectTrait: (trait: Trait) => void;
  onSelectEntity: (entity: Entity) => void;
}

/** One world: its counts, and the traits on its world entity. */
export function WorldDetail({ world, onSelectTrait, onSelectEntity }: WorldDetailProps) {
  const traits = useWorldTraits(world);
  const entityCount = useEntityCount(world);
  const [isPickerOpen, setIsPickerOpen] = useState(false);
  const relationCount = traits.filter((trait) => getTraitType(trait) === 'rel').length;
  const worldEntity = getWorldEntity(world);
  const worldEntityInfo = worldEntity === null ? null : getEntityInfo(world, worldEntity);
  const storage = useWorldStorage(world);

  return (
    <WorldProvider value={world}>
      <Page
        title={
          <>
            <EntityGlyph isWorld size={14} />
            {getWorldName(world)}
          </>
        }
        actions={
          worldEntity !== null && (
            <Button onClick={() => setIsPickerOpen((prev) => !prev)} title="Add trait to world">
              + Add
            </Button>
          )
        }
      >
        <Section label="Metadata" summary={`id:${world.id}`}>
          <PropertyList
            items={[
              { label: 'ID', value: world.id },
              {
                label: 'World entity',
                value: worldEntityInfo
                  ? `${worldEntityInfo.id} gen:${worldEntityInfo.generation}`
                  : '—',
              },
              { label: 'Entities', value: entityCount },
              { label: 'Traits', value: traits.length },
              { label: 'Relations', value: relationCount },
            ]}
          />
        </Section>

        <Section
          label="Storage"
          summary={`${formatCount(storage.archetypes, 'archetype')} · ${formatFill(storage.entities, storage.rowCapacity)} full`}
        >
          <StorageView storage={storage} />
        </Section>

        {worldEntity === null ? (
          <Empty inline>This world was destroyed</Empty>
        ) : (
          <EntityTraits
            entity={worldEntity}
            onSelectTrait={onSelectTrait}
            onSelectEntity={onSelectEntity}
            pickerOpen={isPickerOpen}
            onClosePicker={() => setIsPickerOpen(false)}
          />
        )}
      </Page>
    </WorldProvider>
  );
}
