import type { Entity } from '@koota/core';
import { getEntityArchetype } from '../../model/archetypes';
import { getEntityInfo } from '../../model/entity-info';
import { useSend } from '../../state/use-nav';
import { useWorld } from '../../state/use-world';
import { Button } from '../../ui/button';
import { Page, Property, Section } from '../../ui/page';
import { ArchetypeRow } from '../archetypes/archetype-row';
import { EntityGlyph } from './entity-glyph';
import { EntityTraits } from './entity-traits';
import { AddTrait } from './trait-picker';

export function EntityDetail({ entity }: { entity: Entity }) {
  const world = useWorld();
  const send = useSend();
  const info = getEntityInfo(world, entity);

  const destroy = () => {
    if (world.has(entity)) world.destroy(entity);
    send({ type: 'entity-destroyed', entity });
  };

  return (
    <Page
      icon={<EntityGlyph isWorld={info.isWorld} />}
      title={info.label}
      action={
        <>
          <Button danger title="Destroy this entity" onClick={destroy}>
            Destroy
          </Button>
          <AddTrait entity={entity} />
        </>
      }
    >
      <Section label="Metadata" summary={`id:${info.id} gen:${info.generation}`}>
        <Property label="ID">{info.id}</Property>
        <Property label="Generation">{info.generation}</Property>
        <Property label="World">{info.worldId}</Property>
        <Property label="Raw">{entity}</Property>
      </Section>
      {world.has(entity) && (
        <Section label="Archetype">
          <ArchetypeRow archetype={getEntityArchetype(world, entity)} />
        </Section>
      )}
      <EntityTraits entity={entity} label="Traits" />
    </Page>
  );
}
