import type { Entity, Trait } from '@koota/core';
import { useMemo } from 'react';
import type { Editor } from '../../../types';
import { formatSource, formatSourceTitle, getEditorUrl } from '../../model/debug-source';
import { readLinkedEntities } from '../../model/entity-data';
import {
  getSchemaKeys,
  getTraitName,
  getTraitRelation,
  getTraitSource,
  getTraitStorage,
  getTraitType,
} from '../../model/trait-info';
import { previewValue } from '../../model/value-preview';
import { useTraitEntities } from '../../state/use-world-data';
import { useWorld } from '../../state/use-world';
import { Button } from '../../ui/button';
import { Page, Property, Section } from '../../ui/page';
import { EntityList } from '../entities/entity-list';
import { TraitTypeBadge } from './trait-type-badge';

interface TraitDetailProps {
  trait: Trait;
  editor: Editor;
  onSelectEntity: (entity: Entity) => void;
}

/** A field is declared by its default, by a function that makes one, or by a descriptor of its kind. */
function formatDefault(value: unknown): string {
  // The stand-in for the default of a required field is a function that says so.
  if (typeof value === 'function') return 'required' in value ? 'required' : 'fn()';
  return previewValue(value);
}

export function TraitDetail({ trait, editor, onSelectEntity }: TraitDetailProps) {
  const world = useWorld();
  const entities = useTraitEntities(world, trait);
  const relation = getTraitRelation(trait);
  const source = getTraitSource(trait);
  const storage = getTraitStorage(world, trait);
  const schemaKeys = getSchemaKeys(trait);

  const targets = useMemo(() => {
    if (!relation) return [];
    const unique = new Set<Entity>();
    for (const entity of entities) {
      for (const target of readLinkedEntities(world, entity, trait)) unique.add(target);
    }
    return Array.from(unique);
  }, [world, trait, relation, entities]);

  return (
    <Page
      icon={<TraitTypeBadge type={getTraitType(trait)} />}
      title={getTraitName(trait)}
      action={
        source && (
          <Button href={getEditorUrl(editor, source)} title={formatSourceTitle(source)}>
            Source
          </Button>
        )
      }
    >
      <Section label="Metadata" summary={`id:${trait.id} ${storage}`}>
        <Property label="ID">{trait.id}</Property>
        <Property label="Storage">{storage}</Property>
        {source && <Property label="Source">{formatSource(source)}</Property>}
      </Section>

      {schemaKeys.length > 0 && (
        <Section label="Schema">
          {schemaKeys.map((key) => (
            <Property key={key} label={key}>
              {formatDefault((trait.schema as Record<string, unknown>)[key])}
            </Property>
          ))}
        </Section>
      )}

      {relation && (
        <Section label="Targets" count={targets.length}>
          <EntityList entities={targets} onSelect={onSelectEntity} />
        </Section>
      )}

      <Section label="Entities" count={entities.length}>
        <EntityList entities={entities} onSelect={onSelectEntity} />
      </Section>
    </Page>
  );
}
