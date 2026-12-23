import type { Entity, Trait } from '@koota/core';
import { getEntityInfo } from '../../model/entity-info';
import { useWorld } from '../../state/use-world';
import { Page, Property, Section } from '../../ui/page';
import { EntityGlyph } from './entity-glyph';
import { EntityTraits } from './entity-traits';
import { AddTrait } from './trait-picker';

interface EntityDetailProps {
  entity: Entity;
  onSelectTrait: (trait: Trait) => void;
  onSelectEntity: (entity: Entity) => void;
}

export function EntityDetail({ entity, onSelectTrait, onSelectEntity }: EntityDetailProps) {
  const info = getEntityInfo(useWorld(), entity);

  return (
    <Page
      icon={<EntityGlyph isWorld={info.isWorld} />}
      title={info.label}
      action={<AddTrait entity={entity} />}
    >
      <Section label="Metadata" summary={`id:${info.id} gen:${info.generation}`}>
        <Property label="ID">{info.id}</Property>
        <Property label="Generation">{info.generation}</Property>
        <Property label="World">{info.worldId}</Property>
        <Property label="Raw">{entity}</Property>
      </Section>

      <EntityTraits entity={entity} onSelectTrait={onSelectTrait} onSelectEntity={onSelectEntity} />
    </Page>
  );
}
