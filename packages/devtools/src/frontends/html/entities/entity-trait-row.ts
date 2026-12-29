import { type Entity, type IdentifierKey, IsExcluded, type Trait } from '@koota/core';
import { linkRevision } from '../../../changes/revision';
import { removeTrait, writeKey } from '../../../entities/edits';
import { readKey, readLinkedEntities, readTerm } from '../../../entities/entity-data';
import { formatSourceTitle } from '../../../source/source';
import {
  getTraitName,
  getTraitRelation,
  getTraitSource,
  getTraitType,
  hasInspectableData,
  isMachineState,
} from '../../../traits/trait-info';
import { getWorldEntity } from '../../../worlds/world-info';
import { followVersion } from '../app-data';
import { getAppWorld } from '../app-world';
import { getNavigation } from '../navigation';
import { TraitTypeBadge } from '../traits/trait-type-badge';
import { Button } from '../ui/button';
import { Chip } from '../ui/chip';
import { Fold } from '../ui/fold';
import { DestroyIcon, OpenIcon } from '../ui/icons';
import { createState, derive, oncePerReading } from '../ui/refresh';
import { RowActions, RowMeta, RowName } from '../ui/row';
import { type Child, when } from '../ui/view';
import { EntityList } from './entity-list';
import { Field, FieldList } from './fields';
import { readLast } from './lingering-traits';
import { RelationTargets } from './relation-targets';
import { TraitValue } from './trait-value';

/**
 * One trait on an entity. Data opens to its values, and a relation or an ordered view to its
 * entities. Identifiers and machines have a single term to show, so it sits on the row. An
 * identifier also opens to its key, which is edited as a field.
 */
export function EntityTraitRow(entity: Entity, trait: Trait, onRemove: () => void): Child {
  const world = getAppWorld();
  const { openTrait } = getNavigation();
  const getVersion = followVersion(world, linkRevision(trait));
  const edits = createState(0);
  const getData = derive(
    () => [getVersion(), edits()],
    readLast(world, entity, trait, () => ({
      linked: readLinkedEntities(world, entity, trait),
      key: readKey(world, entity, trait),
    }))
  );
  const getLinked = () => getData().linked;
  // A machine changes its state without a write to its own trait.
  const getTerm = oncePerReading(() => readTerm(world, entity, trait));

  const getContent = () => {
    if (hasInspectableData(trait)) return 'value';
    if (getData().key !== undefined) return 'key';
    return getLinked().length > 0 ? 'entities' : 'nothing';
  };
  const Content = (content: string): Child => {
    if (content === 'value') return TraitValue(entity, trait);
    if (content === 'entities') {
      const relation = getTraitRelation(trait);
      if (!relation) return EntityList({ entities: getLinked, isField: true });
      return RelationTargets({ entity, relation, targets: getLinked, onRemove });
    }
    return FieldList(() =>
      Field({
        name: 'key',
        read: derive(
          () => [getData()],
          ({ key }) => ({ value: key })
        ),
        editable: () => true,
        onEdit: (_, next) => {
          writeKey(world, entity, trait, next as IdentifierKey);
          edits.set(edits() + 1);
        },
      })
    );
  };

  const Actions = () => [
    // Koota keeps the world entity out of queries by this tag, so it is not the app's to remove. A
    // machine is always in a state, so only the machine can be removed.
    (trait !== IsExcluded || entity !== getWorldEntity(world)) &&
      !isMachineState(trait) &&
      Button(
        {
          icon: true,
          danger: true,
          tooltip: 'Remove trait',
          onclick: () => {
            removeTrait(world, entity, trait);
            onRemove();
          },
        },
        DestroyIcon()
      ),
    Button({ icon: true, tooltip: 'Open trait', onclick: () => openTrait(trait) }, OpenIcon()),
  ];

  return when(getContent, (content) => {
    const source = getTraitSource(trait);
    return Fold(
      {
        keptAs: `trait:${trait.id}`,
        canOpen: content !== 'nothing',
        title: source && formatSourceTitle(source),
        row: [
          TraitTypeBadge(getTraitType(trait)),
          RowName(getTraitName(trait)),
          when(
            () => getLinked().length > 0,
            () => Chip(() => getLinked().length)
          ),
          when(
            () => getTerm() !== undefined,
            () => RowMeta(() => getTerm() ?? '')
          ),
          RowActions(Actions()),
        ],
      },
      () => Content(content)
    );
  });
}
