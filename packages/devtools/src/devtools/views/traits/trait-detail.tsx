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
import { getQueryTerms } from '../../model/queries';
import { previewValue } from '../../model/value-preview';
import { useTraitEntities, useWorldArchetypes, useWorldQueries } from '../../state/use-world-data';
import { useWorld } from '../../state/use-world';
import { Button } from '../../ui/button';
import { Page, Property, Section } from '../../ui/page';
import { ArchetypeList } from '../archetypes/archetype-list';
import { EntityList } from '../entities/entity-list';
import { QueryList } from '../queries/query-list';
import { TraitTypeBadge } from './trait-type-badge';

interface TraitDetailProps {
  trait: Trait;
  editor: Editor;
}

/** A field is declared by its default, by a function that makes one, or by a descriptor of its kind. */
function formatDefault(value: unknown): string {
  // The stand-in for the default of a required field is a function that says so.
  if (typeof value === 'function') return 'required' in value ? 'required' : 'fn()';
  return previewValue(value);
}

export function TraitDetail({ trait, editor }: TraitDetailProps) {
  const world = useWorld();
  const entities = useTraitEntities(world, trait);
  const relation = getTraitRelation(trait);
  const source = getTraitSource(trait);
  const storage = getTraitStorage(world, trait);
  const schemaKeys = getSchemaKeys(trait);
  const archetypes = useWorldArchetypes(world).filter(
    ({ entities, instances }) => entities.length > 0 && instances.some((i) => i.trait === trait)
  );
  const queries = useWorldQueries(world).filter((query) =>
    getQueryTerms(world, query.parameters).some((term) => term.trait === trait)
  );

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
          <EntityList entities={targets} />
        </Section>
      )}

      {archetypes.length > 0 && (
        <Section label="Archetypes" summary={String(archetypes.length)}>
          <ArchetypeList archetypes={archetypes} />
        </Section>
      )}

      {queries.length > 0 && (
        <Section label="Queries" summary={String(queries.length)}>
          <QueryList queries={queries} />
        </Section>
      )}

      <Section label="Entities" count={entities.length}>
        <EntityList entities={entities} />
      </Section>
    </Page>
  );
}
