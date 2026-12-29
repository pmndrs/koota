import type { Entity, Trait } from '@koota/core';
import { getEntityArchetype } from '../../../archetypes/archetypes';
import { readLinkedEntities } from '../../../entities/entity-data';
import { getQueryTerms } from '../../../queries/queries';
import { formatSourceTitle } from '../../../source/source';
import type { Churn } from '../../../traits/churn';
import {
  getSchemaKeys,
  getTraitName,
  getTraitRelation,
  getTraitSource,
  getTraitStorage,
  getTraitType,
  type TraitType,
} from '../../../traits/trait-info';
import { followChurn, followQueries, followTraitEntities, followTraitHooks } from '../app-data';
import { getAppWorld } from '../app-world';
import { ArchetypeList } from '../archetypes/archetype-list';
import { EntityList } from '../entities/entity-list';
import { FieldList, FieldText, followTextRoom } from '../entities/fields';
import { previewValue } from '../entities/value-preview';
import { HookSection } from '../hooks/hook-section';
import { PageTitle } from '../page-title';
import { QueryList } from '../queries/query-list';
import { SourceAction } from '../source/source-action';
import { formatPercent } from '../ui/format-count';
import { Fact, PageBody, PageFacts, PageHeader, Section } from '../ui/page';
import { derive, once } from '../ui/refresh';
import { Row, RowIcon } from '../ui/row';
import { type Child, each, when } from '../ui/view';
import { ChurnInfo, ChurnSigns } from './trait-churn';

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
function formatDefault(value: unknown, room: number): string {
  // The stand-in for the default of a required field is a function that says so.
  if (typeof value === 'function') return 'required' in value ? 'required' : 'fn()';
  return previewValue(value, room).join('');
}

export function TraitDetail(trait: Trait): Child {
  const world = getAppWorld();
  const entities = followTraitEntities(world, trait);
  const queries = followQueries(world);
  const getSource = () => getTraitSource(trait);
  const getStorage = () => getTraitStorage(world, trait);
  const getFields = () => getSchemaKeys(trait);
  const getChurns = followChurn(world);
  const getChurn = once(() => getChurns().find((churn) => churn.trait === trait));

  const getArchetypes = derive(
    () => [entities()],
    (entities) => [...new Set(entities.map((entity) => getEntityArchetype(world, entity)))]
  );
  const getTargets = derive(
    () => [entities()],
    (entities) => {
      const targets = new Set<Entity>();
      for (const entity of entities) {
        for (const target of readLinkedEntities(world, entity, trait)) targets.add(target);
      }
      return [...targets];
    }
  );
  const getQueries = derive(
    () => [queries()],
    (queries) =>
      queries.filter((query) =>
        getQueryTerms(world, query.parameters).some((term) => term.trait === trait)
      )
  );

  return [
    PageHeader(
      {},
      PageTitle(getTraitName(trait), () => getSource() && formatSourceTitle(getSource()!)),
      when(getSource, SourceAction)
    ),
    PageBody({}, () => [
      PageFacts(
        Fact('id', trait.id),
        Fact('type', TYPE_NAMES[getTraitType(trait)]),
        Fact('storage', getStorage)
      ),

      when(
        () => getFields().length > 0,
        () =>
          Section({ label: 'Schema' }, () =>
            FieldList(() =>
              each(
                getFields,
                (key) => key,
                (key) => {
                  const getRoom = followTextRoom();
                  const getDefault = () => (trait.schema as Record<string, unknown>)[key];
                  const text = () => formatDefault(getDefault(), getRoom());
                  return Row({}, RowIcon(), FieldText(key, text));
                }
              )
            )
          )
      ),

      when(
        () => getChurn() !== undefined,
        () => ChurnSection(() => getChurn()!)
      ),

      getTraitRelation(trait) &&
        Section({ label: 'Targets', meta: () => getTargets().length }, () =>
          EntityList({ entities: getTargets })
        ),

      when(
        () => getArchetypes().length > 0,
        () =>
          Section(
            { label: 'Archetypes', meta: () => getArchetypes().length, defaultOpen: false },
            () =>
              when(
                () => getStorage() !== 'table',
                () => ArchetypeList({ archetypes: getArchetypes, sparse: trait }),
                () => ArchetypeList({ archetypes: getArchetypes })
              )
          )
      ),

      when(
        () => getQueries().length > 0,
        () =>
          Section({ label: 'Queries', meta: () => getQueries().length, defaultOpen: false }, () =>
            QueryList(getQueries)
          )
      ),

      HookSection(followTraitHooks(world, trait)),

      Section({ label: 'Entities', meta: () => entities().length }, () => EntityList({ entities })),
    ]),
  ];
}

function ChurnSection(churn: () => Churn): Child {
  return Section(
    {
      label: 'Churn',
      meta: () => formatPercent(churn().level),
      info: ChurnInfo(),
      defaultOpen: churn().level > 0,
    },
    () => ChurnSigns(churn)
  );
}
