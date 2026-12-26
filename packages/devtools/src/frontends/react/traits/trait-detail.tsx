import type { Entity, Trait } from '@koota/core';
import { useMemo } from 'react';
import type { Editor } from '../../../traits/trait-source';
import { formatSourceTitle, getEditorUrl } from '../../../traits/trait-source';
import { getEntityArchetype } from '../../../archetypes/archetypes';
import { readLinkedEntities } from '../../../entities/entity-data';
import {
  getSchemaKeys,
  getTraitName,
  getTraitRelation,
  getTraitSource,
  getTraitStorage,
  getTraitType,
  type TraitType,
} from '../../../traits/trait-info';
import { getQueryTerms } from '../../../queries/queries';
import { previewValue } from '../entities/value-preview';
import { useTraitEntities, useWorldChurn, useWorldQueries } from '../use-app-data';
import { useAppWorld } from '../use-app-world';
import { Button } from '../ui/button';
import { formatPercent } from '../ui/format-count';
import { SourceIcon } from '../ui/icons';
import { Fact, PageActions, PageBody, PageFacts, PageHeader, Section } from '../ui/page';
import { Row, RowIcon } from '../ui/row';
import { PageTitle } from '../page-title';
import { ArchetypeList } from '../archetypes/archetype-list';
import { EntityList } from '../entities/entity-list';
import { FieldList, FieldText } from '../entities/fields';
import { QueryList } from '../queries/query-list';
import { ChurnInfo, ChurnSigns } from './trait-churn';

interface TraitDetailProps {
  trait: Trait;
  editor: Editor;
}

/** The types in full, which a badge has no room for. */
const TYPE_NAMES: Record<TraitType, string> = {
  tag: 'tag',
  soa: 'SoA',
  aos: 'AoS',
  rel: 'relation',
  id: 'identifier',
  fsm: 'machine',
};

/** A field is declared by its default, by a function that makes one, or by a descriptor of its kind. */
function formatDefault(value: unknown): string {
  // The stand-in for the default of a required field is a function that says so.
  if (typeof value === 'function') return 'required' in value ? 'required' : 'fn()';
  return previewValue(value);
}

export function TraitDetail({ trait, editor }: TraitDetailProps) {
  const world = useAppWorld();
  const entities = useTraitEntities(world, trait);
  const relation = getTraitRelation(trait);
  const source = getTraitSource(trait);
  const schemaKeys = getSchemaKeys(trait);
  const storage = getTraitStorage(world, trait);
  const archetypes = useMemo(
    () => [...new Set(entities.map((entity) => getEntityArchetype(world, entity)))],
    [world, entities]
  );
  const churn = useWorldChurn(world).find((churn) => churn.trait === trait);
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
    <>
      <PageHeader>
        <PageTitle title={source && formatSourceTitle(source)}>{getTraitName(trait)}</PageTitle>
        {source && (
          <PageActions>
            <Button icon href={getEditorUrl(editor, source)} tooltip="Open source">
              <SourceIcon />
            </Button>
          </PageActions>
        )}
      </PageHeader>
      <PageBody>
        <PageFacts>
          <Fact label="id">{trait.id}</Fact>
          <Fact label="type">{TYPE_NAMES[getTraitType(trait)]}</Fact>
          <Fact label="storage">{storage}</Fact>
        </PageFacts>

        {schemaKeys.length > 0 && (
          <Section label="Schema">
            <FieldList>
              {schemaKeys.map((key) => (
                <Row key={key}>
                  <RowIcon />
                  <FieldText name={key}>
                    {formatDefault((trait.schema as Record<string, unknown>)[key])}
                  </FieldText>
                </Row>
              ))}
            </FieldList>
          </Section>
        )}

        {churn && (
          <Section
            label="Churn"
            meta={formatPercent(churn.level)}
            info={<ChurnInfo />}
            defaultOpen={churn.level > 0}
          >
            <ChurnSigns churn={churn} />
          </Section>
        )}

        {relation && (
          <Section label="Targets" meta={targets.length}>
            <EntityList entities={targets} />
          </Section>
        )}

        {archetypes.length > 0 && (
          <Section label="Archetypes" meta={archetypes.length} defaultOpen={false}>
            <ArchetypeList archetypes={archetypes} sparse={storage === 'table' ? undefined : trait} />
          </Section>
        )}

        {queries.length > 0 && (
          <Section label="Queries" meta={queries.length} defaultOpen={false}>
            <QueryList queries={queries} />
          </Section>
        )}

        <Section label="Entities" meta={entities.length}>
          <EntityList entities={entities} />
        </Section>
      </PageBody>
    </>
  );
}
