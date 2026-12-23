import type { Entity, Trait } from '@koota/core';
import { useMemo } from 'react';
import type { Editor } from '../../../types';
import { formatSource, getEditorUrl } from '../../model/debug-source';
import { readLinkedEntities } from '../../model/entity-data';
import {
  getSchemaKeys,
  getTraitName,
  getTraitRelation,
  getTraitSource,
  getTraitStorage,
  getTraitType,
} from '../../model/trait-info';
import { previewChildren } from '../../model/value-preview';
import { useTraitEntities } from '../../state/use-world-data';
import { useWorld } from '../../state/use-world';
import { Page, PropertyList, Section } from '../../ui/page';
import { EntityList } from '../entities/entity-list';
import styles from './trait-detail.module.css';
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
  if (typeof value === 'object' && value !== null) return previewChildren(value);
  return String(value);
}

export function TraitDetail({ trait, editor, onSelectEntity }: TraitDetailProps) {
  const world = useWorld();
  const entities = useTraitEntities(world, trait);
  const relation = getTraitRelation(trait);
  const source = getTraitSource(trait);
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
      title={getTraitName(trait)}
      subtitle={
        <>
          <span>id:{trait.id}</span>
          <span>•</span>
          <span>{getTraitStorage(world, trait)}</span>
          {source && (
            <>
              <span>•</span>
              <a href={getEditorUrl(editor, source)} className={styles.source}>
                {formatSource(source)}
              </a>
            </>
          )}
        </>
      }
      actions={<TraitTypeBadge type={getTraitType(trait)} size="md" />}
    >
      {schemaKeys.length > 0 && (
        <Section label="Schema">
          <PropertyList
            items={schemaKeys.map((key) => {
              const value = (trait.schema as Record<string, unknown>)[key];
              return { label: key, value: formatDefault(value) };
            })}
          />
        </Section>
      )}

      {relation && (
        <Section label="Targets" count={targets.length}>
          <EntityList entities={targets} onSelect={onSelectEntity} emptyMessage="No targets" />
        </Section>
      )}

      <Section label="Entities" count={entities.length}>
        <EntityList entities={entities} onSelect={onSelectEntity} />
      </Section>
    </Page>
  );
}
